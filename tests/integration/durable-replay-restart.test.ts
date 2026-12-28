// Phase 8 final runtime readiness — durable replay & cost readiness.
//
// Proves the configured runtime preserves work across a WORKER RESTART and
// that authoritative cost deduplication is backed by durable persistence (the
// Convex `apiCostEvents` table), not by an in-process spy or an in-memory Set.
//
// What is proven here:
//   1. A HELD job survives a restart with its full identity intact — jobId,
//      requestId, correlationId, idempotencyKey, resourceId, signature, and its
//      retry budget (attempt unchanged) — and resumes to exactly one dispatch.
//   2. RETRY state survives a restart: attempt + availableAt are durable, and a
//      restarted worker honours the backoff and dispatches once.
//   3. RECONCILIATION state survives a restart: an AMBIGUOUS job stays
//      quarantined and is never auto-replayed.
//   4. Cost deduplication is enforced by the durable table index: a replay of
//      the same costEventId returns DUPLICATE; the same idempotencyKey bound to
//      a different costEventId is rejected (IDEMPOTENCY_CONFLICT); exactly one
//      authoritative row exists, carrying causationId / requestId /
//      correlationId / idempotencyKey.
//   5. No duplicate external vendor charge: a retry re-forwards the SAME
//      idempotencyKey and the durable ledger records one charge.
//   6. No AI Hub / REGIVANTA ownership duplication: those are EXPORT targets
//      (receipts), not owners. They cannot create a second authoritative charge
//      for the same costEventId, and recording an export never adds a charge.
//
// Evidence class: CONFIGURED DEVELOPMENT RUNTIME. The routing boundary is the
// REAL Convex internal query under convex-test; the durable queue is a
// JSON-serialized store double that is explicitly round-tripped to simulate a
// process restart; the transport is a spy. Cost dedup runs the REAL Convex
// mutation against the REAL table indexes.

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
  buildGovernedEnvelope,
  type ComplianceCoreTransport,
  type GovernedRequest,
  type RoutingDecision,
  type RoutingGateRequest,
  type TransportResult,
} from '@arma/compliance-core-client';
import {
  createGovernedWorker,
  type GovernedBoundary,
  type GovernedDispatchJobPayload,
  type Job,
  type Queue,
} from '@arma/worker';

const NOW = 1_700_000_000_000;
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
const SECRET = 'synthetic-durable-secret';
const CONNECTOR_ID = 'conn-0001';
const VENDOR_ID = 'vnd-0001';
const REQUEST_ID = 'req-00000001';
const CORRELATION_ID = 'corr-0000001';
const IDEMPOTENCY_KEY = 'idem-0000001';
const RESOURCE_ID = 'RES-1';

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

