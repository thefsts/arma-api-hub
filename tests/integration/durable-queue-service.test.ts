// Phase 8 final consolidation — the ACTUAL durable queue service.
//
// These tests exercise the REAL persistence layer: the `jobQueue` table in the
// Convex schema, the `internal.jobQueue.*` mutations/queries, and the
// bearer-authenticated HTTP boundary in `convex/http.ts` (driven through
// convex-test's `t.fetch`, which invokes the real httpRouter + httpAction).
//
// A JSON snapshot of an in-memory queue is NOT evidence of a durable service.
// Every assertion here reads state back from the database after the call
// returned, so a passing test means the state actually persisted.
//
// The final tests drive the REAL worker client (`HttpDurableQueue`) against the
// REAL server boundary, proving the two sides of the contract agree.
//
// All tenants/identities are synthetic DEVELOPMENT values.

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import { setup, type TestConvex } from '../convex/helpers.js';
import { HttpDurableQueue, type Job } from '@arma/worker';

const QUEUE_TOKEN = 'synthetic-queue-token-0001'; // never a production value
const GATE_TOKEN = 'synthetic-gate-token-0002'; // never a production value

process.env.ARMA_QUEUE_AUTH_TOKEN = QUEUE_TOKEN;
process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = GATE_TOKEN;
process.env.ARMA_QUEUE_ACTOR = 'service:api-hub-worker';

const TENANT_A = 'SYNTH-TENANT-A';
const TENANT_B = 'SYNTH-TENANT-B';
const ENV = 'DEVELOPMENT';
const NOW = 1_700_000_000_000;

interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}

async function post(
  t: TestConvex,
  path: string,
  body: unknown,
  token: string | null = QUEUE_TOKEN,
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  const response = await t.fetch(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

function jobBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobId: 'job-0001',
    type: 'governed.dispatch',
    payload: { request: { tenantId: TENANT_A, environment: ENV } },
    attempt: 0,
    maxAttempts: 3,
    enqueuedAt: NOW,
    availableAt: NOW,
    ...over,
  };
}

async function enqueue(t: TestConvex, over: Record<string, unknown> = {}): Promise<HttpResult> {
  return await post(t, '/queue/jobs', jobBody(over));
}

async function reserve(t: TestConvex, over: Record<string, unknown> = {}): Promise<HttpResult> {
  return await post(t, '/queue/reserve', {
    now: NOW,
    leaseOwner: 'worker-a',
    leaseMs: 60_000,
    ...over,
  });
}

async function row(t: TestConvex, jobId: string) {
  return await t.query(internal.jobQueue.getByJobId, { jobId });
}

async function auditActions(t: TestConvex): Promise<string[]> {
  const rows = await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
  return rows.map((r) => r.action);
}

// ============================================================================
// Authentication of the boundary (fail closed, least privilege)
// ============================================================================

describe('durable queue boundary — authentication', () => {
  it('rejects a request with no bearer token', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', jobBody(), null);
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('UNAUTHORIZED');
    expect(await row(t, 'job-0001')).toBeNull();
  });

  it('rejects a request with the wrong bearer token', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', jobBody(), 'not-the-token');
    expect(result.status).toBe(401);
    expect(await row(t, 'job-0001')).toBeNull();
  });

  it('LEAST PRIVILEGE: the routing-gate token cannot mutate the queue', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', jobBody(), GATE_TOKEN);
    expect(result.status).toBe(401);
    expect(await row(t, 'job-0001')).toBeNull();
  });

  it('fails closed when the queue token is not configured', async () => {
    const t = setup();
    const previous = process.env.ARMA_QUEUE_AUTH_TOKEN;
    delete process.env.ARMA_QUEUE_AUTH_TOKEN;
    try {
      const result = await post(t, '/queue/jobs', jobBody(), QUEUE_TOKEN);
      expect(result.status).toBe(401);
    } finally {
      process.env.ARMA_QUEUE_AUTH_TOKEN = previous;
    }
  });

  it('rejects an unpartitioned job (the queue never stores one)', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', {
      jobId: 'job-unpartitioned',
      type: 'governed.dispatch',
      payload: { hello: 'world' },
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('MISSING_PARTITION');
    expect(await row(t, 'job-unpartitioned')).toBeNull();
  });
});

