// ARMA API Hub — product onboarding (Phase 8).
//
// The Hub-side registry that binds a real FSTS product (ARMA System 360 is the
// first) to the governed Core path. It records the governed product identity:
// product id, tenant, environment, Hub routing identity, allowed scopes,
// allowed operations, credential *reference*, and contract version.
//
// This is the Hub's ROUTING registry, not a compliance authority. The Hub
// transports; the Core decides. A routing ALLOW is an operational fact, never a
// compliance verdict.
//
// Reads are INTERNAL queries that enforce the caller's server-derived service
// scope (mirroring `convex/serviceIdentities.ts`). Writes are privileged
// internal mutations. Nothing here is client-callable.

import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import type { ActionCtx, QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import { onboardingStateValidator } from './lib/validators';
import {
  requireAuthorizationContext,
  requireGovernedAdminAuthority,
  requireServiceScope,
  requireServiceDelegation,
  requireEnvironment,
  filterByServiceScope,
} from './lib/authz';
import { writeAuditEvent, isAuthorizationDenial, errorCode } from './lib/audit';
import { fail } from './lib/errors';
import { newId } from './lib/ids';
import {
  decideRouting,
  isOnboardingState,
  isTerminal,
  canTransition,
  verifyTransitionHistory,
  type ProductOnboardingRecord,
} from './lib/productRouting';

/** The stored product onboarding document shape (returned to internal callers). */
const productOnboardingDoc = v.object({
  _id: v.id('productOnboardings'),
  _creationTime: v.number(),
  onboardingId: v.string(),
  productId: v.string(),
  tenantId: v.string(),
  environment: v.string(),
  hubRoutingIdentity: v.string(),
  allowedScopes: v.array(v.string()),
  allowedOperations: v.array(v.string()),
  credentialReference: v.string(),
  contractVersion: v.string(),
  state: onboardingStateValidator,
  history: v.array(v.string()),
  credentialExpiresAt: v.optional(v.number()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

/**
 * Derive the `YYYY-MM` billing period from an epoch-ms instant using pure
 * arithmetic (no `Date`), so the routing query stays deterministic.
 */
function billingPeriodFromEpochMs(ms: number): string {
  const days = Math.floor(ms / 86_400_000);
  // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const month = mp + (mp < 10 ? 3 : -9);
  const year = y + (month <= 2 ? 1 : 0);
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * True when an existing onboarding carries exactly the governed fields a
 * re-registration supplies. Used to make `register` idempotent: a replay of the
 * same request returns the existing id, while a different payload under the
 * same id is a conflict.
 */
function sameGovernedContent(
  existing: {
    productId: string;
    tenantId: string;
    environment: string;
    hubRoutingIdentity: string;
    allowedScopes: string[];
    allowedOperations: string[];
    credentialReference: string;
    contractVersion: string;
    credentialExpiresAt?: number;
  },
  args: {
    productId: string;
    tenantId: string;
    environment: string;
    hubRoutingIdentity: string;
    allowedScopes: string[];
    allowedOperations: string[];
    credentialReference: string;
    contractVersion: string;
    credentialExpiresAt?: number;
  },
): boolean {
  const sameList = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((value, i) => value === b[i]);
  return (
    existing.productId === args.productId &&
    existing.tenantId === args.tenantId &&
    existing.environment === args.environment &&
    existing.hubRoutingIdentity === args.hubRoutingIdentity &&
    sameList(existing.allowedScopes, args.allowedScopes) &&
    sameList(existing.allowedOperations, args.allowedOperations) &&
    existing.credentialReference === args.credentialReference &&
    existing.contractVersion === args.contractVersion &&
    existing.credentialExpiresAt === args.credentialExpiresAt
  );
}

/**
 * Register a new product onboarding in PROPOSED state. Privileged internal
 * mutation: the caller (an FSTS operator surface) supplies the governed
 * identity. The onboarding is NOT consumable until it reaches ACTIVE.
 *
 * Idempotent by `onboardingId`: replaying the identical governed payload
 * returns the existing id; a different payload under the same id is a
 * conflict. At most one onboarding may bind a given
 * (productId, tenantId, environment); a second, different onboarding for the
 * same binding fails closed rather than creating ambiguous routing authority.
 */
export const register = internalMutation({
  args: {
    onboardingId: v.optional(v.string()),
    productId: v.string(),
    tenantId: v.string(),
    environment: v.string(),
    hubRoutingIdentity: v.string(),
    allowedScopes: v.array(v.string()),
    allowedOperations: v.array(v.string()),
    credentialReference: v.string(),
    contractVersion: v.string(),
    credentialExpiresAt: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    // Creating onboarding authority is a privileged control-plane action. It is
    // NOT "internal, therefore trusted": the caller must be a HUMAN
    // administrator AND be authorized both for the target environment AND for
    // the Hub routing identity being bound. A service identity can never
    // self-register a product (SERVICE principals do not hold admin authority),
    // and an administrator scoped to one service can never bind another
    // service's routing identity. Fail closed before touching durable authority.
    const authz = await requireGovernedAdminAuthority(ctx);
    requireEnvironment(authz, args.environment);
    requireServiceScope(authz, args.hubRoutingIdentity);

    const onboardingId = args.onboardingId ?? newId('onb');
    const existing = await ctx.db
      .query('productOnboardings')
      .withIndex('by_onboardingId', (q) => q.eq('onboardingId', onboardingId))
      .first();
    if (existing) {
      // Idempotent replay: an identical governed payload returns the same id.
      if (sameGovernedContent(existing, args)) return existing.onboardingId;
      fail('CONFLICT', 'A product onboarding with this id already exists with different content.', {
        onboardingId,
      });
    }
    // Exact binding: at most one onboarding may bind a given
    // (product, tenant, environment). Query the EXACT composite index so a
    // conflicting sibling can never be hidden behind a bounded `.take(N)` scan.
    // Zero rows → may create. A row with the same onboardingId → idempotent
    // replay. A row with a different onboardingId → CONFLICT (never create
    // ambiguous routing authority).
    const binding = await ctx.db
      .query('productOnboardings')
      .withIndex('by_productId_tenantId_environment', (q) =>
        q
          .eq('productId', args.productId)
          .eq('tenantId', args.tenantId)
          .eq('environment', args.environment),
      )
      .take(1);
    const bound = binding[0];
    if (bound) {
      if (bound.onboardingId === onboardingId) return bound.onboardingId;
      fail(
        'CONFLICT',
        'A product onboarding already binds this product, tenant, and environment.',
        { onboardingId: bound.onboardingId },
      );
    }
    const now = Date.now();
    await ctx.db.insert('productOnboardings', {
      onboardingId,
      productId: args.productId,
      tenantId: args.tenantId,
      environment: args.environment,
      hubRoutingIdentity: args.hubRoutingIdentity,
      allowedScopes: args.allowedScopes,
      allowedOperations: args.allowedOperations,
      credentialReference: args.credentialReference,
      contractVersion: args.contractVersion,
      state: 'PROPOSED',
      history: ['PROPOSED'],
      ...(args.credentialExpiresAt !== undefined
        ? { credentialExpiresAt: args.credentialExpiresAt }
        : {}),
      createdAt: now,
      updatedAt: now,
    });
    // Individual audit attribution: the verified principal that created this
    // routing authority is recorded in the same transaction as the write.
    await writeAuditEvent(ctx, {
      actor: authz.principalId,
      action: 'onboarding.register',
      targetType: 'productOnboarding',
      targetId: onboardingId,
      outcome: 'SUCCESS',
      metadata: {
        environment: args.environment,
        tenantId: args.tenantId,
        serviceId: args.hubRoutingIdentity,
        status: 'PROPOSED',
      },
    });
    return onboardingId;
  },
});

/**
 * Advance an onboarding along the closed transition table. The recorded history
 * is appended so a forged ACTIVE claim (a state with no legal walk) is rejected
 * by `decideRouting`. Privileged internal mutation.
 */
export const advanceState = internalMutation({
  args: { onboardingId: v.string(), to: onboardingStateValidator },
  returns: v.string(),
  handler: async (ctx, args) => {
    // Lifecycle progression is a privileged control-plane action. Require HUMAN
    // administrator authority AND authorization for the onboarding's
    // environment. A service identity (the product's own routing identity) can
    // never advance its own onboarding toward ACTIVE.
    const authz = await requireGovernedAdminAuthority(ctx);
    const record = await ctx.db
      .query('productOnboardings')
      .withIndex('by_onboardingId', (q) => q.eq('onboardingId', args.onboardingId))
      .first();
    if (!record) {
      fail('NOT_FOUND', 'Product onboarding not found.', { onboardingId: args.onboardingId });
    }
    requireEnvironment(authz, record.environment);
    if (isTerminal(record.state)) {
      fail('CONFLICT', 'Product onboarding is in a terminal state.', { state: record.state });
    }
    if (!canTransition(record.state, args.to)) {
      fail('VALIDATION_FAILED', `Illegal onboarding transition ${record.state} -> ${args.to}.`, {
        from: record.state,
        to: args.to,
      });
    }
    const history = [...record.history, args.to];
    await ctx.db.patch(record._id, {
      state: args.to,
      history,
      updatedAt: Date.now(),
    });
    await writeAuditEvent(ctx, {
      actor: authz.principalId,
      action: 'onboarding.advance_state',
      targetType: 'productOnboarding',
      targetId: record.onboardingId,
      outcome: 'SUCCESS',
      metadata: {
        environment: record.environment,
        serviceId: record.hubRoutingIdentity,
        status: args.to,
        reason: `${record.state}->${args.to}`,
      },
    });
    return record.onboardingId;
  },
});

/**
 * Suspend or revoke an onboarding. Both fail closed at the routing gate; REVOKED
 * is terminal (a new onboarding is required to recover). Privileged internal
 * mutation.
 */
export const setLifecycleState = internalMutation({
  args: {
    onboardingId: v.string(),
    state: v.union(v.literal('SUSPENDED'), v.literal('REVOKED')),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    // Suspension/revocation is a privileged control-plane action. Require HUMAN
    // administrator authority AND authorization for the onboarding's
    // environment.
    const authz = await requireGovernedAdminAuthority(ctx);
    const record = await ctx.db
      .query('productOnboardings')
      .withIndex('by_onboardingId', (q) => q.eq('onboardingId', args.onboardingId))
      .first();
    if (!record) {
      fail('NOT_FOUND', 'Product onboarding not found.', { onboardingId: args.onboardingId });
    }
    requireEnvironment(authz, record.environment);
    if (isTerminal(record.state)) {
      fail('CONFLICT', 'Product onboarding is already terminal.', { state: record.state });
    }
    const history = [...record.history, args.state];
    await ctx.db.patch(record._id, {
      state: args.state,
      history,
      updatedAt: Date.now(),
    });
    await writeAuditEvent(ctx, {
      actor: authz.principalId,
      action: 'onboarding.set_lifecycle_state',
      targetType: 'productOnboarding',
      targetId: record.onboardingId,
      outcome: 'SUCCESS',
      metadata: {
        environment: record.environment,
        serviceId: record.hubRoutingIdentity,
        status: args.state,
        reason: `from:${record.state}`,
      },
    });
    return record.onboardingId;
  },
});

// --- Governed administrative entry points (durable denial audit) -------------
//
// The three privileged mutations above are the authoritative authorization
// boundary: they fail closed and throw. Because Convex rolls back a mutation
// that throws, a `DENIED` audit row cannot be persisted in the same
// transaction as the rejection.
//
// These ACTIONS are the governed entry points. An action is not transactional,
// so it can:
//
//   1. call the authoritative mutation (which still decides and still throws);
//   2. on an AUTHORIZATION denial (UNAUTHENTICATED / FORBIDDEN) only, commit a
//      `DENIED` audit row in a separate transaction via the internal
//      `audit.recordDeniedAdministration` sink;
//   3. rethrow the ORIGINAL denial unchanged.
//
// Authorization is NOT weakened: the decision is still made by the mutation,
// the caller still receives the same structured denial, and the sink grants
// nothing. Ordinary business errors (NOT_FOUND, CONFLICT, VALIDATION_FAILED)
// are not recorded as administrative denials — they are rethrown as-is.

/**
 * Record a rejected administrative attempt, then rethrow the original error.
 * Only authorization denials are recorded. Never swallows the denial.
 */
async function recordDenialAndRethrow(
  ctx: ActionCtx,
  error: unknown,
  input: {
    action: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, string>;
  },
): Promise<never> {
  if (isAuthorizationDenial(error)) {
    const reason = errorCode(error) ?? 'FORBIDDEN';
    await ctx.runMutation(internal.audit.recordDeniedAdministration, {
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      reason,
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
    });
  }
  throw error;
}

/**
 * Governed entry point for `register`. Records a durable DENIED audit row when
 * a caller is rejected for lack of administrative authority, then rethrows.
 */
export const registerGoverned = internalAction({
  args: {
    onboardingId: v.optional(v.string()),
    productId: v.string(),
    tenantId: v.string(),
    environment: v.string(),
    hubRoutingIdentity: v.string(),
    allowedScopes: v.array(v.string()),
    allowedOperations: v.array(v.string()),
    credentialReference: v.string(),
    contractVersion: v.string(),
    credentialExpiresAt: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    try {
      return await ctx.runMutation(internal.productOnboardings.register, args);
    } catch (error) {
      return await recordDenialAndRethrow(ctx, error, {
        action: 'onboarding.register',
        targetType: 'productOnboarding',
        targetId: args.onboardingId ?? `${args.productId}:${args.tenantId}:${args.environment}`,
        metadata: {
          environment: args.environment,
          tenantId: args.tenantId,
          serviceId: args.hubRoutingIdentity,
        },
      });
    }
  },
});

/**
 * Governed entry point for `advanceState`. Records a durable DENIED audit row
 * when a caller is rejected for lack of administrative authority, then rethrows.
 */
export const advanceStateGoverned = internalAction({
  args: { onboardingId: v.string(), to: onboardingStateValidator },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    try {
      return await ctx.runMutation(internal.productOnboardings.advanceState, args);
    } catch (error) {
      return await recordDenialAndRethrow(ctx, error, {
        action: 'onboarding.advance_state',
        targetType: 'productOnboarding',
        targetId: args.onboardingId,
        metadata: { status: args.to },
      });
    }
  },
});

/**
 * Governed entry point for `setLifecycleState`. Records a durable DENIED audit
 * row when a caller is rejected for lack of administrative authority, then
 * rethrows.
 */
export const setLifecycleStateGoverned = internalAction({
  args: {
    onboardingId: v.string(),
    state: v.union(v.literal('SUSPENDED'), v.literal('REVOKED')),
  },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    try {
      return await ctx.runMutation(internal.productOnboardings.setLifecycleState, args);
    } catch (error) {
      return await recordDenialAndRethrow(ctx, error, {
        action: 'onboarding.set_lifecycle_state',
        targetType: 'productOnboarding',
        targetId: args.onboardingId,
        metadata: { status: args.state },
      });
    }
  },
});

/**
 * Read a single onboarding by its EXACT (product, tenant, environment) binding.
 * This is the authoritative read contract: the binding IS the routing authority
 * key, so the read is unambiguous even when a tenant holds DEVELOPMENT, PREVIEW,
 * and PRODUCTION onboardings. It fails closed (CONFLICT) if more than one row
 * claims the exact binding rather than arbitrarily returning one.
 *
 * Scope is enforced on the onboarding's Hub routing identity (the service
 * identity the product calls as), never on the product id. The product id is not
 * a service identity and must not be used as an authorization key.
 */
export const getByProductTenantEnvironment = internalQuery({
  args: { productId: v.string(), tenantId: v.string(), environment: v.string() },
  returns: v.union(productOnboardingDoc, v.null()),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    const rows = await ctx.db
      .query('productOnboardings')
      .withIndex('by_productId_tenantId_environment', (q) =>
        q
          .eq('productId', args.productId)
          .eq('tenantId', args.tenantId)
          .eq('environment', args.environment),
      )
      .take(2);
    if (rows.length === 0) return null;
    if (rows.length > 1) {
      fail('CONFLICT', 'More than one onboarding claims this exact binding.', {
        productId: args.productId,
        tenantId: args.tenantId,
        environment: args.environment,
      });
    }
    const record = rows[0]!;
    requireServiceScope(authz, record.hubRoutingIdentity);
    return record;
  },
});

/**
 * @deprecated Ambiguous by design. A tenant may hold DEVELOPMENT, PREVIEW, and
 * PRODUCTION onboardings, so (product, tenant) does not identify a single
 * binding. Retained only for backward compatibility; it NEVER arbitrarily
 * returns a row. It returns null when nothing matches, the single match when
 * exactly one exists, and fails closed (CONFLICT) when the binding is ambiguous.
 * New callers MUST use `getByProductTenantEnvironment`.
 */
export const getByProductTenant = internalQuery({
  args: { productId: v.string(), tenantId: v.string() },
  returns: v.union(productOnboardingDoc, v.null()),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    const rows = await ctx.db
      .query('productOnboardings')
      .withIndex('by_productId_tenantId', (q) =>
        q.eq('productId', args.productId).eq('tenantId', args.tenantId),
      )
      .take(2);
    if (rows.length === 0) return null;
    if (rows.length > 1) {
      fail(
        'CONFLICT',
        'Ambiguous read: more than one onboarding matches this product and tenant. Use getByProductTenantEnvironment.',
        { productId: args.productId, tenantId: args.tenantId },
      );
    }
    const record = rows[0]!;
    requireServiceScope(authz, record.hubRoutingIdentity);
    return record;
  },
});

/** List onboardings for a product, filtered to the caller's service scope. */
export const listByProduct = internalQuery({
  args: { productId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(productOnboardingDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    const limit = Math.min(Math.max(args.limit ?? 100, 1), 500);
    const rows = await ctx.db
      .query('productOnboardings')
      .withIndex('by_productId', (q) => q.eq('productId', args.productId))
      .take(limit);
    // Only onboardings whose Hub routing identity the caller may access.
    return filterByServiceScope(authz, rows, (row) => row.hubRoutingIdentity);
  },
});

/**
 * Compute the fail-closed routing decision for a product request. Loads the
 * onboarding bound to (productId, tenantId) and runs the pure decision. Returns
 * a bounded ALLOW/DENY. `now` is supplied by the caller so the query stays
 * deterministic (no wall-clock in a query handler).
 */
const routeArgs = {
  productId: v.string(),
  tenantId: v.string(),
  environment: v.string(),
  hubRoutingIdentity: v.string(),
  operation: v.string(),
  scope: v.string(),
  contractVersion: v.string(),
  apiVersion: v.string(),
  now: v.number(),
};

const routeDecisionValidator = v.union(
  v.object({
    allowed: v.literal(true),
    route: v.object({
      productId: v.string(),
      tenantId: v.string(),
      environment: v.string(),
      hubRoutingIdentity: v.string(),
      operation: v.string(),
      scope: v.string(),
      contractVersion: v.string(),
      apiVersion: v.string(),
      credentialReference: v.string(),
    }),
  }),
  v.object({
    allowed: v.literal(false),
    code: v.string(),
    // How the durable worker must treat the denial (never blanket TERMINAL).
    disposition: v.string(),
  }),
);

type RouteArgs = {
  productId: string;
  tenantId: string;
  environment: string;
  hubRoutingIdentity: string;
  operation: string;
  scope: string;
  contractVersion: string;
  apiVersion: string;
  now: number;
};

/**
 * The shared routing evaluation: onboarding decision + governance controls.
 * It performs NO authentication — callers must have already authenticated and
 * authorized the request (see `route` for the user-identity path and
 * `routeForService` for the delegated service-boundary path).
 */
async function evaluateRoute(ctx: QueryCtx, args: RouteArgs) {
  // Exact binding lookup on the composite index. 0 rows → no onboarding for
  // this exact binding; 1 row → the routing authority; >1 rows → conflicting
  // authority (fail closed). Never `.first()`, never a bounded `.take(N)`
  // scan whose limit could hide a conflicting sibling. The environment is part
  // of the binding key, so a missing exact binding is reported by the pure
  // decision as PRODUCT_DENIED (the product is not onboarded for that
  // environment) — no silent environment escalation is possible.
  const rows = await ctx.db
    .query('productOnboardings')
    .withIndex('by_productId_tenantId_environment', (q) =>
      q
        .eq('productId', args.productId)
        .eq('tenantId', args.tenantId)
        .eq('environment', args.environment),
    )
    .take(2);
  // Conflicting authorization: more than one onboarding claims the same exact
  // binding. Fail closed rather than pick one.
  if (rows.length > 1) {
    return {
      allowed: false as const,
      code: 'CONFLICT' as const,
      disposition: 'TERMINAL' as const,
    };
  }
  const record = rows[0] ?? null;
  const onboarding: ProductOnboardingRecord | null = record
    ? {
        productId: record.productId,
        tenantId: record.tenantId,
        environment: record.environment,
        hubRoutingIdentity: record.hubRoutingIdentity,
        allowedScopes: record.allowedScopes,
        allowedOperations: record.allowedOperations,
        credentialReference: record.credentialReference,
        contractVersion: record.contractVersion,
        state: record.state,
        history: record.history,
        ...(record.credentialExpiresAt !== undefined
          ? { credentialExpiresAt: record.credentialExpiresAt }
          : {}),
      }
    : null;
  const decision = decideRouting(
    {
      productId: args.productId,
      tenantId: args.tenantId,
      environment: args.environment,
      hubRoutingIdentity: args.hubRoutingIdentity,
      operation: args.operation,
      scope: args.scope,
      contractVersion: args.contractVersion,
      apiVersion: args.apiVersion,
    },
    onboarding,
    args.now,
  );
  if (!decision.allowed) {
    return {
      allowed: false as const,
      code: decision.code,
      disposition: decision.disposition,
    };
  }
  // -----------------------------------------------------------------------
  // Governance controls (Phase 8 final runtime readiness).
  //
  // Evaluated from server-authoritative records, never from caller input.
  // Connector/vendor scope is derived from the service's connector
  // subscriptions; the billing period is derived from the trusted `now`.
  //
  //   * credential revocation  -> TERMINAL (permanent, unbypassable)
  //   * kill switch            -> HELD     (temporary, budget-free, resumable)
  //   * vendor shutdown        -> HELD     (temporary, budget-free, resumable)
  //   * spend limit BLOCK/THROTTLE -> HELD (temporary, budget-free, resumable)
  //
  // A temporary governance block preserves the accepted job; it never
  // discards it and never consumes its retry budget.
  // -----------------------------------------------------------------------
  const serviceId = args.hubRoutingIdentity;
  const credentialReference = decision.route.credentialReference;

  // 1. Credential revocation. Permanent: a revoked credential can never be
  //    used to dispatch, regardless of onboarding state.
  const credentials = await ctx.db
    .query('credentialVersions')
    .withIndex('by_keyId', (q) => q.eq('keyId', credentialReference))
    .take(20);
  if (credentials.some((c) => c.state === 'REVOKED')) {
    return {
      allowed: false as const,
      code: 'CREDENTIAL_REVOKED' as const,
      disposition: 'TERMINAL' as const,
    };
  }

  // 1a. Credential authority (SEC-01). A credential reference is only usable
  //     when it resolves to a PROVISIONED, ACTIVE credential version bound to
  //     THIS service identity. The absence of a provisioned version is a
  //     denial, never a pass: an unprovisioned reference must never be
  //     forwarded to a destination. A reference that has been retired (or is
  //     still PENDING activation) is equally unusable.
  const activeCredential = credentials.some(
    (c) => c.state === 'ACTIVE' && c.serviceId === serviceId && c.keyId === credentialReference,
  );
  if (!activeCredential) {
    return {
      allowed: false as const,
      code: 'AUTHENTICATION_FAILED' as const,
      disposition: 'TERMINAL' as const,
    };
  }

  // 2. Service-scoped kill switch.
  const serviceSwitches = await ctx.db
    .query('killSwitches')
    .withIndex('by_scope_target', (q) => q.eq('scope', 'SERVICE').eq('targetId', serviceId))
    .take(2);
  if (serviceSwitches.some((k) => k.engaged)) {
    return {
      allowed: false as const,
      code: 'KILL_SWITCH_ENGAGED' as const,
      disposition: 'HELD' as const,
    };
  }

  // 3. Control-plane-wide kill switch (global).
  const controlPlaneSwitches = await ctx.db
    .query('killSwitches')
    .withIndex('by_scope_target', (q) => q.eq('scope', 'CONTROL_PLANE').eq('targetId', 'global'))
    .take(2);
  if (controlPlaneSwitches.some((k) => k.engaged)) {
    return {
      allowed: false as const,
      code: 'KILL_SWITCH_ENGAGED' as const,
      disposition: 'HELD' as const,
    };
  }

  // 4. Connector-scoped controls derived from the service's connectors.
  const billingPeriod = billingPeriodFromEpochMs(args.now);
  const connectors = await ctx.db
    .query('connectorSubscriptions')
    .withIndex('by_serviceId', (q) => q.eq('serviceId', serviceId))
    .take(50);
  for (const connector of connectors) {
    const connectorSwitches = await ctx.db
      .query('killSwitches')
      .withIndex('by_scope_target', (q) =>
        q.eq('scope', 'CONNECTOR').eq('targetId', connector.connectorId),
      )
      .take(2);
    if (connectorSwitches.some((k) => k.engaged)) {
      return {
        allowed: false as const,
        code: 'KILL_SWITCH_ENGAGED' as const,
        disposition: 'HELD' as const,
      };
    }
    const shutdowns = await ctx.db
      .query('vendorShutdownControls')
      .withIndex('by_vendorId', (q) => q.eq('vendorId', connector.vendorId))
      .take(20);
    if (
      shutdowns.some(
        (s) =>
          s.status === 'ACTIVE' &&
          (s.connectorId === undefined || s.connectorId === connector.connectorId),
      )
    ) {
      return {
        allowed: false as const,
        code: 'VENDOR_SHUTDOWN' as const,
        disposition: 'HELD' as const,
      };
    }
    const limits = await ctx.db
      .query('spendingLimits')
      .withIndex('by_connectorId_billingPeriod', (q) =>
        q.eq('connectorId', connector.connectorId).eq('billingPeriod', billingPeriod),
      )
      .take(2);
    for (const limit of limits) {
      if (
        (limit.action === 'BLOCK' || limit.action === 'THROTTLE') &&
        limit.consumedMinor >= limit.limitMinor
      ) {
        return {
          allowed: false as const,
          code: 'SPEND_LIMIT_BLOCKED' as const,
          disposition: 'HELD' as const,
        };
      }
    }
  }

  return { allowed: true as const, route: decision.route };
}

/**
 * The user-identity routing authority (unchanged contract): the caller must be
 * a verified, durably-authorized principal with service scope for the routing
 * identity.
 */
export const route = internalQuery({
  args: routeArgs,
  returns: routeDecisionValidator,
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireServiceScope(authz, args.hubRoutingIdentity);
    return await evaluateRoute(ctx, args);
  },
});

/**
 * The delegated SERVICE-boundary routing authority.
 *
 * Used by the bearer-authenticated Hub-internal routing gate
 * (`convex/http.ts` → `/internal/routing-gate/route`), which has no end-user
 * identity. The caller passes the boundary's own service id (`gateServiceId`),
 * which is resolved against a durable `principalAuthorizations` record and must
 * be an ACTIVE SERVICE principal explicitly delegated (a) routing authority for
 * the target `hubRoutingIdentity` and (b) the requested `environment`.
 *
 * This grants no administrative authority: it returns exactly the same bounded
 * routing decision as `route`, and it is reachable only from an internal
 * function (never client-callable, never a public Convex function).
 */
export const routeForService = internalQuery({
  args: {
    ...routeArgs,
    gateServiceId: v.string(),
  },
  returns: routeDecisionValidator,
  handler: async (ctx, args) => {
    await requireServiceDelegation(
      ctx,
      args.gateServiceId,
      args.hubRoutingIdentity,
      args.environment,
    );
    return await evaluateRoute(ctx, args);
  },
});

// Re-exported so the routing vocabulary has a single import surface.
export { isOnboardingState, verifyTransitionHistory };
