// ARMA API Hub — single-flight worker loop with graceful drain.
//
// DEF-006: the worker previously drove its tick with a bare `setInterval` that
// could overlap two ticks, swallow rejections, and abandon in-flight work on
// shutdown. This loop guarantees:
//
//   * single-flight: a tick never starts while a previous tick is still running;
//   * no unhandled rejections: a tick failure is routed to `onTickError`;
//   * graceful drain: `stop()` clears the timer, awaits any in-flight tick, and
//     is idempotent across repeated signals.

export interface WorkerLoopOptions {
  readonly intervalMs: number;
  readonly tick: () => Promise<void>;
  readonly onTickError?: (error: unknown) => void;
  readonly onStop?: () => void;
}

export interface WorkerLoop {
  start(): void;
  stop(): Promise<void>;
  isRunning(): boolean;
  isTickInFlight(): boolean;
}

export function createWorkerLoop(options: WorkerLoopOptions): WorkerLoop {
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let inFlight: Promise<void> | null = null;

  const runTick = (): void => {
    if (inFlight !== null) return;
    const current = (async () => {
      try {
        await options.tick();
      } catch (error) {
        options.onTickError?.(error);
      }
    })();
    inFlight = current;
    void current.finally(() => {
      if (inFlight === current) inFlight = null;
    });
  };

  return {
    start(): void {
      if (running) return;
      running = true;
      timer = setInterval(runTick, options.intervalMs);
    },
    async stop(): Promise<void> {
      if (running) {
        running = false;
        if (timer !== null) {
          clearInterval(timer);
          timer = null;
        }
        options.onStop?.();
      }
      // Drain any in-flight tick before resolving. Idempotent: repeated calls
      // await the same in-flight promise and never invoke onStop twice.
      if (inFlight !== null) {
        await inFlight;
      }
    },
    isRunning(): boolean {
      return running;
    },
    isTickInFlight(): boolean {
      return inFlight !== null;
    },
  };
}
