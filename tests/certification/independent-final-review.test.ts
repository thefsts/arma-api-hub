// INDEPENDENT Chat 4 adversarial probe — written from scratch against the
// integrated runtime, NOT copied from Chat 6's regression suite. Each block
// probes a defect surface from the outside (public exports / HTTP boundary /
// Convex mutations) and asserts fail-closed behaviour.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp, createShutdownHandler, InMemoryReplayGuard } from '@arma/api';
import { checkCredential, InMemoryCredentialStore } from '@arma/auth';
import { loadConfig } from '@arma/config';
import { admitServiceRequest, evaluatePolicy, InMemoryPolicyRegistry } from '@arma/policy';
import { SAFE_METADATA_KEYS } from '@arma/observability';
import { syntheticActiveService } from '@arma/testing';
import {
  createWorkerLoop,
  InMemoryQueue,
  MAX_RETRY_ATTEMPTS,
  processJob,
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
import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  identityWithoutMfa,
  seedAuthorization,
  setup,
  TRUSTED_ISSUER,
  type TestConvex,
} from '../convex/helpers.js';

const NOW = 1_700_000_000_000;

function makeJob(over: Partial<Job> = {}): Job {
  return {
    jobId: 'job-independent-0001',
    type: 'webhook.deliver',
    payload: { deliveryId: 'del-indep-0001' },
    attempt: 0,
    maxAttempts: MAX_RETRY_ATTEMPTS,
    enqueuedAt: NOW,
    availableAt: NOW,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// DEF-001 — credential expiry / rotation fail-closed
// ---------------------------------------------------------------------------
describe('independent: DEF-001 credential lifecycle', () => {
  it('denies EXPIRED state, past expiresAt, and ROTATING past overlap; allows live overlap', () => {
    const store = new InMemoryCredentialStore();
    store.put({
      keyId: 'k-exp',
      serviceId: TEST_SERVICE_ID,
      state: 'EXPIRED',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW,
    });
    store.put({
      keyId: 'k-past',
      serviceId: TEST_SERVICE_ID,
      state: 'ACTIVE',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW - 10,
      expiresAt: NOW,
    });
    store.put({
      keyId: 'k-rot-dead',
      serviceId: TEST_SERVICE_ID,
      state: 'ROTATING',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW - 10,
      overlapUntil: NOW - 1,
    });
    store.put({
      keyId: 'k-rot-live',
      serviceId: TEST_SERVICE_ID,
      state: 'ROTATING',
      algorithm: 'HMAC-SHA256',
      createdAt: NOW - 10,
      overlapUntil: NOW + 1,
    });

    expect(checkCredential(store, 'k-exp', NOW).ok).toBe(false);
    expect(checkCredential(store, 'k-past', NOW).ok).toBe(false);
    expect(checkCredential(store, 'k-rot-dead', NOW).ok).toBe(false);
    expect(checkCredential(store, 'k-rot-live', NOW).ok).toBe(true);
    expect(checkCredential(store, 'k-unknown', NOW).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// DEF-002 — service binding (credential owner vs envelope.serviceId)
// ---------------------------------------------------------------------------
describe('independent: DEF-002 credential service binding', () => {
  it('rejects a valid key used to claim another service id', async () => {
    const h = createHarness();
    const { envelope, body } = signedRequest({ serviceId: 'arma-other-service' });
    const d = await admitServiceRequest({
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
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.code).toBe('CREDENTIAL_SERVICE_MISMATCH');
  });

  it('rejects an envelope whose signature.keyId differs from envelope.keyId', async () => {
    const h = createHarness();
    const { envelope, body } = signedRequest();
    const forged = { ...envelope, signature: { ...envelope.signature, keyId: 'other-key' } };
    const d = await admitServiceRequest({
      envelope: forged,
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
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.code).toBe('SIGNATURE_INVALID');
  });
});

// ---------------------------------------------------------------------------
// DEF-003 — tenant required
// ---------------------------------------------------------------------------
describe('independent: DEF-003 tenant required', () => {
  it('denies tenant-scoped service with no tenant; allows authorized tenant', () => {
    const reg = new InMemoryPolicyRegistry();
    reg.register(syntheticActiveService({ authorizedTenantIds: ['tenant-alpha'] }));
    const denied = evaluatePolicy(reg, {
      serviceId: TEST_SERVICE_ID,
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'CONFIDENTIAL',
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('TENANT_REQUIRED');

    const wrong = evaluatePolicy(reg, {
      serviceId: TEST_SERVICE_ID,
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'CONFIDENTIAL',
      tenant: { tenantId: 'tenant-beta' },
    });
    expect(wrong.ok).toBe(false);

    const ok = evaluatePolicy(reg, {
      serviceId: TEST_SERVICE_ID,
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'CONFIDENTIAL',
      tenant: { tenantId: 'tenant-alpha' },
    });
    expect(ok.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// DEF-004/005/006 — worker quarantine, reservation release, single-flight
// ---------------------------------------------------------------------------
describe('independent: DEF-004/005/006 worker runtime', () => {
  it('quarantines a throwing handler and releases the reservation', async () => {
    const q = new InMemoryQueue();
    const job = makeJob();
    await q.enqueue(job);
    const reserved = await q.reserve(NOW);
    const result = await processJob(
      q,
      reserved ?? job,
      async () => {
        throw new Error('kaboom');
      },
      NOW,
    );
    expect(result.status).toBe('HELD_FOR_REVIEW');
    expect(q.reconciliationCount()).toBe(1);
    expect(q.inFlightCount()).toBe(0);
    expect(await q.size()).toBe(0);
  });

  it('releases the reservation on retry and never duplicates the job', async () => {
    const q = new InMemoryQueue();
    const job = makeJob();
    await q.enqueue(job);
    const reserved = await q.reserve(NOW);
    const result = await processJob(
      q,
      reserved ?? job,
      async () => ({ ok: false, failureClass: 'CLEAN_RETRYABLE', reason: 'X' }),
      NOW,
    );
    expect(result.status).toBe('RETRIED');
    expect(q.inFlightCount()).toBe(0);
    expect(await q.size()).toBe(1);
    await q.enqueue({ ...job, attempt: 9 });
    expect(await q.size()).toBe(1);
  });

  it('loop is single-flight and drains on stop', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let release: (() => void) | null = null;
    const loop = createWorkerLoop({
      intervalMs: 5,
      tick: async () => {
        calls += 1;
        await new Promise<void>((r) => {
          release = r;
        });
      },
      onTickError: () => undefined,
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(5);
    await vi.advanceTimersByTimeAsync(5);
    await vi.advanceTimersByTimeAsync(5);
    expect(calls).toBe(1);
    expect(loop.isTickInFlight()).toBe(true);
    const stopP = loop.stop();
    release?.();
    await stopP;
    expect(loop.isRunning()).toBe(false);
    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// DEF-007 — strict boolean env parsing
// ---------------------------------------------------------------------------
describe('independent: DEF-007 strict boolean flag', () => {
  it('rejects a non-boolean string instead of coercing truthy', () => {
    expect(() => loadConfig({ API_HUB_OUTBOUND_DELIVERY_DISABLED: 'yes' })).toThrow();
    const cfg = loadConfig({ API_HUB_OUTBOUND_DELIVERY_DISABLED: 'false' });
    expect(cfg.API_HUB_OUTBOUND_DELIVERY_DISABLED).toBe(false);
    const dflt = loadConfig({});
    expect(dflt.API_HUB_OUTBOUND_DELIVERY_DISABLED).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// DEF-008 — API replay guard + signature key binding (HTTP boundary)
// ---------------------------------------------------------------------------
describe('independent: DEF-008 API replay + key binding', () => {
  it('rejects a replayed envelope and allows a distinct nonce', async () => {
    const config = loadConfig({ API_HUB_ENV: 'development' });
    const app = buildApp({
      config,
      resolveSecret: (k) => (k === TEST_KEY_ID ? TEST_SECRET : null),
    });
    await app.ready();
    const { envelope } = signedRequest({}, Date.now());
    const first = await app.inject({ method: 'POST', url: '/v1/validate', payload: envelope });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({ method: 'POST', url: '/v1/validate', payload: envelope });
    expect(second.statusCode).toBe(401);
    expect(second.json().error).toBe('NONCE_REPLAYED');

    const other = signedRequest({ nonce: 'nonce-distinct-0000000001' }, Date.now());
    const third = await app.inject({
      method: 'POST',
      url: '/v1/validate',
      payload: other.envelope,
    });
    expect(third.statusCode).toBe(200);
    await app.close();
  });

  it('rejects an envelope whose signature.keyId differs from envelope.keyId', async () => {
    const config = loadConfig({ API_HUB_ENV: 'development' });
    const app = buildApp({
      config,
      resolveSecret: (k) => (k === TEST_KEY_ID ? TEST_SECRET : null),
    });
    await app.ready();
    const { envelope } = signedRequest({}, Date.now());
    const forged = { ...envelope, signature: { ...envelope.signature, keyId: 'other-key' } };
    const res = await app.inject({ method: 'POST', url: '/v1/validate', payload: forged });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('SIGNATURE_INVALID');
    await app.close();
  });

  it('replay guard is bounded and scoped', () => {
    const g = new InMemoryReplayGuard({ maxEntries: 3, now: () => NOW });
    expect(g.consume('svc-a', 'n1')).toBe(true);
    expect(g.consume('svc-a', 'n1')).toBe(false);
    expect(g.consume('svc-b', 'n1')).toBe(true); // different scope
    g.consume('svc-a', 'n2');
    g.consume('svc-a', 'n3');
    g.consume('svc-a', 'n4');
    expect(g.size()).toBeLessThanOrEqual(3);
  });
});

// ---------------------------------------------------------------------------
// DEF-010/011 — shutdown handler idempotent + observability safe keys
// ---------------------------------------------------------------------------
describe('independent: DEF-010/011 lifecycle + observability', () => {
  it('shutdown handler closes exactly once', async () => {
    let closes = 0;
    const target = {
      close: async () => {
        closes += 1;
        return undefined;
      },
    };
    const shutdown = createShutdownHandler(target);
    await Promise.all([shutdown(), shutdown(), shutdown()]);
    expect(closes).toBe(1);
  });

  it('startup metadata keys are allow-listed', () => {
    expect(SAFE_METADATA_KEYS.has('environment')).toBe(true);
    expect(SAFE_METADATA_KEYS.has('outboundDeliveryDisabled')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Administrative MFA / authorization / audit integrity (Convex)
// ---------------------------------------------------------------------------
const PRODUCT = 'arma-system-360';
const SERVICE = 'arma-system-360';
const TENANT = 'SYNTH-TENANT-A';
const ENV = 'PRODUCTION';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';
const CRED_REF = 'key-arma-0001';

function registerArgs(over: Record<string, unknown> = {}) {
  return {
    productId: PRODUCT,
    tenantId: TENANT,
    environment: ENV,
    hubRoutingIdentity: SERVICE,
    allowedScopes: [SCOPE],
    allowedOperations: [OP],
    credentialReference: CRED_REF,
    contractVersion: '1.0.0',
    ...over,
  };
}

async function seedAdmin(
  t: TestConvex,
  principalId: string,
  principalType: 'HUMAN' | 'SERVICE' = 'HUMAN',
): Promise<void> {
  await seedAuthorization(t, {
    principalId,
    principalType,
    roles: ['admin'],
    global: false,
    serviceIds: [SERVICE],
    environments: [ENV],
  });
}

describe('independent: administrative MFA + audit', () => {
  it('denies password-only admin, accepts MFA admin, denies SERVICE admin with MFA', async () => {
    const t = setup();
    await seedAdmin(t, 'human-admin');
    await seedAdmin(t, 'svc-admin', 'SERVICE');

    const noMfa = await t
      .withIdentity(identityWithoutMfa('human-admin'))
      .mutation(internal.productOnboardings.register, registerArgs())
      .then(() => 'ok')
      .catch((e: unknown) => (e as Error).message);
    expect(noMfa).not.toBe('ok');

    const svcWithMfa = await t
      .withIdentity(identity('svc-admin'))
      .mutation(internal.productOnboardings.register, registerArgs())
      .then(() => 'ok')
      .catch((e: unknown) => (e as Error).message);
    expect(svcWithMfa).not.toBe('ok');

    const forgedIssuer = await t
      .withIdentity({ subject: 'human-admin', issuer: 'https://evil.example', amr: ['pwd', 'otp'] })
      .mutation(internal.productOnboardings.register, registerArgs())
      .then(() => 'ok')
      .catch((e: unknown) => (e as Error).message);
    expect(forgedIssuer).not.toBe('ok');

    const ok = await t
      .withIdentity(identity('human-admin'))
      .mutation(internal.productOnboardings.register, registerArgs());
    expect(typeof ok).toBe('string');

    const audits = await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
    const reg = audits.find((a) => a.action === 'onboarding.register');
    expect(reg?.actor).toBe('human-admin');
    expect(reg?.outcome).toBe('SUCCESS');
  });

  it('accepts acr=mfa assurance claim', async () => {
    const t = setup();
    await seedAdmin(t, 'acr-admin');
    const ok = await t
      .withIdentity({ subject: 'acr-admin', issuer: TRUSTED_ISSUER, acr: 'mfa' })
      .mutation(internal.productOnboardings.register, registerArgs());
    expect(typeof ok).toBe('string');
  });
});
