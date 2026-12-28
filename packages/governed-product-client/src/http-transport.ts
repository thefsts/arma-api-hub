// FSTS Governed Product Client — HTTP Hub transport adapter.
//
// The governed SDK's ONLY egress is the injected HubTransport seam. This module
// provides the production-shaped implementation of that seam: a bounded HTTP
// client that speaks to the ARMA API Hub and nothing else.
//
// PRODUCT -> HUB TRANSPORT (this file). This is DISTINCT from the Hub -> Core
// transport (`@arma/compliance-core-client` `core-transport.ts`). A product
// reaches the API Hub here; the API Hub reaches the Compliance Core through its
// own injected `CoreServiceInvoker`. The product never reaches the Core.
//
// FAIL-CLOSED BY CONSTRUCTION:
//   * There is NO default URL and NO default path. The Hub endpoint contract
//     must be explicitly supplied AND marked confirmed by the Hub owner.
//   * `/v1/governed` and `/health` are NOT assumed. The Hub's governed surface
//     is owner-supplied (the Phase 0 Hub only declares /healthz, /readyz and
//     /v1/validate; the governed surface is confirmed out-of-band).
//   * An envelope whose environment or apiVersion differs from the confirmed
//     endpoint is rejected BEFORE any byte leaves the process.
//   * Redirects are refused: `redirect: 'manual'` is sent and any 3xx,
//     `response.redirected`, or a response URL that differs from the confirmed
//     endpoint URL is rejected as an unapproved endpoint redirect.
//   * A 2xx response is ONLY trusted when it is a signed receipt that binds the
//     exact request id, correlation id and body hash, with a valid signature and
//     a trusted issuer/key. A malformed 2xx body is rejected.
//   * ACCEPTED is acceptance for processing — NEVER completed execution and
//     NEVER a compliance verdict.
//   * A timeout or network failure THROWS so the client classifies it as an
//     AMBIGUOUS outcome (the Hub may have accepted the request). It is never
//     silently retried.
//   * A non-2xx response becomes exactly one bounded HubResponse code. Unknown
//     status codes collapse to DEPENDENCY_UNAVAILABLE.
//
// Transport success is NEVER a compliance verdict.

import {
  sha256Hex,
  verifySignedReceipt,
  type DeliveryDisposition,
  type GovernedRequest,
  type ReceiptVerificationConfig,
} from '@arma/compliance-core-client';
import { ENVIRONMENTS, SUPPORTED_API_VERSIONS } from './constants.js';
import type { Environment } from './constants.js';
import { normalizeHubErrorCode } from './denial-map.js';
import type { HubResponse, HubTransport } from './transport.js';

export interface HubEndpointContract {
  /** `true` ONLY when the Hub owner has confirmed this surface out-of-band. */
  readonly confirmed: boolean;
  /** Absolute base URL of the API Hub (no trailing slash). */
  readonly baseUrl: string;
  /** HTTP path of the governed invocation endpoint. REQUIRED. No default. */
  readonly invokePath: string;
  /** HTTP path of the Hub health endpoint. REQUIRED. No default. */
  readonly healthPath: string;
  /** The single environment this endpoint serves. */
  readonly environment: Environment;
  /** The governed API version this endpoint serves. */
  readonly apiVersion: string;
}

export class HubEndpointContractError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'HubEndpointContractError';
    this.code = code;
  }
}

function isAbsoluteHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Fail-closed validation of the Hub endpoint contract. */
export function assertHubEndpointContract(contract: HubEndpointContract): void {
  if (!contract.confirmed) {
    throw new HubEndpointContractError(
      'HUB_ENDPOINT_UNCONFIRMED',
      'API Hub endpoint contract is not confirmed by the Hub owner; refusing to guess an endpoint',
    );
  }
  if (!isAbsoluteHttpUrl(contract.baseUrl)) {
    throw new HubEndpointContractError(
      'HUB_ENDPOINT_INVALID',
      'API Hub baseUrl must be an absolute http(s) URL',
    );
  }
  // PM correction #1: enforce an approved TLS destination. Only DEVELOPMENT may
  // use plain http; PREVIEW and PRODUCTION must be https.
  if (contract.environment !== 'DEVELOPMENT' && !isHttpsUrl(contract.baseUrl)) {
    throw new HubEndpointContractError(
      'HUB_ENDPOINT_TLS_REQUIRED',
      `API Hub baseUrl must use https in ${contract.environment}`,
    );
  }
  for (const [name, value] of [
    ['invokePath', contract.invokePath],
    ['healthPath', contract.healthPath],
  ] as const) {
    if (typeof value !== 'string' || !value.startsWith('/')) {
      throw new HubEndpointContractError(
        'HUB_ENDPOINT_PATH_MISSING',
        `API Hub endpoint requires an explicit ${name} beginning with "/" (no default path is assumed)`,
      );
    }
  }
  if (!(ENVIRONMENTS as readonly string[]).includes(contract.environment)) {
    throw new HubEndpointContractError(
      'HUB_ENDPOINT_INVALID',
      `API Hub endpoint environment ${String(contract.environment)} is not a known environment`,
    );
  }
  if (!(SUPPORTED_API_VERSIONS as readonly string[]).includes(contract.apiVersion)) {
    throw new HubEndpointContractError(
      'HUB_ENDPOINT_VERSION_UNSUPPORTED',
      `API Hub endpoint apiVersion ${contract.apiVersion} is not supported`,
    );
  }
}

