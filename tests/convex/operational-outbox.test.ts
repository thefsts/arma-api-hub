// Convex durable operational delivery / outbox tests (Phase 9, Chat 3).
//
// These prove the properties the PM requires before any durable interoperability
// claim: durable enqueue, lease-based claim, restart recovery, bounded retries,
// idempotent attempt recording, replay-protected acknowledgements, bounded
// cursor pagination, scoped producer/reader authorization, bounded retention,
// and the honesty invariant on every stored row.

import { describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import { identity, seedAuthorization, setup, type TestConvex } from '../convex/helpers.js';

const SVC_A = 'svc-a';
const SVC_B = 'svc-b';
const TEN_A = 'ten_a';
const NOW = 1_700_000_000_000;

async function seedOperator(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: 'ops-op',
    principalType: 'HUMAN',
    roles: ['operator'],
    serviceIds: [SVC_A],
    tenantIds: [TEN_A],
    environments: ['DEVELOPMENT', 'PRODUCTION'],
  });
  return t.withIdentity(identity('ops-op'));
}

async function seedViewer(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: 'ops-viewer',
    principalType: 'HUMAN',
    roles: ['viewer'],
    serviceIds: [SVC_A],
    tenantIds: [TEN_A],
    environments: ['DEVELOPMENT'],
  });
  return t.withIdentity(identity('ops-viewer'));
}

let counter = 0;

function payload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    eventType: 'apiHub.operationalAlertRaised',
    alertKind: 'KILL_SWITCH_ENGAGED',
    severity: 'CRITICAL',
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    ...overrides,
  });
}

function entry(overrides: Record<string, unknown> = {}) {
  counter += 1;
  const payloadJson = (overrides['payloadJson'] as string | undefined) ?? payload();
  return {
    outboxId: `obx_${String(counter).padStart(8, '0')}`,
    exportId: `exp_${String(counter).padStart(8, '0')}`,
    eventType: 'apiHub.operationalAlertRaised' as const,
    schemaVersion: '1.0.0',
    environment: 'DEVELOPMENT' as const,
    serviceId: SVC_A,
    tenantId: TEN_A,
    correlationId: `corr_${String(counter).padStart(8, '0')}`,
    causationId: `caus_${String(counter).padStart(8, '0')}`,
    idempotencyKey: `idem-key-${String(counter).padStart(8, '0')}`,
    payloadJson,
    payloadDigest: 'a'.repeat(64),
    maxAttempts: 3,
    expiresAt: NOW + 86_400_000,
    ...overrides,
  };
}

async function enqueue(op: Awaited<ReturnType<typeof seedOperator>>, e = entry()) {
  return op.mutation(internal.observability.enqueueOperationalExport, { entry: e, now: NOW });
}

describe('enqueueOperationalExport', () => {
  it('durably enqueues a PENDING export with explicit non-claims', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    const result = await enqueue(op, e);
    expect(result).toEqual({ result: 'ENQUEUED', outboxId: e.outboxId });

    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('PENDING');
    expect(rows[0]?.attempts).toBe(0);
    expect(rows[0]?.complianceClaim).toBe('NONE');
    expect(rows[0]?.certificationClaim).toBe('NONE');
    expect(rows[0]?.payloadDigest).toBe('a'.repeat(64));
  });

  it('is idempotent on idempotencyKey — a replay never creates a second export', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    const first = await enqueue(op, e);
    const replay = await enqueue(op, { ...e, outboxId: 'obx_replay', exportId: 'exp_replay' });
    expect(replay).toEqual({ result: 'EXISTING', outboxId: first.outboxId });
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(1);
  });

  it('is idempotent on exportId even with a new idempotency key', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    const replay = await enqueue(op, {
      ...e,
      outboxId: 'obx_other',
      idempotencyKey: 'idem-key-other-0001',
    });
    expect(replay.result).toBe('EXISTING');
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(1);
  });

  it('rejects an oversized payload', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(
      enqueue(op, entry({ payloadJson: JSON.stringify({ blob: 'x'.repeat(9_000) }) })),
    ).rejects.toThrow(/VALIDATION_FAILED|bounded size/i);
  });

  it('rejects a malformed digest', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(enqueue(op, entry({ payloadDigest: 'not-a-digest' }))).rejects.toThrow(
      /VALIDATION_FAILED|SHA-256/i,
    );
  });

  it('rejects a payload that is not valid JSON', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(enqueue(op, entry({ payloadJson: '{not json' }))).rejects.toThrow(
      /VALIDATION_FAILED|valid JSON/i,
    );
  });

  it('rejects a payload asserting a compliance or certification claim', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(
      enqueue(op, entry({ payloadJson: payload({ state: 'HEALTHY' }) })),
    ).rejects.toThrow(/VALIDATION_FAILED|forbidden claim/i);
    await expect(
      enqueue(op, entry({ payloadJson: payload({ complianceClaim: 'APPROVED' }) })),
    ).rejects.toThrow(/VALIDATION_FAILED|forbidden claim/i);
  });

  it('rejects a write for a service the caller is not scoped to', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(enqueue(op, entry({ serviceId: SVC_B }))).rejects.toThrow(/FORBIDDEN|service/i);
  });

  it('rejects a write in an environment the caller is not authorized for', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(enqueue(op, entry({ environment: 'PREVIEW' }))).rejects.toThrow(
      /FORBIDDEN|environment/i,
    );
  });

  it('rejects a viewer write (producer scope required)', async () => {
    const t = setup();
    const viewer = await seedViewer(t);
    await expect(
      viewer.mutation(internal.observability.enqueueOperationalExport, { entry: entry() }),
    ).rejects.toThrow(/FORBIDDEN|role/i);
  });
});

