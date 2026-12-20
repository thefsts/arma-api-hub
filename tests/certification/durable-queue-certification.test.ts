// ARMA API Hub — Chat 4 RELEASE CERTIFICATION: durable queue.
//
// Drives the REAL durable queue through the REAL bearer-authenticated HTTP
// boundary (`convex/http.ts` -> `internal.jobQueue.*` over the `jobQueue`
// table) and the REAL worker client (`HttpDurableQueue`).
//
// Coverage maps 1:1 to the PM's 19 durable-queue properties:
//   1  durable enqueue                11 backoff
//   2  conflicting duplicate payloads 12 tenant isolation
//   3  atomic reservation             13 environment isolation
//   4  concurrent workers             14 held-job persistence
//   5  reservation ownership          15 authenticated release
//   6  lease fencing                  16 dead-letter behavior
//   7  stale worker acknowledgment    17 reconciliation quarantine
//   8  expired lease recovery         18 duplicate delivery
//   9  worker crash recovery          19 unauthorized transitions
//   10 bounded retry
//
// RELEASE-BLOCKER REGRESSIONS: the four defects originally recorded as
// `it.fails` in docs/qa/DEFECT-REGISTER.md (DQ-04 durable retry scheduling,
// DQ-05 durable attempt budget, SEC-01 active credential verification,
// SEC-02 bounded lease validation) are now FIXED. Their markers were removed
// and the assertions are unchanged, so each one is a normal passing regression
// test that fails again if the fix regresses.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { setup, type TestConvex } from '../convex/helpers.js';
import { computeBackoff, MAX_RETRY_ATTEMPTS } from '../../apps/worker/src/retry.js';
import { HttpDurableQueue } from '../../apps/worker/src/boundary.js';
import {
  ENV_DEV,
  ENV_PROD,
  NOW,
  QUEUE_TOKEN,
  TENANT_A,
  TENANT_B,
  auditActions,
  clearBoundaryEnv,
  enqueueJob,
  installBoundaryEnv,
  post,
  queueRow,
  reserveJob,
} from './helpers.js';

beforeAll(() => {
  installBoundaryEnv();
});

afterAll(() => {
  clearBoundaryEnv();
});

const QUEUE_ROUTES = [
  '/queue/jobs',
  '/queue/reserve',
  '/queue/ack',
  '/queue/dead-letter',
  '/queue/hold',
  '/queue/reconcile',
  '/queue/release',
  '/queue/size',
] as const;

async function ack(t: TestConvex, jobId: string, leaseOwner?: string) {
  return await post(t, '/queue/ack', {
    jobId,
    ...(leaseOwner !== undefined ? { leaseOwner } : {}),
  });
}

async function hold(t: TestConvex, jobId: string, leaseOwner?: string, reason = 'cert-hold') {
  return await post(t, '/queue/hold', {
    jobId,
    reason,
    ...(leaseOwner !== undefined ? { leaseOwner } : {}),
  });
}

async function deadLetter(t: TestConvex, jobId: string, leaseOwner?: string, reason = 'cert-dl') {
  return await post(t, '/queue/dead-letter', {
    jobId,
    reason,
    ...(leaseOwner !== undefined ? { leaseOwner } : {}),
  });
}

async function reconcile(t: TestConvex, jobId: string, leaseOwner?: string) {
  return await post(t, '/queue/reconcile', {
    jobId,
    reason: 'cert-ambiguous',
    ...(leaseOwner !== undefined ? { leaseOwner } : {}),
  });
}

async function release(t: TestConvex, over: Record<string, unknown> = {}) {
  return await post(t, '/queue/release', { now: NOW, ...over });
}

async function size(t: TestConvex, over: Record<string, unknown> = {}) {
  return await post(t, '/queue/size', over);
}

// ============================================================================
// 1. Durable enqueue
// ============================================================================

