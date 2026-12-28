// ARMA API Hub — durable operational outbox delivery driver (Phase 9, Chat 3).
//
// This is the EXECUTABLE runtime path for operational export delivery. It
// closes the loop the earlier phases left open: the outbox tables, the pure
// transition rules and the acknowledgement contract existed, but nothing drove
// them. This driver does:
//
//   claim (durable lease) -> deliver -> record bounded attempt -> acknowledge
//
// DURABILITY: the driver holds NO delivery state in memory. Every transition is
// a durable server call, so a crash at any point leaves the entry in a state the
// next worker can safely resume:
//
//   * crash after claim, before attempt  -> the lease expires and the entry is
//     re-claimed; the attempt count is unchanged, so the retry is the SAME
//     attempt number and the receiver deduplicates on `idempotencyKey`.
//   * crash after delivery, before attempt -> the re-claim re-delivers with the
//     SAME `idempotencyKey`, so the receiver must not apply a second effect.
//   * crash after attempt, before ack    -> the entry stays DELIVERED. It is NOT
//     re-claimed, so the driver does not replay the ack; the receiver must send
//     it again or an operator must reconcile it.
//
// SAFETY: an ambiguous outcome (timeout, connection reset, 5xx) is classified
// UNCERTAIN — never CLEAN and never TERMINAL — so the entry is retried with the
// same idempotency key rather than abandoned or blindly re-applied.
//
// SIGNED ACKNOWLEDGEMENTS: an acknowledgement is only recorded when the
// receiver's detached HMAC-SHA256 signature verifies against the exact export
// identity (exportId + idempotencyKey + acknowledgedBy + ackReference +
// acknowledgedAt + environment + correlationId). A forged or tampered ack is
// rejected and the entry stays DELIVERED (delivered-but-unacknowledged) rather
// than being falsely marked ACKNOWLEDGED.
//
// FAIL CLOSED: when the outbox is disabled (`enabled: false`) the driver claims
// nothing and delivers nothing. Outbound activation is an explicit decision.

import { createHash } from 'node:crypto';
import type { DeliveryAttemptOutcome } from '@arma/contracts';
import {
  computeAckReplayDigest,
  verifyOperationalAckSignature,
  type AckReplayDigestInput,
  type SignedAck,
} from '@arma/observability';
import type {
  ClaimedOutboxEntry,
  OperationalOutboxBoundary,
  OutboxEnvironment,
} from './outboxBoundary.js';

/** Deterministic id helper: `<prefix>_<sha256(...).slice(0,40)>`. */
function derivedId(prefix: string, material: string): string {
  return `${prefix}_${createHash('sha256').update(material).digest('hex').slice(0, 40)}`;
}

/**
 * The acknowledgement the receiving system returns for a delivered export.
 * The signature is detached and verified by the driver before the ack is
 * recorded.
 */
export interface DeliveredAcknowledgement {
  readonly ackReference: string;
  readonly acknowledgedBy: string;
  readonly acknowledgedAt: number;
  readonly signedAck: SignedAck;
}

/** What a delivery target reports back for one export. */
export interface OutboxDeliveryReceipt {
  readonly outcome: DeliveryAttemptOutcome;
  readonly errorCode?: string;
  /** Present only when the receiver acknowledged the export. */
  readonly acknowledgement?: DeliveredAcknowledgement;
}

/**
 * The downstream receiver of an operational export (REGIVANTA oversight).
 * The target is transport-only: it delivers the export and reports what the
 * receiver said. It never decides incident lifecycle or remediation — those
 * belong to REGIVANTA.
 */
export interface OutboxDeliveryTarget {
  /** Stable identity of the receiving system (e.g. `REGIVANTA`). */
  readonly targetSystemId: string;
  deliver(entry: ClaimedOutboxEntry): Promise<OutboxDeliveryReceipt>;
}

export interface OutboxDriverEvent {
  readonly type:
    | 'outbox.claimed'
    | 'outbox.delivered'
    | 'outbox.acknowledged'
    | 'outbox.ack_rejected'
    | 'outbox.retry_scheduled'
    | 'outbox.terminal_failure'
    | 'outbox.abandoned'
    | 'outbox.attempt_record_failed';
  readonly outboxId?: string;
  readonly exportId?: string;
  readonly attempts?: number;
  readonly outcome?: DeliveryAttemptOutcome;
  readonly errorCode?: string;
}