describe('claimDueOperationalExports — lease and restart recovery', () => {
  it('claims a due PENDING export under a lease', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    const claimed = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.status).toBe('IN_FLIGHT');
    expect(claimed[0]?.leaseOwner).toBe('worker-1');
    expect(claimed[0]?.leaseExpiresAt).toBe(NOW + 10 + 30_000);
  });

  it('does not claim an export whose backoff has not elapsed', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    const claimed = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW - 60_000,
    });
    expect(claimed).toHaveLength(0);
  });

  it('does not hand the same export to a second worker while the lease is live', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    const second = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-2',
      now: NOW + 20,
    });
    expect(second).toHaveLength(0);
  });

  it('reclaims an IN_FLIGHT export whose lease expired (restart recovery)', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      leaseMs: 1_000,
      now: NOW + 10,
    });
    const reclaimed = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-2',
      now: NOW + 10 + 2_000,
    });
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]?.leaseOwner).toBe('worker-2');
  });

  it('bounds the number of exports claimed in one call', async () => {
    const t = setup();
    const op = await seedOperator(t);
    for (let i = 0; i < 8; i += 1) await enqueue(op);
    const claimed = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      limit: 3,
      now: NOW + 10,
    });
    expect(claimed).toHaveLength(3);
  });

  it('does not claim another service\u2019s export', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op);
    await expect(
      op.mutation(internal.observability.claimDueOperationalExports, {
        serviceId: SVC_B,
        environment: 'DEVELOPMENT',
        leaseOwner: 'worker-1',
        now: NOW + 10,
      }),
    ).rejects.toThrow(/FORBIDDEN|service/i);
  });
});

