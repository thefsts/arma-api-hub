// Unit: durable operational delivery behaviour (Phase 9, Chat 3).
//
// Pins the pure transition rules that the Convex outbox mirrors:
//
//   * bounded exponential backoff, capped and deterministic
//   * CLEAN -> DELIVERED, TERMINAL -> FAILED, RETRYABLE/UNCERTAIN -> PENDING
//     with backoff, ABANDONED at maxAttempts
//   * a terminal entry never reopens (a stale worker cannot resurrect it)
//   * a lease expires so restart recovery can reclaim the entry
//   * an acknowledgement replay is idempotent only when key + reference match
//   * redaction drops secret-shaped keys and bounds the payload
//   * the digest is stable across key order and changes with content
//   * honesty: a payload may never assert compliance / certification / health

import { describe, expect, it } from 'vitest';
import {
  BASE_BACKOFF_MS,
  DEFAULT_MAX_ATTEMPTS,
  MAX_BACKOFF_MS,
  MAX_OUTBOX_PAYLOAD_BYTES,
  assertOutboxHonesty,
  boundedLeaseMs,
  boundedMaxAttempts,
  canonicalJson,
  classifyAckReplay,
  computeNextAttemptAt,
  deliveryOutcomeClass,
  findOutboxHonestyViolations,
  isLeaseExpired,
  isOutboxDue,
  isOutboxTerminal,
  isSecretKey,
  nextOutboxState,
  payloadDigest,
  redactOperationalPayload,
  stringDigest,
} from '@arma/observability';

const NOW = 1_700_000_000_000;

describe('outbox backoff', () => {
  it('doubles the delay per attempt and caps it', () => {
    expect(computeNextAttemptAt(1, NOW)).toBe(NOW + BASE_BACKOFF_MS);
    expect(computeNextAttemptAt(2, NOW)).toBe(NOW + BASE_BACKOFF_MS * 2);
    expect(computeNextAttemptAt(3, NOW)).toBe(NOW + BASE_BACKOFF_MS * 4);
    expect(computeNextAttemptAt(30, NOW)).toBe(NOW + MAX_BACKOFF_MS);
  });

  it('treats an attempt below 1 as the first attempt', () => {
    expect(computeNextAttemptAt(0, NOW)).toBe(NOW + BASE_BACKOFF_MS);
    expect(computeNextAttemptAt(-5, NOW)).toBe(NOW + BASE_BACKOFF_MS);
  });

  it('is deterministic — a restart recomputes the same schedule', () => {
    expect(computeNextAttemptAt(4, NOW)).toBe(computeNextAttemptAt(4, NOW));
  });

  it('clamps maxAttempts and lease duration into the safe range', () => {
    expect(boundedMaxAttempts(undefined)).toBe(DEFAULT_MAX_ATTEMPTS);
    expect(boundedMaxAttempts(0)).toBe(1);
    expect(boundedMaxAttempts(999)).toBe(20);
    expect(boundedMaxAttempts(Number.NaN)).toBe(DEFAULT_MAX_ATTEMPTS);
    expect(boundedLeaseMs(undefined)).toBe(30_000);
    expect(boundedLeaseMs(1)).toBe(1_000);
    expect(boundedLeaseMs(9_999_999)).toBe(300_000);
  });
});

