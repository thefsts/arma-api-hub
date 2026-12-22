// ARMA API Hub — database contracts.
//
// Declares the persistence surface the control plane requires. Phase 0 defines
// the repository interfaces and the tables the runtime will need; it does NOT
// select or provision a production database. See the runtime ADR for the
// database requirements and tradeoffs.

import type { EventEnvelope, ServiceRecord, SignedReceipt } from '@arma/contracts';

/** Logical tables the control plane requires. */
export const REQUIRED_TABLES = [
  'services',
  'products',
  'capabilities',
  'connections',
  'contract_versions',
  'credentials',
  'events',
  'event_streams',
  'webhook_deliveries',
  'receipts',
  'idempotency_keys',
  'nonce_registry',
  'dead_letters',
  'connector_health',
  'kill_switches',
  'audit_events',
] as const;

export type RequiredTable = (typeof REQUIRED_TABLES)[number];

/** A transactional unit of work. Implementations must be all-or-nothing. */
export interface Transaction {
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

export interface ServiceRepository {
  get(serviceId: string): Promise<ServiceRecord | null>;
  put(record: ServiceRecord): Promise<void>;
}

export interface EventRepository {
  append(envelope: EventEnvelope): Promise<void>;
  lastSequence(stream: string): Promise<number>;
}

export interface ReceiptRepository {
  put(receipt: SignedReceipt): Promise<void>;
  get(receiptId: string): Promise<SignedReceipt | null>;
}

/**
 * Idempotency + nonce registries must be enforced with unique indexes inside
 * the same transaction as the operation outcome so a partial write can never
 * poison the registry.
 */
export interface IdempotencyRepository {
  resolve(
    scope: string,
    key: string,
    requestHash: string,
  ): Promise<'FRESH' | 'DUPLICATE' | 'CONFLICT'>;
  record(scope: string, key: string, requestHash: string, outcomeRef: string): Promise<void>;
}

export interface NonceRepository {
  /** Atomically check-and-consume a nonce. Returns false when replayed. */
  consume(scope: string, nonce: string, windowMs: number): Promise<boolean>;
}

/**
 * Deterministic in-memory nonce registry for local development and tests.
 * Production uses a durable store with a unique index on (scope, nonce) so
 * check-and-consume is atomic across workers. The clock is injectable so
 * replay-window behavior is testable without wall-clock dependence.
 */
export class InMemoryNonceRepository implements NonceRepository {
  private readonly seen = new Map<string, number>();
  private readonly now: () => number;
  private readonly maxEntries: number;

  constructor(now: () => number = Date.now, maxEntries = 100_000) {
    this.now = now;
    this.maxEntries = maxEntries;
  }

  async consume(scope: string, nonce: string, windowMs: number): Promise<boolean> {
    const t = this.now();
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= t) this.seen.delete(key);
    }
    const key = `${scope}:${nonce}`;
    if (this.seen.has(key)) return false;
    // DEF-009: bound retained entries so a flood of unique nonces inside the
    // validity window cannot grow this map without limit. Evict expired first
    // (above), then the oldest retained entries.
    while (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.keys().next();
      if (oldest.done === true) break;
      this.seen.delete(oldest.value);
    }
    this.seen.set(key, t + windowMs);
    return true;
  }

  size(): number {
    return this.seen.size;
  }
}

/**
 * Deterministic in-memory idempotency registry for local development and tests.
 * `resolve` distinguishes a fresh key, an idempotent duplicate (same request
 * hash), and a conflict (same key, different request hash).
 */
export class InMemoryIdempotencyRepository implements IdempotencyRepository {
  private readonly records = new Map<
    string,
    { requestHash: string; outcomeRef: string; expiresAt: number }
  >();
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options: { now?: () => number; ttlMs?: number; maxEntries?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000;
    this.maxEntries = options.maxEntries ?? 100_000;
  }

  async resolve(
    scope: string,
    key: string,
    requestHash: string,
  ): Promise<'FRESH' | 'DUPLICATE' | 'CONFLICT'> {
    const existing = this.records.get(`${scope}:${key}`);
    if (!existing) return 'FRESH';
    // DEF-009: expired idempotency records no longer block a fresh attempt;
    // otherwise the registry would retain keys forever.
    if (existing.expiresAt <= this.now()) {
      this.records.delete(`${scope}:${key}`);
      return 'FRESH';
    }
    return existing.requestHash === requestHash ? 'DUPLICATE' : 'CONFLICT';
  }

  async record(scope: string, key: string, requestHash: string, outcomeRef: string): Promise<void> {
    const t = this.now();
    // DEF-009: evict expired entries, then the oldest insertions, so the
    // registry is bounded under sustained unique-key traffic.
    if (this.records.size >= this.maxEntries) {
      for (const [recordKey, record] of this.records) {
        if (record.expiresAt <= t) this.records.delete(recordKey);
      }
      while (this.records.size >= this.maxEntries) {
        const oldest = this.records.keys().next();
        if (oldest.done === true) break;
        this.records.delete(oldest.value);
      }
    }
    this.records.set(`${scope}:${key}`, { requestHash, outcomeRef, expiresAt: t + this.ttlMs });
  }

  size(): number {
    return this.records.size;
  }
}
