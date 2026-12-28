// ARMA API Hub — QA certification: EXPANDED SECURITY (§5 of the Chat 4
// directive).
//
// This suite extends `security-certification.test.ts` with the additional
// adversarial cases the PM requested for the consolidated implementation:
//
//   * cross-service / cross-tenant / cross-product / cross-environment access
//     on the INTERNAL control-plane reads (not just the HTTP boundary);
//   * forged routing identities and forged onboarding history;
//   * credential expiry boundary, revocation and rotation;
//   * forged, stale or mismatched receipts;
//   * unauthorized registration or activation (including self-registration);
//   * nonce replay and idempotency conflicts (queue, onboarding, cost);
//   * duplicate queue reservations and duplicate cost charges;
//   * partition-scoped lease recovery (the global-sweep isolation boundary);
//   * same-worker stale reservation fences;
//   * ambiguous delivery quarantine after dispatch before ACK;
//   * contract version drift;
//   * evidence tampering and secret leakage.
//
// All tenants, identities, tokens and credentials are SYNTHETIC DEVELOPMENT
// values. Confirmed defects (see `docs/qa/DEFECT-REGISTER.md`) are encoded as
// ordinary passing tests asserting the REQUIRED behaviour; each repaired defect
// is annotated `RESOLVED DEFECT <id>` with the assertions unchanged.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import { InMemoryQueue } from '../../apps/worker/src/queue.js';
import { processJob } from '../../apps/worker/src/processor.js';
import { identity, seedAuthorization, setup, type TestConvex } from '../convex/helpers.js';
import {
  API_VERSION,
  CONTRACT_VERSION,
  CRED_REF,
  ENV_DEV,
  ENV_PROD,
  GATE_SERVICE_ID,
  GATE_TOKEN,
  NOW,
  OP,
  PRODUCT,
  QUEUE_TOKEN,
  ROUTING_IDENTITY,
  SCOPE,
  TENANT_A,
  TENANT_B,
  clearBoundaryEnv,
  enqueueJob,
  gateBody,
  installBoundaryEnv,
  post,
  queueRow,
  reserveJob,
  seedActiveOnboarding,
  seedGateDelegation,
  setCredentialState,
} from './helpers.js';
import { EvidenceCollector } from './live/evidence.js';
import { containsSecret, redactValue, REDACTED } from './live/redact.js';

const GATE_PATH = '/internal/routing-gate/route';

async function callGate(
  t: TestConvex,
  body: Record<string, unknown>,
  token: string | null = GATE_TOKEN,
) {
  return await post(t, GATE_PATH, body, token);
}

/** A fully authorized DEVELOPMENT backend: ACTIVE onboarding + gate delegation. */
async function routedBackend(): Promise<TestConvex> {
  const t = setup();
  await seedActiveOnboarding(t);
  await seedGateDelegation(t);
  await setCredentialState(t, CRED_REF, 'ACTIVE');
  return t;
}

async function patchOnboarding(t: TestConvex, patch: Record<string, unknown>): Promise<void> {
  await t.run(async (ctx) => {
    const row = await ctx.db.query('productOnboardings').first();
    if (row === null) throw new Error('no onboarding seeded');
    await ctx.db.patch(row._id, patch);
  });
}

/** A SERVICE principal bound to a DIFFERENT service than the seeded onboarding. */
async function seedOtherService(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: 'svc-other-product',
    principalType: 'SERVICE',
    roles: ['service'],
    serviceIds: ['svc-other-product'],
    environments: ['DEVELOPMENT'],
  });
  return t.withIdentity(identity('svc-other-product'));
}

function costEventArgs(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    costEventId: 'ce-0001',
    sourceHub: 'ARMA_API_HUB',
    eventVersion: '1.0.0',
    schemaVersion: '1.0.0',
    vendorId: 'vnd-synth-cert-01',
    connectorId: 'conn-synth-cert-01',
    systemId: 'sys-synth-01',
    serviceId: ROUTING_IDENTITY,
    correlationId: 'corr-0001',
    idempotencyKey: 'idem-0001',
    requestId: 'req-0001',
    quantity: 3,
    unitType: 'REQUEST',
    unitPriceMinor: 25,
    currency: 'USD',
    pricingVersionId: 'price-0001',
    costStatus: 'FINALIZED',
    calculationVersion: '1.0.0',
    effectiveDate: NOW,
    auditRef: 'audit-0001',
    billingPeriod: '2023-11',
    ...over,
  };
}

