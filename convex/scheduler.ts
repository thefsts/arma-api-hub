// ARMA API Hub — authoritative scheduler entry points (Phase 9, Chat 1).
//
// These are the SYSTEM-CONTEXT maintenance mutations invoked by the single
// scheduler in `convex/crons.ts`. They are internal-only (never client-callable)
// and carry NO human authorization check on purpose: a cron tick has no user
// identity, and these sweeps are bounded, idempotent system maintenance — the
// same class of operation as the existing `capabilities.expireGrants`,
// `idempotency.purgeExpired` and `nonces.purgeExpired`.
//
// Every sweep delegates to the shared cores in `convex/lib/maintenance.ts`, so
// the scheduled path and the operator-invoked path share ONE implementation.
//
// Clock discipline (PR #22 R6): every timestamp is `Date.now()` on the server.
// No synthetic clock is ever passed in, and no caller-supplied time is trusted.

import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import {
  expireGrantsCore,
  purgeExpiredIdempotencyCore,
  purgeExpiredNoncesCore,
  purgeExpiredObservationsCore,
  purgeExpiredOperationalEventsCore,
  purgeExpiredOperationalOutboxCore,
  purgeExpiredResendWebhooksCore,
  persistSloWindowCore,
  persistOperationalMetricsCore,
  recordComponentHealthCore,
} from './lib/maintenance';
import { computeSloWindow, percentile } from './lib/sloCompute';

type Environment = 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';

/** Resolve the governed environment from server config, or null when unset. */
function resolveEnvironment(): Environment | null {
  const value = process.env.ARMA_ENVIRONMENT;
  return value === 'DEVELOPMENT' || value === 'PREVIEW' || value === 'PRODUCTION' ? value : null;
}

/** Aligned rollup window length: 5 minutes. */
const ROLLUP_WINDOW_MS = 5 * 60 * 1000;
/** Upper bound on rows aggregated in one rollup. */
const MAX_AGGREGATE_ROWS = 2000;
/** Upper bound on queue rows counted per status. */
const MAX_QUEUE_COUNT = 200;

/** Align a timestamp to the start/end of its rollup bucket. */
function alignedBucket(now: number, size: number): { windowStart: number; windowEnd: number } {
  const windowEnd = Math.floor(now / size) * size;
  return { windowStart: windowEnd - size, windowEnd };
}

/** Bounded count of job-queue rows in one status (global, not env-scoped). */
async function countQueueStatus(
  ctx: MutationCtx,
  status: 'HELD' | 'DEAD_LETTERED' | 'QUARANTINED',
): Promise<number> {
  const rows = await ctx.db
    .query('jobQueue')
    .withIndex('by_status_availableAt', (q) => q.eq('status', status))
    .take(MAX_QUEUE_COUNT);
  return rows.length;
}

/**
 * Capability grant expiry. Transitions ACTIVE grants past `expiresAt` into
 * EXPIRED. This is the ONLY place capability expiration is evaluated.
 */
export const runGrantExpiry = internalMutation({
  args: {},
  returns: v.object({ expired: v.number() }),
  handler: async (ctx) => {
    const expired = await expireGrantsCore(ctx, { now: Date.now() });
    return { expired };
  },
});

/**
 * Retention sweep. Purges expired transport observations, operational events,
 * idempotency records, nonce records, and Resend webhook rows. Bounded and
 * idempotent; each purge skips rows whose retention window has not elapsed.
 */
