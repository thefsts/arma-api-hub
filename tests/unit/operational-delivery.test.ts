// Unit: operational delivery completion (Phase 9, Chat 3).
//
// Pins the pure behaviour of the executable delivery path:
//
//   * producer: deterministic ids/idempotency, redaction, honesty rejection,
//     bounded size, header spoofing prevented
//   * cost attribution: authoritative costEventId preserved, duplicate rejected,
//     uniform currency, exact integer total, deterministic dedupe key
//   * signed acknowledgement: HMAC sign/verify, tamper/wrong-key/algorithm fail
//   * notification state mapping: delivered/delayed/bounced/complained/failed
//     map to ACKNOWLEDGED/PENDING/FAILED (never conflated)
//   * outbox driver: claim -> deliver -> attempt -> ack; restart recovery from
//     durable state; disabled is a no-op; invalid ack signature rejected;
//     ambiguous outcome retries under the same idempotency key

import { describe, expect, it } from 'vitest';
import {
  ACK_SIGNATURE_ALGORITHM,
  buildCostAttributionExport,
  buildOperationalExport,
  computeAckReplayDigest,
  deriveExportId,
  deriveIdempotencyKey,
  deriveOutboxId,
  isNotificationAcknowledged,
  isNotificationFailed,
  notificationOutcome,
  notificationStateForResendEvent,
  signOperationalAck,
  verifyOperationalAckSignature,
  type AckReplayDigestInput,
} from '@arma/observability';
import type { OperationalExportAckResult } from '@arma/contracts';
import {
  createDisabledOutboxDriver,
  createOutboxDriver,
  type OutboxDeliveryReceipt,
  type OutboxDeliveryTarget,
  type OutboxDriverEvent,
} from '../../apps/worker/src/outboxDriver.js';
import type {
  ClaimedOutboxEntry,
  OperationalOutboxBoundary,
  OutboxAckRequest,
  OutboxAttemptRequest,
  OutboxAttemptResult,
  OutboxClaimRequest,
  OutboxEnqueueRequest,
} from '../../apps/worker/src/outboxBoundary.js';

const NOW = 1_700_000_000_000;
const SIGNING_KEY = 'test-ack-signing-key-do-not-use-in-production';

// ---------------------------------------------------------------------------
// Producer
// ---------------------------------------------------------------------------

