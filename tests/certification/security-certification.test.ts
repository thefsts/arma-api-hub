// ARMA API Hub — QA certification: SECURITY (§4 of the Chat 4 directive).
//
// This suite certifies the AUTHENTICATED HTTP BOUNDARY and the routing
// authority against the security properties required for release:
//
//   invalid authentication, wrong service identity, cross-tenant,
//   cross-environment, invalid/expired/revoked credentials, nonce replay,
//   clock skew, unauthorized scope/operation, resource substitution,
//   API version mismatch, contract version mismatch, malformed input,
//   oversized input, secret exposure, unauthorized queue access,
//   queue token used against the routing gate, routing token used against
//   the queue, and fail-closed behaviour.
//
// IMPORTANT (per the directive): authenticated HTTP endpoints are reviewed
// SEPARATELY from the Convex public-function count. Zero public Convex
// functions alone is NOT proof that the HTTP boundary is secure; every route
// in `convex/http.ts` is driven here through the real `httpRouter` +
// `httpAction` via convex-test `t.fetch`.
//
// All tenants, identities, tokens and credentials are SYNTHETIC DEVELOPMENT
// values. The defects originally recorded as `it.fails` in
// docs/qa/DEFECT-REGISTER.md (SEC-01 active provisioned credential
// verification, SEC-02 bounded lease validation) are now FIXED. Their markers
// were removed and the assertions are unchanged, so each one is a normal
// passing regression test that fails again if the fix regresses.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { setup, type TestConvex } from '../convex/helpers.js';
import {
  CRED_REF,
  ENV_DEV,
  ENV_PROD,
  GATE_TOKEN,
  NOW,
  QUEUE_TOKEN,
  TENANT_A,
  TENANT_B,
  auditActions,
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

const GATE_PATH = '/internal/routing-gate/route';

async function callGate(
  t: TestConvex,
  body: Record<string, unknown>,
  token: string | null = GATE_TOKEN,
  extraHeaders: Record<string, string> = {},
) {
  return await post(t, GATE_PATH, body, token, extraHeaders);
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

beforeAll(() => {
  installBoundaryEnv();
});

afterAll(() => {
  clearBoundaryEnv();
});

// ============================================================================
// 1. Authentication
// ============================================================================

describe('security certification: authentication', () => {
  it('admits a valid gate bearer token', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody());
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(true);
  });

  it('rejects a request with no bearer token', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody(), null);
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('UNAUTHORIZED');
  });

  it('rejects a wrong bearer token', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody(), 'wrong-token-0000');
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('UNAUTHORIZED');
  });

  it('rejects a non-bearer (Basic) authorization scheme', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody(), null, {
      authorization: 'Basic dXNlcjpwYXNz',
    });
    expect(result.status).toBe(401);
  });

  it('fails closed when the gate token is not configured', async () => {
    const t = await routedBackend();
    const previous = process.env.ARMA_ROUTING_GATE_AUTH_TOKEN;
    delete process.env.ARMA_ROUTING_GATE_AUTH_TOKEN;
    try {
      const result = await callGate(t, gateBody());
      expect(result.status).toBe(401);
    } finally {
      process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = previous;
    }
  });

  it('fails closed when the queue token is not configured', async () => {
    const t = setup();
    const previous = process.env.ARMA_QUEUE_AUTH_TOKEN;
    delete process.env.ARMA_QUEUE_AUTH_TOKEN;
    try {
      const result = await enqueueJob(t);
      expect(result.status).toBe(401);
    } finally {
      process.env.ARMA_QUEUE_AUTH_TOKEN = previous;
    }
  });
});

// ============================================================================
// 2. Boundary token separation (least privilege)
// ============================================================================