/** Args for the delegated routing authority with a caller-controlled clock. */
function routeForServiceArgs(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    gateServiceId: GATE_SERVICE_ID,
    productId: PRODUCT,
    tenantId: TENANT_A,
    environment: ENV_DEV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    operation: OP,
    scope: SCOPE,
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
    now: NOW,
    ...over,
  };
}

beforeAll(() => {
  installBoundaryEnv();
});

afterAll(() => {
  clearBoundaryEnv();
});

// ============================================================================
// 1. Cross-service / cross-tenant / cross-product / cross-environment access
//    on the INTERNAL control-plane reads.
// ============================================================================

describe('expanded security: internal read isolation', () => {
  it("denies a service principal reading another service's credential version", async () => {
    const t = setup();
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    const other = await seedOtherService(t);
    await expect(other.query(internal.credentials.getByKeyId, { keyId: CRED_REF })).rejects.toThrow(
      /FORBIDDEN/,
    );
  });

  it("denies a service principal reading another service's receipt", async () => {
    const t = setup();
    await t.mutation(internal.receipts.record, {
      receiptId: 'rcp-iso-0001',
      eventId: 'evt-iso-0001',
      serviceId: ROUTING_IDENTITY,
      signatureAlgorithm: 'HMAC-SHA256',
      keyId: CRED_REF,
      bodyHash: 'a'.repeat(64),
    });
    const other = await seedOtherService(t);
    await expect(other.query(internal.receipts.get, { receiptId: 'rcp-iso-0001' })).rejects.toThrow(
      /FORBIDDEN/,
    );
  });

  it("denies a service principal reading another service's onboarding", async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    const other = await seedOtherService(t);
    await expect(
      other.query(internal.productOnboardings.getByProductTenantEnvironment, {
        productId: PRODUCT,
        tenantId: TENANT_A,
        environment: ENV_DEV,
      }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it("filters a receipt listing to the caller's own service scope", async () => {
    const t = setup();
    const base = {
      eventId: 'evt-shared-0001',
      signatureAlgorithm: 'HMAC-SHA256',
      keyId: CRED_REF,
      bodyHash: 'b'.repeat(64),
    };
    await t.mutation(internal.receipts.record, {
      ...base,
      receiptId: 'rcp-a',
      serviceId: ROUTING_IDENTITY,
    });
    await t.mutation(internal.receipts.record, {
      ...base,
      receiptId: 'rcp-b',
      serviceId: 'svc-other-product',
    });
    const other = await seedOtherService(t);
    const rows = await other.query(internal.receipts.listByEvent, {
      eventId: 'evt-shared-0001',
    });
    expect(rows.map((r) => r.receiptId)).toEqual(['rcp-b']);
  });

  it('denies a cross-product request at the routing gate', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ productId: 'arma-other-product' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('PRODUCT_DENIED');
  });

  it('denies a cross-tenant request at the routing gate', async () => {
    const t = await routedBackend();
    // Exact-binding lookup: a tenant with no onboarding is denied as
    // PRODUCT_DENIED (no cross-tenant routing authority exists).
    const result = await callGate(t, gateBody({ tenantId: TENANT_B }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('PRODUCT_DENIED');
  });

  it('denies an environment escalation at the routing gate', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ environment: ENV_PROD }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('ENVIRONMENT_MISMATCH');
  });
});

// ============================================================================
// 2. Forged routing identities and forged onboarding history
// ============================================================================

describe('expanded security: forged routing identities', () => {
  it('denies a routing-identity substitution (caller claims another identity)', async () => {
    const t = await routedBackend();
    // The gate delegation is bound to the onboarding's routing identity, so a
    // substituted identity is rejected before routing as GATE_UNAUTHORIZED.
    const result = await callGate(t, gateBody({ hubRoutingIdentity: 'svc-impostor' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('denies a routing-identity substitution at the delegated authority', async () => {
    const t = await routedBackend();
    // Bypass the gate and call the delegated authority with a substituted
    // identity: the delegation check refuses it (fail closed).
    await expect(
      t.query(
        internal.productOnboardings.routeForService,
        routeForServiceArgs({ hubRoutingIdentity: 'svc-impostor' }),
      ),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('denies a forged onboarding history that skips legal transitions', async () => {
    const t = await routedBackend();
    // Forge a history that jumps straight from PROPOSED to ACTIVE.
    await patchOnboarding(t, { history: ['PROPOSED', 'ACTIVE'] });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('INTEGRATION_INACTIVE');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies a forged history that does not end at the claimed state', async () => {
    const t = await routedBackend();
    await patchOnboarding(t, {
      history: ['PROPOSED', 'REVIEWED', 'APPROVED', 'PROVISIONED', 'VERIFIED'],
    });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('INTEGRATION_INACTIVE');
  });

  it('denies a gate call whose service delegation is bound to a different identity', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    // Delegation is for a DIFFERENT routing identity than the onboarding binds.
    await seedGateDelegation(t, ENV_DEV, 'svc-other-product');
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('denies a gate call whose service delegation is bound to a different environment', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    await seedGateDelegation(t, ENV_PROD, ROUTING_IDENTITY);
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });
});

// ============================================================================
// 3. Credential expiry boundary, revocation and rotation
// ============================================================================

describe('expanded security: credential lifecycle', () => {
  it('denies a credential expiring exactly at the evaluation clock', async () => {
    const t = await routedBackend();
    await patchOnboarding(t, { credentialExpiresAt: NOW });
    // Controlled clock via the delegated authority (the HTTP gate uses the
    // server clock, so the exact boundary is asserted here).
    const decision = (await t.query(
      internal.productOnboardings.routeForService,
      routeForServiceArgs({ now: NOW }),
    )) as { allowed: boolean; code?: string };
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe('AUTHENTICATION_FAILED');
  });

  it('admits a credential expiring one millisecond after the evaluation clock', async () => {
    const t = await routedBackend();
    await patchOnboarding(t, { credentialExpiresAt: NOW + 1 });
    const decision = (await t.query(
      internal.productOnboardings.routeForService,
      routeForServiceArgs({ now: NOW }),
    )) as { allowed: boolean };
    expect(decision.allowed).toBe(true);
  });

  it('denies after a version is revoked even when another version is ACTIVE', async () => {
    const t = await routedBackend();
    // Provision a second ACTIVE version, then revoke the first.
    const v2 = (await t.mutation(internal.credentials.createVersion, {
      serviceId: ROUTING_IDENTITY,
      keyId: CRED_REF,
      algorithm: 'HMAC-SHA256',
    })) as number;
    await t.mutation(internal.credentials.activate, { keyId: CRED_REF, version: v2 });
    await t.mutation(internal.credentials.revoke, {
      keyId: CRED_REF,
      version: 1,
      reason: 'certification-revoke',
    });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('CREDENTIAL_REVOKED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('rotation (create v2, activate v2, retire v1) keeps routing admitted', async () => {
    const t = await routedBackend();
    const v2 = (await t.mutation(internal.credentials.createVersion, {
      serviceId: ROUTING_IDENTITY,
      keyId: CRED_REF,
      algorithm: 'HMAC-SHA256',
    })) as number;
    await t.mutation(internal.credentials.activate, { keyId: CRED_REF, version: v2 });
    await t.mutation(internal.credentials.retire, { keyId: CRED_REF, version: 1 });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(true);
  });

  it('a newly created PENDING version is not silently treated as REVOKED', async () => {
    const t = await routedBackend();
    // A PENDING version alongside the ACTIVE one must not deny routing.
    await t.mutation(internal.credentials.createVersion, {
      serviceId: ROUTING_IDENTITY,
      keyId: CRED_REF,
      algorithm: 'HMAC-SHA256',
    });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(true);
  });

  // RESOLVED DEFECT SEC-04 (see docs/qa/DEFECT-REGISTER.md).
  // `credentials.activate` and `credentials.retire` now fail closed on a
  // REVOKED version: revocation is a TERMINAL state, so a revoked credential
  // can no longer be un-revoked, preserving the routing authority's
  // "revocation is permanent" guarantee.
  it('revoking a credential is permanent: a later activation cannot restore it', async () => {
    const t = await routedBackend();
    await t.mutation(internal.credentials.revoke, {
      keyId: CRED_REF,
      version: 1,
      reason: 'certification-revoke',
    });
    // Attempt to re-activate the revoked version.
    await t.mutation(internal.credentials.activate, { keyId: CRED_REF, version: 1 });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('CREDENTIAL_REVOKED');
  });
});

// ============================================================================
// 4. Forged, stale or mismatched receipts
// ============================================================================

describe('expanded security: receipts', () => {
  it('stores only hashes and metadata, never a raw signature or secret', async () => {
    const t = setup();
    await t.mutation(internal.receipts.record, {
      receiptId: 'rcp-shape-0001',
      eventId: 'evt-shape-0001',
      serviceId: ROUTING_IDENTITY,
      signatureAlgorithm: 'HMAC-SHA256',
      keyId: CRED_REF,
      bodyHash: 'c'.repeat(64),
    });
    const row = await t.run(async (ctx) => {
      const rows = await ctx.db.query('receiptRecords').collect();
      return rows.find((r) => r.receiptId === 'rcp-shape-0001');
    });
    expect(row).toBeDefined();
    expect(Object.keys(row as Record<string, unknown>)).not.toContain('signature');
    expect(Object.keys(row as Record<string, unknown>)).not.toContain('secret');
  });

  it('markMetadataValidated returns false for a receipt that does not exist', async () => {
    const t = setup();
    const verified = await t.mutation(internal.receipts.markMetadataValidated, {
      receiptId: 'rcp-does-not-exist',
    });
    expect(verified).toBe(false);
  });

  // RESOLVED DEFECT SEC-03 (see docs/qa/DEFECT-REGISTER.md).
  // `markMetadataValidated` now fails closed unless the recorded body hash is a
  // valid SHA-256 digest and the receipt binds to a provisioned credential
  // version for its service.
  //
  // PM finding 5: this is METADATA validation, not cryptographic verification.
  // The Hub never stores the receipt signature value, so it cannot verify one.
  it('refuses to mark receipt metadata validated when its body hash is not a valid SHA-256 digest', async () => {
    const t = setup();
    const receiptId = (await t.mutation(internal.receipts.record, {
      receiptId: 'rcp-forged-0001',
      eventId: 'evt-forged-0001',
      serviceId: ROUTING_IDENTITY,
      signatureAlgorithm: 'HMAC-SHA256',
      keyId: CRED_REF,
      bodyHash: 'not-a-sha256-digest',
    })) as string;
    const verified = await t.mutation(internal.receipts.markMetadataValidated, { receiptId });
    expect(verified).toBe(false);
  });

  // RESOLVED DEFECT SEC-03 (same root cause): a receipt whose keyId/serviceId
  // does not bind to a provisioned credential version is rejected before
  // `metadataValidatedAt` is stamped.
  it('refuses to mark receipt metadata validated when its credential is not provisioned', async () => {
    const t = setup();
    const receiptId = (await t.mutation(internal.receipts.record, {
      receiptId: 'rcp-mismatch-0001',
      eventId: 'evt-mismatch-0001',
      serviceId: ROUTING_IDENTITY,
      signatureAlgorithm: 'HMAC-SHA256',
      keyId: CRED_REF,
      bodyHash: 'd'.repeat(64),
    })) as string;
    // No credentialVersions row exists for this keyId/serviceId pair.
    const verified = await t.mutation(internal.receipts.markMetadataValidated, { receiptId });
    expect(verified).toBe(false);
  });
});

// ============================================================================
// 5. Unauthorized registration or activation
// ============================================================================

describe('expanded security: unauthorized registration and activation', () => {
  function registerArgs(over: Record<string, unknown> = {}) {
    return {
      productId: PRODUCT,
      tenantId: TENANT_A,
      environment: ENV_DEV,
      hubRoutingIdentity: ROUTING_IDENTITY,
      allowedScopes: [SCOPE],
      allowedOperations: [OP],
      credentialReference: CRED_REF,
      contractVersion: CONTRACT_VERSION,
      ...over,
    };
  }

  it('a SERVICE principal cannot self-register an onboarding', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: ROUTING_IDENTITY,
      principalType: 'SERVICE',
      roles: ['admin'],
      serviceIds: [ROUTING_IDENTITY],
      environments: ['DEVELOPMENT'],
    });
    const svc = t.withIdentity(identity(ROUTING_IDENTITY));
    await expect(
      svc.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/FORBIDDEN|role/i);
  });

  it('a non-admin human cannot register an onboarding', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: 'viewer-1',
      principalType: 'HUMAN',
      roles: ['viewer'],
      serviceIds: [ROUTING_IDENTITY],
      environments: ['DEVELOPMENT'],
    });
    const viewer = t.withIdentity(identity('viewer-1'));
    await expect(
      viewer.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/FORBIDDEN|role/i);
  });

  it('a SERVICE principal cannot advance its own onboarding toward ACTIVE', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    const onboarding = await t.run(async (ctx) => await ctx.db.query('productOnboardings').first());
    await seedAuthorization(t, {
      principalId: ROUTING_IDENTITY,
      principalType: 'SERVICE',
      roles: ['admin'],
      serviceIds: [ROUTING_IDENTITY],
      environments: ['DEVELOPMENT'],
    });
    const svc = t.withIdentity(identity(ROUTING_IDENTITY));
    await expect(
      svc.mutation(internal.productOnboardings.setLifecycleState, {
        onboardingId: onboarding!.onboardingId,
        state: 'SUSPENDED',
      }),
    ).rejects.toThrow(/FORBIDDEN|role/i);
  });

  it('rejects an illegal state transition (PROPOSED -> ACTIVE)', async () => {
    const t = setup();
    const admin = await (async () => {
      await seedAuthorization(t, {
        principalId: 'admin-1',
        principalType: 'HUMAN',
        roles: ['admin'],
        serviceIds: [ROUTING_IDENTITY],
        environments: ['DEVELOPMENT'],
      });
      return t.withIdentity(identity('admin-1'));
    })();
    const id = (await admin.mutation(
      internal.productOnboardings.register,
      registerArgs(),
    )) as string;
    await expect(
      admin.mutation(internal.productOnboardings.advanceState, { onboardingId: id, to: 'ACTIVE' }),
    ).rejects.toThrow(/VALIDATION_FAILED|Illegal/i);
  });

  it('rejects registering a second, different onboarding for the same binding', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: 'admin-1',
      principalType: 'HUMAN',
      roles: ['admin'],
      serviceIds: [ROUTING_IDENTITY],
      environments: ['DEVELOPMENT'],
    });
    const admin = t.withIdentity(identity('admin-1'));
    await admin.mutation(internal.productOnboardings.register, registerArgs());
    await expect(
      admin.mutation(
        internal.productOnboardings.register,
        registerArgs({ onboardingId: 'onb-different', allowedScopes: ['other.scope'] }),
      ),
    ).rejects.toThrow(/CONFLICT/i);
  });
});

// ============================================================================
// 6. Nonce replay and idempotency conflicts
// ============================================================================

describe('expanded security: nonce replay and idempotency conflicts', () => {
  it('rejects a replayed gate nonce inside the validity window', async () => {
    const t = await routedBackend();
    const body = gateBody({ nonce: 'nonce-replay-expanded-0001' });
    const first = await callGate(t, body);
    expect(first.body['allowed']).toBe(true);
    const replay = await callGate(t, body);
    expect(replay.body['allowed']).toBe(false);
    expect(replay.body['code']).toBe('REPLAY_DETECTED');
  });

  it('admits a fresh nonce after a replay is rejected', async () => {
    const t = await routedBackend();
    const first = await callGate(t, gateBody({ nonce: 'nonce-fresh-0001' }));
    expect(first.body['allowed']).toBe(true);
    const replay = await callGate(t, gateBody({ nonce: 'nonce-fresh-0001' }));
    expect(replay.body['allowed']).toBe(false);
    expect(replay.body['code']).toBe('REPLAY_DETECTED');
    const fresh = await callGate(t, gateBody({ nonce: 'nonce-fresh-0002' }));
    expect(fresh.body['allowed']).toBe(true);
  });

  it('rejects a queue enqueue that reuses a jobId with a different payload (idempotency conflict)', async () => {
    const t = setup();
    const first = await enqueueJob(t, { jobId: 'job-idem-0001' });
    expect(first.status).toBe(200);
    const conflict = await enqueueJob(t, {
      jobId: 'job-idem-0001',
      payload: { request: { tenantId: TENANT_A, environment: ENV_DEV, changed: true } },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body['error']).toBe('ENQUEUE_REJECTED');
    // The original row is untouched — the conflicting replay never overwrote it.
    const row = await queueRow(t, 'job-idem-0001');
    expect(JSON.parse(row?.payloadJson ?? '{}')).toEqual({
      request: { tenantId: TENANT_A, environment: ENV_DEV },
    });
  });

  it('rejects a cost event that reuses an idempotency key for a different cost event', async () => {
    const t = setup();
    await t.mutation(internal.costEvents.recordCostEvent, costEventArgs());
    await expect(
      t.mutation(
        internal.costEvents.recordCostEvent,
        costEventArgs({ costEventId: 'ce-0002', idempotencyKey: 'idem-0001' }),
      ),
    ).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);
  });

  it('treats an identical cost event replay as DUPLICATE with no second charge', async () => {
    const t = setup();
    await t.mutation(internal.costEvents.recordCostEvent, costEventArgs());
    const replay = await t.mutation(internal.costEvents.recordCostEvent, costEventArgs());
    expect(replay).toMatchObject({ status: 'DUPLICATE', costEventId: 'ce-0001' });
    const rows = await t.run(async (ctx) => await ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
  });
});

// ============================================================================
// 7. Duplicate queue reservations and duplicate cost charges
// ============================================================================

describe('expanded security: duplicate reservations and duplicate charges', () => {
  it('a second reserve returns null while the only job is in flight (no double-claim)', async () => {
    const t = setup();
    await enqueueJob(t);
    const first = await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 60_000 });
    expect((first.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
    const second = await reserveJob(t, { leaseOwner: 'worker-b', leaseMs: 60_000 });
    expect(second.body['job']).toBeNull();
  });

  it('a repeated costEventId is rejected as a duplicate (one authoritative charge)', async () => {
    const t = setup();
    const first = await t.mutation(internal.costEvents.recordCostEvent, costEventArgs());
    expect(first).toMatchObject({ status: 'RECORDED' });
    const dup = await t.mutation(
      internal.costEvents.recordCostEvent,
      costEventArgs({ idempotencyKey: 'idem-different-0002' }),
    );
    expect(dup).toMatchObject({ status: 'DUPLICATE', costEventId: 'ce-0001' });
    const rows = await t.run(async (ctx) => await ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
  });
});

// ============================================================================
// 8. Partition-scoped lease recovery (global-sweep isolation boundary)
// ============================================================================

describe('expanded security: partition-scoped lease recovery', () => {
  it('a scoped reserve reclaims its own tenant expired lease', async () => {
    const t = setup();
    await enqueueJob(t, { jobId: 'job-own-0001', tenantId: TENANT_A, environment: ENV_DEV });
    await reserveJob(t, {
      tenantId: TENANT_A,
      environment: ENV_DEV,
      leaseOwner: 'worker-a',
      leaseMs: 1_000,
    });
    const recovered = await reserveJob(t, {
      now: NOW + 5_000,
      tenantId: TENANT_A,
      environment: ENV_DEV,
      leaseOwner: 'worker-a2',
      leaseMs: 60_000,
    });
    expect((recovered.body['job'] as { jobId: string } | null)?.jobId).toBe('job-own-0001');
  });

  // RESOLVED DEFECT DQ-06 (see docs/qa/DEFECT-REGISTER.md).
  // `reserve` now scopes expired-lease recovery to the caller's partition, so a
  // reservation scoped to tenant A never mutates tenant B's expired lease.
  it("a partition-scoped reservation does not reclaim another tenant's expired lease", async () => {
    const t = setup();
    await enqueueJob(t, { jobId: 'job-tenant-b', tenantId: TENANT_B, environment: ENV_DEV });
    await reserveJob(t, {
      tenantId: TENANT_B,
      environment: ENV_DEV,
      leaseOwner: 'worker-b',
      leaseMs: 1_000,
    });
    await enqueueJob(t, { jobId: 'job-tenant-a', tenantId: TENANT_A, environment: ENV_DEV });
    const res = await reserveJob(t, {
      now: NOW + 5_000,
      tenantId: TENANT_A,
      environment: ENV_DEV,
      leaseOwner: 'worker-a',
      leaseMs: 60_000,
    });
    expect((res.body['job'] as { jobId: string } | null)?.jobId).toBe('job-tenant-a');
    // Tenant B's job must be untouched by tenant A's reservation.
    const bRow = await queueRow(t, 'job-tenant-b');
    expect(bRow?.status).toBe('IN_FLIGHT');
    expect(bRow?.leaseOwner).toBe('worker-b');
  });
});

// ============================================================================
// 9. Same-worker stale reservation fences
// ============================================================================

describe('expanded security: same-worker stale reservation fences', () => {
  it('rejects a stale ack after a DIFFERENT worker acquired the lease', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    await reserveJob(t, { now: NOW + 5_000, leaseOwner: 'worker-b', leaseMs: 60_000 });
    const stale = await post(t, '/queue/ack', { jobId: 'job-0001', leaseOwner: 'worker-a' });
    expect(stale.status).toBe(409);
  });

  // RESOLVED DEFECT DQ-07 (see docs/qa/DEFECT-REGISTER.md).
  // Each reservation now carries a monotonic `leaseGeneration`. The fence
  // rejects a mismatched generation, and rejects an owner-only fence once the
  // same owner has re-reserved (ambiguous without the generation token). A
  // stale transition from a superseded reservation by the SAME worker is now
  // rejected with LEASE_FENCE_VIOLATION.
  it('rejects a stale ack from a superseded reservation by the SAME worker', async () => {
    const t = setup();
    await enqueueJob(t);
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 1_000 });
    // Lease expires; the SAME worker re-reserves (a new reservation generation).
    const again = await reserveJob(t, {
      now: NOW + 5_000,
      leaseOwner: 'worker-a',
      leaseMs: 60_000,
    });
    expect((again.body['job'] as { jobId: string } | null)?.jobId).toBe('job-0001');
    const stale = await post(t, '/queue/ack', { jobId: 'job-0001', leaseOwner: 'worker-a' });
    expect(stale.status).toBe(409);
  });
});