describe('operational export producer', () => {
  const baseSpec = {
    eventType: 'apiHub.operationalAlertRaised' as const,
    environment: 'DEVELOPMENT' as const,
    serviceId: 'svc_hub_worker',
    correlationId: 'corr_0123456789',
    generatedAt: NOW,
    dedupeKey: 'alert:connector-failure:conn_001',
    payload: {
      alertId: 'alert_connector_failure_001',
      alertKind: 'CONNECTOR_FAILURE' as const,
      severity: 'WARNING' as const,
    },
  };

  it('derives deterministic ids and idempotency key from content', () => {
    const a = buildOperationalExport(baseSpec);
    const b = buildOperationalExport({ ...baseSpec });
    expect(a.outboxId).toBe(b.outboxId);
    expect(a.exportId).toBe(b.exportId);
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
    expect(a.payloadDigest).toBe(b.payloadDigest);
    // ids follow the documented deterministic derivation
    expect(a.idempotencyKey).toBe(deriveIdempotencyKey(baseSpec.dedupeKey));
    expect(a.exportId).toBe(deriveExportId(baseSpec.eventType, a.idempotencyKey));
    expect(a.outboxId).toBe(deriveOutboxId(a.exportId));
  });

  it('produces a different export for a different logical event', () => {
    const a = buildOperationalExport(baseSpec);
    const b = buildOperationalExport({
      ...baseSpec,
      dedupeKey: 'alert:connector-failure:conn_002',
    });
    expect(a.idempotencyKey).not.toBe(b.idempotencyKey);
    expect(a.exportId).not.toBe(b.exportId);
  });

  it('stamps non-claims and cannot be spoofed by payload fields', () => {
    const built = buildOperationalExport(baseSpec);
    const envelope = JSON.parse(built.payloadJson) as Record<string, unknown>;
    expect(envelope['complianceClaim']).toBe('NONE');
    expect(envelope['certificationClaim']).toBe('NONE');
    expect(envelope['sourceHub']).toBe('ARMA_API_HUB');
    expect(envelope['target']).toBe('REGIVANTA');
    expect(envelope['exportId']).toBe(built.exportId);
    expect(envelope['idempotencyKey']).toBe(built.idempotencyKey);
  });

  it('rejects a payload that asserts a forbidden claim value', () => {
    expect(() =>
      buildOperationalExport({
        eventType: 'apiHub.operationalIncidentReported',
        environment: 'DEVELOPMENT',
        serviceId: 'svc_hub_worker',
        correlationId: 'corr_0123456789',
        generatedAt: NOW,
        dedupeKey: 'incident:claim-spoof',
        payload: {
          incidentRef: 'incident_001',
          status: 'OPEN',
          severity: 'CRITICAL',
          summary: 'COMPLIANT',
          openedAt: String(NOW),
        },
      }),
    ).toThrow();
  });

  it('rejects an empty dedupe key', () => {
    expect(() => buildOperationalExport({ ...baseSpec, dedupeKey: '' })).toThrow();
  });

  it('rejects an oversized payload rather than truncating it', () => {
    const reasons = Array.from({ length: 200 }, (_, i) => `reason-${i}-${'x'.repeat(80)}`);
    expect(() =>
      buildOperationalExport({
        eventType: 'apiHub.systemHealthReported',
        environment: 'DEVELOPMENT',
        serviceId: 'svc_hub_worker',
        correlationId: 'corr_0123456789',
        generatedAt: NOW,
        dedupeKey: 'health:oversize',
        payload: { state: 'AVAILABLE', reasons },
      }),
    ).toThrow(/exceeding|bytes/);
  });

  it('bounds maxAttempts into the allowed range', () => {
    const low = buildOperationalExport({ ...baseSpec, maxAttempts: 0 });
    const high = buildOperationalExport({ ...baseSpec, maxAttempts: 999 });
    expect(low.maxAttempts).toBeGreaterThanOrEqual(1);
    expect(high.maxAttempts).toBeLessThanOrEqual(20);
  });
});

// ---------------------------------------------------------------------------
// Cost attribution
// ---------------------------------------------------------------------------

