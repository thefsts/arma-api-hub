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
import type { Infer } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { internalMutation, internalQuery } from './_generated/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import {
  componentHealthInputValidator,
  deliveryAttemptInputValidator,
  dependencyHealthInputValidator,
  observationInputValidator,
  operationalEventInputValidator,
  operationalExportAckInputValidator,
  operationalMetricsInputValidator,
  operationalOutboxEnqueueInputValidator,
  operationalOutboxStatusValidator,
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
  emitDependencyHealthExport,
  emitOperationalEvent,
  emitServiceAvailabilityExport,
  emitSystemHealthExport,
  enqueueAlertExport,
} from './lib/operationalEmit';
import {
  componentHealthSnapshotDoc,
  dependencyHealthSnapshotDoc,
  operationalEventDoc,
  operationalExportAckDoc,
  operationalMetricsWindowDoc,
  operationalOutboxAttemptDoc,
  operationalOutboxEntryDoc,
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

    // The index is keyed by the closed environment union. An unrecognized
    // environment matches no row and yields UNKNOWN (fail-closed).
    const environment = args.environment as 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';
    const rows = await ctx.db
      .query('dependencyHealthSnapshots')
      .withIndex('by_environment_observedAt', (q) => q.eq('environment', environment))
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
    if (args.snapshot.state === 'UNAVAILABLE') {
      await emitOperationalEvent(ctx, {
        eventKind: 'DEPENDENCY_OUTAGE',
        dedupeKey: `dependency:${args.snapshot.snapshotId}`,
        environment: args.snapshot.environment,
        subjectRef: args.snapshot.dependencyId,
      });
    }
    // Phase 1A: emit the REGIVANTA dependency-health export from the latest
    // snapshot per dependency in this environment. CORE dependencies are
    // mandatory; everything else is optional.
    const dependencyRows = await ctx.db
      .query('dependencyHealthSnapshots')
      .withIndex('by_environment_observedAt', (q) => q.eq('environment', args.snapshot.environment))
      .order('desc')
      .take(200);
    const latestDependencies = new Map<string, (typeof dependencyRows)[number]>();
    for (const row of dependencyRows) {
      if (!latestDependencies.has(row.dependencyId)) latestDependencies.set(row.dependencyId, row);
    }
    await emitDependencyHealthExport(ctx, {
      environment: args.snapshot.environment,
      dedupeKey: `dependency:${args.snapshot.snapshotId}`,
      dependencies: [...latestDependencies.values()].map((row) => ({
        componentId: row.dependencyId,
        mandatory: row.dependencyType === 'CORE',
        state: row.state,
        observedAt: row.observedAt,
      })),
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
    // Phase 1A: emit the REGIVANTA service-availability export for this window.
    // The state is DERIVED from the computed ratio, never asserted by a caller.
    const ratio = Math.min(1, Math.max(0, args.window.availabilityRatio));
    const state = ratio >= 0.999 ? 'AVAILABLE' : ratio >= 0.99 ? 'DEGRADED' : 'UNAVAILABLE';
    const requests = Math.max(0, Math.trunc(args.window.totalRequests));
    const failures = Math.min(requests, Math.round(requests * (1 - ratio)));
    // An SLO window is not environment-scoped, so the export is only emitted
    // when the caller is bound to exactly one environment. Ambiguous scope
    // writes nothing rather than guessing.
    const environments = [...authz.environments];
    const environment = environments.length === 1 ? environments[0] : undefined;
    if (environment !== undefined) {
      await emitServiceAvailabilityExport(ctx, {
        environment,
        dedupeKey: `slo:${args.window.windowId}`,
        windowStart: args.window.windowStart,
        windowEnd: args.window.windowEnd,
        state,
        requests,
        failures,
        availabilityRatio: ratio,
      });
    }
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
  CREDENTIAL_EXPIRED: 'CREDENTIAL',
  CREDENTIAL_REVOKED: 'CREDENTIAL',
  KILL_SWITCH_ENGAGED: 'KILL_SWITCH',
  KILL_SWITCH_RELEASED: 'KILL_SWITCH',
  VENDOR_SHUTDOWN_ACTIVATED: 'VENDOR',
  VENDOR_SHUTDOWN_RELEASED: 'VENDOR',
  SPENDING_LIMIT_WARNING: 'SPENDING',
  SPENDING_LIMIT_THROTTLED: 'SPENDING',
  SPENDING_LIMIT_BLOCKED: 'SPENDING',
  COST_CONTROL_DENIED: 'SPENDING',
  INCIDENT_OPENED: 'INCIDENT',
  INCIDENT_RESOLVED: 'INCIDENT',
  RECONCILIATION_REQUIRED: 'RECONCILIATION',
  RECONCILIATION_RESOLVED: 'RECONCILIATION',
  CONNECTOR_FAILURE: 'CONNECTOR',
  DEPENDENCY_OUTAGE: 'DEPENDENCY',
  DELIVERY_FAILURE: 'DELIVERY',
  DEAD_LETTER: 'DELIVERY',
  AUTHORIZATION_FAILURE: 'AUTHORIZATION',
  SERVICE_DEGRADED: 'SERVICE',
};

/** Fixed severity per operational event kind. Mirrors @arma/observability. */
const EVENT_SEVERITY_BY_KIND: Record<string, string> = {
  CREDENTIAL_EXPIRING: 'WARNING',
  CREDENTIAL_EXPIRED: 'CRITICAL',
  CREDENTIAL_REVOKED: 'CRITICAL',
  KILL_SWITCH_ENGAGED: 'CRITICAL',
  KILL_SWITCH_RELEASED: 'WARNING',
  VENDOR_SHUTDOWN_ACTIVATED: 'CRITICAL',
  VENDOR_SHUTDOWN_RELEASED: 'WARNING',
  SPENDING_LIMIT_WARNING: 'WARNING',
  SPENDING_LIMIT_THROTTLED: 'WARNING',
  SPENDING_LIMIT_BLOCKED: 'CRITICAL',
  COST_CONTROL_DENIED: 'WARNING',
  INCIDENT_OPENED: 'CRITICAL',
  INCIDENT_RESOLVED: 'INFO',
  RECONCILIATION_REQUIRED: 'WARNING',
  RECONCILIATION_RESOLVED: 'INFO',
  CONNECTOR_FAILURE: 'WARNING',
  DEPENDENCY_OUTAGE: 'CRITICAL',
  DELIVERY_FAILURE: 'WARNING',
  DEAD_LETTER: 'CRITICAL',
  AUTHORIZATION_FAILURE: 'CRITICAL',
  SERVICE_DEGRADED: 'WARNING',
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
 * Record one operational event on behalf of an AUTHENTICATED SERVICE BOUNDARY
 * (the Hub API's durable operations sink, reached only through the
 * bearer-authenticated `/operations/events` route).
 *
 * This is deliberately NOT `recordOperationalEvent`: that mutation derives the
 * caller from a verified Convex identity, which an `httpAction` behind a
 * least-privilege bearer token does not have. The HTTP route authenticates the
 * service boundary and passes its actor identity here; the same server-derived
 * category/severity mapping, the same closed event-kind validator and the same
 * environment isolation apply.
 *
 * IDEMPOTENT on `eventId`: a retried sink write returns the existing event id
 * instead of creating a duplicate row (the `DurableOperationsSink` contract
 * requires idempotency so an API restart cannot double-record).
 */
export const recordServiceOperationalEvent = internalMutation({
  args: {
    event: operationalEventInputValidator,
    actor: v.string(),
    retentionPolicyRef: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    if (args.actor.trim().length === 0) {
      fail('VALIDATION_FAILED', 'actor is required.');
    }
    const existing = await ctx.db
      .query('operationalEvents')
      .withIndex('by_eventId', (q) => q.eq('eventId', args.event.eventId))
      .first();
    if (existing) return args.event.eventId;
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
    await enqueueAlertExport(ctx, {
      eventId: args.event.eventId,
      eventKind: args.event.eventKind,
      severity,
      environment: args.event.environment,
      observedAt: args.event.observedAt,
      ...(args.event.tenantId !== undefined ? { tenantId: args.event.tenantId } : {}),
      ...(args.event.subjectRef !== undefined ? { subjectRef: args.event.subjectRef } : {}),
      ...(args.event.incidentRef !== undefined ? { incidentRef: args.event.incidentRef } : {}),
    });
    return args.event.eventId;
  },
});

/**
 * Bounded read of operational events for an AUTHENTICATED SERVICE BOUNDARY.
 * Same bounded window semantics as `listOperationalEvents`; the service
 * boundary is scoped to a single environment by the HTTP route.
 */
export const listServiceOperationalEvents = internalQuery({
  args: {
    actor: v.string(),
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
    if (args.actor.trim().length === 0) {
      fail('VALIDATION_FAILED', 'actor is required.');
    }
    if (args.to < args.from) {
      fail('VALIDATION_FAILED', 'Window end must not precede window start.');
    }
    const limit = boundedLimit(args.limit, 100, 500);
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
    /** Exclusive `observedAt` cursor for bounded pagination (newest first). */
    before: v.optional(v.number()),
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
    // `before` is an EXCLUSIVE cursor; `to` is inclusive. `to + 1` makes the
    // upper bound exclusive so a page boundary never repeats a row.
    const upperExclusive =
      args.before !== undefined ? Math.min(args.before, args.to + 1) : args.to + 1;
    const rows = await ctx.db
      .query('operationalEvents')
      .withIndex('by_environment_observedAt', (q) =>
        q
          .eq('environment', args.environment as 'DEVELOPMENT')
          .gte('observedAt', args.from)
          .lt('observedAt', upperExclusive),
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
    const { state, componentKind, componentId, environment, snapshotId } = args.snapshot;
    const now = Date.now();
    const before = await latestComponentAggregate(
      ctx,
      environment,
      now,
      DEFAULT_COMPONENT_FRESHNESS_MS,
    );
    await ctx.db.insert('componentHealthSnapshots', { ...args.snapshot });
    if (state === 'UNAVAILABLE' || state === 'DEGRADED') {
      await emitOperationalEvent(ctx, {
        eventKind: componentKind === 'CONNECTOR' ? 'CONNECTOR_FAILURE' : 'SERVICE_DEGRADED',
        dedupeKey: `component:${snapshotId}`,
        environment,
        subjectRef: componentId,
      });
    }
    // Phase 1A: emit a system-health export only when the derived aggregate
    // state CHANGES. The state is derived from the snapshots, never asserted.
    const after = await latestComponentAggregate(
      ctx,
      environment,
      now,
      DEFAULT_COMPONENT_FRESHNESS_MS,
    );
    if (after.state !== before.state) {
      await emitSystemHealthExport(ctx, {
        environment,
        dedupeKey: `system:${environment}:${before.state}->${after.state}:${snapshotId}`,
        state: after.state,
        reasons: after.reasons,
      });
    }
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

/** Derive the aggregate component state from the latest snapshot per component. */
async function latestComponentAggregate(
  ctx: MutationCtx,
  environment: string,
  now: number,
  freshnessWindowMs: number,
): Promise<{ state: 'AVAILABLE' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN'; reasons: string[] }> {
  const rows = await ctx.db
    .query('componentHealthSnapshots')
    .withIndex('by_environment_observedAt', (q) =>
      q.eq('environment', environment as 'DEVELOPMENT'),
    )
    .order('desc')
    .take(200);
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (!latest.has(row.componentId)) latest.set(row.componentId, row);
  }
  return deriveComponentAggregate(
    [...latest.values()].map((row) => ({
      componentId: row.componentId,
      componentKind: row.componentKind,
      mandatory: row.mandatory,
      state: row.state,
      observedAt: row.observedAt,
    })),
    now,
    freshnessWindowMs,
  );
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

// ============================================================================
// Durable operational delivery / outbox (Phase 9, Chat 3).
//
// An operational export is durable only when it is ENQUEUED in persistent
// storage, claimed under a lease, attempted a bounded number of times, and
// ACKNOWLEDGED by the receiving system. An in-process buffer is a read-model
// convenience and is NEVER authoritative.
//
// The transition rules below MIRROR `@arma/observability` `outbox.ts`
// (computeNextAttemptAt / nextOutboxState / classifyAckReplay). The Convex
// runtime cannot import the workspace package, so the rules are duplicated
// here deliberately and covered by the same test vectors in
// tests/convex/operational-outbox.test.ts and tests/unit/outbox.test.ts.
//
// The payload digest is computed by the trusted producer (Node `node:crypto`)
// and verified by the receiver; a Convex mutation cannot recompute SHA-256
// synchronously, so this layer validates shape, size, JSON validity and
// honesty, and stores the digest alongside the exact canonical string.
// ============================================================================

const OUTBOX_BASE_BACKOFF_MS = 1_000;
const OUTBOX_MAX_BACKOFF_MS = 300_000;
const OUTBOX_MAX_PAYLOAD_BYTES = 8_192;
const OUTBOX_MAX_ATTEMPTS = 20;
const OUTBOX_MAX_LEASE_MS = 300_000;
const OUTBOX_DEFAULT_LEASE_MS = 30_000;
const OUTBOX_TERMINAL_STATUSES = ['ACKNOWLEDGED', 'FAILED', 'ABANDONED'] as const;

/** Mirrors `computeNextAttemptAt` in @arma/observability. */
function outboxNextAttemptAt(attemptNumber: number, nowMs: number): number {
  const attempt = Math.max(1, Math.trunc(attemptNumber));
  const exponent = Math.min(attempt - 1, 20);
  return nowMs + Math.min(OUTBOX_BASE_BACKOFF_MS * 2 ** exponent, OUTBOX_MAX_BACKOFF_MS);
}

/** Mirrors `boundedMaxAttempts` in @arma/observability. */
function outboxBoundedMaxAttempts(maxAttempts: number | undefined): number {
  const value = maxAttempts ?? 8;
  if (!Number.isFinite(value)) return 8;
  return Math.min(Math.max(Math.trunc(value), 1), OUTBOX_MAX_ATTEMPTS);
}

/** Mirrors `boundedLeaseMs` in @arma/observability. */
function outboxBoundedLeaseMs(leaseMs: number | undefined): number {
  const value = leaseMs ?? OUTBOX_DEFAULT_LEASE_MS;
  if (!Number.isFinite(value)) return OUTBOX_DEFAULT_LEASE_MS;
  return Math.min(Math.max(Math.trunc(value), 1_000), OUTBOX_MAX_LEASE_MS);
}

/** Mirrors `nextOutboxState` in @arma/observability. */
function outboxNextState(input: {
  status: string;
  attempts: number;
  maxAttempts: number;
  outcome: string;
  retryBlocked?: boolean | undefined;
  nowMs: number;
}): { status: string; attempts: number; nextAttemptAt?: number; terminal: boolean } {
  if ((OUTBOX_TERMINAL_STATUSES as readonly string[]).includes(input.status)) {
    return { status: input.status, attempts: input.attempts, terminal: true };
  }
  const maxAttempts = outboxBoundedMaxAttempts(input.maxAttempts);
  const attempts = input.attempts + 1;
  if (input.outcome === 'DELIVERED') {
    return { status: 'DELIVERED', attempts, terminal: false };
  }
  if (input.outcome === 'TERMINAL_FAILURE') {
    return { status: 'FAILED', attempts, terminal: true };
  }
  // An UNCERTAIN outcome is only retried when the receiver's idempotency is
  // confirmed. Otherwise it fails closed: retrying could double-apply.
  if (input.outcome === 'UNCERTAIN' && input.retryBlocked === true) {
    return { status: 'FAILED', attempts, terminal: true };
  }
  if (attempts >= maxAttempts) {
    return { status: 'ABANDONED', attempts, terminal: true };
  }
  return {
    status: 'PENDING',
    attempts,
    nextAttemptAt: outboxNextAttemptAt(attempts, input.nowMs),
    terminal: false,
  };
}

const OUTBOX_FORBIDDEN_VALUES = new Set([
  'COMPLIANT',
  'CERTIFIED',
  'SECURE',
  'APPROVED',
  'RELEASED',
  'VERIFIED',
  'HEALTHY',
]);
const OUTBOX_CLAIM_KEY_PATTERN = /(claim|verdict|compliance|certif|attestation|assurance)/i;

/** Mirrors `findOutboxHonestyViolations` in @arma/observability. */
function outboxHonestyViolations(value: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 12) return out;
  if (typeof value === 'string') {
    if (OUTBOX_FORBIDDEN_VALUES.has(value.toUpperCase()))
      out.push(`forbidden claim value ${value}`);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) outboxHonestyViolations(item, depth + 1, out);
    return out;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (OUTBOX_CLAIM_KEY_PATTERN.test(key) && entry !== 'NONE') {
        out.push(`claim field ${key} must be the literal NONE`);
        continue;
      }
      outboxHonestyViolations(entry, depth + 1, out);
    }
  }
  return out;
}

/**
 * Enqueue one durable operational export. Privileged internal mutation.
 *
 * Idempotent on `idempotencyKey`: a replay returns EXISTING and the original
 * outboxId — it never creates a second export and therefore never a second
 * downstream charge or incident. The payload is validated for JSON validity,
 * size, digest shape and honesty (no compliance/certification claim).
 */
async function enqueueOperationalExportCore(
  ctx: MutationCtx,
  entry: Infer<typeof operationalOutboxEnqueueInputValidator>,
  now: number,
): Promise<{ result: 'ENQUEUED' | 'EXISTING'; outboxId: string }> {
  const existingByKey = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_idempotencyKey', (q) => q.eq('idempotencyKey', entry.idempotencyKey))
    .first();
  if (existingByKey) {
    return { result: 'EXISTING' as const, outboxId: existingByKey.outboxId };
  }
  const existingByExport = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_exportId', (q) => q.eq('exportId', entry.exportId))
    .first();
  if (existingByExport) {
    return { result: 'EXISTING' as const, outboxId: existingByExport.outboxId };
  }

  const payloadBytes = new TextEncoder().encode(entry.payloadJson).length;
  if (payloadBytes > OUTBOX_MAX_PAYLOAD_BYTES) {
    fail('VALIDATION_FAILED', 'Operational export payload exceeds the bounded size.', {
      payloadBytes,
    });
  }
  if (!/^[0-9a-f]{64}$/.test(entry.payloadDigest)) {
    fail('VALIDATION_FAILED', 'Operational export digest must be a lowercase SHA-256 hex.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(entry.payloadJson);
  } catch {
    fail('VALIDATION_FAILED', 'Operational export payload must be valid JSON.');
  }
  const violations = outboxHonestyViolations(parsed);
  if (violations.length > 0) {
    fail('VALIDATION_FAILED', 'Operational export payload asserts a forbidden claim.', {
      violations: violations.slice(0, 5).join('; '),
    });
  }

  await ctx.db.insert('operationalOutbox', {
    outboxId: entry.outboxId,
    exportId: entry.exportId,
    eventType: entry.eventType,
    schemaVersion: entry.schemaVersion,
    environment: entry.environment,
    serviceId: entry.serviceId,
    ...(entry.tenantId !== undefined ? { tenantId: entry.tenantId } : {}),
    correlationId: entry.correlationId,
    ...(entry.causationId !== undefined ? { causationId: entry.causationId } : {}),
    idempotencyKey: entry.idempotencyKey,
    payloadJson: entry.payloadJson,
    payloadDigest: entry.payloadDigest,
    status: 'PENDING' as const,
    attempts: 0,
    maxAttempts: outboxBoundedMaxAttempts(entry.maxAttempts),
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
    ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
    complianceClaim: 'NONE' as const,
    certificationClaim: 'NONE' as const,
  });
  return { result: 'ENQUEUED' as const, outboxId: entry.outboxId };
}

export const enqueueOperationalExport = internalMutation({
  args: {
    entry: operationalOutboxEnqueueInputValidator,
    /** Optional deterministic clock for tests; defaults to the server clock. */
    now: v.optional(v.number()),
  },
  returns: v.object({
    result: v.union(v.literal('ENQUEUED'), v.literal('EXISTING')),
    outboxId: v.string(),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireServiceScope(authz, args.entry.serviceId);
    requireEnvironment(authz, args.entry.environment);
    if (args.entry.tenantId !== undefined) requireTenantScope(authz, args.entry.tenantId);
    return enqueueOperationalExportCore(ctx, args.entry, args.now ?? Date.now());
  },
});

/**
 * Service-boundary enqueue. Used by the authenticated HTTP outbox route, which
 * enforces the least-privilege bearer token before calling this mutation. The
 * `actor` is recorded for audit attribution; the same idempotency and honesty
 * rules apply as the privileged variant.
 */
export const enqueueOperationalExportFromBoundary = internalMutation({
  args: {
    entry: operationalOutboxEnqueueInputValidator,
    actor: v.string(),
    now: v.optional(v.number()),
  },
  returns: v.object({
    result: v.union(v.literal('ENQUEUED'), v.literal('EXISTING')),
    outboxId: v.string(),
  }),
  handler: async (ctx, args) => {
    if (args.actor.trim().length === 0) fail('VALIDATION_FAILED', 'actor is required.');
    return enqueueOperationalExportCore(ctx, args.entry, args.now ?? Date.now());
  },
});

/**
 * Claim due operational exports under a lease. Privileged internal mutation.
 *
 * Two sources of due work: PENDING entries whose backoff has elapsed, and
 * IN_FLIGHT entries whose lease has expired — that second case is RESTART
 * RECOVERY: the worker that held the lease is gone, so the entry is
 * reclaimable without any manual intervention. Bounded by `limit`; the caller
 * cannot scan the table.
 */
async function claimDueOperationalExportsCore(
  ctx: MutationCtx,
  args: {
    serviceId: string;
    environment: string;
    leaseOwner: string;
    limit?: number | undefined;
    leaseMs?: number | undefined;
    now?: number | undefined;
  },
) {
  if (args.leaseOwner.length === 0 || args.leaseOwner.length > 120) {
    fail('VALIDATION_FAILED', 'leaseOwner must be 1..120 characters.');
  }
  const limit = boundedLimit(args.limit, 20, 100);
  const leaseMs = outboxBoundedLeaseMs(args.leaseMs);
  const now = args.now ?? Date.now();
  const scanBound = limit * 4;

  const pending = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_environment_status', (q) =>
      q.eq('environment', args.environment as 'DEVELOPMENT').eq('status', 'PENDING'),
    )
    .take(scanBound);
  const inFlight = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_environment_status', (q) =>
      q.eq('environment', args.environment as 'DEVELOPMENT').eq('status', 'IN_FLIGHT'),
    )
    .take(scanBound);

  const due = [...pending, ...inFlight]
    .filter((row) => row.serviceId === args.serviceId)
    .filter((row) =>
      row.status === 'PENDING'
        ? row.nextAttemptAt === undefined || row.nextAttemptAt <= now
        : row.leaseExpiresAt === undefined || row.leaseExpiresAt <= now,
    )
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, limit);

  const claimed: typeof due = [];
  for (const row of due) {
    const leaseExpiresAt = now + leaseMs;
    await ctx.db.patch(row._id, {
      status: 'IN_FLIGHT' as const,
      leaseOwner: args.leaseOwner,
      leaseExpiresAt,
      updatedAt: now,
    });
    claimed.push({
      ...row,
      status: 'IN_FLIGHT' as const,
      leaseOwner: args.leaseOwner,
      leaseExpiresAt,
      updatedAt: now,
    });
  }
  return claimed;
}

export const claimDueOperationalExports = internalMutation({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    leaseOwner: v.string(),
    limit: v.optional(v.number()),
    leaseMs: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.array(operationalOutboxEntryDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    return claimDueOperationalExportsCore(ctx, args);
  },
});

/** Service-boundary claim used by the authenticated HTTP outbox route. */
export const claimDueOperationalExportsFromBoundary = internalMutation({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    leaseOwner: v.string(),
    actor: v.string(),
    limit: v.optional(v.number()),
    leaseMs: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.array(operationalOutboxEntryDoc),
  handler: async (ctx, args) => {
    if (args.actor.trim().length === 0) fail('VALIDATION_FAILED', 'actor is required.');
    return claimDueOperationalExportsCore(ctx, args);
  },
});

/**
 * Record one bounded delivery attempt. Privileged internal mutation.
 *
 * The lease owner must match and the attempt number must be exactly the next
 * one, so a stale worker that lost its lease cannot double-count an attempt or
 * reopen a terminal entry. A duplicate `attemptId` is idempotent.
 */
async function recordOperationalDeliveryAttemptCore(
  ctx: MutationCtx,
  attempt: Infer<typeof deliveryAttemptInputValidator>,
  now: number,
  authorizeRow: (row: { serviceId: string; environment: string }) => void,
) {
  const row = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_outboxId', (q) => q.eq('outboxId', attempt.outboxId))
    .first();
  if (!row) {
    fail('NOT_FOUND', 'No operational export with this outboxId.', {
      outboxId: attempt.outboxId,
    });
  }
  authorizeRow(row);

  const duplicate = await ctx.db
    .query('operationalOutboxAttempts')
    .withIndex('by_attemptId', (q) => q.eq('attemptId', attempt.attemptId))
    .first();
  if (duplicate) {
    return {
      status: row.status,
      attempts: row.attempts,
      ...(row.nextAttemptAt !== undefined ? { nextAttemptAt: row.nextAttemptAt } : {}),
      terminal: (OUTBOX_TERMINAL_STATUSES as readonly string[]).includes(row.status),
    };
  }

  if (row.status !== 'IN_FLIGHT' || row.leaseOwner !== attempt.leaseOwner) {
    fail('CONFLICT', 'The outbox entry is not leased to this worker.', {
      outboxId: attempt.outboxId,
    });
  }
  if (attempt.attemptNumber !== row.attempts + 1) {
    fail('CONFLICT', 'Attempt number does not match the next bounded attempt.', {
      expected: row.attempts + 1,
      received: attempt.attemptNumber,
    });
  }
  const transition = outboxNextState({
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    outcome: attempt.outcome,
    ...(attempt.retryBlocked !== undefined ? { retryBlocked: attempt.retryBlocked } : {}),
    nowMs: now,
  });

  await ctx.db.insert('operationalOutboxAttempts', {
    attemptId: attempt.attemptId,
    outboxId: row.outboxId,
    exportId: row.exportId,
    attemptNumber: attempt.attemptNumber,
    outcome: attempt.outcome,
    ...(attempt.errorCode !== undefined ? { errorCode: attempt.errorCode } : {}),
    ...(attempt.retryBlocked !== undefined ? { retryBlocked: attempt.retryBlocked } : {}),
    leaseOwner: attempt.leaseOwner,
    startedAt: attempt.startedAt,
    finishedAt: attempt.finishedAt,
    environment: row.environment,
  });

  await ctx.db.patch(row._id, {
    status: transition.status as 'PENDING',
    attempts: transition.attempts,
    lastAttemptAt: now,
    updatedAt: now,
    ...(attempt.errorCode !== undefined ? { lastErrorCode: attempt.errorCode } : {}),
    ...(transition.nextAttemptAt !== undefined ? { nextAttemptAt: transition.nextAttemptAt } : {}),
    leaseOwner: undefined,
    leaseExpiresAt: undefined,
  });

  if (transition.terminal && attempt.outcome !== 'DELIVERED') {
    await emitOperationalEvent(ctx, {
      eventKind: 'DELIVERY_FAILURE',
      dedupeKey: `outbox:${row.outboxId}`,
      environment: row.environment,
      tenantId: row.tenantId,
      subjectRef: row.outboxId,
      exportAlert: row.eventType !== 'apiHub.operationalAlertRaised',
    });
  }

  return {
    status: transition.status as 'PENDING',
    attempts: transition.attempts,
    ...(transition.nextAttemptAt !== undefined ? { nextAttemptAt: transition.nextAttemptAt } : {}),
    terminal: transition.terminal,
  };
}

export const recordOperationalDeliveryAttempt = internalMutation({
  args: {
    attempt: deliveryAttemptInputValidator,
    now: v.optional(v.number()),
  },
  returns: v.object({
    status: operationalOutboxStatusValidator,
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    terminal: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    return recordOperationalDeliveryAttemptCore(
      ctx,
      args.attempt,
      args.now ?? Date.now(),
      (row) => {
        requireServiceScope(authz, row.serviceId);
        requireEnvironment(authz, row.environment);
      },
    );
  },
});

/** Service-boundary attempt recording used by the authenticated HTTP route. */
export const recordOperationalDeliveryAttemptFromBoundary = internalMutation({
  args: {
    attempt: deliveryAttemptInputValidator,
    actor: v.string(),
    now: v.optional(v.number()),
  },
  returns: v.object({
    status: operationalOutboxStatusValidator,
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    terminal: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (args.actor.trim().length === 0) fail('VALIDATION_FAILED', 'actor is required.');
    return recordOperationalDeliveryAttemptCore(
      ctx,
      args.attempt,
      args.now ?? Date.now(),
      () => undefined,
    );
  },
});

/**
 * Acknowledge one operational export. Privileged internal mutation.
 *
 * Replay protection: an acknowledgement is keyed by exportId. A replay with
 * the same idempotencyKey, ackReference and acknowledgedBy is idempotent
 * (ALREADY_ACKNOWLEDGED); anything else is a CONFLICT and never creates a
 * second acknowledgement. An unknown exportId is NOT_FOUND. An environment or
 * idempotency-key mismatch is a CONFLICT.
 */
async function acknowledgeOperationalExportCore(
  ctx: MutationCtx,
  ack: Infer<typeof operationalExportAckInputValidator>,
  now: number,
  authorizeRow: (row: { serviceId: string }) => void,
) {
  const row = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_exportId', (q) => q.eq('exportId', ack.exportId))
    .first();
  if (!row) {
    return { result: 'NOT_FOUND' as const };
  }
  authorizeRow(row);
  if (row.environment !== ack.environment) {
    return { result: 'CONFLICT' as const };
  }
  if (row.idempotencyKey !== ack.idempotencyKey) {
    return { result: 'CONFLICT' as const };
  }

  const existing = await ctx.db
    .query('operationalExportAcks')
    .withIndex('by_exportId', (q) => q.eq('exportId', ack.exportId))
    .first();
  if (existing) {
    const same =
      existing.idempotencyKey === ack.idempotencyKey &&
      existing.ackReference === ack.ackReference &&
      existing.acknowledgedBy === ack.acknowledgedBy;
    return same
      ? { result: 'ALREADY_ACKNOWLEDGED' as const, ackId: existing.ackId }
      : { result: 'CONFLICT' as const };
  }

  await ctx.db.insert('operationalExportAcks', {
    ackId: ack.ackId,
    exportId: ack.exportId,
    outboxId: row.outboxId,
    idempotencyKey: ack.idempotencyKey,
    acknowledgedBy: ack.acknowledgedBy,
    ackReference: ack.ackReference,
    acknowledgedAt: ack.acknowledgedAt,
    environment: ack.environment,
    correlationId: ack.correlationId,
    replayDigest: ack.replayDigest,
    complianceClaim: 'NONE' as const,
    certificationClaim: 'NONE' as const,
  });
  await ctx.db.patch(row._id, {
    status: 'ACKNOWLEDGED' as const,
    ackReference: ack.ackReference,
    acknowledgedBy: ack.acknowledgedBy,
    acknowledgedAt: ack.acknowledgedAt,
    leaseOwner: undefined,
    leaseExpiresAt: undefined,
    updatedAt: now,
  });
  return { result: 'ACKNOWLEDGED' as const, ackId: ack.ackId };
}

export const acknowledgeOperationalExport = internalMutation({
  args: {
    ack: operationalExportAckInputValidator,
    now: v.optional(v.number()),
  },
  returns: v.object({
    result: v.union(
      v.literal('ACKNOWLEDGED'),
      v.literal('ALREADY_ACKNOWLEDGED'),
      v.literal('NOT_FOUND'),
      v.literal('CONFLICT'),
    ),
    ackId: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireEnvironment(authz, args.ack.environment);
    return acknowledgeOperationalExportCore(ctx, args.ack, args.now ?? Date.now(), (row) => {
      requireServiceScope(authz, row.serviceId);
    });
  },
});

/** Service-boundary acknowledgement used by the authenticated HTTP route. */
export const acknowledgeOperationalExportFromBoundary = internalMutation({
  args: {
    ack: operationalExportAckInputValidator,
    actor: v.string(),
    now: v.optional(v.number()),
  },
  returns: v.object({
    result: v.union(
      v.literal('ACKNOWLEDGED'),
      v.literal('ALREADY_ACKNOWLEDGED'),
      v.literal('NOT_FOUND'),
      v.literal('CONFLICT'),
    ),
    ackId: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    if (args.actor.trim().length === 0) fail('VALIDATION_FAILED', 'actor is required.');
    return acknowledgeOperationalExportCore(ctx, args.ack, args.now ?? Date.now(), () => undefined);
  },
});

async function getOperationalExportCore(
  ctx: QueryCtx,
  args: {
    serviceId: string;
    environment: string;
    outboxId?: string | undefined;
    exportId?: string | undefined;
  },
) {
  if (args.outboxId === undefined && args.exportId === undefined) {
    fail('VALIDATION_FAILED', 'Provide either outboxId or exportId.');
  }
  const row =
    args.outboxId !== undefined
      ? await ctx.db
          .query('operationalOutbox')
          .withIndex('by_outboxId', (q) => q.eq('outboxId', args.outboxId as string))
          .first()
      : await ctx.db
          .query('operationalOutbox')
          .withIndex('by_exportId', (q) => q.eq('exportId', args.exportId as string))
          .first();
  if (!row) return null;
  if (row.serviceId !== args.serviceId || row.environment !== args.environment) return null;
  return row;
}

/** Read one outbox entry by outboxId or exportId. Privileged internal query. */
export const getOperationalExport = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    outboxId: v.optional(v.string()),
    exportId: v.optional(v.string()),
  },
  returns: v.union(operationalOutboxEntryDoc, v.null()),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    return getOperationalExportCore(ctx, args);
  },
});

/** Service-boundary read used by the authenticated HTTP outbox route. */
export const getOperationalExportFromBoundary = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    outboxId: v.optional(v.string()),
    exportId: v.optional(v.string()),
    actor: v.string(),
  },
  returns: v.union(operationalOutboxEntryDoc, v.null()),
  handler: async (ctx, args) => {
    if (args.actor.trim().length === 0) fail('VALIDATION_FAILED', 'actor is required.');
    return getOperationalExportCore(ctx, args);
  },
});