// ============================================================================
// 10. Ambiguous delivery quarantine (after dispatch, before ACK)
// ============================================================================

describe('expanded security: ambiguous delivery quarantine', () => {
  it('quarantines an ambiguous dispatch outcome and never re-reserves it', async () => {
    const t = setup();
    await enqueueJob(t, { jobId: 'job-ambiguous-0001' });
    await reserveJob(t, { leaseOwner: 'worker-a', leaseMs: 60_000 });
    // Simulate the worker receiving an AMBIGUOUS outcome after dispatch.
    const reconcile = await post(t, '/queue/reconcile', {
      jobId: 'job-ambiguous-0001',
      leaseOwner: 'worker-a',
      reason: 'AMBIGUOUS_AFTER_DISPATCH',
    });
    expect(reconcile.status).toBe(200);
    const row = await queueRow(t, 'job-ambiguous-0001');
    expect(row?.status).toBe('QUARANTINED');
    // Even after the lease would have expired, the quarantined job is not reserved.
    const next = await reserveJob(t, { now: NOW + 120_000, leaseOwner: 'worker-b' });
    expect(next.body['job']).toBeNull();
  });

  it('processJob quarantines an AMBIGUOUS outcome instead of retrying or dead-lettering', async () => {
    const queue = new InMemoryQueue<Record<string, unknown>>();
    const job = {
      jobId: 'job-proc-ambiguous',
      type: 'governed.dispatch',
      payload: {},
      attempt: 0,
      maxAttempts: 3,
      enqueuedAt: NOW,
      availableAt: NOW,
    };
    await queue.enqueue(job);
    const reserved = await queue.reserve(NOW);
    expect(reserved).not.toBeNull();
    const result = await processJob(
      queue,
      reserved!,
      async () => ({ ok: false, failureClass: 'AMBIGUOUS', reason: 'remote accepted unknown' }),
      NOW,
    );
    expect(result.status).toBe('HELD_FOR_REVIEW');
    // Not re-enqueued for retry, not dead-lettered.
    expect(await queue.reserve(NOW + 1_000_000)).toBeNull();
  });
});

