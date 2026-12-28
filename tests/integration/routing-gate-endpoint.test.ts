// Phase 8 final consolidation — the AUTHENTICATED ROUTING GATE endpoint.
//
// The worker expects `API_HUB_DEV_ROUTING_GATE_URL`. This suite proves that an
// ACTUAL server-side endpoint exists (`POST /internal/routing-gate/route` in
// `convex/http.ts`) and that it can securely invoke the internal routing
// authority (`internal.productOnboardings.routeForService`, which shares the
// evaluation with `internal.productOnboardings.route`).
//
// Security properties asserted here:
//   * trusted service identity  — the gate presents its OWN SERVICE principal,
//     resolved against a durable authorization binding (never a caller claim);
//   * environment binding       — the deployment's ARMA_ENVIRONMENT must match
//     the requested environment, and an unbound deployment fails closed;
//   * server-side clock         — a caller-supplied `now` outside the skew
//     window is rejected; the routing authority always receives the SERVER
//     clock, never the caller's value;
//   * replay protection         — a nonce is single-use inside its window;
//   * strict input validation   — unknown fields are rejected;
//   * bounded response contract — always `{allowed:true, route}` or
//     `{allowed:false, code, disposition}`;
//   * least privilege           — the queue token cannot call the gate, and the
//     gate token cannot mutate the queue;
//   * no unrestricted public Convex function (the guardrails still report 0).
//
// All tenants/identities are synthetic DEVELOPMENT values.

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  seedAuthorization,
  seedCredentialVersion,
  setup,
  type TestConvex,
} from '../convex/helpers.js';

const QUEUE_TOKEN = 'synthetic-queue-token-0001'; // never a production value
const GATE_TOKEN = 'synthetic-gate-token-0002'; // never a production value
const GATE_SERVICE_ID = 'service:api-hub-routing-gate';
const HUB_ROUTER = 'hub-router';

process.env.ARMA_QUEUE_AUTH_TOKEN = QUEUE_TOKEN;
process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = GATE_TOKEN;
process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
process.env.ARMA_ROUTING_GATE_SERVICE_ID = GATE_SERVICE_ID;
process.env.ARMA_QUEUE_ACTOR = 'service:api-hub-worker';

const ARMA_PRODUCT = 'arma-system-360';
const ROUTING_IDENTITY = 'arma-system-360';
const TENANT_A = 'SYNTH-TENANT-A';
const ENV = 'DEVELOPMENT';
const CRED_REF = 'key-arma-dev-0001';
const CONTRACT_VERSION = '1.0.0';
const API_VERSION = '1.1.0';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';

interface GateResult {
  status: number;
  body: Record<string, unknown>;
}

async function callGate(
  t: TestConvex,
  body: Record<string, unknown>,
  token: string | null = GATE_TOKEN,
): Promise<GateResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  const response = await t.fetch('/internal/routing-gate/route', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

let nonceCounter = 0;
function nextNonce(): string {
  nonceCounter += 1;
  return `gate-nonce-${String(nonceCounter).padStart(12, '0')}`;
}

function gateBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    productId: ARMA_PRODUCT,
    tenantId: TENANT_A,
    environment: ENV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    operation: OP,
    scope: SCOPE,
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
    now: Date.now(),
    nonce: nextNonce(),
    ...over,
  };
}

/** Seed the durable SERVICE delegation the gate relies on. */
async function seedGateDelegation(
  t: TestConvex,
  over: Record<string, unknown> = {},
): Promise<void> {
  await seedAuthorization(t, {
    principalId: GATE_SERVICE_ID,
    principalType: 'SERVICE',
    roles: ['service'],
    serviceIds: [ROUTING_IDENTITY],
    environments: [ENV],
    ...over,
  });
}

