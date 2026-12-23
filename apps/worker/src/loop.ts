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

export interface WorkerLoopOptions {
  /** Poll interval in ms. */
  readonly intervalMs: number;
  /** One unit of work. May reject; rejections are routed to `onTickError`. */
  readonly tick: () => Promise<void>;
  /** Called for every failed tick. Must not throw. */
  readonly onTickError: (error: unknown) => void;
  /** Called exactly once after the loop has drained. */
  readonly onStop?: () => void;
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
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<void> | null = null;
  let stopping = false;
  let stopped = false;

  const runTick = (): void => {
    if (stopping || inFlight !== null) return;
    inFlight = options
      .tick()
      .catch((error: unknown) => {
        options.onTickError(error);
      })
      .finally(() => {
        inFlight = null;
      });
  };

  return {
    start(): void {
      if (timer !== null || stopping) return;
      timer = setInterval(runTick, options.intervalMs);
    },
    stop(): Promise<void> {
      if (stopped) return Promise.resolve();
      stopping = true;
      if (timer !== null) {
        clearInterval(timer);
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
      return timer !== null;
    },
    isTickInFlight(): boolean {
      return inFlight !== null;
    },
  };
}
