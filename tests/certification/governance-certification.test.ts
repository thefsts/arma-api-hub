// ARMA API Hub — QA certification: GOVERNANCE (§5 of the Chat 4 directive).
//
// This suite certifies the governance control-to-worker path against the
// properties required for release:
//
//   allowed dispatch, denied dispatch, connector kill switch, control-plane
//   kill switch, vendor shutdown, spend-limit hold, onboarding suspension,
//   credential revocation, temporary hold and release, routing-gate outage,
//   retryable transport failure, ambiguous delivery quarantine, no
//   unauthorized forwarding, no duplicate cost event, preserved correlation
//   and causation.
//
// The chain under test is the REAL one:
//
//   server-authoritative control record
//     -> REAL Convex internal query `internal.productOnboardings.route`
//       -> governed worker (`createGovernedWorker`)
//         -> durable queue disposition (HELD / DEAD_LETTERED / HELD_FOR_REVIEW /
//            RETRIED / ACKED)
//
// Only the Compliance Core transport (an out-of-process dependency) is a spy.
// All tenants, identities and secrets are SYNTHETIC DEVELOPMENT values.

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  GLOBAL_ADMIN,
  identity,
  seedAuthorization,
  seedCredentialVersion,
  seedGlobalAdmin,
  setup,
  type TestConvex,
} from '../convex/helpers.js';
import {
  API_VERSION,
  CONNECTOR_ID,
  CONTRACT_VERSION,
  CRED_REF,
  ENV_DEV,
  HUB_ROUTER,
  NOW,
  OP,
  PRODUCT,
  ROUTING_IDENTITY,
  SCOPE,
  TENANT_A,
  VENDOR_ID,
} from './helpers.js';
import {
  buildGovernedEnvelope,
  type ComplianceCoreTransport,
  type GovernedRequest,
  type RoutingDecision,
  type RoutingGateRequest,
  type TransportResult,
} from '@arma/compliance-core-client';
import {
  createGovernedWorker,
  InMemoryQueue,
  type GovernedBoundary,
  type GovernedDispatchJobPayload,
  type Job,
  type Queue,
} from '@arma/worker';

const BILLING_PERIOD = '2023-11';
const SECRET = 'synthetic-governance-secret';
const REQUEST_ID = 'req-00000001';
const CORRELATION_ID = 'corr-00000001';
const CAUSATION_ID = 'caus-00000001';
const IDEMPOTENCY_KEY = 'idem-00000001';
const RESOURCE_ID = 'RES-1';

type Router = ReturnType<TestConvex['withIdentity']>;

async function seedRouter(t: TestConvex): Promise<Router> {
  await seedAuthorization(t, {
    principalId: HUB_ROUTER,
    principalType: 'HUMAN',
    roles: ['admin'],
    serviceIds: [ROUTING_IDENTITY],
    environments: [ENV_DEV],
  });
  return t.withIdentity(identity(HUB_ROUTER));
}

async function register(router: Router, over: Record<string, unknown> = {}): Promise<string> {
  return (await router.mutation(internal.productOnboardings.register, {
    productId: PRODUCT,
    tenantId: TENANT_A,
    environment: ENV_DEV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    allowedScopes: [SCOPE],
    allowedOperations: [OP],
    credentialReference: CRED_REF,
    contractVersion: CONTRACT_VERSION,
    ...over,
  })) as string;
}

async function activate(router: Router, onboardingId: string): Promise<void> {
  for (const to of ['REVIEWED', 'APPROVED', 'PROVISIONED', 'VERIFIED', 'ACTIVE']) {
    await router.mutation(internal.productOnboardings.advanceState, { onboardingId, to });
  }
}

async function seedConnector(router: Router): Promise<void> {
  await router.mutation(internal.costVendors.registerSubscription, {
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    serviceId: ROUTING_IDENTITY,
    plan: 'synthetic-plan',
    lifecycle: 'ACTIVE',
    monthlyBaseMinor: 0,
    currency: 'USD',
  });
}

