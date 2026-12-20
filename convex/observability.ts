// ARMA API Hub — production operations / observability (Phase 9).
//
// The Hub records what it TRANSPORTED: governed request/response observations,
// hop timings, bounded failure codes, retry/replay/rate-limit facts, dependency
// availability snapshots, INTERNAL operational SLO windows, and API-Hub-owned
// transport cost. It does NOT record compliance verdicts, raw evidence, request
// bodies, signatures, secrets, or credentials.
//
// LOCKED ARCHITECTURE: PRODUCT -> ARMA API HUB -> FSTS COMPLIANCE CORE -> HUB ->
// PRODUCT. The Hub transports; the Core decides. A transport outcome is NEVER a
// compliance verdict. Every stored row carries `complianceClaim: 'NONE'` and
// `certificationClaim: 'NONE'` as literals so a caller cannot claim otherwise.
//
// All functions are INTERNAL: none is client-callable. Reads enforce the
// caller's server-derived service/tenant/environment scope. Writes are
// privileged internal mutations invoked by the Hub transport or worker.

import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import {
  componentHealthInputValidator,
  dependencyHealthInputValidator,
  observationInputValidator,
  operationalEventInputValidator,
  operationalMetricsInputValidator,
  sloWindowInputValidator,
} from './lib/validators';
import {
  requireAuthorizationContext,
  requireEnvironment,
  requireRole,
  requireServiceScope,
  requireTenantScope,
} from './lib/authz';
import { fail } from './lib/errors';
import {
  componentHealthSnapshotDoc,
  dependencyHealthSnapshotDoc,
  operationalEventDoc,
  operationalMetricsWindowDoc,
  sloWindowDoc,
  transportObservationDoc,
} from './lib/returns';

const WRITER_ROLES = ['admin', 'operator', 'service'] as const;
const READER_ROLES = ['admin', 'operator', 'service', 'viewer'] as const;

/** Bound a caller-supplied limit to a safe range. */
function boundedLimit(limit: number | undefined, fallback: number, max: number): number {
  return Math.min(Math.max(limit ?? fallback, 1), max);
}

/**
 * Record one transport observation. Privileged internal mutation. The caller
 * supplies the retention resolution (`retentionPolicyRef` + `expiresAt`) that
 * was computed from environment + data classification; nothing is hardcoded
 * here.
 */
export const recordObservation = internalMutation({
  args: {
    observation: observationInputValidator,
    retentionPolicyRef: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    if (args.observation.environment !== undefined) {
      requireEnvironment(authz, args.observation.environment);
    }
    const existing = await ctx.db
      .query('transportObservations')
      .withIndex('by_observationId', (q) => q.eq('observationId', args.observation.observationId))
      .first();
    if (existing) {
      fail('CONFLICT', 'A transport observation with this id already exists.', {
        observationId: args.observation.observationId,
      });
    }
    await ctx.db.insert('transportObservations', {
      ...args.observation,
      ...(args.retentionPolicyRef !== undefined
        ? { retentionPolicyRef: args.retentionPolicyRef }
        : {}),
      ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
    });
    return args.observation.observationId;
  },
});

/**
 * Record a governed hop observation. Enforces that the observation is a HOP and
 * names one of the four governed hops. Privileged internal mutation.
 */
export const recordHop = internalMutation({
  args: {
    observation: observationInputValidator,
    retentionPolicyRef: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    if (args.observation.kind !== 'HOP') {
      fail('VALIDATION_FAILED', 'recordHop requires an observation of kind HOP.', {
        kind: args.observation.kind,
      });
    }
    if (args.observation.hop === undefined) {
      fail('VALIDATION_FAILED', 'recordHop requires a hop value.');
    }
    if (args.observation.environment !== undefined) {
      requireEnvironment(authz, args.observation.environment);
    }
    const existing = await ctx.db
      .query('transportObservations')
      .withIndex('by_observationId', (q) => q.eq('observationId', args.observation.observationId))
      .first();
    if (existing) {
      fail('CONFLICT', 'A transport observation with this id already exists.', {
        observationId: args.observation.observationId,
      });
    }
    await ctx.db.insert('transportObservations', {
      ...args.observation,
      ...(args.retentionPolicyRef !== undefined
        ? { retentionPolicyRef: args.retentionPolicyRef }
        : {}),
      ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
    });
    return args.observation.observationId;
  },
});