// ============================================================================
// Durable persistence + idempotency
// ============================================================================

describe('durable queue — persistence and idempotency', () => {
  it('enqueue persists a durable row and an audit event', async () => {
    const t = setup();
    const result = await enqueue(t);
    expect(result.status).toBe(200);
    expect(result.body['created']).toBe(true);

    const stored = await row(t, 'job-0001');
    expect(stored).not.toBeNull();
    expect(stored?.status).toBe('READY');
    expect(stored?.tenantId).toBe(TENANT_A);
    expect(stored?.environment).toBe(ENV);
    expect(stored?.attempt).toBe(0);
    expect(stored?.leaseRecoveries).toBe(0);
    expect(await auditActions(t)).toContain('jobQueue.enqueue');
  });

  it('enqueue replay with the same jobId is idempotent (no duplicate row)', async () => {
    const t = setup();
    await enqueue(t);
    const replay = await enqueue(t);
    expect(replay.status).toBe(200);
    expect(replay.body['created']).toBe(false);

    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows).toHaveLength(1);
  });

  it('enqueue replay with a conflicting identity fails closed', async () => {
    const t = setup();
    await enqueue(t);
    const conflict = await enqueue(t, { type: 'governed.dispatch.other' });
    expect(conflict.status).toBe(409);
    expect(conflict.body['error']).toBe('ENQUEUE_REJECTED');

    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.type).toBe('governed.dispatch');
  });

  it('rejects an oversized payload (bounded payload contract)', async () => {
    const t = setup();
    const huge = { request: { tenantId: TENANT_A, environment: ENV }, blob: 'x'.repeat(70_000) };
    const result = await enqueue(t, { payload: huge });
    expect(result.status).toBe(409);
    expect(await row(t, 'job-0001')).toBeNull();
  });
});

// ============================================================================
// Atomic reservation, leases, crash recovery
// ============================================================================

describe('durable queue — reservation, leases, crash recovery', () => {
  it('reservation is atomic: a second reserve cannot claim the same job', async () => {
    const t = setup();
    await enqueue(t);

    const first = await reserve(t, { leaseOwner: 'worker-a' });
    expect(first.status).toBe(200);
    expect((first.body['job'] as Record<string, unknown>)['jobId']).toBe('job-0001');

    const second = await reserve(t, { leaseOwner: 'worker-b' });
    expect(second.status).toBe(200);
    expect(second.body['job']).toBeNull();

    const stored = await row(t, 'job-0001');
    expect(stored?.status).toBe('IN_FLIGHT');
    expect(stored?.leaseOwner).toBe('worker-a');
    expect(stored?.leaseExpiresAt).toBe(NOW + 60_000);
    expect(await auditActions(t)).toContain('jobQueue.reserve');
  });

  it('a live lease blocks a second worker from claiming the job', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t, { leaseOwner: 'worker-a', leaseMs: 60_000 });

    // Still inside the lease window.
    const blocked = await reserve(t, { now: NOW + 30_000, leaseOwner: 'worker-b' });
    expect(blocked.body['job']).toBeNull();
    expect((await row(t, 'job-0001'))?.leaseOwner).toBe('worker-a');
  });

  it('an expired lease is reclaimed by the next worker (crash recovery)', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });

    // worker-a "crashed": its lease expired and it never acked.
    const recovered = await reserve(t, { now: NOW + 5_000, leaseOwner: 'worker-b' });
    expect(recovered.status).toBe(200);
    expect((recovered.body['job'] as Record<string, unknown>)['jobId']).toBe('job-0001');

    const stored = await row(t, 'job-0001');
    expect(stored?.status).toBe('IN_FLIGHT');
    expect(stored?.leaseOwner).toBe('worker-b');
    expect(stored?.leaseRecoveries).toBe(1);
    expect(await auditActions(t)).toContain('jobQueue.lease_expired.reclaim');
  });

  it('crash recovery is bounded: maxAttempts exhausted dead-letters the job', async () => {
    const t = setup();
    await enqueue(t, { maxAttempts: 1 });
    await reserve(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });

    // The reclaim sweep dead-letters instead of handing the poison job out again.
    const next = await reserve(t, { now: NOW + 5_000, leaseOwner: 'worker-b' });
    expect(next.body['job']).toBeNull();

    const stored = await row(t, 'job-0001');
    expect(stored?.status).toBe('DEAD_LETTERED');
    expect(stored?.reason).toBe('LEASE_EXPIRED_MAX_RECOVERIES');
    expect(await auditActions(t)).toContain('jobQueue.lease_expired.dead_letter');
  });

  it('a job is not reserved before it becomes available', async () => {
    const t = setup();
    await enqueue(t, { availableAt: NOW + 10_000 });
    const early = await reserve(t, { now: NOW });
    expect(early.body['job']).toBeNull();
    const later = await reserve(t, { now: NOW + 10_000 });
    expect((later.body['job'] as Record<string, unknown>)['jobId']).toBe('job-0001');
  });
});