describe('recordOperationalDeliveryAttempt — bounded retries', () => {
  async function claimOne() {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    return { t, op, e };
  }

  function attempt(e: { outboxId: string }, overrides: Record<string, unknown> = {}) {
    return {
      attemptId: `att_${e.outboxId}_1`,
      outboxId: e.outboxId,
      attemptNumber: 1,
      outcome: 'DELIVERED' as const,
      leaseOwner: 'worker-1',
      startedAt: NOW + 10,
      finishedAt: NOW + 20,
      ...overrides,
    };
  }

  it('marks a clean delivery DELIVERED and logs the attempt', async () => {
    const { t, op, e } = await claimOne();
    const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e),
      now: NOW + 20,
    });
    expect(result.status).toBe('DELIVERED');
    expect(result.attempts).toBe(1);
    expect(result.terminal).toBe(false);
    const rows = await t.run((ctx) => ctx.db.query('operationalOutboxAttempts').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.outcome).toBe('DELIVERED');
    expect(rows[0]?.environment).toBe('DEVELOPMENT');
  });

  it('schedules a bounded retry after a retryable failure', async () => {
    const { op, e } = await claimOne();
    const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e, { outcome: 'RETRYABLE_FAILURE', errorCode: 'VENDOR_5XX' }),
      now: NOW + 20,
    });
    expect(result.status).toBe('PENDING');
    expect(result.nextAttemptAt).toBe(NOW + 20 + 1_000);
    expect(result.terminal).toBe(false);
  });

  it('treats an uncertain delivery as retryable with the same idempotency key', async () => {
    const { t, op, e } = await claimOne();
    const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e, { outcome: 'UNCERTAIN', errorCode: 'AMBIGUOUS_ACK' }),
      now: NOW + 20,
    });
    expect(result.status).toBe('PENDING');
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows[0]?.idempotencyKey).toBe(e.idempotencyKey);
    expect(rows[0]?.lastErrorCode).toBe('AMBIGUOUS_ACK');
  });

  it('marks a terminal failure FAILED', async () => {
    const { op, e } = await claimOne();
    const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e, { outcome: 'TERMINAL_FAILURE', errorCode: 'SCHEMA_REJECTED' }),
      now: NOW + 20,
    });
    expect(result.status).toBe('FAILED');
    expect(result.terminal).toBe(true);
  });

  it('abandons after maxAttempts retryable failures', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry({ maxAttempts: 2 });
    await enqueue(op, e);
    let now = NOW + 10;
    for (let n = 1; n <= 2; n += 1) {
      await op.mutation(internal.observability.claimDueOperationalExports, {
        serviceId: SVC_A,
        environment: 'DEVELOPMENT',
        leaseOwner: 'worker-1',
        now,
      });
      const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
        attempt: {
          attemptId: `att_${e.outboxId}_${n}`,
          outboxId: e.outboxId,
          attemptNumber: n,
          outcome: 'RETRYABLE_FAILURE',
          leaseOwner: 'worker-1',
          startedAt: now,
          finishedAt: now + 5,
        },
        now,
      });
      now += 600_000;
      if (n === 1) expect(result.status).toBe('PENDING');
      else expect(result.status).toBe('ABANDONED');
    }
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows[0]?.status).toBe('ABANDONED');
    expect(rows[0]?.attempts).toBe(2);
  });

  it('rejects an attempt from a worker that does not hold the lease', async () => {
    const { op, e } = await claimOne();
    await expect(
      op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
        attempt: attempt(e, { leaseOwner: 'worker-9' }),
        now: NOW + 20,
      }),
    ).rejects.toThrow(/CONFLICT|not leased/i);
  });

  it('rejects an out-of-sequence attempt number', async () => {
    const { op, e } = await claimOne();
    await expect(
      op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
        attempt: attempt(e, { attemptNumber: 5 }),
        now: NOW + 20,
      }),
    ).rejects.toThrow(/CONFLICT|attempt number/i);
  });

  it('treats a duplicate attemptId as idempotent', async () => {
    const { t, op, e } = await claimOne();
    await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e),
      now: NOW + 20,
    });
    const replay = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e),
      now: NOW + 25,
    });
    expect(replay.attempts).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('operationalOutboxAttempts').collect());
    expect(rows).toHaveLength(1);
  });

  it('rejects an attempt for an unknown outboxId', async () => {
    const { op, e } = await claimOne();
    await expect(
      op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
        attempt: attempt(e, { outboxId: 'obx_missing' }),
        now: NOW + 20,
      }),
    ).rejects.toThrow(/NOT_FOUND/i);
  });
});

