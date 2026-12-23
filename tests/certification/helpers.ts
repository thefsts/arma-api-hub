// ARMA API Hub — QA certification fixtures (Chat 4).
//
// Shared, dependency-light fixtures for the release-certification suites under
// `tests/certification/`. Every value here is SYNTHETIC and DEVELOPMENT-scoped:
// no production tenant, no production credential, no real vendor endpoint.
//
// The suites drive the REAL surfaces:
//   * the bearer-authenticated HTTP boundary in `convex/http.ts`
//     (via convex-test `t.fetch`, which runs the real httpRouter + httpAction);
//   * the REAL internal Convex functions (`internal.jobQueue.*`,
//     `internal.productOnboardings.*`, `internal.routingGate.*`);
//   * the REAL worker client (`HttpDurableQueue`) where the client/server
//     contract itself is under test.
//
// Nothing here mocks the control plane. Mocks are limited to the Compliance
// Core transport, which is explicitly out of process.

import { internal } from '../../convex/_generated/api.js';
import { identity, seedAuthorization, type TestConvex } from '../convex/helpers.js';

// ---------------------------------------------------------------------------
// Synthetic constants (DEVELOPMENT only)
// ---------------------------------------------------------------------------

export const QUEUE_TOKEN = 'synthetic-queue-token-cert-0001';
export const GATE_TOKEN = 'synthetic-gate-token-cert-0002';
export const QUEUE_ACTOR = 'service:api-hub-worker-cert';

export const TENANT_A = 'SYNTH-TENANT-CERT-A';
export const TENANT_B = 'SYNTH-TENANT-CERT-B';
export const ENV_DEV = 'DEVELOPMENT';
export const ENV_PROD = 'PRODUCTION';
export const NOW = 1_700_000_000_000; // 2023-11-14T22:13:20Z -> billing period 2023-11

export const PRODUCT = 'arma-system-360';
export const ROUTING_IDENTITY = 'arma-system-360';
export const CRED_REF = 'key-arma-cert-0001';
export const CONTRACT_VERSION = '1.0.0';
export const API_VERSION = '1.1.0';
export const OP = 'compliance.applicability.read';
export const SCOPE = 'compliance.read';
export const HUB_ROUTER = 'cert-hub-router';
export const GATE_SERVICE_ID = 'cert-routing-gate-service';
export const CONNECTOR_ID = 'conn-synth-cert-01';
export const VENDOR_ID = 'vnd-synth-cert-01';

/**
 * Install the server-side bearer tokens for the duration of a suite.
 * `convex/http.ts` fails closed when these are unset, so every suite that
 * exercises the HTTP boundary must call this before issuing requests.
 */
export function installBoundaryEnv(): void {
  process.env.ARMA_QUEUE_AUTH_TOKEN = QUEUE_TOKEN;
  process.env.ARMA_ROUTING_GATE_AUTH_TOKEN = GATE_TOKEN;
  process.env.ARMA_QUEUE_ACTOR = QUEUE_ACTOR;
  process.env.ARMA_ENVIRONMENT = ENV_DEV;
  process.env.ARMA_ROUTING_GATE_SERVICE_ID = GATE_SERVICE_ID;
}

export function clearBoundaryEnv(): void {
  delete process.env.ARMA_QUEUE_AUTH_TOKEN;
  delete process.env.ARMA_ROUTING_GATE_AUTH_TOKEN;
  delete process.env.ARMA_ENVIRONMENT;
  delete process.env.ARMA_ROUTING_GATE_SERVICE_ID;
}

// ---------------------------------------------------------------------------
// HTTP boundary driver
// ---------------------------------------------------------------------------

export interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}

export async function post(
  t: TestConvex,
  path: string,
  body: unknown,
  token: string | null = QUEUE_TOKEN,
  extraHeaders: Record<string, string> = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...extraHeaders };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  const response = await t.fetch(path, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { raw: text };
    }
  }
  return { status: response.status, body: parsed };
}

// ---------------------------------------------------------------------------
// Queue fixtures
// ---------------------------------------------------------------------------

export function jobBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobId: 'job-0001',
    type: 'governed.dispatch',
    payload: { request: { tenantId: TENANT_A, environment: ENV_DEV } },
    attempt: 0,
    maxAttempts: 3,
    enqueuedAt: NOW,
    availableAt: NOW,
    ...over,
  };
}

export async function enqueueJob(
  t: TestConvex,
  over: Record<string, unknown> = {},
  token: string | null = QUEUE_TOKEN,
): Promise<HttpResult> {
  return await post(t, '/queue/jobs', jobBody(over), token);
}

export async function reserveJob(
  t: TestConvex,
  over: Record<string, unknown> = {},
  token: string | null = QUEUE_TOKEN,
): Promise<HttpResult> {
  return await post(
    t,
    '/queue/reserve',
    { now: NOW, leaseOwner: 'worker-a', leaseMs: 60_000, ...over },
    token,
  );
}

export async function queueRow(t: TestConvex, jobId: string) {
  return await t.query(internal.jobQueue.getByJobId, { jobId });
}

export async function auditActions(t: TestConvex): Promise<string[]> {
  const rows = await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
  return rows.map((r) => r.action);
}

// ---------------------------------------------------------------------------
// Governance fixtures (real control-plane records, real routing authority)
// ---------------------------------------------------------------------------

type Router = ReturnType<TestConvex['withIdentity']>;