// ============================================================================
// Tenant / environment isolation
// ============================================================================

describe('durable queue — tenant and environment isolation', () => {
  it('a scoped reserve never crosses a tenant or environment partition', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-tenant-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await enqueue(t, {
      jobId: 'job-tenant-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV } },
    });

    const forB = await reserve(t, {
      leaseOwner: 'worker-b',
      tenantId: TENANT_B,
      environment: ENV,
    });
    expect((forB.body['job'] as Record<string, unknown>)['jobId']).toBe('job-tenant-b');

    // Tenant B is now empty; tenant A's job is untouched.
    const forBAgain = await reserve(t, {
      leaseOwner: 'worker-b',
      tenantId: TENANT_B,
      environment: ENV,
    });
    expect(forBAgain.body['job']).toBeNull();
    expect((await row(t, 'job-tenant-a'))?.status).toBe('READY');
  });

  it('an environment mismatch cannot see the job', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-dev',
      payload: { request: { tenantId: TENANT_A, environment: 'DEVELOPMENT' } },
    });
    const wrongEnv = await reserve(t, {
      leaseOwner: 'worker-a',
      tenantId: TENANT_A,
      environment: 'PREVIEW',
    });
    expect(wrongEnv.body['job']).toBeNull();
    expect((await row(t, 'job-dev'))?.status).toBe('READY');
  });

  it('size is partition-scoped and reports per-status counts', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-a1',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await enqueue(t, {
      jobId: 'job-a2',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await enqueue(t, {
      jobId: 'job-b1',
      payload: { request: { tenantId: TENANT_B, environment: ENV } },
    });
    await reserve(t, { leaseOwner: 'worker-a', tenantId: TENANT_A, environment: ENV });

    const scopedA = await post(t, '/queue/size', { tenantId: TENANT_A, environment: ENV });
    expect(scopedA.body['size']).toBe(1);
    expect(scopedA.body['inFlight']).toBe(1);

    const scopedB = await post(t, '/queue/size', { tenantId: TENANT_B, environment: ENV });
    expect(scopedB.body['size']).toBe(1);
    expect(scopedB.body['inFlight']).toBe(0);

    const all = await post(t, '/queue/size', {});
    expect(all.body['size']).toBe(2);
    expect(all.body['inFlight']).toBe(1);
  });
});

// ============================================================================
// Transitions: ack, dead-letter, hold, quarantine, release
// ============================================================================

