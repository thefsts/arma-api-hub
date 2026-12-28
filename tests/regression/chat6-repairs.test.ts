// Chat 6 regression suite — one test (or more) per confirmed defect.
//
// Each block is labelled with the defect id recorded in
// docs/quality/DEFECT-REGISTER.md and docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md.
// These tests MUST fail if the corresponding root-cause repair is reverted.
//
// Adapted for the Phase 9 convergence candidate: the durable queue/processor
// semantics (AMBIGUOUS -> HELD_FOR_REVIEW quarantine; reschedule-based retry)
// are preserved and the older in-memory replay guard is NOT transplanted over
// the governed dispatch path's durable routing-gate replay protection.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp, createShutdownHandler, InMemoryReplayGuard } from '@arma/api';
import { checkCredential, InMemoryCredentialStore } from '@arma/auth';
import { loadConfig, isOutboundDeliveryEnabled } from '@arma/config';
import { InMemoryIdempotencyRepository, InMemoryNonceRepository } from '@arma/database';
import { admitServiceRequest, evaluatePolicy, InMemoryPolicyRegistry } from '@arma/policy';
import { redactMetadata } from '@arma/observability';
import { syntheticActiveService } from '@arma/testing';
import {
  createWorkerLoop,
  InMemoryQueue,
  MAX_RETRY_ATTEMPTS,
  processJob,
  RETRY_SCHEDULE_MS,
  type Job,
} from '@arma/worker';
import {
  createHarness,
  signedRequest,
  TEST_AUDIENCE,
  TEST_CAPABILITY,
  TEST_KEY_ID,
  TEST_SECRET,
  TEST_SERVICE_ID,
} from '../support/harness.js';

const NOW = 1_700_000_000_000;

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    jobId: 'job-regression-0001',
    type: 'webhook.deliver',
    payload: { deliveryId: 'del-00000001' },
    attempt: 0,
    maxAttempts: MAX_RETRY_ATTEMPTS,
    enqueuedAt: NOW,
    availableAt: NOW,
    ...overrides,
  };
}

