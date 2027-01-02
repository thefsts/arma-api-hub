// Durable principal-authorization bindings: bootstrap + governed provisioning.
//
// SECURITY MODEL (ADR-0005)
// -------------------------
// The API Hub derives every authorization decision from durable
// `principalAuthorizations` records (see convex/lib/authz.ts). This module is
// the ONLY writer of those records. Before this module existed the table was
// read but never written, so the authorization layer could never be booted:
// every caller failed closed with FORBIDDEN because no binding could exist.
//
// Every function here is INTERNAL. Per ADR-0005 the control plane is not
// client-callable, so provisioning a binding is a privileged deployment-admin
// operation, exactly like `serviceIdentities.create` and `audit.write`. Internal
// functions are unreachable from the public internet; they can only be invoked
// by a deployment administrator (Convex CLI / dashboard with admin authority).
//
// Two provisioning paths, deliberately separated:
//
//   * `bootstrap` — single-use creation of the ONE global HUMAN owner/admin
//     binding. It fails closed as soon as any ACTIVE HUMAN global binding
//     exists, so it cannot be replayed to mint additional global
//     administrators. This is the API Hub equivalent of Compliance Core's
//     single-use `bootstrap:initialize`.
//
//   * `create` — governed creation of a SCOPED binding (HUMAN or SERVICE).
//     It refuses to create a global binding (only `bootstrap` may mint the one
//     global admin) and refuses to grant `global` to a SERVICE principal, which
//     `resolveAuthorizationContext` would reject anyway. Scoped bindings carry
//     an explicit system/service/tenant/customer/capability/environment scope.
//
// Lifecycle transitions (`setState`, `revoke`) are audited. Every write emits a
// redaction-safe audit event; no secret material is ever accepted or stored.

import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import {
  authorizationStateValidator,
  environmentValidator,
  principalTypeValidator,
  roleValidator,
} from './lib/validators';
import { principalAuthorizationDoc } from './lib/returns';
import { requireAuthorizationContext, requireRole } from './lib/authz';
import { writeAuditEvent } from './lib/audit';
import { fail } from './lib/errors';

/** Maximum rows scanned when enforcing the single-use bootstrap invariant. */
const BOOTSTRAP_SCAN_LIMIT = 500;

/**
 * True when a HUMAN global binding already exists in ANY lifecycle state.
 *
 * Bootstrap is strictly single-use: a revoked or suspended global owner does
 * not re-open bootstrap, so the one global owner can never be re-minted by
 * replaying this mutation. If the bounded scan cannot prove the invariant
 * (more HUMAN bindings than the scan limit), it fails closed.
 */
async function hasHumanGlobal(ctx: MutationCtx): Promise<boolean> {
  const humans = await ctx.db
    .query('principalAuthorizations')
    .withIndex('by_principalType', (q) => q.eq('principalType', 'HUMAN'))
    .take(BOOTSTRAP_SCAN_LIMIT);
  for (const record of humans) {
    if (record.global) return true;
  }
  if (humans.length >= BOOTSTRAP_SCAN_LIMIT) {
    fail(
      'CONFLICT',
      'Bootstrap invariant cannot be proven: too many HUMAN bindings to scan; refusing to mint a global owner.',
    );
  }
  return false;
}

/**
 * Single-use bootstrap of the one global FSTS owner/admin authorization.
 *
 * Fails closed when any ACTIVE HUMAN global binding already exists, so the
 * bootstrap can never be replayed. The created binding is HUMAN + global +
 * ACTIVE and is attributed in the audit log.
 */