describe('durable queue — transitions', () => {
  it('ack only succeeds from IN_FLIGHT and is not replayable', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t);

    const acked = await post(t, '/queue/ack', { jobId: 'job-0001', leaseOwner: 'worker-a' });
    expect(acked.status).toBe(200);
    expect(acked.body['status']).toBe('ACKED');
    expect((await row(t, 'job-0001'))?.status).toBe('ACKED');
    expect(await auditActions(t)).toContain('jobQueue.ack');

    const replay = await post(t, '/queue/ack', { jobId: 'job-0001', leaseOwner: 'worker-a' });
    expect(replay.status).toBe(409);
  });

  it('ack of an unknown job is rejected', async () => {
    const t = setup();
    const result = await post(t, '/queue/ack', { jobId: 'job-missing' });
    expect(result.status).toBe(409);
  });

  it('dead-letter is terminal and cannot be replayed into a different state', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t);

    const first = await post(t, '/queue/dead-letter', {
      jobId: 'job-0001',
      reason: 'MAX_ATTEMPTS',
      leaseOwner: 'worker-a',
    });
    expect(first.body['status']).toBe('DEAD_LETTERED');

    const replay = await post(t, '/queue/dead-letter', {
      jobId: 'job-0001',
      reason: 'OTHER',
      leaseOwner: 'worker-a',
    });
    expect(replay.body['status']).toBe('DEAD_LETTERED');
    expect((await row(t, 'job-0001'))?.reason).toBe('MAX_ATTEMPTS');

    // A terminal job is never resurrected by a hold.
    const hold = await post(t, '/queue/hold', { jobId: 'job-0001', reason: 'KILL_SWITCH' });
    expect(hold.body['status']).toBe('DEAD_LETTERED');
  });

  it('hold persists durably without consuming the retry budget, and release resumes it', async () => {
    const t = setup();
    await enqueue(t, { attempt: 1 });
    await reserve(t);

    const held = await post(t, '/queue/hold', {
      jobId: 'job-0001',
      reason: 'KILL_SWITCH_ENGAGED',
      leaseOwner: 'worker-a',
    });
    expect(held.status).toBe(200);
    expect(held.body['status']).toBe('HELD');

    const stored = await row(t, 'job-0001');
    expect(stored?.status).toBe('HELD');
    expect(stored?.reason).toBe('KILL_SWITCH_ENGAGED');
    expect(stored?.attempt).toBe(1); // unchanged: a hold is budget-free
    expect(stored?.leaseOwner).toBeUndefined();

    // A held job is not reservable.
    const notReserved = await reserve(t, { now: NOW + 120_000, leaseOwner: 'worker-b' });
    expect(notReserved.body['job']).toBeNull();

    // Authenticated release returns it to READY.
    const released = await post(t, '/queue/release', { now: NOW + 120_000 });
    expect(released.status).toBe(200);
    expect(released.body['released']).toBe(1);
    expect((await row(t, 'job-0001'))?.status).toBe('READY');

    const resumed = await reserve(t, { now: NOW + 120_000, leaseOwner: 'worker-b' });
    expect((resumed.body['job'] as Record<string, unknown>)['jobId']).toBe('job-0001');
    expect((resumed.body['job'] as Record<string, unknown>)['attempt']).toBe(1);
  });

  it('an ambiguous delivery is QUARANTINED and is never released by a release sweep', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t);

    const quarantined = await post(t, '/queue/reconcile', {
      jobId: 'job-0001',
      reason: 'AMBIGUOUS_DELIVERY',
      leaseOwner: 'worker-a',
    });
    expect(quarantined.status).toBe(200);
    expect(quarantined.body['status']).toBe('QUARANTINED');
    expect((await row(t, 'job-0001'))?.status).toBe('QUARANTINED');

    // Release must not resurrect an ambiguous delivery.
    const released = await post(t, '/queue/release', { now: NOW + 1_000 });
    expect(released.body['released']).toBe(0);
    expect((await row(t, 'job-0001'))?.status).toBe('QUARANTINED');

    // A governance hold must not downgrade quarantine.
    const hold = await post(t, '/queue/hold', { jobId: 'job-0001', reason: 'KILL_SWITCH' });
    expect(hold.body['status']).toBe('QUARANTINED');

    const size = await post(t, '/queue/size', {});
    expect(size.body['quarantined']).toBe(1);
  });

  it('release is scoped to a partition and only touches HELD jobs', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await enqueue(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV } },
    });
    await reserve(t, { leaseOwner: 'w', tenantId: TENANT_A, environment: ENV });
    await reserve(t, { leaseOwner: 'w', tenantId: TENANT_B, environment: ENV });
    await post(t, '/queue/hold', { jobId: 'job-a', reason: 'KILL_SWITCH', leaseOwner: 'w' });
    await post(t, '/queue/hold', { jobId: 'job-b', reason: 'KILL_SWITCH', leaseOwner: 'w' });

    const released = await post(t, '/queue/release', {
      now: NOW + 1_000,
      tenantId: TENANT_A,
      environment: ENV,
    });
    expect(released.body['released']).toBe(1);
    expect((await row(t, 'job-a'))?.status).toBe('READY');
    expect((await row(t, 'job-b'))?.status).toBe('HELD');
  });

  it('rejects a malformed partition instead of silently ignoring it', async () => {
    const t = setup();
    const result = await post(t, '/queue/release', { now: NOW, tenantId: 42 });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_PARTITION');
  });

  it('listByStatus returns durable rows for a status', async () => {
    const t = setup();
    await enqueue(t, { jobId: 'job-1' });
    await enqueue(t, { jobId: 'job-2' });
    await reserve(t);
    const ready = await t.query(internal.jobQueue.listByStatus, { status: 'READY' });
    expect(ready).toHaveLength(1);
    const inFlight = await t.query(internal.jobQueue.listByStatus, { status: 'IN_FLIGHT' });
    expect(inFlight).toHaveLength(1);
  });
});