/**
 * Return the full trace for a caller correlation reference, scoped to a single
 * (service, tenant, product). The caller correlation reference is an untrusted
 * lookup key only: the Hub-minted `traceId` remains the authoritative identity.
 * Cross-tenant / cross-product reads fail closed.
 */
export const getTraceByCorrelation = internalQuery({
  args: {
    serviceId: v.string(),
    tenantId: v.string(),
    productId: v.string(),
    callerCorrelationRef: v.string(),
    limit: v.optional(v.number()),
  },
  returns: v.array(transportObservationDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireTenantScope(authz, args.tenantId);
    const limit = boundedLimit(args.limit, 200, 1000);

    // Locate the Hub-minted trace id from the caller reference within the
    // caller's own tenant. Bounded scan; no `.filter()`.
    const tenantRows = await ctx.db
      .query('transportObservations')
      .withIndex('by_tenantId_observedAt', (q) => q.eq('tenantId', args.tenantId))
      .take(limit);
    const anchor = tenantRows.find(
      (row) =>
        row.callerCorrelationRef === args.callerCorrelationRef &&
        row.productId === args.productId &&
        typeof row.traceId === 'string',
    );
    if (!anchor) return [];

    const traceRows = await ctx.db
      .query('transportObservations')
      .withIndex('by_traceId_observedAt', (q) => q.eq('traceId', anchor.traceId))
      .take(limit);

    // Defence in depth: never return a row outside the caller's tenant/product
    // even if a trace id were ever reused across a boundary.
    return traceRows
      .filter((row) => row.tenantId === args.tenantId && row.productId === args.productId)
      .sort((a, b) => a.observedAt - b.observedAt);
  },
});

/**
 * List bounded failures for a tenant within a time window. Returns only rows
 * carrying a bounded failure code. Privileged internal query.
 */
export const listFailuresByWindow = internalQuery({
  args: {
    serviceId: v.string(),
    tenantId: v.string(),
    from: v.number(),
    to: v.number(),
    limit: v.optional(v.number()),
  },
  returns: v.array(transportObservationDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireTenantScope(authz, args.tenantId);
    if (args.to < args.from) {
      fail('VALIDATION_FAILED', 'Window end must not precede window start.');
    }
    const limit = boundedLimit(args.limit, 200, 1000);
    const rows = await ctx.db
      .query('transportObservations')
      .withIndex('by_tenantId_observedAt', (q) =>
        q.eq('tenantId', args.tenantId).gte('observedAt', args.from).lte('observedAt', args.to),
      )
      .take(limit);
    return rows.filter((row) => row.errorCode !== undefined);
  },
});

/**
 * Return the most recent availability snapshots for one dependency, newest
 * first. Privileged internal query.
 */
export const getDependencyHealth = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    dependencyId: v.string(),
    limit: v.optional(v.number()),
  },
  returns: v.array(dependencyHealthSnapshotDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    const limit = boundedLimit(args.limit, 50, 200);
    const rows = await ctx.db
      .query('dependencyHealthSnapshots')
      .withIndex('by_dependencyId_observedAt', (q) => q.eq('dependencyId', args.dependencyId))
      .order('desc')
      .take(limit);
    return rows.filter((row) => row.environment === args.environment);
  },
});

/**
 * Derive the current operational state of the Hub for an environment from the
 * latest snapshot per dependency. Fail-closed: UNKNOWN never silently becomes
 * AVAILABLE. `complianceClaim` is always NONE.
 */