function routeRequest(over: Partial<RoutingGateRequest> = {}): RoutingGateRequest {
  return {
    productId: PRODUCT,
    tenantId: TENANT_A,
    environment: ENV_DEV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    operation: OP,
    scope: SCOPE,
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
    ...over,
  };
}

function signedEnvelope(
  over: Partial<Parameters<typeof buildGovernedEnvelope>[0]> = {},
): GovernedRequest {
  return buildGovernedEnvelope({
    apiVersion: API_VERSION,
    tenantId: TENANT_A,
    serviceIdentityId: ROUTING_IDENTITY,
    productId: PRODUCT,
    environment: ENV_DEV,
    action: OP,
    resourceType: 'applicabilityAssessment',
    resourceId: RESOURCE_ID,
    timestamp: NOW,
    nonce: 'nonce-0123456789abcdef',
    requestId: REQUEST_ID,
    correlationId: CORRELATION_ID,
    idempotencyKey: IDEMPOTENCY_KEY,
    payload: { asOf: '2026-09-16' },
    secret: SECRET,
    ...over,
  });
}

function spyTransport(
  result: TransportResult = {
    ok: true,
    body: '{"accepted":true}',
    correlationId: CORRELATION_ID,
  },
): { transport: ComplianceCoreTransport; calls: GovernedRequest[] } {
  const calls: GovernedRequest[] = [];
  return {
    calls,
    transport: {
      forward: async (signed: GovernedRequest) => {
        calls.push(signed);
        return result;
      },
      health: async () => ({
        status: 'AVAILABLE',
        killSwitchEngaged: false,
        contractVersion: '1.0.0',
      }),
    },
  };
}

function boundaryFor(router: Router, transport: ComplianceCoreTransport): GovernedBoundary {
  return {
    resolveRoute: async (request: RoutingGateRequest, now: number): Promise<RoutingDecision> =>
      (await router.query(internal.productOnboardings.route, {
        ...request,
        now,
      })) as RoutingDecision,
    resolveCredential: async (reference: string) => ({
      keyId: reference,
      algorithm: 'ed25519',
      secret: SECRET,
    }),
    transport,
  };
}

class RecordingQueue<T> implements Queue<T> {
  readonly inner = new InMemoryQueue<T>();
  readonly held: Array<{ job: Job<T>; reason: string }> = [];
  readonly dead: Array<{ job: Job<T>; reason: string }> = [];
  readonly quarantined: Array<{ job: Job<T>; reason: string }> = [];

  enqueue(job: Job<T>): Promise<void> {
    return this.inner.enqueue(job);
  }
  reserve(now: number): Promise<Job<T> | null> {
    return this.inner.reserve(now);
  }
  reschedule(job: Job<T>): Promise<void> {
    return this.inner.reschedule(job);
  }
  ack(jobId: string): Promise<void> {
    return this.inner.ack(jobId);
  }
  deadLetter(job: Job<T>, reason: string): Promise<void> {
    this.dead.push({ job, reason });
    return this.inner.deadLetter(job, reason);
  }
  hold(job: Job<T>, reason: string): Promise<void> {
    this.held.push({ job, reason });
    return this.inner.hold(job, reason);
  }
  holdForReconciliation(job: Job<T>, reason: string): Promise<void> {
    this.quarantined.push({ job, reason });
    return this.inner.holdForReconciliation(job, reason);
  }
  release(now: number): Promise<number> {
    return this.inner.release(now);
  }
  size(): Promise<number> {
    return this.inner.size();
  }
}

function job(
  payload: GovernedDispatchJobPayload,
  over: Partial<Job<GovernedDispatchJobPayload>> = {},
): Job<GovernedDispatchJobPayload> {
  return {
    jobId: 'job-00000001',
    type: 'governed.dispatch',
    payload,
    attempt: 0,
    maxAttempts: 5,
    enqueuedAt: NOW,
    availableAt: NOW,
    ...over,
  };
}