// ============================================================================
// The REAL worker client against the REAL server boundary
// ============================================================================

describe('durable queue — worker client contract', () => {
  /** Adapt convex-test's http router to the `fetch` surface the client uses. */
  function testFetch(t: TestConvex): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? new URL(input) : new URL(input.toString());
      return await t.fetch(url.pathname, init);
    }) as typeof fetch;
  }

  type Payload = { request: { tenantId: string; environment: string } };

  it('HttpDurableQueue round-trips enqueue -> reserve -> hold -> release -> ack', async () => {
    const t = setup();
    const queue = new HttpDurableQueue<Payload>({
      queueUrl: 'https://queue.test.local/queue',
      internalAuthToken: QUEUE_TOKEN,
      timeoutMs: 5_000,
      leaseOwner: 'worker-a',
      leaseMs: 30_000,
      tenantId: TENANT_A,
      environment: ENV,
      fetchImpl: testFetch(t),
    });

    const job: Job<Payload> = {
      jobId: 'job-client-0001',
      type: 'governed.dispatch',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    };

    await queue.enqueue(job);
    expect((await row(t, 'job-client-0001'))?.status).toBe('READY');
    expect(await queue.size()).toBe(1);

    const reserved = await queue.reserve(NOW);
    expect(reserved?.jobId).toBe('job-client-0001');
    expect(reserved?.payload.request.tenantId).toBe(TENANT_A);
    expect((await row(t, 'job-client-0001'))?.status).toBe('IN_FLIGHT');

    await queue.hold(reserved as Job<Payload>, 'KILL_SWITCH');
    expect((await row(t, 'job-client-0001'))?.status).toBe('HELD');

    const released = await queue.release(NOW + 1_000);
    expect(released).toBe(1);
    expect((await row(t, 'job-client-0001'))?.status).toBe('READY');

    const second = await queue.reserve(NOW + 1_000);
    expect(second?.jobId).toBe('job-client-0001');
    await queue.ack('job-client-0001');
    expect((await row(t, 'job-client-0001'))?.status).toBe('ACKED');
    expect(await queue.size()).toBe(0);
  });

  it('HttpDurableQueue dead-letters and quarantines by job id', async () => {
    const t = setup();
    const queue = new HttpDurableQueue<Payload>({
      queueUrl: 'https://queue.test.local/queue',
      internalAuthToken: QUEUE_TOKEN,
      timeoutMs: 5_000,
      leaseOwner: 'worker-a',
      tenantId: TENANT_A,
      environment: ENV,
      fetchImpl: testFetch(t),
    });

    await queue.enqueue({
      jobId: 'job-dl',
      type: 'governed.dispatch',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
      attempt: 0,
      maxAttempts: 1,
      enqueuedAt: NOW,
      availableAt: NOW,
    });
    await queue.enqueue({
      jobId: 'job-q',
      type: 'governed.dispatch',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    });

    const first = await queue.reserve(NOW);
    await queue.deadLetter(first as Job<Payload>, 'MAX_ATTEMPTS');
    expect((await row(t, first?.jobId ?? ''))?.status).toBe('DEAD_LETTERED');

    const second = await queue.reserve(NOW);
    await queue.holdForReconciliation(second as Job<Payload>, 'AMBIGUOUS_DELIVERY');
    expect((await row(t, second?.jobId ?? ''))?.status).toBe('QUARANTINED');
  });

  it('a worker restart loses nothing: state survives a new client instance', async () => {
    const t = setup();
    const deps = {
      queueUrl: 'https://queue.test.local/queue',
      internalAuthToken: QUEUE_TOKEN,
      timeoutMs: 5_000,
      leaseOwner: 'worker-a',
      leaseMs: 1_000,
      tenantId: TENANT_A,
      environment: ENV,
      fetchImpl: testFetch(t),
    };
    const first = new HttpDurableQueue<Payload>(deps);
    await first.enqueue({
      jobId: 'job-restart',
      type: 'governed.dispatch',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    });
    await first.reserve(NOW); // worker-a takes the job and then "dies"

    // A brand-new process with an empty in-memory state reclaims the job.
    const restarted = new HttpDurableQueue<Payload>({
      ...deps,
      leaseOwner: 'worker-b',
    });
    const reclaimed = await restarted.reserve(NOW + 5_000);
    expect(reclaimed?.jobId).toBe('job-restart');
    expect((await row(t, 'job-restart'))?.leaseOwner).toBe('worker-b');
  });
});