export const getServiceHealth = internalQuery({
  args: { serviceId: v.string(), environment: v.string() },
  returns: v.object({
    state: v.union(
      v.literal('AVAILABLE'),
      v.literal('DEGRADED'),
      v.literal('UNAVAILABLE'),
      v.literal('UNKNOWN'),
    ),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
    dependencies: v.array(
      v.object({
        dependencyId: v.string(),
        dependencyType: v.string(),
        state: v.string(),
        observedAt: v.number(),
      }),
    ),
    reasons: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);

    const rows = await ctx.db
      .query('dependencyHealthSnapshots')
      .withIndex('by_environment_observedAt', (q) => q.eq('environment', args.environment))
      .order('desc')
      .take(500);

    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.dependencyId)) latest.set(row.dependencyId, row);
    }

    const dependencies = [...latest.values()].map((row) => ({
      dependencyId: row.dependencyId,
      dependencyType: row.dependencyType,
      state: row.state,
      observedAt: row.observedAt,
    }));

    const reasons: string[] = [];
    let state: 'AVAILABLE' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN' = 'AVAILABLE';

    if (dependencies.length === 0) {
      state = 'UNKNOWN';
      reasons.push('NO_DEPENDENCY_OBSERVATIONS');
    } else {
      const mandatory = dependencies.filter((d) => d.dependencyType === 'CORE');
      if (mandatory.some((d) => d.state === 'UNAVAILABLE')) {
        state = 'UNAVAILABLE';
        reasons.push('MANDATORY_DEPENDENCY_UNAVAILABLE');
      } else if (mandatory.some((d) => d.state === 'UNKNOWN')) {
        state = 'UNKNOWN';
        reasons.push('MANDATORY_DEPENDENCY_UNKNOWN');
      } else if (dependencies.some((d) => d.state === 'DEGRADED')) {
        state = 'DEGRADED';
        reasons.push('DEPENDENCY_DEGRADED');
      } else if (dependencies.some((d) => d.state === 'UNKNOWN')) {
        state = 'UNKNOWN';
        reasons.push('DEPENDENCY_UNKNOWN');
      } else {
        state = 'AVAILABLE';
        reasons.push('ALL_DEPENDENCIES_AVAILABLE');
      }
    }

    return {
      state,
      complianceClaim: 'NONE' as const,
      certificationClaim: 'NONE' as const,
      dependencies,
      reasons,
    };
  },
});

/** Record a dependency availability snapshot. Privileged internal mutation. */
export const recordDependencyHealth = internalMutation({
  args: { snapshot: dependencyHealthInputValidator },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireEnvironment(authz, args.snapshot.environment);
    const existing = await ctx.db
      .query('dependencyHealthSnapshots')
      .withIndex('by_snapshotId', (q) => q.eq('snapshotId', args.snapshot.snapshotId))
      .first();
    if (existing) {
      fail('CONFLICT', 'A dependency health snapshot with this id already exists.', {
        snapshotId: args.snapshot.snapshotId,
      });
    }
    await ctx.db.insert('dependencyHealthSnapshots', {
      ...args.snapshot,
    });
    return args.snapshot.snapshotId;
  },
});

/**
 * Persist a computed INTERNAL operational SLO window. `targetClass` is the
 * literal INTERNAL_OPERATIONAL_TARGET; this is not an SLA or certification.
 * Privileged internal mutation (worker-invoked).
 */
export const computeSloWindow = internalMutation({
  args: { window: sloWindowInputValidator },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    if (args.window.windowEnd < args.window.windowStart) {
      fail('VALIDATION_FAILED', 'SLO window end must not precede window start.');
    }
    const existing = await ctx.db
      .query('sloWindows')
      .withIndex('by_windowId', (q) => q.eq('windowId', args.window.windowId))
      .first();
    if (existing) {
      fail('CONFLICT', 'An SLO window with this id already exists.', {
        windowId: args.window.windowId,
      });
    }
    await ctx.db.insert('sloWindows', { ...args.window, createdAt: Date.now() });
    return args.window.windowId;
  },
});

