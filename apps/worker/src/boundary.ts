// ARMA API Hub — governed boundary loader (Phase 8 final runtime readiness).
//
// The governed worker needs two runtime collaborators that live OUTSIDE the
// worker process boundary:
//
//   1. the existing internal Convex routing boundary
//      (`internal.productOnboardings.route`), and
//   2. the Compliance Core transport (a transport-only client).
//
// Neither is imported directly by the worker: the Hub must never reach the Core
// database directly (see `assertNoDirectCoreDatabaseAccess`), and the internal
// Convex boundary is not client-callable. They are injected at runtime.
//
// ---------------------------------------------------------------------------
// DEVELOPMENT governed boundary — DISABLED BY DEFAULT, DEVELOPMENT ONLY
// ---------------------------------------------------------------------------
// When `API_HUB_DEV_BOUNDARY_ENABLED=true` AND `API_HUB_ENV=development`, this
// loader composes the complete governed path:
//
//   durable queue -> governed worker -> authenticated internal routing gate
//     -> trusted clock -> credential resolution -> authenticated Core transport
//
// Guarantees:
//   * disabled by default (returns null, worker idles);
//   * explicit DEVELOPMENT-only enablement (a non-development environment with
//     the flag set fails closed at startup, never silently idles);
//   * fail closed when any required configuration is missing (no default URL,
//     no production fallback);
//   * no hardcoded credentials and no secrets committed — every endpoint and
//     credential is supplied at runtime from the environment;
//   * the routing gate is an authenticated Hub-internal endpoint (bearer token);
//     the worker never imports Convex and never bypasses the gate;
//   * the Core transport is an authenticated HTTP hop (service identity +
//     resolved credential reference); there is no direct Core database access;
//   * the durable queue is an external HTTP queue endpoint — the worker never
//     represents an in-memory queue as durable infrastructure.
//
// Evidence class: the loader and factories are pure/in-process; the HTTP calls
// are the configured runtime boundary (no live E2E is activated by this file).

import { randomUUID } from 'node:crypto';
import { isDevelopmentBoundaryEnabled, type ApiHubConfig } from '@arma/config';
import type { ApiError } from '@arma/contracts';
import type {
  ComplianceCoreTransport,
  GovernedRequest,
  ResolvedCredential,
  RoutingDecision,
  RoutingDisposition,
  RoutingGateRequest,
  TransportHealth,
  TransportResult,
} from '@arma/compliance-core-client';
import {
  createCoreServiceTransport,
  loadCoreServiceContract,
  type CoreEndpointContract,
  type CoreEnvironment,
  type CoreInvocationOutcome,
  type CoreInvocationRequest,
  type CoreOriginatingBinding,
  type CoreServiceInvoker,
  type CoreSurfaceKind,
  type ReceiptVerificationConfig,
} from '@arma/compliance-core-client';
import type { GovernedBoundary } from './composition.js';
import type { GovernedDispatchJobPayload, ReceiptRecorder } from './governedDispatch.js';
import type { Job, Queue } from './queue.js';
import type { InternalRouteResolver } from './trustedRoutingGate.js';

const ROUTING_DISPOSITIONS: readonly RoutingDisposition[] = [
  'TERMINAL',
  'HELD',
  'CLEAN_RETRYABLE',
  'AMBIGUOUS',
];

const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;

// ---------------------------------------------------------------------------
// Configuration validation (fail closed).
// ---------------------------------------------------------------------------

function requireValue(value: string | undefined, key: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`CONFIG_MISSING: ${key} is required when API_HUB_DEV_BOUNDARY_ENABLED=true`);
  }
  return value;
}

