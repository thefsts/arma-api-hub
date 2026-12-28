import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { operationalAlertExportSchema } from '@arma/contracts';
import { internal } from '../../convex/_generated/api';
import { setup } from './helpers';

const TOKEN = 'synthetic-operations-token-0002';

beforeEach(() => {
  vi.stubEnv('ARMA_ENVIRONMENT', 'DEVELOPMENT');
  vi.stubEnv('ARMA_OPERATIONS_AUTH_TOKEN', TOKEN);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof setup>;
const outbox = (t: T) => t.run((ctx) => ctx.db.query('operationalOutbox').collect());
const events = (t: T) => t.run((ctx) => ctx.db.query('operationalEvents').collect());

async function deadLetterJob(t: T) {
  await t.mutation(internal.jobQueue.enqueue, {
    jobId: 'job-emit-0001',
    type: 'synthetic',
    payloadJson: '{}',
    tenantId: 'tenant-a',
    environment: 'DEVELOPMENT',
    attempt: 0,
    enqueuedAt: 1_700_000_000_000,
    availableAt: 1_700_000_000_000,
    maxAttempts: 3,
    actor: 'service:test',
  });
  const args = { jobId: 'job-emit-0001', reason: 'synthetic', actor: 'service:test' };
  await t.mutation(internal.jobQueue.deadLetter, args);
  await t.mutation(internal.jobQueue.deadLetter, args);
}

describe('server-side operational emission', () => {
  it('a dead-lettered job records one event and one contract-valid export', async () => {
    const t = setup();
    await deadLetterJob(t);
    expect((await events(t)).map((e) => e.eventKind)).toEqual(['DEAD_LETTER']);
    const rows = await outbox(t);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatchObject({ status: 'PENDING', tenantId: 'tenant-a' });
    const payload = operationalAlertExportSchema.parse(JSON.parse(row.payloadJson));
    expect(payload.alertKind).toBe('DEAD_LETTER');
    expect(row.payloadDigest).toBe(createHash('sha256').update(row.payloadJson).digest('hex'));
  });

  it('an event posted to /operations/events is exported exactly once', async () => {
    const t = setup();
    const post = () =>
      t.fetch('/operations/events', {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt-cred-0001',
          eventKind: 'CREDENTIAL_EXPIRED',
          environment: 'DEVELOPMENT',
          observedAt: 1_700_000_000_000,
        }),
      });
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(201);
    expect(await outbox(t)).toHaveLength(1);
  });

  it('a durable authorization denial emits AUTHORIZATION_FAILURE once per hour', async () => {
    const t = setup();
    const args = { action: 'product.register', targetType: 'product', targetId: 'prod-0001' };
    await t.mutation(internal.audit.recordDeniedAdministration, args);
    await t.mutation(internal.audit.recordDeniedAdministration, args);
    expect((await events(t)).map((e) => e.eventKind)).toEqual(['AUTHORIZATION_FAILURE']);
    expect(await outbox(t)).toHaveLength(1);
  });

  it('a terminally failed alert export does not enqueue another alert', async () => {
    const t = setup();
    await deadLetterJob(t);
    const call = async (path: string, body: object) => {
      const res = await t.fetch(path, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBeLessThan(300);
    };
    const [row] = await outbox(t);
    const now = Date.now() + 1000;
    await call('/operations/outbox/claim', {
      leaseOwner: 'worker-a',
      serviceId: 'svc-arma-api-hub',
      environment: 'DEVELOPMENT',
      now,
    });
    await call('/operations/outbox/attempt', {
      attemptId: 'att-emit-0001',
      outboxId: row!.outboxId,
      attemptNumber: 1,
      outcome: 'TERMINAL_FAILURE',
      leaseOwner: 'worker-a',
      startedAt: now,
      finishedAt: now,
      now,
    });
    expect((await events(t)).map((e) => e.eventKind).sort()).toEqual([
      'DEAD_LETTER',
      'DELIVERY_FAILURE',
    ]);
    expect(await outbox(t)).toHaveLength(1);
  });

  it('records nothing when the environment is unbound', async () => {
    vi.stubEnv('ARMA_ENVIRONMENT', '');
    const t = setup();
    await t.mutation(internal.audit.recordDeniedAdministration, {
      action: 'product.register',
      targetType: 'product',
      targetId: 'prod-0001',
    });
    expect(await events(t)).toHaveLength(0);
    expect(await outbox(t)).toHaveLength(0);
  });
});