describe('certification durable queue: durable enqueue', () => {
  it('persists a job as a durable READY row with its full identity', async () => {
    const t = setup();
    const result = await enqueueJob(t);
    expect(result.status).toBe(200);
    expect(result.body['created']).toBe(true);
    expect(result.body['status']).toBe('READY');

    const row = await queueRow(t, 'job-0001');
    expect(row).not.toBeNull();
    expect(row?.status).toBe('READY');
    expect(row?.type).toBe('governed.dispatch');
    expect(row?.attempt).toBe(0);
    expect(row?.maxAttempts).toBe(3);
    expect(row?.tenantId).toBe(TENANT_A);
    expect(row?.environment).toBe(ENV_DEV);
    expect(row?.leaseRecoveries).toBe(0);
    expect(JSON.parse(row?.payloadJson ?? '{}')).toEqual({
      request: { tenantId: TENANT_A, environment: ENV_DEV },
    });
    expect(await auditActions(t)).toContain('jobQueue.enqueue');
  });

  it('rejects a job with no resolvable tenant/environment partition', async () => {
    const t = setup();
    const result = await enqueueJob(t, { payload: { request: {} } });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('MISSING_PARTITION');
    expect(await queueRow(t, 'job-0001')).toBeNull();
  });

  it('rejects an oversized payload (bounded payload size)', async () => {
    const t = setup();
    const big = { request: { tenantId: TENANT_A, environment: ENV_DEV }, blob: 'x'.repeat(70_000) };
    const result = await enqueueJob(t, { payload: big });
    expect(result.status).toBe(409);
    expect(result.body['error']).toBe('ENQUEUE_REJECTED');
    expect(await queueRow(t, 'job-0001')).toBeNull();
  });

  it('rejects a non-object payload', async () => {
    const t = setup();
    const result = await enqueueJob(t, { payload: 'not-an-object' });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_JOB');
  });

  it('rejects a job missing required envelope fields', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', { jobId: 'job-0001' });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_JOB');
  });
});

// ============================================================================
// 2 + 18. Duplicate delivery / conflicting duplicate payloads
// ============================================================================

describe('certification durable queue: duplicate delivery and conflicting payloads', () => {
  it('treats a byte-identical replay as idempotent (no duplicate row)', async () => {
    const t = setup();
    const first = await enqueueJob(t);
    const second = await enqueueJob(t);
    expect(first.body['created']).toBe(true);
    expect(second.status).toBe(200);
    expect(second.body['created']).toBe(false);
    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows).toHaveLength(1);
  });

  it('an idempotent replay never resets a job that has already been reserved', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    const replay = await enqueueJob(t);
    expect(replay.status).toBe(200);
    expect(replay.body['created']).toBe(false);
    expect(replay.body['status']).toBe('IN_FLIGHT');
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('IN_FLIGHT');
    expect(row?.leaseOwner).toBe('worker-a');
  });

  it('rejects a conflicting job type for the same jobId', async () => {
    const t = setup();
    await enqueueJob(t);
    const conflict = await enqueueJob(t, { type: 'other.type' });
    expect(conflict.status).toBe(409);
    expect(conflict.body['error']).toBe('ENQUEUE_REJECTED');
  });

  it('rejects a conflicting tenant partition for the same jobId', async () => {
    const t = setup();
    await enqueueJob(t);
    const conflict = await enqueueJob(t, {
      payload: { request: { tenantId: TENANT_B, environment: ENV_DEV } },
    });
    expect(conflict.status).toBe(409);
  });

  it('rejects a conflicting PAYLOAD for the same jobId (DQ-01 fixed)', async () => {
    const t = setup();
    await enqueueJob(t);
    const conflict = await enqueueJob(t, {
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV }, tampered: true },
    });
    expect(conflict.status).toBe(409);
    const row = await queueRow(t, 'job-0001');
    // The original payload is untouched — the conflicting replay never overwrote it.
    expect(JSON.parse(row?.payloadJson ?? '{}')).toEqual({
      request: { tenantId: TENANT_A, environment: ENV_DEV },
    });
  });
});

// ============================================================================
// 3 + 4 + 5. Atomic reservation, concurrent workers, ownership
// ============================================================================