function requireUrl(value: string | undefined, key: string): string {
  const raw = requireValue(value, key);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`CONFIG_INVALID: ${key} must be an absolute URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`CONFIG_INVALID: ${key} must use http(s)`);
  }
  return raw.replace(/\/+$/, '');
}

/** Resolved configuration for the DEVELOPMENT governed boundary. */
export interface DevelopmentBoundaryConfig {
  readonly routingGateUrl: string;
  readonly coreEndpoint: string;
  readonly internalAuthToken: string;
  readonly serviceIdentity: string;
  readonly credentialReference: string;
  readonly credentialKeyId: string;
  readonly credentialAlgorithm: string;
  readonly credentialSecret: string;
  readonly timeoutMs: number;
  /**
   * The Compliance Core INVOCATION CONTRACT as confirmed by the Core owner
   * (PM finding 2). The Hub never assumes a Core path.
   */
  readonly coreContract: DevelopmentCoreContractConfig;
}

/**
 * The Core invocation contract as confirmed by the Core owner.
 *
 * PM finding 2: the previous boundary POSTed to an ASSUMED
 * `${coreEndpoint}` + a hardcoded governed path. The vendored Core service
 * contract declares a CONVEX_SERVICE_FUNCTION surface — its entrypoints are
 * `service.*` identifiers, not URLs, and `detectCoreSurfaceDeclaration` reports
 * `httpEndpointsDeclared: false`. That path was therefore invented, not
 * contracted. This structure carries the contract the owner has actually
 * confirmed; anything less than a confirmed surface with explicit paths is
 * UNCONFIRMED and the boundary fails closed while preserving the work as HELD.
 */
export interface DevelopmentCoreContractConfig {
  /** True ONLY when the Core owner has confirmed this surface out-of-band. */
  readonly confirmed: boolean;
  /** Which surface the Core owner confirmed. */
  readonly surface: CoreSurfaceKind;
  /** The single environment this endpoint serves. */
  readonly environment: CoreEnvironment;
  /** Absolute base URL of the Core boundary (no trailing slash). */
  readonly baseUrl: string;
  /** Explicit governed invocation path. No default. */
  readonly invokePath?: string;
  /** Explicit health path. No default. */
  readonly healthPath?: string;
  /** Explicit readiness path. No default. */
  readonly readinessPath?: string;
  /** Core contract version the confirmed endpoint serves. */
  readonly contractVersion: string;
  /** Governed API version the confirmed endpoint serves. */
  readonly apiVersion: string;
  /** Directory holding the vendored Core service contract (trusted config). */
  readonly contractDir?: string;
  /** Expected issuer of the signed Core receipt. */
  readonly receiptIssuer?: string;
  /** Shared verification secret for the signed Core receipt (never logged). */
  readonly receiptSecret?: string;
  /** Optional pinned key id for the Core receipt signing key. */
  readonly receiptKeyId?: string;
  /** Approved originating identities bound to approved tenants. */
  readonly approvedOriginatingIdentities?: readonly CoreOriginatingBinding[];
}

export interface DevelopmentBoundaryDeps extends DevelopmentBoundaryConfig {
  /** Injectable fetch for tests; defaults to the runtime global fetch. */
  readonly fetchImpl?: typeof fetch;
  /**
   * Receipt recorder for the authenticated Hub-internal `/receipts/*` boundary.
   * When supplied, a governed dispatch is only ACKED after its receipt is
   * recorded and verified.
   */
  readonly receipts?: ReceiptRecorder;
}

// ---------------------------------------------------------------------------
// HTTP helpers.
// ---------------------------------------------------------------------------

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function makeApiError(
  error: string,
  errorClass: ApiError['errorClass'],
  retryable: boolean,
  requestId: string,
): ApiError {
  return {
    schemaVersion: '1.0.0',
    error,
    errorClass,
    retryable,
    requestId,
  };
}

/** Validate a routing-gate response. Anything malformed fails closed (throws). */
export function parseRoutingDecision(value: unknown): RoutingDecision {
  if (typeof value !== 'object' || value === null) {
    throw new Error('ROUTING_GATE_INVALID_RESPONSE');
  }
  const record = value as Record<string, unknown>;
  if (record['allowed'] === true) {
    const route = record['route'];
    if (typeof route !== 'object' || route === null) {
      throw new Error('ROUTING_GATE_INVALID_RESPONSE');
    }
    const r = route as Record<string, unknown>;
    const fields = [
      'productId',
      'tenantId',
      'environment',
      'hubRoutingIdentity',
      'operation',
      'scope',
      'contractVersion',
      'apiVersion',
      'credentialReference',
    ] as const;
    for (const field of fields) {
      if (typeof r[field] !== 'string') {
        throw new Error('ROUTING_GATE_INVALID_RESPONSE');
      }
    }
    return {
      allowed: true,
      route: {
        productId: r['productId'] as string,
        tenantId: r['tenantId'] as string,
        environment: r['environment'] as string,
        hubRoutingIdentity: r['hubRoutingIdentity'] as string,
        operation: r['operation'] as string,
        scope: r['scope'] as string,
        contractVersion: r['contractVersion'] as string,
        apiVersion: r['apiVersion'] as string,
        credentialReference: r['credentialReference'] as string,
      },
    };
  }
  if (record['allowed'] === false) {
    if (typeof record['code'] !== 'string') {
      throw new Error('ROUTING_GATE_INVALID_RESPONSE');
    }
    const disposition = record['disposition'];
    return {
      allowed: false,
      code: record['code'] as string,
      ...(typeof disposition === 'string' &&
      (ROUTING_DISPOSITIONS as readonly string[]).includes(disposition)
        ? { disposition: disposition as RoutingDisposition }
        : {}),
    };
  }
  throw new Error('ROUTING_GATE_INVALID_RESPONSE');
}

// ---------------------------------------------------------------------------
// Compliance Core transport (contract-backed; PM finding 2).
// ---------------------------------------------------------------------------