/** List INTERNAL operational SLO windows in a time range. Internal query. */
export const getSloWindows = internalQuery({
  args: {
    serviceId: v.string(),
    from: v.number(),
    to: v.number(),
    limit: v.optional(v.number()),
  },
  returns: v.array(sloWindowDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    if (args.to < args.from) {
      fail('VALIDATION_FAILED', 'Window end must not precede window start.');
    }
    const limit = boundedLimit(args.limit, 100, 500);
    return await ctx.db
      .query('sloWindows')
      .withIndex('by_windowStart', (q) =>
        q.gte('windowStart', args.from).lte('windowStart', args.to),
      )
      .order('desc')
      .take(limit);
  },
});

/**
 * Purge observations whose governed retention window has elapsed. Worker
 * internal mutation. `now` is supplied explicitly so the operation is
 * deterministic and testable.
 */
export const purgeExpiredObservations = internalMutation({
  args: { now: v.number(), limit: v.optional(v.number()) },
  returns: v.number(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    const limit = boundedLimit(args.limit, 500, 2000);
    const expired = await ctx.db
      .query('transportObservations')
      .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
      .take(limit);
    let purged = 0;
    for (const row of expired) {
      // Fail-closed retention: a row whose retention policy could not be
      // resolved has no `expiresAt` and must never be treated as expired.
      if (row.expiresAt === undefined) continue;
      await ctx.db.delete(row._id);
      purged += 1;
    }
    return purged;
  },
});

// ============================================================================
// Operational events, component health, readiness, and operational metrics
// (Phase 9, Chat 3).
//
// These extend the transport observation stream with bounded operational
// signals. Every row carries complianceClaim=NONE and certificationClaim=NONE.
// Category and severity are derived server-side from the closed event kind; a
// caller cannot assert them. No free-text payload field exists.
// ============================================================================

/** Fixed category per operational event kind. Mirrors @arma/observability. */
const EVENT_CATEGORY_BY_KIND: Record<string, string> = {
  CREDENTIAL_EXPIRING: 'CREDENTIAL',
  CREDENTIAL_REVOKED: 'CREDENTIAL',
  KILL_SWITCH_ENGAGED: 'KILL_SWITCH',
  KILL_SWITCH_RELEASED: 'KILL_SWITCH',
  VENDOR_SHUTDOWN_ACTIVATED: 'VENDOR',
  VENDOR_SHUTDOWN_RELEASED: 'VENDOR',
  SPENDING_LIMIT_WARNING: 'SPENDING',
  SPENDING_LIMIT_THROTTLED: 'SPENDING',
  SPENDING_LIMIT_BLOCKED: 'SPENDING',
  INCIDENT_OPENED: 'INCIDENT',
  INCIDENT_RESOLVED: 'INCIDENT',
  RECONCILIATION_REQUIRED: 'RECONCILIATION',
  RECONCILIATION_RESOLVED: 'RECONCILIATION',
};

/** Fixed severity per operational event kind. Mirrors @arma/observability. */
const EVENT_SEVERITY_BY_KIND: Record<string, string> = {
  CREDENTIAL_EXPIRING: 'WARNING',
  CREDENTIAL_REVOKED: 'CRITICAL',
  KILL_SWITCH_ENGAGED: 'CRITICAL',
  KILL_SWITCH_RELEASED: 'WARNING',
  VENDOR_SHUTDOWN_ACTIVATED: 'CRITICAL',
  VENDOR_SHUTDOWN_RELEASED: 'WARNING',
  SPENDING_LIMIT_WARNING: 'WARNING',
  SPENDING_LIMIT_THROTTLED: 'WARNING',
  SPENDING_LIMIT_BLOCKED: 'CRITICAL',
  INCIDENT_OPENED: 'CRITICAL',
  INCIDENT_RESOLVED: 'INFO',
  RECONCILIATION_REQUIRED: 'WARNING',
  RECONCILIATION_RESOLVED: 'INFO',
};