export const bootstrap = internalMutation({
  args: {
    principalId: v.string(),
    roles: v.array(roleValidator),
    environments: v.optional(v.array(environmentValidator)),
    systemIds: v.optional(v.array(v.string())),
    serviceIds: v.optional(v.array(v.string())),
    tenantIds: v.optional(v.array(v.string())),
    customerRefs: v.optional(v.array(v.string())),
    capabilities: v.optional(v.array(v.string())),
    actor: v.optional(v.string()),
  },
  returns: v.id('principalAuthorizations'),
  handler: async (ctx, args) => {
    const principalId = args.principalId.trim();
    if (principalId.length === 0) {
      fail('VALIDATION_FAILED', 'principalId is required.');
    }
    if (args.roles.length === 0) {
      fail('VALIDATION_FAILED', 'At least one role is required.');
    }

    if (await hasHumanGlobal(ctx)) {
      fail(
        'CONFLICT',
        'A global owner/admin authorization already exists; bootstrap is single-use.',
      );
    }

    const existing = await ctx.db
      .query('principalAuthorizations')
      .withIndex('by_principalId_state', (q) =>
        q.eq('principalId', principalId).eq('state', 'ACTIVE'),
      )
      .first();
    if (existing) {
      fail('CONFLICT', 'An active authorization binding already exists for this principal.', {
        principalId,
      });
    }

    const now = Date.now();
    const id = await ctx.db.insert('principalAuthorizations', {
      principalId,
      principalType: 'HUMAN',
      roles: args.roles,
      global: true,
      systemIds: args.systemIds ?? [],
      serviceIds: args.serviceIds ?? [],
      tenantIds: args.tenantIds ?? [],
      customerRefs: args.customerRefs ?? [],
      capabilities: args.capabilities ?? [],
      environments: args.environments ?? ['DEVELOPMENT'],
      state: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditEvent(ctx, {
      actor: args.actor ?? 'bootstrap',
      action: 'principalAuthorization.bootstrap',
      targetType: 'principalAuthorization',
      targetId: principalId,
      outcome: 'SUCCESS',
      metadata: {
        scope: 'global',
        status: 'ACTIVE',
        action: 'bootstrap',
        environment: 'DEVELOPMENT',
      },
    });

    return id;
  },
});

/**
 * Governed creation of a SCOPED authorization binding (HUMAN or SERVICE).
 *
 * Refuses `global: true` — only `bootstrap` may mint the one global admin — and
 * refuses to grant `global` to a SERVICE principal. A duplicate ACTIVE binding
 * for the same principal fails closed.
 */
export const create = internalMutation({
  args: {
    principalId: v.string(),
    principalType: principalTypeValidator,
    roles: v.array(roleValidator),
    systemIds: v.optional(v.array(v.string())),
    serviceIds: v.optional(v.array(v.string())),
    tenantIds: v.optional(v.array(v.string())),
    customerRefs: v.optional(v.array(v.string())),
    capabilities: v.optional(v.array(v.string())),
    environments: v.optional(v.array(environmentValidator)),
    actor: v.optional(v.string()),
  },
  returns: v.id('principalAuthorizations'),
  handler: async (ctx, args) => {
    const principalId = args.principalId.trim();
    if (principalId.length === 0) {
      fail('VALIDATION_FAILED', 'principalId is required.');
    }
    if (args.roles.length === 0) {
      fail('VALIDATION_FAILED', 'At least one role is required.');
    }
    if (args.principalType === 'SERVICE' && args.roles.includes('admin')) {
      fail('VALIDATION_FAILED', 'A service principal cannot hold the admin role.');
    }

    const existing = await ctx.db
      .query('principalAuthorizations')
      .withIndex('by_principalId_state', (q) =>
        q.eq('principalId', principalId).eq('state', 'ACTIVE'),
      )
      .first();
    if (existing) {
      fail('CONFLICT', 'An active authorization binding already exists for this principal.', {
        principalId,
      });
    }

    const now = Date.now();
    const id = await ctx.db.insert('principalAuthorizations', {
      principalId,
      principalType: args.principalType,
      roles: args.roles,
      // Scoped bindings are never global. The single global admin is created by
      // `bootstrap` only.
      global: false,
      systemIds: args.systemIds ?? [],
      serviceIds: args.serviceIds ?? [],
      tenantIds: args.tenantIds ?? [],
      customerRefs: args.customerRefs ?? [],
      capabilities: args.capabilities ?? [],
      environments: args.environments ?? ['DEVELOPMENT'],
      state: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditEvent(ctx, {
      actor: args.actor ?? 'provisioning',
      action: 'principalAuthorization.create',
      targetType: 'principalAuthorization',
      targetId: principalId,
      outcome: 'SUCCESS',
      metadata: {
        scope: 'scoped',
        status: 'ACTIVE',
        action: 'create',
        environment: (args.environments ?? ['DEVELOPMENT'])[0] ?? 'DEVELOPMENT',
      },
    });

    return id;
  },
});

/**
 * Governed update of a SCOPED authorization binding's scope and roles.
 *
 * This is the missing update path for an existing ACTIVE binding. `create`
 * fails CONFLICT on a duplicate ACTIVE binding, so a scoped binding (for
 * example a product service principal that must be narrowed to a tenant) could
 * not previously be adjusted without a destructive revoke-and-recreate.
 * `update` patches an existing ACTIVE, non-global binding in place and audits
 * the change.
 *
 * Invariants preserved:
 *   * Global bindings are bootstrap-only — never updated here.
 *   * Only ACTIVE bindings may be updated; a SUSPENDED or REVOKED binding must
 *     be re-provisioned through `create` after review.
 *   * A SERVICE principal can never hold the `admin` role.
 *   * At least one mutable field must be supplied (no no-op writes).
 */
export const update = internalMutation({
  args: {
    principalId: v.string(),
    roles: v.optional(v.array(roleValidator)),
    systemIds: v.optional(v.array(v.string())),
    serviceIds: v.optional(v.array(v.string())),
    tenantIds: v.optional(v.array(v.string())),
    customerRefs: v.optional(v.array(v.string())),
    capabilities: v.optional(v.array(v.string())),
    environments: v.optional(v.array(environmentValidator)),
    actor: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query('principalAuthorizations')
      .withIndex('by_principalId', (q) => q.eq('principalId', args.principalId))
      .first();
    if (!record) {
      fail('NOT_FOUND', 'Authorization binding not found.', { principalId: args.principalId });
    }
    if (record.global) {
      fail('CONFLICT', 'Global bindings are managed by bootstrap only and cannot be updated.', {
        principalId: args.principalId,
      });
    }
    if (record.state !== 'ACTIVE') {
      fail(
        'CONFLICT',
        'Only ACTIVE bindings can be updated; re-provision a suspended or revoked binding.',
        { principalId: args.principalId, state: record.state },
      );
    }

    const nextRoles = args.roles ?? record.roles;
    if (nextRoles.length === 0) {
      fail('VALIDATION_FAILED', 'At least one role is required.');
    }
    if (record.principalType === 'SERVICE' && nextRoles.includes('admin')) {
      fail('VALIDATION_FAILED', 'A service principal cannot hold the admin role.');
    }

    const patch: {
      updatedAt: number;
      roles?: typeof record.roles;
      systemIds?: string[];
      serviceIds?: string[];
      tenantIds?: string[];
      customerRefs?: string[];
      capabilities?: string[];
      environments?: typeof record.environments;
    } = { updatedAt: Date.now() };
    const changedFields: string[] = [];

    if (args.roles !== undefined) {
      patch.roles = args.roles;
      changedFields.push('roles');
    }
    if (args.systemIds !== undefined) {
      patch.systemIds = args.systemIds;
      changedFields.push('systemIds');
    }
    if (args.serviceIds !== undefined) {
      patch.serviceIds = args.serviceIds;
      changedFields.push('serviceIds');
    }
    if (args.tenantIds !== undefined) {
      patch.tenantIds = args.tenantIds;
      changedFields.push('tenantIds');
    }
    if (args.customerRefs !== undefined) {
      patch.customerRefs = args.customerRefs;
      changedFields.push('customerRefs');
    }
    if (args.capabilities !== undefined) {
      patch.capabilities = args.capabilities;
      changedFields.push('capabilities');
    }
    if (args.environments !== undefined) {
      patch.environments = args.environments;
      changedFields.push('environments');
    }

    if (changedFields.length === 0) {
      fail('VALIDATION_FAILED', 'At least one field to update is required.');
    }

    await ctx.db.patch(record._id, patch);

    await writeAuditEvent(ctx, {
      actor: args.actor ?? 'provisioning',
      action: 'principalAuthorization.update',
      targetType: 'principalAuthorization',
      targetId: record.principalId,
      outcome: 'SUCCESS',
      metadata: {
        action: 'update',
        status: record.state,
        changedFields: changedFields.join(','),
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
      },
    });

    return record.principalId;
  },
});

/** Transition an existing binding's lifecycle state (ACTIVE/SUSPENDED/REVOKED). */
export const setState = internalMutation({
  args: {
    principalId: v.string(),
    state: authorizationStateValidator,
    actor: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query('principalAuthorizations')
      .withIndex('by_principalId', (q) => q.eq('principalId', args.principalId))
      .first();
    if (!record) {
      fail('NOT_FOUND', 'Authorization binding not found.', { principalId: args.principalId });
    }
    await ctx.db.patch(record._id, { state: args.state, updatedAt: Date.now() });
    await writeAuditEvent(ctx, {
      actor: args.actor ?? 'provisioning',
      action: 'principalAuthorization.setState',
      targetType: 'principalAuthorization',
      targetId: args.principalId,
      outcome: 'SUCCESS',
      metadata: { status: args.state, action: 'setState' },
    });
    return record.principalId;
  },
});

/** Revoke an existing binding with a recorded reason. */
export const revoke = internalMutation({
  args: {
    principalId: v.string(),
    reason: v.string(),
    actor: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query('principalAuthorizations')
      .withIndex('by_principalId', (q) => q.eq('principalId', args.principalId))
      .first();
    if (!record) {
      fail('NOT_FOUND', 'Authorization binding not found.', { principalId: args.principalId });
    }
    await ctx.db.patch(record._id, { state: 'REVOKED', updatedAt: Date.now() });
    await writeAuditEvent(ctx, {
      actor: args.actor ?? 'provisioning',
      action: 'principalAuthorization.revoke',
      targetType: 'principalAuthorization',
      targetId: args.principalId,
      outcome: 'SUCCESS',
      metadata: { status: 'REVOKED', action: 'revoke', reason: args.reason },
    });
    return record.principalId;
  },
});

/** Read the active binding for a principal (internal, authorization-gated). */
export const getByPrincipalId = internalQuery({
  args: { principalId: v.string() },
  returns: v.union(principalAuthorizationDoc, v.null()),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, ['admin', 'operator', 'viewer']);
    return await ctx.db
      .query('principalAuthorizations')
      .withIndex('by_principalId_state', (q) =>
        q.eq('principalId', args.principalId).eq('state', 'ACTIVE'),
      )
      .first();
  },
});

/** List bindings (internal, authorization-gated, bounded). */
export const list = internalQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(principalAuthorizationDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, ['admin', 'operator', 'viewer']);
    const limit = Math.min(Math.max(args.limit ?? 100, 1), 500);
    return await ctx.db.query('principalAuthorizations').take(limit);
  },
});