/**
 * A FAIL-CLOSED transport used when the Core invocation contract is not
 * confirmed. It never guesses an endpoint, never fabricates success, and — the
 * point of the HELD disposition — it PRESERVES the work: the durable job is
 * held (not dead-lettered, no retry budget consumed) and can resume once the
 * Core owner confirms the contract.
 */
function heldCoreTransport(reason: string): ComplianceCoreTransport {
  const failure = (signed: GovernedRequest): TransportResult => ({
    ok: false,
    error: {
      ...makeApiError('CORE_ENDPOINT_UNCONFIRMED', 'UNAVAILABLE', false, signed.requestId),
      message: `Compliance Core invocation contract unconfirmed: ${reason}`.slice(0, 256),
    },
    retryable: false,
    disposition: 'HELD',
  });
  return {
    async forward(signed: GovernedRequest): Promise<TransportResult> {
      return failure(signed);
    },
    async health(): Promise<TransportHealth> {
      return { status: 'UNAVAILABLE', killSwitchEngaged: true, contractVersion: null };
    },
  };
}

/** Extract a bounded Core failure code from an error body; never echo garbage. */
function extractCoreFailureCode(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null) {
      const error = (parsed as Record<string, unknown>)['error'];
      if (typeof error === 'string' && ERROR_CODE_PATTERN.test(error)) return error;
    }
  } catch {
    // Fall through to the bounded safe code.
  }
  return 'INTERNAL_FAILURE';
}

/**
 * Build the Hub->Core transport.
 *
 * PM finding 2: the older implementation POSTed to an ASSUMED
 * `${coreEndpoint}` + a hardcoded governed path. The Core contract declares no
 * HTTP surface, so that path was invented rather than contracted. This builder uses
 * the approved contract-backed transport (`createCoreServiceTransport`) and
 * NEVER guesses an endpoint:
 *
 *   * when the Core owner has not confirmed the invocation contract, or the
 *     declared contract cannot be loaded, or the receipt verification material
 *     is missing, the boundary returns a FAIL-CLOSED transport that reports
 *     HELD — the work is preserved (never dead-lettered, no retry budget
 *     consumed) and can resume once the contract is confirmed;
 *   * when the contract IS confirmed, the approved transport validates the
 *     endpoint contract, the declared contract/api versions, the permitted
 *     entrypoints, the originating-identity bindings, and the SIGNED RECEIPT
 *     the Core returns (a 2xx that is not a verifiable, request-bound receipt
 *     is rejected, never treated as success).
 *
 * The egress seam is an injected `CoreServiceInvoker`; the credential secret is
 * resolved Hub-side and never leaves the worker.
 */