function payload(): GovernedDispatchJobPayload {
  return { request: routeRequest(), signed: signedEnvelope(), governedBody: '{}' };
}

async function activeSetup(t: TestConvex): Promise<{ router: Router; onboardingId: string }> {
  const router = await seedRouter(t);
  const onboardingId = await register(router);
  await activate(router, onboardingId);
  // SEC-01: the routing gate requires an ACTIVE provisioned credential version
  // bound to the service identity for the referenced credential key.
  await seedCredentialVersion(t, CRED_REF, ROUTING_IDENTITY);
  await seedConnector(router);
  return { router, onboardingId };
}

function workerFor(router: Router, transport: ComplianceCoreTransport) {
  const queue = new RecordingQueue<GovernedDispatchJobPayload>();
  const worker = createGovernedWorker({
    queue,
    clock: () => NOW,
    boundary: boundaryFor(router, transport),
  });
  return { queue, worker };
}

// ============================================================================
// 1. Allowed and denied dispatch
// ============================================================================

describe('governance certification: dispatch', () => {
  it('dispatches an authorized job exactly once (allowed dispatch)', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
    expect(queue.held).toHaveLength(0);
    expect(queue.dead).toHaveLength(0);
    // A second pass finds nothing to do: no duplicate delivery.
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('dead-letters a denied dispatch and never forwards it', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    const denied: GovernedDispatchJobPayload = {
      request: routeRequest({ operation: 'compliance.record.delete' }),
      signed: signedEnvelope(),
      governedBody: '{}',
    };
    await queue.enqueue(job(denied));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
    expect(queue.dead).toHaveLength(1);
    expect(queue.dead[0]?.reason).toContain('UNKNOWN_OPERATION');
  });
});

// ============================================================================
// 2. Kill switches (connector + control plane)
// ============================================================================

