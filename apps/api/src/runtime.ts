// ARMA API Hub — executable runtime wiring (PM finding 1).
//
// `apps/api/src/server.ts` previously started `buildApp({ config })` with NO
// trusted identity resolver, NO durable dispatch enqueuer and NO durable
// operational sink. Every governed route therefore failed closed at runtime:
// `/v1/dispatch` returned 401 CREDENTIAL_UNKNOWN for every caller and 503
// INGRESS_NOT_CONFIGURED even for a valid one, and the operations surface was
// labelled IN_PROCESS_NON_AUTHORITATIVE forever.
//
// This module composes the REAL boundaries from explicit configuration:
//
//   * trusted identity          — a service identity -> signing secret map
//   * durable dispatch enqueue  — the bearer-authenticated `/queue/jobs` route
//   * durable operations sink   — the bearer-authenticated `/operations/events`
//                                 route (Convex `operationalEvents`)
//   * acceptance-receipt signer — the Hub's own receipt signing identity
//
// FAIL CLOSED: every value is supplied explicitly at runtime. There is NO
// default URL, NO default token and NO production fallback. A missing value
// means the corresponding boundary is ABSENT, and the app already fails closed
// when a boundary is absent (401 / 503). Nothing here ever logs a secret.

import type { ApiHubConfig } from '@arma/config';
import type {
  DurableOperationsSink,
  OperationalEventInput,
  OperationalEventRecord,
} from './operations.js';
import type {
  AcceptanceReceiptSigner,
  GovernedDispatchEnqueueInput,
  GovernedDispatchEnqueueResult,
  GovernedDispatchEnqueuer,
} from './app.js';

/** Minimal structural fetch type so the adapters are testable without DOM libs. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpBoundaryOptions {
  /** Base URL of the authenticated Convex HTTP boundary (no trailing slash). */
  readonly baseUrl: string;
  /** Bearer token for THAT boundary only. Never logged. */
  readonly authToken: string;
  /** Per-request timeout. */
  readonly timeoutMs?: number;
  /** Injectable fetch (tests). Defaults to the global fetch. */
  readonly fetchImpl?: FetchLike;
}

const DEFAULT_TIMEOUT_MS = 5_000;

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  return `${base}${path}`;
}