export function buildCoreTransport(
  deps: DevelopmentBoundaryDeps,
  resolveCredential: (reference: string) => Promise<ResolvedCredential>,
): ComplianceCoreTransport {
  const contract = deps.coreContract;
  const fetchImpl = deps.fetchImpl ?? fetch;

  if (contract.confirmed !== true) {
    return heldCoreTransport('CORE_ENDPOINT_UNCONFIRMED');
  }
  if (contract.surface === 'HTTP_GATEWAY') {
    for (const [name, value] of [
      ['invokePath', contract.invokePath],
      ['healthPath', contract.healthPath],
      ['readinessPath', contract.readinessPath],
    ] as const) {
      if (typeof value !== 'string' || !value.startsWith('/')) {
        return heldCoreTransport(`CORE_ENDPOINT_PATH_MISSING:${name}`);
      }
    }
  }
  if (typeof contract.contractDir !== 'string' || contract.contractDir.trim().length === 0) {
    return heldCoreTransport('CORE_CONTRACT_DIR_MISSING');
  }
  let declaredContract: ReturnType<typeof loadCoreServiceContract>;
  try {
    declaredContract = loadCoreServiceContract(contract.contractDir);
  } catch {
    return heldCoreTransport('CORE_CONTRACT_UNREADABLE');
  }
  if (
    typeof contract.receiptIssuer !== 'string' ||
    contract.receiptIssuer.trim().length === 0 ||
    typeof contract.receiptSecret !== 'string' ||
    contract.receiptSecret.length === 0
  ) {
    return heldCoreTransport('CORE_RECEIPT_VERIFICATION_MISSING');
  }
  const receiptVerification: ReceiptVerificationConfig = {
    expectedIssuer: contract.receiptIssuer,
    secret: contract.receiptSecret,
    ...(contract.receiptKeyId !== undefined ? { expectedKeyId: contract.receiptKeyId } : {}),
  };

  const endpoint: CoreEndpointContract = {
    surface: contract.surface,
    confirmed: true,
    environment: contract.environment,
    baseUrl: contract.baseUrl,
    ...(contract.invokePath !== undefined ? { invokePath: contract.invokePath } : {}),
    ...(contract.healthPath !== undefined ? { healthPath: contract.healthPath } : {}),
    ...(contract.readinessPath !== undefined ? { readinessPath: contract.readinessPath } : {}),
    contractVersion: contract.contractVersion,
    apiVersion: contract.apiVersion,
    // The Hub's own authenticated principal presented to the Core.
    serviceIdentityId: deps.serviceIdentity,
    credentialReference: deps.credentialReference,
  };

  const invoker: CoreServiceInvoker = async (
    request: CoreInvocationRequest,
  ): Promise<CoreInvocationOutcome> => {
    const path =
      request.kind === 'invoke'
        ? contract.invokePath
        : request.kind === 'health'
          ? contract.healthPath
          : contract.readinessPath;
    if (typeof path !== 'string' || !path.startsWith('/')) {
      throw new Error('CORE_ENDPOINT_PATH_MISSING');
    }
    // Resolve the credential reference Hub-side. A reference mismatch throws
    // (CREDENTIAL_REFERENCE_MISMATCH) and the transport reports AMBIGUOUS —
    // the request never reaches the Core. The secret is never transmitted.
    const credential = await resolveCredential(request.credentialReference);
    const headers: Record<string, string> = {
      'x-arma-service-identity': request.serviceIdentityId,
      'x-arma-credential-key-id': credential.keyId,
      'x-arma-credential-algorithm': credential.algorithm,
      'x-arma-request-id': request.requestId,
      'x-arma-correlation-id': request.correlationId,
      'x-arma-entrypoint': request.entrypoint,
    };
    if (request.originatingServiceIdentityId !== undefined) {
      headers['x-arma-originating-service-identity'] = request.originatingServiceIdentityId;
    }
    if (request.tenantId !== undefined) {
      headers['x-arma-tenant-id'] = request.tenantId;
    }
    const init: RequestInit =
      request.kind === 'invoke'
        ? {
            method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({
              entrypoint: request.entrypoint,
              signed: request.signed,
              governedBody: request.governedBody,
            }),
          }
        : { method: 'GET', headers };
    const response = await fetchWithTimeout(
      fetchImpl,
      `${contract.baseUrl}${path}`,
      init,
      deps.timeoutMs,
    );
    const text = await response.text();
    if (response.ok) {
      return { ok: true, body: text };
    }
    return { ok: false, code: extractCoreFailureCode(text), httpStatus: response.status };
  };

  try {
    return createCoreServiceTransport({
      endpoint,
      invoker,
      declaredContract,
      entrypoints: declaredContract.entrypoints,
      ...(contract.approvedOriginatingIdentities !== undefined
        ? { approvedOriginatingIdentities: contract.approvedOriginatingIdentities }
        : {}),
      receiptVerification,
      timeoutMs: deps.timeoutMs,
    });
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error
        ? String((error as { code: unknown }).code)
        : 'CORE_ENDPOINT_CONTRACT_INVALID';
    return heldCoreTransport(code);
  }
}

// ---------------------------------------------------------------------------
// DEVELOPMENT boundary factory.
// ---------------------------------------------------------------------------

/**
 * Compose the DEVELOPMENT governed boundary from resolved configuration. This is
 * a pure factory (no config/env reads); `loadGovernedBoundary` validates the
 * environment and delegates here. The returned boundary:
 *   * resolves routes via the authenticated Hub-internal routing gate;
 *   * resolves the onboarding's credential reference to Hub-side signing
 *     material (fails closed on a reference mismatch);
 *   * forwards signed envelopes over an authenticated HTTP Core transport.
 */
export function createDevelopmentBoundary(deps: DevelopmentBoundaryDeps): GovernedBoundary {
  const fetchImpl = deps.fetchImpl ?? fetch;

  const resolveRoute: InternalRouteResolver = async (
    request: RoutingGateRequest,
    now: number,
  ): Promise<RoutingDecision> => {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${deps.routingGateUrl}/route`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${deps.internalAuthToken}`,
        },
        // Replay protection: every gate call carries a single-use nonce. The
        // gate records it and rejects a replay inside the validity window.
        body: JSON.stringify({ ...request, now, nonce: randomUUID() }),
      },
      deps.timeoutMs,
    );
    if (!response.ok) {
      // Fail closed: a non-2xx gate response is a temporary governance /
      // infrastructure condition; the dispatcher maps a gate error to HELD.
      throw new Error(`ROUTING_GATE_HTTP_${response.status}`);
    }
    const body: unknown = await response.json();
    return parseRoutingDecision(body);
  };

  const resolveCredential = async (reference: string): Promise<ResolvedCredential> => {
    // The route carries only a credential REFERENCE. It must match the
    // DEVELOPMENT credential bound at startup; a mismatch fails closed.
    if (reference !== deps.credentialReference) {
      throw new Error('CREDENTIAL_REFERENCE_MISMATCH');
    }
    return {
      keyId: deps.credentialKeyId,
      algorithm: deps.credentialAlgorithm,
      secret: deps.credentialSecret,
    };
  };

  // PM finding 2: the approved contract-backed transport. Never an assumed path.
  const transport = buildCoreTransport(deps, resolveCredential);

  return {
    resolveRoute,
    resolveCredential,
    transport,
    ...(deps.receipts !== undefined ? { receipts: deps.receipts } : {}),
  };
}