export interface OutboxDriverDeps {
  readonly boundary: OperationalOutboxBoundary;
  readonly target: OutboxDeliveryTarget;
  /** Trusted server clock; never caller-supplied. */
  readonly clock: () => number;
  /** Worker instance identity presented as the outbox lease owner. */
  readonly leaseOwner: string;
  readonly serviceId: string;
  readonly environment: OutboxEnvironment;
  /** Reservation lease duration in ms (bounded server-side). */
  readonly leaseMs?: number;
  /** Max entries claimed per tick. */
  readonly limit?: number;
  /** Shared HMAC key used to verify receiver acknowledgement signatures. */
  readonly ackSigningKey?: string;
  /**
   * Whether the receiver's durable idempotency on `idempotencyKey` has been
   * confirmed. Fail closed: when false (the default), an UNCERTAIN delivery is
   * NOT retried — retrying could double-apply — and the entry is failed closed.
   */
  readonly receiverIdempotencyConfirmed?: boolean;
  /** When false the driver is a no-op (fail closed). Defaults to true. */
  readonly enabled?: boolean;
  /** Bounded observability hook (no secrets, no payloads). */
  readonly onEvent?: (event: OutboxDriverEvent) => void;
}

export interface OutboxDriverTickResult {
  readonly claimed: number;
  readonly delivered: number;
  readonly acknowledged: number;
  readonly retried: number;
  readonly failed: number;
  readonly abandoned: number;
  readonly ackRejected: number;
  readonly errors: number;
}

export interface OutboxDriver {
  /** Claim and process at most one bounded batch. */
  runOnce(now?: number): Promise<OutboxDriverTickResult>;
}

const EMPTY_RESULT: OutboxDriverTickResult = {
  claimed: 0,
  delivered: 0,
  acknowledged: 0,
  retried: 0,
  failed: 0,
  abandoned: 0,
  ackRejected: 0,
  errors: 0,
};

/**
 * Compose the durable outbox delivery driver.
 *
 * The driver is deliberately stateless: every tick re-derives its work from the
 * durable outbox. That is what makes a restart safe — there is nothing to lose.
 */