describe('governance certification: kill switches', () => {
  it('a connector kill switch holds the job budget-free, then resumes on release', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    await router.mutation(internal.killSwitches.engage, {
      scope: 'CONNECTOR',
      targetId: CONNECTOR_ID,
      reason: 'synthetic-drill',
      engagedBy: 'operator-1',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    const held = await worker.runOnce(NOW);
    expect(held?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('KILL_SWITCH_ENGAGED');
    expect(queue.held[0]?.job.attempt).toBe(0);

    await router.mutation(internal.killSwitches.release, {
      scope: 'CONNECTOR',
      targetId: CONNECTOR_ID,
    });
    expect(await worker.releaseHeld(NOW)).toBe(1);
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });

  it('a control-plane kill switch holds the job and resumes on release', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    await router.mutation(internal.killSwitches.engage, {
      scope: 'CONTROL_PLANE',
      targetId: 'global',
      reason: 'synthetic-drill',
      engagedBy: 'operator-1',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.job.attempt).toBe(0);

    await router.mutation(internal.killSwitches.release, {
      scope: 'CONTROL_PLANE',
      targetId: 'global',
    });
    expect(await worker.releaseHeld(NOW)).toBe(1);
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });
});

// ============================================================================
// 3. Vendor shutdown
// ============================================================================

describe('governance certification: vendor shutdown', () => {
  it('an ACTIVE vendor shutdown holds the job and resumes on release', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const shutdownId = (await router.mutation(internal.costControls.activateShutdown, {
      vendorId: VENDOR_ID,
      reason: 'vendor-incident',
      activatedBy: 'operator-1',
    })) as string;

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('VENDOR_SHUTDOWN');
    expect(queue.held[0]?.job.attempt).toBe(0);

    await router.mutation(internal.costControls.releaseShutdown, {
      shutdownId,
      releasedBy: 'operator-1',
    });
    expect(await worker.releaseHeld(NOW)).toBe(1);
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });
});

// ============================================================================
// 4. Spend-limit hold
// ============================================================================

describe('governance certification: spend-limit hold', () => {
  async function withLimit(
    action: 'BLOCK' | 'THROTTLE' | 'WARN',
    consumed: number,
  ): Promise<Router> {
    const t = setup();
    const { router } = await activeSetup(t);
    await router.mutation(internal.costControls.createSpendingLimit, {
      connectorId: CONNECTOR_ID,
      vendorId: VENDOR_ID,
      billingPeriod: BILLING_PERIOD,
      limitMinor: 100,
      currency: 'USD',
      action,
    });
    if (consumed > 0) {
      await router.mutation(internal.costControls.evaluateSpendingLimit, {
        connectorId: CONNECTOR_ID,
        billingPeriod: BILLING_PERIOD,
        incrementalMinor: consumed,
        warningPct: 80,
        actor: 'operator-1',
      });
    }
    return router;
  }

  it('a BLOCK limit at/over the limit holds the job budget-free', async () => {
    const router = await withLimit('BLOCK', 150);
    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('SPEND_LIMIT_BLOCKED');
    expect(queue.held[0]?.job.attempt).toBe(0);
  });

  it('a THROTTLE limit at/over the limit holds the job', async () => {
    const router = await withLimit('THROTTLE', 150);
    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
  });

  it('a BLOCK limit below the limit allows dispatch', async () => {
    const router = await withLimit('BLOCK', 50);
    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });
});

// ============================================================================
// 5. Onboarding suspension
// ============================================================================

describe('governance certification: onboarding suspension', () => {
  it('a SUSPENDED onboarding holds the job budget-free', async () => {
    const t = setup();
    const { router, onboardingId } = await activeSetup(t);
    await router.mutation(internal.productOnboardings.setLifecycleState, {
      onboardingId,
      state: 'SUSPENDED',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('INTEGRATION_INACTIVE');
    expect(queue.held[0]?.job.attempt).toBe(0);
    // The accepted job is preserved, not discarded.
    expect(queue.dead).toHaveLength(0);
  });
});

// ============================================================================
// 6. Credential revocation (permanent, unbypassable)
// ============================================================================

describe('governance certification: credential revocation', () => {
  it('a revoked credential dead-letters the job and is never forwarded', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const version = (await router.mutation(internal.credentials.createVersion, {
      serviceId: ROUTING_IDENTITY,
      keyId: CRED_REF,
      algorithm: 'ed25519',
    })) as number;
    await router.mutation(internal.credentials.activate, { keyId: CRED_REF, version });
    await router.mutation(internal.credentials.revoke, {
      keyId: CRED_REF,
      version,
      reason: 'synthetic-compromise',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
    expect(queue.held).toHaveLength(0);
    expect(queue.dead[0]?.reason).toContain('CREDENTIAL_REVOKED');

    // A release cannot resurrect a permanently revoked job.
    expect(await worker.releaseHeld(NOW)).toBe(0);
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('revocation is not bypassed by a released kill switch', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const version = (await router.mutation(internal.credentials.createVersion, {
      serviceId: ROUTING_IDENTITY,
      keyId: CRED_REF,
      algorithm: 'ed25519',
    })) as number;
    await router.mutation(internal.credentials.activate, { keyId: CRED_REF, version });
    await router.mutation(internal.credentials.revoke, {
      keyId: CRED_REF,
      version,
      reason: 'synthetic-compromise',
    });
    await router.mutation(internal.killSwitches.engage, {
      scope: 'CONTROL_PLANE',
      targetId: 'global',
      reason: 'drill',
      engagedBy: 'operator-1',
    });
    await router.mutation(internal.killSwitches.release, {
      scope: 'CONTROL_PLANE',
      targetId: 'global',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
  });
});

// ============================================================================
// 7. Temporary hold and release
// ============================================================================

describe('governance certification: temporary hold and release', () => {
  it('preserves job identity and retry budget across hold and release, then dispatches once', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    await router.mutation(internal.killSwitches.engage, {
      scope: 'SERVICE',
      targetId: ROUTING_IDENTITY,
      reason: 'synthetic-drill',
      engagedBy: 'operator-1',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    await worker.runOnce(NOW);

    expect(queue.held).toHaveLength(1);
    expect(queue.held[0]?.job.jobId).toBe('job-00000001');
    expect(queue.held[0]?.job.attempt).toBe(0);
    expect(calls).toHaveLength(0);

    await router.mutation(internal.killSwitches.release, {
      scope: 'SERVICE',
      targetId: ROUTING_IDENTITY,
    });
    expect(await worker.releaseHeld(NOW)).toBe(1);
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
    // No duplicate cost/dispatch after release.
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

// ============================================================================
// 8. Routing-gate outage
// ============================================================================

describe('governance certification: routing-gate outage', () => {
  it('a routing gate that throws holds the job budget-free and never forwards', async () => {
    const t = setup();
    await activeSetup(t);
    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: {
        resolveRoute: async () => {
          throw new Error('gate temporarily unavailable');
        },
        resolveCredential: async (reference) => ({
          keyId: reference,
          algorithm: 'ed25519',
          secret: SECRET,
        }),
        transport,
      },
    });

    await queue.enqueue(job(payload()));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('ROUTING_GATE_ERROR');
    expect(queue.held[0]?.job.attempt).toBe(0);
    expect(queue.dead).toHaveLength(0);
  });
});

// ============================================================================
// 9. Retryable transport failure
// ============================================================================

describe('governance certification: retryable transport failure', () => {
  it('retries a clean retryable failure with bounded backoff and preserves correlation', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const { transport, calls } = spyTransport({
      ok: false,
      error: {
        schemaVersion: '1.0.0',
        error: 'CORE_UNAVAILABLE',
        errorClass: 'TRANSPORT',
        message: 'temporary upstream failure',
        requestId: REQUEST_ID,
        retryable: true,
      },
      retryable: true,
      ambiguous: false,
    });
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));

    // Attempt 0: clean retryable -> RETRIED with first backoff (1_000 ms).
    const first = await worker.runOnce(NOW);
    expect(first?.status).toBe('RETRIED');
    expect(first?.nextAvailableAt).toBe(NOW + 1_000);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.correlationId).toBe(CORRELATION_ID);
    expect(calls[0]?.idempotencyKey).toBe(IDEMPOTENCY_KEY);

    // Not ready before the backoff elapses.
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(1);

    // Attempt 1 at the scheduled time: second backoff (5_000 ms) proves the
    // attempt budget advanced and the same correlation/idempotency were kept.
    const second = await worker.runOnce(NOW + 1_000);
    expect(second?.status).toBe('RETRIED');
    expect(second?.nextAvailableAt).toBe(NOW + 1_000 + 5_000);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.correlationId).toBe(CORRELATION_ID);
    expect(calls[1]?.idempotencyKey).toBe(IDEMPOTENCY_KEY);
  });

  it('dead-letters once the retry budget is exhausted', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const { transport, calls } = spyTransport({
      ok: false,
      error: {
        schemaVersion: '1.0.0',
        error: 'CORE_UNAVAILABLE',
        errorClass: 'TRANSPORT',
        message: 'temporary upstream failure',
        requestId: REQUEST_ID,
        retryable: true,
      },
      retryable: true,
      ambiguous: false,
    });
    const { queue, worker } = workerFor(router, transport);

    // Start already at the maximum attempt budget.
    await queue.enqueue(job(payload(), { attempt: 5 }));
    const result = await worker.runOnce(NOW);
    expect(result?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(1);
    expect(queue.dead).toHaveLength(1);
  });
});

// ============================================================================
// 10. Ambiguous delivery quarantine
// ============================================================================

describe('governance certification: ambiguous delivery quarantine', () => {
  it('quarantines an ambiguous outcome and never auto-replays it', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const { transport, calls } = spyTransport({
      ok: false,
      error: {
        schemaVersion: '1.0.0',
        error: 'CORE_TIMEOUT',
        errorClass: 'TRANSPORT',
        message: 'timed out after send',
        requestId: REQUEST_ID,
        retryable: false,
      },
      retryable: false,
      ambiguous: true,
    });
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('HELD_FOR_REVIEW');
    expect(calls).toHaveLength(1);
    expect(queue.quarantined).toHaveLength(1);
    expect(queue.held).toHaveLength(0);
    expect(queue.dead).toHaveLength(0);

    // Quarantined work is never auto-replayed and cannot be released by a
    // governance release.
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(await worker.releaseHeld(NOW)).toBe(0);
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

// ============================================================================
// 11. No unauthorized forwarding
// ============================================================================

describe('governance certification: no unauthorized forwarding', () => {
  it('never touches the transport for a denied or held job', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    await router.mutation(internal.killSwitches.engage, {
      scope: 'CONNECTOR',
      targetId: CONNECTOR_ID,
      reason: 'synthetic-drill',
      engagedBy: 'operator-1',
    });

    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);

    // A denied (terminal) job also never forwards.
    const denied: GovernedDispatchJobPayload = {
      request: routeRequest({ scope: 'compliance.write' }),
      signed: signedEnvelope(),
      governedBody: '{}',
    };
    await queue.enqueue(job(denied, { jobId: 'job-00000002' }));
    expect((await worker.runOnce(NOW))?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
  });
});

// ============================================================================
// 12. No duplicate cost event + preserved correlation and causation
// ============================================================================

describe('governance certification: cost events and traceability', () => {
  const baseCostEvent = {
    sourceHub: 'ARMA_API_HUB' as const,
    eventVersion: '1.0.0',
    schemaVersion: '1.0.0',
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    systemId: 'sys_example',
    serviceId: 'arma-sentinel',
    correlationId: CORRELATION_ID,
    causationId: CAUSATION_ID,
    requestId: REQUEST_ID,
    quantity: 1,
    unitType: 'REQUEST' as const,
    unitPriceMinor: 25,
    currency: 'USD',
    pricingVersionId: 'prc_example_00000001',
    costStatus: 'FINALIZED' as const,
    calculationVersion: '1.0.0',
    effectiveDate: NOW,
    auditRef: 'aud_example_00000001',
    billingPeriod: BILLING_PERIOD,
  };

  async function admin(t: TestConvex) {
    await seedGlobalAdmin(t);
    return t.withIdentity(identity(GLOBAL_ADMIN));
  }

  it('records exactly one cost event across a duplicate replay (no duplicate cost)', async () => {
    const t = setup();
    const adminClient = await admin(t);

    const first = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(first.status).toBe('RECORDED');

    const replay = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(replay.status).toBe('DUPLICATE');

    const rows = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
  });

  it('preserves correlation and causation on the authoritative cost event', async () => {
    const t = setup();
    const adminClient = await admin(t);

    await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });

    const stored = await adminClient.query(internal.costEvents.getCostEvent, {
      costEventId: 'ce-00000001',
    });
    expect(stored?.correlationId).toBe(CORRELATION_ID);
    expect(stored?.causationId).toBe(CAUSATION_ID);
    expect(stored?.requestId).toBe(REQUEST_ID);
    expect(stored?.idempotencyKey).toBe(IDEMPOTENCY_KEY);
  });

  it('preserves correlation on the envelope forwarded to the Compliance Core', async () => {
    const t = setup();
    const { router } = await activeSetup(t);
    const { transport, calls } = spyTransport();
    const { queue, worker } = workerFor(router, transport);

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.correlationId).toBe(CORRELATION_ID);
    expect(calls[0]?.requestId).toBe(REQUEST_ID);
  });
});
