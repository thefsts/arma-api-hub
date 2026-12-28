// ARMA API Hub — durable governed job queue (Phase 8).
//
// This is the PERSISTENT server side of the worker's `HttpDurableQueue` client.
// The queue lives in the existing API Hub Convex deployment (`jobQueue` table);
// no Redis, no second database, no second Convex project, no paid broker.
//
// Durability and correctness properties:
//   * DURABLE PERSISTENCE — every job is a Convex document; nothing is held in
//     worker memory. A worker restart loses nothing.
//   * ATOMIC RESERVATION — Convex mutations are serializable. `reserve` reads
//     and patches the chosen job inside one transaction, so two workers can
//     never claim the same job.
//   * RESERVATION LEASES — a reserved job carries `leaseOwner` and
//     `leaseExpiresAt`. A crashed worker's lease expires and the job is
//     reclaimed (bounded by `leaseRecoveries` so a poison job cannot loop).
//   * CONCURRENCY PROTECTION — a job in IN_FLIGHT with a live lease is never
//     handed to a second worker.
//   * TENANT / ENVIRONMENT ISOLATION — every job is partitioned by
//     `tenantId` + `environment`; `reserve`, `release` and `size` can be
//     scoped to one partition and never cross it.
//   * IDEMPOTENCY / REPLAY PROTECTION — `enqueue` is keyed by `jobId`; a
//     replay returns the existing row (never a duplicate, never a reset).
//   * HELD-JOB PERSISTENCE — a governance hold is a durable HELD status that
//     preserves the job and does NOT consume its retry budget.
//   * RECONCILIATION QUARANTINE — an ambiguous delivery is QUARANTINED and is
//     never released by `release`.
//   * BOUNDED RETRIES — `attempt`/`maxAttempts` bound retries; exhausted jobs
//     are DEAD_LETTERED.
//   * AUTHENTICATED RELEASE — release is an internal mutation reachable only
//     through the authenticated HTTP boundary (see `convex/http.ts`).
//   * AUDIT EVENTS — every transition writes a redaction-safe audit event.
//
// Every function here is INTERNAL. The only external surface is the
// bearer-authenticated HTTP boundary in `convex/http.ts`.

import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { fail } from './lib/errors';
import { emitOperationalEvent } from './lib/operationalEmit';
import { writeAuditEvent } from './lib/audit';
import { jobQueueDoc } from './lib/returns';
import { jobQueueStatusValidator, quarantineResolutionValidator } from './lib/validators';

export type JobQueueStatus =
  'READY' | 'IN_FLIGHT' | 'HELD' | 'QUARANTINED' | 'ACKED' | 'DEAD_LETTERED';

/** Bounded JSON payload size (bytes). A governed job payload is small. */
export const MAX_PAYLOAD_BYTES = 65_536;
/** Upper bound on rows touched by one reserve/release sweep. */
export const MAX_SWEEP = 200;

/** The job envelope returned to the worker (payload stays JSON-encoded). */
const jobEnvelope = v.object({
  jobId: v.string(),
  type: v.string(),
  payloadJson: v.string(),
  attempt: v.number(),
  maxAttempts: v.number(),
  enqueuedAt: v.number(),
  availableAt: v.number(),
  // DQ-07: the per-reservation generation token the worker must present on
  // every fenced transition (ack / hold / dead-letter / reconcile / reschedule).
  leaseGeneration: v.number(),
});

type JobEnvelope = {
  jobId: string;
  type: string;
  payloadJson: string;
  attempt: number;
  maxAttempts: number;
  enqueuedAt: number;
  availableAt: number;
  leaseGeneration: number;
};

function toEnvelope(
  row: {
    jobId: string;
    type: string;
    payloadJson: string;
    attempt: number;
    maxAttempts: number;
    enqueuedAt: number;
    availableAt: number;
  },
  leaseGeneration: number,
): JobEnvelope {
  return {
    jobId: row.jobId,
    type: row.type,
    payloadJson: row.payloadJson,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    enqueuedAt: row.enqueuedAt,
    availableAt: row.availableAt,
    leaseGeneration,
  };
}

function requireNonEmpty(value: string, field: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('VALIDATION_FAILED', `${field} is required.`);
  }
}

function requireNonNegativeInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    fail('VALIDATION_FAILED', `${field} must be a non-negative integer.`);
  }
}