describe('security certification: boundary token separation', () => {
  it('the queue token cannot call the routing gate', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody(), QUEUE_TOKEN);
    expect(result.status).toBe(401);
  });

  it('the routing-gate token cannot call the queue', async () => {
    const t = setup();
    const result = await enqueueJob(t, {}, GATE_TOKEN);
    expect(result.status).toBe(401);
  });

  it('the routing-gate token cannot call any queue route', async () => {
    const t = setup();
    const routes: Array<[string, Record<string, unknown>]> = [
      ['/queue/jobs', {}],
      ['/queue/reserve', { now: NOW }],
      ['/queue/ack', { jobId: 'job-0001' }],
      ['/queue/dead-letter', { jobId: 'job-0001' }],
      ['/queue/hold', { jobId: 'job-0001' }],
      ['/queue/reconcile', { jobId: 'job-0001' }],
      ['/queue/release', { now: NOW }],
      ['/queue/size', {}],
    ];
    for (const [route, body] of routes) {
      const result = await post(t, route, body, GATE_TOKEN);
      expect(result.status, route).toBe(401);
    }
  });
});

// ============================================================================
// 3. Service identity and delegation
// ============================================================================

describe('security certification: service identity and delegation', () => {
  it('denies when the gate service has no durable authorization binding', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    // No seedGateDelegation — the gate principal is unknown.
    const result = await callGate(t, gateBody());
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies when the gate service is delegated for a different environment', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    await seedGateDelegation(t, 'PREVIEW');
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('denies when the gate service is delegated for a different routing identity', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    await seedGateDelegation(t, ENV_DEV, 'some-other-service');
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('fails closed when the gate service identity is unbound', async () => {
    const t = await routedBackend();
    const previous = process.env.ARMA_ROUTING_GATE_SERVICE_ID;
    delete process.env.ARMA_ROUTING_GATE_SERVICE_ID;
    try {
      const result = await callGate(t, gateBody());
      expect(result.status).toBe(503);
      expect(result.body['error']).toBe('GATE_IDENTITY_UNBOUND');
    } finally {
      process.env.ARMA_ROUTING_GATE_SERVICE_ID = previous;
    }
  });

  it('fails closed when the deployment environment is unbound', async () => {
    const t = await routedBackend();
    const previous = process.env.ARMA_ENVIRONMENT;
    delete process.env.ARMA_ENVIRONMENT;
    try {
      const result = await callGate(t, gateBody());
      expect(result.status).toBe(503);
      expect(result.body['error']).toBe('ENVIRONMENT_UNBOUND');
    } finally {
      process.env.ARMA_ENVIRONMENT = previous;
    }
  });
});

// ============================================================================
// 4. Cross-tenant and cross-environment isolation
// ============================================================================

describe('security certification: tenant and environment isolation', () => {
  it('denies a cross-tenant request (no cross-tenant routing)', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ tenantId: TENANT_B }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    // The routing authority does an exact-binding lookup, so a tenant that has
    // no onboarding for this product/environment is reported as PRODUCT_DENIED
    // (fail closed, never a silent cross-tenant admit).
    expect(result.body['code']).toBe('PRODUCT_DENIED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies a request for a different environment than the deployment', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ environment: 'PREVIEW' }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('ENVIRONMENT_MISMATCH');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies a PRODUCTION request against a DEVELOPMENT deployment', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ environment: ENV_PROD }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('ENVIRONMENT_MISMATCH');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies product substitution (resource substitution)', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ productId: 'arma-other-product' }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('PRODUCT_DENIED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });
});

// ============================================================================
// 5. Credentials
// ============================================================================

describe('security certification: credentials', () => {
  it('denies a revoked credential with a permanent TERMINAL disposition', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await seedGateDelegation(t);
    await setCredentialState(t, CRED_REF, 'REVOKED');
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('CREDENTIAL_REVOKED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies an expired credential', async () => {
    const t = await routedBackend();
    await patchOnboarding(t, { credentialExpiresAt: NOW - 1 });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('AUTHENTICATION_FAILED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('fails closed on a non-finite (NaN) credential expiry', async () => {
    const t = await routedBackend();
    await patchOnboarding(t, { credentialExpiresAt: Number.NaN });
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('AUTHENTICATION_FAILED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  // CONFIRMED DEFECT SEC-01 (see docs/qa/DEFECT-REGISTER.md).
  // The routing authority only checks for a REVOKED credentialVersions row; a
  // credential reference with NO provisioned credential row at all is admitted.
  it('denies when the credential reference has no provisioned credential version', async () => {
    const t = setup();
    await seedActiveOnboarding(t);
    await seedGateDelegation(t);
    // No setCredentialState: no credentialVersions row exists for CRED_REF.
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('AUTHENTICATION_FAILED');
  });
});

// ============================================================================
// 6. Replay and clock skew
// ============================================================================

describe('security certification: replay and clock skew', () => {
  it('rejects a replayed nonce inside the validity window', async () => {
    const t = await routedBackend();
    const nonce = `replay-${Date.now()}-cert`;
    const first = await callGate(t, gateBody({ nonce }));
    expect(first.body['allowed']).toBe(true);
    const replay = await callGate(t, gateBody({ nonce }));
    expect(replay.status).toBe(200);
    expect(replay.body['allowed']).toBe(false);
    expect(replay.body['code']).toBe('REPLAY_DETECTED');
    expect(replay.body['disposition']).toBe('TERMINAL');
  });

  it('rejects a short nonce', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ nonce: 'abc' }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_NONCE');
  });

  it('rejects a caller clock in the past beyond the skew window', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ now: Date.now() - 120_000 }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('CLOCK_SKEW');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('rejects a caller clock in the future beyond the skew window', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ now: Date.now() + 120_000 }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('CLOCK_SKEW');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('evaluates credential expiry against the SERVER clock, not the caller clock', async () => {
    const t = await routedBackend();
    // Expired relative to the server clock (now), but NOT relative to the
    // caller-supplied clock 30s in the past (still inside the skew window).
    await patchOnboarding(t, { credentialExpiresAt: Date.now() - 1_000 });
    const result = await callGate(t, gateBody({ now: Date.now() - 30_000 }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('AUTHENTICATION_FAILED');
  });
});

// ============================================================================
// 7. Scope, operation, version and identity binding
// ============================================================================

describe('security certification: scope, operation and version', () => {
  it('denies an unauthorized scope', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ scope: 'compliance.write' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('SCOPE_DENIED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies an unknown operation', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ operation: 'compliance.record.delete' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('UNKNOWN_OPERATION');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies a contract version mismatch', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ contractVersion: '9.9.9' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('UNSUPPORTED_VERSION');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies an API version mismatch', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ apiVersion: '9.9.9' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('UNSUPPORTED_VERSION');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies a routing-identity substitution', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ hubRoutingIdentity: 'other-router' }));
    expect(result.body['allowed']).toBe(false);
    // The gate service's own delegation is scoped to the bound routing
    // identity, so substitution is blocked at the delegation layer (fail
    // closed) before the routing authority is even reached.
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });
});

// ============================================================================
// 8. Malformed and oversized input
// ============================================================================

describe('security certification: malformed and oversized input', () => {
  it('rejects an unknown field', async () => {
    const t = await routedBackend();
    const result = await callGate(t, { ...gateBody(), injected: 'value' });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('UNKNOWN_FIELD');
  });

  it('rejects a missing required field', async () => {
    const t = await routedBackend();
    const body = gateBody();
    delete body['scope'];
    const result = await callGate(t, body);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_FIELD');
  });

  it('rejects a non-string field', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ productId: 12345 }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_FIELD');
  });

  it('rejects an over-long field', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ productId: 'x'.repeat(600) }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_FIELD');
  });

  it('rejects a non-object JSON body', async () => {
    const t = await routedBackend();
    const result = await post(t, GATE_PATH, JSON.stringify([1, 2, 3]), GATE_TOKEN);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_BODY');
  });

  it('rejects an empty body', async () => {
    const t = await routedBackend();
    const result = await post(t, GATE_PATH, '', GATE_TOKEN);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_BODY');
  });

  it('rejects an oversized body', async () => {
    const t = await routedBackend();
    const result = await post(
      t,
      GATE_PATH,
      JSON.stringify({ padding: 'x'.repeat(200_000) }),
      GATE_TOKEN,
    );
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_BODY');
  });

  it('rejects a negative evaluation clock', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ now: -1 }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_NOW');
  });

  it('rejects a fractional evaluation clock', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ now: 1.5 }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_NOW');
  });
});

