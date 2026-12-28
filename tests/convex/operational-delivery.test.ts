// Convex: operational delivery completion (Phase 9, Chat 3).
//
// Drives the REAL httpRouter + internal mutations through convex-test:
//
//   * the new operational event kinds flow through `/operations/events`
//   * quarantine reconciliation (`resolveQuarantined`) has exactly three
//     evidenced outcomes, is idempotent on replay, conflicts on a different
//     decision, and rejects a stale attempt
//   * the `/operations/outbox/*` routes are bearer-gated, least-privilege, and
//     round-trip enqueue -> claim -> attempt -> ack -> get
//   * tenant and environment isolation holds for both the outbox and the
//     quarantine listing

import { describe, expect, it } from 'vitest';

import { signOperationalAck } from '@arma/observability';
import { internal } from '../../convex/_generated/api.js';
import { setup, type TestConvex } from '../convex/helpers.js';

const QUEUE_TOKEN = 'synthetic-queue-token-0001'; // never a production value
const OPERATIONS_TOKEN = 'synthetic-operations-token-0002'; // never a production value
const GATE_TOKEN = 'synthetic-gate-token-0003'; // never a production value

process.env.ARMA_QUEUE_AUTH_TOKEN = QUEUE_TOKEN;
process.env.ARMA_OPERATIONS_AUTH_TOKEN = OPERATIONS_TOKEN;
process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = GATE_TOKEN;
process.env.ARMA_QUEUE_ACTOR = 'service:api-hub-worker';
process.env.ARMA_OPERATIONS_ACTOR = 'service:api-hub-api';
process.env.ARMA_OUTBOX_ACTOR = 'service:api-hub-outbox';
// Signed acknowledgement keyring (Phase 1A). Synthetic test key, never a real one.
const ACK_SIGNING_KEY = 'synthetic-ack-signing-key-0004';
const ACK_KEY_ID = 'hub-outbox-ack-v1';
process.env.ARMA_OUTBOX_ACK_SIGNING_KEY = ACK_SIGNING_KEY;
process.env.ARMA_OUTBOX_ACK_KEY_ID = ACK_KEY_ID;

const TENANT_A = 'SYNTH-TENANT-A';
const TENANT_B = 'SYNTH-TENANT-B';
const ENV = 'DEVELOPMENT';
const SVC_A = 'svc-hub-a';
const SVC_B = 'svc-hub-b';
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

// ---------------------------------------------------------------------------
// Operational events (new kinds)
// ---------------------------------------------------------------------------

function eventBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: 'evt-0001',
    eventKind: 'CONNECTOR_FAILURE',
    environment: ENV,
    observedAt: NOW,
    serviceId: SVC_A,
    tenantId: TENANT_A,
    ...over,
  };
}

