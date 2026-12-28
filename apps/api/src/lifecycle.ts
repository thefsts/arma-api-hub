// ARMA API Hub — API server shutdown lifecycle.
//
// A signal-triggered shutdown must close the HTTP server exactly once so
// in-flight requests can drain instead of being cut off by an abrupt exit.
// The handler is idempotent: repeated SIGINT/SIGTERM deliveries return the
// same in-flight close promise rather than closing twice.

export interface Closable {
  close(): Promise<unknown>;
}

/**
 * Build an idempotent shutdown handler for a closable server. The returned
 * function resolves once `close()` has settled; a close failure is routed to
 * `onError` and never becomes an unhandled rejection.
 */
export function createShutdownHandler(
  target: Closable,
  onError?: (error: unknown) => void,
): () => Promise<void> {
  let closing: Promise<void> | null = null;
  return () => {
    if (closing !== null) return closing;
    closing = target.close().then(
      () => undefined,
      (error: unknown) => {
        onError?.(error);
      },
    );
    return closing;
  };
}