function requireValidPayloadJson(payloadJson: string): void {
  if (typeof payloadJson !== 'string' || payloadJson.length === 0) {
    fail('VALIDATION_FAILED', 'payloadJson is required.');
  }
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    fail('VALIDATION_FAILED', 'payloadJson exceeds the bounded payload size.', {
      limitBytes: MAX_PAYLOAD_BYTES,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch {
    fail('VALIDATION_FAILED', 'payloadJson must be valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    fail('VALIDATION_FAILED', 'payloadJson must encode a JSON object.');
  }
}

/** DEAD_LETTER observation for one job, in the same transaction. */
async function emitDeadLetter(
  ctx: MutationCtx,
  row: { jobId: string; tenantId: string; environment: string },
) {
  await emitOperationalEvent(ctx, {
    eventKind: 'DEAD_LETTER',
    dedupeKey: `job:${row.jobId}`,
    environment: row.environment,
    tenantId: row.tenantId,
    subjectRef: row.jobId,
  });
}

async function findByJobId(ctx: QueryCtx | MutationCtx, jobId: string) {
  return await ctx.db
    .query('jobQueue')
    .withIndex('by_jobId', (q) => q.eq('jobId', jobId))
    .first();
}

/**
 * Lease fencing (DQ-07).
 *
 * A job that is currently leased (IN_FLIGHT) may only be transitioned by the
 * worker that holds the CURRENT reservation. Each `reserve` is a distinct
 * reservation generation; a worker whose lease expired and was re-reserved
 * (even by the SAME worker identity) must not be able to acknowledge or mutate
 * the job using the superseded reservation.
 *
 * Fence resolution:
 *   * If the caller presents a `leaseGeneration`, it must equal the row's
 *     current generation (and the owner, if presented, must match). A
 *     superseded generation is rejected with CONFLICT regardless of whether
 *     the `leaseOwner` string matches.
 *   * If the caller presents ONLY `leaseOwner` (legacy/owner-only fence), the
 *     owner must match the current owner. This is unambiguous ONLY when the
 *     owner has not held a prior reservation of this job. When the same owner
 *     string has been reused across reservations (`leaseOwnerReused`), an
 *     owner-only fence cannot distinguish the superseded reservation from the
 *     current one, so it is rejected: the generation token is required.
 *
 * A job that is NOT leased (READY / HELD / QUARANTINED) has no lease to fence,
 * so the check is a no-op.
 */
function assertLeaseFence(
  row: {
    jobId: string;
    status: JobQueueStatus;
    leaseOwner?: string;
    leaseGeneration?: number;
    leaseOwnerReused?: boolean;
  },
  leaseOwner: string | undefined,
  leaseGeneration: number | undefined,
): void {
  if (row.status !== 'IN_FLIGHT') return;

  if (leaseGeneration !== undefined) {
    const current = row.leaseGeneration ?? 0;
    if (leaseGeneration !== current) {
      fail('CONFLICT', 'LEASE_FENCE_VIOLATION: superseded reservation generation.', {
        jobId: row.jobId,
      });
    }
    if (leaseOwner !== undefined && row.leaseOwner !== leaseOwner) {
      fail('CONFLICT', 'LEASE_FENCE_VIOLATION: lease owner mismatch.', {
        jobId: row.jobId,
      });
    }
    return;
  }

  if (leaseOwner === undefined || row.leaseOwner !== leaseOwner) {
    fail('CONFLICT', 'Lease fence mismatch: the job is leased to a different owner.', {
      jobId: row.jobId,
    });
  }
  if (row.leaseOwnerReused === true) {
    fail(
      'CONFLICT',
      'LEASE_FENCE_VIOLATION: reservation generation required for a reused lease owner.',
      { jobId: row.jobId },
    );
  }
}

/**
 * A tenant/environment partition must be supplied as a complete pair. A partial
 * partition is rejected rather than silently widened to the global (unscoped)
 * index — that widening would let a caller reserve another tenant's work.
 */
function requireCompletePartition(
  tenantId: string | undefined,
  environment: string | undefined,
): void {
  if ((tenantId === undefined) !== (environment === undefined)) {
    fail('VALIDATION_FAILED', 'tenantId and environment must be provided together.');
  }
}

// --- server-authoritative queue clock ---------------------------------------

/**
 * The furthest a caller may schedule work into the future, relative to the
 * server clock. Bounds a scheduling hint so a caller cannot park a job
 * indefinitely by supplying an unbounded `availableAt`.
 */
const MAX_SCHEDULE_HORIZON_MS = 3_600_000;

/**
 * Server-authoritative queue clock.
 *
 * A caller supplies `now` (the worker's clock, and the deterministic test
 * clock), but the SERVER clock is authoritative: a caller-supplied instant can
 * never be AHEAD of the server's own clock. Clamping means a caller cannot
 * claim work whose `availableAt` is in the server's future, cannot extend a
 * lease into the server's future, and cannot backdate a reservation or an
 * enqueue observation timestamp. A caller clock that LAGS the server is
 * honoured as-is: it only makes the queue more conservative (fewer jobs look
 * claimable and fewer leases look expired).
 */
function authoritativeNow(callerNow: number): number {
  const serverNow = Date.now();
  return callerNow > serverNow ? serverNow : callerNow;
}

/**
 * Bound a caller-supplied scheduling instant (`availableAt`) to the server
 * clock plus the bounded schedule horizon. Backoff instants are scheduling
 * hints and are intentionally allowed to be in the future; they are just not
 * allowed to be unboundedly far in the future.
 */
function boundedAvailableAt(availableAt: number, base: number): number {
  const ceiling = base + MAX_SCHEDULE_HORIZON_MS;
  return availableAt > ceiling ? ceiling : availableAt;
}

// --- durable retry transition (DQ-04 / DQ-05) ------------------------------

type RetryRow = {
  tenantId: string;
  environment: string;
  _id: Id<'jobQueue'>;
  jobId: string;
  status: JobQueueStatus;
  attempt: number;
  maxAttempts: number;
};

/**
 * Apply the bounded retry transition on the DURABLE row.
 *
 * This is the single place a `CLEAN_RETRYABLE` failure is scheduled. It is
 * shared by the dedicated fenced `reschedule` mutation (the worker's preferred
 * path) and by `enqueue`'s retry branch (the compatibility path over
 * `POST /queue/jobs`).
 *
 * Guarantees:
 *   * TERMINAL / QUARANTINED rows are never resurrected by a retry.
 *   * `attempt` advances exactly once per failed attempt and is visible on the
 *     durable row (DQ-04).
 *   * `availableAt` is set to the backoff instant and the row returns to READY
 *     so a later `reserve` at/after that instant can claim it (DQ-04).
 *   * A retry that would reach or exceed `maxAttempts` is NOT scheduled: the
 *     row is DEAD_LETTERED with a bounded reason and can never be reserved
 *     again (DQ-05).
 *   * The retry budget is distinct from `leaseRecoveries`: a lease recovery is
 *     a crash-recovery counter, never a retry.
 */
async function applyRetryTransition(
  ctx: MutationCtx,
  row: RetryRow,
  input: { attempt: number; availableAt: number; actor: string },
): Promise<{ jobId: string; status: JobQueueStatus }> {
  if (row.status === 'ACKED' || row.status === 'DEAD_LETTERED' || row.status === 'QUARANTINED') {
    return { jobId: row.jobId, status: row.status };
  }

  const now = Date.now();

  if (input.attempt >= row.maxAttempts) {
    await ctx.db.patch(row._id, {
      status: 'DEAD_LETTERED',
      attempt: input.attempt,
      reason: 'MAX_ATTEMPTS_EXHAUSTED',
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      completedAt: now,
      updatedAt: now,
    });
    await writeAuditEvent(ctx, {
      actor: input.actor,
      action: 'jobQueue.retry_exhausted',
      targetType: 'jobQueue',
      targetId: row.jobId,
      outcome: 'FAILURE',
      metadata: {
        status: 'DEAD_LETTERED',
        reason: 'MAX_ATTEMPTS_EXHAUSTED',
        attempt: input.attempt,
        maxAttempts: row.maxAttempts,
      },
    });
    await emitDeadLetter(ctx, row);
    return { jobId: row.jobId, status: 'DEAD_LETTERED' as const };
  }

  await ctx.db.patch(row._id, {
    status: 'READY',
    attempt: input.attempt,
    availableAt: input.availableAt,
    reason: 'RETRY_SCHEDULED',
    leaseOwner: undefined,
    leaseExpiresAt: undefined,
    updatedAt: now,
  });
  await writeAuditEvent(ctx, {
    actor: input.actor,
    action: 'jobQueue.retry_scheduled',
    targetType: 'jobQueue',
    targetId: row.jobId,
    outcome: 'SUCCESS',
    metadata: {
      status: 'READY',
      attempt: input.attempt,
      maxAttempts: row.maxAttempts,
      availableAt: input.availableAt,
    },
  });
  return { jobId: row.jobId, status: 'READY' as const };
}

// --- enqueue ----------------------------------------------------------------

export const enqueue = internalMutation({
  args: {
    jobId: v.string(),
    type: v.string(),
    payloadJson: v.string(),
    attempt: v.number(),
    maxAttempts: v.number(),
    enqueuedAt: v.number(),
    availableAt: v.number(),
    tenantId: v.string(),
    environment: v.string(),
    actor: v.string(),
  },
  returns: v.object({
    jobId: v.string(),
    created: v.boolean(),
    status: jobQueueStatusValidator,
  }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.type, 'type');
    requireNonEmpty(args.tenantId, 'tenantId');
    requireNonEmpty(args.environment, 'environment');
    requireNonEmpty(args.actor, 'actor');
    requireValidPayloadJson(args.payloadJson);
    requireNonNegativeInteger(args.attempt, 'attempt');
    requireNonNegativeInteger(args.maxAttempts, 'maxAttempts');
    if (args.maxAttempts < 1) {
      fail('VALIDATION_FAILED', 'maxAttempts must be at least 1.');
    }
    requireNonNegativeInteger(args.enqueuedAt, 'enqueuedAt');
    requireNonNegativeInteger(args.availableAt, 'availableAt');

    const existing = await findByJobId(ctx, args.jobId);
    if (existing !== null) {
      // Idempotent replay: same identity returns the existing row; a
      // conflicting reuse of the same jobId fails closed. The payload is part
      // of the identity: a replay that carries a DIFFERENT payload must never
      // be silently accepted as if it had been stored.
      if (
        existing.type !== args.type ||
        existing.tenantId !== args.tenantId ||
        existing.environment !== args.environment ||
        existing.payloadJson !== args.payloadJson
      ) {
        fail('IDEMPOTENCY_CONFLICT', 'jobId already exists with a different identity.', {
          jobId: args.jobId,
        });
      }

      // DQ-04 / DQ-05 (compatibility path).
      //
      // A repeat `jobId` with the SAME identity and a STRICTLY GREATER attempt
      // is the worker's retry re-enqueue after a `CLEAN_RETRYABLE` failure, not
      // an idempotent replay. It is applied as the bounded retry transition on
      // the durable row. An equal-or-lower attempt remains a pure replay and
      // returns the existing row unchanged.
      //
      // The dedicated `reschedule` mutation below is the preferred, strictly
      // lease-fenced path; this branch keeps the `POST /queue/jobs` contract
      // correct for callers that re-enqueue to retry.
      if (args.attempt > existing.attempt) {
        const transitioned = await applyRetryTransition(ctx, existing, {
          attempt: args.attempt,
          availableAt: args.availableAt,
          actor: args.actor,
        });
        return { jobId: transitioned.jobId, created: false, status: transitioned.status };
      }

      return { jobId: existing.jobId, created: false, status: existing.status };
    }

    const now = Date.now();
    await ctx.db.insert('jobQueue', {
      jobId: args.jobId,
      type: args.type,
      payloadJson: args.payloadJson,
      attempt: args.attempt,
      maxAttempts: args.maxAttempts,
      // Server-authoritative observation timestamp: a caller cannot place the
      // enqueue instant in the server's future.
      enqueuedAt: authoritativeNow(args.enqueuedAt),
      // Scheduling hint: may be in the future (backoff), but bounded.
      availableAt: boundedAvailableAt(args.availableAt, now),
      status: 'READY',
      tenantId: args.tenantId,
      environment: args.environment,
      leaseRecoveries: 0,
      updatedAt: now,
      createdAt: now,
    });

    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.enqueue',
      targetType: 'jobQueue',
      targetId: args.jobId,
      outcome: 'SUCCESS',
      metadata: {
        status: 'READY',
        attempt: args.attempt,
        tenantId: args.tenantId,
        environment: args.environment,
      },
    });

    return { jobId: args.jobId, created: true, status: 'READY' as const };
  },
});

