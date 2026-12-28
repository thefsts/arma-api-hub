// ARMA API Hub — authenticated internal HTTP boundary (Phase 8).
//
// This is the ONLY external surface of the control plane. It exposes two
// least-privilege, bearer-authenticated service endpoints that the Hub worker
// calls over HTTP:
//
//   1. The durable queue endpoints  (`/queue/*`)
//      → `internal.jobQueue.*` (the persistent `jobQueue` table).
//      Authenticated with `ARMA_QUEUE_AUTH_TOKEN`.
//
//   2. The internal routing gate    (`/internal/routing-gate/route`)
//      → `internal.productOnboardings.route` (the existing routing authority).
//      Authenticated with `ARMA_ROUTING_GATE_AUTH_TOKEN`.
//
// LEAST PRIVILEGE: the queue token and the routing-gate token are SEPARATE
// secrets. A compromised queue token cannot call the routing gate (which can
// read onboarding authority), and a compromised gate token cannot mutate the
// queue. Neither token grants any administrative Convex capability — these
// routes are the only thing they unlock.
//
// FAIL CLOSED: when the expected token env var is unset, every request to that
// endpoint is rejected. There is no default, no fallback, and no unauthenticated
// path. All underlying Convex functions remain INTERNAL (not client-callable);
// the guardrails still report 0 public Convex functions.

import { httpRouter } from 'convex/server';
import type { Infer } from 'convex/values';
import { httpAction } from './_generated/server';
import { internal } from './_generated/api';
import type {
  deliveryAttemptInputValidator,
  operationalEventInputValidator,
  operationalExportAckInputValidator,
  operationalOutboxEnqueueInputValidator,
} from './lib/validators';
import {
  isOpaqueId,
  parseResendEventPayload,
  RESEND_MAX_BODY_BYTES,
  RESEND_MAX_SIGNATURE_HEADER_LENGTH,
} from './lib/resendVerification';
import { verifyAckSignature } from './lib/ackSignature';

const MAX_BODY_BYTES = 131_072;
const MAX_CLOCK_SKEW_MS = 60_000;
const GATE_NONCE_VALIDITY_MS = 300_000;
const MAX_FIELD_LENGTH = 512;

const http = httpRouter();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errorResponse(code: string, status: number, message?: string): Response {
  return jsonResponse({ error: code, ...(message !== undefined ? { message } : {}) }, status);
}

/** Constant-time string comparison (length-leaking only). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header === null) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * Authorize a request against a single expected token. Fails closed when the
 * expected token is unset (misconfigured deployment) or the header is absent.
 */
function isAuthorized(request: Request, expected: string | undefined): boolean {
  if (typeof expected !== 'string' || expected.length === 0) return false;
  const provided = bearerToken(request);
  if (provided === null) return false;
  return timingSafeEqual(provided, expected);
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return null;
  }
  if (text.length === 0 || text.length > MAX_BODY_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function str(record: Record<string, unknown>, key: string, max = MAX_FIELD_LENGTH): string | null {
  const value = record[key];
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > max) return null;
  return value;
}

function num(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

// ============================================================================
// Durable queue endpoints (bearer: ARMA_QUEUE_AUTH_TOKEN)
// ============================================================================

function queueActor(): string {
  const actor = process.env.ARMA_QUEUE_ACTOR;
  return typeof actor === 'string' && actor.length > 0 ? actor : 'service:api-hub-worker';
}

/**
 * Resolve the tenant/environment partition for a job. An explicit top-level
 * `tenantId`/`environment` wins; otherwise it is derived from the governed
 * request inside the payload. A job with no resolvable partition is rejected —
 * the queue never stores an unpartitioned job.
 */
function partitionOf(job: Record<string, unknown>): {
  tenantId: string;
  environment: string;
} | null {
  const explicitTenant = typeof job['tenantId'] === 'string' ? job['tenantId'] : null;
  const explicitEnvironment = typeof job['environment'] === 'string' ? job['environment'] : null;
  if (explicitTenant !== null && explicitEnvironment !== null) {
    return { tenantId: explicitTenant, environment: explicitEnvironment };
  }
  const payload = job['payload'];
  if (typeof payload === 'object' && payload !== null) {
    const request = (payload as Record<string, unknown>)['request'];
    if (typeof request === 'object' && request !== null) {
      const r = request as Record<string, unknown>;
      const tenantId = typeof r['tenantId'] === 'string' ? r['tenantId'] : null;
      const environment = typeof r['environment'] === 'string' ? r['environment'] : null;
      if (tenantId !== null && environment !== null) {
        return { tenantId, environment };
      }
    }
  }
  return null;
}

/**
 * Parse an OPTIONAL tenant/environment partition from a request body.
 * Returns `{}` when neither key is present, the partial partition when valid,
 * and `null` when a present key is malformed (caller must reject).
 */
function optionalPartition(body: Record<string, unknown>): {
  tenantId?: string;
  environment?: string;
} | null {
  const out: { tenantId?: string; environment?: string } = {};
  for (const key of ['tenantId', 'environment'] as const) {
    if (body[key] === undefined) continue;
    const value = str(body, key);
    if (value === null) return null;
    out[key] = value;
  }
  // A partition must be a complete pair. A partial partition is rejected
  // rather than widened to the global (unscoped) index, which would let a
  // caller reserve another tenant's work.
  if ((out.tenantId === undefined) !== (out.environment === undefined)) return null;
  return out;
}

/**
 * Parse an OPTIONAL DQ-07 per-reservation lease generation from a request body.
 * Returns `{}` when absent, `{ leaseGeneration }` when valid, and `null` when
 * present but malformed (caller must reject with a bounded 400).
 */
function optionalLeaseGeneration(body: Record<string, unknown>): {
  leaseGeneration?: number;
} | null {
  if (body['leaseGeneration'] === undefined) return {};
  const value = num(body, 'leaseGeneration');
  if (value === null) return null;
  return { leaseGeneration: value };
}

http.route({
  path: '/queue/jobs',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);

    const jobId = str(body, 'jobId');
    const type = str(body, 'type');
    const attempt = num(body, 'attempt');
    const maxAttempts = num(body, 'maxAttempts');
    const enqueuedAt = num(body, 'enqueuedAt');
    const availableAt = num(body, 'availableAt');
    const payload = body['payload'];
    if (
      jobId === null ||
      type === null ||
      attempt === null ||
      maxAttempts === null ||
      enqueuedAt === null ||
      availableAt === null ||
      typeof payload !== 'object' ||
      payload === null
    ) {
      return errorResponse('INVALID_JOB', 400);
    }
    const partition = partitionOf(body);
    if (partition === null) return errorResponse('MISSING_PARTITION', 400);

    try {
      const result = await ctx.runMutation(internal.jobQueue.enqueue, {
        jobId,
        type,
        payloadJson: JSON.stringify(payload),
        attempt,
        maxAttempts,
        enqueuedAt,
        availableAt,
        tenantId: partition.tenantId,
        environment: partition.environment,
        actor: queueActor(),
      });
      return jsonResponse(result, 200);
    } catch {
      return errorResponse('ENQUEUE_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/queue/reserve',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const now = num(body, 'now');
    if (now === null) return errorResponse('INVALID_NOW', 400);
    const leaseOwner = str(body, 'leaseOwner') ?? queueActor();
    // SEC-02: a non-positive / non-integer lease is rejected at the HTTP
    // boundary with a bounded 4xx BEFORE any read or patch of a job row. The
    // mutation's own validation stays as defence in depth.
    let leaseMs = 60_000;
    if (body['leaseMs'] !== undefined) {
      const parsedLease = num(body, 'leaseMs');
      if (parsedLease === null || parsedLease < 1) {
        return errorResponse('INVALID_LEASE', 400);
      }
      leaseMs = parsedLease;
    }
    const partition = optionalPartition(body);
    if (partition === null) return errorResponse('INVALID_PARTITION', 400);

    const result = await ctx.runMutation(internal.jobQueue.reserve, {
      now,
      leaseOwner,
      leaseMs,
      ...partition,
      actor: queueActor(),
    });
    if (result === null) return jsonResponse({ job: null }, 200);
    const job = result.job;
    let parsedPayload: unknown = null;
    try {
      parsedPayload = JSON.parse(job.payloadJson);
    } catch {
      return errorResponse('CORRUPT_PAYLOAD', 500);
    }
    return jsonResponse(
      {
        job: {
          jobId: job.jobId,
          type: job.type,
          payload: parsedPayload,
          attempt: job.attempt,
          maxAttempts: job.maxAttempts,
          enqueuedAt: job.enqueuedAt,
          availableAt: job.availableAt,
          leaseGeneration: job.leaseGeneration,
        },
      },
      200,
    );
  }),
});

