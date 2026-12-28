// Convex authoritative scheduler tests (Phase 9, Chat 1).
//
// These prove the system-context maintenance mutations invoked by the single
// scheduler in `convex/crons.ts`: capability-grant expiry, bounded retention
// sweeps, outbox retention (terminal-only), idempotent SLO/metrics rollups and
// the component-health snapshot. Each entry point delegates to the shared cores
// in `convex/lib/maintenance.ts`, so the scheduled path and the operator path
// share ONE implementation.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import { setup } from './helpers.js';

const WINDOW_MS = 5 * 60 * 1000;

/** The trailing aligned 5-minute bucket the scheduler will aggregate. */
function currentBucket(): { windowStart: number; windowEnd: number } {
  const windowEnd = Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS;
  return { windowStart: windowEnd - WINDOW_MS, windowEnd };
}

function observation(
  id: string,
  observedAt: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    observationId: id,
    observedAt,
    kind: 'REQUEST',
    traceId: `trace-${id}`,
    environment: 'DEVELOPMENT',
    outcome: 'ALLOWED',
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    ...overrides,
  };
}

function jobRow(
  jobId: string,
  status: 'HELD' | 'DEAD_LETTERED' | 'QUARANTINED' | 'QUEUED',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    jobId,
    type: 'governed.request',
    payloadJson: '{}',
    attempt: 0,
    maxAttempts: 3,
    enqueuedAt: 1_700_000_000_000,
    availableAt: 1_700_000_000_000,
    status,
    tenantId: 'ten_a',
    environment: 'DEVELOPMENT',
    leaseRecoveries: 0,
    updatedAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

const ORIGINAL_ENV = process.env.ARMA_ENVIRONMENT;
const ORIGINAL_SERVICE = process.env.ARMA_OUTBOX_SERVICE_ID;

beforeEach(() => {
  delete process.env.ARMA_ENVIRONMENT;
  delete process.env.ARMA_OUTBOX_SERVICE_ID;
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.ARMA_ENVIRONMENT;
  else process.env.ARMA_ENVIRONMENT = ORIGINAL_ENV;
  if (ORIGINAL_SERVICE === undefined) delete process.env.ARMA_OUTBOX_SERVICE_ID;
  else process.env.ARMA_OUTBOX_SERVICE_ID = ORIGINAL_SERVICE;
});

describe('scheduler.runGrantExpiry', () => {
  it('expires only ACTIVE grants past their expiresAt', async () => {
    const t = setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert('capabilityGrants', {
        serviceId: 'svc-a',
        capability: 'events.send',
        scope: 'tenant:ten_a',
        status: 'ACTIVE',
        grantedAt: now - 10_000,
        grantedBy: 'test',
        expiresAt: now - 1_000,
      });
      await ctx.db.insert('capabilityGrants', {
        serviceId: 'svc-a',
        capability: 'events.receive',
        scope: 'tenant:ten_a',
        status: 'ACTIVE',
        grantedAt: now - 10_000,
        grantedBy: 'test',
        expiresAt: now + 1_000_000,
      });
    });

    const result = await t.mutation(internal.scheduler.runGrantExpiry, {});
    expect(result.expired).toBe(1);

    const grants = await t.run(async (ctx) => ctx.db.query('capabilityGrants').take(10));
    const expired = grants.find((g) => g.capability === 'events.send');
    const stillActive = grants.find((g) => g.capability === 'events.receive');
    expect(expired?.status).toBe('EXPIRED');
    expect(stillActive?.status).toBe('ACTIVE');
  });
});