const DEFAULT_COMPONENT_FRESHNESS_MS = 60_000;

/**
 * Record one bounded operational event. Privileged internal mutation.
 * Deduplicates on `eventId` so a replayed emission cannot create a second
 * event. Category and severity are derived from the event kind, never trusted
 * from the caller.
 */
export const recordOperationalEvent = internalMutation({
  args: {
    event: operationalEventInputValidator,
    retentionPolicyRef: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireEnvironment(authz, args.event.environment);
    const existing = await ctx.db
      .query('operationalEvents')
      .withIndex('by_eventId', (q) => q.eq('eventId', args.event.eventId))
      .first();
    if (existing) {
      fail('CONFLICT', 'An operational event with this id already exists.', {
        eventId: args.event.eventId,
      });
    }
    const category = EVENT_CATEGORY_BY_KIND[args.event.eventKind];
    const severity = EVENT_SEVERITY_BY_KIND[args.event.eventKind];
    if (category === undefined || severity === undefined) {
      fail('VALIDATION_FAILED', 'Unknown operational event kind.', {
        eventKind: args.event.eventKind,
      });
    }
    await ctx.db.insert('operationalEvents', {
      ...args.event,
      category: category as 'CREDENTIAL',
      severity: severity as 'INFO',
      ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
    });
    return args.event.eventId;
  },
});

/**
 * List bounded operational events for an environment within a time window.
 * Optional filters narrow in memory over the bounded result set; no unbounded
 * scan and no `.filter()` on the database query.
 */
export const listOperationalEvents = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    from: v.number(),
    to: v.number(),
    eventKind: v.optional(v.string()),
    incidentRef: v.optional(v.string()),
    tenantId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.array(operationalEventDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    if (args.tenantId !== undefined) requireTenantScope(authz, args.tenantId);
    if (args.to < args.from) {
      fail('VALIDATION_FAILED', 'Window end must not precede window start.');
    }
    const limit = boundedLimit(args.limit, 200, 1000);
    const rows = await ctx.db
      .query('operationalEvents')
      .withIndex('by_environment_observedAt', (q) =>
        q
          .eq('environment', args.environment as 'DEVELOPMENT')
          .gte('observedAt', args.from)
          .lte('observedAt', args.to),
      )
      .order('desc')
      .take(limit);
    return rows.filter(
      (row) =>
        (args.eventKind === undefined || row.eventKind === args.eventKind) &&
        (args.incidentRef === undefined || row.incidentRef === args.incidentRef) &&
        (args.tenantId === undefined || row.tenantId === args.tenantId),
    );
  },
});

/** Record one component health snapshot. Privileged internal mutation. */
export const recordComponentHealth = internalMutation({
  args: { snapshot: componentHealthInputValidator },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireEnvironment(authz, args.snapshot.environment);
    const existing = await ctx.db
      .query('componentHealthSnapshots')
      .withIndex('by_snapshotId', (q) => q.eq('snapshotId', args.snapshot.snapshotId))
      .first();
    if (existing) {
      fail('CONFLICT', 'A component health snapshot with this id already exists.', {
        snapshotId: args.snapshot.snapshotId,
      });
    }
    await ctx.db.insert('componentHealthSnapshots', { ...args.snapshot });
    return args.snapshot.snapshotId;
  },
});

/**
 * Derive aggregate component health from the latest snapshot per component.
 * Fail-closed ordering mirrors `deriveComponentHealth` in @arma/observability:
 * a stale mandatory component or an unknown state can never yield AVAILABLE.
 */