/**
 * Load the governed boundary for the configured runtime. Returns `null` when
 * the DEVELOPMENT boundary is not explicitly enabled (the default), in which
 * case the worker idles rather than dispatches. Fails closed (throws) when the
 * flag is set outside DEVELOPMENT or when required configuration is missing.
 */
// ---------------------------------------------------------------------------
// Signed receipt recorder (authenticated Hub-internal `/receipts/*` boundary).
// ---------------------------------------------------------------------------

export interface HttpReceiptDeps {
  readonly receiptsUrl: string;
  readonly internalAuthToken: string;
  readonly timeoutMs: number;
  /** Injectable fetch for tests; defaults to the runtime global fetch. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * A receipt recorder backed by the authenticated Hub-internal `/receipts/*`
 * endpoints. Receipts store hashes, algorithm metadata and key references only
 * — never raw signatures, secrets or protected payloads.
 *
 * LEAST PRIVILEGE: the receipts boundary has its OWN bearer token, separate from
 * the queue and routing-gate tokens. A compromised receipt token cannot mutate
 * the queue or read onboarding authority.
 */
export class HttpReceiptRecorder implements ReceiptRecorder {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: HttpReceiptDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  private async call(path: string, body: unknown): Promise<Record<string, unknown>> {
    const response = await fetchWithTimeout(
      this.fetchImpl,
      `${this.deps.receiptsUrl}${path}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.deps.internalAuthToken}`,
        },
        body: JSON.stringify(body),
      },
      this.deps.timeoutMs,
    );
    if (!response.ok) {
      throw new Error(`RECEIPTS_HTTP_${response.status}`);
    }
    const parsed: unknown = await response.json();
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('RECEIPTS_INVALID_RESPONSE');
    }
    return parsed as Record<string, unknown>;
  }

  async record(input: {
    readonly eventId: string;
    readonly serviceId: string;
    readonly signatureAlgorithm: string;
    readonly keyId: string;
    readonly bodyHash: string;
  }): Promise<{ readonly receiptId: string }> {
    const result = await this.call('/record', input);
    const receiptId = result['receiptId'];
    if (typeof receiptId !== 'string' || receiptId.length === 0) {
      throw new Error('RECEIPTS_INVALID_RESPONSE');
    }
    return { receiptId };
  }

  /**
   * PM finding 5: this asks the Hub to validate the receipt's METADATA
   * (well-formed SHA-256 body hash plus a provisioned, non-revoked credential
   * version bound to the recorded service). It is NOT a cryptographic
   * verification of the receipt signature: the Hub never holds the signature
   * value, so it cannot verify one. Cryptographic verification happens in
   * `@arma/compliance-core-client`'s `verifySignedReceipt`, which is where the
   * signature is actually checked against the trusted secret.
   */
  async verify(receiptId: string): Promise<boolean> {
    const result = await this.call('/metadata-validate', { receiptId });
    return result['metadataValidated'] === true;
  }
}