http.route({
  path: '/queue/reschedule',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const jobId = str(body, 'jobId');
    if (jobId === null) return errorResponse('INVALID_JOB_ID', 400);
    const attempt = num(body, 'attempt');
    const availableAt = num(body, 'availableAt');
    if (attempt === null || availableAt === null) {
      return errorResponse('INVALID_RETRY', 400);
    }
    const leaseOwner = str(body, 'leaseOwner') ?? undefined;
    const generation = optionalLeaseGeneration(body);
    if (generation === null) return errorResponse('INVALID_LEASE_GENERATION', 400);
    try {
      const result = await ctx.runMutation(internal.jobQueue.reschedule, {
        jobId,
        attempt,
        availableAt,
        ...(leaseOwner !== undefined ? { leaseOwner } : {}),
        ...generation,
        actor: queueActor(),
      });
      return jsonResponse(result, 200);
    } catch {
      return errorResponse('RESCHEDULE_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/queue/ack',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const jobId = str(body, 'jobId');
    if (jobId === null) return errorResponse('INVALID_JOB_ID', 400);
    try {
      const leaseOwner = str(body, 'leaseOwner') ?? undefined;
      const generation = optionalLeaseGeneration(body);
      if (generation === null) return errorResponse('INVALID_LEASE_GENERATION', 400);
      const result = await ctx.runMutation(internal.jobQueue.ack, {
        jobId,
        ...(leaseOwner !== undefined ? { leaseOwner } : {}),
        ...generation,
        actor: queueActor(),
      });
      return jsonResponse(result, 200);
    } catch {
      return errorResponse('ACK_REJECTED', 409);
    }
  }),
});

async function transitionHandler(
  request: Request,
  run: (
    jobId: string,
    reason: string,
    leaseOwner: string | undefined,
    leaseGeneration: number | undefined,
  ) => Promise<unknown>,
): Promise<Response> {
  const body = await readJsonObject(request);
  if (body === null) return errorResponse('INVALID_BODY', 400);
  const jobId = str(body, 'jobId');
  if (jobId === null) return errorResponse('INVALID_JOB_ID', 400);
  const reason = str(body, 'reason') ?? 'UNSPECIFIED';
  const leaseOwner = str(body, 'leaseOwner') ?? undefined;
  const generation = optionalLeaseGeneration(body);
  if (generation === null) return errorResponse('INVALID_LEASE_GENERATION', 400);
  try {
    return jsonResponse(await run(jobId, reason, leaseOwner, generation.leaseGeneration), 200);
  } catch {
    return errorResponse('TRANSITION_REJECTED', 409);
  }
}

http.route({
  path: '/queue/dead-letter',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    return await transitionHandler(
      request,
      async (jobId, reason, leaseOwner, leaseGeneration) =>
        await ctx.runMutation(internal.jobQueue.deadLetter, {
          jobId,
          reason,
          ...(leaseOwner !== undefined ? { leaseOwner } : {}),
          ...(leaseGeneration !== undefined ? { leaseGeneration } : {}),
          actor: queueActor(),
        }),
    );
  }),
});

http.route({
  path: '/queue/hold',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    return await transitionHandler(
      request,
      async (jobId, reason, leaseOwner, leaseGeneration) =>
        await ctx.runMutation(internal.jobQueue.hold, {
          jobId,
          reason,
          ...(leaseOwner !== undefined ? { leaseOwner } : {}),
          ...(leaseGeneration !== undefined ? { leaseGeneration } : {}),
          actor: queueActor(),
        }),
    );
  }),
});