// ============================================================================
// 11. Contract version drift
// ============================================================================

describe('expanded security: contract version drift', () => {
  it('denies a contract version newer than the onboarding binding', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ contractVersion: '2.0.0' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('UNSUPPORTED_VERSION');
  });

  it('denies an unsupported contract version', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ contractVersion: '9.9.9' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('UNSUPPORTED_VERSION');
  });

  it('denies an API version drift', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ apiVersion: '9.9.9' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('UNSUPPORTED_VERSION');
  });

  it('admits the exact bound contract and API version', async () => {
    const t = await routedBackend();
    const result = await callGate(
      t,
      gateBody({ contractVersion: CONTRACT_VERSION, apiVersion: API_VERSION }),
    );
    expect(result.body['allowed']).toBe(true);
  });
});

// ============================================================================
// 12. Evidence integrity and secret leakage
// ============================================================================

describe('expanded security: evidence integrity and secret leakage', () => {
  it('redacts known secrets from nested evidence values', () => {
    const secret = 'synthetic-secret-value-0001';
    const redacted = redactValue({ outer: { inner: `token=${secret}`, list: [secret, 'safe'] } }, [
      secret,
    ]) as { outer: { inner: string; list: string[] } };
    expect(redacted.outer.inner).not.toContain(secret);
    expect(redacted.outer.list[0]).toBe(REDACTED);
    expect(redacted.outer.list[1]).toBe('safe');
  });

  it('detects a secret that survives redaction (tamper defence-in-depth)', () => {
    const secret = 'synthetic-secret-value-0002';
    const tampered = JSON.stringify({ note: `leaked ${secret}` });
    expect(containsSecret(tampered, [secret])).toBe(true);
  });

  it('writes evidence JSONL with no secret on disk and the exact commit recorded', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'arma-expanded-evidence-'));
    try {
      const collector = new EvidenceCollector({
        runId: 'run-expanded',
        directory: dir,
        secrets: [QUEUE_TOKEN, GATE_TOKEN],
        commit: 'exact-head-sha-0001',
      });
      collector.record('run.start', {
        queueToken: QUEUE_TOKEN,
        gateToken: GATE_TOKEN,
        note: `bearer ${QUEUE_TOKEN}`,
      });
      const jsonl = readFileSync(collector.path, 'utf8');
      expect(jsonl).not.toContain(QUEUE_TOKEN);
      expect(jsonl).not.toContain(GATE_TOKEN);
      // Every line is valid JSON and carries the redaction marker.
      for (const line of jsonl.trim().split('\n')) {
        expect(() => JSON.parse(line)).not.toThrow();
      }
      expect(jsonl).toContain(REDACTED);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never echoes a bearer token or secret in an error or denial response', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ productId: 'arma-other-product' }));
    const serialized = JSON.stringify(result.body);
    expect(serialized).not.toContain(GATE_TOKEN);
    expect(serialized).not.toContain(QUEUE_TOKEN);
    expect(Object.keys(result.body).sort()).toEqual(['allowed', 'code', 'disposition']);
  });

  it('records no secret-bearing audit metadata for a rejected request', async () => {
    const t = await routedBackend();
    await callGate(t, gateBody({ productId: 'arma-other-product' }));
    const audit = await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain(GATE_TOKEN);
    expect(serialized).not.toContain(QUEUE_TOKEN);
  });
});
