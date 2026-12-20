// Phase 9 — API Hub -> REGIVANTA durable operational delivery contracts.
//
// These pin the outbox boundary: an export is a durable, redacted, digest-
// addressed transport record with an explicit lifecycle and acknowledgement
// semantics. It never asserts compliance or certification, and it never
// carries a secret or a tenant payload.

import { describe, expect, it } from 'vitest';
import {
  OUTBOX_FORBIDDEN_CLAIM_WORDS,
  deliveryAttemptOutcomeSchema,
  deliveryOutcomeClassSchema,
  operationalDeliveryAttemptSchema,
  operationalExportAckResultSchema,
  operationalExportAckSchema,
  operationalExportEnqueueResultSchema,
  operationalOutboxEntrySchema,
  operationalOutboxStatusSchema,
  regivantaExportSchema,
} from '@arma/contracts';

const payload = JSON.stringify({
  exportId: 'exp_00000001',
  sourceHub: 'ARMA_API_HUB',
  target: 'REGIVANTA',
  eventType: 'apiHub.systemHealthReported',
  schemaVersion: '1.0.0',
  environment: 'DEVELOPMENT',
  correlationId: 'corr-regivanta-0001',
  idempotencyKey: 'idem-regivanta-0001',
  generatedAt: '1700000000000',
  state: 'AVAILABLE',
  reasons: [],
  complianceClaim: 'NONE',
  certificationClaim: 'NONE',
});

const digest = 'a'.repeat(64);

const entry = {
  outboxId: 'outbox_00000001',
  exportId: 'exp_00000001',
  eventType: 'apiHub.systemHealthReported' as const,
  schemaVersion: '1.0.0',
  environment: 'DEVELOPMENT' as const,
  correlationId: 'corr-regivanta-0001',
  idempotencyKey: 'idem-regivanta-0001',
  payloadJson: payload,
  payloadDigest: digest,
  status: 'PENDING' as const,
  attempts: 0,
  maxAttempts: 8,
  createdAt: '1700000000000',
  updatedAt: '1700000000000',
  complianceClaim: 'NONE' as const,
  certificationClaim: 'NONE' as const,
};