http.route({
  path: '/queue/reconcile',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    return await transitionHandler(
      request,
      async (jobId, reason, leaseOwner, leaseGeneration) =>
        await ctx.runMutation(internal.jobQueue.holdForReconciliation, {
          jobId,
          reason,
          ...(leaseOwner !== undefined ? { leaseOwner } : {}),
          ...(leaseGeneration !== undefined ? { leaseGeneration } : {}),
          actor: queueActor(),
        }),
    );
  }),
});

http.route({
  path: '/queue/resolve-quarantine',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const jobId = str(body, 'jobId');
    if (jobId === null) return errorResponse('INVALID_JOB_ID', 400);
    const resolution = str(body, 'resolution');
    if (
      resolution !== 'CONFIRMED_DELIVERED' &&
      resolution !== 'CONFIRMED_NOT_DELIVERED' &&
      resolution !== 'ABANDONED'
    ) {
      return errorResponse('INVALID_RESOLUTION', 400);
    }
    const evidence = str(body, 'evidence');
    if (evidence === null) return errorResponse('INVALID_EVIDENCE', 400);
    const expectedAttempt = num(body, 'expectedAttempt');
    if (expectedAttempt === null) return errorResponse('INVALID_EXPECTED_ATTEMPT', 400);
    const now = optionalNum(body, 'now');
    if (now === null) return errorResponse('INVALID_NOW', 400);
    const result = await ctx.runMutation(internal.jobQueue.resolveQuarantined, {
      jobId,
      resolution,
      evidence,
      expectedAttempt,
      actor: queueActor(),
      ...(now !== undefined ? { now } : {}),
    });
    return jsonResponse(result, 200);
  }),
});

http.route({
  path: '/queue/quarantined',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const partition = optionalPartition(body);
    if (partition === null) return errorResponse('INVALID_PARTITION', 400);
    const limit = optionalNum(body, 'limit');
    if (limit === null) return errorResponse('INVALID_LIMIT', 400);
    const rows = await ctx.runQuery(internal.jobQueue.listQuarantined, {
      ...partition,
      ...(limit !== undefined ? { limit } : {}),
    });
    return jsonResponse({ quarantined: rows }, 200);
  }),
});

http.route({
  path: '/queue/release',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const now = num(body, 'now');
    if (now === null) return errorResponse('INVALID_NOW', 400);
    const partition = optionalPartition(body);
    if (partition === null) return errorResponse('INVALID_PARTITION', 400);
    const result = await ctx.runMutation(internal.jobQueue.release, {
      now,
      actor: queueActor(),
      ...partition,
    });
    return jsonResponse(result, 200);
  }),
});

http.route({
  path: '/queue/size',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_QUEUE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const partition = optionalPartition(body);
    if (partition === null) return errorResponse('INVALID_PARTITION', 400);
    const result = await ctx.runQuery(internal.jobQueue.size, { ...partition });
    return jsonResponse(result, 200);
  }),
});

// ============================================================================
// Internal routing gate (bearer: ARMA_ROUTING_GATE_AUTH_TOKEN)
// ============================================================================

const GATE_FIELDS = [
  'productId',
  'tenantId',
  'environment',
  'hubRoutingIdentity',
  'operation',
  'scope',
  'contractVersion',
  'apiVersion',
] as const;

http.route({
  path: '/internal/routing-gate/route',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_ROUTING_GATE_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);

    // Strict input validation: only the known gate fields are accepted.
    const allowedKeys = new Set<string>([...GATE_FIELDS, 'now', 'nonce']);
    for (const key of Object.keys(body)) {
      if (!allowedKeys.has(key)) return errorResponse('UNKNOWN_FIELD', 400);
    }

    const values: Record<string, string> = {};
    for (const field of GATE_FIELDS) {
      const value = str(body, field);
      if (value === null) return errorResponse('INVALID_FIELD', 400, field);
      values[field] = value;
    }

    const clientNow = num(body, 'now');
    if (clientNow === null) return errorResponse('INVALID_NOW', 400);
    const nonce = str(body, 'nonce', 128);
    if (nonce === null || nonce.length < 8) return errorResponse('INVALID_NONCE', 400);

    const serverNow = Date.now();

    // Server-side clock validation: a caller cannot choose an arbitrary time.
    if (Math.abs(clientNow - serverNow) > MAX_CLOCK_SKEW_MS) {
      return jsonResponse({ allowed: false, code: 'CLOCK_SKEW', disposition: 'TERMINAL' }, 200);
    }

    // Environment binding: the gate only serves the deployment's own
    // environment. A misconfigured deployment fails closed.
    const deploymentEnvironment = process.env.ARMA_ENVIRONMENT;
    if (typeof deploymentEnvironment !== 'string' || deploymentEnvironment.length === 0) {
      return errorResponse('ENVIRONMENT_UNBOUND', 503);
    }
    if (values['environment'] !== deploymentEnvironment) {
      return jsonResponse(
        { allowed: false, code: 'ENVIRONMENT_MISMATCH', disposition: 'TERMINAL' },
        200,
      );
    }

    // Replay protection: a gate nonce is single-use within its validity window.
    const nonceResult = await ctx.runMutation(internal.routingGate.recordNonce, {
      serviceId: values['hubRoutingIdentity'] as string,
      nonce,
      now: serverNow,
      validityMs: GATE_NONCE_VALIDITY_MS,
    });
    if (!nonceResult.accepted) {
      return jsonResponse(
        { allowed: false, code: 'REPLAY_DETECTED', disposition: 'TERMINAL' },
        200,
      );
    }

    // The gate has no end-user identity. It presents its OWN service identity,
    // which the routing authority resolves against a durable SERVICE binding
    // that must be explicitly delegated for this service AND environment.
    // Unset identity fails closed (misconfigured deployment).
    const gateServiceId = process.env.ARMA_ROUTING_GATE_SERVICE_ID;
    if (typeof gateServiceId !== 'string' || gateServiceId.length === 0) {
      return errorResponse('GATE_IDENTITY_UNBOUND', 503);
    }

    let decision: unknown;
    try {
      decision = await ctx.runQuery(internal.productOnboardings.routeForService, {
        gateServiceId,
        productId: values['productId'] as string,
        tenantId: values['tenantId'] as string,
        environment: values['environment'] as string,
        hubRoutingIdentity: values['hubRoutingIdentity'] as string,
        operation: values['operation'] as string,
        scope: values['scope'] as string,
        contractVersion: values['contractVersion'] as string,
        apiVersion: values['apiVersion'] as string,
        now: serverNow,
      });
    } catch {
      // A denied delegation is a bounded, TERMINAL routing denial — never a
      // transport error the worker would retry.
      return jsonResponse(
        { allowed: false, code: 'GATE_UNAUTHORIZED', disposition: 'TERMINAL' },
        200,
      );
    }

    // Cost & rate controls (Phase 1A item 10). A routing ALLOW is not yet a
    // dispatch ALLOW: consume the service's rate-limit window, quota, spending
    // limit and budget for the connectors behind this routing identity. A denial
    // is returned as a bounded disposition (rate limit -> CLEAN_RETRYABLE;
    // spend/quota/budget -> HELD) so the accepted job is preserved and never
    // consumes retry budget. Only an ALLOW reaches the guard.
    const routingAllowed = (decision as { allowed?: unknown }).allowed === true;
    if (routingAllowed) {
      const guard = await ctx.runMutation(internal.costGuard.enforceGovernedDispatch, {
        serviceId: values['hubRoutingIdentity'] as string,
        now: serverNow,
      });
      if (!guard.allowed) {
        return jsonResponse(
          {
            allowed: false,
            code: guard.code ?? 'COST_CONTROL_DENIED',
            disposition: guard.disposition ?? 'HELD',
          },
          200,
        );
      }
    }

    return jsonResponse(decision, 200);
  }),
});