// ============================================================================
// 9. Secret exposure
// ============================================================================

describe('security certification: secret exposure', () => {
  it('never echoes the bearer token in a response', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody());
    expect(JSON.stringify(result.body)).not.toContain(GATE_TOKEN);
  });

  it('never records the bearer token in the audit log', async () => {
    const t = await routedBackend();
    await callGate(t, gateBody());
    const rows = await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain(GATE_TOKEN);
    expect(serialized).not.toContain(QUEUE_TOKEN);
  });

  it('never exposes secret material or algorithm in the routing decision', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(true);
    const route = result.body['route'] as Record<string, unknown>;
    for (const forbidden of ['secret', 'credentialSecret', 'algorithm', 'privateKey']) {
      expect(route[forbidden]).toBeUndefined();
    }
    expect(JSON.stringify(route)).not.toMatch(/secret/i);
  });

  it('returns a bounded error body with only an error key on 401', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody(), null);
    expect(result.status).toBe(401);
    expect(Object.keys(result.body)).toEqual(['error']);
  });

  it('returns a bounded denial body with only allowed/code/disposition', async () => {
    const t = await routedBackend();
    const result = await callGate(t, gateBody({ scope: 'compliance.write' }));
    expect(Object.keys(result.body).sort()).toEqual(['allowed', 'code', 'disposition']);
  });
});

