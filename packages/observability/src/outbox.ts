// ARMA API Hub — durable operational delivery behaviour (Phase 9, Chat 3).
//
// An operational export is durable only when it is ENQUEUED in persistent
// storage, claimed under a lease, attempted a bounded number of times, and
// ACKNOWLEDGED by the receiving system. An in-process buffer is a read-model
// convenience and is never authoritative.
//
// This module is pure: no I/O, no clock reads. Callers pass `nowMs` so the
// behaviour is deterministic and testable. The Convex layer owns persistence
// and leases; this module owns the transition rules and the honesty checks.

import { createHash } from 'node:crypto';
import type {
  DeliveryAttemptOutcome,
  DeliveryOutcomeClass,
  OperationalOutboxStatus,
} from '@arma/contracts';

/** Statuses from which an outbox entry can never move again. */
export const OUTBOX_TERMINAL_STATUSES: readonly OperationalOutboxStatus[] = [
  'ACKNOWLEDGED',
  'FAILED',
  'ABANDONED',
] as const;

/** Statuses that are waiting on a delivery attempt. */
export const OUTBOX_RETRYABLE_STATUSES: readonly OperationalOutboxStatus[] = [
  'PENDING',
  'IN_FLIGHT',
] as const;

export const DEFAULT_MAX_ATTEMPTS = 8;
export const MIN_MAX_ATTEMPTS = 1;
export const MAX_MAX_ATTEMPTS = 20;
export const BASE_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 300_000;
export const DEFAULT_LEASE_MS = 30_000;
export const MAX_LEASE_MS = 300_000;
export const MAX_OUTBOX_PAYLOAD_BYTES = 8_192;

/** True when the status is terminal and can never transition again. */
export function isOutboxTerminal(status: OperationalOutboxStatus): boolean {
  return OUTBOX_TERMINAL_STATUSES.includes(status);
}

/** Clamp a caller-supplied max-attempts bound into the safe range. */
export function boundedMaxAttempts(maxAttempts: number | undefined): number {
  const value = maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  if (!Number.isFinite(value)) return DEFAULT_MAX_ATTEMPTS;
  return Math.min(Math.max(Math.trunc(value), MIN_MAX_ATTEMPTS), MAX_MAX_ATTEMPTS);
}

/** Clamp a caller-supplied lease duration into the safe range. */
export function boundedLeaseMs(leaseMs: number | undefined): number {
  const value = leaseMs ?? DEFAULT_LEASE_MS;
  if (!Number.isFinite(value)) return DEFAULT_LEASE_MS;
  return Math.min(Math.max(Math.trunc(value), 1_000), MAX_LEASE_MS);
}

/**
 * Bounded exponential backoff for the next attempt. Deterministic (no jitter)
 * so a restart recomputes the same schedule and tests are stable. The delay is
 * always capped at MAX_BACKOFF_MS; an attempt number below 1 is treated as 1.
 */
export function computeNextAttemptAt(attemptNumber: number, nowMs: number): number {
  const attempt = Math.max(1, Math.trunc(attemptNumber));
  const exponent = Math.min(attempt - 1, 20);
  const delay = Math.min(BASE_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS);
  return nowMs + delay;
}

/**
 * Map a raw attempt outcome onto its delivery class. A delivery that may or
 * may not have reached the receiver is UNCERTAIN, never CLEAN: the caller must
 * retry with the same idempotencyKey so the receiver can deduplicate.
 */
export function deliveryOutcomeClass(outcome: DeliveryAttemptOutcome): DeliveryOutcomeClass {
  switch (outcome) {
    case 'DELIVERED':
      return 'CLEAN';
    case 'RETRYABLE_FAILURE':
      return 'RETRYABLE';
    case 'TERMINAL_FAILURE':
      return 'TERMINAL';
    case 'UNCERTAIN':
      return 'UNCERTAIN';
  }
}

export interface OutboxTransition {
  readonly status: OperationalOutboxStatus;
  readonly attempts: number;
  readonly nextAttemptAt?: number;
  readonly terminal: boolean;
}

