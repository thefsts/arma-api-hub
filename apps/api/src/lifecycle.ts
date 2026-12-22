// ARMA API Hub — graceful shutdown lifecycle.
//
// DEF-010: the API entrypoint installed no SIGINT/SIGTERM handler, so a
// termination signal killed the process without draining in-flight requests.
// This handler closes the server exactly once and routes any close failure to
// `onError` instead of producing an unhandled rejection.

export interface Closable {
  close(): Promise<void>;
}

/**
 * Create an idempotent shutdown handler. Repeated signals share the same close
 * promise; the target's `close()` is invoked at most once.
 */
export function createShutdownHandler(
  target: Closable,
  onError?: (error: unknown) => void,
): () => Promise<void> {
  let closing: Promise<void> | null = null;
  return (): Promise<void> => {
    if (closing !== null) return closing;
    closing = (async () => {
      try {
        await target.close();
      } catch (error) {
        onError?.(error);
      }
    })();
    return closing;
  };
}