describe('operational events — new closed kinds', () => {
  const kinds = [
    'CONNECTOR_FAILURE',
    'DEPENDENCY_OUTAGE',
    'DELIVERY_FAILURE',
    'DEAD_LETTER',
    'AUTHORIZATION_FAILURE',
    'CREDENTIAL_EXPIRED',
    'COST_CONTROL_DENIED',
    'SERVICE_DEGRADED',
  ];

  it('accepts every new operational event kind through /operations/events', async () => {
    const t = setup();
    for (let i = 0; i < kinds.length; i += 1) {
      const kind = kinds[i]!;
      const result = await post(
        t,
        '/operations/events',
        eventBody({ eventId: `evt-${String(i).padStart(4, '0')}`, eventKind: kind }),
        OPERATIONS_TOKEN,
      );
      expect(result.status).toBe(201);
      expect(result.body['durability']).toBe('DURABLE');
    }
    const rows = await t.run((ctx) => ctx.db.query('operationalEvents').collect());
    expect(rows).toHaveLength(kinds.length);
    // Every stored row carries explicit non-claims.
    for (const row of rows) {
      expect(row.complianceClaim).toBe('NONE');
      expect(row.certificationClaim).toBe('NONE');
    }
  });

  it('rejects an unknown event kind (closed set)', async () => {
    const t = setup();
    const result = await post(
      t,
      '/operations/events',
      eventBody({ eventKind: 'NOT_A_REAL_KIND' }),
      OPERATIONS_TOKEN,
    );
    expect(result.status).toBe(409);
    const rows = await t.run((ctx) => ctx.db.query('operationalEvents').collect());
    expect(rows).toHaveLength(0);
  });

  it('rejects an unauthenticated event (fail closed)', async () => {
    const t = setup();
    const result = await post(t, '/operations/events', eventBody(), null);
    expect(result.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Quarantine reconciliation
// ---------------------------------------------------------------------------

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

async function enqueueJob(t: TestConvex, over: Record<string, unknown> = {}): Promise<void> {
  const result = await post(t, '/queue/jobs', jobBody(over));
  expect(result.status).toBe(200);
}

async function reserveJob(t: TestConvex, over: Record<string, unknown> = {}): Promise<void> {
  const result = await post(t, '/queue/reserve', {
    now: NOW,
    leaseOwner: 'worker-a',
    leaseMs: 60_000,
    ...over,
  });
  expect(result.status).toBe(200);
}

async function quarantineJob(
  t: TestConvex,
  jobId = 'job-0001',
  leaseOwner = 'worker-a',
): Promise<void> {
  const result = await post(t, '/queue/reconcile', {
    jobId,
    reason: 'AMBIGUOUS_DELIVERY',
    leaseOwner,
  });
  expect(result.status).toBe(200);
  expect(result.body['status']).toBe('QUARANTINED');
}

async function jobRow(t: TestConvex, jobId = 'job-0001') {
  return await t.query(internal.jobQueue.getByJobId, { jobId });
}

describe('quarantine reconciliation — safe recovery', () => {
  it('CONFIRMED_DELIVERED acknowledges the job and never replays it', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    await quarantineJob(t);

    const result = await post(t, '/queue/resolve-quarantine', {
      jobId: 'job-0001',
      resolution: 'CONFIRMED_DELIVERED',
      evidence: 'provider-receipt:rcpt_001',
      expectedAttempt: 0,
      now: NOW + 1_000,
    });
    expect(result.status).toBe(200);
    expect(result.body['status']).toBe('ACKED');
    expect(result.body['outcome']).toBe('RESOLVED');

    const row = await jobRow(t);
    expect(row?.status).toBe('ACKED');
    expect(row?.quarantineResolution).toBe('CONFIRMED_DELIVERED');
    expect(row?.quarantineEvidence).toBe('provider-receipt:rcpt_001');
    expect(row?.quarantineResolvedBy).toBe('service:api-hub-worker');
    expect(row?.quarantineResolvedAt).toBe(NOW + 1_000);
  });

  it('ABANDONED dead-letters the job', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    await quarantineJob(t);

    const result = await post(t, '/queue/resolve-quarantine', {
      jobId: 'job-0001',
      resolution: 'ABANDONED',
      evidence: 'operator:declined-retry',
      expectedAttempt: 0,
    });
    expect(result.status).toBe(200);
    expect(result.body['status']).toBe('DEAD_LETTERED');
    expect((await jobRow(t))?.status).toBe('DEAD_LETTERED');
  });

  it('CONFIRMED_NOT_DELIVERED re-queues under the bounded retry budget', async () => {
    const t = setup();
    await enqueueJob(t, { maxAttempts: 3 });
    await reserveJob(t);
    await quarantineJob(t);

    const result = await post(t, '/queue/resolve-quarantine', {
      jobId: 'job-0001',
      resolution: 'CONFIRMED_NOT_DELIVERED',
      evidence: 'provider-query:no-side-effect',
      expectedAttempt: 0,
      now: NOW + 2_000,
    });
    expect(result.status).toBe(200);
    expect(result.body['status']).toBe('READY');
    const row = await jobRow(t);
    expect(row?.status).toBe('READY');
    expect(row?.attempt).toBe(1);
  });

  it('CONFIRMED_NOT_DELIVERED dead-letters when the retry budget is exhausted', async () => {
    const t = setup();
    await enqueueJob(t, { maxAttempts: 1 });
    await reserveJob(t);
    await quarantineJob(t);

    const result = await post(t, '/queue/resolve-quarantine', {
      jobId: 'job-0001',
      resolution: 'CONFIRMED_NOT_DELIVERED',
      evidence: 'provider-query:no-side-effect',
      expectedAttempt: 0,
    });
    expect(result.status).toBe(200);
    expect(result.body['status']).toBe('DEAD_LETTERED');
    expect((await jobRow(t))?.reason).toBe('quarantine:retry_budget_exhausted');
  });

  it('replays the SAME evidenced decision idempotently (EXISTING)', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    await quarantineJob(t);

    const body = {
      jobId: 'job-0001',
      resolution: 'CONFIRMED_DELIVERED',
      evidence: 'provider-receipt:rcpt_001',
      expectedAttempt: 0,
    };
    const first = await post(t, '/queue/resolve-quarantine', body);
    expect(first.body['outcome']).toBe('RESOLVED');
    const replay = await post(t, '/queue/resolve-quarantine', body);
    expect(replay.status).toBe(200);
    expect(replay.body['outcome']).toBe('EXISTING');
    expect(replay.body['status']).toBe('ACKED');
  });

  it('rejects a DIFFERENT decision on an already-resolved job (CONFLICT)', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    await quarantineJob(t);

    await t.mutation(internal.jobQueue.resolveQuarantined, {
      jobId: 'job-0001',
      resolution: 'CONFIRMED_DELIVERED',
      evidence: 'provider-receipt:rcpt_001',
      expectedAttempt: 0,
      actor: 'service:api-hub-worker',
    });

    await expect(
      t.mutation(internal.jobQueue.resolveQuarantined, {
        jobId: 'job-0001',
        resolution: 'ABANDONED',
        evidence: 'operator:changed-mind',
        expectedAttempt: 0,
        actor: 'service:api-hub-worker',
      }),
    ).rejects.toThrow(/CONFLICT/i);
  });

  it('rejects a stale expectedAttempt (STALE_QUARANTINE)', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    await quarantineJob(t);

    await expect(
      t.mutation(internal.jobQueue.resolveQuarantined, {
        jobId: 'job-0001',
        resolution: 'CONFIRMED_DELIVERED',
        evidence: 'provider-receipt:rcpt_001',
        expectedAttempt: 5, // the job is actually at attempt 0
        actor: 'service:api-hub-worker',
      }),
    ).rejects.toThrow(/STALE_QUARANTINE|CONFLICT/i);
  });

  it('rejects reconciling a job that is not quarantined', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);

    await expect(
      t.mutation(internal.jobQueue.resolveQuarantined, {
        jobId: 'job-0001',
        resolution: 'CONFIRMED_DELIVERED',
        evidence: 'provider-receipt:rcpt_001',
        expectedAttempt: 0,
        actor: 'service:api-hub-worker',
      }),
    ).rejects.toThrow(/CONFLICT/i);
  });

  it('requires the queue bearer token', async () => {
    const t = setup();
    const result = await post(
      t,
      '/queue/resolve-quarantine',
      {
        jobId: 'job-0001',
        resolution: 'CONFIRMED_DELIVERED',
        evidence: 'x',
        expectedAttempt: 0,
      },
      null,
    );
    expect(result.status).toBe(401);
  });

  it('rejects an unknown resolution value', async () => {
    const t = setup();
    const result = await post(t, '/queue/resolve-quarantine', {
      jobId: 'job-0001',
      resolution: 'RETRY_ANYWAY',
      evidence: 'x',
      expectedAttempt: 0,
    });
    expect(result.status).toBe(400);
  });

  it('a re-quarantine clears any prior reconciliation evidence', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t);
    await quarantineJob(t);
    // Resolve as not-delivered -> READY.
    await post(t, '/queue/resolve-quarantine', {
      jobId: 'job-0001',
      resolution: 'CONFIRMED_NOT_DELIVERED',
      evidence: 'provider-query:no-side-effect',
      expectedAttempt: 0,
    });
    // Re-reserve and re-quarantine: the old evidence must not be inherited.
    await reserveJob(t, { now: NOW + 3_000, leaseOwner: 'worker-b' });
    await post(t, '/queue/reconcile', {
      jobId: 'job-0001',
      reason: 'AMBIGUOUS_DELIVERY_AGAIN',
      leaseOwner: 'worker-b',
    });
    const row = await jobRow(t);
    expect(row?.status).toBe('QUARANTINED');
    expect(row?.quarantineResolution).toBeUndefined();
    expect(row?.quarantineEvidence).toBeUndefined();
  });
});