describe('REGIVANTA durable delivery contracts', () => {
  it('pins the outbox lifecycle vocabulary', () => {
    expect(operationalOutboxStatusSchema.options).toEqual([
      'PENDING',
      'IN_FLIGHT',
      'DELIVERED',
      'ACKNOWLEDGED',
      'FAILED',
      'ABANDONED',
    ]);
  });

  it('pins the delivery attempt outcome and class vocabularies', () => {
    expect(deliveryAttemptOutcomeSchema.options).toEqual([
      'DELIVERED',
      'RETRYABLE_FAILURE',
      'TERMINAL_FAILURE',
      'UNCERTAIN',
    ]);
    expect(deliveryOutcomeClassSchema.options).toEqual([
      'CLEAN',
      'RETRYABLE',
      'TERMINAL',
      'UNCERTAIN',
    ]);
  });

  it('pins the enqueue and acknowledgement result vocabularies', () => {
    expect(operationalExportEnqueueResultSchema.options).toEqual(['ENQUEUED', 'EXISTING']);
    expect(operationalExportAckResultSchema.options).toEqual([
      'ACKNOWLEDGED',
      'ALREADY_ACKNOWLEDGED',
      'NOT_FOUND',
      'CONFLICT',
    ]);
  });

  it('validates a minimal pending outbox entry', () => {
    expect(operationalOutboxEntrySchema.safeParse(entry).success).toBe(true);
  });

  it('validates an acknowledged outbox entry with lease and ack metadata', () => {
    const parsed = operationalOutboxEntrySchema.safeParse({
      ...entry,
      status: 'ACKNOWLEDGED',
      attempts: 1,
      lastAttemptAt: '1700000001000',
      ackReference: 'regivanta-ack-0001',
      acknowledgedBy: 'regivanta-ingest',
      acknowledgedAt: '1700000002000',
      expiresAt: '1700086400000',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an outbox entry that claims compliance or certification', () => {
    expect(
      operationalOutboxEntrySchema.safeParse({ ...entry, complianceClaim: 'COMPLIANT' }).success,
    ).toBe(false);
    expect(
      operationalOutboxEntrySchema.safeParse({ ...entry, certificationClaim: 'CERTIFIED' }).success,
    ).toBe(false);
  });

  it('rejects an outbox entry with an unknown event type or malformed digest', () => {
    expect(
      operationalOutboxEntrySchema.safeParse({ ...entry, eventType: 'apiHub.incidentOpened' })
        .success,
    ).toBe(false);
    expect(
      operationalOutboxEntrySchema.safeParse({ ...entry, payloadDigest: 'not-a-digest' }).success,
    ).toBe(false);
  });

  it('rejects an outbox entry with an unbounded payload or out-of-range attempts', () => {
    expect(
      operationalOutboxEntrySchema.safeParse({ ...entry, payloadJson: 'x'.repeat(8193) }).success,
    ).toBe(false);
    expect(operationalOutboxEntrySchema.safeParse({ ...entry, maxAttempts: 21 }).success).toBe(
      false,
    );
    expect(operationalOutboxEntrySchema.safeParse({ ...entry, maxAttempts: 0 }).success).toBe(
      false,
    );
    expect(operationalOutboxEntrySchema.safeParse({ ...entry, attempts: -1 }).success).toBe(false);
  });

  it('rejects an outbox entry carrying an unknown field', () => {
    expect(
      operationalOutboxEntrySchema.safeParse({ ...entry, tenantPayload: 'leak' }).success,
    ).toBe(false);
  });

  it('validates a delivery attempt record', () => {
    const parsed = operationalDeliveryAttemptSchema.safeParse({
      attemptId: 'att_00000001',
      outboxId: 'outbox_00000001',
      exportId: 'exp_00000001',
      attemptNumber: 1,
      outcome: 'RETRYABLE_FAILURE',
      errorCode: 'HTTP_503',
      leaseOwner: 'worker-1',
      startedAt: '1700000000000',
      finishedAt: '1700000001000',
      environment: 'DEVELOPMENT',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a delivery attempt with attemptNumber zero or above the bound', () => {
    const base = {
      attemptId: 'att_00000001',
      outboxId: 'outbox_00000001',
      exportId: 'exp_00000001',
      outcome: 'DELIVERED' as const,
      startedAt: '1700000000000',
      finishedAt: '1700000001000',
      environment: 'DEVELOPMENT' as const,
    };
    expect(operationalDeliveryAttemptSchema.safeParse({ ...base, attemptNumber: 0 }).success).toBe(
      false,
    );
    expect(operationalDeliveryAttemptSchema.safeParse({ ...base, attemptNumber: 21 }).success).toBe(
      false,
    );
  });

  it('validates an export acknowledgement', () => {
    const parsed = operationalExportAckSchema.safeParse({
      ackId: 'ack_00000001',
      exportId: 'exp_00000001',
      outboxId: 'outbox_00000001',
      idempotencyKey: 'idem-regivanta-0001',
      acknowledgedBy: 'regivanta-ingest',
      ackReference: 'regivanta-ack-0001',
      acknowledgedAt: '1700000002000',
      environment: 'DEVELOPMENT',
      correlationId: 'corr-regivanta-0001',
      replayDigest: digest,
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an acknowledgement with an empty reference or missing claim literals', () => {
    const base = {
      ackId: 'ack_00000001',
      exportId: 'exp_00000001',
      outboxId: 'outbox_00000001',
      idempotencyKey: 'idem-regivanta-0001',
      acknowledgedBy: 'regivanta-ingest',
      ackReference: 'regivanta-ack-0001',
      acknowledgedAt: '1700000002000',
      environment: 'DEVELOPMENT' as const,
      correlationId: 'corr-regivanta-0001',
      replayDigest: digest,
      complianceClaim: 'NONE' as const,
      certificationClaim: 'NONE' as const,
    };
    expect(operationalExportAckSchema.safeParse({ ...base, ackReference: '' }).success).toBe(false);
    expect(operationalExportAckSchema.safeParse({ ...base, replayDigest: 'zz' }).success).toBe(
      false,
    );
    const { complianceClaim: _c, ...withoutClaim } = base;
    expect(operationalExportAckSchema.safeParse(withoutClaim).success).toBe(false);
  });

  it('discriminates the six oversight export envelopes by eventType', () => {
    const parsed = regivantaExportSchema.safeParse(JSON.parse(payload));
    expect(parsed.success).toBe(true);
    expect(
      regivantaExportSchema.safeParse({ ...JSON.parse(payload), eventType: 'apiHub.other' })
        .success,
    ).toBe(false);
  });

  it('pins the forbidden claim vocabulary used by honesty checks', () => {
    expect([...OUTBOX_FORBIDDEN_CLAIM_WORDS]).toEqual([
      'COMPLIANT',
      'CERTIFIED',
      'SECURE',
      'APPROVED',
      'RELEASED',
      'VERIFIED',
      'HEALTHY',
    ]);
  });
});