export function loadGovernedBoundary(config: ApiHubConfig): GovernedBoundary | null {
  if (config.API_HUB_DEV_BOUNDARY_ENABLED !== true) {
    return null;
  }
  if (!isDevelopmentBoundaryEnabled(config)) {
    // The flag is set but the environment is not DEVELOPMENT. Fail closed rather
    // than silently idling: a misconfiguration must be loud.
    throw new Error(
      `CONFIG_INVALID: API_HUB_DEV_BOUNDARY_ENABLED is development-only (API_HUB_ENV=${config.API_HUB_ENV})`,
    );
  }
  const routingGateUrl = requireUrl(
    config.API_HUB_DEV_ROUTING_GATE_URL,
    'API_HUB_DEV_ROUTING_GATE_URL',
  );
  const coreEndpoint = requireUrl(config.API_HUB_DEV_CORE_ENDPOINT, 'API_HUB_DEV_CORE_ENDPOINT');
  // LEAST PRIVILEGE: the routing gate has its OWN bearer token. There is no
  // shared token and no fallback — a queue credential can never open the gate.
  const routingGateAuthToken = requireValue(
    config.API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN,
    'API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN',
  );
  const serviceIdentity = requireValue(
    config.API_HUB_DEV_CORE_SERVICE_IDENTITY,
    'API_HUB_DEV_CORE_SERVICE_IDENTITY',
  );
  const credentialReference = requireValue(
    config.API_HUB_DEV_CREDENTIAL_REFERENCE,
    'API_HUB_DEV_CREDENTIAL_REFERENCE',
  );
  const credentialKeyId = requireValue(
    config.API_HUB_DEV_CREDENTIAL_KEY_ID,
    'API_HUB_DEV_CREDENTIAL_KEY_ID',
  );
  const credentialSecret = requireValue(
    config.API_HUB_DEV_CREDENTIAL_SECRET,
    'API_HUB_DEV_CREDENTIAL_SECRET',
  );
  // Receipts boundary is optional at the configuration level; when configured
  // it is a distinct authenticated endpoint with its own bearer token. A
  // half-configured receipts boundary fails closed rather than silently
  // dropping receipts.
  let receipts: ReceiptRecorder | undefined;
  if (
    config.API_HUB_DEV_RECEIPTS_URL !== undefined ||
    config.API_HUB_DEV_RECEIPTS_AUTH_TOKEN !== undefined
  ) {
    const receiptsUrl = requireUrl(config.API_HUB_DEV_RECEIPTS_URL, 'API_HUB_DEV_RECEIPTS_URL');
    const receiptsAuthToken = requireValue(
      config.API_HUB_DEV_RECEIPTS_AUTH_TOKEN,
      'API_HUB_DEV_RECEIPTS_AUTH_TOKEN',
    );
    receipts = new HttpReceiptRecorder({
      receiptsUrl,
      internalAuthToken: receiptsAuthToken,
      timeoutMs: config.API_HUB_DEV_REQUEST_TIMEOUT_MS,
    });
  }
  // PM finding 2: the Core invocation contract is TRUSTED CONFIGURATION, never
  // a caller assertion and never a default path. Anything the Core owner has
  // not explicitly confirmed stays unconfirmed and the boundary fails closed
  // (HELD, work preserved) rather than guessing an endpoint.
  const coreEnvironment = (config.API_HUB_DEV_CORE_ENVIRONMENT ??
    config.API_HUB_ENV.toUpperCase()) as CoreEnvironment;
  const approvedOriginatingIdentities = parseOriginatingIdentities(
    config.API_HUB_DEV_ORIGINATING_IDENTITIES,
  );
  const coreContract: DevelopmentCoreContractConfig = {
    confirmed: config.API_HUB_DEV_CORE_CONTRACT_CONFIRMED === true,
    surface: config.API_HUB_DEV_CORE_SURFACE,
    environment: coreEnvironment,
    baseUrl: coreEndpoint,
    ...(config.API_HUB_DEV_CORE_INVOKE_PATH !== undefined
      ? { invokePath: config.API_HUB_DEV_CORE_INVOKE_PATH }
      : {}),
    ...(config.API_HUB_DEV_CORE_HEALTH_PATH !== undefined
      ? { healthPath: config.API_HUB_DEV_CORE_HEALTH_PATH }
      : {}),
    ...(config.API_HUB_DEV_CORE_READINESS_PATH !== undefined
      ? { readinessPath: config.API_HUB_DEV_CORE_READINESS_PATH }
      : {}),
    contractVersion: config.API_HUB_DEV_CORE_CONTRACT_VERSION,
    apiVersion: config.API_HUB_DEV_CORE_API_VERSION,
    ...(config.API_HUB_DEV_CORE_CONTRACT_DIR !== undefined
      ? { contractDir: config.API_HUB_DEV_CORE_CONTRACT_DIR }
      : {}),
    ...(config.API_HUB_DEV_CORE_RECEIPT_ISSUER !== undefined
      ? { receiptIssuer: config.API_HUB_DEV_CORE_RECEIPT_ISSUER }
      : {}),
    ...(config.API_HUB_DEV_CORE_RECEIPT_SECRET !== undefined
      ? { receiptSecret: config.API_HUB_DEV_CORE_RECEIPT_SECRET }
      : {}),
    ...(config.API_HUB_DEV_CORE_RECEIPT_KEY_ID !== undefined
      ? { receiptKeyId: config.API_HUB_DEV_CORE_RECEIPT_KEY_ID }
      : {}),
    ...(approvedOriginatingIdentities !== undefined ? { approvedOriginatingIdentities } : {}),
  };
  return createDevelopmentBoundary({
    routingGateUrl,
    coreEndpoint,
    internalAuthToken: routingGateAuthToken,
    serviceIdentity,
    credentialReference,
    credentialKeyId,
    credentialAlgorithm: config.API_HUB_DEV_CREDENTIAL_ALGORITHM,
    credentialSecret,
    timeoutMs: config.API_HUB_DEV_REQUEST_TIMEOUT_MS,
    coreContract,
    ...(receipts !== undefined ? { receipts } : {}),
  });
}