describe('quarantine listing — tenant/environment isolation', () => {
  it('lists only the requested partition', async () => {
    const t = setup();
    await enqueueJob(t, {
      jobId: 'job-a',
      payload: { request: { tenantId: TENANT_A, environment: ENV } },
    });
    await reserveJob(t, { leaseOwner: 'worker-a' });
    await quarantineJob(t, 'job-a');
    await enqueueJob(t, {
      jobId: 'job-b',
      payload: { request: { tenantId: TENANT_B, environment: ENV } },
    });
    await reserveJob(t, { leaseOwner: 'worker-b' });
    await quarantineJob(t, 'job-b', 'worker-b');

    const scoped = await post(
      t,
      '/queue/quarantined',
      { tenantId: TENANT_A, environment: ENV },
      QUEUE_TOKEN,
    );
    expect(scoped.status).toBe(200);
    const rows = scoped.body['quarantined'] as Array<{ jobId: string }>;
    expect(rows.map((r) => r.jobId)).toEqual(['job-a']);

    const other = await post(
      t,
      '/queue/quarantined',
      { tenantId: TENANT_B, environment: ENV },
      QUEUE_TOKEN,
    );
    expect((other.body['quarantined'] as Array<{ jobId: string }>).map((r) => r.jobId)).toEqual([
      'job-b',
    ]);
  });

  it('requires the queue bearer token', async () => {
    const t = setup();
    const result = await post(t, '/queue/quarantined', {}, null);
    expect(result.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Outbox HTTP boundary
// ---------------------------------------------------------------------------

let outboxCounter = 0;

function outboxEntry(over: Record<string, unknown> = {}): Record<string, unknown> {
  outboxCounter += 1;
  const n = String(outboxCounter).padStart(8, '0');
  return {
    outboxId: `obx_${n}`,
    exportId: `exp_${n}`,
    eventType: 'apiHub.operationalAlertRaised',
    schemaVersion: '1.0.0',
    environment: ENV,
    serviceId: SVC_A,
    tenantId: TENANT_A,
    correlationId: `corr_${n}`,
    idempotencyKey: `idem-key-${n}`,
    payloadJson: JSON.stringify({
      eventType: 'apiHub.operationalAlertRaised',
      alertKind: 'CONNECTOR_FAILURE',
      severity: 'WARNING',
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    }),
    payloadDigest: 'a'.repeat(64),
    maxAttempts: 3,
    now: NOW,
    ...over,
  };
}

async function outboxEnqueue(t: TestConvex, over: Record<string, unknown> = {}) {
  return await post(t, '/operations/outbox/enqueue', outboxEntry(over), OPERATIONS_TOKEN);
}

describe('outbox HTTP boundary — authentication & least privilege', () => {
  const routes: Array<[string, Record<string, unknown>]> = [
    ['/operations/outbox/enqueue', outboxEntry()],
    ['/operations/outbox/claim', { serviceId: SVC_A, environment: ENV }],
    [
      '/operations/outbox/attempt',
      {
        attemptId: 'att_0001',
        outboxId: 'obx_0001',
        attemptNumber: 1,
        outcome: 'DELIVERED',
        leaseOwner: 'worker-a',
        startedAt: NOW,
        finishedAt: NOW + 10,
      },
    ],
    [
      '/operations/outbox/ack',
      {
        ackId: 'ack_0001',
        exportId: 'exp_0001',
        idempotencyKey: 'idem-key-0001',
        acknowledgedBy: 'regivanta:ingest',
        ackReference: 'ack_ref_001',
        acknowledgedAt: NOW,
        environment: ENV,
        correlationId: 'corr_0001',
        replayDigest: 'b'.repeat(64),
      },
    ],
    ['/operations/outbox/get', { serviceId: SVC_A, environment: ENV, outboxId: 'obx_0001' }],
  ];

  it('rejects every outbox route without a bearer token', async () => {
    const t = setup();
    for (const [path, body] of routes) {
      const result = await post(t, path, body, null);
      expect(result.status).toBe(401);
    }
  });

  it('LEAST PRIVILEGE: the queue token cannot reach the outbox routes', async () => {
    const t = setup();
    for (const [path, body] of routes) {
      const result = await post(t, path, body, QUEUE_TOKEN);
      expect(result.status).toBe(401);
    }
  });

  it('LEAST PRIVILEGE: the operations token cannot mutate the job queue', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', jobBody(), OPERATIONS_TOKEN);
    expect(result.status).toBe(401);
  });
});

describe('outbox HTTP boundary — durable round trip', () => {
  it('enqueues, claims, records an attempt, acknowledges and reads back', async () => {
    const t = setup();
    const entry = outboxEntry();
    const enqueued = await post(t, '/operations/outbox/enqueue', entry, OPERATIONS_TOKEN);
    expect(enqueued.status).toBe(201);
    expect(enqueued.body['result']).toBe('ENQUEUED');

    const claimed = await post(
      t,
      '/operations/outbox/claim',
      {
        serviceId: SVC_A,
        environment: ENV,
        leaseOwner: 'worker-a',
        now: NOW,
      },
      OPERATIONS_TOKEN,
    );
    expect(claimed.status).toBe(200);
    const claimedRows = claimed.body['claimed'] as Array<Record<string, unknown>>;
    expect(claimedRows).toHaveLength(1);
    expect(claimedRows[0]?.['outboxId']).toBe(entry['outboxId']);
    expect(claimedRows[0]?.['status']).toBe('IN_FLIGHT');

    const attempt = await post(
      t,
      '/operations/outbox/attempt',
      {
        attemptId: 'att_00000001',
        outboxId: entry['outboxId'],
        attemptNumber: 1,
        outcome: 'DELIVERED',
        leaseOwner: 'worker-a',
        startedAt: NOW,
        finishedAt: NOW + 50,
        now: NOW + 50,
      },
      OPERATIONS_TOKEN,
    );
    expect(attempt.status).toBe(200);
    expect(attempt.body['status']).toBe('DELIVERED');

    const ackInput = {
      exportId: String(entry['exportId']),
      idempotencyKey: String(entry['idempotencyKey']),
      acknowledgedBy: 'regivanta:ingest',
      ackReference: 'ack_ref_001',
      acknowledgedAt: NOW + 60,
      environment: ENV,
      correlationId: String(entry['correlationId']),
    };
    const signed = signOperationalAck(ackInput, ACK_SIGNING_KEY, ACK_KEY_ID);
    const ack = await post(
      t,
      '/operations/outbox/ack',
      {
        ackId: 'ack_00000001',
        ...ackInput,
        replayDigest: signed.replayDigest,
        signature: signed.signature,
        now: NOW + 60,
      },
      OPERATIONS_TOKEN,
    );
    expect(ack.status).toBe(200);
    expect(ack.body['result']).toBe('ACKNOWLEDGED');

    const got = await post(
      t,
      '/operations/outbox/get',
      { serviceId: SVC_A, environment: ENV, exportId: entry['exportId'] },
      OPERATIONS_TOKEN,
    );
    expect(got.status).toBe(200);
    const row = got.body['entry'] as Record<string, unknown>;
    expect(row['status']).toBe('ACKNOWLEDGED');
    expect(row['ackReference']).toBe('ack_ref_001');
    expect(row['complianceClaim']).toBe('NONE');
    expect(row['certificationClaim']).toBe('NONE');
  });

  it('is idempotent on enqueue — a duplicate never creates a second export', async () => {
    const t = setup();
    const entry = outboxEntry();
    await post(t, '/operations/outbox/enqueue', entry, OPERATIONS_TOKEN);
    const replay = await post(
      t,
      '/operations/outbox/enqueue',
      { ...entry, outboxId: 'obx_replay', exportId: 'exp_replay' },
      OPERATIONS_TOKEN,
    );
    expect(replay.status).toBe(200);
    expect(replay.body['result']).toBe('EXISTING');
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(1);
  });

  it('rejects an unknown event type at the boundary', async () => {
    const t = setup();
    const result = await post(
      t,
      '/operations/outbox/enqueue',
      outboxEntry({ eventType: 'apiHub.notARealType' }),
      OPERATIONS_TOKEN,
    );
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_EVENT_TYPE');
  });

  it('rejects an unknown environment at the boundary', async () => {
    const t = setup();
    const result = await post(
      t,
      '/operations/outbox/enqueue',
      outboxEntry({ environment: 'STAGING' }),
      OPERATIONS_TOKEN,
    );
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_ENVIRONMENT');
  });
});

describe('outbox — environment and service isolation', () => {
  it('claims only entries in the requested environment', async () => {
    const t = setup();
    await outboxEnqueue(t, {
      environment: 'DEVELOPMENT',
      outboxId: 'obx_dev',
      exportId: 'exp_dev',
    });
    await outboxEnqueue(t, {
      environment: 'PRODUCTION',
      outboxId: 'obx_prod',
      exportId: 'exp_prod',
    });

    const claimed = await post(
      t,
      '/operations/outbox/claim',
      { serviceId: SVC_A, environment: 'DEVELOPMENT', leaseOwner: 'worker-a', now: NOW },
      OPERATIONS_TOKEN,
    );
    const rows = claimed.body['claimed'] as Array<Record<string, unknown>>;
    expect(rows.map((r) => r['outboxId'])).toEqual(['obx_dev']);
  });

  it('claims only entries for the requested service', async () => {
    const t = setup();
    await outboxEnqueue(t, { serviceId: SVC_A, outboxId: 'obx_a', exportId: 'exp_a' });
    await outboxEnqueue(t, { serviceId: SVC_B, outboxId: 'obx_b', exportId: 'exp_b' });

    const claimed = await post(
      t,
      '/operations/outbox/claim',
      { serviceId: SVC_A, environment: ENV, leaseOwner: 'worker-a', now: NOW },
      OPERATIONS_TOKEN,
    );
    const rows = claimed.body['claimed'] as Array<Record<string, unknown>>;
    expect(rows.map((r) => r['outboxId'])).toEqual(['obx_a']);
  });

  it('a get scoped to the wrong service does not return another service entry', async () => {
    const t = setup();
    await outboxEnqueue(t, { serviceId: SVC_A, outboxId: 'obx_a', exportId: 'exp_a' });

    const got = await post(
      t,
      '/operations/outbox/get',
      { serviceId: SVC_B, environment: ENV, exportId: 'exp_a' },
      OPERATIONS_TOKEN,
    );
    expect(got.status).toBe(200);
    expect(got.body['entry']).toBeNull();
  });
});