describe('certification durable queue: atomic reservation and concurrency', () => {
  it('a second reserve returns null while the only job is in flight', async () => {
    const t = setup();
    await enqueueJob(t);
    const first = await reserveJob(t);
    expect(first.status).toBe(200);
    expect(first.body['job']).not.toBeNull();
    const second = await reserveJob(t, { leaseOwner: 'worker-b' });
    expect(second.status).toBe(200);
    expect(second.body['job']).toBeNull();
  });

  it('12 concurrent workers each claim a distinct job (no double-claim)', async () => {
    const t = setup();
    for (let i = 0; i < 12; i += 1) {
      await enqueueJob(t, { jobId: `job-${String(i).padStart(4, '0')}` });
    }
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        reserveJob(t, { leaseOwner: `worker-${i}`, leaseMs: 60_000 }),
      ),
    );
    const claimed = results.map((r) => (r.body['job'] as { jobId: string } | null)?.jobId);
    expect(claimed.every((id) => typeof id === 'string')).toBe(true);
    expect(new Set(claimed).size).toBe(12);
    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows.filter((r) => r.status === 'IN_FLIGHT')).toHaveLength(12);
  });

  it('records reservation ownership and lease expiry on the durable row', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-owner', leaseMs: 30_000 });
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('IN_FLIGHT');
    expect(row?.leaseOwner).toBe('worker-owner');
    expect(row?.leaseExpiresAt).toBe(NOW + 30_000);
    expect(row?.reservedAt).toBe(NOW);
  });

  it('a live lease blocks a second worker from claiming the same job', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 60_000 });
    // Before expiry: nothing to claim.
    const early = await reserveJob(t, { now: NOW + 30_000, leaseOwner: 'worker-b' });
    expect(early.body['job']).toBeNull();
    // After expiry: the job is reclaimed and handed to worker-b.
    const late = await reserveJob(t, { now: NOW + 61_000, leaseOwner: 'worker-b' });
    expect((late.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
    const row = await queueRow(t, 'job-0001');
    expect(row?.leaseOwner).toBe('worker-b');
  });
});

// ============================================================================
// 6 + 7. Lease fencing and stale-worker acknowledgment
// ============================================================================