describe('acknowledgeOperationalExport — replay protection', () => {
  async function delivered() {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: {
        attemptId: `att_${e.outboxId}_1`,
        outboxId: e.outboxId,
        attemptNumber: 1,
        outcome: 'DELIVERED',
        leaseOwner: 'worker-1',
        startedAt: NOW + 10,
        finishedAt: NOW + 20,
      },
      now: NOW + 20,
    });
    return { t, op, e };
  }

  function ack(
    e: { exportId: string; idempotencyKey: string },
    overrides: Record<string, unknown> = {},
  ) {
    return {
      ackId: `ack_${e.exportId}`,
      exportId: e.exportId,
      idempotencyKey: e.idempotencyKey,
      acknowledgedBy: 'regivanta',
      ackReference: 'regivanta-ack-0001',
      acknowledgedAt: NOW + 30,
      environment: 'DEVELOPMENT' as const,
      correlationId: 'corr_ack_0001',
      replayDigest: 'b'.repeat(64),
      ...overrides,
    };
  }

  it('acknowledges a delivered export and marks it ACKNOWLEDGED', async () => {
    const { t, op, e } = await delivered();
    const result = await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e),
      now: NOW + 30,
    });
    expect(result).toEqual({ result: 'ACKNOWLEDGED', ackId: `ack_${e.exportId}` });
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows[0]?.status).toBe('ACKNOWLEDGED');
    expect(rows[0]?.ackReference).toBe('regivanta-ack-0001');
    const acks = await t.run((ctx) => ctx.db.query('operationalExportAcks').collect());
    expect(acks).toHaveLength(1);
    expect(acks[0]?.complianceClaim).toBe('NONE');
    expect(acks[0]?.certificationClaim).toBe('NONE');
  });

  it('treats an identical ack replay as idempotent', async () => {
    const { t, op, e } = await delivered();
    await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e),
      now: NOW + 30,
    });
    const replay = await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e),
      now: NOW + 40,
    });
    expect(replay.result).toBe('ALREADY_ACKNOWLEDGED');
    const acks = await t.run((ctx) => ctx.db.query('operationalExportAcks').collect());
    expect(acks).toHaveLength(1);
  });

  it('rejects a conflicting ack (different reference) without creating a second ack', async () => {
    const { t, op, e } = await delivered();
    await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e),
      now: NOW + 30,
    });
    const conflict = await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e, { ackReference: 'regivanta-ack-9999' }),
      now: NOW + 40,
    });
    expect(conflict.result).toBe('CONFLICT');
    const acks = await t.run((ctx) => ctx.db.query('operationalExportAcks').collect());
    expect(acks).toHaveLength(1);
  });

  it('rejects an ack whose idempotency key does not match the export', async () => {
    const { op, e } = await delivered();
    const conflict = await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e, { idempotencyKey: 'idem-key-wrong-0001' }),
      now: NOW + 30,
    });
    expect(conflict.result).toBe('CONFLICT');
  });

  it('returns NOT_FOUND for an unknown export', async () => {
    const { op, e } = await delivered();
    const missing = await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e, { exportId: 'exp_unknown_0001' }),
      now: NOW + 30,
    });
    expect(missing.result).toBe('NOT_FOUND');
  });

  it('rejects an ack in a different environment', async () => {
    const { op, e } = await delivered();
    const result = await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: ack(e, { environment: 'PRODUCTION' }),
      now: NOW + 30,
    });
    expect(result.result).toBe('CONFLICT');
  });

  it('rejects a viewer acknowledgement (producer scope required)', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const viewer = await seedViewer(t);
    const e = entry();
    await enqueue(op, e);
    await expect(
      viewer.mutation(internal.observability.acknowledgeOperationalExport, {
        ack: ack(e),
        now: NOW + 30,
      }),
    ).rejects.toThrow(/FORBIDDEN|role/i);
  });
});

describe('bounded reads and pagination', () => {
  it('lists outbox entries newest first with a cursor and clamps the page size', async () => {
    const t = setup();
    const op = await seedOperator(t);
    for (let i = 0; i < 5; i += 1) {
      await op.mutation(internal.observability.enqueueOperationalExport, {
        entry: entry(),
        now: NOW + i,
      });
    }

    const first = await op.query(internal.observability.listOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);

    const second = await op.query(internal.observability.listOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(second.page).toHaveLength(2);
    const ids = new Set([...first.page, ...second.page].map((row) => row.outboxId));
    expect(ids.size).toBe(4);

    await expect(
      op.query(internal.observability.listOperationalOutbox, {
        serviceId: SVC_A,
        environment: 'DEVELOPMENT',
        paginationOpts: { numItems: 10_000, cursor: null },
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|numItems/i);
  });

  it('filters the outbox by status', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op);
    const pending = await op.query(internal.observability.listOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      status: 'PENDING',
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(pending.page).toHaveLength(1);
    const acknowledged = await op.query(internal.observability.listOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      status: 'ACKNOWLEDGED',
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(acknowledged.page).toHaveLength(0);
  });

  it('reads one export by outboxId or exportId, scoped to service and environment', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    const byOutbox = await op.query(internal.observability.getOperationalExport, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      outboxId: e.outboxId,
    });
    expect(byOutbox?.exportId).toBe(e.exportId);
    const byExport = await op.query(internal.observability.getOperationalExport, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      exportId: e.exportId,
    });
    expect(byExport?.outboxId).toBe(e.outboxId);
    const wrongEnv = await op.query(internal.observability.getOperationalExport, {
      serviceId: SVC_A,
      environment: 'PRODUCTION',
      exportId: e.exportId,
    });
    expect(wrongEnv).toBeNull();
    await expect(
      op.query(internal.observability.getOperationalExport, {
        serviceId: SVC_B,
        environment: 'DEVELOPMENT',
        exportId: e.exportId,
      }),
    ).rejects.toThrow(/FORBIDDEN|service/i);
  });

  it('lists bounded attempts and acknowledgements', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: {
        attemptId: 'att_list_1',
        outboxId: e.outboxId,
        attemptNumber: 1,
        outcome: 'DELIVERED',
        leaseOwner: 'worker-1',
        startedAt: NOW + 10,
        finishedAt: NOW + 20,
      },
      now: NOW + 20,
    });
    await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: {
        ackId: 'ack_list_1',
        exportId: e.exportId,
        idempotencyKey: e.idempotencyKey,
        acknowledgedBy: 'regivanta',
        ackReference: 'ref-1',
        acknowledgedAt: NOW + 30,
        environment: 'DEVELOPMENT',
        correlationId: 'corr_list_0001',
        replayDigest: 'c'.repeat(64),
      },
      now: NOW + 30,
    });

    const attempts = await op.query(internal.observability.listOperationalOutboxAttempts, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      outboxId: e.outboxId,
    });
    expect(attempts).toHaveLength(1);

    const acks = await op.query(internal.observability.listOperationalExportAcks, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      from: NOW,
      to: NOW + 100,
    });
    expect(acks).toHaveLength(1);
    expect(acks[0]?.exportId).toBe(e.exportId);
  });

  it('rejects an inverted acknowledgement window', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(
      op.query(internal.observability.listOperationalExportAcks, {
        serviceId: SVC_A,
        environment: 'DEVELOPMENT',
        from: NOW + 100,
        to: NOW,
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|Window/i);
  });
});

