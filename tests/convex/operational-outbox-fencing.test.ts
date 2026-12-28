// Convex durable operational outbox — lease fencing and bounded-budget tests
// (Phase 9, Chat 3, task 1A.6).
//
// These make explicit the safety properties that bound the delivery driver:
// a stale worker whose lease expired and was reclaimed by another worker is
// fenced out, lease durations are clamped server-side, maxAttempts is clamped,
// and retry backoff is capped so a poison entry cannot spin forever.

import { describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import { identity, seedAuthorization, setup, type TestConvex } from '../convex/helpers.js';

const SVC_A = 'svc-a';
const TEN_A = 'ten_a';
const NOW = 1_700_000_000_000;

async function seedOperator(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: 'ops-op',
    principalType: 'HUMAN',
    roles: ['operator'],
    serviceIds: [SVC_A],
    tenantIds: [TEN_A],
    environments: ['DEVELOPMENT'],
  });
  return t.withIdentity(identity('ops-op'));
}

let counter = 0;

function entry(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    outboxId: `obx_${String(counter).padStart(8, '0')}`,
    exportId: `exp_${String(counter).padStart(8, '0')}`,
    eventType: 'apiHub.operationalAlertRaised' as const,
    schemaVersion: '1.0.0',
    environment: 'DEVELOPMENT' as const,
    serviceId: SVC_A,
    tenantId: TEN_A,
    correlationId: `corr_${String(counter).padStart(8, '0')}`,
    idempotencyKey: `idem-key-${String(counter).padStart(8, '0')}`,
    payloadJson: JSON.stringify({
      eventType: 'apiHub.operationalAlertRaised',
      alertKind: 'KILL_SWITCH_ENGAGED',
      severity: 'CRITICAL',
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    }),
    payloadDigest: 'a'.repeat(64),
    maxAttempts: 3,
    expiresAt: NOW + 86_400_000,
    ...overrides,
  };
}

async function enqueue(op: Awaited<ReturnType<typeof seedOperator>>, e = entry()) {
  return op.mutation(internal.observability.enqueueOperationalExport, { entry: e, now: NOW });
}

function attempt(e: { outboxId: string }, overrides: Record<string, unknown> = {}) {
  return {
    attemptId: `att_${e.outboxId}_1`,
    outboxId: e.outboxId,
    attemptNumber: 1,
    outcome: 'RETRYABLE_FAILURE' as const,
    leaseOwner: 'worker-1',
    startedAt: NOW + 10,
    finishedAt: NOW + 15,
    ...overrides,
  };
}

describe('operational outbox \u2014 lease fencing', () => {
  it('fences a stale worker after its lease expires and another worker reclaims', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry();
    await enqueue(op, e);

    // worker-1 claims with a short lease.
    await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      leaseMs: 1_000,
      now: NOW + 10,
    });

    // Lease expires; worker-2 reclaims the entry.
    const reclaimed = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-2',
      now: NOW + 10 + 2_000,
    });
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]?.leaseOwner).toBe('worker-2');

    // The stale worker-1 now tries to record its delivery attempt: fenced.
    await expect(
      op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
        attempt: attempt(e, { leaseOwner: 'worker-1' }),
        now: NOW + 10 + 2_100,
      }),
    ).rejects.toThrow(/CONFLICT|not leased/i);

    // The entry is still owned by worker-2 and has recorded no attempt.
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('IN_FLIGHT');
    expect(rows[0]?.leaseOwner).toBe('worker-2');
    expect(rows[0]?.attempts).toBe(0);
  });

  it('clamps the lease duration to the server maximum', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op);
    const claimed = await op.mutation(internal.observability.claimDueOperationalExports, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      leaseOwner: 'worker-1',
      leaseMs: 10_000_000,
      now: NOW + 10,
    });
    expect(claimed).toHaveLength(1);
    expect((claimed[0]?.leaseExpiresAt ?? 0) - (NOW + 10)).toBe(300_000);
  });
});

describe('operational outbox \u2014 bounded retry budgets', () => {
  it('clamps maxAttempts to the server maximum on enqueue', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await enqueue(op, entry({ maxAttempts: 999 }));
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows[0]?.maxAttempts).toBe(20);
  });

  it('caps retry backoff at 300000ms', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const e = entry({ maxAttempts: 20 });
    await enqueue(op, e);

    let now = NOW + 10;
    for (let n = 1; n <= 10; n += 1) {
      await op.mutation(internal.observability.claimDueOperationalExports, {
        serviceId: SVC_A,
        environment: 'DEVELOPMENT',
        leaseOwner: 'worker-1',
        now,
      });
      const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
        attempt: attempt(e, {
          attemptId: `att_${e.outboxId}_${n}`,
          attemptNumber: n,
          leaseOwner: 'worker-1',
          startedAt: now,
          finishedAt: now + 5,
        }),
        now,
      });
      const delay = (result.nextAttemptAt ?? 0) - now;
      if (n === 1) expect(delay).toBe(1_000);
      if (n === 2) expect(delay).toBe(2_000);
      if (n === 10) expect(delay).toBe(300_000);
      now = (result.nextAttemptAt ?? now) + 1;
    }
  });
});

describe('operational outbox — receiver-idempotency gate', () => {
  it('fails closed on UNCERTAIN when retryBlocked is set', async () => {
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
    const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e, { outcome: 'UNCERTAIN', retryBlocked: true }),
      now: NOW + 20,
    });
    expect(result.status).toBe('FAILED');
    expect(result.terminal).toBe(true);
    const rows = await t.run((ctx) => ctx.db.query('operationalOutbox').collect());
    expect(rows[0]?.status).toBe('FAILED');
    const attempts = await t.run((ctx) => ctx.db.query('operationalOutboxAttempts').collect());
    expect(attempts[0]?.outcome).toBe('UNCERTAIN');
    expect(attempts[0]?.retryBlocked).toBe(true);
  });

  it('still retries UNCERTAIN when retryBlocked is absent', async () => {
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
    const result = await op.mutation(internal.observability.recordOperationalDeliveryAttempt, {
      attempt: attempt(e, { outcome: 'UNCERTAIN' }),
      now: NOW + 20,
    });
    expect(result.status).toBe('PENDING');
    expect(result.terminal).toBe(false);
  });
});