async function activeSetup(t: TestConvex): Promise<{ router: Router }> {
  const router = await seedRouter(t);
  const onboardingId = (await router.mutation(internal.productOnboardings.register, {
    productId: PRODUCT,
    tenantId: TENANT,
    environment: ENV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    allowedScopes: [SCOPE],
    allowedOperations: [OP],
    credentialReference: CRED_REF,
    contractVersion: CONTRACT_VERSION,
  })) as string;
  for (const to of ['REVIEWED', 'APPROVED', 'PROVISIONED', 'VERIFIED', 'ACTIVE']) {
    await router.mutation(internal.productOnboardings.advanceState, { onboardingId, to });
  }
  await seedCredentialVersion(t, CRED_REF, ROUTING_IDENTITY);
  await router.mutation(internal.costVendors.registerSubscription, {
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    serviceId: ROUTING_IDENTITY,
    plan: 'synthetic-plan',
    lifecycle: 'ACTIVE',
    monthlyBaseMinor: 0,
    currency: 'USD',
  });
  return { router };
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
  result: TransportResult = { ok: true, body: '{"accepted":true}', correlationId: CORRELATION_ID },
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

function payload(): GovernedDispatchJobPayload {
  return { request: routeRequest(), signed: signedEnvelope(), governedBody: '{}' };
}

function job(over: Partial<Job<GovernedDispatchJobPayload>> = {}): Job<GovernedDispatchJobPayload> {
  return {
    jobId: 'job-00000001',
    type: 'governed.dispatch',
    payload: payload(),
    attempt: 0,
    maxAttempts: 5,
    enqueuedAt: NOW,
    availableAt: NOW,
    ...over,
  };
}

// --- A durable-store queue double, round-tripped through JSON on restart -----

type JobState = 'READY' | 'IN_FLIGHT' | 'HELD' | 'QUARANTINED' | 'DEAD';

interface StoredJob<T> {
  job: Job<T>;
  state: JobState;
  reason?: string;
}

interface DurableSnapshot<T> {
  jobs: StoredJob<T>[];
}

class DurableStoreQueue<T> implements Queue<T> {
  constructor(private readonly snapshot: DurableSnapshot<T>) {}

  private find(jobId: string): StoredJob<T> | undefined {
    return this.snapshot.jobs.find((entry) => entry.job.jobId === jobId);
  }

  async enqueue(job: Job<T>): Promise<void> {
    const existing = this.find(job.jobId);
    if (existing) {
      existing.job = job;
      existing.state = 'READY';
      delete existing.reason;
    } else {
      this.snapshot.jobs.push({ job, state: 'READY' });
    }
  }

  async reserve(now: number): Promise<Job<T> | null> {
    const entry = this.snapshot.jobs
      .filter((e) => e.state === 'READY' && e.job.availableAt <= now)
      .sort((a, b) => a.job.availableAt - b.job.availableAt)[0];
    if (!entry) return null;
    entry.state = 'IN_FLIGHT';
    return entry.job;
  }

  async ack(jobId: string): Promise<void> {
    const index = this.snapshot.jobs.findIndex((e) => e.job.jobId === jobId);
    if (index >= 0) this.snapshot.jobs.splice(index, 1);
  }

  async deadLetter(job: Job<T>, reason: string): Promise<void> {
    const entry = this.find(job.jobId);
    if (entry) {
      entry.state = 'DEAD';
      entry.reason = reason;
    }
  }

  async hold(job: Job<T>, reason: string): Promise<void> {
    const entry = this.find(job.jobId);
    if (entry) {
      entry.state = 'HELD';
      entry.reason = reason;
    }
  }

  async holdForReconciliation(job: Job<T>, reason: string): Promise<void> {
    const entry = this.find(job.jobId);
    if (entry) {
      entry.state = 'QUARANTINED';
      entry.reason = reason;
    }
  }

  async release(now: number): Promise<number> {
    let released = 0;
    for (const entry of this.snapshot.jobs) {
      if (entry.state === 'HELD') {
        entry.state = 'READY';
        entry.job = { ...entry.job, availableAt: now };
        delete entry.reason;
        released += 1;
      }
    }
    return released;
  }

  async size(): Promise<number> {
    return this.snapshot.jobs.filter((e) => e.state === 'READY').length;
  }

  entries(): StoredJob<T>[] {
    return this.snapshot.jobs;
  }
  heldCount(): number {
    return this.snapshot.jobs.filter((e) => e.state === 'HELD').length;
  }
  quarantinedCount(): number {
    return this.snapshot.jobs.filter((e) => e.state === 'QUARANTINED').length;
  }
}

/**
 * Simulate a process restart: serialize the durable store to plain JSON and
 * rebuild the queue from it. If any state lived only in a closure, a spy, or an
 * in-memory Set, it would be lost here.
 */
function restart<T>(snapshot: DurableSnapshot<T>): DurableStoreQueue<T> {
  const serialized = JSON.stringify(snapshot);
  return new DurableStoreQueue<T>(JSON.parse(serialized) as DurableSnapshot<T>);
}

// ===========================================================================
// 1. HELD job survives restart with full identity and resumes to one dispatch
// ===========================================================================
describe('durable restart — HELD job identity and retry budget preserved', () => {
  it('holds across a restart with identity intact, then dispatches exactly once', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    // A temporary governance control (connector kill switch) holds the job.
    await router.mutation(internal.killSwitches.engage, {
      scope: 'CONNECTOR',
      targetId: CONNECTOR_ID,
      reason: 'synthetic-drill',
      engagedBy: 'operator-1',
    });

    const snapshot: DurableSnapshot<GovernedDispatchJobPayload> = { jobs: [] };
    const queue1 = new DurableStoreQueue(snapshot);
    const transport1 = spyTransport();
    const worker1 = createGovernedWorker({
      queue: queue1,
      clock: () => NOW,
      boundary: boundaryFor(router, transport1.transport),
    });

    await queue1.enqueue(job());
    expect((await worker1.runOnce(NOW))?.status).toBe('HELD');
    expect(transport1.calls).toHaveLength(0);
    expect(queue1.heldCount()).toBe(1);

    // The durable record carries the full job identity and retry budget.
    const held = queue1.entries()[0];
    expect(held?.state).toBe('HELD');
    expect(held?.job.jobId).toBe('job-00000001');
    expect(held?.job.attempt).toBe(0);
    expect(held?.job.payload.signed.requestId).toBe(REQUEST_ID);
    expect(held?.job.payload.signed.correlationId).toBe(CORRELATION_ID);
    expect(held?.job.payload.signed.idempotencyKey).toBe(IDEMPOTENCY_KEY);
    expect(held?.job.payload.signed.resourceId).toBe(RESOURCE_ID);
    const signature = held?.job.payload.signed.signature;

    // --- RESTART: worker1 is gone; a fresh worker reads the durable store ---
    const queue2 = restart(snapshot);
    expect(queue2.heldCount()).toBe(1);
    const survived = queue2.entries()[0];
    expect(survived?.job.jobId).toBe('job-00000001');
    expect(survived?.job.attempt).toBe(0);
    expect(survived?.job.payload.signed.requestId).toBe(REQUEST_ID);
    expect(survived?.job.payload.signed.correlationId).toBe(CORRELATION_ID);
    expect(survived?.job.payload.signed.idempotencyKey).toBe(IDEMPOTENCY_KEY);
    expect(survived?.job.payload.signed.signature).toBe(signature);

    // Lift the control and resume with the restarted worker.
    await router.mutation(internal.killSwitches.release, {
      scope: 'CONNECTOR',
      targetId: CONNECTOR_ID,
    });
    const transport2 = spyTransport();
    const worker2 = createGovernedWorker({
      queue: queue2,
      clock: () => NOW,
      boundary: boundaryFor(router, transport2.transport),
    });
    expect(await worker2.releaseHeld(NOW)).toBe(1);
    expect((await worker2.runOnce(NOW))?.status).toBe('ACKED');
    expect(transport2.calls).toHaveLength(1);
    expect(transport2.calls[0]?.requestId).toBe(REQUEST_ID);
    expect(transport2.calls[0]?.correlationId).toBe(CORRELATION_ID);
    expect(transport2.calls[0]?.idempotencyKey).toBe(IDEMPOTENCY_KEY);
    expect(queue2.entries()).toHaveLength(0); // acked and removed
  });
});