function deriveComponentAggregate(
  checks: Array<{
    componentId: string;
    componentKind: string;
    mandatory: boolean;
    state: string;
    observedAt: number;
  }>,
  now: number,
  freshnessWindowMs: number,
): { state: 'AVAILABLE' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN'; reasons: string[] } {
  const stale = checks.filter((c) => now - c.observedAt > freshnessWindowMs);
  if (checks.length === 0) return { state: 'UNKNOWN', reasons: ['NO_COMPONENT_OBSERVATIONS'] };
  if (stale.some((c) => c.mandatory)) {
    return { state: 'UNKNOWN', reasons: ['MANDATORY_COMPONENT_STALE'] };
  }
  if (stale.length === checks.length) {
    return { state: 'UNKNOWN', reasons: ['ALL_COMPONENTS_STALE'] };
  }
  if (checks.some((c) => c.mandatory && c.state === 'UNAVAILABLE')) {
    return { state: 'UNAVAILABLE', reasons: ['MANDATORY_COMPONENT_UNAVAILABLE'] };
  }
  if (checks.some((c) => c.mandatory && c.state === 'UNKNOWN')) {
    return { state: 'UNKNOWN', reasons: ['MANDATORY_COMPONENT_UNKNOWN'] };
  }
  if (checks.some((c) => !c.mandatory && c.state === 'UNAVAILABLE')) {
    return { state: 'DEGRADED', reasons: ['OPTIONAL_COMPONENT_UNAVAILABLE'] };
  }
  if (checks.some((c) => c.state === 'UNKNOWN')) {
    return { state: 'UNKNOWN', reasons: ['COMPONENT_UNKNOWN'] };
  }
  if (checks.some((c) => c.state === 'DEGRADED')) {
    return { state: 'DEGRADED', reasons: ['COMPONENT_DEGRADED'] };
  }
  return { state: 'AVAILABLE', reasons: ['ALL_COMPONENTS_AVAILABLE'] };
}

/**
 * Return the latest component health per component for an environment and the
 * derived aggregate state. Privileged internal query.
 */
export const getComponentHealth = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    now: v.number(),
    freshnessWindowMs: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    state: v.union(
      v.literal('AVAILABLE'),
      v.literal('DEGRADED'),
      v.literal('UNAVAILABLE'),
      v.literal('UNKNOWN'),
    ),
    reasons: v.array(v.string()),
    components: v.array(componentHealthSnapshotDoc),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    const limit = boundedLimit(args.limit, 200, 500);
    const freshness = Math.min(
      Math.max(args.freshnessWindowMs ?? DEFAULT_COMPONENT_FRESHNESS_MS, 1000),
      3_600_000,
    );
    const rows = await ctx.db
      .query('componentHealthSnapshots')
      .withIndex('by_environment_observedAt', (q) =>
        q.eq('environment', args.environment as 'DEVELOPMENT'),
      )
      .order('desc')
      .take(limit);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.componentId)) latest.set(row.componentId, row);
    }
    const components = [...latest.values()];
    const aggregate = deriveComponentAggregate(
      components.map((c) => ({
        componentId: c.componentId,
        componentKind: c.componentKind,
        mandatory: c.mandatory,
        state: c.state,
        observedAt: c.observedAt,
      })),
      args.now,
      freshness,
    );
    return {
      state: aggregate.state,
      reasons: aggregate.reasons,
      components,
      complianceClaim: 'NONE' as const,
      certificationClaim: 'NONE' as const,
    };
  },
});

/**
 * Derive service readiness from component health. READY requires AVAILABLE or
 * DEGRADED; UNKNOWN and UNAVAILABLE are NOT_READY. READY != CERTIFIED.
 */
