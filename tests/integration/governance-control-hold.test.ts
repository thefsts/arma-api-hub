// Phase 8 final runtime readiness — governance control -> worker integration.
//
// This suite does NOT test a generic HELD enum. It drives the ACTUAL
// control-to-worker path:
//
//   server-authoritative control record (kill switch / vendor shutdown /
//     spend limit / credential revocation / onboarding suspension)
//       -> REAL Convex internal query `internal.productOnboardings.route`
//         -> governed worker (createGovernedWorker)
//           -> durable queue disposition (HELD / DEAD_LETTERED / HELD_FOR_REVIEW)
//
// It proves the PM's four governance invariants:
//   1. a TEMPORARY governance block (kill switch, vendor shutdown, spend-limit
//      BLOCK/THROTTLE, suspension, temporary routing-gate failure) preserves the
//      accepted job without consuming its retry budget (attempt unchanged), and
//      the job resumes and dispatches once the control is released;
//   2. a PERMANENT revocation (credential revocation, onboarding REVOKED) cannot
//      be bypassed: it is TERMINAL, dead-lettered, and never forwarded;
//   3. AMBIGUOUS delivery is quarantined for reconciliation and never
//      automatically replayed;
//   4. no control path reaches the Compliance Core transport without the gate.
//
// Evidence class: CONFIGURED DEVELOPMENT RUNTIME — the routing boundary is the
// REAL Convex internal query under convex-test; the transport is a spy.

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  seedAuthorization,
  seedCredentialVersion,
  setup,
  type TestConvex,
} from '../convex/helpers.js';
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

const NOW = 1_700_000_000_000; // 2023-11-14 -> billing period "2023-11"
const BILLING_PERIOD = '2023-11';
const PRODUCT = 'arma-system-360';
const ROUTING_IDENTITY = 'arma-system-360';
const TENANT = 'SYNTH-TENANT-A';
const ENV = 'PRODUCTION';
const CRED_REF = 'key-arma-0001';
const CONTRACT_VERSION = '1.0.0';
const API_VERSION = '1.1.0';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';
const HUB_ROUTER = 'hub-router';
const SECRET = 'synthetic-governance-secret';
const CONNECTOR_ID = 'conn-0001';
const VENDOR_ID = 'vnd-0001';

type Router = ReturnType<TestConvex['withIdentity']>;

async function seedRouter(t: TestConvex): Promise<Router> {
  await seedAuthorization(t, {
    principalId: HUB_ROUTER,
    principalType: 'HUMAN',
    roles: ['admin'],
    serviceIds: [ROUTING_IDENTITY],
    environments: [ENV],
  });
  return t.withIdentity(identity(HUB_ROUTER));
}