// ============================================================================
// Signed receipt endpoints (bearer: ARMA_RECEIPTS_AUTH_TOKEN)
// ============================================================================
//
// The verified-receipt end of the governed path. The worker records a receipt
// bound to the dispatched request identity, the resolved credential reference
// and the dispatched payload hash, then verifies it. Receipts store hashes,
// algorithm metadata and key references only \u2014 never raw signatures, secrets
// or protected payloads.
//
// LEAST PRIVILEGE: the receipts boundary has its OWN bearer token, separate
// from the queue and routing-gate tokens. It cannot mutate the queue or read
// onboarding authority. FAIL CLOSED when the token is unset.

http.route({
  path: '/receipts/record',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_RECEIPTS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const eventId = str(body, 'eventId');
    const serviceId = str(body, 'serviceId');
    const signatureAlgorithm = str(body, 'signatureAlgorithm');
    const keyId = str(body, 'keyId');
    const bodyHash = str(body, 'bodyHash');
    if (
      eventId === null ||
      serviceId === null ||
      signatureAlgorithm === null ||
      keyId === null ||
      bodyHash === null
    ) {
      return errorResponse('INVALID_RECEIPT', 400);
    }
    const receiptId = str(body, 'receiptId') ?? undefined;
    try {
      const id = await ctx.runMutation(internal.receipts.record, {
        eventId,
        serviceId,
        signatureAlgorithm,
        keyId,
        bodyHash,
        ...(receiptId !== undefined ? { receiptId } : {}),
      });
      // Post-dispatch cost & usage recording (Phase 1A item 10). A recorded
      // receipt means the dispatch was delivered and acknowledged. Record usage
      // and (when an active vendor price exists) a cost event keyed by the
      // request identity, so a replayed dispatch is idempotent and can never
      // double-charge. `eventId` is the signed request id.
      await ctx.runMutation(internal.costGuard.recordGovernedDispatchUsage, {
        requestId: eventId,
        serviceId,
        now: Date.now(),
      });
      return jsonResponse({ receiptId: id }, 200);
    } catch {
      return errorResponse('RECEIPT_REJECTED', 409);
    }
  }),
});

// PM finding 5: this endpoint performs METADATA VALIDATION, not cryptographic
// verification. The Hub stores only hashes and key references for a receipt and
// never holds the receipt signature value or the issuer's verification secret,
// so there is nothing here that could be cryptographically verified. The route
// name, the response field and the stored discriminator all say so explicitly.
// Cryptographic receipt verification happens at the party that holds the
// verification secret (`verifySignedReceipt` in `@arma/compliance-core-client`).
http.route({
  path: '/receipts/metadata-validate',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_RECEIPTS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const receiptId = str(body, 'receiptId');
    if (receiptId === null) return errorResponse('INVALID_RECEIPT', 400);
    try {
      const metadataValidated = await ctx.runMutation(internal.receipts.markMetadataValidated, {
        receiptId,
      });
      return jsonResponse({ metadataValidated, verificationKind: 'METADATA_ONLY' }, 200);
    } catch {
      return errorResponse('RECEIPT_METADATA_VALIDATION_REJECTED', 409);
    }
  }),
});

// ============================================================================
// Durable operations endpoints (bearer: ARMA_OPERATIONS_AUTH_TOKEN)
//
// These back the Hub API's DURABLE OPERATIONS SINK. They are least-privilege:
// the operations token is NOT the queue token, NOT the routing-gate token and
// NOT the receipts token. A compromised operations token can only record and
// read bounded operational signals \u2014 it cannot touch the queue, the routing
// authority or any receipt.
//
// Category and severity are server-derived from the closed event kind; a
// caller cannot assert them, and `complianceClaim`/`certificationClaim` are
// forced to the literal 'NONE'.
// ============================================================================

function operationsActor(): string {
  const actor = process.env.ARMA_OPERATIONS_ACTOR;
  return typeof actor === 'string' && actor.length > 0 ? actor : 'service:api-hub-api';
}