/**
 * List outbox entries for an environment with bounded cursor pagination.
 * Newest first; uses Convex `paginate()` so a page boundary never repeats a
 * row even when several entries share a timestamp. `numItems` is clamped: a
 * caller cannot request an unbounded page. Filters narrow the bounded page in
 * memory; there is no `.filter()` on the database query.
 */
export const listOperationalOutbox = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    status: v.optional(v.string()),
    eventType: v.optional(v.string()),
    tenantId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(operationalOutboxEntryDoc),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    if (args.tenantId !== undefined) requireTenantScope(authz, args.tenantId);
    if (args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > 200) {
      fail('VALIDATION_FAILED', 'numItems must be between 1 and 200.');
    }
    const result = await ctx.db
      .query('operationalOutbox')
      .withIndex('by_environment_createdAt', (q) =>
        q.eq('environment', args.environment as 'DEVELOPMENT'),
      )
      .order('desc')
      .paginate(args.paginationOpts);
    const page = result.page.filter(
      (row) =>
        row.serviceId === args.serviceId &&
        (args.status === undefined || row.status === args.status) &&
        (args.eventType === undefined || row.eventType === args.eventType) &&
        (args.tenantId === undefined || row.tenantId === args.tenantId),
    );
    return { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

/** List bounded delivery attempts for one outbox entry. Privileged internal query. */
export const listOperationalOutboxAttempts = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    outboxId: v.string(),
    limit: v.optional(v.number()),
  },
  returns: v.array(operationalOutboxAttemptDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    const limit = boundedLimit(args.limit, 50, 200);
    const rows = await ctx.db
      .query('operationalOutboxAttempts')
      .withIndex('by_outboxId_attemptNumber', (q) => q.eq('outboxId', args.outboxId))
      .take(limit);
    return rows.filter((row) => row.environment === args.environment);
  },
});