export function createOutboxDriver(deps: OutboxDriverDeps): OutboxDriver {
  const emit = (event: OutboxDriverEvent): void => {
    deps.onEvent?.(event);
  };

  return {
    async runOnce(nowArg?: number): Promise<OutboxDriverTickResult> {
      // FAIL CLOSED: a disabled driver never claims and never delivers.
      if (deps.enabled === false) return EMPTY_RESULT;

      const now = nowArg ?? deps.clock();
      let entries: ClaimedOutboxEntry[];
      try {
        entries = await deps.boundary.claim({
          serviceId: deps.serviceId,
          environment: deps.environment,
          leaseOwner: deps.leaseOwner,
          now,
          ...(deps.limit !== undefined ? { limit: deps.limit } : {}),
          ...(deps.leaseMs !== undefined ? { leaseMs: deps.leaseMs } : {}),
        });
      } catch {
        // A claim failure is not a delivery failure: nothing was attempted.
        emit({ type: 'outbox.attempt_record_failed', errorCode: 'CLAIM_FAILED' });
        return { ...EMPTY_RESULT, errors: 1 };
      }

      if (entries.length === 0) return EMPTY_RESULT;
      emit({ type: 'outbox.claimed', attempts: entries.length });

      let delivered = 0;
      let acknowledged = 0;
      let retried = 0;
      let failed = 0;
      let abandoned = 0;
      let ackRejected = 0;
      let errors = 0;

      for (const entry of entries) {
        const startedAt = deps.clock();
        const attemptNumber = entry.attempts + 1;
        // Deterministic attempt id: a replayed attempt for the same entry and
        // attempt number is idempotent server-side (no double-count).
        const attemptId = derivedId('att', `${entry.outboxId}:${attemptNumber}`);

        let receipt: OutboxDeliveryReceipt;
        try {
          receipt = await deps.target.deliver(entry);
        } catch {
          // AMBIGUOUS: the request may have been applied. Never CLEAN, never
          // TERMINAL — retry under the same idempotency key.
          receipt = { outcome: 'UNCERTAIN', errorCode: 'DELIVERY_TRANSPORT_ERROR' };
        }

        const finishedAt = deps.clock();

        // Fail closed: an UNCERTAIN outcome is only retried when the receiver's
        // idempotency is confirmed. Otherwise the entry is failed closed.
        const retryBlocked =
          receipt.outcome === 'UNCERTAIN' && deps.receiverIdempotencyConfirmed !== true;

        let attemptResult;
        try {
          attemptResult = await deps.boundary.recordAttempt({
            attemptId,
            outboxId: entry.outboxId,
            attemptNumber,
            outcome: receipt.outcome,
            ...(receipt.errorCode !== undefined ? { errorCode: receipt.errorCode } : {}),
            ...(retryBlocked ? { retryBlocked: true } : {}),
            leaseOwner: deps.leaseOwner,
            startedAt,
            finishedAt,
          });
        } catch {
          // The attempt could not be durably recorded. Do NOT acknowledge: the
          // entry stays leased and the lease expiry will recover it.
          errors += 1;
          emit({
            type: 'outbox.attempt_record_failed',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            attempts: attemptNumber,
            outcome: receipt.outcome,
          });
          continue;
        }

        if (receipt.outcome === 'DELIVERED') delivered += 1;
        else if (receipt.outcome === 'TERMINAL_FAILURE' || retryBlocked) failed += 1;
        else if (attemptResult.terminal) abandoned += 1;
        else retried += 1;

        if (receipt.outcome === 'TERMINAL_FAILURE') {
          emit({
            type: 'outbox.terminal_failure',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            attempts: attemptResult.attempts,
            outcome: receipt.outcome,
            ...(receipt.errorCode !== undefined ? { errorCode: receipt.errorCode } : {}),
          });
          continue;
        }
        if (retryBlocked) {
          emit({
            type: 'outbox.terminal_failure',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            attempts: attemptResult.attempts,
            outcome: receipt.outcome,
            errorCode: 'UNCERTAIN_RETRY_BLOCKED_RECEIVER_IDEMPOTENCY_UNCONFIRMED',
          });
          continue;
        }
        if (attemptResult.terminal) {
          emit({
            type: 'outbox.abandoned',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            attempts: attemptResult.attempts,
            outcome: receipt.outcome,
          });
          continue;
        }
        if (receipt.outcome !== 'DELIVERED') {
          emit({
            type: 'outbox.retry_scheduled',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            attempts: attemptResult.attempts,
            outcome: receipt.outcome,
            ...(receipt.errorCode !== undefined ? { errorCode: receipt.errorCode } : {}),
          });
          continue;
        }

        emit({
          type: 'outbox.delivered',
          outboxId: entry.outboxId,
          exportId: entry.exportId,
          attempts: attemptResult.attempts,
          outcome: receipt.outcome,
        });

        // --- signed acknowledgement -------------------------------------
        const ack = receipt.acknowledgement;
        if (ack === undefined) continue;

        const ackInput: AckReplayDigestInput = {
          exportId: entry.exportId,
          idempotencyKey: entry.idempotencyKey,
          acknowledgedBy: ack.acknowledgedBy,
          ackReference: ack.ackReference,
          acknowledgedAt: ack.acknowledgedAt,
          environment: entry.environment,
          correlationId: entry.correlationId,
        };

        // Verify the detached signature before recording anything. Fail closed.
        const verified =
          deps.ackSigningKey !== undefined &&
          deps.ackSigningKey.length > 0 &&
          verifyOperationalAckSignature(ackInput, ack.signedAck.signature, deps.ackSigningKey);
        const digestMatches = ack.signedAck.replayDigest === computeAckReplayDigest(ackInput);

        if (!verified || !digestMatches) {
          ackRejected += 1;
          emit({
            type: 'outbox.ack_rejected',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            errorCode: verified ? 'ACK_DIGEST_MISMATCH' : 'ACK_SIGNATURE_INVALID',
          });
          continue;
        }

        try {
          const ackResult = await deps.boundary.acknowledge({
            ackId: derivedId('ack', entry.exportId),
            exportId: entry.exportId,
            idempotencyKey: entry.idempotencyKey,
            acknowledgedBy: ack.acknowledgedBy,
            ackReference: ack.ackReference,
            acknowledgedAt: ack.acknowledgedAt,
            environment: entry.environment,
            correlationId: entry.correlationId,
            replayDigest: ack.signedAck.replayDigest,
            signature: ack.signedAck.signature,
          });
          if (ackResult.result === 'ACKNOWLEDGED' || ackResult.result === 'ALREADY_ACKNOWLEDGED') {
            acknowledged += 1;
            emit({
              type: 'outbox.acknowledged',
              outboxId: entry.outboxId,
              exportId: entry.exportId,
              attempts: attemptResult.attempts,
            });
          } else {
            ackRejected += 1;
            emit({
              type: 'outbox.ack_rejected',
              outboxId: entry.outboxId,
              exportId: entry.exportId,
              errorCode: `ACK_${ackResult.result}`,
            });
          }
        } catch {
          errors += 1;
          emit({
            type: 'outbox.attempt_record_failed',
            outboxId: entry.outboxId,
            exportId: entry.exportId,
            errorCode: 'ACK_RECORD_FAILED',
          });
        }
      }

      return {
        claimed: entries.length,
        delivered,
        acknowledged,
        retried,
        failed,
        abandoned,
        ackRejected,
        errors,
      };
    },
  };
}

/**
 * A driver that never delivers. Used when the outbox is not explicitly enabled
 * so the runtime wiring is present but outbound activation stays disabled.
 */
export function createDisabledOutboxDriver(): OutboxDriver {
  return {
    async runOnce(): Promise<OutboxDriverTickResult> {
      return EMPTY_RESULT;
    },
  };
}