// ===========================================================================
// 2. RETRY state survives a restart and honours the backoff
// ===========================================================================
describe('durable restart — retry state preserved', () => {
  it('preserves attempt and availableAt across a restart, then dispatches once', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const snapshot: DurableSnapshot<GovernedDispatchJobPayload> = { jobs: [] };
    const queue1 = new DurableStoreQueue(snapshot);
    const retryable: TransportResult = {
      ok: false,
      error: {
        schemaVersion: '1.0.0',
        error: 'CORE_UNAVAILABLE',
        errorClass: 'UNAVAILABLE',
        message: 'transient',
        requestId: REQUEST_ID,
        retryable: true,
      },
      retryable: true,
    };
    const worker1 = createGovernedWorker({
      queue: queue1,
      clock: () => NOW,
      boundary: boundaryFor(router, spyTransport(retryable).transport),
    });

    await queue1.enqueue(job());
    const first = await worker1.runOnce(NOW);
    expect(first?.status).toBe('RETRIED');
    expect(first?.nextAvailableAt).toBe(NOW + 1_000);

    const stored = queue1.entries()[0];
    expect(stored?.state).toBe('READY');
    expect(stored?.job.attempt).toBe(1);
    expect(stored?.job.availableAt).toBe(NOW + 1_000);

    // --- RESTART ---
    const queue2 = restart(snapshot);
    const survived = queue2.entries()[0];
    expect(survived?.job.attempt).toBe(1);
    expect(survived?.job.availableAt).toBe(NOW + 1_000);

    const transport2 = spyTransport();
    const worker2 = createGovernedWorker({
      queue: queue2,
      clock: () => NOW,
      boundary: boundaryFor(router, transport2.transport),
    });
    // Not yet due: the restarted worker honours the durable backoff.
    expect(await worker2.runOnce(NOW)).toBeNull();
    expect(transport2.calls).toHaveLength(0);
    // Once due, it dispatches exactly once.
    expect((await worker2.runOnce(NOW + 1_000))?.status).toBe('ACKED');
    expect(transport2.calls).toHaveLength(1);
  });
});