export const runRetentionSweep = internalMutation({
  args: {},
  returns: v.object({
    observations: v.number(),
    operationalEvents: v.number(),
    idempotency: v.number(),
    nonces: v.number(),
    resendEvents: v.number(),
    resendQuarantine: v.number(),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const observations = await purgeExpiredObservationsCore(ctx, { now });
    const operationalEvents = await purgeExpiredOperationalEventsCore(ctx, { now });
    const idempotency = await purgeExpiredIdempotencyCore(ctx, { now });
    const nonces = await purgeExpiredNoncesCore(ctx, { now });
    const resend = await purgeExpiredResendWebhooksCore(ctx, { now });
    return {
      observations,
      operationalEvents,
      idempotency,
      nonces,
      resendEvents: resend.eventsPurged,
      resendQuarantine: resend.quarantinePurged,
    };
  },
});

/**
 * Outbox retention purge. Purges expired TERMINAL outbox entries and their
 * attempt/ack rows for the Hub's own service + environment. A non-terminal
 * entry is never purged, and no "force" flag exists (PR #22 R5).
 */
export const runOutboxRetention = internalMutation({
  args: {},
  returns: v.object({
    purged: v.number(),
    purgedAttempts: v.number(),
    purgedAcks: v.number(),
    skipped: v.optional(v.string()),
  }),
  handler: async (ctx) => {
    const environment = resolveEnvironment();
    if (environment === null) {
      return { purged: 0, purgedAttempts: 0, purgedAcks: 0, skipped: 'ENVIRONMENT_UNSET' };
    }
    const serviceId = process.env.ARMA_OUTBOX_SERVICE_ID ?? 'svc-arma-api-hub';
    return await purgeExpiredOperationalOutboxCore(ctx, {
      serviceId,
      environment,
      now: Date.now(),
    });
  },
});

/**
 * INTERNAL SLO window rollup. Aggregates bounded transport observations in the
 * trailing aligned 5-minute window and persists one INTERNAL_OPERATIONAL_TARGET
 * SLO window. Idempotent per aligned window: a re-run is a no-op.
 */
export const runSloRollup = internalMutation({
  args: {},
  returns: v.object({
    windowId: v.optional(v.string()),
    totalRequests: v.number(),
    breaches: v.array(v.string()),
    created: v.boolean(),
    skipped: v.optional(v.string()),
  }),
  handler: async (ctx) => {
    const environment = resolveEnvironment();
    if (environment === null) {
      return { totalRequests: 0, breaches: [], created: false, skipped: 'ENVIRONMENT_UNSET' };
    }
    const now = Date.now();
    const { windowStart, windowEnd } = alignedBucket(now, ROLLUP_WINDOW_MS);
    const rows = await ctx.db
      .query('transportObservations')
      .withIndex('by_environment_observedAt', (q) =>
        q
          .eq('environment', environment)
          .gte('observedAt', windowStart)
          .lte('observedAt', windowEnd),
      )
      .take(MAX_AGGREGATE_ROWS);

    const latencies: number[] = [];
    let successes = 0;
    let retries = 0;
    let rateLimited = 0;
    let deadLettered = 0;
    for (const row of rows) {
      if (row.outcome === 'ALLOWED' || row.outcome === 'DELIVERED') successes += 1;
      if (typeof row.latencyMs === 'number') latencies.push(row.latencyMs);
      if (row.kind === 'RETRY' || (row.attempt ?? 1) > 1) retries += 1;
      if (row.kind === 'RATELIMIT' || row.errorCode === 'RATE_LIMITED') rateLimited += 1;
      if (row.kind === 'FAILURE' && row.failureClass === 'TERMINAL') deadLettered += 1;
    }
    const totalRequests = rows.length;
    const failures = totalRequests - successes;
    const windowId = `slo_${environment}_${windowStart}`;
    const computed = computeSloWindow({
      windowId,
      windowStart,
      windowEnd,
      totalRequests,
      successes,
      failures,
      latenciesMs: latencies,
      retries,
      rateLimited,
      deadLettered,
      // Availability over the window is the fraction of observed requests that
      // succeeded: observed units = requests, unavailable units = failures.
      dependencyUnavailableMinutes: failures,
      observedMinutes: totalRequests > 0 ? totalRequests : ROLLUP_WINDOW_MS / 60000,
    });

    const persisted = await persistSloWindowCore(ctx, {
      windowId: computed.windowId,
      windowStart: computed.windowStart,
      windowEnd: computed.windowEnd,
      totalRequests: computed.totalRequests,
      successRatio: computed.successRatio,
      latencyP50Ms: computed.latencyP50Ms,
      latencyP95Ms: computed.latencyP95Ms,
      latencyP99Ms: computed.latencyP99Ms,
      availabilityRatio: computed.availabilityRatio,
      retryRate: computed.retryRate,
      rateLimitEventRate: computed.rateLimitEventRate,
      deadLetterRate: computed.deadLetterRate,
      targetClass: computed.targetClass,
      complianceClaim: computed.complianceClaim,
      breaches: [...computed.breaches],
    });
    return {
      windowId: computed.windowId,
      totalRequests: computed.totalRequests,
      breaches: [...computed.breaches],
      created: persisted.created,
    };
  },
});

/**
 * Operational metrics rollup. Aggregates bounded transport observations and
 * bounded job-queue counts into one operational metrics window for the
 * environment. Idempotent per aligned window.
 */
export const runOperationalMetricsRollup = internalMutation({
  args: {},
  returns: v.object({
    windowId: v.optional(v.string()),
    created: v.boolean(),
    skipped: v.optional(v.string()),
  }),
  handler: async (ctx) => {
    const environment = resolveEnvironment();
    if (environment === null) {
      return { created: false, skipped: 'ENVIRONMENT_UNSET' };
    }
    const now = Date.now();
    const { windowStart, windowEnd } = alignedBucket(now, ROLLUP_WINDOW_MS);
    const rows = await ctx.db
      .query('transportObservations')
      .withIndex('by_environment_observedAt', (q) =>
        q
          .eq('environment', environment)
          .gte('observedAt', windowStart)
          .lte('observedAt', windowEnd),
      )
      .take(MAX_AGGREGATE_ROWS);

    const latencies: number[] = [];
    let successes = 0;
    let retries = 0;
    for (const row of rows) {
      if (row.outcome === 'ALLOWED' || row.outcome === 'DELIVERED') successes += 1;
      if (typeof row.latencyMs === 'number') latencies.push(row.latencyMs);
      if (row.kind === 'RETRY' || (row.attempt ?? 1) > 1) retries += 1;
    }
    const totalRequests = rows.length;
    const failures = totalRequests - successes;
    const safeTotal = Math.max(totalRequests, 1);
    const windowSeconds = ROLLUP_WINDOW_MS / 1000;

    const held = await countQueueStatus(ctx, 'HELD');
    const deadLettered = await countQueueStatus(ctx, 'DEAD_LETTERED');
    const quarantined = await countQueueStatus(ctx, 'QUARANTINED');

    const retryRate = retries / safeTotal;
    const heldJobRate = held / safeTotal;
    const deadLetterRate = deadLettered / safeTotal;
    const reconciliationResolutionRatio = quarantined === 0 ? 1 : 0;

    const breaches: string[] = [];
    if (totalRequests > 0 && retryRate > 0.02) breaches.push('RETRY_RATE_ABOVE_INTERNAL_TARGET');
    if (totalRequests > 0 && deadLetterRate > 0.001) {
      breaches.push('DEAD_LETTER_RATE_ABOVE_INTERNAL_TARGET');
    }

    const windowId = `metrics_${environment}_${windowStart}`;
    const persisted = await persistOperationalMetricsCore(ctx, {
      windowId,
      windowStart,
      windowEnd,
      environment,
      throughputRequests: totalRequests,
      throughputSuccesses: successes,
      throughputFailures: failures,
      throughputPerSecond: totalRequests / windowSeconds,
      retries,
      retryRate,
      heldJobs: held,
      heldJobRate,
      deadLettered,
      deadLetterRate,
      reconciliationRequired: quarantined,
      reconciliationResolved: 0,
      reconciliationOpen: quarantined,
      reconciliationResolutionRatio,
      latencyP50Ms: percentile(latencies, 50),
      latencyP95Ms: percentile(latencies, 95),
      latencyP99Ms: percentile(latencies, 99),
      targetClass: 'INTERNAL_OPERATIONAL_TARGET',
      complianceClaim: 'NONE',
      breaches,
    });
    return { windowId, created: persisted.created };
  },
});

/**
 * Component health snapshot. Derives the QUEUE component state from bounded
 * job-queue counts and records one idempotent snapshot per aligned window. A
 * quarantined or dead-lettered job degrades the component (fail closed).
 */
export const runHealthSnapshot = internalMutation({
  args: {},
  returns: v.object({
    snapshotId: v.optional(v.string()),
    state: v.optional(v.string()),
    created: v.boolean(),
    skipped: v.optional(v.string()),
  }),
  handler: async (ctx) => {
    const environment = resolveEnvironment();
    if (environment === null) {
      return { created: false, skipped: 'ENVIRONMENT_UNSET' };
    }
    const now = Date.now();
    const { windowStart } = alignedBucket(now, ROLLUP_WINDOW_MS);
    const deadLettered = await countQueueStatus(ctx, 'DEAD_LETTERED');
    const quarantined = await countQueueStatus(ctx, 'QUARANTINED');
    const degraded = quarantined > 0 || deadLettered > 0;
    const state = degraded ? 'DEGRADED' : 'AVAILABLE';
    const snapshotId = `health_queue_${environment}_${windowStart}`;
    const persisted = await recordComponentHealthCore(ctx, {
      snapshotId,
      componentId: `queue:${environment}`,
      componentKind: 'QUEUE',
      environment,
      mandatory: true,
      state,
      observedAt: now,
      ...(degraded ? { reason: 'queue:attention' } : {}),
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
    return { snapshotId, state, created: persisted.created };
  },
});