// ============================================================================
// Release-blocking hardening: payload idempotency, lease fencing, partitions
// ============================================================================

describe('durable queue — conflicting idempotent payloads', () => {
  it('rejects a replay of the same jobId that carries a DIFFERENT payload', async () => {
    const t = setup();
    const first = await enqueue(t);
    expect(first.body['created']).toBe(true);

    const conflict = await enqueue(t, {
      payload: { request: { tenantId: TENANT_A, environment: ENV, amount: 999 } },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body['error']).toBe('ENQUEUE_REJECTED');

    // The original payload is preserved; the conflicting one was never stored.
    const stored = await row(t, 'job-0001');
    expect(stored?.payloadJson).toBe(
      JSON.stringify({ request: { tenantId: TENANT_A, environment: ENV } }),
    );
    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows).toHaveLength(1);
  });

  it('still accepts a byte-identical replay as idempotent', async () => {
    const t = setup();
    await enqueue(t);
    const replay = await enqueue(t);
    expect(replay.status).toBe(200);
    expect(replay.body['created']).toBe(false);
  });
});

describe('durable queue — lease fencing', () => {
  it('rejects a stale lease owner ack after the lease was reclaimed', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    // worker-a dies; worker-b reclaims the expired lease.
    await reserve(t, { now: NOW + 5_000, leaseOwner: 'worker-b', leaseMs: 60_000 });
    expect((await row(t, 'job-0001'))?.leaseOwner).toBe('worker-b');

    // The stale worker's ack is fenced out.
    const stale = await post(t, '/queue/ack', { jobId: 'job-0001', leaseOwner: 'worker-a' });
    expect(stale.status).toBe(409);
    expect((await row(t, 'job-0001'))?.status).toBe('IN_FLIGHT');

    // The real owner can still ack.
    const owned = await post(t, '/queue/ack', { jobId: 'job-0001', leaseOwner: 'worker-b' });
    expect(owned.status).toBe(200);
    expect(owned.body['status']).toBe('ACKED');
  });

  it('rejects an unfenced ack of a leased job (fail closed)', async () => {
    const t = setup();
    await enqueue(t);
    await reserve(t, { leaseOwner: 'worker-a' });
    const unfenced = await post(t, '/queue/ack', { jobId: 'job-0001' });
    expect(unfenced.status).toBe(409);
    expect((await row(t, 'job-0001'))?.status).toBe('IN_FLIGHT');
  });

  it('fences hold, dead-letter and quarantine to the lease owner', async () => {
    const t = setup();
    await enqueue(t, { jobId: 'job-hold' });
    await enqueue(t, { jobId: 'job-dlq' });
    await enqueue(t, { jobId: 'job-quar' });
    await reserve(t, { leaseOwner: 'worker-a' });
    await reserve(t, { leaseOwner: 'worker-a' });
    await reserve(t, { leaseOwner: 'worker-a' });

    for (const path of ['/queue/hold', '/queue/dead-letter', '/queue/reconcile']) {
      const jobId =
        path === '/queue/hold'
          ? 'job-hold'
          : path === '/queue/dead-letter'
            ? 'job-dlq'
            : 'job-quar';
      const stale = await post(t, path, { jobId, reason: 'X', leaseOwner: 'worker-other' });
      expect(stale.status).toBe(409);
      expect((await row(t, jobId))?.status).toBe('IN_FLIGHT');

      const owned = await post(t, path, { jobId, reason: 'X', leaseOwner: 'worker-a' });
      expect(owned.status).toBe(200);
    }
  });

  it('does not fence a job that holds no lease (READY)', async () => {
    const t = setup();
    await enqueue(t);
    // READY job: no lease to fence, so a governance hold still applies.
    const held = await post(t, '/queue/hold', { jobId: 'job-0001', reason: 'KILL_SWITCH' });
    expect(held.status).toBe(200);
    expect(held.body['status']).toBe('HELD');
  });
});

