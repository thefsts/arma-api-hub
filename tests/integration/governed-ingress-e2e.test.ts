// Phase 9 Chat 1 — the EXECUTABLE governed path, end to end.
//
// This suite drives the complete chain the PM required, with no step stubbed
// out into a factory:
//
//   authenticated product/service ingress        POST /v1/dispatch  (Fastify)
//     -> trusted identity + authorization        signature + credential binding
//       -> validated service registration        internal.productOnboardings.route
//         -> durable queue                       convex jobQueue table + /queue/*
//           -> governed worker                   createGovernedWorker + HttpDurableQueue
//             -> trusted routing gate            internal.productOnboardings.route
//               -> credential resolution         credentialReference -> signing material
//                 -> authorized destination      ComplianceCoreTransport (spy)
//                   -> receipt metadata validated /receipts/record + /receipts/metadata-validate
//
// The API process never dispatches governed work itself and never holds a
// destination credential: an accepted request is durably enqueued and only the
// governed worker may dispatch it.
//
// Evidence class: CONFIGURED DEVELOPMENT RUNTIME. The queue, the routing gate
// and the receipts boundary are the REAL Convex internals under convex-test;
// the Compliance Core destination is a spy transport. All identities are
// synthetic DEVELOPMENT values.

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  seedAuthorization,
  seedCredentialVersion,
  setup,
  type TestConvex,
} from '../convex/helpers.js';
import { loadConfig } from '@arma/config';
import { buildApp, type GovernedDispatchEnqueuer } from '@arma/api';
import {
  buildGovernedEnvelope,
  type ComplianceCoreTransport,
  type GovernedRequest,
  type RoutingDecision,
  type RoutingGateRequest,
  type TransportResult,
} from '@arma/compliance-core-client';
import {
  HttpDurableQueue,
  HttpReceiptRecorder,
  createGovernedWorker,
  type GovernedBoundary,
  type GovernedDispatchJobPayload,
} from '@arma/worker';

const QUEUE_TOKEN = 'synthetic-queue-token-0001'; // never a production value
const RECEIPTS_TOKEN = 'synthetic-receipts-token-0003'; // never a production value

process.env.ARMA_QUEUE_AUTH_TOKEN = QUEUE_TOKEN;
process.env.ARMA_RECEIPTS_AUTH_TOKEN = RECEIPTS_TOKEN;
process.env.ARMA_QUEUE_ACTOR = 'service:api-hub-worker';

const NOW = 1_700_000_000_000;
const PRODUCT = 'arma-system-360';
const ROUTING_IDENTITY = 'arma-system-360';
const TENANT = 'SYNTH-TENANT-A';
const ENV = 'DEVELOPMENT';
const CRED_REF = 'key-arma-0001';
const CONTRACT_VERSION = '1.0.0';
const API_VERSION = '1.1.0';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';
const HUB_ROUTER = 'hub-router';
const SECRET = 'synthetic-ingress-secret';

// ============================================================================
// Fixtures
// ============================================================================

async function seedRouter(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: HUB_ROUTER,
    principalType: 'HUMAN',
    roles: ['admin'],
    serviceIds: [ROUTING_IDENTITY],
    environments: [ENV],
  });
  return t.withIdentity(identity(HUB_ROUTER));
}

async function register(
  router: ReturnType<TestConvex['withIdentity']>,
  over: Record<string, unknown> = {},
): Promise<string> {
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

async function activate(
  router: ReturnType<TestConvex['withIdentity']>,
  onboardingId: string,
): Promise<void> {
  for (const to of ['REVIEWED', 'APPROVED', 'PROVISIONED', 'VERIFIED', 'ACTIVE']) {
    await router.mutation(internal.productOnboardings.advanceState, { onboardingId, to });
  }
  await seedCredentialVersion(router, CRED_REF, ROUTING_IDENTITY);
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
  result: TransportResult = {
    ok: true,
    body: '{"accepted":true}',
    correlationId: 'corr-0000001',
  },
): {
  transport: ComplianceCoreTransport;
  calls: GovernedRequest[];
} {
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

/** Route every outbound worker call into the convex-test HTTP boundary. */
function queueFetch(t: TestConvex): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? new URL(input) : new URL(input.toString());
    return await t.fetch(url.pathname, init);
  }) as typeof fetch;
}

/**
 * The API's durable enqueue adapter: it hands an accepted dispatch to the real
 * durable queue over the authenticated `/queue/jobs` boundary. This is the only
 * thing the ingress does with an accepted request.
 */