/** Minimal structural fetch type so the adapter is testable without DOM libs. */
export interface FetchLikeResponse {
  readonly ok: boolean;
  readonly status: number;
  /** Set by fetch when the response came from a redirect chain. */
  readonly redirected?: boolean;
  /** Final response URL, when the fetch implementation exposes it. */
  readonly url?: string;
  text(): Promise<string>;
}
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    redirect?: 'manual' | 'follow' | 'error';
  },
) => Promise<FetchLikeResponse>;

export interface HttpHubTransportConfig {
  readonly endpoint: HubEndpointContract;
  /** Injected fetch implementation. Defaults to the runtime global fetch. */
  readonly fetchImpl?: FetchLike;
  /** Per-request timeout in milliseconds. Defaults to 10s. */
  readonly timeoutMs?: number;
  /**
   * Receipt verification material for the Hub's signed acceptance receipt.
   * REQUIRED: a 2xx response that cannot be verified as a signed receipt bound
   * to the request is rejected.
   */
  readonly receiptVerification: ReceiptVerificationConfig;
  /** Max age (ms) of a Hub health observation before it is treated as unknown. */
  readonly healthMaxAgeMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_HEALTH_MAX_AGE_MS = 5 * 60 * 1000;
const HEALTH_FUTURE_SKEW_MS = 30 * 1000;

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${path}`;
}

function codeForStatus(status: number): string {
  if (status === 401) return 'AUTHENTICATION_FAILED';
  if (status === 403) return 'AUTHORIZATION_DENIED';
  if (status === 409) return 'IDEMPOTENCY_CONFLICT';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'DEPENDENCY_UNAVAILABLE';
  if (status >= 400) return 'VALIDATION_FAILED';
  return 'DEPENDENCY_UNAVAILABLE';
}

/**
 * Only demonstrably pre-acceptance failures are clean-retryable. 429 is a
 * rate-limit rejection before processing; 4xx is a terminal rejection; 5xx and
 * unknown statuses may follow acceptance and are AMBIGUOUS (quarantine).
 */
function dispositionForStatus(status: number): DeliveryDisposition {
  if (status === 429) return 'CLEAN_RETRYABLE';
  if (status >= 400 && status < 500) return 'TERMINAL';
  return 'AMBIGUOUS';
}

/**
 * Best-effort extraction of a bounded error code from a Hub error body.
 * A canonical denial code is accepted directly; a Hub-runtime / Chat 6
 * admission code is normalised through the alias map. An unrecognised code in
 * the body is ignored and the caller falls back to the status-derived code, so
 * untrusted upstream text never escapes as a failure code.
 */
function extractErrorCode(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    for (const key of ['error', 'code', 'failureCode']) {
      const value = parsed[key];
      if (typeof value !== 'string') continue;
      const normalized = normalizeHubErrorCode(value);
      if (normalized !== null) return normalized;
    }
  } catch {
    // Non-JSON body: fall through to status-derived code.
  }
  return null;
}

type BodyReadResult = { readonly ok: true; readonly text: string } | { readonly ok: false };

async function readBody(response: FetchLikeResponse): Promise<BodyReadResult> {
  try {
    const text = await response.text();
    return { ok: true, text };
  } catch {
    return { ok: false };
  }
}

/**
 * True when the response indicates an unapproved endpoint redirect.
 *
 * A confirmed endpoint must answer directly. Any 3xx, a redirected response, or
 * a final URL that differs from the confirmed URL is refused.
 */
function isRedirectedResponse(response: FetchLikeResponse, requestedUrl: string): boolean {
  if (response.status >= 300 && response.status < 400) return true;
  if (response.redirected === true) return true;
  if (
    typeof response.url === 'string' &&
    response.url.length > 0 &&
    response.url !== requestedUrl
  ) {
    return true;
  }
  return false;
}

interface ParsedHealth {
  readonly parsed: boolean;
  readonly status: string | null;
  readonly killSwitchEngaged: boolean;
  readonly contractVersion: string | null;
  readonly ready: boolean | null;
  /** Freshness timestamp (ms) if the body carries checkedAt/observedAt. */
  readonly checkedAt: number | null;
}

const EMPTY_HEALTH: ParsedHealth = Object.freeze({
  parsed: false,
  status: null,
  killSwitchEngaged: false,
  contractVersion: null,
  ready: null,
  checkedAt: null,
});

function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parseHealthBody(text: string): ParsedHealth {
  try {
    const obj = JSON.parse(text) as unknown;
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      return EMPTY_HEALTH;
    }
    const record = obj as Record<string, unknown>;
    const killSwitchEngaged =
      record['killSwitchEngaged'] === true || record['outboundDeliveryDisabled'] === true;
    let ready: boolean | null = null;
    if (typeof record['ready'] === 'boolean') ready = record['ready'];
    else if (typeof record['readiness'] === 'string') {
      const r = record['readiness'];
      if (r === 'READY' || r === 'AVAILABLE' || r === 'ok' || r === 'OK') ready = true;
      else if (r === 'NOT_READY' || r === 'UNHEALTHY' || r === 'UNAVAILABLE') ready = false;
    } else if (typeof record['readiness'] === 'boolean') {
      ready = record['readiness'];
    }
    return {
      parsed: true,
      status: typeof record['status'] === 'string' ? record['status'] : null,
      killSwitchEngaged,
      contractVersion:
        typeof record['contractVersion'] === 'string' ? record['contractVersion'] : null,
      ready,
      checkedAt: parseTimestamp(record['checkedAt'] ?? record['observedAt']),
    };
  } catch {
    return EMPTY_HEALTH;
  }
}

const AVAILABLE_STATUSES = new Set(['AVAILABLE', 'HEALTHY', 'READY', 'OK', 'UP']);

const UNAVAILABLE_STATUSES = new Set([
  'UNAVAILABLE',
  'UNHEALTHY',
  'NOT_READY',
  'DOWN',
  'ERROR',
  'FAILED',
  'OUTAGE',
]);

/**
 * Build a bounded HTTP transport to the ARMA API Hub.
 *
 * Throws at construction when the endpoint contract is unconfirmed or invalid,
 * or when receipt verification material is missing. `send` rejects
 * cross-environment / cross-version envelopes locally before any network call,
 * refuses redirects, and verifies the Hub's signed receipt on 2xx. Network
 * failures and timeouts throw (AMBIGUOUS outcome).
 */
export function createHttpHubTransport(config: HttpHubTransportConfig): HubTransport {
  assertHubEndpointContract(config.endpoint);
  if (
    !config.receiptVerification ||
    config.receiptVerification.expectedIssuer.trim().length === 0 ||
    config.receiptVerification.secret.length === 0
  ) {
    throw new HubEndpointContractError(
      'HUB_RECEIPT_VERIFICATION_MISSING',
      'HTTP Hub transport requires receipt verification material (expected issuer + secret)',
    );
  }
  const fetchImpl = config.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (typeof fetchImpl !== 'function') {
    throw new HubEndpointContractError(
      'HUB_ENDPOINT_INVALID',
      'no fetch implementation available for the HTTP Hub transport',
    );
  }
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
    throw new HubEndpointContractError(
      'HUB_TIMEOUT_INVALID',
      `HTTP Hub transport timeoutMs must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
    );
  }
  const healthMaxAgeMs = config.healthMaxAgeMs ?? DEFAULT_HEALTH_MAX_AGE_MS;
  const verification = config.receiptVerification;
  const now = verification.now ?? (() => Date.now());
  const { endpoint } = config;

  async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await run(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async send(signed: GovernedRequest, governedBody: string): Promise<HubResponse> {
      // Local, fail-closed isolation checks BEFORE any byte leaves the process.
      if (signed.environment !== endpoint.environment) {
        return {
          ok: false,
          code: 'ENVIRONMENT_DENIED',
          correlationId: signed.correlationId,
          retryable: false,
          disposition: 'TERMINAL',
        };
      }
      if (signed.apiVersion !== endpoint.apiVersion) {
        return {
          ok: false,
          code: 'UNSUPPORTED_VERSION',
          correlationId: signed.correlationId,
          retryable: false,
          disposition: 'TERMINAL',
        };
      }

      const url = joinUrl(endpoint.baseUrl, endpoint.invokePath);
      const response = await withTimeout((signal) =>
        fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-arma-request-id': signed.requestId,
            'x-arma-correlation-id': signed.correlationId,
            'x-arma-service-identity': signed.serviceIdentityId,
            'x-arma-environment': signed.environment,
            'x-arma-api-version': signed.apiVersion,
          },
          body: JSON.stringify({ envelope: signed, body: governedBody }),
          signal,
          redirect: 'manual',
        }),
      );

      // Refuse an unapproved redirect before trusting any body.
      if (isRedirectedResponse(response, url)) {
        return {
          ok: false,
          code: 'INTEGRITY_FAILED',
          correlationId: signed.correlationId,
          retryable: false,
          disposition: 'TERMINAL',
          reason: 'REDIRECT_DENIED',
        };
      }

      const readResult = await readBody(response);
      if (!readResult.ok) {
        // A body we could not read cannot prove acceptance OR rejection.
        if (response.ok) {
          return {
            ok: false,
            code: 'INTEGRITY_FAILED',
            correlationId: signed.correlationId,
            retryable: false,
            disposition: 'AMBIGUOUS',
            reason: 'BODY_READ_FAILED',
          };
        }
        const disposition = dispositionForStatus(response.status);
        return {
          ok: false,
          code: codeForStatus(response.status),
          correlationId: signed.correlationId,
          retryable: disposition === 'CLEAN_RETRYABLE',
          disposition,
        };
      }
      const text = readResult.text;
      if (response.ok) {
        // A 2xx is only trusted as a verified signed acceptance receipt bound
        // to the exact request, correlation and body bytes.
        const verificationResult = verifySignedReceipt(
          text,
          {
            expectedRequestId: signed.requestId,
            expectedCorrelationId: signed.correlationId,
            expectedBodyHash: sha256Hex(governedBody),
          },
          verification,
        );
        if (!verificationResult.ok) {
          return {
            ok: false,
            code: verificationResult.code,
            correlationId: signed.correlationId,
            retryable: false,
            disposition: 'AMBIGUOUS',
            reason: verificationResult.reason,
          };
        }
        const receipt = verificationResult.receipt;
        if (receipt.status === 'REJECTED' || receipt.status === 'DEAD_LETTERED') {
          return {
            ok: false,
            code: receipt.reasonCode ?? 'VALIDATION_FAILED',
            correlationId: signed.correlationId,
            retryable: false,
            disposition: 'TERMINAL',
            reason: `RECEIPT_${receipt.status}`,
          };
        }
        // ACCEPTED or DUPLICATE: acceptance for processing — NOT completion.
        return {
          ok: true,
          body: text,
          correlationId: signed.correlationId,
          accepted: receipt.accepted,
          receiptStatus: receipt.status,
        };
      }
      const code = extractErrorCode(text) ?? codeForStatus(response.status);
      const disposition = dispositionForStatus(response.status);
      return {
        ok: false,
        code,
        correlationId: signed.correlationId,
        retryable: disposition === 'CLEAN_RETRYABLE',
        disposition,
      };
    },

    async health(): Promise<{ readonly available: boolean; readonly killSwitchEngaged: boolean }> {
      try {
        const url = joinUrl(endpoint.baseUrl, endpoint.healthPath);
        const response = await withTimeout((signal) =>
          fetchImpl(url, { method: 'GET', headers: {}, signal, redirect: 'manual' }),
        );
        if (isRedirectedResponse(response, url)) {
          return { available: false, killSwitchEngaged: true };
        }
        if (!response.ok) {
          return { available: false, killSwitchEngaged: false };
        }
        const readResult = await readBody(response);
        if (!readResult.ok) {
          return { available: false, killSwitchEngaged: false };
        }
        const health = parseHealthBody(readResult.text);
        if (!health.parsed) {
          // A 2xx health body we cannot parse is not a validated health signal.
          return { available: false, killSwitchEngaged: false };
        }
        if (health.contractVersion !== null && health.contractVersion !== endpoint.apiVersion) {
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        // Freshness: a health observation without a timestamp, or one that is
        // stale/future-dated, is UNKNOWN — never reported as available.
        if (health.checkedAt === null) {
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        const age = now() - health.checkedAt;
        if (age > healthMaxAgeMs || age < -HEALTH_FUTURE_SKEW_MS) {
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        if (health.ready === false) {
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        if (health.status === null) {
          // Unknown status stays unknown.
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        const normalized = health.status.toUpperCase();
        if (UNAVAILABLE_STATUSES.has(normalized)) {
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        if (!AVAILABLE_STATUSES.has(normalized)) {
          // An unrecognized status is unknown, not available.
          return { available: false, killSwitchEngaged: health.killSwitchEngaged };
        }
        return { available: true, killSwitchEngaged: health.killSwitchEngaged };
      } catch {
        return { available: false, killSwitchEngaged: false };
      }
    },
  };
}