// --- reschedule (durable retry, fenced) -------------------------------------

/**
 * The dedicated, lease-fenced durable retry transition (DQ-04 / DQ-05).
 *
 * The worker calls this on a `CLEAN_RETRYABLE` failure. It is the preferred
 * path because the retry transition has its own audited, fenced surface and
 * `enqueue` stays a pure idempotent replay for equal attempts.
 *
 * The transition is only applied by the worker that currently holds the lease:
 * a stale worker whose lease expired and was reclaimed cannot reschedule a job
 * that now belongs to another worker.
 */
export const reschedule = internalMutation({
  args: {
    jobId: v.string(),
    attempt: v.number(),
    availableAt: v.number(),
    leaseOwner: v.optional(v.string()),
    leaseGeneration: v.optional(v.number()),
    actor: v.string(),
  },
  returns: v.object({ jobId: v.string(), status: jobQueueStatusValidator }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.actor, 'actor');
    requireNonNegativeInteger(args.attempt, 'attempt');
    requireNonNegativeInteger(args.availableAt, 'availableAt');
    if (args.leaseGeneration !== undefined) {
      requireNonNegativeInteger(args.leaseGeneration, 'leaseGeneration');
    }
    const row = await findByJobId(ctx, args.jobId);
    if (row === null) fail('NOT_FOUND', 'Job not found.', { jobId: args.jobId });

    // A retry transition must strictly advance the attempt. An equal-or-lower
    // attempt is a replay, not a retry, and never rewinds the durable row.
    if (args.attempt <= row.attempt) {
      return { jobId: row.jobId, status: row.status };
    }

    // Strict lease fence: only the current lease holder may reschedule.
    assertLeaseFence(row, args.leaseOwner, args.leaseGeneration);

    return await applyRetryTransition(ctx, row, {
      attempt: args.attempt,
      availableAt: args.availableAt,
      actor: args.actor,
    });
  },
});