/**
 * Parse the approved originating-identity bindings from trusted configuration.
 * A malformed value fails LOUDLY at startup (it is explicit operator config),
 * rather than silently degrading to single-identity mode.
 */
function parseOriginatingIdentities(
  raw: string | undefined,
): readonly CoreOriginatingBinding[] | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      'CONFIG_INVALID: API_HUB_DEV_ORIGINATING_IDENTITIES must be a JSON array of {serviceIdentityId, tenantIds}',
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      'CONFIG_INVALID: API_HUB_DEV_ORIGINATING_IDENTITIES must be a JSON array of {serviceIdentityId, tenantIds}',
    );
  }
  const bindings: CoreOriginatingBinding[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('CONFIG_INVALID: API_HUB_DEV_ORIGINATING_IDENTITIES entries must be objects');
    }
    const record = entry as Record<string, unknown>;
    const serviceIdentityId = record['serviceIdentityId'];
    const tenantIds = record['tenantIds'];
    if (
      typeof serviceIdentityId !== 'string' ||
      serviceIdentityId.trim().length === 0 ||
      !Array.isArray(tenantIds) ||
      tenantIds.length === 0 ||
      tenantIds.some((t) => typeof t !== 'string' || t.trim().length === 0)
    ) {
      throw new Error(
        'CONFIG_INVALID: API_HUB_DEV_ORIGINATING_IDENTITIES entries require a serviceIdentityId and a non-empty tenantIds array',
      );
    }
    bindings.push({ serviceIdentityId, tenantIds: tenantIds as string[] });
  }
  return bindings;
}

// ---------------------------------------------------------------------------
// Durable HTTP queue adapter.
// ---------------------------------------------------------------------------

export interface HttpQueueDeps {
  readonly queueUrl: string;
  readonly internalAuthToken: string;
  readonly timeoutMs: number;
  /** Lease owner identity presented on reserve (worker instance identity). */
  readonly leaseOwner?: string;
  /** Reservation lease duration in ms (bounded server-side). */
  readonly leaseMs?: number;
  /** Optional tenant partition for reserve/release/size. */
  readonly tenantId?: string;
  /** Optional environment partition for reserve/release/size. */
  readonly environment?: string;
  /** Injectable fetch for tests; defaults to the runtime global fetch. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * A durable queue backed by an external HTTP queue endpoint. The worker holds
 * NO job state in memory: every transition (enqueue/reserve/ack/hold/release)
 * is a durable server call, so job identity, idempotency key, correlation ID,
 * causation ID, request ID, cost-event ID, retry state, held state and
 * reconciliation state survive a worker restart.
 *
 * The in-memory queue is NEVER represented as durable infrastructure: when the
 * DEVELOPMENT boundary is enabled the worker requires this durable queue.
 */
export class HttpDurableQueue<T = unknown> implements Queue<T> {
  private readonly fetchImpl: typeof fetch;
  /**
   * DQ-07: the per-reservation lease generation learned from `reserve`, keyed
   * by job id. Presented on every fenced transition so a superseded reservation
   * (even by the same worker identity) is rejected.
   */
  private readonly leaseGenerations = new Map<string, number>();

  constructor(private readonly deps: HttpQueueDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  private async call(path: string, body: unknown): Promise<unknown> {
    const response = await fetchWithTimeout(
      this.fetchImpl,
      `${this.deps.queueUrl}${path}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.deps.internalAuthToken}`,
        },
        body: JSON.stringify(body),
      },
      this.deps.timeoutMs,
    );
    if (!response.ok) {
      throw new Error(`DURABLE_QUEUE_HTTP_${response.status}`);
    }
    return await response.json();
  }

  /** The tenant/environment partition this worker is bound to (if any). */
  private partition(): { tenantId?: string; environment?: string } {
    const out: { tenantId?: string; environment?: string } = {};
    if (this.deps.tenantId !== undefined) out.tenantId = this.deps.tenantId;
    if (this.deps.environment !== undefined) out.environment = this.deps.environment;
    return out;
  }

  async enqueue(job: Job<T>): Promise<void> {
    await this.call('/jobs', { ...job, ...this.partition() });
  }

  async reserve(now: number): Promise<Job<T> | null> {
    const result = await this.call('/reserve', {
      now,
      ...(this.deps.leaseOwner !== undefined ? { leaseOwner: this.deps.leaseOwner } : {}),
      ...(this.deps.leaseMs !== undefined ? { leaseMs: this.deps.leaseMs } : {}),
      ...this.partition(),
    });
    if (typeof result !== 'object' || result === null) return null;
    const record = result as Record<string, unknown>;
    if (record['job'] === undefined || record['job'] === null) return null;
    const job = record['job'] as Job<T>;
    if (typeof job.leaseGeneration === 'number') {
      this.leaseGenerations.set(job.jobId, job.leaseGeneration);
    }
    return job;
  }