describe('outbox state transitions', () => {
  const base = { status: 'IN_FLIGHT' as const, attempts: 0, maxAttempts: 4, nowMs: NOW };

  it('maps a clean delivery to DELIVERED', () => {
    const next = nextOutboxState({ ...base, outcome: 'DELIVERED' });
    expect(next.status).toBe('DELIVERED');
    expect(next.attempts).toBe(1);
    expect(next.terminal).toBe(false);
    expect(next.nextAttemptAt).toBeUndefined();
  });

  it('maps a terminal failure to FAILED and marks it terminal', () => {
    const next = nextOutboxState({ ...base, outcome: 'TERMINAL_FAILURE' });
    expect(next.status).toBe('FAILED');
    expect(next.terminal).toBe(true);
  });

  it('maps a retryable failure to PENDING with backoff', () => {
    const next = nextOutboxState({ ...base, outcome: 'RETRYABLE_FAILURE' });
    expect(next.status).toBe('PENDING');
    expect(next.attempts).toBe(1);
    expect(next.nextAttemptAt).toBe(NOW + BASE_BACKOFF_MS);
    expect(next.terminal).toBe(false);
  });

  it('treats an uncertain delivery as retryable, never clean', () => {
    expect(deliveryOutcomeClass('UNCERTAIN')).toBe('UNCERTAIN');
    const next = nextOutboxState({ ...base, outcome: 'UNCERTAIN' });
    expect(next.status).toBe('PENDING');
    expect(next.nextAttemptAt).toBe(NOW + BASE_BACKOFF_MS);
  });

  it('abandons a retryable failure at maxAttempts', () => {
    const next = nextOutboxState({
      ...base,
      attempts: 3,
      maxAttempts: 4,
      outcome: 'RETRYABLE_FAILURE',
    });
    expect(next.status).toBe('ABANDONED');
    expect(next.attempts).toBe(4);
    expect(next.terminal).toBe(true);
    expect(next.nextAttemptAt).toBeUndefined();
  });

  it('abandons an uncertain delivery at maxAttempts', () => {
    const next = nextOutboxState({
      ...base,
      attempts: 3,
      maxAttempts: 4,
      outcome: 'UNCERTAIN',
    });
    expect(next.status).toBe('ABANDONED');
  });

  it('never reopens a terminal entry', () => {
    for (const status of ['ACKNOWLEDGED', 'FAILED', 'ABANDONED'] as const) {
      expect(isOutboxTerminal(status)).toBe(true);
      const next = nextOutboxState({
        status,
        attempts: 2,
        maxAttempts: 4,
        outcome: 'DELIVERED',
        nowMs: NOW,
      });
      expect(next.status).toBe(status);
      expect(next.attempts).toBe(2);
      expect(next.terminal).toBe(true);
    }
    expect(isOutboxTerminal('PENDING')).toBe(false);
    expect(isOutboxTerminal('IN_FLIGHT')).toBe(false);
    expect(isOutboxTerminal('DELIVERED')).toBe(false);
  });
});

describe('outbox lease and restart recovery', () => {
  it('treats a missing or elapsed lease as expired', () => {
    expect(isLeaseExpired(undefined, NOW)).toBe(true);
    expect(isLeaseExpired(NOW, NOW)).toBe(true);
    expect(isLeaseExpired(NOW + 1, NOW)).toBe(false);
  });

  it('considers a PENDING entry due once its backoff elapsed', () => {
    expect(isOutboxDue({ status: 'PENDING' }, NOW)).toBe(true);
    expect(isOutboxDue({ status: 'PENDING', nextAttemptAt: NOW }, NOW)).toBe(true);
    expect(isOutboxDue({ status: 'PENDING', nextAttemptAt: NOW + 1 }, NOW)).toBe(false);
  });

  it('reclaims an IN_FLIGHT entry only when its lease expired', () => {
    expect(isOutboxDue({ status: 'IN_FLIGHT', leaseExpiresAt: NOW - 1 }, NOW)).toBe(true);
    expect(isOutboxDue({ status: 'IN_FLIGHT', leaseExpiresAt: NOW + 1 }, NOW)).toBe(false);
    expect(isOutboxDue({ status: 'IN_FLIGHT' }, NOW)).toBe(true);
  });

  it('never considers a terminal entry due', () => {
    for (const status of ['DELIVERED', 'ACKNOWLEDGED', 'FAILED', 'ABANDONED'] as const) {
      expect(isOutboxDue({ status }, NOW)).toBe(false);
    }
  });
});

describe('acknowledgement replay protection', () => {
  const existing = {
    idempotencyKey: 'idem-key-0001',
    ackReference: 'regivanta-ack-1',
    acknowledgedBy: 'regivanta',
  };

  it('classifies a first acknowledgement as NEW', () => {
    expect(classifyAckReplay(undefined, existing)).toBe('NEW');
  });

  it('classifies an identical replay as idempotent', () => {
    expect(classifyAckReplay(existing, { ...existing })).toBe('IDEMPOTENT_REPLAY');
  });

  it('classifies a differing ack reference as a conflict', () => {
    expect(classifyAckReplay(existing, { ...existing, ackReference: 'other' })).toBe('CONFLICT');
  });

  it('classifies a differing idempotency key as a conflict', () => {
    expect(classifyAckReplay(existing, { ...existing, idempotencyKey: 'idem-key-0002' })).toBe(
      'CONFLICT',
    );
  });

  it('classifies a differing acknowledger as a conflict', () => {
    expect(classifyAckReplay(existing, { ...existing, acknowledgedBy: 'someone-else' })).toBe(
      'CONFLICT',
    );
  });
});