/**
 * Compute the next outbox state after one attempt.
 *
 *   CLEAN      -> DELIVERED
 *   TERMINAL   -> FAILED
 *   RETRYABLE  -> PENDING with backoff, or ABANDONED at maxAttempts
 *   UNCERTAIN  -> PENDING with backoff, or ABANDONED at maxAttempts
 *
 * A terminal entry never transitions; a stale worker cannot reopen it.
 */
export function nextOutboxState(input: {
  readonly status: OperationalOutboxStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly outcome: DeliveryAttemptOutcome;
  readonly nowMs: number;
}): OutboxTransition {
  if (isOutboxTerminal(input.status)) {
    return { status: input.status, attempts: input.attempts, terminal: true };
  }
  const maxAttempts = boundedMaxAttempts(input.maxAttempts);
  const attempts = input.attempts + 1;
  const outcomeClass = deliveryOutcomeClass(input.outcome);
  if (outcomeClass === 'CLEAN') {
    return { status: 'DELIVERED', attempts, terminal: false };
  }
  if (outcomeClass === 'TERMINAL') {
    return { status: 'FAILED', attempts, terminal: true };
  }
  if (attempts >= maxAttempts) {
    return { status: 'ABANDONED', attempts, terminal: true };
  }
  return {
    status: 'PENDING',
    attempts,
    nextAttemptAt: computeNextAttemptAt(attempts, input.nowMs),
    terminal: false,
  };
}

/** Whether a leased entry's lease has expired and may be reclaimed. */
export function isLeaseExpired(leaseExpiresAt: number | undefined, nowMs: number): boolean {
  if (leaseExpiresAt === undefined) return true;
  return leaseExpiresAt <= nowMs;
}

export type AckReplayClassification = 'NEW' | 'IDEMPOTENT_REPLAY' | 'CONFLICT';

/**
 * Classify an acknowledgement against an existing one for the same export.
 * A replay is only idempotent when the idempotency key AND the ack reference
 * match; anything else is a conflict and must never create a second ack.
 */
export function classifyAckReplay(
  existing:
    | {
        readonly idempotencyKey: string;
        readonly ackReference: string;
        readonly acknowledgedBy: string;
      }
    | undefined,
  incoming: {
    readonly idempotencyKey: string;
    readonly ackReference: string;
    readonly acknowledgedBy: string;
  },
): AckReplayClassification {
  if (existing === undefined) return 'NEW';
  if (
    existing.idempotencyKey === incoming.idempotencyKey &&
    existing.ackReference === incoming.ackReference &&
    existing.acknowledgedBy === incoming.acknowledgedBy
  ) {
    return 'IDEMPOTENT_REPLAY';
  }
  return 'CONFLICT';
}

/** Stable JSON with sorted object keys and no `undefined` values. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('canonicalJson: non-finite number is not serializable');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    const parts = keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${parts.join(',')}}`;
  }
  throw new Error('canonicalJson: unsupported value type');
}

/** SHA-256 hex digest of the canonical JSON of a value. */
export function payloadDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** SHA-256 hex digest of an already-canonical string. */
export function stringDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Keys whose values must never leave the Hub in an operational export. */
const SECRET_KEY_PATTERN =
  /(secret|password|passwd|privatekey|accesstoken|refreshtoken|authorization|cookie|apikey|signature|credentialvalue)$/i;

const SECRET_KEY_EXACT = new Set([
  'secret',
  'token',
  'password',
  'passwd',
  'apikey',
  'api_key',
  'authorization',
  'cookie',
  'set-cookie',
  'signature',
  'privatekey',
  'private_key',
  'clientsecret',
  'client_secret',
  'refreshtoken',
  'refresh_token',
  'accesstoken',
  'access_token',
  'requestbody',
  'request_body',
  'rawbody',
  'raw_body',
]);

export interface RedactionLimits {
  readonly maxDepth: number;
  readonly maxStringLength: number;
  readonly maxArrayLength: number;
  readonly maxKeys: number;
}

export const DEFAULT_REDACTION_LIMITS: RedactionLimits = {
  maxDepth: 6,
  maxStringLength: 512,
  maxArrayLength: 100,
  maxKeys: 60,
};

