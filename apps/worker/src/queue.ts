// ARMA API Hub — durable job queue abstraction.
//
// Webhook delivery and durable jobs MUST NOT depend on short-lived frontend
// functions. This module defines the queue contract the worker consumes. The
// in-memory implementation is for local development and tests only; production
// uses a durable broker (see the runtime ADR).

export interface Job<T = unknown> {
  readonly jobId: string;
  readonly type: string;
  readonly payload: T;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly enqueuedAt: number;
  readonly availableAt: number;
  /**
   * DQ-07: the per-reservation lease generation token returned by `reserve`.
   * Presented on every fenced transition so a superseded reservation (even by
   * the same worker identity) cannot mutate the job. Optional: in-memory and
   * legacy jobs carry no generation.
   */
  readonly leaseGeneration?: number;
}

export interface Queue<T = unknown> {
  enqueue(job: Job<T>): Promise<void>;
  /** Reserve the next available job, or null when none is ready. */
  reserve(now: number): Promise<Job<T> | null>;
  /**
   * Schedule a durable retry for a job that failed CLEAN_RETRYABLE.
   *
   * This is the preferred retry transition: on the durable queue it is a
   * dedicated, lease-fenced transition that advances `attempt`, sets
   * `availableAt` to the backoff instant and returns the row to READY (or
   * dead-letters it when the attempt budget is exhausted).
   *
   * Optional so that a queue which only supports `enqueue` still works — the
   * processor falls back to re-enqueueing the job with the advanced attempt.
   */
  reschedule?(job: Job<T>): Promise<void>;
  ack(jobId: string): Promise<void>;
  /** Move a job to the dead-letter queue after exhausting attempts. */
  deadLetter(job: Job<T>, reason: string): Promise<void>;
  /**
   * Hold a job under a governance control (suspension, vendor shutdown,
   * spend-limit throttle/block, connector kill switch, temporary gate failure).
   * The job is preserved — never dead-lettered, never auto-retried — and does
   * NOT consume its retry budget. It can resume via `release` once the control
   * is lifted.
   */
  hold(job: Job<T>, reason: string): Promise<void>;
  /**
   * Quarantine a job whose delivery is AMBIGUOUS (a remote side may have
   * accepted). It is never auto-resumed; it waits for reconciliation/review.
   */
  holdForReconciliation(job: Job<T>, reason: string): Promise<void>;
  /** Resume every governance-held job (available immediately), preserving order. */
  release(now: number): Promise<number>;
  size(): Promise<number>;
}

/** Deterministic in-memory queue for local development and tests. */
export class InMemoryQueue<T = unknown> implements Queue<T> {
  private readonly ready: Job<T>[] = [];
  private readonly inFlight = new Map<string, Job<T>>();
  private readonly dead: { job: Job<T>; reason: string }[] = [];
  private readonly held: { job: Job<T>; reason: string }[] = [];
  private readonly quarantined: { job: Job<T>; reason: string }[] = [];

  async enqueue(job: Job<T>): Promise<void> {
    // DEF-005: enqueue is idempotent on job identity. A duplicate enqueue of a
    // job that is already ready or in flight must not create a second copy that
    // could be executed twice. A strictly-greater attempt on the same identity
    // is the retry transition (the fallback used by queues without a dedicated
    // `reschedule`), not a duplicate: it replaces the reserved/ready copy.
    const inFlight = this.inFlight.get(job.jobId);
    if (inFlight !== undefined) {
      if (job.attempt > inFlight.attempt) {
        this.inFlight.delete(job.jobId);
        this.pushReady(job);
      }
      return;
    }
    const existing = this.ready.find((candidate) => candidate.jobId === job.jobId);
    if (existing !== undefined) {
      if (job.attempt > existing.attempt) {
        this.ready.splice(this.ready.indexOf(existing), 1);
        this.pushReady(job);
      }
      return;
    }
    this.pushReady(job);
  }

  private pushReady(job: Job<T>): void {
    this.ready.push(job);
    this.ready.sort((a, b) => a.availableAt - b.availableAt);
  }

  async reserve(now: number): Promise<Job<T> | null> {
    const index = this.ready.findIndex((job) => job.availableAt <= now);
    if (index === -1) return null;
    const [job] = this.ready.splice(index, 1);
    if (!job) return null;
    this.inFlight.set(job.jobId, job);
    return job;
  }

  async reschedule(job: Job<T>): Promise<void> {
    // The reserved copy is replaced by the retried copy at the backoff instant.
    this.inFlight.delete(job.jobId);
    this.ready.push(job);
    this.ready.sort((a, b) => a.availableAt - b.availableAt);
  }

  async ack(jobId: string): Promise<void> {
    this.inFlight.delete(jobId);
  }

  async deadLetter(job: Job<T>, reason: string): Promise<void> {
    this.inFlight.delete(job.jobId);
    this.dead.push({ job, reason });
  }

  async hold(job: Job<T>, reason: string): Promise<void> {
    this.inFlight.delete(job.jobId);
    this.held.push({ job, reason });
    // Preserve ordering information: held work resumes in original enqueue order.
    this.held.sort((a, b) => a.job.enqueuedAt - b.job.enqueuedAt);
  }

  async holdForReconciliation(job: Job<T>, reason: string): Promise<void> {
    this.inFlight.delete(job.jobId);
    this.quarantined.push({ job, reason });
  }

  async release(now: number): Promise<number> {
    const released = this.held.splice(0, this.held.length);
    for (const { job } of released) {
      this.ready.push({ ...job, availableAt: now });
    }
    // Stable sort keeps the held (enqueue) order for jobs released together.
    this.ready.sort((a, b) => a.availableAt - b.availableAt);
    return released.length;
  }

  async size(): Promise<number> {
    return this.ready.length;
  }

  /** Number of reserved jobs currently in flight (not yet acked/held/dead). */
  inFlightCount(): number {
    return this.inFlight.size;
  }

  deadLetterCount(): number {
    return this.dead.length;
  }

  heldCount(): number {
    return this.held.length;
  }

  reconciliationCount(): number {
    return this.quarantined.length;
  }
}