function enqueuer(t: TestConvex): GovernedDispatchEnqueuer {
  const post = queueFetch(t);
  return async (input) => {
    const response = await post('https://queue.test.local/queue/jobs', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${QUEUE_TOKEN}`,
      },
      body: JSON.stringify({
        jobId: input.jobId,
        type: input.type,
        payload: input.payload,
        attempt: input.attempt,
        maxAttempts: input.maxAttempts,
        enqueuedAt: input.enqueuedAt,
        availableAt: input.availableAt,
        tenantId: input.tenantId,
        environment: input.environment,
      }),
    });
    if (!response.ok) {
      throw new Error(`DURABLE_QUEUE_HTTP_${response.status}`);
    }
    const body = (await response.json()) as Record<string, unknown>;
    return {
      jobId: typeof body['jobId'] === 'string' ? body['jobId'] : input.jobId,
      created: body['created'] === true,
      status: typeof body['status'] === 'string' ? body['status'] : undefined,
    };
  };
}

function appFor(t: TestConvex, over: { enqueue?: boolean } = {}) {
  const config = loadConfig({ API_HUB_ENV: 'development' });
  return buildApp({
    config,
    resolveSecret: () => null,
    resolveGovernedSecret: (serviceIdentityId) =>
      serviceIdentityId === ROUTING_IDENTITY ? SECRET : null,
    telemetry: { now: () => NOW, hubRoutingIdentity: ROUTING_IDENTITY, productId: PRODUCT },
    ...(over.enqueue === false ? {} : { enqueueGovernedDispatch: enqueuer(t) }),
  });
}

function workerFor(
  router: ReturnType<TestConvex['withIdentity']>,
  t: TestConvex,
  transport: ComplianceCoreTransport,
) {
  const queue = new HttpDurableQueue<GovernedDispatchJobPayload>({
    queueUrl: 'https://queue.test.local/queue',
    internalAuthToken: QUEUE_TOKEN,
    timeoutMs: 5_000,
    leaseOwner: 'worker-a',
    leaseMs: 60_000,
    tenantId: TENANT,
    environment: ENV,
    fetchImpl: queueFetch(t),
  });
  const receipts = new HttpReceiptRecorder({
    receiptsUrl: 'https://receipts.test.local/receipts',
    internalAuthToken: RECEIPTS_TOKEN,
    timeoutMs: 5_000,
    fetchImpl: queueFetch(t),
  });
  const boundary: GovernedBoundary = {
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
    receipts,
  };
  return createGovernedWorker({ queue, clock: () => NOW, boundary });
}

async function jobRow(t: TestConvex, jobId: string) {
  return await t.query(internal.jobQueue.getByJobId, { jobId });
}

async function receiptRows(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query('receiptRecords').collect());
}

// ============================================================================
// 1. The full executable path: ingress -> queue -> worker -> gate -> receipt
// ============================================================================

describe('governed ingress — executable end-to-end path', () => {
  it('accepts a signed request, durably enqueues it, dispatches once, and verifies the receipt', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const app = appFor(t);
    await app.ready();

    const signed = signedEnvelope();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/dispatch',
      payload: { envelope: signed, body: JSON.stringify({ asOf: '2026-09-16' }) },
    });

    // 1. Authenticated ingress accepted the request and durably enqueued it.
    expect(response.statusCode).toBe(202);
    const accepted = response.json() as Record<string, unknown>;
    expect(accepted['accepted']).toBe(true);
    expect(accepted['requestId']).toBe(signed.requestId);
    expect(accepted['jobId']).toBe(signed.requestId);
    expect(accepted['duplicate']).toBe(false);
    expect(typeof accepted['traceId']).toBe('string');

    // 2. The work is DURABLE: it exists in the queue table before any worker runs.
    const queued = await jobRow(t, signed.requestId);
    expect(queued).not.toBeNull();
    expect(queued?.status).toBe('READY');
    expect(queued?.tenantId).toBe(TENANT);
    expect(queued?.environment).toBe(ENV);

    // 3. The governed worker reserves it, consults the routing gate, resolves
    //    the credential, forwards exactly once, and records a verified receipt.
    const { transport, calls } = spyTransport();
    const worker = workerFor(router, t, transport);
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.correlationId).toBe('corr-0000001');
    expect(typeof result?.receiptId).toBe('string');

    // 4. The receipt is durable and its METADATA is validated (not merely
    //    returned). This is metadata validation, not signature verification.
    const receipts = await receiptRows(t);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.eventId).toBe(signed.requestId);
    expect(receipts[0]?.serviceId).toBe(ROUTING_IDENTITY);
    expect(receipts[0]?.keyId).toBe(CRED_REF);
    expect(typeof receipts[0]?.metadataValidatedAt).toBe('number');
    expect(receipts[0]?.verificationKind).toBe('METADATA_ONLY');

    // 5. The job is ACKED in the database — no accepted work is left behind.
    const acked = await jobRow(t, signed.requestId);
    expect(acked?.status).toBe('ACKED');

    await app.close();
  });

  it('a tampered signature is rejected at the ingress and NOTHING is enqueued', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const app = appFor(t);
    await app.ready();

    const signed = signedEnvelope();
    const tampered: GovernedRequest = {
      ...signed,
      signature: signed.signature.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')),
    };
    const response = await app.inject({
      method: 'POST',
      url: '/v1/dispatch',
      payload: { envelope: tampered, body: '{}' },
    });

    expect(response.statusCode).toBe(401);
    expect((response.json() as Record<string, unknown>)['error']).toBe(
      'SIGNATURE_SIGNATURE_MISMATCH',
    );

    // No accepted work, no duplicate, no partial state.
    expect(await jobRow(t, signed.requestId)).toBeNull();
    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows).toHaveLength(0);

    await app.close();
  });

  it('an unknown service identity fails closed at the ingress (401 CREDENTIAL_UNKNOWN)', async () => {
    const t = setup();
    const app = appFor(t);
    await app.ready();

    const signed = signedEnvelope({ serviceIdentityId: 'unknown-service-identity' });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/dispatch',
      payload: { envelope: signed, body: '{}' },
    });

    expect(response.statusCode).toBe(401);
    expect((response.json() as Record<string, unknown>)['error']).toBe('CREDENTIAL_UNKNOWN');
    expect(await jobRow(t, signed.requestId)).toBeNull();

    await app.close();
  });

  it('a request signed for another environment is rejected (403 ENVIRONMENT_MISMATCH)', async () => {
    const t = setup();
    const app = appFor(t);
    await app.ready();

    const signed = signedEnvelope({ environment: 'PRODUCTION' });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/dispatch',
      payload: { envelope: signed, body: '{}' },
    });

    expect(response.statusCode).toBe(403);
    expect((response.json() as Record<string, unknown>)['error']).toBe('ENVIRONMENT_MISMATCH');
    expect(await jobRow(t, signed.requestId)).toBeNull();

    await app.close();
  });

  it('a request for an unregistered product is accepted durably, then DEAD_LETTERED by the worker with no dispatch', async () => {
    const t = setup();
    const router = await seedRouter(t);
    // No onboarding registered -> the routing gate denies PRODUCT_DENIED (TERMINAL).

    const app = appFor(t);
    await app.ready();

    const signed = signedEnvelope();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/dispatch',
      payload: { envelope: signed, body: '{}' },
    });
    expect(response.statusCode).toBe(202);
    expect(await jobRow(t, signed.requestId)).not.toBeNull();

    const { transport, calls } = spyTransport();
    const worker = workerFor(router, t, transport);
    const result = await worker.runOnce(NOW);

    expect(result?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
    expect(await receiptRows(t)).toHaveLength(0);

    const dead = await jobRow(t, signed.requestId);
    expect(dead?.status).toBe('DEAD_LETTERED');

    await app.close();
  });

  it('fails closed when no durable enqueuer is configured (503 INGRESS_NOT_CONFIGURED)', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const app = appFor(t, { enqueue: false });
    await app.ready();

    const signed = signedEnvelope();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/dispatch',
      payload: { envelope: signed, body: '{}' },
    });

    expect(response.statusCode).toBe(503);
    expect((response.json() as Record<string, unknown>)['error']).toBe('INGRESS_NOT_CONFIGURED');
    expect(await jobRow(t, signed.requestId)).toBeNull();

    await app.close();
  });

  it('re-enqueuing the same request is idempotent: one durable job, one dispatch', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const app = appFor(t);
    await app.ready();

    const signed = signedEnvelope();
    const payload = { envelope: signed, body: JSON.stringify({ asOf: '2026-09-16' }) };
    const first = await app.inject({ method: 'POST', url: '/v1/dispatch', payload });
    const second = await app.inject({ method: 'POST', url: '/v1/dispatch', payload });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);

    const rows = await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
    expect(rows).toHaveLength(1);

    const { transport, calls } = spyTransport();
    const worker = workerFor(router, t, transport);
    expect((await worker.runOnce(NOW))?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);

    await app.close();
  });
});