// --- reserve ----------------------------------------------------------------

/**
 * Reclaim jobs whose lease expired (worker crash). A reclaimed job returns to
 * READY without consuming a retry attempt; after `maxAttempts` recoveries the
 * job is dead-lettered so a poison job cannot loop forever.
 *
 * ISOLATION BOUNDARY: when the caller supplies a tenant/environment partition,
 * recovery is SCOPED to that partition. A partition-scoped reservation must not
 * sweep — and must not mutate — another partition's expired leases: that would
 * let one tenant's worker observe and rewrite another tenant's queue state.
 * Only an unscoped (operator) sweep recovers across partitions.
 */
async function reclaimExpiredLeases(
  ctx: MutationCtx,
  now: number,
  actor: string,
  limit: number,
  partition?: { tenantId: string; environment: string },
): Promise<number> {
  const expired =
    partition !== undefined
      ? await ctx.db
          .query('jobQueue')
          .withIndex('by_tenantId_environment_status_leaseExpiresAt', (q) =>
            q
              .eq('tenantId', partition.tenantId)
              .eq('environment', partition.environment)
              .eq('status', 'IN_FLIGHT')
              .lte('leaseExpiresAt', now),
          )
          .take(limit)
      : await ctx.db
          .query('jobQueue')
          .withIndex('by_status_leaseExpiresAt', (q) =>
            q.eq('status', 'IN_FLIGHT').lte('leaseExpiresAt', now),
          )
          .take(limit);

  let reclaimed = 0;
  for (const row of expired) {
    const recoveries = row.leaseRecoveries + 1;
    if (recoveries >= row.maxAttempts) {
      await ctx.db.patch(row._id, {
        status: 'DEAD_LETTERED',
        reason: 'LEASE_EXPIRED_MAX_RECOVERIES',
        leaseOwner: undefined,
        leaseExpiresAt: undefined,
        leaseRecoveries: recoveries,
        completedAt: now,
        updatedAt: now,
      });
      await emitDeadLetter(ctx, row);
      await writeAuditEvent(ctx, {
        actor,
        action: 'jobQueue.lease_expired.dead_letter',
        targetType: 'jobQueue',
        targetId: row.jobId,
        outcome: 'FAILURE',
        metadata: {
          reason: 'LEASE_EXPIRED_MAX_RECOVERIES',
          attempt: row.attempt,
          tenantId: row.tenantId,
          environment: row.environment,
        },
      });
    } else {
      await ctx.db.patch(row._id, {
        status: 'READY',
        availableAt: now,
        leaseOwner: undefined,
        leaseExpiresAt: undefined,
        leaseRecoveries: recoveries,
        reason: 'LEASE_EXPIRED',
        updatedAt: now,
      });
      await writeAuditEvent(ctx, {
        actor,
        action: 'jobQueue.lease_expired.reclaim',
        targetType: 'jobQueue',
        targetId: row.jobId,
        outcome: 'SUCCESS',
        metadata: {
          reason: 'LEASE_EXPIRED',
          attempt: row.attempt,
          tenantId: row.tenantId,
          environment: row.environment,
        },
      });
      reclaimed += 1;
    }
  }
  return reclaimed;
}