/** Seed a durably-authorized routing principal and return its identity view. */
export async function seedRouter(
  t: TestConvex,
  environment: string = ENV_DEV,
  routingIdentity: string = ROUTING_IDENTITY,
): Promise<Router> {
  await seedAuthorization(t, {
    principalId: HUB_ROUTER,
    principalType: 'HUMAN',
    roles: ['admin'],
    serviceIds: [routingIdentity],
    environments: [environment as 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION'],
  });
  return t.withIdentity(identity(HUB_ROUTER));
}

export interface OnboardingOptions {
  productId?: string;
  tenantId?: string;
  environment?: string;
  hubRoutingIdentity?: string;
  credentialReference?: string;
}

/** Register a synthetic onboarding and walk it to ACTIVE. */
export async function seedActiveOnboarding(
  t: TestConvex,
  over: OnboardingOptions = {},
): Promise<string> {
  const router = await seedRouter(t, over.environment ?? ENV_DEV);
  const onboardingId = (await router.mutation(internal.productOnboardings.register, {
    productId: over.productId ?? PRODUCT,
    tenantId: over.tenantId ?? TENANT_A,
    environment: over.environment ?? ENV_DEV,
    hubRoutingIdentity: over.hubRoutingIdentity ?? ROUTING_IDENTITY,
    allowedScopes: [SCOPE],
    allowedOperations: [OP],
    credentialReference: over.credentialReference ?? CRED_REF,
    contractVersion: CONTRACT_VERSION,
  })) as string;
  for (const to of ['REVIEWED', 'APPROVED', 'PROVISIONED', 'VERIFIED', 'ACTIVE']) {
    await router.mutation(internal.productOnboardings.advanceState, { onboardingId, to });
  }
  return onboardingId;
}

/** Seed a connector subscription binding the routing identity to a vendor. */
export async function seedConnector(
  t: TestConvex,
  connectorId: string = CONNECTOR_ID,
  vendorId: string = VENDOR_ID,
  serviceId: string = ROUTING_IDENTITY,
): Promise<void> {
  const router = await seedRouter(t);
  await router.mutation(internal.costVendors.registerSubscription, {
    connectorId,
    vendorId,
    serviceId,
    plan: 'synthetic-plan',
    lifecycle: 'ACTIVE',
    monthlyBaseMinor: 0,
    currency: 'USD',
  });
}

/** Engage or release a kill switch directly (server-authoritative record). */
export async function setKillSwitch(
  t: TestConvex,
  scope: 'SERVICE' | 'CONNECTOR' | 'CONTROL_PLANE' | 'VENDOR',
  targetId: string,
  engaged: boolean,
): Promise<void> {
  await t.run(async (ctx) => {
    const existing = await ctx.db
      .query('killSwitches')
      .withIndex('by_scope_target', (q) => q.eq('scope', scope).eq('targetId', targetId))
      .first();
    if (existing === null) {
      await ctx.db.insert('killSwitches', {
        scope,
        targetId,
        engaged,
        reason: 'certification-fixture',
        engagedAt: engaged ? NOW : undefined,
        releasedAt: engaged ? undefined : NOW,
        updatedAt: NOW,
      });
      return;
    }
    await ctx.db.patch(existing._id, {
      engaged,
      ...(engaged ? { engagedAt: NOW, releasedAt: undefined } : { releasedAt: NOW }),
      updatedAt: NOW,
    });
  });
}

/** Seed a vendor shutdown control record. */
export async function setVendorShutdown(
  t: TestConvex,
  vendorId: string,
  status: 'ACTIVE' | 'RELEASED',
  connectorId?: string,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('vendorShutdownControls', {
      shutdownId: `shutdown-${vendorId}-${status}`,
      vendorId,
      ...(connectorId !== undefined ? { connectorId } : {}),
      status,
      reason: 'certification-fixture',
      activatedBy: 'cert',
      activatedAt: NOW,
      ...(status === 'RELEASED' ? { releasedAt: NOW } : {}),
    });
  });
}

/** Seed a spending limit for a connector in the billing period of `NOW`. */
export async function setSpendLimit(
  t: TestConvex,
  connectorId: string,
  vendorId: string,
  action: 'WARN' | 'THROTTLE' | 'BLOCK',
  consumedMinor: number,
  limitMinor: number,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('spendingLimits', {
      limitId: `limit-${connectorId}-${action}`,
      connectorId,
      vendorId,
      billingPeriod: '2023-11',
      limitMinor,
      consumedMinor,
      currency: 'USD',
      action,
      thresholdStatus: consumedMinor >= limitMinor ? 'EXCEEDED' : 'OK',
      updatedAt: NOW,
    });
  });
}

/** Seed a credential version record for a credential reference. */
export async function setCredentialState(
  t: TestConvex,
  keyId: string,
  state: 'ACTIVE' | 'REVOKED' | 'RETIRED',
  serviceId: string = ROUTING_IDENTITY,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('credentialVersions', {
      serviceId,
      keyId,
      version: 1,
      state,
      algorithm: 'HMAC-SHA256',
      createdAt: NOW,
      ...(state === 'ACTIVE' ? { activatedAt: NOW } : {}),
      ...(state === 'REVOKED' ? { revokedAt: NOW, revokedReason: 'certification-fixture' } : {}),
      ...(state === 'RETIRED' ? { retiredAt: NOW } : {}),
    });
  });
}

/** Seed the durable SERVICE delegation the routing gate resolves against. */
export async function seedGateDelegation(
  t: TestConvex,
  environment: string = ENV_DEV,
  routingIdentity: string = ROUTING_IDENTITY,
): Promise<void> {
  await seedAuthorization(t, {
    principalId: GATE_SERVICE_ID,
    principalType: 'SERVICE',
    roles: ['service'],
    serviceIds: [routingIdentity],
    environments: [environment as 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION'],
  });
}

export function gateBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    productId: PRODUCT,
    tenantId: TENANT_A,
    environment: ENV_DEV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    operation: OP,
    scope: SCOPE,
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
    now: Date.now(),
    nonce: `nonce-${Math.random().toString(36).slice(2)}-cert`,
    ...over,
  };
}