describe('durable queue — tenant partition integrity', () => {
  it('rejects a partial partition instead of widening to the global index', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });

    const partial = await post(t, '/queue/reserve', {
      now: NOW,
      leaseOwner: 'worker-x',
      leaseMs: 60_000,
      tenantId: 'SYNTH-TENANT-OTHER',
    });
    expect(partial.status).toBe(400);
    expect(partial.body['error']).toBe('INVALID_PARTITION');
    // The job was not handed to the wrong tenant.
    expect((await row(t, 'job-a'))?.status).toBe('READY');
  });

  it('rejects a partial partition on release and size', async () => {
    const t = setup();
    const release = await post(t, '/queue/release', { now: NOW, environment: ENV });
    expect(release.status).toBe(400);
    expect(release.body['error']).toBe('INVALID_PARTITION');

    const size = await post(t, '/queue/size', { tenantId: TENANT_A });
    expect(size.status).toBe(400);
    expect(size.body['error']).toBe('INVALID_PARTITION');
  });

  it('a complete partition still isolates tenants', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    const other = await post(t, '/queue/reserve', {
      now: NOW,
      leaseOwner: 'worker-x',
      leaseMs: 60_000,
      tenantId: 'SYNTH-TENANT-OTHER',
      environment: ENV,
    });
    expect(other.status).toBe(200);
    expect(other.body['job']).toBeNull();
    expect((await row(t, 'job-a'))?.status).toBe('READY');
  });
});

// ============================================================================
// Server-authoritative queue timestamps
// ============================================================================
//
// A caller supplies `now` (the worker clock, and the deterministic test clock),
// but the SERVER clock is authoritative: a caller-supplied instant can never be
// AHEAD of the server's own clock. Without this bound a caller could jump the
// queue clock forward, claim work that is not yet available, and extend its own
// lease arbitrarily far into the future.