/** List bounded acknowledgements for an environment. Privileged internal query. */
export const listOperationalExportAcks = internalQuery({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    from: v.number(),
    to: v.number(),
    limit: v.optional(v.number()),
  },
  returns: v.array(operationalExportAckDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, READER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    if (args.to < args.from) {
      fail('VALIDATION_FAILED', 'Window end must not precede window start.');
    }
    const limit = boundedLimit(args.limit, 100, 500);
    const rows = await ctx.db
      .query('operationalExportAcks')
      .withIndex('by_environment_acknowledgedAt', (q) =>
        q
          .eq('environment', args.environment as 'DEVELOPMENT')
          .gte('acknowledgedAt', args.from)
          .lte('acknowledgedAt', args.to),
      )
      .order('desc')
      .take(limit);
    return rows;
  },
});

/**
 * Purge expired TERMINAL outbox entries and their attempt/ack rows, bounded.
 * A non-terminal entry is never purged: pending delivery survives retention
 * sweeps so restart recovery can still deliver it.
 */
export const purgeExpiredOperationalOutbox = internalMutation({
  args: {
    serviceId: v.string(),
    environment: v.string(),
    now: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.object({ purged: v.number(), purgedAttempts: v.number(), purgedAcks: v.number() }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, WRITER_ROLES);
    requireServiceScope(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    const now = args.now ?? Date.now();
    const limit = boundedLimit(args.limit, 100, 200);
    const candidates = await ctx.db
      .query('operationalOutbox')
      .withIndex('by_expiresAt', (q) => q.lte('expiresAt', now))
      .take(limit * 2);

    let purged = 0;
    let purgedAttempts = 0;
    let purgedAcks = 0;
    for (const row of candidates) {
      if (purged >= limit) break;
      if (row.serviceId !== args.serviceId || row.environment !== args.environment) continue;
      if (!(OUTBOX_TERMINAL_STATUSES as readonly string[]).includes(row.status)) continue;
      const attempts = await ctx.db
        .query('operationalOutboxAttempts')
        .withIndex('by_outboxId_attemptNumber', (q) => q.eq('outboxId', row.outboxId))
        .take(50);
      for (const attempt of attempts) {
        await ctx.db.delete(attempt._id);
        purgedAttempts += 1;
      }
      const ack = await ctx.db
        .query('operationalExportAcks')
        .withIndex('by_outboxId', (q) => q.eq('outboxId', row.outboxId))
        .first();
      if (ack) {
        await ctx.db.delete(ack._id);
        purgedAcks += 1;
      }
      await ctx.db.delete(row._id);
      purged += 1;
    }
    return { purged, purgedAttempts, purgedAcks };
  },
});