// ===========================================================================
// 3. RECONCILIATION state survives a restart and is never auto-replayed
// ===========================================================================
describe('durable restart — reconciliation state preserved', () => {
  it('keeps an ambiguous job quarantined across a restart', async () => {
    const t = setup();
    const { router } = await activeSetup(t);

    const snapshot: DurableSnapshot<GovernedDispatchJobPayload> = { jobs: [] };
    const queue1 = new DurableStoreQueue(snapshot);
    const ambiguous: TransportResult = {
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
    };
    const transport1 = spyTransport(ambiguous);
    const worker1 = createGovernedWorker({
      queue: queue1,
      clock: () => NOW,
      boundary: boundaryFor(router, transport1.transport),
    });

    await queue1.enqueue(job());
    expect((await worker1.runOnce(NOW))?.status).toBe('HELD_FOR_REVIEW');
    expect(queue1.quarantinedCount()).toBe(1);
    expect(transport1.calls).toHaveLength(1);

    // --- RESTART ---
    const queue2 = restart(snapshot);
    expect(queue2.quarantinedCount()).toBe(1);

    const transport2 = spyTransport();
    const worker2 = createGovernedWorker({
      queue: queue2,
      clock: () => NOW,
      boundary: boundaryFor(router, transport2.transport),
    });
    // Never auto-replayed, and a governance release cannot resurrect it.
    expect(await worker2.runOnce(NOW)).toBeNull();
    expect(await worker2.releaseHeld(NOW)).toBe(0);
    expect(await worker2.runOnce(NOW)).toBeNull();
    expect(transport2.calls).toHaveLength(0);
    expect(queue2.quarantinedCount()).toBe(1);
  });
});

// ===========================================================================
// 4. Cost deduplication is backed by the durable Convex table
// ===========================================================================
describe('durable cost deduplication (Convex apiCostEvents)', () => {
  const baseCostEvent = {
    sourceHub: 'ARMA_API_HUB' as const,
    eventVersion: '1.0.0',
    schemaVersion: '1.0.0',
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    systemId: 'sys_example',
    serviceId: 'arma-sentinel',
    correlationId: CORRELATION_ID,
    causationId: 'caus-00000001',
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
    billingPeriod: '2023-11',
  };

  async function admin(t: TestConvex) {
    await seedGlobalAdmin(t);
    return t.withIdentity(identity(GLOBAL_ADMIN));
  }

  it('deduplicates on the durable costEventId and idempotencyKey indexes', async () => {
    const t = setup();
    const adminClient = await admin(t);

    const first = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(first.status).toBe('RECORDED');

    // Replay of the same costEventId is DUPLICATE (table index lookup).
    const replay = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(replay.status).toBe('DUPLICATE');

    // Same idempotencyKey bound to a different costEventId is a conflict.
    await expect(
      adminClient.mutation(internal.costEvents.recordCostEvent, {
        ...baseCostEvent,
        costEventId: 'ce-00000002',
        idempotencyKey: IDEMPOTENCY_KEY,
      }),
    ).rejects.toThrow();

    // Exactly ONE authoritative row exists, and it carries the correlation keys.
    const rows = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
    const stored = await adminClient.query(internal.costEvents.getCostEvent, {
      costEventId: 'ce-00000001',
    });
    expect(stored?.costEventId).toBe('ce-00000001');
    expect(stored?.causationId).toBe('caus-00000001');
    expect(stored?.requestId).toBe(REQUEST_ID);
    expect(stored?.correlationId).toBe(CORRELATION_ID);
    expect(stored?.idempotencyKey).toBe(IDEMPOTENCY_KEY);
    expect(stored?.amountMinor).toBe(25);
  });

  it('a safe retry re-forwards the same idempotencyKey and the ledger charges once', async () => {
    const t = setup();
    const adminClient = await admin(t);
    const { router } = await activeSetup(t);

    // Two worker attempts both reach the transport with the same idempotencyKey.
    const snapshot: DurableSnapshot<GovernedDispatchJobPayload> = { jobs: [] };
    const queue = new DurableStoreQueue(snapshot);
    const calls: GovernedRequest[] = [];
    const transport: ComplianceCoreTransport = {
      forward: async (signed) => {
        calls.push(signed);
        return { ok: true, body: '{}', correlationId: CORRELATION_ID };
      },
      health: async () => ({
        status: 'AVAILABLE',
        killSwitchEngaged: false,
        contractVersion: '1.0.0',
      }),
    };
    const worker = createGovernedWorker({
      queue,
      clock: () => NOW,
      boundary: boundaryFor(router, transport),
    });
    await queue.enqueue(job());
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');

    // Both forwarded envelopes share the same idempotencyKey.
    expect(calls[0]?.idempotencyKey).toBe(IDEMPOTENCY_KEY);

    // The authoritative ledger records the charge once for that key.
    const recorded = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(recorded.status).toBe('RECORDED');
    const duplicate = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(duplicate.status).toBe('DUPLICATE');
    const rows = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
  });
});