describe('scheduler.runRetentionSweep', () => {
  it('purges expired rows and keeps rows still within retention', async () => {
    const t = setup();
    const now = Date.now();
    const past = now - 10_000;
    const future = now + 1_000_000;
    await t.run(async (ctx) => {
      await ctx.db.insert(
        'transportObservations',
        observation('obs-expired', past, { expiresAt: past }),
      );
      await ctx.db.insert(
        'transportObservations',
        observation('obs-live', past, { expiresAt: future }),
      );
      await ctx.db.insert('transportObservations', observation('obs-no-expiry', past));

      await ctx.db.insert('operationalEvents', {
        eventId: 'evt-expired',
        eventKind: 'SERVICE_DEGRADED',
        category: 'SERVICE',
        severity: 'WARNING',
        environment: 'DEVELOPMENT',
        observedAt: past,
        expiresAt: past,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
      await ctx.db.insert('operationalEvents', {
        eventId: 'evt-live',
        eventKind: 'SERVICE_DEGRADED',
        category: 'SERVICE',
        severity: 'WARNING',
        environment: 'DEVELOPMENT',
        observedAt: past,
        expiresAt: future,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });

      await ctx.db.insert('idempotencyRecords', {
        idempotencyKey: 'idem-expired',
        serviceId: 'svc-a',
        requestHash: 'hash',
        status: 'FRESH',
        createdAt: past,
        expiresAt: past,
      });
      await ctx.db.insert('nonceRecords', {
        nonce: 'nonce-expired',
        serviceId: 'svc-a',
        keyId: 'key-1',
        seenAt: past,
        expiresAt: past,
      });
      await ctx.db.insert('nonceRecords', {
        nonce: 'nonce-live',
        serviceId: 'svc-a',
        keyId: 'key-1',
        seenAt: past,
        expiresAt: future,
      });

      await ctx.db.insert('resendWebhookEvents', {
        eventId: 'resend-expired',
        provider: 'RESEND',
        providerSourceId: 'src-1',
        providerEventId: 'evt-1',
        providerMessageId: 'msg-1',
        payloadHash: 'hash',
        eventType: 'email.delivered',
        systemId: 'QUALIVANTA',
        scope: 'TENANT',
        environment: 'DEVELOPMENT',
        serviceId: 'svc-a',
        ownershipId: 'own-1',
        correlationId: 'corr-1',
        idempotencyKey: 'idem-resend-1',
        occurredAt: past,
        receivedAt: past,
        normalizedJson: '{}',
        status: 'ACCEPTED',
        forwardStatus: 'NOT_ENQUEUED',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
        expiresAt: past,
      });
      await ctx.db.insert('resendWebhookQuarantine', {
        quarantineId: 'quar-expired',
        provider: 'RESEND',
        providerSourceId: 'src-1',
        providerEventId: 'evt-2',
        providerMessageId: 'msg-2',
        payloadHash: 'hash',
        eventType: 'email.delivered',
        senderDomain: 'example.test',
        occurredAt: past,
        receivedAt: past,
        environment: 'DEVELOPMENT',
        reason: 'UNKNOWN_PROVIDER_MESSAGE',
        status: 'HELD',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
        expiresAt: past,
      });
    });

    const result = await t.mutation(internal.scheduler.runRetentionSweep, {});
    expect(result.observations).toBe(1);
    expect(result.operationalEvents).toBe(1);
    expect(result.idempotency).toBe(1);
    expect(result.nonces).toBe(1);
    expect(result.resendEvents).toBe(1);
    expect(result.resendQuarantine).toBe(1);

    const remaining = await t.run(async (ctx) => ({
      observations: await ctx.db.query('transportObservations').take(10),
      events: await ctx.db.query('operationalEvents').take(10),
      nonces: await ctx.db.query('nonceRecords').take(10),
    }));
    expect(remaining.observations.map((o) => o.observationId).sort()).toEqual([
      'obs-live',
      'obs-no-expiry',
    ]);
    expect(remaining.events.map((e) => e.eventId)).toEqual(['evt-live']);
    expect(remaining.nonces.map((n) => n.nonce)).toEqual(['nonce-live']);
  });
});

describe('scheduler.runOutboxRetention', () => {
  it('skips with ENVIRONMENT_UNSET when ARMA_ENVIRONMENT is not configured', async () => {
    const t = setup();
    const result = await t.mutation(internal.scheduler.runOutboxRetention, {});
    expect(result).toEqual({
      purged: 0,
      purgedAttempts: 0,
      purgedAcks: 0,
      skipped: 'ENVIRONMENT_UNSET',
    });
  });

  it('purges only expired TERMINAL entries for the Hub service and environment', async () => {
    process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
    process.env.ARMA_OUTBOX_SERVICE_ID = 'svc-arma-api-hub';
    const t = setup();
    const now = Date.now();
    const past = now - 10_000;

    const base = {
      eventType: 'apiHub.operationalAlertRaised',
      schemaVersion: '1.0.0',
      environment: 'DEVELOPMENT',
      serviceId: 'svc-arma-api-hub',
      correlationId: 'corr-1',
      payloadJson: '{}',
      payloadDigest: 'digest',
      attempts: 1,
      maxAttempts: 8,
      createdAt: past,
      updatedAt: past,
      expiresAt: past,
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    };

    await t.run(async (ctx) => {
      await ctx.db.insert('operationalOutbox', {
        ...base,
        outboxId: 'obx-ack',
        exportId: 'exp-ack',
        idempotencyKey: 'idem-ack',
        status: 'ACKNOWLEDGED',
      });
      await ctx.db.insert('operationalOutboxAttempts', {
        attemptId: 'att-ack-1',
        outboxId: 'obx-ack',
        exportId: 'exp-ack',
        attemptNumber: 1,
        outcome: 'DELIVERED',
        startedAt: past,
        finishedAt: past,
        environment: 'DEVELOPMENT',
      });
      await ctx.db.insert('operationalExportAcks', {
        ackId: 'ack-1',
        exportId: 'exp-ack',
        outboxId: 'obx-ack',
        idempotencyKey: 'idem-ack',
        acknowledgedBy: 'REGIVANTA',
        ackReference: 'ref-1',
        acknowledgedAt: past,
        environment: 'DEVELOPMENT',
        correlationId: 'corr-1',
        replayDigest: 'digest',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
      // Non-terminal entry: must survive retention so restart recovery can deliver it.
      await ctx.db.insert('operationalOutbox', {
        ...base,
        outboxId: 'obx-pending',
        exportId: 'exp-pending',
        idempotencyKey: 'idem-pending',
        status: 'PENDING',
      });
      // Terminal entry for a different service: must not be purged.
      await ctx.db.insert('operationalOutbox', {
        ...base,
        outboxId: 'obx-other-service',
        exportId: 'exp-other-service',
        idempotencyKey: 'idem-other-service',
        serviceId: 'svc-other',
        status: 'ACKNOWLEDGED',
      });
    });

    const result = await t.mutation(internal.scheduler.runOutboxRetention, {});
    expect(result).toEqual({ purged: 1, purgedAttempts: 1, purgedAcks: 1 });

    const remaining = await t.run(async (ctx) => ({
      outbox: await ctx.db.query('operationalOutbox').take(10),
      attempts: await ctx.db.query('operationalOutboxAttempts').take(10),
      acks: await ctx.db.query('operationalExportAcks').take(10),
    }));
    expect(remaining.outbox.map((o) => o.outboxId).sort()).toEqual([
      'obx-other-service',
      'obx-pending',
    ]);
    expect(remaining.attempts).toHaveLength(0);
    expect(remaining.acks).toHaveLength(0);
  });
});

describe('scheduler.runSloRollup', () => {
  it('skips with ENVIRONMENT_UNSET when ARMA_ENVIRONMENT is not configured', async () => {
    const t = setup();
    const result = await t.mutation(internal.scheduler.runSloRollup, {});
    expect(result.created).toBe(false);
    expect(result.skipped).toBe('ENVIRONMENT_UNSET');
  });

  it('aggregates the trailing aligned window and is idempotent per window', async () => {
    process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
    const t = setup();
    const { windowStart, windowEnd } = currentBucket();
    const observedAt = windowEnd - 1_000;

    await t.run(async (ctx) => {
      await ctx.db.insert('transportObservations', observation('o1', observedAt));
      await ctx.db.insert('transportObservations', observation('o2', observedAt));
      await ctx.db.insert(
        'transportObservations',
        observation('o3', observedAt, {
          kind: 'FAILURE',
          outcome: 'FAILED',
          failureClass: 'TERMINAL',
          latencyMs: 500,
        }),
      );
      // Outside the trailing window: must not be aggregated.
      await ctx.db.insert(
        'transportObservations',
        observation('o-old', windowStart - 60_000, { outcome: 'FAILED' }),
      );
    });

    const first = await t.mutation(internal.scheduler.runSloRollup, {});
    expect(first.created).toBe(true);
    expect(first.windowId).toBe(`slo_DEVELOPMENT_${windowStart}`);
    expect(first.totalRequests).toBe(3);

    const second = await t.mutation(internal.scheduler.runSloRollup, {});
    expect(second.created).toBe(false);
    expect(second.windowId).toBe(first.windowId);

    const rows = await t.run(async (ctx) => ctx.db.query('sloWindows').take(10));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetClass).toBe('INTERNAL_OPERATIONAL_TARGET');
    expect(rows[0]?.complianceClaim).toBe('NONE');
    expect(rows[0]?.totalRequests).toBe(3);
    expect(rows[0]?.deadLetterRate).toBeCloseTo(1 / 3, 5);
    expect(rows[0]?.breaches).toContain('DEAD_LETTER_RATE_ABOVE_INTERNAL_TARGET');
  });
});

describe('scheduler.runOperationalMetricsRollup', () => {
  it('skips with ENVIRONMENT_UNSET when ARMA_ENVIRONMENT is not configured', async () => {
    const t = setup();
    const result = await t.mutation(internal.scheduler.runOperationalMetricsRollup, {});
    expect(result.created).toBe(false);
    expect(result.skipped).toBe('ENVIRONMENT_UNSET');
  });

  it('records queue-derived counts, breaches and is idempotent per window', async () => {
    process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
    const t = setup();
    const { windowStart, windowEnd } = currentBucket();
    const observedAt = windowEnd - 1_000;

    await t.run(async (ctx) => {
      await ctx.db.insert(
        'transportObservations',
        observation('m1', observedAt, { latencyMs: 10 }),
      );
      await ctx.db.insert(
        'transportObservations',
        observation('m2', observedAt, { kind: 'RETRY', outcome: 'ALLOWED', latencyMs: 20 }),
      );
      await ctx.db.insert('jobQueue', jobRow('job-dead', 'DEAD_LETTERED'));
    });

    const first = await t.mutation(internal.scheduler.runOperationalMetricsRollup, {});
    expect(first.created).toBe(true);
    expect(first.windowId).toBe(`metrics_DEVELOPMENT_${windowStart}`);

    const second = await t.mutation(internal.scheduler.runOperationalMetricsRollup, {});
    expect(second.created).toBe(false);

    const rows = await t.run(async (ctx) => ctx.db.query('operationalMetricsWindows').take(10));
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.targetClass).toBe('INTERNAL_OPERATIONAL_TARGET');
    expect(row?.complianceClaim).toBe('NONE');
    expect(row?.throughputRequests).toBe(2);
    expect(row?.retries).toBe(1);
    expect(row?.deadLettered).toBe(1);
    expect(row?.breaches).toContain('RETRY_RATE_ABOVE_INTERNAL_TARGET');
    expect(row?.breaches).toContain('DEAD_LETTER_RATE_ABOVE_INTERNAL_TARGET');
  });
});

describe('scheduler.runHealthSnapshot', () => {
  it('skips with ENVIRONMENT_UNSET when ARMA_ENVIRONMENT is not configured', async () => {
    const t = setup();
    const result = await t.mutation(internal.scheduler.runHealthSnapshot, {});
    expect(result.created).toBe(false);
    expect(result.skipped).toBe('ENVIRONMENT_UNSET');
  });

  it('reports AVAILABLE when the queue is clean and DEGRADED when it is not', async () => {
    process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
    const t = setup();
    const { windowStart } = currentBucket();

    const clean = await t.mutation(internal.scheduler.runHealthSnapshot, {});
    expect(clean.created).toBe(true);
    expect(clean.state).toBe('AVAILABLE');
    expect(clean.snapshotId).toBe(`health_queue_DEVELOPMENT_${windowStart}`);

    // A re-run of the same aligned window is a no-op.
    const rerun = await t.mutation(internal.scheduler.runHealthSnapshot, {});
    expect(rerun.created).toBe(false);

    const rows = await t.run(async (ctx) => ctx.db.query('componentHealthSnapshots').take(10));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('AVAILABLE');
    expect(rows[0]?.componentKind).toBe('QUEUE');
    expect(rows[0]?.mandatory).toBe(true);
  });

  it('degrades the QUEUE component and emits an operational event on dead letters', async () => {
    process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
    const t = setup();
    await t.run(async (ctx) => {
      await ctx.db.insert('jobQueue', jobRow('job-dead', 'DEAD_LETTERED'));
    });

    const result = await t.mutation(internal.scheduler.runHealthSnapshot, {});
    expect(result.state).toBe('DEGRADED');
    expect(result.created).toBe(true);

    const rows = await t.run(async (ctx) => ctx.db.query('componentHealthSnapshots').take(10));
    expect(rows[0]?.state).toBe('DEGRADED');
    expect(rows[0]?.reason).toBe('queue:attention');

    const events = await t.run(async (ctx) => ctx.db.query('operationalEvents').take(10));
    expect(events.some((e) => e.eventKind === 'SERVICE_DEGRADED')).toBe(true);
  });
});