export const reserve = internalMutation({
  args: {
    now: v.number(),
    leaseOwner: v.string(),
    leaseMs: v.number(),
    tenantId: v.optional(v.string()),
    environment: v.optional(v.string()),
    actor: v.string(),
  },
  returns: v.union(v.object({ job: jobEnvelope }), v.null()),
  handler: async (ctx, args) => {
    requireNonEmpty(args.leaseOwner, 'leaseOwner');
    requireNonEmpty(args.actor, 'actor');
    requireNonNegativeInteger(args.now, 'now');
    if (!Number.isInteger(args.leaseMs) || args.leaseMs < 1) {
      fail('VALIDATION_FAILED', 'leaseMs must be a positive integer.');
    }
    if (args.tenantId !== undefined) requireNonEmpty(args.tenantId, 'tenantId');
    if (args.environment !== undefined) requireNonEmpty(args.environment, 'environment');
    requireCompletePartition(args.tenantId, args.environment);

    // Server-authoritative clock (see `authoritativeNow`): the caller's `now`
    // is honoured only up to the server clock.
    const now = authoritativeNow(args.now);

    const scopedTenant = args.tenantId;
    const scopedEnvironment = args.environment;

    // Crash recovery: reclaim expired leases before handing out new work.
    //
    // ISOLATION BOUNDARY: a partition-scoped reservation recovers ONLY its own
    // partition. The previous implementation ran a global expired-lease sweep
    // inside every scoped reservation, which let one tenant's worker mutate
    // (reclaim or dead-letter) another tenant's in-flight jobs. Only an
    // unscoped operator sweep recovers across partitions.
    await reclaimExpiredLeases(
      ctx,
      now,
      args.actor,
      MAX_SWEEP,
      scopedTenant !== undefined && scopedEnvironment !== undefined
        ? { tenantId: scopedTenant, environment: scopedEnvironment }
        : undefined,
    );

    const candidate =
      scopedTenant !== undefined && scopedEnvironment !== undefined
        ? await ctx.db
            .query('jobQueue')
            .withIndex('by_tenantId_environment_status_availableAt', (q) =>
              q
                .eq('tenantId', scopedTenant)
                .eq('environment', scopedEnvironment)
                .eq('status', 'READY')
                .lte('availableAt', now),
            )
            .first()
        : await ctx.db
            .query('jobQueue')
            .withIndex('by_status_availableAt', (q) =>
              q.eq('status', 'READY').lte('availableAt', now),
            )
            .first();

    if (candidate === null) return null;

    // DQ-07: each reservation is a distinct generation. `leaseOwners` tracks
    // every owner that has ever held this job; if the reserving owner is
    // already in that set, an owner-only fence is ambiguous and the worker must
    // present the generation token.
    const priorOwners = candidate.leaseOwners ?? [];
    const leaseGeneration = (candidate.leaseGeneration ?? 0) + 1;
    const leaseOwnerReused = priorOwners.includes(args.leaseOwner);
    const leaseOwners = leaseOwnerReused ? priorOwners : [...priorOwners, args.leaseOwner];

    // Atomic claim: the read and the patch are one serializable transaction, so
    // a second concurrent reserve cannot claim the same row.
    await ctx.db.patch(candidate._id, {
      status: 'IN_FLIGHT',
      leaseOwner: args.leaseOwner,
      leaseExpiresAt: now + args.leaseMs,
      leaseGeneration,
      leaseOwners,
      leaseOwnerReused,
      reservedAt: now,
      reason: undefined,
      updatedAt: now,
    });

    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.reserve',
      targetType: 'jobQueue',
      targetId: candidate.jobId,
      outcome: 'SUCCESS',
      metadata: {
        status: 'IN_FLIGHT',
        attempt: candidate.attempt,
        tenantId: candidate.tenantId,
        environment: candidate.environment,
      },
    });

    return { job: toEnvelope(candidate, leaseGeneration) };
  },
});

// --- ack --------------------------------------------------------------------

export const ack = internalMutation({
  args: {
    jobId: v.string(),
    leaseOwner: v.optional(v.string()),
    leaseGeneration: v.optional(v.number()),
    actor: v.string(),
  },
  returns: v.object({ jobId: v.string(), status: jobQueueStatusValidator }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.actor, 'actor');
    if (args.leaseGeneration !== undefined) {
      requireNonNegativeInteger(args.leaseGeneration, 'leaseGeneration');
    }
    const row = await findByJobId(ctx, args.jobId);
    if (row === null) fail('NOT_FOUND', 'Job not found.', { jobId: args.jobId });
    if (row.status !== 'IN_FLIGHT') {
      fail('CONFLICT', 'Only an in-flight job can be acknowledged.', { jobId: args.jobId });
    }
    assertLeaseFence(row, args.leaseOwner, args.leaseGeneration);
    const now = Date.now();
    await ctx.db.patch(row._id, {
      status: 'ACKED',
      completedAt: now,
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.ack',
      targetType: 'jobQueue',
      targetId: args.jobId,
      outcome: 'SUCCESS',
      metadata: { status: 'ACKED', attempt: row.attempt },
    });
    return { jobId: args.jobId, status: 'ACKED' as const };
  },
});

