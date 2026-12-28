// Phase 1A item 10/11 — cost guard wired into the authenticated HTTP boundaries
// and durable replay / duplicate-charge prevention through those boundaries.
//
// Two proofs against the REAL Convex HTTP routes (`convex/http.ts`):
//
//   1. RATE-LIMIT ENFORCEMENT AT THE GATE. `routeForService` never reads
//      connection policies, so a per-minute rate limit is enforced EXCLUSIVELY
//      by the new `costGuard.enforceGovernedDispatch`. Calling
//      `POST /internal/routing-gate/route` twice with a 1/minute policy yields
//      ALLOW then `RATE_LIMITED` / `CLEAN_RETRYABLE` — proving the guard is on
//      the actual governed dispatch path, not a dead primitive.
//
//   2. REPLAYED RECEIPT NEVER DOUBLE-CHARGES. `POST /receipts/record` twice
//      with the same signed request id records usage + one cost event once;
//      the replay is idempotent (no second usage row, no second charge).
//
// Evidence class: CONFIGURED DEVELOPMENT RUNTIME (convex-test-backed real HTTP
// routes + real internal mutations). All identities/tenants are synthetic.

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  seedAuthorization,
  seedCredentialVersion,
  setup,
  type TestConvex,
} from '../convex/helpers.js';

const GATE_TOKEN = 'synthetic-gate-token-0002';
const RECEIPTS_TOKEN = 'synthetic-receipts-token-0003';
const GATE_SERVICE_ID = 'service:api-hub-routing-gate';
const HUB_ROUTER = 'hub-router';

process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = GATE_TOKEN;
process.env.ARMA_RECEIPTS_AUTH_TOKEN = RECEIPTS_TOKEN;
process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
process.env.ARMA_ROUTING_GATE_SERVICE_ID = GATE_SERVICE_ID;

const ARMA_PRODUCT = 'arma-system-360';
const ROUTING_IDENTITY = 'arma-system-360';
const TENANT_A = 'SYNTH-TENANT-A';
const ENV = 'DEVELOPMENT';
const CRED_REF = 'key-arma-dev-0001';
const CONTRACT_VERSION = '1.0.0';
const API_VERSION = '1.1.0';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';
const CONNECTOR_ID = 'conn-0001';
const VENDOR_ID = 'vnd-0001';

interface GateResult {
  status: number;
  body: Record<string, unknown>;
}

let nonceCounter = 0;
function nextNonce(): string {
  nonceCounter += 1;
  return `replay-nonce-${String(nonceCounter).padStart(12, '0')}`;
}

async function callGate(t: TestConvex, body: Record<string, unknown>): Promise<GateResult> {
  const response = await t.fetch('/internal/routing-gate/route', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${GATE_TOKEN}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : {} };
}

function gateBody(): Record<string, unknown> {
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
  };
}

async function seedGateContext(t: TestConvex): Promise<void> {
  await seedAuthorization(t, {
    principalId: GATE_SERVICE_ID,
    principalType: 'SERVICE',
    roles: ['service'],
    serviceIds: [ROUTING_IDENTITY],
    environments: [ENV],
  });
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
  await t.mutation(internal.costVendors.registerSubscription, {
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    serviceId: ROUTING_IDENTITY,
    plan: 'synthetic-plan',
    lifecycle: 'ACTIVE',
    monthlyBaseMinor: 0,
    currency: 'USD',
  });
}

describe('routing gate — cost guard enforces rate limits on the dispatch path', () => {
  it('ALLOWs the first request, then denies RATE_LIMITED / CLEAN_RETRYABLE', async () => {
    const t = setup();
    await seedGateContext(t);
    // A 1/minute rate limit on the service. routeForService never reads
    // connection policies, so only the cost guard can enforce this.
    await t.run(async (ctx) => {
      await ctx.db.insert('connectionPolicies', {
        policyId: 'pol-0001',
        serviceId: ROUTING_IDENTITY,
        destination: 'vendor:compliance',
        allowed: true,
        classificationCeiling: 'INTERNAL',
        rateLimitPerMinute: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const first = await callGate(t, gateBody());
    expect(first.status).toBe(200);
    expect(first.body['allowed']).toBe(true);

    const second = await callGate(t, gateBody());
    expect(second.status).toBe(200);
    expect(second.body['allowed']).toBe(false);
    expect(second.body['code']).toBe('RATE_LIMITED');
    expect(second.body['disposition']).toBe('CLEAN_RETRYABLE');
  });
});

describe('/receipts/record — durable replay / duplicate-charge prevention', () => {
  async function postReceipt(
    t: TestConvex,
    eventId: string,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await t.fetch('/receipts/record', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${RECEIPTS_TOKEN}` },
      body: JSON.stringify({
        eventId,
        serviceId: ROUTING_IDENTITY,
        signatureAlgorithm: 'HMAC-SHA256',
        keyId: CRED_REF,
        bodyHash: 'a'.repeat(64),
      }),
    });
    const text = await response.text();
    return { status: response.status, body: text.length > 0 ? JSON.parse(text) : {} };
  }

  it('records one cost event and one usage row; a replay adds neither', async () => {
    const t = setup();
    await t.mutation(internal.costVendors.registerSubscription, {
      connectorId: CONNECTOR_ID,
      vendorId: VENDOR_ID,
      serviceId: ROUTING_IDENTITY,
      plan: 'synthetic-plan',
      lifecycle: 'ACTIVE',
      monthlyBaseMinor: 0,
      currency: 'USD',
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('vendorPriceVersions', {
        pricingVersionId: 'pv-0001',
        vendorId: VENDOR_ID,
        unitType: 'REQUEST',
        unitPriceMinor: 50,
        currency: 'USD',
        pricingSource: 'synthetic-contract',
        effectiveFrom: Date.now() - 1_000,
        createdAt: Date.now() - 1_000,
      });
    });

    const first = await postReceipt(t, 'req-replay-0001');
    expect(first.status).toBe(200);

    const second = await postReceipt(t, 'req-replay-0001');
    expect(second.status).toBe(200);

    const usage = await t.run(async (ctx) => ctx.db.query('apiUsageRecords').collect());
    const costs = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(usage).toHaveLength(1);
    expect(costs).toHaveLength(1);
    expect(costs[0]?.amountMinor).toBe(50);
    expect(costs[0]?.requestId).toBe('req-replay-0001');
  });
});