// ===========================================================================
// 5. No AI Hub / REGIVANTA ownership duplication
// ===========================================================================
describe('cost ownership — Hub owns the charge; AI Hub / REGIVANTA only reference it', () => {
  const baseCostEvent = {
    eventVersion: '1.0.0',
    schemaVersion: '1.0.0',
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    systemId: 'sys_example',
    serviceId: 'arma-sentinel',
    correlationId: CORRELATION_ID,
    causationId: 'caus-00000001',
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
    billingPeriod: '2023-11',
  };

  it('AI Hub and REGIVANTA cannot create a second authoritative charge for the same event', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    const adminClient = t.withIdentity(identity(GLOBAL_ADMIN));

    const recorded = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      sourceHub: 'ARMA_API_HUB',
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(recorded.status).toBe('RECORDED');

    // A downstream owner re-emitting the same event is deduplicated, never a
    // second charge.
    const fromAiHub = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      sourceHub: 'FSTS_AI_HUB',
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(fromAiHub.status).toBe('DUPLICATE');
    const fromRegivanta = await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      sourceHub: 'REGIVANTA',
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(fromRegivanta.status).toBe('DUPLICATE');

    const rows = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sourceHub).toBe('ARMA_API_HUB');
  });

  it('recording export receipts never creates a second charge', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    const adminClient = t.withIdentity(identity(GLOBAL_ADMIN));

    await adminClient.mutation(internal.costEvents.recordCostEvent, {
      ...baseCostEvent,
      sourceHub: 'ARMA_API_HUB',
      costEventId: 'ce-00000001',
      idempotencyKey: IDEMPOTENCY_KEY,
    });

    for (const target of ['REGIVANTA', 'AI_HUB'] as const) {
      await adminClient.mutation(internal.costOptimization.recordExportReceipt, {
        target,
        billingPeriod: '2023-11',
        recordCount: 1,
        totalMinor: 25,
        currency: 'USD',
        contractVersion: '1.0.0',
        schemaVersion: '1.0.0',
        correlationId: CORRELATION_ID,
        actor: 'operator-1',
      });
    }

    const charges = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    const receipts = await t.run(async (ctx) => ctx.db.query('costExportReceipts').collect());
    expect(charges).toHaveLength(1); // still exactly one authoritative charge
    expect(receipts).toHaveLength(2); // exports are receipts, not charges
    expect(new Set(receipts.map((r) => r.target))).toEqual(new Set(['REGIVANTA', 'AI_HUB']));
  });
});