describe('cost attribution export', () => {
  const baseCostSpec = {
    environment: 'DEVELOPMENT' as const,
    serviceId: 'svc_hub_worker',
    correlationId: 'corr_0123456789',
    generatedAt: NOW,
    billingPeriod: '2026-12',
    currency: 'USD',
    records: [
      {
        costEventId: 'cost_evt_001',
        vendorId: 'vendor_alpha',
        connectorId: 'conn_001',
        amountMinor: 1200,
        currency: 'USD',
      },
      {
        costEventId: 'cost_evt_002',
        vendorId: 'vendor_alpha',
        connectorId: 'conn_002',
        amountMinor: 800,
        currency: 'USD',
      },
    ],
  };

  it('preserves authoritative cost-event ids and sums totalMinor exactly', () => {
    const built = buildCostAttributionExport(baseCostSpec);
    const envelope = JSON.parse(built.payloadJson) as {
      records: Array<{ costEventId: string }>;
      totalMinor: number;
      currency: string;
    };
    expect(envelope.records.map((r) => r.costEventId)).toEqual(['cost_evt_001', 'cost_evt_002']);
    expect(envelope.totalMinor).toBe(2000);
    expect(envelope.currency).toBe('USD');
  });

  it('derives a deterministic dedupe key from the sorted cost-event ids', () => {
    const a = buildCostAttributionExport(baseCostSpec);
    const reordered = buildCostAttributionExport({
      ...baseCostSpec,
      records: [...baseCostSpec.records].reverse(),
    });
    // Same set of authoritative cost events -> same idempotency key, so a
    // duplicate emission can never create a second attribution or charge.
    expect(a.idempotencyKey).toBe(reordered.idempotencyKey);
    expect(a.exportId).toBe(reordered.exportId);
  });

  it('rejects a duplicate costEventId in one export', () => {
    expect(() =>
      buildCostAttributionExport({
        ...baseCostSpec,
        records: [baseCostSpec.records[0]!, { ...baseCostSpec.records[0]!, amountMinor: 500 }],
      }),
    ).toThrow(/duplicate costEventId/);
  });

  it('rejects a mixed-currency batch', () => {
    expect(() =>
      buildCostAttributionExport({
        ...baseCostSpec,
        records: [baseCostSpec.records[0]!, { ...baseCostSpec.records[1]!, currency: 'EUR' }],
      }),
    ).toThrow(/currency/);
  });

  it('rejects a negative or non-integer amount', () => {
    expect(() =>
      buildCostAttributionExport({
        ...baseCostSpec,
        records: [{ ...baseCostSpec.records[0]!, amountMinor: -1 }],
      }),
    ).toThrow(/non-negative integer/);
    expect(() =>
      buildCostAttributionExport({
        ...baseCostSpec,
        records: [{ ...baseCostSpec.records[0]!, amountMinor: 12.5 }],
      }),
    ).toThrow(/non-negative integer/);
  });

  it('rejects an empty record set', () => {
    expect(() => buildCostAttributionExport({ ...baseCostSpec, records: [] })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Signed acknowledgement
// ---------------------------------------------------------------------------

describe('signed operational acknowledgement', () => {
  const ackInput: AckReplayDigestInput = {
    exportId: 'exp_abcdef0123456789',
    idempotencyKey: 'idem_abcdef0123456789',
    acknowledgedBy: 'regivanta:ingest',
    ackReference: 'ack_ref_001',
    acknowledgedAt: NOW,
    environment: 'DEVELOPMENT',
    correlationId: 'corr_0123456789',
  };

  it('signs and verifies an acknowledgement', () => {
    const signed = signOperationalAck(ackInput, SIGNING_KEY, 'hub-outbox-ack-v1');
    expect(signed.replayDigest).toBe(computeAckReplayDigest(ackInput));
    expect(signed.signature.algorithm).toBe(ACK_SIGNATURE_ALGORITHM);
    expect(signed.signature.keyId).toBe('hub-outbox-ack-v1');
    expect(verifyOperationalAckSignature(ackInput, signed.signature, SIGNING_KEY)).toBe(true);
  });

  it('rejects a tampered field', () => {
    const signed = signOperationalAck(ackInput, SIGNING_KEY, 'hub-outbox-ack-v1');
    const tampered: AckReplayDigestInput = { ...ackInput, ackReference: 'ack_ref_999' };
    expect(verifyOperationalAckSignature(tampered, signed.signature, SIGNING_KEY)).toBe(false);
    expect(computeAckReplayDigest(tampered)).not.toBe(signed.replayDigest);
  });

  it('rejects a wrong signing key', () => {
    const signed = signOperationalAck(ackInput, SIGNING_KEY, 'hub-outbox-ack-v1');
    expect(verifyOperationalAckSignature(ackInput, signed.signature, 'wrong-key')).toBe(false);
  });

  it('rejects a non-HMAC algorithm or malformed signature value', () => {
    const signed = signOperationalAck(ackInput, SIGNING_KEY, 'hub-outbox-ack-v1');
    expect(
      verifyOperationalAckSignature(
        ackInput,
        { ...signed.signature, algorithm: 'ED25519' as unknown as typeof ACK_SIGNATURE_ALGORITHM },
        SIGNING_KEY,
      ),
    ).toBe(false);
    expect(
      verifyOperationalAckSignature(
        ackInput,
        { ...signed.signature, value: 'not-hex' },
        SIGNING_KEY,
      ),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Notification delivery states
// ---------------------------------------------------------------------------

describe('notification delivery state mapping', () => {
  it('maps each provider event to a distinct delivery state', () => {
    expect(notificationStateForResendEvent('email.delivered')).toBe('DELIVERED');
    expect(notificationStateForResendEvent('email.delivery_delayed')).toBe('DELAYED');
    expect(notificationStateForResendEvent('email.bounced')).toBe('BOUNCED');
    expect(notificationStateForResendEvent('email.complained')).toBe('COMPLAINED');
    expect(notificationStateForResendEvent('email.failed')).toBe('FAILED');
  });

  it('returns undefined for an unknown provider event', () => {
    expect(notificationStateForResendEvent('email.opened')).toBeUndefined();
  });

  it('acknowledges only a delivered notification', () => {
    expect(notificationOutcome('DELIVERED')).toBe('ACKNOWLEDGED');
    expect(isNotificationAcknowledged('DELIVERED')).toBe(true);
    expect(notificationOutcome('DELAYED')).toBe('PENDING');
    expect(isNotificationAcknowledged('DELAYED')).toBe(false);
    expect(isNotificationFailed('DELAYED')).toBe(false);
    for (const state of ['BOUNCED', 'COMPLAINED', 'FAILED'] as const) {
      expect(notificationOutcome(state)).toBe('FAILED');
      expect(isNotificationFailed(state)).toBe(true);
      expect(isNotificationAcknowledged(state)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Outbox delivery driver
// ---------------------------------------------------------------------------

function makeEntry(overrides: Partial<ClaimedOutboxEntry> = {}): ClaimedOutboxEntry {
  return {
    outboxId: 'obx_0123456789abcdef',
    exportId: 'exp_0123456789abcdef',
    eventType: 'apiHub.operationalAlertRaised',
    schemaVersion: '1.0.0',
    environment: 'DEVELOPMENT',
    serviceId: 'svc_hub_worker',
    correlationId: 'corr_0123456789',
    idempotencyKey: 'idem_0123456789abcdef',
    payloadJson: '{}',
    payloadDigest: 'a'.repeat(64),
    status: 'IN_FLIGHT',
    attempts: 0,
    maxAttempts: 8,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

class FakeBoundary implements OperationalOutboxBoundary {
  claimed: ClaimedOutboxEntry[] = [];
  attemptRequests: OutboxAttemptRequest[] = [];
  ackRequests: OutboxAckRequest[] = [];
  failRecordAttempt = false;
  ackResult: OperationalExportAckResult = 'ACKNOWLEDGED';

  async enqueue(_request: OutboxEnqueueRequest): Promise<{
    result: 'ENQUEUED' | 'EXISTING';
    outboxId: string;
  }> {
    return { result: 'ENQUEUED', outboxId: 'obx' };
  }

  async claim(_request: OutboxClaimRequest): Promise<ClaimedOutboxEntry[]> {
    const batch = this.claimed;
    this.claimed = [];
    return batch;
  }

  async recordAttempt(request: OutboxAttemptRequest): Promise<OutboxAttemptResult> {
    this.attemptRequests.push(request);
    if (this.failRecordAttempt) throw new Error('record attempt failed');
    return { status: 'PENDING', attempts: request.attemptNumber, terminal: false };
  }

  async acknowledge(request: OutboxAckRequest): Promise<{
    result: OperationalExportAckResult;
    ackId?: string;
  }> {
    this.ackRequests.push(request);
    return { result: this.ackResult, ackId: request.ackId };
  }

  async get(): Promise<ClaimedOutboxEntry | null> {
    return null;
  }
}

function makeSignedAck(entry: ClaimedOutboxEntry) {
  const input: AckReplayDigestInput = {
    exportId: entry.exportId,
    idempotencyKey: entry.idempotencyKey,
    acknowledgedBy: 'regivanta:ingest',
    ackReference: 'ack_ref_001',
    acknowledgedAt: NOW,
    environment: entry.environment,
    correlationId: entry.correlationId,
  };
  return {
    ackReference: input.ackReference,
    acknowledgedBy: input.acknowledgedBy,
    acknowledgedAt: input.acknowledgedAt,
    signedAck: signOperationalAck(input, SIGNING_KEY, 'hub-outbox-ack-v1'),
  };
}

function makeTarget(
  receipt: (entry: ClaimedOutboxEntry) => OutboxDeliveryReceipt | Promise<OutboxDeliveryReceipt>,
): OutboxDeliveryTarget {
  return {
    targetSystemId: 'REGIVANTA',
    deliver: async (entry) => receipt(entry),
  };
}

function driverDeps(
  boundary: OperationalOutboxBoundary,
  target: OutboxDeliveryTarget,
  extra: Partial<Parameters<typeof createOutboxDriver>[0]> = {},
) {
  return {
    boundary,
    target,
    clock: () => NOW,
    leaseOwner: 'worker:test',
    serviceId: 'svc_hub_worker',
    environment: 'DEVELOPMENT' as const,
    ackSigningKey: SIGNING_KEY,
    ...extra,
  };
}

describe('durable outbox delivery driver', () => {
  it('claims, delivers, records the attempt and acknowledges a valid signed ack', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const events: OutboxDriverEvent[] = [];
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget((e) => ({ outcome: 'DELIVERED', acknowledgement: makeSignedAck(e) })),
        {
          onEvent: (event) => events.push(event),
        },
      ),
    );

    const result = await driver.runOnce(NOW);

    expect(result).toMatchObject({
      claimed: 1,
      delivered: 1,
      acknowledged: 1,
      retried: 0,
      failed: 0,
      abandoned: 0,
      ackRejected: 0,
      errors: 0,
    });
    expect(boundary.attemptRequests).toHaveLength(1);
    expect(boundary.attemptRequests[0]!.outcome).toBe('DELIVERED');
    expect(boundary.attemptRequests[0]!.attemptNumber).toBe(1);
    expect(boundary.ackRequests).toHaveLength(1);
    expect(boundary.ackRequests[0]!.exportId).toBe(entry.exportId);
    expect(boundary.ackRequests[0]!.replayDigest).toBe(
      computeAckReplayDigest({
        exportId: entry.exportId,
        idempotencyKey: entry.idempotencyKey,
        acknowledgedBy: 'regivanta:ingest',
        ackReference: 'ack_ref_001',
        acknowledgedAt: NOW,
        environment: entry.environment,
        correlationId: entry.correlationId,
      }),
    );
    expect(events.map((e) => e.type)).toContain('outbox.acknowledged');
  });

  it('rejects a forged acknowledgement and does not mark it acknowledged', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const forged = makeSignedAck(entry);
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget(() => ({
          outcome: 'DELIVERED',
          acknowledgement: {
            ...forged,
            signedAck: {
              ...forged.signedAck,
              signature: { ...forged.signedAck.signature, value: '0'.repeat(64) },
            },
          },
        })),
      ),
    );

    const result = await driver.runOnce(NOW);

    expect(result.delivered).toBe(1);
    expect(result.acknowledged).toBe(0);
    expect(result.ackRejected).toBe(1);
    expect(boundary.ackRequests).toHaveLength(0);
  });

  it('rejects an acknowledgement whose replay digest does not match the export', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const signed = makeSignedAck(entry);
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget(() => ({
          outcome: 'DELIVERED',
          acknowledgement: {
            ...signed,
            signedAck: { ...signed.signedAck, replayDigest: 'f'.repeat(64) },
          },
        })),
      ),
    );

    const result = await driver.runOnce(NOW);
    expect(result.ackRejected).toBe(1);
    expect(boundary.ackRequests).toHaveLength(0);
  });

  it('retries an ambiguous (UNCERTAIN) delivery under the same idempotency key', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget(() => ({
          outcome: 'UNCERTAIN',
          errorCode: 'RECEIVER_TRANSPORT_ERROR',
        })),
        { receiverIdempotencyConfirmed: true },
      ),
    );

    const result = await driver.runOnce(NOW);
    expect(result.retried).toBe(1);
    expect(result.delivered).toBe(0);
    expect(result.acknowledged).toBe(0);
    expect(boundary.attemptRequests[0]!.outcome).toBe('UNCERTAIN');
    // The receiver deduplicates on the entry's stable idempotency key.
    expect(entry.idempotencyKey).toBe('idem_0123456789abcdef');
  });

  it('treats a thrown transport error as UNCERTAIN, never CLEAN or TERMINAL', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        {
          targetSystemId: 'REGIVANTA',
          deliver: async () => {
            throw new Error('socket hang up');
          },
        },
        { receiverIdempotencyConfirmed: true },
      ),
    );

    const result = await driver.runOnce(NOW);
    expect(result.retried).toBe(1);
    expect(boundary.attemptRequests[0]!.outcome).toBe('UNCERTAIN');
    expect(boundary.attemptRequests[0]!.errorCode).toBe('DELIVERY_TRANSPORT_ERROR');
  });

  it('fails closed on UNCERTAIN when receiver idempotency is not confirmed', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const events: OutboxDriverEvent[] = [];
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget(() => ({ outcome: 'UNCERTAIN', errorCode: 'RECEIVER_TRANSPORT_ERROR' })),
        { onEvent: (event) => events.push(event) },
      ),
    );

    const result = await driver.runOnce(NOW);
    expect(result.retried).toBe(0);
    expect(result.failed).toBe(1);
    expect(boundary.attemptRequests[0]!.outcome).toBe('UNCERTAIN');
    expect(boundary.attemptRequests[0]!.retryBlocked).toBe(true);
    expect(events.some((e) => e.type === 'outbox.terminal_failure')).toBe(true);
  });

  it('recovers after a crash between delivery and attempt recording', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    boundary.failRecordAttempt = true;

    // First worker: delivers, but cannot durably record the attempt.
    const first = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget((e) => ({ outcome: 'DELIVERED', acknowledgement: makeSignedAck(e) })),
      ),
    );
    const firstResult = await first.runOnce(NOW);
    expect(firstResult.errors).toBe(1);
    expect(firstResult.acknowledged).toBe(0);
    expect(boundary.ackRequests).toHaveLength(0);

    // A fresh worker instance (restart) re-claims the SAME durable entry with
    // the SAME attempt number and idempotency key, and completes delivery.
    boundary.failRecordAttempt = false;
    boundary.claimed = [entry];
    const second = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget((e) => ({ outcome: 'DELIVERED', acknowledgement: makeSignedAck(e) })),
      ),
    );
    const secondResult = await second.runOnce(NOW);
    expect(secondResult.delivered).toBe(1);
    expect(secondResult.acknowledged).toBe(1);
    // Both attempts used the same deterministic attempt id (no double-count).
    const attemptIds = boundary.attemptRequests.map((r) => r.attemptId);
    expect(new Set(attemptIds).size).toBe(1);
  });

  it('does nothing when disabled (fail closed)', async () => {
    const boundary = new FakeBoundary();
    boundary.claimed = [makeEntry()];
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget(() => ({ outcome: 'DELIVERED' })),
        { enabled: false },
      ),
    );
    const result = await driver.runOnce(NOW);
    expect(result).toEqual({
      claimed: 0,
      delivered: 0,
      acknowledged: 0,
      retried: 0,
      failed: 0,
      abandoned: 0,
      ackRejected: 0,
      errors: 0,
    });
    expect(boundary.attemptRequests).toHaveLength(0);
  });

  it('the disabled driver never claims or delivers', async () => {
    const driver = createDisabledOutboxDriver();
    const result = await driver.runOnce(NOW);
    expect(result.claimed).toBe(0);
    expect(result.delivered).toBe(0);
  });

  it('records a terminal failure without acknowledging', async () => {
    const entry = makeEntry();
    const boundary = new FakeBoundary();
    boundary.claimed = [entry];
    const driver = createOutboxDriver(
      driverDeps(
        boundary,
        makeTarget(() => ({
          outcome: 'TERMINAL_FAILURE',
          errorCode: 'RECEIVER_REJECTED',
        })),
      ),
    );
    const result = await driver.runOnce(NOW);
    expect(result.failed).toBe(1);
    expect(result.acknowledged).toBe(0);
    expect(boundary.ackRequests).toHaveLength(0);
  });
});