function optionalStr(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Parse an OPTIONAL non-negative integer field. Returns `undefined` when
 * absent, the number when valid, and `null` when present but malformed.
 */
function optionalNum(record: Record<string, unknown>, key: string): number | undefined | null {
  if (record[key] === undefined) return undefined;
  return num(record, key);
}

function outboxActor(): string {
  const actor = process.env.ARMA_OUTBOX_ACTOR;
  return typeof actor === 'string' && actor.length > 0 ? actor : 'service:api-hub-outbox';
}

const OUTBOX_EVENT_TYPES = new Set([
  'apiHub.systemHealthReported',
  'apiHub.dependencyHealthReported',
  'apiHub.operationalIncidentReported',
  'apiHub.serviceAvailabilityReported',
  'apiHub.operationalAlertRaised',
  'apiHub.costAttributionProvided',
]);

const OUTBOX_ATTEMPT_OUTCOMES = new Set([
  'DELIVERED',
  'RETRYABLE_FAILURE',
  'TERMINAL_FAILURE',
  'UNCERTAIN',
]);

const OUTBOX_ENVIRONMENTS = new Set(['DEVELOPMENT', 'PREVIEW', 'PRODUCTION']);

// ============================================================================
// Durable operational outbox endpoints (bearer: ARMA_OPERATIONS_AUTH_TOKEN)
// ============================================================================
//
// These routes wire the durable operational outbox into an executable runtime
// path. They are gated by the least-privilege operations token (distinct from
// the queue, routing-gate and receipts tokens) and fail closed when it is
// unset. Every route delegates to a service-boundary internal function that
// preserves the same idempotency, lease-fencing and honesty rules as the
// privileged variants. The outbox is API Hub-owned transport state; it is not
// an incident record and not a financial record.

http.route({
  path: '/operations/outbox/enqueue',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);

    const outboxId = str(body, 'outboxId');
    const exportId = str(body, 'exportId');
    const eventType = str(body, 'eventType');
    const schemaVersion = str(body, 'schemaVersion');
    const environment = str(body, 'environment');
    const serviceId = str(body, 'serviceId');
    const correlationId = str(body, 'correlationId');
    const idempotencyKey = str(body, 'idempotencyKey');
    const payloadJson = body['payloadJson'];
    const payloadDigest = str(body, 'payloadDigest');
    if (
      outboxId === null ||
      exportId === null ||
      eventType === null ||
      schemaVersion === null ||
      environment === null ||
      serviceId === null ||
      correlationId === null ||
      idempotencyKey === null ||
      typeof payloadJson !== 'string' ||
      payloadDigest === null
    ) {
      return errorResponse('INVALID_OUTBOX_ENTRY', 400);
    }
    if (!OUTBOX_EVENT_TYPES.has(eventType)) return errorResponse('INVALID_EVENT_TYPE', 400);
    if (!OUTBOX_ENVIRONMENTS.has(environment)) return errorResponse('INVALID_ENVIRONMENT', 400);

    const maxAttempts = optionalNum(body, 'maxAttempts');
    const expiresAt = optionalNum(body, 'expiresAt');
    const now = optionalNum(body, 'now');
    if (maxAttempts === null || expiresAt === null || now === null) {
      return errorResponse('INVALID_FIELD', 400);
    }
    const tenantId = optionalStr(body, 'tenantId');
    const causationId = optionalStr(body, 'causationId');

    type Entry = Infer<typeof operationalOutboxEnqueueInputValidator>;
    const entry: Entry = {
      outboxId,
      exportId,
      eventType: eventType as Entry['eventType'],
      schemaVersion,
      environment: environment as Entry['environment'],
      serviceId,
      correlationId,
      idempotencyKey,
      payloadJson,
      payloadDigest,
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(causationId !== undefined ? { causationId } : {}),
      ...(maxAttempts !== undefined ? { maxAttempts } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    };

    try {
      const result = await ctx.runMutation(
        internal.observability.enqueueOperationalExportFromBoundary,
        {
          entry,
          actor: outboxActor(),
          ...(now !== undefined ? { now } : {}),
        },
      );
      return jsonResponse(result, result.result === 'ENQUEUED' ? 201 : 200);
    } catch {
      return errorResponse('OUTBOX_ENQUEUE_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/operations/outbox/claim',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const serviceId = str(body, 'serviceId');
    const environment = str(body, 'environment');
    const leaseOwner = str(body, 'leaseOwner') ?? outboxActor();
    if (serviceId === null || environment === null) {
      return errorResponse('INVALID_CLAIM', 400);
    }
    if (!OUTBOX_ENVIRONMENTS.has(environment)) return errorResponse('INVALID_ENVIRONMENT', 400);
    const limit = optionalNum(body, 'limit');
    const leaseMs = optionalNum(body, 'leaseMs');
    const now = optionalNum(body, 'now');
    if (limit === null || leaseMs === null || now === null) {
      return errorResponse('INVALID_FIELD', 400);
    }
    try {
      const claimed = await ctx.runMutation(
        internal.observability.claimDueOperationalExportsFromBoundary,
        {
          serviceId,
          environment,
          leaseOwner,
          actor: outboxActor(),
          ...(limit !== undefined ? { limit } : {}),
          ...(leaseMs !== undefined ? { leaseMs } : {}),
          ...(now !== undefined ? { now } : {}),
        },
      );
      return jsonResponse({ claimed }, 200);
    } catch {
      return errorResponse('OUTBOX_CLAIM_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/operations/outbox/attempt',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const attemptId = str(body, 'attemptId');
    const outboxId = str(body, 'outboxId');
    const attemptNumber = num(body, 'attemptNumber');
    const outcome = str(body, 'outcome');
    const leaseOwner = str(body, 'leaseOwner');
    const startedAt = num(body, 'startedAt');
    const finishedAt = num(body, 'finishedAt');
    if (
      attemptId === null ||
      outboxId === null ||
      attemptNumber === null ||
      outcome === null ||
      leaseOwner === null ||
      startedAt === null ||
      finishedAt === null
    ) {
      return errorResponse('INVALID_ATTEMPT', 400);
    }
    if (!OUTBOX_ATTEMPT_OUTCOMES.has(outcome)) return errorResponse('INVALID_OUTCOME', 400);
    const errorCode = optionalStr(body, 'errorCode');
    const retryBlocked = body['retryBlocked'];
    if (retryBlocked !== undefined && typeof retryBlocked !== 'boolean') {
      return errorResponse('INVALID_FIELD', 400);
    }
    const now = optionalNum(body, 'now');
    if (now === null) return errorResponse('INVALID_FIELD', 400);

    type Attempt = Infer<typeof deliveryAttemptInputValidator>;
    const attempt: Attempt = {
      attemptId,
      outboxId,
      attemptNumber,
      outcome: outcome as Attempt['outcome'],
      leaseOwner,
      startedAt,
      finishedAt,
      ...(errorCode !== undefined ? { errorCode } : {}),
      ...(retryBlocked !== undefined ? { retryBlocked } : {}),
    };
    try {
      const result = await ctx.runMutation(
        internal.observability.recordOperationalDeliveryAttemptFromBoundary,
        {
          attempt,
          actor: outboxActor(),
          ...(now !== undefined ? { now } : {}),
        },
      );
      return jsonResponse(result, 200);
    } catch {
      return errorResponse('OUTBOX_ATTEMPT_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/operations/outbox/ack',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const ackId = str(body, 'ackId');
    const exportId = str(body, 'exportId');
    const idempotencyKey = str(body, 'idempotencyKey');
    const acknowledgedBy = str(body, 'acknowledgedBy');
    const ackReference = str(body, 'ackReference');
    const acknowledgedAt = num(body, 'acknowledgedAt');
    const environment = str(body, 'environment');
    const correlationId = str(body, 'correlationId');
    const replayDigest = str(body, 'replayDigest');
    if (
      ackId === null ||
      exportId === null ||
      idempotencyKey === null ||
      acknowledgedBy === null ||
      ackReference === null ||
      acknowledgedAt === null ||
      environment === null ||
      correlationId === null ||
      replayDigest === null
    ) {
      return errorResponse('INVALID_ACK', 400);
    }
    if (!OUTBOX_ENVIRONMENTS.has(environment)) return errorResponse('INVALID_ENVIRONMENT', 400);
    const now = optionalNum(body, 'now');
    if (now === null) return errorResponse('INVALID_FIELD', 400);

    // Signed acknowledgement verification (Phase 1A). The signature is checked
    // BEFORE the ack is recorded, so a forged or tampered ack can never mark an
    // export ACKNOWLEDGED. Fail closed: no keyring, no signature, unknown keyId
    // or a signature over different fields all reject.
    const rawSignature = body['signature'];
    let signature: { algorithm: string; keyId: string; value: string } | undefined;
    if (rawSignature !== undefined) {
      if (
        rawSignature === null ||
        typeof rawSignature !== 'object' ||
        Array.isArray(rawSignature)
      ) {
        return errorResponse('INVALID_SIGNATURE', 400);
      }
      const record = rawSignature as Record<string, unknown>;
      const algorithm = str(record, 'algorithm');
      const keyId = str(record, 'keyId');
      const value = str(record, 'value');
      if (algorithm === null || keyId === null || value === null) {
        return errorResponse('INVALID_SIGNATURE', 400);
      }
      signature = { algorithm, keyId, value };
    }
    const verification = await verifyAckSignature(
      {
        exportId,
        idempotencyKey,
        acknowledgedBy,
        ackReference,
        acknowledgedAt,
        environment,
        correlationId,
      },
      replayDigest,
      signature,
    );
    if (verification.result !== 'VERIFIED') {
      return errorResponse(`ACK_${verification.result}`, 401);
    }

    type Ack = Infer<typeof operationalExportAckInputValidator>;
    const ack: Ack = {
      ackId,
      exportId,
      idempotencyKey,
      acknowledgedBy,
      ackReference,
      acknowledgedAt,
      environment: environment as Ack['environment'],
      correlationId,
      replayDigest,
    };
    try {
      const result = await ctx.runMutation(
        internal.observability.acknowledgeOperationalExportFromBoundary,
        {
          ack,
          actor: outboxActor(),
          ...(now !== undefined ? { now } : {}),
        },
      );
      return jsonResponse(result, 200);
    } catch {
      return errorResponse('OUTBOX_ACK_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/operations/outbox/get',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const serviceId = str(body, 'serviceId');
    const environment = str(body, 'environment');
    if (serviceId === null || environment === null) {
      return errorResponse('INVALID_QUERY', 400);
    }
    if (!OUTBOX_ENVIRONMENTS.has(environment)) return errorResponse('INVALID_ENVIRONMENT', 400);
    const outboxId = optionalStr(body, 'outboxId');
    const exportId = optionalStr(body, 'exportId');
    if (outboxId === undefined && exportId === undefined) {
      return errorResponse('MISSING_IDENTIFIER', 400);
    }
    try {
      const entry = await ctx.runQuery(internal.observability.getOperationalExportFromBoundary, {
        serviceId,
        environment,
        actor: outboxActor(),
        ...(outboxId !== undefined ? { outboxId } : {}),
        ...(exportId !== undefined ? { exportId } : {}),
      });
      return jsonResponse({ entry }, 200);
    } catch {
      return errorResponse('OUTBOX_GET_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/operations/events',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);

    const eventId = str(body, 'eventId');
    const eventKind = str(body, 'eventKind');
    const environment = str(body, 'environment');
    const observedAt = num(body, 'observedAt');
    if (eventId === null || eventKind === null || environment === null || observedAt === null) {
      return errorResponse('INVALID_OPERATIONAL_EVENT', 400);
    }

    type OperationalEventInput = Infer<typeof operationalEventInputValidator>;
    const event: OperationalEventInput = {
      eventId,
      eventKind: eventKind as OperationalEventInput['eventKind'],
      environment: environment as OperationalEventInput['environment'],
      observedAt,
      complianceClaim: 'NONE' as const,
      certificationClaim: 'NONE' as const,
      ...(optionalStr(body, 'serviceId') !== undefined
        ? { serviceId: optionalStr(body, 'serviceId') }
        : {}),
      ...(optionalStr(body, 'tenantId') !== undefined
        ? { tenantId: optionalStr(body, 'tenantId') }
        : {}),
      ...(optionalStr(body, 'productId') !== undefined
        ? { productId: optionalStr(body, 'productId') }
        : {}),
      ...(optionalStr(body, 'connectorId') !== undefined
        ? { connectorId: optionalStr(body, 'connectorId') }
        : {}),
      ...(optionalStr(body, 'vendorId') !== undefined
        ? { vendorId: optionalStr(body, 'vendorId') }
        : {}),
      ...(optionalStr(body, 'credentialId') !== undefined
        ? { credentialId: optionalStr(body, 'credentialId') }
        : {}),
      ...(optionalStr(body, 'incidentRef') !== undefined
        ? { incidentRef: optionalStr(body, 'incidentRef') }
        : {}),
      ...(optionalStr(body, 'subjectRef') !== undefined
        ? { subjectRef: optionalStr(body, 'subjectRef') }
        : {}),
      ...(optionalStr(body, 'reason') !== undefined ? { reason: optionalStr(body, 'reason') } : {}),
    };

    try {
      const id = await ctx.runMutation(internal.observability.recordServiceOperationalEvent, {
        event,
        actor: operationsActor(),
      });
      return jsonResponse({ eventId: id, durability: 'DURABLE', authoritative: true }, 201);
    } catch {
      return errorResponse('OPERATIONAL_EVENT_REJECTED', 409);
    }
  }),
});

http.route({
  path: '/operations/events/list',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_OPERATIONS_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    const environment = str(body, 'environment');
    const from = num(body, 'from');
    const to = num(body, 'to');
    if (environment === null || from === null || to === null) {
      return errorResponse('INVALID_QUERY', 400);
    }
    const limit = body['limit'] === undefined ? undefined : num(body, 'limit');
    if (limit === null || (limit !== undefined && limit < 1)) {
      return errorResponse('INVALID_LIMIT', 400);
    }
    try {
      const events = await ctx.runQuery(internal.observability.listServiceOperationalEvents, {
        actor: operationsActor(),
        environment,
        from,
        to,
        ...(optionalStr(body, 'eventKind') !== undefined
          ? { eventKind: optionalStr(body, 'eventKind') }
          : {}),
        ...(optionalStr(body, 'incidentRef') !== undefined
          ? { incidentRef: optionalStr(body, 'incidentRef') }
          : {}),
        ...(optionalStr(body, 'tenantId') !== undefined
          ? { tenantId: optionalStr(body, 'tenantId') }
          : {}),
        ...(limit !== undefined && limit !== null ? { limit } : {}),
      });
      return jsonResponse({ events, durability: 'DURABLE', authoritative: true }, 200);
    } catch {
      return errorResponse('OPERATIONAL_EVENT_QUERY_REJECTED', 409);
    }
  }),
});

// ============================================================================
// Centralized Resend webhook receiver (Phase 9, Chat 3)
// ============================================================================
//
// The single shared receiver for QUALIVANTA (qualivanta.tech), REGIVANTA
// (regivanta.com), and OPERON CRM (operoncrm.com). The signing secret lives
// exclusively server-side (`RESEND_WEBHOOK_SECRET`); this boundary never logs
// the secret or the raw email payload.
//
// Flow: kill-switch -> environment/source binding -> bounded size -> required
// Svix headers -> verify signature against the ORIGINAL raw body (Node action)
// -> parse + strict event-shape validation -> durable atomic acceptance.
//
// The receiver is OFF by default (`ARMA_RESEND_WEBHOOK_ENABLED=false`).

const RESEND_ENVIRONMENTS = new Set(['DEVELOPMENT', 'PREVIEW', 'PRODUCTION']);

http.route({
  path: '/v1/webhooks/resend',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    // Receiver kill switch: disabled unless explicitly enabled.
    if (process.env.ARMA_RESEND_WEBHOOK_ENABLED !== 'true') {
      return errorResponse('WEBHOOK_RECEIVER_DISABLED', 404);
    }

    const deploymentEnvironment = process.env.ARMA_ENVIRONMENT;
    if (
      typeof deploymentEnvironment !== 'string' ||
      !RESEND_ENVIRONMENTS.has(deploymentEnvironment)
    ) {
      return errorResponse('ENVIRONMENT_UNBOUND', 503);
    }

    const providerSourceId = process.env.ARMA_RESEND_SOURCE_ID;
    if (typeof providerSourceId !== 'string' || !isOpaqueId(providerSourceId)) {
      return errorResponse('SOURCE_UNBOUND', 503);
    }

    // Bound the POST size before reading the body.
    const contentLength = request.headers.get('content-length');
    if (contentLength !== null) {
      const declared = Number(contentLength);
      if (Number.isFinite(declared) && declared > RESEND_MAX_BODY_BYTES) {
        return errorResponse('PAYLOAD_TOO_LARGE', 413);
      }
    }

    const svixId = request.headers.get('svix-id');
    const svixTimestamp = request.headers.get('svix-timestamp');
    const svixSignature = request.headers.get('svix-signature');
    if (svixId === null || svixTimestamp === null || svixSignature === null) {
      return errorResponse('MISSING_SIGNATURE_HEADERS', 401);
    }
    if (
      !isOpaqueId(svixId) ||
      svixTimestamp.length === 0 ||
      svixTimestamp.length > 32 ||
      svixSignature.length === 0 ||
      svixSignature.length > RESEND_MAX_SIGNATURE_HEADER_LENGTH
    ) {
      return errorResponse('INVALID_SIGNATURE_HEADERS', 401);
    }

    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return errorResponse('INVALID_BODY', 400);
    }
    if (rawBody.length === 0) return errorResponse('INVALID_BODY', 400);
    if (rawBody.length > RESEND_MAX_BODY_BYTES) return errorResponse('PAYLOAD_TOO_LARGE', 413);

    const nowMs = Date.now();

    // Verify the Svix signature against the ORIGINAL, UNMODIFIED raw body
    // before any parsing or dispatch.
    const verification = await ctx
      .runAction(internal.resendVerifier.verifyResendSignature, {
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature,
        nowMs,
      })
      .catch(() => null);
    if (verification === null) {
      return errorResponse('SIGNATURE_VERIFICATION_FAILED', 401);
    }
    if (!verification.verified) {
      const status = verification.reason === 'SECRET_UNCONFIGURED' ? 503 : 401;
      return errorResponse(verification.reason, status);
    }

    // Only after verification: parse and strictly validate the event shape.
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return errorResponse('INVALID_BODY', 400);
    }
    const parsedEvent = parseResendEventPayload(parsedBody);
    if (!parsedEvent.ok) {
      return errorResponse('INVALID_EVENT', 400, parsedEvent.reason);
    }
    const event = parsedEvent.event;

    const result = await ctx
      .runMutation(internal.resendWebhooks.acceptVerifiedResendEvent, {
        providerSourceId,
        providerEventId: svixId,
        providerMessageId: event.providerMessageId,
        payloadHash: verification.payloadHash,
        eventType: event.eventType,
        senderDomain: event.senderDomain,
        occurredAt: event.occurredAt,
        ...(event.recipientDomain !== undefined ? { recipientDomain: event.recipientDomain } : {}),
        receivedAt: nowMs,
        environment: deploymentEnvironment as 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION',
      })
      .catch(() => null);
    if (result === null) {
      return errorResponse('ACCEPTANCE_FAILED', 500);
    }

    if (result.status === 'ACCEPTED' || result.status === 'DUPLICATE') {
      return jsonResponse(
        {
          status: result.status,
          ...(result.eventId !== undefined ? { eventId: result.eventId } : {}),
          ...(result.forwardStatus !== undefined ? { forwardStatus: result.forwardStatus } : {}),
        },
        200,
      );
    }
    if (result.status === 'CONFLICT') {
      return jsonResponse({ status: 'CONFLICT' }, 409);
    }
    // HELD or QUARANTINED: durably recorded, acknowledged as accepted-for-review.
    return jsonResponse(
      {
        status: result.status,
        ...(result.reason !== undefined ? { reason: result.reason } : {}),
      },
      202,
    );
  }),
});

// ============================================================================
// Provider-message ownership registration (bearer: ARMA_RESEND_OWNERSHIP_AUTH_TOKEN)
// ============================================================================
//
// Authenticated contract used by the sending systems to register the provider
// message id returned by their existing Resend send response. The Hub verifies
// the service owns the tenant/system/environment and sender domain before
// accepting the binding. The bearer token is a boundary credential, separate
// from the Resend signing secret.

const OWNERSHIP_FIELDS = new Set<string>([
  'providerSourceId',
  'providerMessageId',
  'systemId',
  'scope',
  'tenantId',
  'environment',
  'serviceId',
  'messageRef',
  'correlationId',
  'causationId',
  'idempotencyKey',
  'senderDomain',
  'destinationEndpointId',
  'expiresAt',
]);
const RESEND_SYSTEMS = new Set(['QUALIVANTA', 'REGIVANTA', 'OPERON_CRM']);
const RESEND_SCOPES = new Set(['TENANT', 'SYSTEM']);

http.route({
  path: '/v1/webhooks/resend/ownership',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!isAuthorized(request, process.env.ARMA_RESEND_OWNERSHIP_AUTH_TOKEN)) {
      return errorResponse('UNAUTHORIZED', 401);
    }
    const boundaryServiceId = process.env.ARMA_RESEND_OWNERSHIP_SERVICE_ID;
    if (typeof boundaryServiceId !== 'string' || boundaryServiceId.length === 0) {
      return errorResponse('BOUNDARY_IDENTITY_UNBOUND', 503);
    }
    const body = await readJsonObject(request);
    if (body === null) return errorResponse('INVALID_BODY', 400);
    for (const key of Object.keys(body)) {
      if (!OWNERSHIP_FIELDS.has(key)) return errorResponse('UNKNOWN_FIELD', 400);
    }

    const providerSourceId = str(body, 'providerSourceId');
    const providerMessageId = str(body, 'providerMessageId');
    const systemId = str(body, 'systemId');
    const scope = str(body, 'scope');
    const environment = str(body, 'environment');
    const serviceId = str(body, 'serviceId');
    const messageRef = str(body, 'messageRef');
    const correlationId = str(body, 'correlationId');
    const idempotencyKey = str(body, 'idempotencyKey');
    const senderDomain = str(body, 'senderDomain');
    if (
      providerSourceId === null ||
      providerMessageId === null ||
      systemId === null ||
      scope === null ||
      environment === null ||
      serviceId === null ||
      messageRef === null ||
      correlationId === null ||
      idempotencyKey === null ||
      senderDomain === null
    ) {
      return errorResponse('INVALID_FIELD', 400);
    }
    if (!RESEND_SYSTEMS.has(systemId)) return errorResponse('INVALID_SYSTEM', 400);
    if (!RESEND_SCOPES.has(scope)) return errorResponse('INVALID_SCOPE', 400);
    if (!RESEND_ENVIRONMENTS.has(environment)) return errorResponse('INVALID_ENVIRONMENT', 400);

    const tenantId = body['tenantId'] === undefined ? undefined : str(body, 'tenantId');
    if (body['tenantId'] !== undefined && tenantId === null) {
      return errorResponse('INVALID_FIELD', 400, 'tenantId');
    }
    const causationId = body['causationId'] === undefined ? undefined : str(body, 'causationId');
    if (body['causationId'] !== undefined && causationId === null) {
      return errorResponse('INVALID_FIELD', 400, 'causationId');
    }
    const destinationEndpointId =
      body['destinationEndpointId'] === undefined ? undefined : str(body, 'destinationEndpointId');
    if (body['destinationEndpointId'] !== undefined && destinationEndpointId === null) {
      return errorResponse('INVALID_FIELD', 400, 'destinationEndpointId');
    }
    const expiresAt = body['expiresAt'] === undefined ? undefined : num(body, 'expiresAt');
    if (body['expiresAt'] !== undefined && expiresAt === null) {
      return errorResponse('INVALID_FIELD', 400, 'expiresAt');
    }

    const result = await ctx
      .runMutation(internal.resendWebhooks.registerProviderMessageOwnershipFromBoundary, {
        boundaryServiceId,
        providerSourceId,
        providerMessageId,
        systemId: systemId as 'QUALIVANTA' | 'REGIVANTA' | 'OPERON_CRM',
        scope: scope as 'TENANT' | 'SYSTEM',
        ...(typeof tenantId === 'string' ? { tenantId } : {}),
        environment: environment as 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION',
        serviceId,
        messageRef,
        correlationId,
        ...(typeof causationId === 'string' ? { causationId } : {}),
        idempotencyKey,
        senderDomain,
        ...(typeof destinationEndpointId === 'string' ? { destinationEndpointId } : {}),
        ...(typeof expiresAt === 'number' ? { expiresAt } : {}),
      })
      .catch(() => null);
    if (result === null) return errorResponse('OWNERSHIP_REJECTED', 409);
    return jsonResponse(result, 200);
  }),
});

export default http;
