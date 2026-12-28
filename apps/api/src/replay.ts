// ARMA API Hub — anti-replay nonce guard for the service-facing API.
//
// The threat model requires that a captured, validly-signed request cannot be
// replayed inside the clock-skew window: each nonce is consumed at most once
// per service scope. This module is the in-process guard used by the API
// application. Production replaces it with a durable, unique-indexed store
// behind the same interface (see docs/architecture/RUNTIME-ARCHITECTURE.md).
//
// The guard is BOUNDED: expired entries are evicted and the map never grows
// past `maxEntries`, so a flood of unique nonces cannot exhaust memory.

import { NONCE_VALIDITY_WINDOW_MS } from '@arma/crypto';

export interface ReplayGuard {
  /** Atomically check-and-consume a nonce. Returns false when replayed. */
  consume(scope: string, nonce: string): boolean;
  size(): number;
}

export interface InMemoryReplayGuardOptions {
  /** Nonce validity window in ms. Defaults to the shared nonce window. */
  readonly windowMs?: number;
  /** Hard cap on retained nonces. Defaults to 10,000. */
  readonly maxEntries?: number;
  /** Injectable clock for deterministic tests. */
  readonly now?: () => number;
}

export class InMemoryReplayGuard implements ReplayGuard {
  private readonly seen = new Map<string, number>();
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: InMemoryReplayGuardOptions = {}) {
    this.windowMs = options.windowMs ?? NONCE_VALIDITY_WINDOW_MS;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  consume(scope: string, nonce: string): boolean {
    const t = this.now();
    const key = `${scope}:${nonce}`;
    const expiresAt = this.seen.get(key);
    if (expiresAt !== undefined && expiresAt > t) return false;

    this.seen.delete(key);
    this.seen.set(key, t + this.windowMs);
    if (this.seen.size > this.maxEntries) this.evict(t);
    return true;
  }

  size(): number {
    return this.seen.size;
  }

  /** Drop expired entries, then the oldest insertions, until under the cap. */
  private evict(t: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= t) this.seen.delete(key);
    }
    while (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next();
      if (oldest.done === true) break;
      this.seen.delete(oldest.value);
    }
  }
}
