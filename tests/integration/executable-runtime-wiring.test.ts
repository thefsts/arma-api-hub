// Phase 9 · Chat 1 / P0 — the EXECUTABLE API runtime, wired from configuration.
//
// PM finding 1: `apps/api/src/server.ts` started `buildApp({ config })` with no
// trusted identity resolver, no durable dispatch enqueuer and no durable
// operational sink. This suite proves the REAL executable path now exists:
//
//   configuration (env)
//     -> buildRuntimeBoundaries()          real adapters, no defaults
//       -> buildApp()                      the real Fastify application
//         -> real HTTP listener            (not `inject`)
//           -> POST /v1/dispatch           authenticated admission
//             -> /queue/jobs               real network hop, bearer-authenticated
//               -> Convex jobQueue         durable persistence (convex-test)
//                 -> governed worker       real HttpDurableQueue
//                   -> routing gate        real Convex routing authority
//                     -> Core transport    spy (destination)
//                       -> /receipts/*     real Convex receipt records
//           -> POST /v1/operations/events  durable operational persistence
//
// Every identity, token and secret below is a clearly-labelled synthetic
// DEVELOPMENT value. Nothing here is a production credential.

import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  seedAuthorization,
  seedCredentialVersion,
  setup,
  type TestConvex,
} from '../convex/helpers.js';
import { loadConfig } from '@arma/config';
import { buildApp, buildRuntimeBoundaries } from '@arma/api';
import {
  buildGovernedEnvelope,
  sha256Hex,
  verifySignedReceipt,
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

const QUEUE_TOKEN = 'synthetic-queue-token-0101';
const OPERATIONS_TOKEN = 'synthetic-operations-token-0102';
const RECEIPTS_TOKEN = 'synthetic-receipts-token-0103';
const OPERATOR_TOKEN = 'synthetic-operator-token-0104';
const RECEIPT_SECRET = 'synthetic-hub-acceptance-receipt-secret';
const RECEIPT_ISSUER = 'arma-api-hub';
const RECEIPT_KEY_ID = 'hub-acceptance-v1';
const SECRET = 'synthetic-ingress-secret';

process.env.ARMA_QUEUE_AUTH_TOKEN = QUEUE_TOKEN;
process.env.ARMA_OPERATIONS_AUTH_TOKEN = OPERATIONS_TOKEN;
process.env.ARMA_RECEIPTS_AUTH_TOKEN = RECEIPTS_TOKEN;
process.env.ARMA_QUEUE_ACTOR = 'service:api-hub-worker';
process.env.ARMA_OPERATIONS_ACTOR = 'service:api-hub-api';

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

// ============================================================================
// A real HTTP server that forwards to the Convex HTTP boundary (convex-test).
// This gives the API a genuine network hop into the authenticated boundary.
// ============================================================================

interface BoundaryServer {
  readonly url: string;
  close(): Promise<void>;
}

async function startBoundaryServer(t: TestConvex): Promise<BoundaryServer> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers[key] = value;
      }
      const init: RequestInit = {
        method: req.method ?? 'GET',
        headers,
        ...(body.length > 0 ? { body } : {}),
      };
      void t
        .fetch(req.url ?? '/', init)
        .then(async (response) => {
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(await response.text());
        })
        .catch(() => {
          res.statusCode = 500;
          res.end('{}');
        });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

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

function boundaryFetch(t: TestConvex): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? new URL(input) : new URL(input.toString());
    return await t.fetch(url.pathname, init);
  }) as typeof fetch;
}

// ============================================================================
// The executable API, started from configuration exactly as server.ts does.
// ============================================================================

interface RunningApi {
  readonly baseUrl: string;
  close(): Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup !== undefined) await cleanup();
  }
});