describe('durable queue \u2014 server-authoritative timestamps', () => {
  it('a caller cannot jump the clock forward to claim work that is not yet available', async () => {
    const t = setup();
    const serverNow = Date.now();
    // Work scheduled one hour in the SERVER's future.
    const availableAt = serverNow + 3_600_000;
    const enqueued = await enqueue(t, { jobId: 'job-future', availableAt });
    expect(enqueued.status).toBe(200);

    // The caller tries to claim it by passing a clock two hours ahead.
    const jumped = await reserve(t, {
      now: serverNow + 7_200_000,
      leaseOwner: 'worker-jump',
    });
    expect(jumped.status).toBe(200);
    expect(jumped.body['job']).toBeNull();
    expect((await row(t, 'job-future'))?.status).toBe('READY');
  });

  it('a caller cannot extend a lease into the server future by jumping the clock', async () => {
    const t = setup();
    const serverNow = Date.now();
    await enqueue(t, { jobId: 'job-lease', availableAt: serverNow });
    const reserved = await reserve(t, {
      now: serverNow + 7_200_000,
      leaseOwner: 'worker-jump',
      leaseMs: 60_000,
    });
    expect(reserved.status).toBe(200);
    expect(reserved.body['job']).not.toBeNull();
    const stored = await row(t, 'job-lease');
    // The lease expiry is bounded by the SERVER clock plus leaseMs, not by the
    // caller-supplied instant.
    expect(stored?.leaseExpiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(stored?.reservedAt).toBeLessThanOrEqual(Date.now());
  });

  it('a caller cannot backdate the enqueue observation timestamp into the server future', async () => {
    const t = setup();
    const enqueued = await enqueue(t, {
      jobId: 'job-enqueued-at',
      enqueuedAt: Date.now() + 86_400_000,
    });
    expect(enqueued.status).toBe(200);
    const stored = await row(t, 'job-enqueued-at');
    expect(stored?.enqueuedAt).toBeLessThanOrEqual(Date.now());
  });

  it('a lagging caller clock is still honoured (it is only conservative)', async () => {
    const t = setup();
    await enqueue(t, { jobId: 'job-lagging', availableAt: NOW });
    const reserved = await reserve(t, { now: NOW, leaseOwner: 'worker-a', leaseMs: 30_000 });
    expect(reserved.status).toBe(200);
    expect(reserved.body['job']).not.toBeNull();
    const stored = await row(t, 'job-lagging');
    expect(stored?.reservedAt).toBe(NOW);
    expect(stored?.leaseExpiresAt).toBe(NOW + 30_000);
  });

  it('bounds a scheduling hint to the server clock plus the schedule horizon', async () => {
    const t = setup();
    const enqueued = await enqueue(t, {
      jobId: 'job-unbounded',
      availableAt: Date.now() + 10 * 86_400_000,
    });
    expect(enqueued.status).toBe(200);
    const stored = await row(t, 'job-unbounded');
    // Bounded: at most one hour past the server clock.
    expect(stored?.availableAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
  });
});

// ============================================================================
// Partition-scoped expired-lease recovery
// ============================================================================
//
// A partition-scoped reservation recovers ONLY its own partition's expired
// leases. The previous implementation ran a global expired-lease sweep inside
// every scoped reservation, which let one tenant's worker reclaim (and
// dead-letter) another tenant's in-flight jobs.

describe('durable queue \u2014 partition-scoped lease recovery', () => {
  it('a scoped reserve does not reclaim another partition\u2019s expired lease', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await enqueue(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV } },
    });

    // Both jobs are leased with a short lease and then expire.
    const a = await reserve(t, {
      now: NOW,
      leaseOwner: 'worker-a',
      leaseMs: 1_000,
      tenantId: TENANT_A,
      environment: ENV,
    });
    expect((a.body['job'] as { jobId: string } | null)?.jobId).toBe('job-a');
    const b = await reserve(t, {
      now: NOW,
      leaseOwner: 'worker-b',
      leaseMs: 1_000,
      tenantId: TENANT_B,
      environment: ENV,
    });
    expect((b.body['job'] as { jobId: string } | null)?.jobId).toBe('job-b');

    // Tenant B's worker reserves again after the lease expired. It recovers
    // ONLY its own partition.
    const reclaimed = await reserve(t, {
      now: NOW + 5_000,
      leaseOwner: 'worker-b2',
      leaseMs: 60_000,
      tenantId: TENANT_B,
      environment: ENV,
    });
    expect((reclaimed.body['job'] as { jobId: string } | null)?.jobId).toBe('job-b');
    expect((await row(t, 'job-b'))?.leaseRecoveries).toBe(1);

    // Tenant A's expired lease was NOT swept by tenant B's reservation.
    const stillA = await row(t, 'job-a');
    expect(stillA?.status).toBe('IN_FLIGHT');
    expect(stillA?.leaseOwner).toBe('worker-a');
    expect(stillA?.leaseRecoveries).toBe(0);
  });

  it('an unscoped operator sweep still recovers across partitions', async () => {
    const t = setup();
    await enqueue(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await enqueue(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV } },
    });
    await reserve(t, {
      now: NOW,
      leaseOwner: 'worker-a',
      leaseMs: 1_000,
      tenantId: TENANT_A,
      environment: ENV,
    });
    await reserve(t, {
      now: NOW,
      leaseOwner: 'worker-b',
      leaseMs: 1_000,
      tenantId: TENANT_B,
      environment: ENV,
    });

    // An unscoped reservation sweeps both partitions.
    const swept = await reserve(t, { now: NOW + 5_000, leaseOwner: 'operator', leaseMs: 60_000 });
    expect(swept.status).toBe(200);
    expect((await row(t, 'job-a'))?.leaseRecoveries).toBe(1);
    expect((await row(t, 'job-b'))?.leaseRecoveries).toBe(1);
  });
});