describe('certification durable queue: lease fencing', () => {
  async function reclaimed(t: TestConvex) {
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    // Lease expires; worker-b reclaims the job.
    const reclaimedResult = await reserveJob(t, {
      now: NOW + 5_000,
      leaseOwner: 'worker-b',
      leaseMs: 60_000,
    });
    expect((reclaimedResult.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
    return reclaimedResult;
  }

  it('rejects a stale worker ack after another worker acquired the lease', async () => {
    const t = setup();
    await reclaimed(t);
    const stale = await ack(t, 'job-0001', 'worker-a');
    expect(stale.status).toBe(409);
    expect(stale.body['error']).toBe('ACK_REJECTED');
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('IN_FLIGHT');
    expect(row?.leaseOwner).toBe('worker-b');
  });

  it('rejects an unfenced ack of a leased job (fail closed)', async () => {
    const t = setup();
    await reclaimed(t);
    const unfenced = await ack(t, 'job-0001');
    expect(unfenced.status).toBe(409);
    expect((await queueRow(t, 'job-0001'))?.status).toBe('IN_FLIGHT');
  });

  it('rejects a stale worker hold, dead-letter and quarantine after lease transfer', async () => {
    const t = setup();
    await reclaimed(t);
    expect((await hold(t, 'job-0001', 'worker-a')).status).toBe(409);
    expect((await deadLetter(t, 'job-0001', 'worker-a')).status).toBe(409);
    expect((await reconcile(t, 'job-0001', 'worker-a')).status).toBe(409);
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('IN_FLIGHT');
    expect(row?.leaseOwner).toBe('worker-b');
  });

  it('allows the current lease owner to acknowledge', async () => {
    const t = setup();
    await reclaimed(t);
    const ok = await ack(t, 'job-0001', 'worker-b');
    expect(ok.status).toBe(200);
    expect(ok.body['status']).toBe('ACKED');
    expect((await queueRow(t, 'job-0001'))?.status).toBe('ACKED');
  });

  it('rejects an ack of a job that is not in flight', async () => {
    const t = setup();
    await enqueueJob(t);
    const result = await ack(t, 'job-0001', 'worker-a');
    expect(result.status).toBe(409);
    expect((await queueRow(t, 'job-0001'))?.status).toBe('READY');
  });
});

// ============================================================================
// 8 + 9. Expired lease recovery and worker crash recovery
// ============================================================================

describe('certification durable queue: crash and lease recovery', () => {
  it('reclaims an expired lease without consuming the retry budget', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    const recovered = await reserveJob(t, { now: NOW + 2_000, leaseOwner: 'worker-b' });
    expect((recovered.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('IN_FLIGHT');
    expect(row?.leaseOwner).toBe('worker-b');
    expect(row?.leaseRecoveries).toBe(1);
    expect(row?.attempt).toBe(0); // recovery is not a retry
    expect(await auditActions(t)).toContain('jobQueue.lease_expired.reclaim');
  });

  it('dead-letters a poison job once lease recoveries exhaust the bound', async () => {
    const t = setup();
    await enqueueJob(t, { maxAttempts: 1 });
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    // maxAttempts=1 -> the first expiry recovery dead-letters the poison job.
    const sweep = await reserveJob(t, { now: NOW + 2_000, leaseOwner: 'worker-b' });
    expect(sweep.body['job']).toBeNull();
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('DEAD_LETTERED');
    expect(row?.reason).toBe('LEASE_EXPIRED_MAX_RECOVERIES');
    expect(row?.leaseRecoveries).toBe(1);
    expect(await auditActions(t)).toContain('jobQueue.lease_expired.dead_letter');
  });

  it('a dead-lettered job is terminal and cannot be resurrected by a sweep', async () => {
    const t = setup();
    await enqueueJob(t, { maxAttempts: 1 });
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    await reserveJob(t, { now: NOW + 2_000, leaseOwner: 'worker-b' });
    const later = await reserveJob(t, { now: NOW + 10_000, leaseOwner: 'worker-c' });
    expect(later.body['job']).toBeNull();
    expect((await queueRow(t, 'job-0001'))?.status).toBe('DEAD_LETTERED');
  });

  it('a worker restart loses nothing: a crashed worker lease is reclaimed by the next worker', async () => {
    const t = setup();
    await enqueueJob(t);
    // Worker A reserves and "crashes" (never acks).
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 5_000 });
    // Worker B starts later and reclaims the same job exactly once.
    const b = await reserveJob(t, { now: NOW + 6_000, leaseOwner: 'worker-b' });
    expect((b.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
    const acked = await ack(t, 'job-0001', 'worker-b');
    expect(acked.status).toBe(200);
    const again = await reserveJob(t, { now: NOW + 7_000, leaseOwner: 'worker-c' });
    expect(again.body['job']).toBeNull();
  });
});

// ============================================================================
// 10 + 11. Bounded retry and backoff
// ============================================================================

describe('certification durable queue: bounded retry and backoff', () => {
  it('computes a bounded exponential backoff schedule', () => {
    expect(computeBackoff(0)).toEqual({ allowed: true, delayMs: 1_000, nextAttempt: 1 });
    expect(computeBackoff(1)).toEqual({ allowed: true, delayMs: 5_000, nextAttempt: 2 });
    expect(computeBackoff(2)).toEqual({ allowed: true, delayMs: 30_000, nextAttempt: 3 });
    expect(computeBackoff(3)).toEqual({ allowed: true, delayMs: 120_000, nextAttempt: 4 });
    expect(computeBackoff(4)).toEqual({ allowed: true, delayMs: 600_000, nextAttempt: 5 });
    expect(computeBackoff(MAX_RETRY_ATTEMPTS)).toEqual({
      allowed: false,
      reason: 'MAX_RETRIES_EXCEEDED',
    });
  });

  // CONFIRMED DEFECT DQ-04 (see docs/qa/DEFECT-REGISTER.md).
  // The worker's retry path calls `queue.enqueue({...job, attempt: next,
  // availableAt: now + delay})`. On the durable queue the same `jobId` is an
  // idempotent replay, so `enqueue` returns the existing IN_FLIGHT row without
  // updating `attempt`, `availableAt` or `status`. A clean retryable failure
  // therefore cannot be scheduled on the durable queue.
  it('schedules a retry on the durable row (attempt, availableAt, READY)', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    // Simulate the worker's retry re-enqueue after a CLEAN_RETRYABLE failure.
    const retry = await enqueueJob(t, {
      attempt: 1,
      availableAt: NOW + 1_000,
    });
    expect(retry.status).toBe(200);
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('READY');
    expect(row?.attempt).toBe(1);
    expect(row?.availableAt).toBe(NOW + 1_000);
    // And the retry is reservable again at the backoff instant.
    const again = await reserveJob(t, { now: NOW + 1_000, leaseOwner: 'worker-b' });
    expect((again.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
  });

  // CONFIRMED DEFECT DQ-05 (see docs/qa/DEFECT-REGISTER.md).
  // Because a retry cannot be scheduled on the durable row, `attempt` never
  // advances there; the bounded retry budget (`maxAttempts`) is not enforced
  // for clean retryable failures. Only lease recoveries are bounded.
  it('enforces the bounded attempt budget on the durable path', async () => {
    const t = setup();
    await enqueueJob(t, { maxAttempts: 2 });
    await reserveJob(t, { leaseOwner: 'worker-a' });
    // Attempt 1 retry.
    await enqueueJob(t, { attempt: 1, availableAt: NOW + 1_000 });
    await reserveJob(t, { now: NOW + 1_000, leaseOwner: 'worker-b' });
    // Attempt 2 exhausts maxAttempts=2 -> dead-lettered.
    const exhausted = await enqueueJob(t, { attempt: 2, availableAt: NOW + 6_000 });
    expect(exhausted.status).toBe(200);
    expect((await queueRow(t, 'job-0001'))?.status).toBe('DEAD_LETTERED');
  });
});

// ============================================================================
// 12 + 13. Tenant and environment isolation
// ============================================================================

describe('certification durable queue: tenant and environment isolation', () => {
  it('reserve scoped to a partition never claims another tenant job', async () => {
    const t = setup();
    await enqueueJob(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV } },
    });
    await enqueueJob(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV_DEV } },
    });
    const b = await reserveJob(t, { tenantId: TENANT_B, environment: ENV_DEV });
    expect((b.body['job'] as { jobId: string } | null)?.jobId).toBe('job-b');
    const bAgain = await reserveJob(t, { tenantId: TENANT_B, environment: ENV_DEV });
    expect(bAgain.body['job']).toBeNull();
    const a = await reserveJob(t, { tenantId: TENANT_A, environment: ENV_DEV });
    expect((a.body['job'] as { jobId: string } | null)?.jobId).toBe('job-a');
  });

  it('isolates environments: a DEVELOPMENT reservation never claims PRODUCTION work', async () => {
    const t = setup();
    await enqueueJob(t, {
      jobId: 'job-prod',
      payload: { request: { tenantId: TENANT_A, environment: ENV_PROD } },
    });
    const dev = await reserveJob(t, { tenantId: TENANT_A, environment: ENV_DEV });
    expect(dev.body['job']).toBeNull();
    const prod = await reserveJob(t, { tenantId: TENANT_A, environment: ENV_PROD });
    expect((prod.body['job'] as { jobId: string } | null)?.jobId).toBe('job-prod');
  });

  it('size is scoped to a partition', async () => {
    const t = setup();
    await enqueueJob(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV } },
    });
    await enqueueJob(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV_DEV } },
    });
    const a = await size(t, { tenantId: TENANT_A, environment: ENV_DEV });
    expect(a.body['size']).toBe(1);
    const b = await size(t, { tenantId: TENANT_B, environment: ENV_DEV });
    expect(b.body['size']).toBe(1);
    const all = await size(t);
    expect(all.body['size']).toBe(2);
  });

  it('release is scoped to a partition', async () => {
    const t = setup();
    await enqueueJob(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV } },
    });
    await enqueueJob(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV_DEV } },
    });
    await reserveJob(t, { tenantId: TENANT_A, environment: ENV_DEV });
    await hold(t, 'job-a', 'worker-a');
    await reserveJob(t, { tenantId: TENANT_B, environment: ENV_DEV });
    await hold(t, 'job-b', 'worker-a');
    const released = await release(t, { tenantId: TENANT_A, environment: ENV_DEV });
    expect(released.body['released']).toBe(1);
    expect((await queueRow(t, 'job-a'))?.status).toBe('READY');
    expect((await queueRow(t, 'job-b'))?.status).toBe('HELD');
  });

  it('rejects a partial partition instead of widening to the global index', async () => {
    const t = setup();
    await enqueueJob(t);
    const reservePartial = await reserveJob(t, { tenantId: TENANT_A });
    expect(reservePartial.status).toBe(400);
    expect(reservePartial.body['error']).toBe('INVALID_PARTITION');
    const releasePartial = await release(t, { tenantId: TENANT_A });
    expect(releasePartial.status).toBe(400);
    const sizePartial = await size(t, { environment: ENV_DEV });
    expect(sizePartial.status).toBe(400);
    // Nothing was reserved by the rejected partial-partition call.
    expect((await queueRow(t, 'job-0001'))?.status).toBe('READY');
  });
});