// --- dead-letter ------------------------------------------------------------

export const deadLetter = internalMutation({
  args: {
    jobId: v.string(),
    reason: v.string(),
    leaseOwner: v.optional(v.string()),
    leaseGeneration: v.optional(v.number()),
    actor: v.string(),
  },
  returns: v.object({ jobId: v.string(), status: jobQueueStatusValidator }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.actor, 'actor');
    const row = await findByJobId(ctx, args.jobId);
    if (row === null) fail('NOT_FOUND', 'Job not found.', { jobId: args.jobId });
    if (row.status === 'ACKED' || row.status === 'DEAD_LETTERED') {
      // Terminal: replay cannot resurrect or re-classify a finished job.
      return { jobId: args.jobId, status: row.status };
    }
    assertLeaseFence(row, args.leaseOwner, args.leaseGeneration);
    const now = Date.now();
    await ctx.db.patch(row._id, {
      status: 'DEAD_LETTERED',
      reason: args.reason,
      completedAt: now,
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.dead_letter',
      targetType: 'jobQueue',
      targetId: args.jobId,
      outcome: 'FAILURE',
      metadata: { status: 'DEAD_LETTERED', reason: args.reason, attempt: row.attempt },
    });
    await emitDeadLetter(ctx, row);
    return { jobId: args.jobId, status: 'DEAD_LETTERED' as const };
  },
});

// --- hold (governance) ------------------------------------------------------

export const hold = internalMutation({
  args: {
    jobId: v.string(),
    reason: v.string(),
    leaseOwner: v.optional(v.string()),
    leaseGeneration: v.optional(v.number()),
    actor: v.string(),
  },
  returns: v.object({ jobId: v.string(), status: jobQueueStatusValidator }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.actor, 'actor');
    const row = await findByJobId(ctx, args.jobId);
    if (row === null) fail('NOT_FOUND', 'Job not found.', { jobId: args.jobId });
    if (row.status === 'ACKED' || row.status === 'DEAD_LETTERED') {
      // A finished job is never resurrected by a governance hold.
      return { jobId: args.jobId, status: row.status };
    }
    if (row.status === 'QUARANTINED') {
      // An ambiguous delivery stays quarantined; a hold must not downgrade it.
      return { jobId: args.jobId, status: row.status };
    }
    assertLeaseFence(row, args.leaseOwner, args.leaseGeneration);
    const now = Date.now();
    // NOTE: `attempt` is deliberately unchanged — a governance hold preserves
    // the accepted job without consuming its retry budget.
    await ctx.db.patch(row._id, {
      status: 'HELD',
      reason: args.reason,
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.hold',
      targetType: 'jobQueue',
      targetId: args.jobId,
      outcome: 'SUCCESS',
      metadata: { status: 'HELD', reason: args.reason, attempt: row.attempt },
    });
    return { jobId: args.jobId, status: 'HELD' as const };
  },
});

// --- hold for reconciliation (ambiguous delivery) ---------------------------

export const holdForReconciliation = internalMutation({
  args: {
    jobId: v.string(),
    reason: v.string(),
    leaseOwner: v.optional(v.string()),
    leaseGeneration: v.optional(v.number()),
    actor: v.string(),
  },
  returns: v.object({ jobId: v.string(), status: jobQueueStatusValidator }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.actor, 'actor');
    const row = await findByJobId(ctx, args.jobId);
    if (row === null) fail('NOT_FOUND', 'Job not found.', { jobId: args.jobId });
    if (row.status === 'ACKED' || row.status === 'DEAD_LETTERED') {
      return { jobId: args.jobId, status: row.status };
    }
    assertLeaseFence(row, args.leaseOwner, args.leaseGeneration);
    const now = Date.now();
    await ctx.db.patch(row._id, {
      status: 'QUARANTINED',
      reason: args.reason,
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      // A fresh quarantine invalidates any prior reconciliation: the ambiguity
      // must be re-resolved against the current attempt, never inherited.
      quarantineResolution: undefined,
      quarantineEvidence: undefined,
      quarantineResolvedBy: undefined,
      quarantineResolvedAt: undefined,
      updatedAt: now,
    });
    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.quarantine',
      targetType: 'jobQueue',
      targetId: args.jobId,
      outcome: 'SUCCESS',
      metadata: { status: 'QUARANTINED', reason: args.reason, attempt: row.attempt },
    });
    return { jobId: args.jobId, status: 'QUARANTINED' as const };
  },
});

