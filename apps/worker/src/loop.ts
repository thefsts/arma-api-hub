// ARMA API Hub — durable worker poll loop.
//
// The loop is a small, deterministic state machine so it can be unit tested
// without real timers or a running process. Guarantees:
//
//   * SINGLE-FLIGHT: a tick that has not settled blocks the next scheduled
//     tick, so a slow tick can never overlap a second one and reserve the same
//     job twice.
//   * NO UNHANDLED REJECTIONS: a tick failure is reported through
//     `onTickError` and never escapes as an unhandled promise rejection that
//     would terminate the worker.
//   * GRACEFUL DRAIN: `stop()` stops scheduling and resolves only after the
//     in-flight tick (if any) has settled. `stop()` is idempotent.
//   * BOUNDED JITTER (PR #22 R1): an optional `jitterMs` adds a bounded random
//     delay to each scheduled tick so multiple worker instances do not claim
//     in lockstep. The jitter is re-drawn per tick and never exceeds `jitterMs`.
//   * RE-ENTRANT SAFE: the next tick is scheduled only after the previous tick
//     settles, so a slow tick cannot pile up timers.

export interface WorkerLoopOptions {
  /** Poll interval in ms. */
  readonly intervalMs: number;
  /** One unit of work. May reject; rejections are routed to `onTickError`. */
  readonly tick: () => Promise<void>;
  /** Called for every failed tick. Must not throw. */
  readonly onTickError: (error: unknown) => void;
  /** Called exactly once after the loop has drained. */
  readonly onStop?: () => void;
  /** Upper bound on per-tick jitter in ms. Defaults to 0 (no jitter). */
  readonly jitterMs?: number;
  /** Random source in [0, 1). Injectable so tests are deterministic. */
  readonly random?: () => number;
}

export interface WorkerLoop {
  /** Begin scheduling ticks. Idempotent. */
  start(): void;
  /** Stop scheduling and resolve once the in-flight tick has settled. */
  stop(): Promise<void>;
  /** True while the loop is scheduling ticks. */
  isRunning(): boolean;
  /** True while a tick is in flight. */
  isTickInFlight(): boolean;
}

export function createWorkerLoop(options: WorkerLoopOptions): WorkerLoop {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let started = false;
  let stopping = false;
  let stopped = false;

  const jitterMs = Math.max(0, Math.trunc(options.jitterMs ?? 0));
  const random = options.random ?? Math.random;

  const nextDelay = (): number => {
    if (jitterMs === 0) return options.intervalMs;
    const draw = Math.min(Math.max(random(), 0), 1);
    return options.intervalMs + Math.floor(draw * jitterMs);
  };

  function scheduleNext(): void {
    if (stopping || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      runTick();
    }, nextDelay());
  }

  function runTick(): void {
    if (stopping || inFlight !== null) return;
    inFlight = options
      .tick()
      .catch((error: unknown) => {
        options.onTickError(error);
      })
      .finally(() => {
        inFlight = null;
        // Schedule the next tick only after this one settles (re-entrant safe).
        if (!stopping) scheduleNext();
      });
  }

  return {
    start(): void {
      if (started || stopping) return;
      started = true;
      scheduleNext();
    },
    stop(): Promise<void> {
      if (stopped) return Promise.resolve();
      stopping = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      const drain = inFlight ?? Promise.resolve();
      return drain.finally(() => {
        if (stopped) return;
        stopped = true;
        options.onStop?.();
      });
    },
    isRunning(): boolean {
      return started && !stopping;
    },
    isTickInFlight(): boolean {
      return inFlight !== null;
    },
  };
}