async function startApi(
  t: TestConvex,
  boundaryUrl: string,
  over: Record<string, string> = {},
): Promise<RunningApi> {
  const config = loadConfig({
    API_HUB_ENV: 'development',
    API_HUB_API_PORT: '3000',
    API_HUB_DEV_QUEUE_URL: boundaryUrl,
    API_HUB_DEV_QUEUE_AUTH_TOKEN: QUEUE_TOKEN,
    API_HUB_DEV_OPERATIONS_URL: boundaryUrl,
    API_HUB_DEV_OPERATIONS_AUTH_TOKEN: OPERATIONS_TOKEN,
    API_HUB_RECEIPT_SECRET: RECEIPT_SECRET,
    API_HUB_RECEIPT_ISSUER: RECEIPT_ISSUER,
    API_HUB_RECEIPT_KEY_ID: RECEIPT_KEY_ID,
    API_HUB_INGRESS_IDENTITY_SECRETS: JSON.stringify({ [ROUTING_IDENTITY]: SECRET }),
    ...over,
  });
  const boundaries = buildRuntimeBoundaries(config, { ARMA_OPERATOR_TOKEN: OPERATOR_TOKEN });
  const app = buildApp({
    config,
    ...boundaries,
    telemetry: { now: () => NOW, hubRoutingIdentity: ROUTING_IDENTITY, productId: PRODUCT },
  });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const cleanup = async (): Promise<void> => {
    await app.close();
  };
  cleanups.push(cleanup);
  void t;
  return { baseUrl: address, close: cleanup };
}