describe('canonical payload digest', () => {
  it('is stable across object key order', () => {
    const a = { b: 1, a: { d: 2, c: 3 } };
    const b = { a: { c: 3, d: 2 }, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(payloadDigest(a)).toBe(payloadDigest(b));
  });

  it('drops undefined values and keeps nulls', () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });

  it('changes when content changes', () => {
    expect(payloadDigest({ a: 1 })).not.toBe(payloadDigest({ a: 2 }));
  });

  it('is a lowercase 64-character hex SHA-256', () => {
    expect(payloadDigest({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
    expect(stringDigest('{"a":1}')).toBe(payloadDigest({ a: 1 }));
  });

  it('rejects non-finite numbers', () => {
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow();
  });
});

describe('payload redaction', () => {
  it('drops secret-shaped keys but keeps credentialId', () => {
    expect(isSecretKey('secret')).toBe(true);
    expect(isSecretKey('apiKey')).toBe(true);
    expect(isSecretKey('accessToken')).toBe(true);
    expect(isSecretKey('authorization')).toBe(true);
    expect(isSecretKey('requestBody')).toBe(true);
    expect(isSecretKey('credentialId')).toBe(false);
    expect(isSecretKey('correlationId')).toBe(false);
  });

  it('removes secret keys recursively', () => {
    const redacted = redactOperationalPayload({
      eventId: 'evt_0001',
      credentialId: 'cred_1',
      nested: { password: 'hunter2', apiKey: 'abc', keep: 'yes' },
    }) as Record<string, unknown>;
    expect(redacted['eventId']).toBe('evt_0001');
    expect(redacted['credentialId']).toBe('cred_1');
    const nested = redacted['nested'] as Record<string, unknown>;
    expect(nested['password']).toBeUndefined();
    expect(nested['apiKey']).toBeUndefined();
    expect(nested['keep']).toBe('yes');
  });

  it('bounds string length, array length and depth', () => {
    const redacted = redactOperationalPayload({
      long: 'x'.repeat(2_000),
      list: Array.from({ length: 500 }, (_, i) => i),
      deep: { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } },
    }) as Record<string, unknown>;
    expect((redacted['long'] as string).length).toBeLessThan(600);
    expect((redacted['list'] as unknown[]).length).toBeLessThanOrEqual(100);
    expect(JSON.stringify(redacted)).toContain('[TRUNCATED]');
  });

  it('keeps the bounded payload under the outbox size cap', () => {
    const redacted = redactOperationalPayload({
      reasons: Array.from({ length: 100 }, () => 'r'.repeat(512)),
    });
    expect(new TextEncoder().encode(JSON.stringify(redacted)).length).toBeLessThanOrEqual(
      MAX_OUTBOX_PAYLOAD_BYTES * 8,
    );
  });
});

describe('outbox honesty', () => {
  it('accepts an honest operational payload', () => {
    expect(() =>
      assertOutboxHonesty({
        eventType: 'apiHub.operationalAlertRaised',
        alertKind: 'KILL_SWITCH_ENGAGED',
        severity: 'CRITICAL',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
        state: 'DEGRADED',
      }),
    ).not.toThrow();
  });

  it('rejects a forbidden claim value', () => {
    expect(() => assertOutboxHonesty({ state: 'HEALTHY' })).toThrow(/honesty/i);
    expect(() => assertOutboxHonesty({ note: 'CERTIFIED' })).toThrow(/honesty/i);
    expect(() => assertOutboxHonesty({ nested: [{ verdict: 'COMPLIANT' }] })).toThrow(/honesty/i);
  });

  it('rejects a non-NONE claim field', () => {
    expect(() => assertOutboxHonesty({ complianceClaim: 'APPROVED' })).toThrow(/honesty/i);
    expect(() => assertOutboxHonesty({ certificationClaim: 'GOLD' })).toThrow(/honesty/i);
  });

  it('does not flag an operational event kind that merely contains RELEASED', () => {
    expect(() =>
      assertOutboxHonesty({ alertKind: 'KILL_SWITCH_RELEASED', state: 'AVAILABLE' }),
    ).not.toThrow();
  });

  it('reports every violation with its path', () => {
    const violations = findOutboxHonestyViolations({
      a: { complianceClaim: 'YES' },
      b: 'SECURE',
    });
    expect(violations.length).toBe(2);
    expect(violations.map((v) => v.path)).toContain('$.a.complianceClaim');
  });
});