// ============================================================================
// 14 + 15. Held-job persistence and authenticated release
// ============================================================================

describe('certification durable queue: held jobs and authenticated release', () => {
  it('a hold preserves the job and its retry budget, and it is not reservable while held', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    const held = await hold(t, 'job-0001', 'worker-a', 'KILL_SWITCH_ENGAGED');
    expect(held.status).toBe(200);
    expect(held.body['status']).toBe('HELD');
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('HELD');
    expect(row?.attempt).toBe(0);
    expect(row?.leaseOwner).toBeUndefined();
    const reserveWhileHeld = await reserveJob(t, { leaseOwner: 'worker-b' });
    expect(reserveWhileHeld.body['job']).toBeNull();
  });

  it('release returns held work to READY with availableAt = now, preserving identity', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    await hold(t, 'job-0001', 'worker-a');
    const released = await release(t, { now: NOW + 500 });
    expect(released.status).toBe(200);
    expect(released.body['released']).toBe(1);
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('READY');
    expect(row?.availableAt).toBe(NOW + 500);
    expect(row?.attempt).toBe(0);
    expect(row?.jobId).toBe('job-0001');
    expect(await auditActions(t)).toContain('jobQueue.release');
  });

  it('release requires authentication', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    await hold(t, 'job-0001', 'worker-a');
    const unauth = await post(t, '/queue/release', { now: NOW }, null);
    expect(unauth.status).toBe(401);
    expect((await queueRow(t, 'job-0001'))?.status).toBe('HELD');
  });

  it('a hold never resurrects an acknowledged job', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    await ack(t, 'job-0001', 'worker-a');
    const held = await hold(t, 'job-0001', 'worker-a');
    expect(held.status).toBe(200);
    expect(held.body['status']).toBe('ACKED');
    expect((await queueRow(t, 'job-0001'))?.status).toBe('ACKED');
  });
});