// --- quarantine reconciliation (safe recovery, no blind replay) -------------
//
// A QUARANTINED job is an AMBIGUOUS delivery: the Hub cannot prove whether the
// external side effect was applied. `release` deliberately never touches it.
// Reconciliation is the ONLY exit, and it requires an explicit, evidenced
// decision from a closed set — there is no "retry anyway" path:
//
//   CONFIRMED_DELIVERED     → ACKED        (side effect applied; never replayed)
//   CONFIRMED_NOT_DELIVERED → READY        (side effect verified absent; re-queued
//                                           under the normal bounded retry budget)
//   ABANDONED               → DEAD_LETTERED (operator declines to retry)
//
// The resolution is durable on the row (resolution + evidence + resolver +
// timestamp) so a replay of the same decision is idempotent and a DIFFERENT
// decision on an already-resolved row is a conflict, never an overwrite.
//
// `expectedAttempt` is an optimistic-concurrency guard: the resolver must state
// the attempt number it observed when the job was quarantined. If the row has
// moved on, the resolution is rejected as stale rather than applied to a job
// the operator never inspected.

export const resolveQuarantined = internalMutation({
  args: {
    jobId: v.string(),
    resolution: quarantineResolutionValidator,
    evidence: v.string(),
    expectedAttempt: v.number(),
    actor: v.string(),
    now: v.optional(v.number()),
  },
  returns: v.object({
    jobId: v.string(),
    status: jobQueueStatusValidator,
    resolution: quarantineResolutionValidator,
    outcome: v.union(v.literal('RESOLVED'), v.literal('EXISTING')),
  }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    requireNonEmpty(args.actor, 'actor');
    requireNonEmpty(args.evidence, 'evidence');
    requireNonNegativeInteger(args.expectedAttempt, 'expectedAttempt');
    if (args.now !== undefined) requireNonNegativeInteger(args.now, 'now');

    const row = await findByJobId(ctx, args.jobId);
    if (row === null) fail('NOT_FOUND', 'Job not found.', { jobId: args.jobId });

    // Idempotent replay of the SAME evidenced decision.
    if (row.quarantineResolution === args.resolution && row.quarantineEvidence === args.evidence) {
      return {
        jobId: args.jobId,
        status: row.status,
        resolution: args.resolution,
        outcome: 'EXISTING' as const,
      };
    }

    // A different decision on an already-resolved row is a conflict.
    if (row.quarantineResolution !== undefined) {
      fail('CONFLICT', 'Quarantined job already resolved with a different outcome.', {
        jobId: args.jobId,
      });
    }

    if (row.status !== 'QUARANTINED') {
      fail('CONFLICT', 'Only a quarantined job can be reconciled.', {
        jobId: args.jobId,
        status: row.status,
      });
    }

    if (row.attempt !== args.expectedAttempt) {
      fail('CONFLICT', 'STALE_QUARANTINE: the job attempt has moved since quarantine.', {
        jobId: args.jobId,
        attempt: row.attempt,
      });
    }

    const now = authoritativeNow(args.now ?? Date.now());
    const evidence = args.evidence.slice(0, 512);

    let nextStatus: JobQueueStatus;
    let nextAttempt = row.attempt;
    let nextAvailableAt = row.availableAt;
    let nextReason: string | undefined = row.reason;
    let completedAt: number | undefined = row.completedAt;

    if (args.resolution === 'CONFIRMED_DELIVERED') {
      // The side effect was applied. Acknowledge; never replay.
      nextStatus = 'ACKED';
      completedAt = now;
      nextReason = 'quarantine:CONFIRMED_DELIVERED';
    } else if (args.resolution === 'ABANDONED') {
      nextStatus = 'DEAD_LETTERED';
      completedAt = now;
      nextReason = 'quarantine:ABANDONED';
    } else {
      // CONFIRMED_NOT_DELIVERED: the side effect was verified absent, so a
      // replay is safe — but it still spends the bounded retry budget so a
      // poison job cannot be re-queued forever.
      nextAttempt = row.attempt + 1;
      if (nextAttempt >= row.maxAttempts) {
        nextStatus = 'DEAD_LETTERED';
        completedAt = now;
        nextReason = 'quarantine:retry_budget_exhausted';
      } else {
        nextStatus = 'READY';
        nextAvailableAt = now;
        nextReason = undefined;
      }
    }

    await ctx.db.patch(row._id, {
      status: nextStatus,
      attempt: nextAttempt,
      availableAt: nextAvailableAt,
      reason: nextReason,
      ...(completedAt !== undefined ? { completedAt } : {}),
      leaseOwner: undefined,
      leaseExpiresAt: undefined,
      quarantineResolution: args.resolution,
      quarantineEvidence: evidence,
      quarantineResolvedBy: args.actor,
      quarantineResolvedAt: now,
      updatedAt: now,
    });

    await writeAuditEvent(ctx, {
      actor: args.actor,
      action: 'jobQueue.resolve_quarantine',
      targetType: 'jobQueue',
      targetId: args.jobId,
      outcome: args.resolution === 'ABANDONED' ? 'FAILURE' : 'SUCCESS',
      metadata: {
        status: nextStatus,
        resolution: args.resolution,
        evidenceRef: evidence,
        attempt: nextAttempt,
        tenantId: row.tenantId,
        environment: row.environment,
      },
    });

    if (nextStatus === 'DEAD_LETTERED') await emitDeadLetter(ctx, row);

    return {
      jobId: args.jobId,
      status: nextStatus,
      resolution: args.resolution,
      outcome: 'RESOLVED' as const,
    };
  },
});