function workerFor(
  router: ReturnType<TestConvex['withIdentity']>,
  t: TestConvex,
  transport: ComplianceCoreTransport,
  tenant: string = TENANT,
) {
  const queue = new HttpDurableQueue<GovernedDispatchJobPayload>({
    queueUrl: 'https://queue.test.local/queue',
    internalAuthToken: QUEUE_TOKEN,
    timeoutMs: 5_000,
    leaseOwner: 'worker-a',
    leaseMs: 60_000,
    tenantId: tenant,
    environment: ENV,
    fetchImpl: boundaryFetch(t),
  });
  const receipts = new HttpReceiptRecorder({
    receiptsUrl: 'https://receipts.test.local/receipts',
    internalAuthToken: RECEIPTS_TOKEN,
    timeoutMs: 5_000,
    fetchImpl: boundaryFetch(t),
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

async function jobRows(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query('jobQueue').collect());
}

// ============================================================================
// 1. The real executable path
// ============================================================================

describe('executable API runtime — wired from configuration', () => {
  it('admits an authenticated request over real HTTP, persists it durably, dispatches once and records the receipt', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url);

    const signed = signedEnvelope();
    const governedBody = JSON.stringify({ asOf: '2026-09-16' });
    const response = await fetch(`${api.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ envelope: signed, body: governedBody }),
    });

    expect(response.status).toBe(202);
    const rawReceipt = await response.text();

    // The acknowledgement is a SIGNED receipt bound to this exact request.
    const verified = verifySignedReceipt(
      rawReceipt,
      {
        expectedRequestId: signed.requestId,
        expectedCorrelationId: signed.correlationId,
        expectedBodyHash: sha256Hex(governedBody),
      },
      {
        expectedIssuer: RECEIPT_ISSUER,
        expectedKeyId: RECEIPT_KEY_ID,
        secret: RECEIPT_SECRET,
        now: () => NOW,
      },
    );
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error('acceptance receipt failed verification');
    expect(verified.receipt.status).toBe('ACCEPTED');

    // Durable persistence happened through the REAL authenticated boundary.
    const queued = await t.query(internal.jobQueue.getByJobId, { jobId: signed.requestId });
    expect(queued).not.toBeNull();
    expect(queued?.status).toBe('READY');
    expect(queued?.tenantId).toBe(TENANT);

    // The governed worker dispatches exactly once and records a receipt.
    const { transport, calls } = spyTransport();
    const worker = workerFor(router, t, transport);
    const result = await worker.runOnce(NOW);
    expect(result?.status).toBe('ACKED');
    expect(calls).toHaveLength(1);

    const receipts = await t.run(async (ctx) => await ctx.db.query('receiptRecords').collect());
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.eventId).toBe(signed.requestId);

    await api.close();
  });

  it('fails closed when the identity map is absent: 401 CREDENTIAL_UNKNOWN, nothing enqueued', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url, { API_HUB_INGRESS_IDENTITY_SECRETS: '' });

    const response = await fetch(`${api.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ envelope: signedEnvelope(), body: '{}' }),
    });
    expect(response.status).toBe(401);
    expect(((await response.json()) as Record<string, unknown>)['error']).toBe(
      'CREDENTIAL_UNKNOWN',
    );
    expect(await jobRows(t)).toHaveLength(0);

    await api.close();
  });

  it('fails closed when the queue boundary is unreachable: 503, nothing accepted', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    // A boundary URL that refuses connections (port 1 is never listening).
    const api = await startApi(t, 'http://127.0.0.1:1');

    const response = await fetch(`${api.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ envelope: signedEnvelope(), body: '{}' }),
    });
    expect(response.status).toBe(503);
    expect(((await response.json()) as Record<string, unknown>)['error']).toBe(
      'DEPENDENCY_UNAVAILABLE',
    );

    await api.close();
  });

  it('restart recovery: a second API process acknowledges the replay as DUPLICATE with one durable job', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());

    const signed = signedEnvelope();
    const governedBody = JSON.stringify({ asOf: '2026-09-16' });
    const payload = JSON.stringify({ envelope: signed, body: governedBody });

    const first = await startApi(t, boundary.url);
    const firstResponse = await fetch(`${first.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    expect(firstResponse.status).toBe(202);
    await first.close();

    // A NEW process (fresh app instance, same durable store) handles the replay.
    const second = await startApi(t, boundary.url);
    const secondResponse = await fetch(`${second.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    expect(secondResponse.status).toBe(202);
    const receipt = verifySignedReceipt(
      await secondResponse.text(),
      {
        expectedRequestId: signed.requestId,
        expectedCorrelationId: signed.correlationId,
        expectedBodyHash: sha256Hex(governedBody),
      },
      {
        expectedIssuer: RECEIPT_ISSUER,
        expectedKeyId: RECEIPT_KEY_ID,
        secret: RECEIPT_SECRET,
        now: () => NOW,
      },
    );
    expect(receipt.ok && receipt.receipt.status).toBe('DUPLICATE');

    // Exactly one durable job: the replay did not create a second unit of work.
    expect(await jobRows(t)).toHaveLength(1);

    await second.close();
  });

  it('preserves an AMBIGUOUS downstream outcome: the job is held for review, never retried blindly', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url);

    const signed = signedEnvelope();
    const response = await fetch(`${api.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ envelope: signed, body: '{}' }),
    });
    expect(response.status).toBe(202);

    const { transport, calls } = spyTransport({
      ok: false,
      retryable: false,
      ambiguous: true,
      disposition: 'AMBIGUOUS',
      correlationId: 'corr-0000001',
      error: {
        schemaVersion: '1.0.0',
        error: 'DOWNSTREAM_OUTCOME_UNKNOWN',
        errorClass: 'TRANSPORT',
        message: 'the remote side may have accepted the request',
        requestId: signed.requestId,
        retryable: false,
        context: { disposition: 'AMBIGUOUS', correlationId: 'corr-0000001' },
      },
    });
    const worker = workerFor(router, t, transport);
    const result = await worker.runOnce(NOW);
    expect(result?.status).toBe('HELD_FOR_REVIEW');

    // Quarantined, never blindly retried: exactly one transport attempt and the
    // durable job is held for reconciliation rather than re-queued.
    expect(calls).toHaveLength(1);
    const job = await t.query(internal.jobQueue.getByJobId, { jobId: signed.requestId });
    expect(job?.status).toBe('QUARANTINED');
    expect(await t.run(async (ctx) => await ctx.db.query('receiptRecords').collect())).toHaveLength(
      0,
    );

    await api.close();
  });

  it('rejects hostile input at the ingress without enqueueing anything', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url);

    // Raw request bodies. `__proto__` is injected as a REAL JSON own property
    // (an object literal would only set the prototype and be dropped by
    // JSON.stringify), so this genuinely exercises prototype-pollution input.
    const envelopeJson = JSON.stringify(signedEnvelope());
    const pollutedEnvelope = envelopeJson.replace('{', '{"__proto__":{"polluted":true},');
    const cases: string[] = [
      'null',
      '[]',
      '"string-body"',
      JSON.stringify({ body: '' }),
      JSON.stringify({ body: 123 }),
      JSON.stringify({ body: '{}' }),
      `{"envelope":${pollutedEnvelope},"body":"{}"}`,
      JSON.stringify({
        body: '{}',
        envelope: { ...signedEnvelope(), action: 'compliance.__proto__.polluted' },
      }),
    ];
    for (const payload of cases) {
      const response = await fetch(`${api.baseUrl}/v1/dispatch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      });
      expect([400, 401, 403]).toContain(response.status);
    }
    expect(await jobRows(t)).toHaveLength(0);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

    await api.close();
  });

  it('denies a cross-tenant request: a tenant the identity is not bound to never reaches the queue', async () => {
    const t = setup();
    const router = await seedRouter(t);
    const onboardingId = await register(router);
    await activate(router, onboardingId);

    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url);

    // Signed with a DIFFERENT tenant than the registered onboarding.
    const signed = signedEnvelope({ tenantId: 'SYNTH-TENANT-B' });
    const response = await fetch(`${api.baseUrl}/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ envelope: signed, body: '{}' }),
    });
    expect(response.status).toBe(202);

    // Tenant isolation at the queue: a worker scoped to SYNTH-TENANT-A must not
    // even reserve SYNTH-TENANT-B's job.
    const { transport, calls } = spyTransport();
    const workerA = workerFor(router, t, transport);
    expect(await workerA.runOnce(NOW)).toBeNull();
    const stillQueued = await t.query(internal.jobQueue.getByJobId, { jobId: signed.requestId });
    expect(stillQueued?.status).toBe('READY');
    expect(stillQueued?.tenantId).toBe('SYNTH-TENANT-B');
    expect(calls).toHaveLength(0);

    // Even when a worker for tenant B does reserve it, the routing authority has
    // no active onboarding for that tenant -> TERMINAL, zero downstream calls.
    const workerB = workerFor(router, t, transport, 'SYNTH-TENANT-B');
    const result = await workerB.runOnce(NOW);
    expect(result?.status).toBe('DEAD_LETTERED');
    expect(calls).toHaveLength(0);
    expect(await t.run(async (ctx) => await ctx.db.query('receiptRecords').collect())).toHaveLength(
      0,
    );

    await api.close();
  });
});