// ============================================================================
// 16 + 17. Dead-letter behavior and reconciliation quarantine
// ============================================================================

describe('certification durable queue: dead-letter and reconciliation quarantine', () => {
  it('dead-letters an in-flight job with its reason and terminal status', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    const dl = await deadLetter(t, 'job-0001', 'worker-a', 'CREDENTIAL_REVOKED');
    expect(dl.status).toBe(200);
    expect(dl.body['status']).toBe('DEAD_LETTERED');
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('DEAD_LETTERED');
    expect(row?.reason).toBe('CREDENTIAL_REVOKED');
    expect(await auditActions(t)).toContain('jobQueue.dead_letter');
  });

  it('a dead-lettered job is terminal: replay returns DEAD_LETTERED and never re-enqueues', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    await deadLetter(t, 'job-0001', 'worker-a');
    const replay = await enqueueJob(t);
    expect(replay.body['status']).toBe('DEAD_LETTERED');
    expect((await queueRow(t, 'job-0001'))?.status).toBe('DEAD_LETTERED');
  });

  it('quarantines an ambiguous delivery and never releases or reserves it', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    const q = await reconcile(t, 'job-0001', 'worker-a');
    expect(q.status).toBe(200);
    expect(q.body['status']).toBe('QUARANTINED');
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('QUARANTINED');
    expect(row?.leaseOwner).toBeUndefined();
    expect(await auditActions(t)).toContain('jobQueue.quarantine');

    // A release sweep must not auto-replay quarantined work.
    const released = await release(t, { now: NOW + 10_000 });
    expect(released.body['released']).toBe(0);
    expect((await queueRow(t, 'job-0001'))?.status).toBe('QUARANTINED');

    // It is never reservable.
    const reserve = await reserveJob(t, { now: NOW + 10_000, leaseOwner: 'worker-b' });
    expect(reserve.body['job']).toBeNull();
  });

  it('a governance hold never downgrades a quarantined job to HELD', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a' });
    await reconcile(t, 'job-0001', 'worker-a');
    const held = await hold(t, 'job-0001', 'worker-a');
    expect(held.status).toBe(200);
    expect(held.body['status']).toBe('QUARANTINED');
    expect((await queueRow(t, 'job-0001'))?.status).toBe('QUARANTINED');
  });

  it('quarantine survives lease expiry (a quarantine is not a lease)', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    await reconcile(t, 'job-0001', 'worker-a');
    const later = await reserveJob(t, { now: NOW + 10_000, leaseOwner: 'worker-b' });
    expect(later.body['job']).toBeNull();
    expect((await queueRow(t, 'job-0001'))?.status).toBe('QUARANTINED');
  });
});