// ============================================================================
// 10. Queue boundary fail-closed behaviour
// ============================================================================

describe('security certification: queue boundary fail-closed', () => {
  it('rejects a malformed job payload', async () => {
    const t = setup();
    const result = await post(t, '/queue/jobs', { jobId: 'job-bad' }, QUEUE_TOKEN);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_JOB');
  });

  it('rejects a malformed partition (partial tenant/environment)', async () => {
    const t = setup();
    const result = await post(t, '/queue/reserve', { now: NOW, tenantId: TENANT_A }, QUEUE_TOKEN);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_PARTITION');
  });

  // CONFIRMED DEFECT SEC-02 (see docs/qa/DEFECT-REGISTER.md).
  // A non-positive leaseMs is not validated at the HTTP boundary; the mutation
  // throws an unhandled ConvexError (HTTP 500) instead of a bounded 4xx.
  it('rejects a non-positive lease with a bounded 4xx', async () => {
    const t = setup();
    await enqueueJob(t);
    const result = await reserveJob(t, { leaseMs: 0 });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_LEASE');
  });

  it('a rejected non-positive lease still fails closed (job stays READY, unleased)', async () => {
    const t = setup();
    await enqueueJob(t);
    try {
      await reserveJob(t, { leaseMs: 0 });
    } catch {
      // The current defect surfaces as a thrown error; either way the job must
      // not be left in a leased/in-flight state.
    }
    const row = await queueRow(t, 'job-0001');
    expect(row?.status).toBe('READY');
    expect(row?.leaseOwner).toBeUndefined();
  });

  it('records no unauthorized audit action for a rejected request', async () => {
    const t = setup();
    const before = (await auditActions(t)).length;
    await enqueueJob(t, {}, 'wrong-token');
    const after = await auditActions(t);
    expect(after.length).toBe(before);
  });
});