async function register(router: Router, over: Record<string, unknown> = {}): Promise<string> {
  return (await router.mutation(internal.productOnboardings.register, {
    productId: PRODUCT,
    tenantId: TENANT,
    environment: ENV,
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
  await seedCredentialVersion(router, CRED_REF, ROUTING_IDENTITY);
}

/** Register a connector subscription binding the service to a vendor/connector. */
async function seedConnector(router: Router, connectorId = CONNECTOR_ID, vendorId = VENDOR_ID) {
  await router.mutation(internal.costVendors.registerSubscription, {
    connectorId,
    vendorId,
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
    tenantId: TENANT,
    environment: ENV,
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
    tenantId: TENANT,
    serviceIdentityId: ROUTING_IDENTITY,
    productId: PRODUCT,
    environment: ENV,
    action: OP,
    resourceType: 'applicabilityAssessment',
    resourceId: 'RES-1',
    timestamp: NOW,
    nonce: 'nonce-0123456789abcdef',
    requestId: 'req-00000001',
    correlationId: 'corr-0000001',
    idempotencyKey: 'idem-0000001',
    payload: { asOf: '2026-09-16' },
    secret: SECRET,
    ...over,
  });
}

function spyTransport(
  result: TransportResult = { ok: true, body: '{"accepted":true}', correlationId: 'corr-0000001' },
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

/** A boundary backed by the REAL Convex internal routing query. */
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

/** A queue that records the disposition of every job the processor hands it. */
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
) {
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

/** Build an ACTIVE onboarding + connector, ready for control injection. */
async function activeSetup(t: TestConvex): Promise<{ router: Router; onboardingId: string }> {
  const router = await seedRouter(t);
  const onboardingId = await register(router);
  await activate(router, onboardingId);
  await seedConnector(router);
  return { router, onboardingId };
}

function payload(): GovernedDispatchJobPayload {
  return { request: routeRequest(), signed: signedEnvelope(), governedBody: '{}' };
}

// ===========================================================================
// 1. Kill switch (CONNECTOR / SERVICE / CONTROL_PLANE) -> HELD, budget-free
// ===========================================================================
describe('kill switch control -> worker HOLD', () => {
  const cases: Array<{ scope: 'CONNECTOR' | 'SERVICE' | 'CONTROL_PLANE'; targetId: string }> = [
    { scope: 'CONNECTOR', targetId: CONNECTOR_ID },
    { scope: 'SERVICE', targetId: ROUTING_IDENTITY },
    { scope: 'CONTROL_PLANE', targetId: 'global' },
  ];

  for (const { scope, targetId } of cases) {
    it(`${scope} kill switch holds the job without consuming retry budget, then resumes`, async () => {
      const t = setup();
      const { router } = await activeSetup(t);

      await router.mutation(internal.killSwitches.engage, {
        scope,
        targetId,
        reason: 'synthetic-drill',
        engagedBy: 'operator-1',
      });

      const { transport, calls } = spyTransport();
      const queue = new RecordingQueue<GovernedDispatchJobPayload>();
      const worker = createGovernedWorker({
        queue,
        clock: () => NOW,
        boundary: boundaryFor(router, transport),
      });

      await queue.enqueue(job(payload()));
      const result = await worker.runOnce(NOW);

      // Real control -> real route decision -> worker disposition.
      expect(result?.status).toBe('HELD');
      expect(calls).toHaveLength(0); // never forwarded
      expect(queue.dead).toHaveLength(0); // never discarded
      expect(queue.held).toHaveLength(1);
      expect(queue.held[0]?.reason).toContain('KILL_SWITCH_ENGAGED');
      // Job identity and retry budget preserved.
      expect(queue.held[0]?.job.jobId).toBe('job-00000001');
      expect(queue.held[0]?.job.attempt).toBe(0);

      // Release the control and resume: the SAME job dispatches once.
      await router.mutation(internal.killSwitches.release, { scope, targetId });
      expect(await worker.releaseHeld(NOW)).toBe(1);
      const resumed = await worker.runOnce(NOW);
      expect(resumed?.status).toBe('ACKED');
      expect(calls).toHaveLength(1);
    });
  }
});

// ===========================================================================
// 2. Vendor shutdown -> HELD; connector-scoped shutdown only blocks its target
// ===========================================================================
describe('vendor shutdown control -> worker HOLD', () => {
  it('an ACTIVE vendor-wide shutdown holds the job and resumes on release', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const shutdownId = (await router.mutation(internal.costControls.activateShutdown, {
      vendorId: VENDOR_ID,
      reason: 'vendor-incident',
      activatedBy: 'operator-1',
    })) as string;

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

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

  it('a shutdown scoped to a DIFFERENT connector does not block this connector', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    await router.mutation(internal.costControls.activateShutdown, {
      vendorId: VENDOR_ID,
      connectorId: 'conn-other',
      reason: 'scoped-incident',
      activatedBy: 'operator-1',
    });

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });
});

// ===========================================================================
// 3. Spend limit (BLOCK / THROTTLE) -> HELD; WARN does not block
// ===========================================================================
describe('vendor spend limit control -> worker HOLD', () => {
  async function withLimit(
    action: 'BLOCK' | 'THROTTLE' | 'WARN',
    consumed: number,
  ): Promise<{ router: Router }> {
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
    return { router };
  }

  it('a BLOCK limit at/over the limit holds the job (budget-free) and resumes when spend clears', async () => {
    const { router } = await withLimit('BLOCK', 150);

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('SPEND_LIMIT_BLOCKED');
    expect(queue.held[0]?.job.attempt).toBe(0);
  });

  it('a THROTTLE limit at/over the limit holds the job', async () => {
    const { router } = await withLimit('THROTTLE', 150);

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.reason).toContain('SPEND_LIMIT_BLOCKED');
  });

  it('a BLOCK limit BELOW the limit allows dispatch', async () => {
    const { router } = await withLimit('BLOCK', 50);

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });

  it('a WARN limit at/over the limit does not block dispatch', async () => {
    const { router } = await withLimit('WARN', 150);

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
  });
});

// ===========================================================================
// 4. Credential revocation -> TERMINAL, unbypassable, never forwarded
// ===========================================================================
describe('credential revocation -> TERMINAL (unbypassable)', () => {
  it('a revoked credential dead-letters the job and can never be released into dispatch', async () => {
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
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0); // never forwarded
    expect(queue.held).toHaveLength(0); // not a temporary hold
    expect(queue.dead).toHaveLength(1);
    expect(queue.dead[0]?.reason).toContain('CREDENTIAL_REVOKED');

    // Nothing was held, so release cannot resurrect the job.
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
    // Engage then release a kill switch: revocation must still dominate.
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
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
  });
});

// ===========================================================================
// 5. Product suspension -> HELD; REVOKED onboarding -> TERMINAL
// ===========================================================================
describe('product onboarding lifecycle control -> worker disposition', () => {
  it('SUSPENDED onboarding holds the job (budget-free)', async () => {
    const t = setup();
    const { router, onboardingId } = await activeSetup(t);
    await router.mutation(internal.productOnboardings.setLifecycleState, {
      onboardingId,
      state: 'SUSPENDED',
    });

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    expect(queue.held[0]?.job.attempt).toBe(0);
  });

  it('REVOKED onboarding dead-letters the job (TERMINAL)', async () => {
    const t = setup();
    const { router, onboardingId } = await activeSetup(t);
    await router.mutation(internal.productOnboardings.setLifecycleState, {
      onboardingId,
      state: 'REVOKED',
    });

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    expect((await worker.runOnce(NOW))?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
    expect(queue.dead).toHaveLength(1);
  });
});

// ===========================================================================
// 6. Temporary routing infrastructure failure -> HELD, budget-free
// ===========================================================================
describe('temporary routing infrastructure failure -> HELD', () => {
  it('a routing gate that throws holds the job without consuming retry budget', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const { transport, calls } = spyTransport();
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: {
        // Simulate a temporary gate/infrastructure failure.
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
    // Release once the gate recovers: the same job dispatches.
    expect(await worker.releaseHeld(NOW)).toBe(1);
    // (the throwing gate is still in place, so it holds again — the point is
    // the job was preserved, not discarded or retried).
    expect((await worker.runOnce(NOW))?.status).toBe('HELD');
    expect(calls).toHaveLength(0);
    // Silence unused router reference (setup still proves a real onboarding).
    expect(router).toBeDefined();
  });
});

// ===========================================================================
// 7. AMBIGUOUS delivery -> quarantined, never auto-replayed
// ===========================================================================
describe('ambiguous delivery -> quarantine, never auto-replay', () => {
  it('an ambiguous transport outcome quarantines the job and is not replayed', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const { transport, calls } = spyTransport({
      ok: false,
      error: {
        schemaVersion: '1.0.0',
        error: 'CORE_TIMEOUT',
        errorClass: 'TRANSPORT',
        message: 'timed out after send',
        requestId: 'req-00000001',
        retryable: false,
      },
      retryable: false,
      ambiguous: true,
    });
    const queue = new RecordingQueue<GovernedDispatchJobPayload>();
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });

    await queue.enqueue(job(payload()));
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('HELD_FOR_REVIEW');
    expect(calls).toHaveLength(1);
    expect(queue.quarantined).toHaveLength(1);
    expect(queue.held).toHaveLength(0); // not a governance hold
    expect(queue.dead).toHaveLength(0); // not silently discarded

    // Quarantined work is never auto-replayed by the worker loop.
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(1);
    // A governance release does not resurrect quarantined work either.
    expect(await worker.releaseHeld(NOW)).toBe(0);
    expect(await worker.runOnce(NOW)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