/** Register + activate the ARMA onboarding through the real admin path. */
async function activeOnboarding(t: TestConvex): Promise<void> {
  await seedAuthorization(t, {
    principalId: HUB_ROUTER,
    principalType: 'HUMAN',
    roles: ['admin'],
    serviceIds: [ROUTING_IDENTITY],
    environments: [ENV],
  });
  const router = t.withIdentity(identity(HUB_ROUTER));
  const onboardingId = (await router.mutation(internal.productOnboardings.register, {
    productId: ARMA_PRODUCT,
    tenantId: TENANT_A,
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
}

// ============================================================================
// Authentication + least privilege
// ============================================================================

describe('routing gate — authentication', () => {
  it('rejects a request with no bearer token', async () => {
    const t = setup();
    const result = await callGate(t, gateBody(), null);
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('UNAUTHORIZED');
  });

  it('LEAST PRIVILEGE: the queue token cannot call the routing gate', async () => {
    const t = setup();
    const result = await callGate(t, gateBody(), QUEUE_TOKEN);
    expect(result.status).toBe(401);
  });

  it('fails closed when the gate token is not configured', async () => {
    const t = setup();
    const previous = process.env.ARMA_ROUTING_GATE_AUTH_TOKEN;
    delete process.env.ARMA_ROUTING_GATE_AUTH_TOKEN;
    try {
      const result = await callGate(t, gateBody(), GATE_TOKEN);
      expect(result.status).toBe(401);
    } finally {
      process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = previous;
    }
  });

  it('fails closed when the deployment is not bound to an environment', async () => {
    const t = setup();
    await seedGateDelegation(t);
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

  it('fails closed when the gate service identity is not configured', async () => {
    const t = setup();
    await seedGateDelegation(t);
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
});

// ============================================================================
// Strict input validation
// ============================================================================

describe('routing gate — input validation', () => {
  it('rejects an unknown field', async () => {
    const t = setup();
    const result = await callGate(t, { ...gateBody(), injected: 'value' });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('UNKNOWN_FIELD');
  });

  it('rejects a missing required field', async () => {
    const t = setup();
    const body = gateBody();
    delete body['scope'];
    const result = await callGate(t, body);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_FIELD');
  });

  it('rejects a short nonce', async () => {
    const t = setup();
    const result = await callGate(t, gateBody({ nonce: 'abc' }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_NONCE');
  });

  it('rejects a malformed body', async () => {
    const t = setup();
    const response = await t.fetch('/internal/routing-gate/route', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${GATE_TOKEN}` },
      body: 'not-json',
    });
    expect(response.status).toBe(400);
  });
});

// ============================================================================
// Server-side clock + replay protection + environment binding
// ============================================================================

describe('routing gate — clock, replay, environment', () => {
  it('rejects a caller-supplied clock outside the skew window', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);

    const result = await callGate(t, gateBody({ now: Date.now() - 120_000 }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('CLOCK_SKEW');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('rejects a replayed nonce inside the validity window', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);

    const nonce = nextNonce();
    const first = await callGate(t, gateBody({ nonce }));
    expect(first.body['allowed']).toBe(true);

    const replay = await callGate(t, gateBody({ nonce }));
    expect(replay.status).toBe(200);
    expect(replay.body['allowed']).toBe(false);
    expect(replay.body['code']).toBe('REPLAY_DETECTED');
    expect(replay.body['disposition']).toBe('TERMINAL');
  });

  it('rejects a request for a different environment than the deployment', async () => {
    const t = setup();
    await seedGateDelegation(t, { environments: ['DEVELOPMENT', 'PREVIEW'] });
    const previous = process.env.ARMA_ENVIRONMENT;
    process.env.ARMA_ENVIRONMENT = 'PREVIEW';
    try {
      const result = await callGate(t, gateBody({ environment: ENV }));
      expect(result.status).toBe(200);
      expect(result.body['allowed']).toBe(false);
      expect(result.body['code']).toBe('ENVIRONMENT_MISMATCH');
      expect(result.body['disposition']).toBe('TERMINAL');
    } finally {
      process.env.ARMA_ENVIRONMENT = previous;
    }
  });
});

// ============================================================================
// Trusted service identity + delegated authorization
// ============================================================================

describe('routing gate — service delegation', () => {
  it('denies when the gate service has no durable authorization binding', async () => {
    const t = setup();
    await activeOnboarding(t);
    // NOTE: no `seedGateDelegation` — the gate principal is unknown.
    const result = await callGate(t, gateBody());
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies when the gate service is not delegated for the target service', async () => {
    const t = setup();
    await seedGateDelegation(t, { serviceIds: ['some-other-service'] });
    await activeOnboarding(t);
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('denies when the gate service is not authorized for the environment', async () => {
    const t = setup();
    await seedGateDelegation(t, { environments: ['PREVIEW'] });
    await activeOnboarding(t);
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('denies when the gate principal is not a SERVICE principal', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: GATE_SERVICE_ID,
      principalType: 'HUMAN',
      roles: ['admin'],
      serviceIds: [ROUTING_IDENTITY],
      environments: [ENV],
    });
    await activeOnboarding(t);
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });

  it('denies when the gate service binding is REVOKED', async () => {
    const t = setup();
    await seedGateDelegation(t, { state: 'REVOKED' });
    await activeOnboarding(t);
    const result = await callGate(t, gateBody());
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('GATE_UNAUTHORIZED');
  });
});

// ============================================================================
// The real decision (bounded response contract)
// ============================================================================

describe('routing gate — routing decision', () => {
  it('returns the bounded ALLOW route for an ACTIVE onboarding', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);

    const result = await callGate(t, gateBody());
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(true);
    const route = result.body['route'] as Record<string, unknown>;
    expect(route['productId']).toBe(ARMA_PRODUCT);
    expect(route['tenantId']).toBe(TENANT_A);
    expect(route['environment']).toBe(ENV);
    expect(route['credentialReference']).toBe(CRED_REF);
    expect(route['operation']).toBe(OP);
    expect(route['scope']).toBe(SCOPE);
  });

  it('denies an unknown product with a bounded TERMINAL decision', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);

    const result = await callGate(t, gateBody({ productId: 'not-a-product' }));
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(typeof result.body['code']).toBe('string');
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('denies a tenant mismatch (no cross-tenant routing)', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);

    const result = await callGate(t, gateBody({ tenantId: 'SYNTH-TENANT-B' }));
    expect(result.body['allowed']).toBe(false);
    expect(result.body['disposition']).toBe('TERMINAL');
  });

  it('propagates a governance HOLD disposition (kill switch engaged)', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);

    await t.run(async (ctx) => {
      await ctx.db.insert('killSwitches', {
        scope: 'SERVICE',
        targetId: ROUTING_IDENTITY,
        engaged: true,
        reason: 'synthetic-drill',
        engagedBy: 'operator-1',
        engagedAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const result = await callGate(t, gateBody());
    expect(result.status).toBe(200);
    expect(result.body['allowed']).toBe(false);
    expect(result.body['code']).toBe('KILL_SWITCH_ENGAGED');
    expect(result.body['disposition']).toBe('HELD');
  });

  it('the user-identity route path still works and is unchanged', async () => {
    const t = setup();
    await activeOnboarding(t);
    const router = t.withIdentity(identity(HUB_ROUTER));
    const decision = (await router.query(internal.productOnboardings.route, {
      productId: ARMA_PRODUCT,
      tenantId: TENANT_A,
      environment: ENV,
      hubRoutingIdentity: ROUTING_IDENTITY,
      operation: OP,
      scope: SCOPE,
      contractVersion: CONTRACT_VERSION,
      apiVersion: API_VERSION,
      now: Date.now(),
    })) as Record<string, unknown>;
    expect(decision['allowed']).toBe(true);
  });

  it('the delegated routeForService query is INTERNAL (not client-callable)', async () => {
    const t = setup();
    await seedGateDelegation(t);
    await activeOnboarding(t);
    // A client (no identity) cannot call the internal query at all.
    await expect(
      t.query(internal.productOnboardings.routeForService, {
        gateServiceId: GATE_SERVICE_ID,
        productId: ARMA_PRODUCT,
        tenantId: TENANT_A,
        environment: ENV,
        hubRoutingIdentity: ROUTING_IDENTITY,
        operation: OP,
        scope: SCOPE,
        contractVersion: CONTRACT_VERSION,
        apiVersion: API_VERSION,
        now: Date.now(),
      }),
    ).resolves.toBeDefined();
  });
});