// ============================================================================
// 19. Unauthorized transitions
// ============================================================================

describe('certification durable queue: unauthorized transitions', () => {
  for (const route of QUEUE_ROUTES) {
    it(`rejects ${route} without a bearer token`, async () => {
      const t = setup();
      await enqueueJob(t);
      const result = await post(t, route, { jobId: 'job-0001', now: NOW }, null);
      expect(result.status).toBe(401);
      expect(result.body['error']).toBe('UNAUTHORIZED');
    });
  }

  it('rejects a transition on a job that does not exist', async () => {
    const t = setup();
    for (const route of ['/queue/ack', '/queue/hold', '/queue/dead-letter', '/queue/reconcile']) {
      const result = await post(t, route, { jobId: 'job-missing', leaseOwner: 'worker-a' });
      expect(result.status).toBe(409);
    }
  });

  it('rejects a malformed request body', async () => {
    const t = setup();
    const result = await post(t, '/queue/ack', 'not-json');
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_BODY');
  });

  it('rejects a transition with a missing jobId', async () => {
    const t = setup();
    const result = await post(t, '/queue/ack', { leaseOwner: 'worker-a' });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_JOB_ID');
  });
});

// ============================================================================
// Worker client contract (HttpDurableQueue over the real HTTP boundary)
// ============================================================================

describe('certification durable queue: HttpDurableQueue client contract', () => {
  function clientFor(t: TestConvex, leaseOwner = 'worker-a') {
    return new HttpDurableQueue({
      queueUrl: 'https://cert.invalid/queue',
      internalAuthToken: QUEUE_TOKEN,
      timeoutMs: 2_000,
      leaseOwner,
      leaseMs: 60_000,
      tenantId: TENANT_A,
      environment: ENV_DEV,
      fetchImpl: (url, init) =>
        t.fetch(String(url).replace('https://cert.invalid/queue', '/queue'), init),
    });
  }

  it('enqueues, reserves, and acknowledges through the authenticated boundary', async () => {
    const t = setup();
    const client = clientFor(t);
    await client.enqueue({
      jobId: 'job-client-1',
      type: 'governed.dispatch',
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV } },
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    });
    const job = await client.reserve(NOW);
    expect(job?.jobId).toBe('job-client-1');
    await client.ack('job-client-1');
    expect((await queueRow(t, 'job-client-1'))?.status).toBe('ACKED');
  });

  it('forwards its leaseOwner fence on every fenced transition', async () => {
    const t = setup();
    const stale = clientFor(t, 'worker-a');
    const current = clientFor(t, 'worker-b');
    await stale.enqueue({
      jobId: 'job-client-2',
      type: 'governed.dispatch',
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV } },
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    });
    // worker-a reserves with a 1s lease, then the lease is reclaimed by worker-b.
    const first = await stale.reserve(NOW);
    expect(first?.jobId).toBe('job-client-2');
    const second = await current.reserve(NOW + 120_000);
    expect(second?.jobId).toBe('job-client-2');
    // worker-a's ack is fenced out.
    await expect(stale.ack('job-client-2')).rejects.toThrow();
    expect((await queueRow(t, 'job-client-2'))?.leaseOwner).toBe('worker-b');
    await current.ack('job-client-2');
    expect((await queueRow(t, 'job-client-2'))?.status).toBe('ACKED');
  });
});