/** True when a key must be dropped from an operational export. */
export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SECRET_KEY_EXACT.has(lower)) return true;
  return SECRET_KEY_PATTERN.test(lower);
}

/**
 * Recursively redact an operational payload: drop secret-shaped keys, truncate
 * long strings, cap array length, key count and nesting depth. Bounded so a
 * caller cannot turn an export into an unbounded sink.
 */
export function redactOperationalPayload(
  value: unknown,
  limits: RedactionLimits = DEFAULT_REDACTION_LIMITS,
  depth = 0,
): unknown {
  if (value === null) return null;
  if (typeof value === 'string') {
    return value.length > limits.maxStringLength
      ? `${value.slice(0, limits.maxStringLength)}…`
      : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= limits.maxDepth) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value
      .slice(0, limits.maxArrayLength)
      .map((item) => redactOperationalPayload(item, limits, depth + 1));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    let kept = 0;
    for (const key of Object.keys(record).sort()) {
      if (kept >= limits.maxKeys) break;
      if (isSecretKey(key)) continue;
      const entry = record[key];
      if (entry === undefined) continue;
      out[key] = redactOperationalPayload(entry, limits, depth + 1);
      kept += 1;
    }
    return out;
  }
  return '[UNSUPPORTED]';
}

/** Claim-shaped keys that must always carry the literal `NONE`. */
const CLAIM_KEY_PATTERN = /(claim|verdict|compliance|certif|attestation|assurance)/i;

const FORBIDDEN_EXACT_VALUES = new Set([
  'COMPLIANT',
  'CERTIFIED',
  'SECURE',
  'APPROVED',
  'RELEASED',
  'VERIFIED',
  'HEALTHY',
]);

export interface HonestyViolation {
  readonly path: string;
  readonly reason: string;
}

/**
 * Walk a payload and collect honesty violations. A transport or health
 * observation must never assert compliance, certification, security, approval,
 * release, verification or health. Returns an empty array when honest.
 */
export function findOutboxHonestyViolations(
  value: unknown,
  path = '$',
  depth = 0,
  out: HonestyViolation[] = [],
): HonestyViolation[] {
  if (depth > 12) return out;
  if (typeof value === 'string') {
    if (FORBIDDEN_EXACT_VALUES.has(value.toUpperCase())) {
      out.push({ path, reason: `forbidden claim value ${value}` });
    }
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      findOutboxHonestyViolations(item, `${path}[${index}]`, depth + 1, out);
    });
    return out;
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const entry = record[key];
      if (CLAIM_KEY_PATTERN.test(key) && entry !== 'NONE') {
        out.push({ path: `${path}.${key}`, reason: 'claim field must be the literal NONE' });
        continue;
      }
      findOutboxHonestyViolations(entry, `${path}.${key}`, depth + 1, out);
    }
  }
  return out;
}

/** Throw when a payload would assert a claim it is not allowed to assert. */
export function assertOutboxHonesty(value: unknown): void {
  const violations = findOutboxHonestyViolations(value);
  if (violations.length > 0) {
    const detail = violations
      .slice(0, 5)
      .map((violation) => `${violation.path}: ${violation.reason}`)
      .join('; ');
    throw new Error(`Operational export honesty violation: ${detail}`);
  }
}

/**
 * Whether an outbox entry is due for a claim at `nowMs`. A PENDING entry is
 * due once its backoff has elapsed; an IN_FLIGHT entry is due only when its
 * lease has expired (restart recovery — the previous worker is gone).
 */
export function isOutboxDue(
  entry: {
    readonly status: OperationalOutboxStatus;
    readonly nextAttemptAt?: number | undefined;
    readonly leaseExpiresAt?: number | undefined;
  },
  nowMs: number,
): boolean {
  if (entry.status === 'PENDING') {
    return entry.nextAttemptAt === undefined || entry.nextAttemptAt <= nowMs;
  }
  if (entry.status === 'IN_FLIGHT') {
    return isLeaseExpired(entry.leaseExpiresAt, nowMs);
  }
  return false;
}