  /**
   * The lease fence this worker presents on every transition. A job leased to
   * a different worker is rejected, so a stale worker whose lease expired and
   * was reclaimed cannot clobber the new owner's work. The per-reservation
   * generation token (DQ-07) is included when known so a superseded reservation
   * by the SAME worker is also rejected.
   */
  private fence(jobId?: string): { leaseOwner?: string; leaseGeneration?: number } {
    const out: { leaseOwner?: string; leaseGeneration?: number } = {};
    if (this.deps.leaseOwner !== undefined) out.leaseOwner = this.deps.leaseOwner;
    if (jobId !== undefined) {
      const generation = this.leaseGenerations.get(jobId);
      if (generation !== undefined) out.leaseGeneration = generation;
    }
    return out;
  }

  /**
   * Durable retry transition (DQ-04 / DQ-05). The dedicated `/queue/reschedule`
   * endpoint advances `attempt`, sets `availableAt` to the backoff instant and
   * returns the row to READY — or dead-letters it when the attempt budget is
   * exhausted. The lease fence is presented so a stale worker cannot
   * reschedule a job that now belongs to another worker.
   */
  async reschedule(job: Job<T>): Promise<void> {
    await this.call('/reschedule', {
      jobId: job.jobId,
      attempt: job.attempt,
      availableAt: job.availableAt,
      ...this.fence(job.jobId),
    });
  }

  async ack(jobId: string): Promise<void> {
    await this.call('/ack', { jobId, ...this.fence(jobId) });
  }

  async deadLetter(job: Job<T>, reason: string): Promise<void> {
    await this.call('/dead-letter', { jobId: job.jobId, reason, ...this.fence(job.jobId) });
  }

  async hold(job: Job<T>, reason: string): Promise<void> {
    await this.call('/hold', { jobId: job.jobId, reason, ...this.fence(job.jobId) });
  }

  async holdForReconciliation(job: Job<T>, reason: string): Promise<void> {
    await this.call('/reconcile', { jobId: job.jobId, reason, ...this.fence(job.jobId) });
  }

  async release(now: number): Promise<number> {
    const result = await this.call('/release', { now, ...this.partition() });
    if (typeof result !== 'object' || result === null) return 0;
    const record = result as Record<string, unknown>;
    return typeof record['released'] === 'number' ? (record['released'] as number) : 0;
  }

  async size(): Promise<number> {
    const result = await this.call('/size', { ...this.partition() });
    if (typeof result !== 'object' || result === null) return 0;
    const record = result as Record<string, unknown>;
    return typeof record['size'] === 'number' ? (record['size'] as number) : 0;
  }
}

/**
 * Load the durable HTTP queue for the DEVELOPMENT boundary. Returns `null` when
 * the boundary is not enabled (the worker then uses the local in-memory queue,
 * which is DEVELOPMENT/local-only). Fails closed when the boundary is enabled
 * but the durable queue endpoint is not configured.
 */
export function loadGovernedQueue(config: ApiHubConfig): Queue<GovernedDispatchJobPayload> | null {
  if (config.API_HUB_DEV_BOUNDARY_ENABLED !== true) {
    return null;
  }
  if (!isDevelopmentBoundaryEnabled(config)) {
    throw new Error(
      `CONFIG_INVALID: API_HUB_DEV_BOUNDARY_ENABLED is development-only (API_HUB_ENV=${config.API_HUB_ENV})`,
    );
  }
  const queueUrl = requireUrl(config.API_HUB_DEV_QUEUE_URL, 'API_HUB_DEV_QUEUE_URL');
  // LEAST PRIVILEGE: the durable queue has its OWN bearer token. There is no
  // shared token and no fallback — a gate credential can never mutate the queue.
  const queueAuthToken = requireValue(
    config.API_HUB_DEV_QUEUE_AUTH_TOKEN,
    'API_HUB_DEV_QUEUE_AUTH_TOKEN',
  );
  return new HttpDurableQueue<GovernedDispatchJobPayload>({
    queueUrl,
    internalAuthToken: queueAuthToken,
    timeoutMs: config.API_HUB_DEV_REQUEST_TIMEOUT_MS,
    leaseMs: config.API_HUB_DEV_QUEUE_LEASE_MS,
    ...(config.API_HUB_DEV_QUEUE_LEASE_OWNER !== undefined
      ? { leaseOwner: config.API_HUB_DEV_QUEUE_LEASE_OWNER }
      : {}),
    ...(config.API_HUB_DEV_QUEUE_TENANT_ID !== undefined
      ? { tenantId: config.API_HUB_DEV_QUEUE_TENANT_ID }
      : {}),
    ...(config.API_HUB_DEV_QUEUE_ENVIRONMENT !== undefined
      ? { environment: config.API_HUB_DEV_QUEUE_ENVIRONMENT }
      : {}),
  });
}