describe('purgeExpiredOperationalOutbox — bounded retention', () => {
  it('purges an expired terminal export and its attempts and ack', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry({ expiresAt: NOW + 1_000 });
    await enqueue(op, e);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: {
        attemptId: 'att_purge_1',
        outboxId: e.outboxId,
        attemptNumber: 1,
        outcome: 'DELIVERED',
        leaseOwner: 'worker-1',
        startedAt: NOW + 10,
        finishedAt: NOW + 20,
      },
      now: NOW + 20,
    });
    await op.mutation(internal.observability.acknowledgeOperationalExport, {
      ack: {
        ackId: 'ack_purge_1',
        exportId: e.exportId,
        idempotencyKey: e.idempotencyKey,
        acknowledgedBy: 'regivanta',
        ackReference: 'ref-purge',
        acknowledgedAt: NOW + 30,
        environment: 'DEVELOPMENT',
        correlationId: 'corr_purge_0001',
        replayDigest: 'd'.repeat(64),
      },
      now: NOW + 30,
    });

    const result = await op.mutation(internal.observability.purgeExpiredOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now: NOW + 5_000,
    });
    expect(result.purged).toBe(1);
    expect(result.purgedAttempts).toBe(1);
    expect(result.purgedAcks).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(0);
  });

  it('never purges a non-terminal export, even when expired', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op, entry({ expiresAt: NOW + 1_000 }));
    const result = await op.mutation(internal.observability.purgeExpiredOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now: NOW + 5_000,
    });
    expect(result.purged).toBe(0);
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(1);
  });

  it('does not purge an unexpired terminal export', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry({ expiresAt: NOW + 1_000_000 });
    await enqueue(op, e);
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      now: NOW + 10,
    });
    await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: {
        attemptId: 'att_keep_1',
        outboxId: e.outboxId,
        attemptNumber: 1,
        outcome: 'DELIVERED',
        leaseOwner: 'worker-1',
        startedAt: NOW + 10,
        finishedAt: NOW + 20,
      },
      now: NOW + 20,
    });
    const result = await op.mutation(internal.observability.purgeExpiredOperationalOutbox, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now: NOW + 5_000,
    });
    expect(result.purged).toBe(0);
  });
});

describe('listOperationalEvents cursor pagination', () => {
  it('paginates newest first without repeating a boundary row', async () => {
    const t = setup();
    const op = await seedOperator(t);
    for (let i = 0; i < 4; i += 1) {
      await op.mutation(internal.observability.recordOperationalEvent, {
        event: {
          eventId: `evt_page_${i}`,
          eventKind: 'CREDENTIAL_EXPIRING' as const,
          environment: 'DEVELOPMENT' as const,
          observedAt: NOW + i,
          serviceId: SVC_A,
          tenantId: TEN_A,
          complianceClaim: 'NONE' as const,
          certificationClaim: 'NONE' as const,
        },
      });
    }
    const first = await op.query(internal.observability.listOperationalEvents, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      from: NOW,
      to: NOW + 100,
      limit: 2,
    });
    expect(first).toHaveLength(2);
    const cursor = first[1]!.observedAt;
    const second = await op.query(internal.observability.listOperationalEvents, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      from: NOW,
      to: NOW + 100,
      limit: 2,
      before: cursor,
    });
    expect(second).toHaveLength(2);
    const ids = new Set([...first, ...second].map((row) => row.eventId));
    expect(ids.size).toBe(4);
  });
});