export const getServiceReadiness = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    now: v.number(),
    freshnessWindowMs: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    readiness: v.union(v.literal('READY'), v.literal('NOT_READY')),
    state: v.union(
      v.literal('AVAILABLE'),
      v.literal('DEGRADED'),
      v.literal('UNAVAILABLE'),
      v.literal('UNKNOWN'),
    ),
    reasons: v.array(v.string()),
    blockingComponents: v.array(v.string()),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    const limit = boundedLimit(args.limit, 200, 500);
    const freshness = Math.min(
      Math.max(args.freshnessWindowMs ?? DEFAULT_COMPONENT_FRESHNESS_MS, 1000),
      3_600_000,
    );
    const rows = await ctx.db
      .query('componentHealthSnapshots')
      .withIndex('by_environment_observedAt', (q) =>
        q.eq('environment', args.environment as 'DEVELOPMENT'),
      )
      .order('desc')
      .take(limit);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.componentId)) latest.set(row.componentId, row);
    }
    const components = [...latest.values()];
    const aggregate = deriveComponentAggregate(
      components.map((c) => ({
        componentId: c.componentId,
        componentKind: c.componentKind,
        mandatory: c.mandatory,
        state: c.state,
        observedAt: c.observedAt,
      })),
      args.now,
      freshness,
    );
    const ready = aggregate.state === 'AVAILABLE' || aggregate.state === 'DEGRADED';
    const blocking = components
      .filter(
        (c) =>
          c.mandatory &&
          (c.state === 'UNAVAILABLE' ||
            c.state === 'UNKNOWN' ||
            args.now - c.observedAt > freshness),
      )
      .map((c) => c.componentId);
    const reasons = [...aggregate.reasons];
    if (!ready && blocking.length > 0) reasons.push('MANDATORY_COMPONENT_BLOCKING');
    return {
      readiness: ready ? ('READY' as const) : ('NOT_READY' as const),
      state: aggregate.state,
      reasons,
      blockingComponents: blocking,
      complianceClaim: 'NONE' as const,
      certificationClaim: 'NONE' as const,
    };
  },
});

/** Persist a computed operational metrics window. Privileged internal mutation. */
export const recordOperationalMetrics = internalMutation({
  args: { window: operationalMetricsInputValidator },
  returns: v.string(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireEnvironment(authz, args.window.environment);
    if (args.window.windowEnd < args.window.windowStart) {
      fail('VALIDATION_FAILED', 'Operational metrics window end must not precede start.');
    }
    const existing = await ctx.db
      .query('operationalMetricsWindows')
      .withIndex('by_windowId', (q) => q.eq('windowId', args.window.windowId))
      .first();
    if (existing) {
      fail('CONFLICT', 'An operational metrics window with this id already exists.', {
        windowId: args.window.windowId,
      });
    }
    await ctx.db.insert('operationalMetricsWindows', {
      ...args.window,
      createdAt: Date.now(),
    });
    return args.window.windowId;
  },
});

/** List bounded operational metrics windows for an environment. */
export const listOperationalMetrics = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    from: v.number(),
    to: v.number(),
    limit: v.optional(v.number()),
  },
  returns: v.array(operationalMetricsWindowDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    if (args.to < args.from) {
      fail('VALIDATION_FAILED', 'Window end must not precede window start.');
    }
    const limit = boundedLimit(args.limit, 100, 500);
    return await ctx.db
      .query('operationalMetricsWindows')
      .withIndex('by_environment_windowStart', (q) =>
        q
          .eq('environment', args.environment as 'DEVELOPMENT')
          .gte('windowStart', args.from)
          .lte('windowStart', args.to),
      )
      .order('desc')
      .take(limit);
  },
});

/** Purge operational events whose governed retention window has elapsed. */
export const purgeExpiredOperationalEvents = internalMutation({
  args: { now: v.number(), limit: v.optional(v.number()) },
  returns: v.number(),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    const limit = boundedLimit(args.limit, 500, 2000);
    const expired = await ctx.db
      .query('operationalEvents')
      .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
      .take(limit);
    let purged = 0;
    for (const row of expired) {
      if (row.expiresAt === undefined) continue;
      await ctx.db.delete(row._id);
      purged += 1;
    }
    return purged;
  },
});
