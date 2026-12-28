// ARMA API Hub — REGIVANTA operational export delivery target (Phase 9, Chat 3).
//
// The Hub is TRANSPORT-ONLY. This target posts an operational export to the
// receiving system's ingestion endpoint and reports what the receiver said. It
// never decides incident lifecycle, escalation policy, remediation or financial
// governance — those belong to REGIVANTA.
//
// OUTCOME CLASSIFICATION (fail safe):
//   * 2xx with a signed acknowledgement   -> DELIVERED (+ acknowledgement)
//   * 2xx without an acknowledgement      -> DELIVERED (delivered, unacknowledged)
//   * 4xx (except 408/409/429)            -> TERMINAL_FAILURE (the receiver
//                                            rejected this export; retrying the
//                                            same payload cannot help)
//   * 408 / 409 / 429 / 5xx / network     -> RETRYABLE_FAILURE or UNCERTAIN.
//     A 5xx or a timeout is UNCERTAIN: the receiver may have applied the export.
//     The retry carries the SAME idempotency key so the receiver deduplicates.
//
// The `idempotency-key` header and the export identity in the body both carry
// the durable `idempotencyKey`, so a retry after a restart cannot create a
// duplicate effect or a duplicate charge.

import type { DeliveryAttemptOutcome } from '@arma/contracts';
import type { SignedAck } from '@arma/observability';
import type { ClaimedOutboxEntry } from './outboxBoundary.js';
import type { OutboxDeliveryReceipt, OutboxDeliveryTarget } from './outboxDriver.js';

export interface RegivantaTargetDeps {
  /** Explicit receiver ingestion endpoint (no default). */
  readonly endpoint: string;
  /** Bearer token for the receiver ingestion endpoint (secret). */
  readonly authToken: string;
  readonly timeoutMs: number;
  /** Stable identity of the receiving system (e.g. REGIVANTA). */
  readonly targetSystemId: string;
  readonly fetchImpl?: typeof fetch;
}

interface RawAcknowledgement {
  readonly ackReference: string;
  readonly acknowledgedBy: string;
  readonly acknowledgedAt: number;
  readonly signedAck: SignedAck;
}

function parseAcknowledgement(value: unknown): RawAcknowledgement | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const ackReference = record['ackReference'];
  const acknowledgedBy = record['acknowledgedBy'];
  const acknowledgedAt = record['acknowledgedAt'];
  const signed = record['signedAck'];
  if (typeof ackReference !== 'string' || ackReference.length === 0) return undefined;
  if (typeof acknowledgedBy !== 'string' || acknowledgedBy.length === 0) return undefined;
  if (typeof acknowledgedAt !== 'number' || !Number.isInteger(acknowledgedAt)) return undefined;
  if (typeof signed !== 'object' || signed === null) return undefined;
  const signedRecord = signed as Record<string, unknown>;
  const replayDigest = signedRecord['replayDigest'];
  const signature = signedRecord['signature'];
  if (typeof replayDigest !== 'string') return undefined;
  if (typeof signature !== 'object' || signature === null) return undefined;
  const sig = signature as Record<string, unknown>;
  if (sig['algorithm'] !== 'HMAC-SHA256') return undefined;
  if (typeof sig['keyId'] !== 'string' || typeof sig['value'] !== 'string') return undefined;
  return {
    ackReference,
    acknowledgedBy,
    acknowledgedAt,
    signedAck: {
      replayDigest,
      signature: {
        algorithm: 'HMAC-SHA256',
        keyId: sig['keyId'] as string,
        value: sig['value'] as string,
      },
    },
  };
}

/**
 * HTTP delivery target for the REGIVANTA oversight ingestion endpoint.
 * Transport-only: it delivers the export envelope and reports the receiver's
 * response. It never interprets the response as a compliance verdict.
 */
export class HttpRegivantaTarget implements OutboxDeliveryTarget {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: RegivantaTargetDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  get targetSystemId(): string {
    return this.deps.targetSystemId;
  }

  async deliver(entry: ClaimedOutboxEntry): Promise<OutboxDeliveryReceipt> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.deps.timeoutMs);
    try {
      const response = await this.fetchImpl(this.deps.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.deps.authToken}`,
          // Receiver-side dedupe: a retry with the same key is one export.
          'idempotency-key': entry.idempotencyKey,
        },
        body: JSON.stringify({
          exportId: entry.exportId,
          outboxId: entry.outboxId,
          eventType: entry.eventType,
          schemaVersion: entry.schemaVersion,
          environment: entry.environment,
          serviceId: entry.serviceId,
          ...(entry.tenantId !== undefined ? { tenantId: entry.tenantId } : {}),
          correlationId: entry.correlationId,
          ...(entry.causationId !== undefined ? { causationId: entry.causationId } : {}),
          idempotencyKey: entry.idempotencyKey,
          payloadJson: entry.payloadJson,
          payloadDigest: entry.payloadDigest,
          complianceClaim: 'NONE',
          certificationClaim: 'NONE',
        }),
        signal: controller.signal,
      });

      if (response.status === 408 || response.status === 409 || response.status === 429) {
        return { outcome: 'RETRYABLE_FAILURE', errorCode: `RECEIVER_HTTP_${response.status}` };
      }
      if (response.status >= 500) {
        // AMBIGUOUS: the receiver may have applied the export before failing.
        return { outcome: 'UNCERTAIN', errorCode: `RECEIVER_HTTP_${response.status}` };
      }
      if (!response.ok) {
        return { outcome: 'TERMINAL_FAILURE', errorCode: `RECEIVER_HTTP_${response.status}` };
      }

      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      const acknowledgement =
        body !== null ? parseAcknowledgement(body['acknowledgement']) : undefined;
      return {
        outcome: 'DELIVERED',
        ...(acknowledgement !== undefined ? { acknowledgement } : {}),
      };
    } catch {
      // Timeout / connection reset: the receiver may have applied the export.
      return { outcome: 'UNCERTAIN', errorCode: 'RECEIVER_TRANSPORT_ERROR' };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Classify a raw HTTP status into a delivery outcome (exported for tests). */
export function deliveryOutcomeForStatus(status: number): DeliveryAttemptOutcome {
  if (status >= 200 && status < 300) return 'DELIVERED';
  if (status === 408 || status === 409 || status === 429) return 'RETRYABLE_FAILURE';
  if (status >= 500) return 'UNCERTAIN';
  return 'TERMINAL_FAILURE';
}