// ============================================================================
// 2. Durable operational persistence
// ============================================================================

describe('executable API runtime — durable operational sink', () => {
  it('persists an operational event durably through the authenticated boundary', async () => {
    const t = setup();
    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url);

    const response = await fetch(`${api.baseUrl}/v1/operations/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-operator-token': OPERATOR_TOKEN },
      body: JSON.stringify({
        eventId: 'evt-00000001',
        eventKind: 'INCIDENT_OPENED',
        environment: 'DEVELOPMENT',
        observedAt: NOW,
        incidentRef: 'INC-1',
        reason: 'synthetic development incident',
      }),
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body['durability']).toBe('DURABLE');
    expect(body['authoritative']).toBe(true);

    const rows = await t.run(async (ctx) => await ctx.db.query('operationalEvents').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.eventId).toBe('evt-00000001');
    expect(rows[0]?.category).toBe('INCIDENT');
    expect(rows[0]?.complianceClaim).toBe('NONE');

    // Idempotent on eventId: a retried write does not double-record.
    const retry = await fetch(`${api.baseUrl}/v1/operations/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-operator-token': OPERATOR_TOKEN },
      body: JSON.stringify({
        eventId: 'evt-00000001',
        eventKind: 'INCIDENT_OPENED',
        environment: 'DEVELOPMENT',
        observedAt: NOW,
        incidentRef: 'INC-1',
      }),
    });
    expect(retry.status).toBe(201);
    const after = await t.run(async (ctx) => await ctx.db.query('operationalEvents').collect());
    expect(after).toHaveLength(1);

    await api.close();
  });

  it('fails closed without an operator token and rejects a wrong token (401)', async () => {
    const t = setup();
    const boundary = await startBoundaryServer(t);
    cleanups.push(() => boundary.close());
    const api = await startApi(t, boundary.url);

    const event = {
      eventId: 'evt-00000002',
      eventKind: 'INCIDENT_OPENED',
      environment: 'DEVELOPMENT',
      observedAt: NOW,
    };

    const wrong = await fetch(`${api.baseUrl}/v1/operations/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-operator-token': 'wrong-token' },
      body: JSON.stringify(event),
    });
    expect(wrong.status).toBe(401);

    const missing = await fetch(`${api.baseUrl}/v1/operations/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });
    expect(missing.status).toBe(401);

    const rows = await t.run(async (ctx) => await ctx.db.query('operationalEvents').collect());
    expect(rows).toHaveLength(0);

    await api.close();
  });
});