/** List quarantined jobs (bounded), optionally scoped to one partition. */
export const listQuarantined = internalQuery({
  args: {
    tenantId: v.optional(v.string()),
    environment: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.array(jobQueueDoc),
  handler: async (ctx, args) => {
    if (args.tenantId !== undefined) requireNonEmpty(args.tenantId, 'tenantId');
    if (args.environment !== undefined) requireNonEmpty(args.environment, 'environment');
    requireCompletePartition(args.tenantId, args.environment);
    const limit = Math.min(Math.max(args.limit ?? 50, 1), MAX_SWEEP);
    const scopedTenant = args.tenantId;
    const scopedEnvironment = args.environment;
    return scopedTenant !== undefined && scopedEnvironment !== undefined
      ? await ctx.db
          .query('jobQueue')
          .withIndex('by_tenantId_environment_status_enqueuedAt', (q) =>
            q
              .eq('tenantId', scopedTenant)
              .eq('environment', scopedEnvironment)
              .eq('status', 'QUARANTINED'),
          )
          .take(limit)
      : await ctx.db
          .query('jobQueue')
          .withIndex('by_status_enqueuedAt', (q) => q.eq('status', 'QUARANTINED'))
          .take(limit);
  },
});

// --- release (governance hold lifted) ---------------------------------------

export const release = internalMutation({
  args: {
    now: v.number(),
    actor: v.string(),
    tenantId: v.optional(v.string()),
    environment: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.object({ released: v.number() }),
  handler: async (ctx, args) => {
    requireNonEmpty(args.actor, 'actor');
    requireNonNegativeInteger(args.now, 'now');
    if (args.tenantId !== undefined) requireNonEmpty(args.tenantId, 'tenantId');
    if (args.environment !== undefined) requireNonEmpty(args.environment, 'environment');
    requireCompletePartition(args.tenantId, args.environment);
    const limit = Math.min(Math.max(args.limit ?? MAX_SWEEP, 1), MAX_SWEEP);
    // Server-authoritative clock: a released job becomes claimable at the
    // server's instant, never at a caller-supplied future instant.
    const now = authoritativeNow(args.now);

    const scopedTenant = args.tenantId;
    const scopedEnvironment = args.environment;

    // Only HELD jobs are released. QUARANTINED (ambiguous) jobs are never
    // auto-replayed by a release sweep.
    const held =
      scopedTenant !== undefined && scopedEnvironment !== undefined
        ? await ctx.db
            .query('jobQueue')
            .withIndex('by_tenantId_environment_status_enqueuedAt', (q) =>
              q
                .eq('tenantId', scopedTenant)
                .eq('environment', scopedEnvironment)
                .eq('status', 'HELD'),
            )
            .take(limit)
        : await ctx.db
            .query('jobQueue')
            .withIndex('by_status_enqueuedAt', (q) => q.eq('status', 'HELD'))
            .take(limit);

    for (const row of held) {
      await ctx.db.patch(row._id, {
        status: 'READY',
        availableAt: now,
        reason: undefined,
        updatedAt: now,
      });
    }

    if (held.length > 0) {
      await writeAuditEvent(ctx, {
        actor: args.actor,
        action: 'jobQueue.release',
        targetType: 'jobQueue',
        targetId: 'release',
        outcome: 'SUCCESS',
        metadata: { status: 'READY', attempt: held.length },
      });
    }

    return { released: held.length };
  },
});

// --- size / inspection ------------------------------------------------------

export const size = internalQuery({
  args: {
    tenantId: v.optional(v.string()),
    environment: v.optional(v.string()),
  },
  returns: v.object({
    size: v.number(),
    inFlight: v.number(),
    held: v.number(),
    quarantined: v.number(),
    deadLettered: v.number(),
    acked: v.number(),
  }),
  handler: async (ctx, args) => {
    requireCompletePartition(args.tenantId, args.environment);
    const scopedTenant = args.tenantId;
    const scopedEnvironment = args.environment;
    const scoped = scopedTenant !== undefined && scopedEnvironment !== undefined;

    async function countStatus(status: JobQueueStatus): Promise<number> {
      const rows = scoped
        ? await ctx.db
            .query('jobQueue')
            .withIndex('by_tenantId_environment_status_availableAt', (q) =>
              q
                .eq('tenantId', scopedTenant as string)
                .eq('environment', scopedEnvironment as string)
                .eq('status', status),
            )
            .take(MAX_SWEEP)
        : await ctx.db
            .query('jobQueue')
            .withIndex('by_status_availableAt', (q) => q.eq('status', status))
            .take(MAX_SWEEP);
      return rows.length;
    }

    return {
      size: await countStatus('READY'),
      inFlight: await countStatus('IN_FLIGHT'),
      held: await countStatus('HELD'),
      quarantined: await countStatus('QUARANTINED'),
      deadLettered: await countStatus('DEAD_LETTERED'),
      acked: await countStatus('ACKED'),
    };
  },
});

export const getByJobId = internalQuery({
  args: { jobId: v.string() },
  returns: v.union(jobQueueDoc, v.null()),
  handler: async (ctx, args) => {
    requireNonEmpty(args.jobId, 'jobId');
    return await findByJobId(ctx, args.jobId);
  },
});

export const listByStatus = internalQuery({
  args: {
    status: jobQueueStatusValidator,
    limit: v.optional(v.number()),
  },
  returns: v.array(jobQueueDoc),
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.limit ?? 50, 1), MAX_SWEEP);
    return await ctx.db
      .query('jobQueue')
      .withIndex('by_status_enqueuedAt', (q) => q.eq('status', args.status))
      .take(limit);
  },
});