describe('DEF-001 credential expiry is enforced fail-closed', () => {
  it('rejects a credential whose state is EXPIRED', () => {
    const store = new InMemoryCredentialStore();
    store.put({
      keyId: 'key-expired-state-0001',
      serviceId: TEST_SERVICE_ID,
      state: 'EXPIRED',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW,
    });
    const result = checkCredential(store, 'key-expired-state-0001', NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('CREDENTIAL_EXPIRED');
  });

  it('rejects a credential past its expiresAt', () => {
    const store = new InMemoryCredentialStore();
    store.put({
      keyId: 'key-past-expiry-0001',
      serviceId: TEST_SERVICE_ID,
      state: 'ACTIVE',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW - 10_000,
      expiresAt: NOW - 1,
    });
    const result = checkCredential(store, 'key-past-expiry-0001', NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('CREDENTIAL_EXPIRED');
  });

  it('accepts a ROTATING credential inside its overlap window', () => {
    const store = new InMemoryCredentialStore();
    store.put({
      keyId: 'key-rotating-live-0001',
      serviceId: TEST_SERVICE_ID,
      state: 'ROTATING',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW - 10_000,
      overlapUntil: NOW + 60_000,
    });
    const result = checkCredential(store, 'key-rotating-live-0001', NOW);
    expect(result.ok).toBe(true);
  });

  it('rejects a ROTATING credential once the overlap window has closed', () => {
    const store = new InMemoryCredentialStore();
    store.put({
      keyId: 'key-rotating-dead-0001',
      serviceId: TEST_SERVICE_ID,
      state: 'ROTATING',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW - 10_000,
      overlapUntil: NOW,
    });
    const result = checkCredential(store, 'key-rotating-dead-0001', NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('CREDENTIAL_EXPIRED');
  });
});

describe('DEF-002 a key may only sign for the service that owns it', () => {
  it('rejects an envelope that claims another service id', async () => {
    const h = createHarness();
    const { envelope, body } = signedRequest({ serviceId: 'arma-other-service' });
    const decision = await admitServiceRequest({
      envelope,
      rawBody: body,
      method: 'POST',
      path: '/v1/validate',
      expectedAudience: TEST_AUDIENCE,
      capability: TEST_CAPABILITY,
      direction: 'INBOUND',
      now: h.clock.now(),
      credentials: h.credentials,
      resolveSecret: h.resolveSecret,
      nonces: h.nonces,
      idempotency: h.idempotency,
      policy: h.policy,
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.code).toBe('CREDENTIAL_SERVICE_MISMATCH');
  });
});

describe('DEF-003 tenant-scoped services must carry an authorized tenant', () => {
  it('denies a tenant-scoped service when the request omits the tenant', async () => {
    const h = createHarness({ authorizedTenantIds: ['tenant-alpha'] });
    const { envelope, body } = signedRequest();
    const decision = await admitServiceRequest({
      envelope,
      rawBody: body,
      method: 'POST',
      path: '/v1/validate',
      expectedAudience: TEST_AUDIENCE,
      capability: TEST_CAPABILITY,
      direction: 'INBOUND',
      now: h.clock.now(),
      credentials: h.credentials,
      resolveSecret: h.resolveSecret,
      nonces: h.nonces,
      idempotency: h.idempotency,
      policy: h.policy,
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) {
      expect(decision.code).toBe('POLICY_DENIED');
      expect(decision.detail?.reason).toBe('TENANT_REQUIRED');
    }
  });

  it('denies a REGULATED service when the request omits the tenant', () => {
    const registry = new InMemoryPolicyRegistry();
    registry.register(
      syntheticActiveService({
        classification: 'REGULATED',
        capabilities: [
          {
            capability: 'events.subscribe',
            direction: 'INBOUND',
            maxClassification: 'REGULATED',
            requiresApproval: true,
          },
        ],
      }),
    );
    const decision = evaluatePolicy(registry, {
      serviceId: TEST_SERVICE_ID,
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'CONFIDENTIAL',
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.code).toBe('TENANT_REQUIRED');
  });

  it('still allows an authorized tenant scope', () => {
    const registry = new InMemoryPolicyRegistry();
    registry.register(syntheticActiveService({ authorizedTenantIds: ['tenant-alpha'] }));
    const decision = evaluatePolicy(registry, {
      serviceId: TEST_SERVICE_ID,
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'CONFIDENTIAL',
      tenant: { tenantId: 'tenant-alpha' },
    });
    expect(decision.ok).toBe(true);
  });
});

describe('DEF-004 a throwing handler is quarantined, never silently lost', () => {
  it('converts a handler exception into an ambiguous reconciliation hold', async () => {
    const queue = new InMemoryQueue();
    const job = makeJob();
    await queue.enqueue(job);
    const reserved = await queue.reserve(NOW);
    expect(reserved).not.toBeNull();

    const result = await processJob(
      queue,
      reserved ?? job,
      async () => {
        throw new Error('boom');
      },
      NOW,
    );

    // Convergence semantics: a thrown handler may have produced a side effect,
    // so it is AMBIGUOUS -> quarantined for reconciliation (never retried and
    // never silently dead-lettered).
    expect(result.status).toBe('HELD_FOR_REVIEW');
    expect(queue.reconciliationCount()).toBe(1);
    expect(queue.inFlightCount()).toBe(0);
    expect(await queue.size()).toBe(0);
  });
});

describe('DEF-005 retries release the reservation and never duplicate a job', () => {
  it('releases the in-flight reservation on retry and re-enqueues exactly one copy', async () => {
    const queue = new InMemoryQueue();
    const job = makeJob();
    await queue.enqueue(job);
    const reserved = await queue.reserve(NOW);
    expect(reserved).not.toBeNull();
    expect(queue.inFlightCount()).toBe(1);

    const result = await processJob(
      queue,
      reserved ?? job,
      async () => ({ ok: false, failureClass: 'CLEAN_RETRYABLE', reason: 'TRANSPORT' }),
      NOW,
    );

    expect(result.status).toBe('RETRIED');
    expect(result.nextAvailableAt).toBe(NOW + RETRY_SCHEDULE_MS[0]);
    expect(queue.inFlightCount()).toBe(0);
    expect(await queue.size()).toBe(1);

    // The retry is not reservable before its backoff elapses.
    expect(await queue.reserve(NOW)).toBeNull();
    const retried = await queue.reserve(NOW + RETRY_SCHEDULE_MS[0]);
    expect(retried?.jobId).toBe(job.jobId);
    expect(retried?.attempt).toBe(1);
    // No second copy exists.
    expect(await queue.reserve(NOW + RETRY_SCHEDULE_MS[0])).toBeNull();
  });

  it('de-duplicates by jobId when the same job is enqueued twice', async () => {
    const queue = new InMemoryQueue();
    const job = makeJob();
    await queue.enqueue(job);
    await queue.enqueue(job);
    expect(await queue.size()).toBe(1);
  });

  it('treats a greater attempt on the same identity as a retry transition, not a duplicate', async () => {
    // Queues without a dedicated `reschedule` fall back to releasing the
    // reservation and re-enqueueing the retried job. That retry must replace
    // the reservation instead of being dropped as a duplicate.
    const inner = new InMemoryQueue();
    const queue = {
      enqueue: (job: Job) => inner.enqueue(job),
      reserve: (now: number) => inner.reserve(now),
      releaseReservation: (jobId: string) => inner.releaseReservation(jobId),
      ack: (jobId: string) => inner.ack(jobId),
      deadLetter: (job: Job, reason: string) => inner.deadLetter(job, reason),
      hold: (job: Job, reason: string) => inner.hold(job, reason),
      holdForReconciliation: (job: Job, reason: string) => inner.holdForReconciliation(job, reason),
      release: (now: number) => inner.release(now),
      size: () => inner.size(),
    };
    const job = makeJob();
    await queue.enqueue(job);
    const reserved = await queue.reserve(NOW);
    expect(reserved).not.toBeNull();
    expect(inner.inFlightCount()).toBe(1);

    const result = await processJob(
      queue,
      reserved ?? job,
      async () => ({ ok: false, failureClass: 'CLEAN_RETRYABLE', reason: 'TRANSPORT' }),
      NOW,
    );

    expect(result.status).toBe('RETRIED');
    expect(inner.inFlightCount()).toBe(0);
    expect(await queue.size()).toBe(1);
    const retried = await queue.reserve(NOW + RETRY_SCHEDULE_MS[0]);
    expect(retried?.jobId).toBe(job.jobId);
    expect(retried?.attempt).toBe(1);
  });
});

describe('DEF-006 the worker loop is single-flight, drains, and never leaks rejections', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports tick failures instead of producing an unhandled rejection', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    let calls = 0;
    const loop = createWorkerLoop({
      intervalMs: 10,
      tick: async () => {
        calls += 1;
        throw new Error('tick failed');
      },
      onTickError: (error) => errors.push(error),
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(10);
    await loop.stop();
    expect(calls).toBe(1);
    expect(errors).toHaveLength(1);
    expect(loop.isRunning()).toBe(false);
  });

  it('never runs two ticks concurrently', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let releaseTick: (() => void) | null = null;
    const loop = createWorkerLoop({
      intervalMs: 10,
      tick: async () => {
        calls += 1;
        await new Promise<void>((resolve) => {
          releaseTick = resolve;
        });
      },
      onTickError: () => undefined,
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(1);
    expect(loop.isTickInFlight()).toBe(true);
    releaseTick?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.isTickInFlight()).toBe(false);
    await loop.stop();
  });

  it('stop() drains the in-flight tick and is idempotent', async () => {
    vi.useFakeTimers();
    let releaseTick: (() => void) | null = null;
    let stopCalls = 0;
    const loop = createWorkerLoop({
      intervalMs: 10,
      tick: async () => {
        await new Promise<void>((resolve) => {
          releaseTick = resolve;
        });
      },
      onTickError: () => undefined,
      onStop: () => {
        stopCalls += 1;
      },
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(loop.isTickInFlight()).toBe(true);

    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);

    releaseTick?.();
    await stopping;
    expect(stopped).toBe(true);
    await loop.stop();
    expect(stopCalls).toBe(1);
  });
});

describe('DEF-007 boolean env vars parse explicitly instead of coercing any string to true', () => {
  it('parses "false" as false so outbound delivery can be enabled', () => {
    const config = loadConfig({
      API_HUB_ENV: 'development',
      API_HUB_OUTBOUND_DELIVERY_DISABLED: 'false',
    });
    expect(config.API_HUB_OUTBOUND_DELIVERY_DISABLED).toBe(false);
    expect(isOutboundDeliveryEnabled(config)).toBe(true);
  });

  it('keeps the fail-closed default when the variable is unset', () => {
    const config = loadConfig({ API_HUB_ENV: 'development' });
    expect(config.API_HUB_OUTBOUND_DELIVERY_DISABLED).toBe(true);
    expect(isOutboundDeliveryEnabled(config)).toBe(false);
  });

  it('rejects an ambiguous boolean spelling instead of silently enabling delivery', () => {
    expect(() =>
      loadConfig({ API_HUB_ENV: 'development', API_HUB_OUTBOUND_DELIVERY_DISABLED: 'yes' }),
    ).toThrow(/CONFIG_INVALID/);
  });
});

describe('DEF-008 the API rejects replayed nonces and mismatched signature key ids', () => {
  it('rejects a replayed envelope with NONCE_REPLAYED', async () => {
    const config = loadConfig({ API_HUB_ENV: 'development' });
    const app = buildApp({
      config,
      resolveSecret: (keyId) => (keyId === TEST_KEY_ID ? TEST_SECRET : null),
    });
    await app.ready();
    const { envelope } = signedRequest({}, Date.now());

    const first = await app.inject({ method: 'POST', url: '/v1/validate', payload: envelope });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({ method: 'POST', url: '/v1/validate', payload: envelope });
    expect(second.statusCode).toBe(401);
    expect(second.json().error).toBe('NONCE_REPLAYED');
    expect(second.json().errorClass).toBe('REPLAY');
    await app.close();
  });

  it('rejects an envelope whose signature key id differs from the envelope key id', async () => {
    const config = loadConfig({ API_HUB_ENV: 'development' });
    const app = buildApp({
      config,
      resolveSecret: (keyId) => (keyId === TEST_KEY_ID ? TEST_SECRET : null),
    });
    await app.ready();
    const { envelope } = signedRequest({}, Date.now());
    const tampered = {
      ...envelope,
      signature: { ...envelope.signature, keyId: 'some-other-key-0001' },
    };
    const res = await app.inject({ method: 'POST', url: '/v1/validate', payload: tampered });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('SIGNATURE_INVALID');
    await app.close();
  });

  it('bounds the in-process replay guard', () => {
    let t = NOW;
    const guard = new InMemoryReplayGuard({ windowMs: 1_000, maxEntries: 5, now: () => t });
    for (let i = 0; i < 50; i += 1) {
      expect(guard.consume('svc', `nonce-${i}`)).toBe(true);
    }
    expect(guard.size()).toBeLessThanOrEqual(5);
    // Within the window, a retained nonce is still rejected.
    expect(guard.consume('svc', 'nonce-49')).toBe(false);
    // After the window elapses the entry is evicted and the nonce is fresh.
    t += 2_000;
    expect(guard.consume('svc', 'nonce-49')).toBe(true);
  });
});

describe('DEF-009 in-memory registries are bounded', () => {
  it('expires idempotency records after the TTL', async () => {
    let t = NOW;
    const repo = new InMemoryIdempotencyRepository({ now: () => t, ttlMs: 1_000 });
    await repo.record('svc', 'key-1', 'hash-1', 'outcome-1');
    expect(await repo.resolve('svc', 'key-1', 'hash-1')).toBe('DUPLICATE');
    expect(await repo.resolve('svc', 'key-1', 'hash-2')).toBe('CONFLICT');
    t += 2_000;
    expect(await repo.resolve('svc', 'key-1', 'hash-1')).toBe('FRESH');
  });

  it('caps the idempotency registry at maxEntries', async () => {
    const repo = new InMemoryIdempotencyRepository({ now: () => NOW, maxEntries: 5 });
    for (let i = 0; i < 50; i += 1) {
      await repo.record('svc', `key-${i}`, 'hash', `outcome-${i}`);
    }
    expect(repo.size()).toBeLessThanOrEqual(5);
  });

  it('caps the nonce registry at maxEntries', async () => {
    const nonces = new InMemoryNonceRepository(() => NOW, 5);
    for (let i = 0; i < 50; i += 1) {
      expect(await nonces.consume('svc', `nonce-${i}`, 10_000)).toBe(true);
    }
    expect(nonces.size()).toBeLessThanOrEqual(5);
  });
});

describe('DEF-010 API shutdown is graceful and idempotent', () => {
  it('closes the server exactly once across repeated signals', async () => {
    let closeCalls = 0;
    const target = {
      close: async () => {
        closeCalls += 1;
      },
    };
    const shutdown = createShutdownHandler(target);
    await Promise.all([shutdown(), shutdown(), shutdown()]);
    expect(closeCalls).toBe(1);
  });

  it('routes a close failure to onError instead of rejecting', async () => {
    const errors: unknown[] = [];
    const target = {
      close: async () => {
        throw new Error('close failed');
      },
    };
    const shutdown = createShutdownHandler(target, (error) => errors.push(error));
    await expect(shutdown()).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});

describe('DEF-011 startup log metadata is not silently dropped', () => {
  it('keeps environment and outboundDeliveryDisabled in the worker startup log', () => {
    const { safe, droppedKeys } = redactMetadata({
      environment: 'development',
      outboundDeliveryDisabled: true,
    });
    expect(safe.environment).toBe('development');
    expect(safe.outboundDeliveryDisabled).toBe(true);
    expect(droppedKeys).toEqual([]);
  });
});