async function postJson(
  options: HttpBoundaryOptions,
  path: string,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const response = await fetchImpl(joinUrl(options.baseUrl, path), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${options.authToken}`,
    },
    body: JSON.stringify(body),
    // Refuse an unapproved redirect: the boundary URL is confirmed config.
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  return { status: response.status, text };
}

/**
 * Durable governed-dispatch enqueuer backed by the authenticated `/queue/jobs`
 * boundary. A non-2xx response THROWS so the ingress fails closed (503
 * DEPENDENCY_UNAVAILABLE) instead of claiming acceptance it did not obtain.
 */
export function createHttpGovernedDispatchEnqueuer(
  options: HttpBoundaryOptions,
): GovernedDispatchEnqueuer {
  return async (input: GovernedDispatchEnqueueInput): Promise<GovernedDispatchEnqueueResult> => {
    const { status, text } = await postJson(options, '/queue/jobs', {
      jobId: input.jobId,
      type: input.type,
      payload: input.payload,
      attempt: input.attempt,
      maxAttempts: input.maxAttempts,
      enqueuedAt: input.enqueuedAt,
      availableAt: input.availableAt,
      tenantId: input.tenantId,
      environment: input.environment,
    });
    if (status < 200 || status >= 300) {
      throw new Error(`DURABLE_QUEUE_HTTP_${status}`);
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error('DURABLE_QUEUE_RESPONSE_MALFORMED');
    }
    return {
      jobId: typeof parsed['jobId'] === 'string' ? parsed['jobId'] : input.jobId,
      created: parsed['created'] === true,
      status: typeof parsed['status'] === 'string' ? parsed['status'] : 'UNKNOWN',
    };
  };
}

/**
 * Durable operational event sink backed by the authenticated
 * `/operations/events` boundary (Convex `operationalEvents`).
 *
 * `record` is idempotent on `eventId` server-side, so a retried write after an
 * ambiguous network failure cannot double-record. A non-2xx response THROWS so
 * the operations surface reports failure rather than silently downgrading an
 * authoritative record to an in-process buffer.
 */
export function createHttpDurableOperationsSink(
  options: HttpBoundaryOptions & { readonly environment: string },
): DurableOperationsSink {
  return {
    async record(input: OperationalEventInput): Promise<void> {
      const { status } = await postJson(options, '/operations/events', {
        eventId: input.eventId,
        eventKind: input.eventKind,
        environment: options.environment,
        observedAt: input.observedAt,
        ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
        ...(input.productId !== undefined ? { productId: input.productId } : {}),
        ...(input.connectorId !== undefined ? { connectorId: input.connectorId } : {}),
        ...(input.vendorId !== undefined ? { vendorId: input.vendorId } : {}),
        ...(input.credentialId !== undefined ? { credentialId: input.credentialId } : {}),
        ...(input.incidentRef !== undefined ? { incidentRef: input.incidentRef } : {}),
        ...(input.subjectRef !== undefined ? { subjectRef: input.subjectRef } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      });
      if (status < 200 || status >= 300) {
        throw new Error(`DURABLE_OPERATIONS_HTTP_${status}`);
      }
    },
    async list(filter): Promise<OperationalEventRecord[]> {
      const now = Date.now();
      const { status, text } = await postJson(options, '/operations/events/list', {
        environment: options.environment,
        from: 0,
        to: now,
        ...(filter?.eventKind !== undefined ? { eventKind: filter.eventKind } : {}),
        ...(filter?.incidentRef !== undefined ? { incidentRef: filter.incidentRef } : {}),
        ...(filter?.tenantId !== undefined ? { tenantId: filter.tenantId } : {}),
        ...(filter?.limit !== undefined ? { limit: filter.limit } : {}),
      });
      if (status < 200 || status >= 300) {
        throw new Error(`DURABLE_OPERATIONS_HTTP_${status}`);
      }
      const parsed = JSON.parse(text) as { events?: unknown };
      if (!Array.isArray(parsed.events)) return [];
      return parsed.events as OperationalEventRecord[];
    },
  };
}

/**
 * Parse the trusted governed identity secret map.
 *
 * The value is a JSON object mapping a service identity id to its signing
 * secret. A malformed value throws — a half-configured identity map must never
 * silently degrade into "no identities" or, worse, into a permissive default.
 */
export function parseIdentitySecrets(raw: string | undefined): Record<string, string> {
  if (raw === undefined || raw.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('CONFIG_INVALID: API_HUB_INGRESS_IDENTITY_SECRETS is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('CONFIG_INVALID: API_HUB_INGRESS_IDENTITY_SECRETS must be a JSON object');
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(
        'CONFIG_INVALID: API_HUB_INGRESS_IDENTITY_SECRETS values must be non-empty strings',
      );
    }
    result[key] = value;
  }
  return result;
}

/**
 * Trusted identity resolver: maps a SERVICE IDENTITY to its signing secret.
 * The lookup is by the envelope's service identity, never by a caller-supplied
 * key id. An unknown identity resolves to null (401 CREDENTIAL_UNKNOWN).
 */
export function createIdentitySecretResolver(
  raw: string | undefined,
): (serviceIdentityId: string) => string | null {
  const secrets = parseIdentitySecrets(raw);
  return (serviceIdentityId: string) => {
    const secret = secrets[serviceIdentityId];
    return typeof secret === 'string' && secret.length > 0 ? secret : null;
  };
}

/** The runtime boundaries `server.ts` hands to `buildApp`. */
export interface RuntimeBoundaries {
  readonly resolveGovernedSecret: (serviceIdentityId: string) => string | null;
  readonly enqueueGovernedDispatch?: GovernedDispatchEnqueuer;
  readonly durableOperations?: DurableOperationsSink;
  readonly resolveAcceptanceReceiptSigner: () => AcceptanceReceiptSigner | null;
  readonly operatorToken?: string;
}

/**
 * Compose the executable runtime boundaries from configuration.
 *
 * Each boundary is present ONLY when its explicit configuration is present.
 * Absent configuration leaves the boundary undefined so the app fails closed —
 * this function never invents a URL, a token or a secret.
 */
export function buildRuntimeBoundaries(
  config: ApiHubConfig,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: FetchLike,
): RuntimeBoundaries {
  const resolveGovernedSecret = createIdentitySecretResolver(
    config.API_HUB_INGRESS_IDENTITY_SECRETS,
  );

  const queueUrl = config.API_HUB_DEV_QUEUE_URL;
  const queueToken = config.API_HUB_DEV_QUEUE_AUTH_TOKEN;
  const enqueueGovernedDispatch =
    typeof queueUrl === 'string' &&
    queueUrl.length > 0 &&
    typeof queueToken === 'string' &&
    queueToken.length > 0
      ? createHttpGovernedDispatchEnqueuer({
          baseUrl: queueUrl,
          authToken: queueToken,
          ...(fetchImpl !== undefined ? { fetchImpl } : {}),
        })
      : undefined;

  const operationsUrl = config.API_HUB_DEV_OPERATIONS_URL;
  const operationsToken = config.API_HUB_DEV_OPERATIONS_AUTH_TOKEN;
  const durableOperations =
    typeof operationsUrl === 'string' &&
    operationsUrl.length > 0 &&
    typeof operationsToken === 'string' &&
    operationsToken.length > 0
      ? createHttpDurableOperationsSink({
          baseUrl: operationsUrl,
          authToken: operationsToken,
          environment: config.API_HUB_ENV.toUpperCase(),
          ...(fetchImpl !== undefined ? { fetchImpl } : {}),
        })
      : undefined;

  const receiptSecret = config.API_HUB_RECEIPT_SECRET;
  const resolveAcceptanceReceiptSigner = (): AcceptanceReceiptSigner | null =>
    typeof receiptSecret === 'string' && receiptSecret.length > 0
      ? {
          issuer: config.API_HUB_RECEIPT_ISSUER,
          keyId: config.API_HUB_RECEIPT_KEY_ID,
          secret: receiptSecret,
        }
      : null;

  const operatorToken = env['ARMA_OPERATOR_TOKEN'];

  return {
    resolveGovernedSecret,
    ...(enqueueGovernedDispatch !== undefined ? { enqueueGovernedDispatch } : {}),
    ...(durableOperations !== undefined ? { durableOperations } : {}),
    resolveAcceptanceReceiptSigner,
    ...(typeof operatorToken === 'string' && operatorToken.length > 0 ? { operatorToken } : {}),
  };
}
