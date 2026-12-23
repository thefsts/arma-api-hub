// ARMA API Hub — durable job processor.
//
// Processes jobs with retry and dead-letter handling. The processor is a pure
// function of (job, handler) so it can be driven deterministically in tests.

import type { Job, Queue } from './queue.js';
import {
  canAutoRetry,
  computeBackoff,
  isGovernanceHold,
  requiresReconciliation,
  type FailureClass,
} from './retry.js';

export interface JobOutcome {
  readonly ok: boolean;
  readonly failureClass?: FailureClass;
  readonly reason?: string;
  /** The verified receipt id when the governed dispatch confirmed one. */
  readonly receiptId?: string;
}

export type JobHandler<T> = (job: Job<T>) => Promise<JobOutcome>;

export interface ProcessResult {
  readonly status: 'ACKED' | 'RETRIED' | 'DEAD_LETTERED' | 'HELD' | 'HELD_FOR_REVIEW';
  readonly nextAvailableAt?: number;
  /** The verified receipt id when the job was ACKED with a confirmed receipt. */
  readonly receiptId?: string;
}

/**
 * Process a single reserved job. The outcome is classified, never collapsed
 * into retry/terminal:
 *
 *   * ok                     → ACKED.
 *   * CLEAN_RETRYABLE        → RETRIED with backoff (consumes the retry budget);
 *                              DEAD_LETTERED once the budget is exhausted.
 *   * HELD                   → HELD: preserved, no retry budget consumed, no
 *                              ordering information lost, resumable via release.
 *   * AMBIGUOUS              → HELD_FOR_REVIEW: quarantined for reconciliation;
 *                              never blindly retried, never silently discarded.
 *   * TERMINAL               → DEAD_LETTERED.
 */
export async function processJob<T>(
  queue: Queue<T>,
  job: Job<T>,
  handler: JobHandler<T>,
  now: number,
): Promise<ProcessResult> {
  let outcome: JobOutcome;
  try {
    outcome = await handler(job);
  } catch (error: unknown) {
    // A handler that throws is an AMBIGUOUS outcome: the side effect may or
    // may not have happened, so the job is never retried blindly and never
    // silently dropped. It is quarantined for reconciliation, and the
    // reservation is released by the queue transition below.
    outcome = {
      ok: false,
      failureClass: 'AMBIGUOUS',
      reason: error instanceof Error && error.message ? error.message : 'HANDLER_EXCEPTION',
    };
  }

  if (outcome.ok) {
    await queue.ack(job.jobId);
    return {
      status: 'ACKED',
      ...(outcome.receiptId !== undefined ? { receiptId: outcome.receiptId } : {}),
    };
  }

  const failureClass = outcome.failureClass ?? 'TERMINAL';

  // Governance hold: preserve the work. It does NOT consume the retry budget,
  // keeps its job identity and ordering, and can resume after release.
  if (isGovernanceHold(failureClass)) {
    await queue.hold(job, outcome.reason ?? 'HELD');
    return { status: 'HELD' };
  }

  // Ambiguous delivery: a remote side may have accepted. Never retried blindly
  // and never silently dead-lettered — quarantine for reconciliation/review.
  if (requiresReconciliation(failureClass)) {
    await queue.holdForReconciliation(job, outcome.reason ?? 'AMBIGUOUS');
    return { status: 'HELD_FOR_REVIEW' };
  }

  const backoff = computeBackoff(job.attempt);

  if (canAutoRetry(failureClass) && backoff.allowed) {
    const nextAvailableAt = now + (backoff.delayMs ?? 0);
    const retried: Job<T> = {
      ...job,
      attempt: backoff.nextAttempt ?? job.attempt + 1,
      availableAt: nextAvailableAt,
    };
    // Prefer the dedicated, lease-fenced retry transition when the queue
    // supports it; fall back to re-enqueueing the job with the advanced
    // attempt (the durable queue treats a strictly-greater attempt on the same
    // identity as the retry transition, never as a replay).
    if (typeof queue.reschedule === 'function') {
      await queue.reschedule(retried);
    } else {
      // Release the reservation BEFORE re-enqueueing so the job is never both
      // in-flight and ready (which would allow duplicate processing).
      await queue.releaseReservation?.(job.jobId);
      await queue.enqueue(retried);
    }
    return { status: 'RETRIED', nextAvailableAt };
  }

  await queue.deadLetter(job, outcome.reason ?? 'TERMINAL_FAILURE');
  return { status: 'DEAD_LETTERED' };
}
