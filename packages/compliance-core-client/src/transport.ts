// ARMA API Hub — Compliance Core HTTP transport adapter
// (Batch 009 Addendum 019 · P2, corrected in Addendum 020 · P2).
//
// TRANSPORT_ONLY. This module carries a signed governed request to the FSTS
// Compliance Core and carries the bounded response back. It never decides
// compliance, never reads or writes the Core Convex database, and never holds a
// credential value: it resolves a credential REFERENCE at call time.
//
// The wire surface is the Core's existing governed service entry point
// (`service:invokeComplianceService`), whose own pipeline authenticates the
// service identity, resolves the tenant server-side, authorizes the action
// against the registered service contract, and enforces integrity / freshness /
// nonce / rate-limit / idempotency / correlation / audit before dispatch.
// Nothing in this adapter re-implements, widens, or bypasses that pipeline.
//
// RESPONSE CONTRACT (authoritative, from the Core's convex/lib/serviceContract.ts):
//   Convex HTTP envelope:  { status: "success", value: ServiceResponseEnvelope }
//                          { status: "error",   errorMessage: string }
//   ServiceResponseEnvelope:
//     { ok, status: "OK"|"FAIL", operation, apiVersion, correlationId,
//       requestId, contractVersion, auditRef, replay,
//       result: object|null,
//       error: { code, message, retryable } | null,
//       retry: { retryable, code } }
//
// A Convex `status:"success"` is NOT a business success. A business-level
// rejection is `status:"success"` with `value.ok === false` / `value.status ===
// "FAIL"`. The adapter maps that to a bounded TransportResult failure — it never
// reports a Core rejection as a transport success.

import {
  computeRequestSignature,
  hashPayload,
  type ComplianceCoreTransport,
  type GovernedRequest,
  type TransportHealth,
  type TransportResult,
} from './index.ts';
import type { ApiError } from '@arma/contracts';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type CoreEnvironment = 'development' | 'staging' | 'production';

export interface ComplianceCoreTransportConfig {
  /** Core deployment base URL, e.g. https://dusty-kookabura-339.convex.cloud */
  readonly baseUrl: string;
  /** Deployment name recorded for correlation/telemetry (never a secret). */
  readonly deploymentName: string;
  /** The Core service identity this transport is bound to. */
  readonly serviceIdentityId: string;
  /** Environment this transport may address. Production is opt-in. */
  readonly environment: CoreEnvironment;
  /**
   * Credential REFERENCE resolver. Returns the HMAC secret for the bound
   * service identity, or null when the reference cannot be resolved (which
   * fails closed). The value is never persisted, logged, or embedded here.
   */
  readonly resolveSecret: () => Promise<string | null>;
  /** Bounded request timeout. Default 10s. */
  readonly timeoutMs?: number;
  /** Injectable fetch for tests; defaults to globalThis.fetch. */
  readonly fetchImpl?: typeof fetch;
  /** Explicit opt-in required before any production Core URL may be addressed. */
  readonly allowProduction?: boolean;
}

export class TransportConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransportConfigError';
  }
}

// A Convex deployment host is exactly `<deploymentName>.convex.cloud`.
const CONVEX_HOST_SUFFIX = '.convex.cloud';

function parseOrigin(baseUrl: string): URL | null {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:') return null;
    if (url.pathname !== '/' && url.pathname !== '') return null;
    if (url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

// Fail closed on a malformed or unsafe configuration. Called at construction.
export function assertTransportConfig(config: ComplianceCoreTransportConfig): void {
  if (typeof config.baseUrl !== 'string' || !/^https:\/\/[^\s/]+$/.test(config.baseUrl)) {
    throw new TransportConfigError('baseUrl must be an https origin with no path');
  }
  const origin = parseOrigin(config.baseUrl);
  if (!origin) {
    throw new TransportConfigError('baseUrl must be a valid https origin');
  }
  if (typeof config.deploymentName !== 'string' || config.deploymentName.length < 3) {
    throw new TransportConfigError('deploymentName is required');
  }
  // Exact destination deployment binding: the configured deployment name must
  // be the host the transport actually addresses. This prevents a development
  // configuration from silently addressing a production deployment (or vice
  // versa) via a mismatched baseUrl.
  const expectedHost = `${config.deploymentName}${CONVEX_HOST_SUFFIX}`;
  if (origin.hostname !== expectedHost) {
    throw new TransportConfigError(
      `baseUrl host ${origin.hostname} does not match deployment ${config.deploymentName} (expected ${expectedHost})`,
    );
  }
  if (typeof config.serviceIdentityId !== 'string' || config.serviceIdentityId.length < 3) {
    throw new TransportConfigError('serviceIdentityId is required');
  }
  if (typeof config.resolveSecret !== 'function') {
    throw new TransportConfigError('resolveSecret must be a function (credential reference)');
  }
  if (config.environment === 'production' && config.allowProduction !== true) {
    throw new TransportConfigError(
      'production Core transport requires allowProduction: true (explicit owner approval)',
    );
  }
}

// ---------------------------------------------------------------------------
// Bounded error construction
// ---------------------------------------------------------------------------

const ERROR_CLASS_BY_CODE: Readonly<Record<string, ApiError['errorClass']>> = Object.freeze({
  UNAUTHENTICATED: 'AUTHENTICATION',
  INVALID_IDENTITY: 'AUTHENTICATION',
  CREDENTIAL_UNKNOWN: 'AUTHENTICATION',
  SIGNATURE_INVALID: 'AUTHENTICATION',
  REQUEST_TAMPERED: 'AUTHENTICATION',
  PAYLOAD_HASH_MISMATCH: 'AUTHENTICATION',
  UNAUTHORIZED: 'AUTHORIZATION',
  FORBIDDEN: 'AUTHORIZATION',
  OPERATION_NOT_PERMITTED: 'AUTHORIZATION',
  CROSS_TENANT_DENIED: 'AUTHORIZATION',
  SERVICE_IDENTITY_MISMATCH: 'AUTHORIZATION',
  ENVIRONMENT_MISMATCH: 'AUTHORIZATION',
  UNKNOWN_OPERATION: 'INPUT',
  MALFORMED_PAYLOAD: 'INPUT',
  VALIDATION_FAILED: 'INPUT',
  NOT_FOUND: 'NOT_FOUND',
  TENANT_NOT_FOUND: 'NOT_FOUND',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY',
  REPLAY_DETECTED: 'REPLAY',
  NONCE_REPLAYED: 'REPLAY',
  RATE_LIMITED: 'RATE_LIMIT',
  VERSION_UNSUPPORTED: 'VERSION',
  UNSUPPORTED_VERSION: 'VERSION',
  CONTRACT_UNKNOWN: 'VERSION',
  UNAVAILABLE: 'UNAVAILABLE',
  DESTINATION_INVALID: 'DOWNSTREAM',
  REDIRECT_BLOCKED: 'DOWNSTREAM',
  MALFORMED_RESPONSE: 'DOWNSTREAM',
});

const RETRYABLE_CODES = new Set(['UNAVAILABLE', 'RATE_LIMITED', 'TIMEOUT', 'TRANSPORT_ERROR']);

const FAILURE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;

export function boundedCoreError(code: string, message?: string, requestId?: string): ApiError {
  const normalized = FAILURE_CODE_PATTERN.test(code) ? code : 'CORE_ERROR';
  const errorClass = ERROR_CLASS_BY_CODE[normalized] ?? 'DOWNSTREAM';
  const error: ApiError = {
    schemaVersion: '1.0.0',
    error: normalized,
    errorClass,
    retryable: RETRYABLE_CODES.has(normalized),
    ...(message ? { message: message.slice(0, 256) } : {}),
    ...(requestId ? { requestId: requestId.slice(0, 128) } : {}),
  };
  return error;
}

// The Core returns `{ status: 'success', value }` or `{ status: 'error',
// errorMessage }` (HTTP 200 for both). Extract a bounded code from the
// (possibly stacked) error message without ever forwarding the raw stack.
export function classifyCoreErrorBody(body: unknown, requestId: string): ApiError {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const raw = typeof record['errorMessage'] === 'string' ? record['errorMessage'] : '';
    const match = /(?:ValidationError|Error):\s*([A-Z][A-Z0-9_]{2,63})/.exec(raw);
    const code = match?.[1];
    if (code) return boundedCoreError(code, undefined, requestId);
    if (/not authenticated/i.test(raw)) {
      return boundedCoreError('UNAUTHENTICATED', 'core refused the caller', requestId);
    }
    if (/ArgumentValidationError/.test(raw)) {
      return boundedCoreError('MALFORMED_PAYLOAD', 'core rejected the envelope shape', requestId);
    }
  }
  return boundedCoreError('CORE_ERROR', 'core returned an unclassified error', requestId);
}

// ---------------------------------------------------------------------------
// Real Core service response envelope mapping (bounded)
// ---------------------------------------------------------------------------

interface CoreServiceEnvelope {
  readonly ok: boolean;
  readonly status: 'OK' | 'FAIL';
  readonly operation: string;
  readonly apiVersion: string | null;
  readonly correlationId: string | null;
  readonly requestId: string | null;
  readonly contractVersion: string | null;
  readonly auditRef: string | null;
  readonly replay: boolean;
  readonly result: Record<string, unknown> | null;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly retryable: boolean;
  } | null;
  readonly retry: { readonly retryable: boolean; readonly code: string | null };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Parse the Core's ServiceResponseEnvelope. Returns null when the shape is not
// a recognizable bounded envelope (→ MALFORMED_RESPONSE, fail closed).
export function parseServiceEnvelope(value: unknown): CoreServiceEnvelope | null {
  if (!isPlainObject(value)) return null;
  const ok = value['ok'];
  const status = value['status'];
  if (typeof ok !== 'boolean') return null;
  if (status !== 'OK' && status !== 'FAIL') return null;
  // ok and status must agree; an inconsistent envelope fails closed.
  if (ok !== (status === 'OK')) return null;

  const errorRaw = value['error'];
  let error: CoreServiceEnvelope['error'] = null;
  if (errorRaw !== null && errorRaw !== undefined) {
    if (!isPlainObject(errorRaw)) return null;
    const code = errorRaw['code'];
    if (typeof code !== 'string' || !FAILURE_CODE_PATTERN.test(code)) return null;
    error = {
      code,
      message: typeof errorRaw['message'] === 'string' ? errorRaw['message'] : '',
      retryable: errorRaw['retryable'] === true,
    };
  }

  const retryRaw = value['retry'];
  const retry = isPlainObject(retryRaw)
    ? {
        retryable: retryRaw['retryable'] === true,
        code: typeof retryRaw['code'] === 'string' ? (retryRaw['code'] as string) : null,
      }
    : { retryable: false, code: null };

  return {
    ok,
    status,
    operation: typeof value['operation'] === 'string' ? (value['operation'] as string) : 'unknown',
    apiVersion: typeof value['apiVersion'] === 'string' ? (value['apiVersion'] as string) : null,
    correlationId:
      typeof value['correlationId'] === 'string' ? (value['correlationId'] as string) : null,
    requestId: typeof value['requestId'] === 'string' ? (value['requestId'] as string) : null,
    contractVersion:
      typeof value['contractVersion'] === 'string' ? (value['contractVersion'] as string) : null,
    auditRef: typeof value['auditRef'] === 'string' ? (value['auditRef'] as string) : null,
    replay: value['replay'] === true,
    result: isPlainObject(value['result']) ? (value['result'] as Record<string, unknown>) : null,
    error,
    retry,
  };
}

// Bounded projection returned to the Hub on a business success. Only the
// contract's own fields are surfaced; nothing unbounded is forwarded.
function projectSuccessBody(env: CoreServiceEnvelope): string {
  return JSON.stringify({
    operation: env.operation,
    apiVersion: env.apiVersion,
    correlationId: env.correlationId,
    requestId: env.requestId,
    contractVersion: env.contractVersion,
    auditRef: env.auditRef,
    replay: env.replay,
    result: env.result,
  });
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

export interface ComplianceCoreTransportDeps {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export function createComplianceCoreTransport(
  config: ComplianceCoreTransportConfig,
  deps: ComplianceCoreTransportDeps = {},
): ComplianceCoreTransport {
  assertTransportConfig(config);
  const fetchImpl = config.fetchImpl ?? deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new TransportConfigError('no fetch implementation available');
  }
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = deps.now ?? (() => Date.now());
  const boundHost = new URL(config.baseUrl).hostname;

  // Validate the response destination: a redirect or a response from any host
  // other than the bound deployment is rejected.
  function destinationError(response: Response, correlationId: string): ApiError | null {
    const status = (response as { status?: number }).status;
    if (typeof status === 'number' && status >= 300 && status < 400) {
      return boundedCoreError('REDIRECT_BLOCKED', 'core attempted a redirect', correlationId);
    }
    const url = (response as { url?: string }).url;
    if (typeof url === 'string' && url.length > 0) {
      try {
        const host = new URL(url).hostname;
        if (host !== boundHost) {
          return boundedCoreError(
            'DESTINATION_INVALID',
            `response host ${host} does not match bound deployment`,
            correlationId,
          );
        }
      } catch {
        return boundedCoreError(
          'DESTINATION_INVALID',
          'response URL is not parseable',
          correlationId,
        );
      }
    }
    return null;
  }

  async function postCore(path: string, args: Record<string, unknown>, correlationId: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${config.baseUrl}/api/mutation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path, args, format: 'json' }),
        signal: controller.signal,
        redirect: 'error',
      });
      const destErr = destinationError(response, correlationId);
      if (destErr) {
        return { ok: false as const, error: destErr };
      }
      if (!response.ok) {
        return {
          ok: false as const,
          error: boundedCoreError(
            response.status === 429 ? 'RATE_LIMITED' : 'UNAVAILABLE',
            `core returned HTTP ${response.status}`,
            correlationId,
          ),
        };
      }
      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch {
        return {
          ok: false as const,
          error: boundedCoreError('MALFORMED_RESPONSE', 'core returned non-JSON', correlationId),
        };
      }
      if (!isPlainObject(parsed)) {
        return {
          ok: false as const,
          error: boundedCoreError(
            'MALFORMED_RESPONSE',
            'core returned a non-object envelope',
            correlationId,
          ),
        };
      }
      const record = parsed as Record<string, unknown>;
      if (record['status'] === 'error') {
        return { ok: false as const, error: classifyCoreErrorBody(record, correlationId) };
      }
      if (record['status'] !== 'success') {
        return {
          ok: false as const,
          error: boundedCoreError(
            'MALFORMED_RESPONSE',
            'core returned an unknown status',
            correlationId,
          ),
        };
      }
      // Convex success: the value MUST be a recognizable Core service envelope.
      const serviceEnvelope = parseServiceEnvelope(record['value']);
      if (!serviceEnvelope) {
        return {
          ok: false as const,
          error: boundedCoreError(
            'MALFORMED_RESPONSE',
            'core success did not carry a bounded service envelope',
            correlationId,
          ),
        };
      }
      // Business-level rejection inside a Convex success — this is the core
      // correction: it is NEVER reported as a transport success.
      if (!serviceEnvelope.ok || serviceEnvelope.status === 'FAIL') {
        const code = serviceEnvelope.error?.code ?? serviceEnvelope.retry.code ?? 'CORE_ERROR';
        const message = serviceEnvelope.error?.message || undefined;
        const retryable =
          serviceEnvelope.retry.retryable === true || serviceEnvelope.error?.retryable === true;
        const err = boundedCoreError(code, message, serviceEnvelope.requestId ?? correlationId);
        // The Core's own retryability wins for known retryable classes.
        return {
          ok: false as const,
          error: { ...err, retryable: retryable || err.retryable },
        };
      }
      return { ok: true as const, value: projectSuccessBody(serviceEnvelope) };
    } catch (error) {
      const aborted = (error as { name?: string } | null)?.name === 'AbortError';
      const message = (error as { message?: string } | null)?.message ?? '';
      // A fetch redirect:'error' rejection surfaces as a TypeError mentioning
      // redirect; map it to a bounded redirect refusal.
      if (/redirect/i.test(message)) {
        return {
          ok: false as const,
          error: boundedCoreError('REDIRECT_BLOCKED', 'core attempted a redirect', correlationId),
        };
      }
      return {
        ok: false as const,
        error: boundedCoreError(
          aborted ? 'TIMEOUT' : 'TRANSPORT_ERROR',
          aborted ? 'core request timed out' : 'core transport failure',
          correlationId,
        ),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async forward(signed: GovernedRequest, governedBody: string): Promise<TransportResult> {
      // 1. Credential reference resolution. No secret → fail closed, no request.
      let secret: string | null = null;
      try {
        secret = await config.resolveSecret();
      } catch {
        secret = null;
      }
      if (typeof secret !== 'string' || secret.length === 0) {
        return {
          ok: false,
          error: boundedCoreError(
            'CREDENTIAL_UNKNOWN',
            'credential reference unresolved',
            signed.correlationId,
          ),
          retryable: false,
        };
      }

      // 2. Local signature self-check BEFORE the request leaves the Hub. A
      //    mismatched signature is a Hub-side defect, not a Core decision.
      const { signature: suppliedSignature, ...fields } = signed;
      const expected = computeRequestSignature(fields, secret);
      if (expected !== suppliedSignature) {
        return {
          ok: false,
          error: boundedCoreError(
            'SIGNATURE_INVALID',
            'envelope signature does not match',
            signed.correlationId,
          ),
          retryable: false,
        };
      }

      // 3. Environment binding: the envelope's environment must match the
      //    transport's bound environment (no dev envelope on a prod transport).
      if (signed.environment !== config.environment) {
        return {
          ok: false,
          error: boundedCoreError(
            'ENVIRONMENT_MISMATCH',
            `envelope environment ${signed.environment} != transport environment ${config.environment}`,
            signed.correlationId,
          ),
          retryable: false,
        };
      }

      // 4. Service-identity binding: the envelope must be signed for the exact
      //    service identity this transport is configured for.
      if (signed.serviceIdentityId !== config.serviceIdentityId) {
        return {
          ok: false,
          error: boundedCoreError(
            'SERVICE_IDENTITY_MISMATCH',
            `envelope service identity does not match the configured transport identity`,
            signed.correlationId,
          ),
          retryable: false,
        };
      }

      // 5. Payload must be valid JSON and hash to the signed payloadHash.
      let payload: unknown;
      try {
        payload = JSON.parse(governedBody);
      } catch {
        return {
          ok: false,
          error: boundedCoreError(
            'MALFORMED_PAYLOAD',
            'governed body is not JSON',
            signed.correlationId,
          ),
          retryable: false,
        };
      }
      if (hashPayload(payload) !== signed.payloadHash) {
        return {
          ok: false,
          error: boundedCoreError(
            'PAYLOAD_HASH_MISMATCH',
            'governed body does not match the signed payload hash',
            signed.correlationId,
          ),
          retryable: false,
        };
      }

      // 6. Forward. The Core pipeline owns authentication, authorization,
      //    replay, rate-limit, idempotency, onboarding and audit.
      const result = await postCore(
        'service:invokeComplianceService',
        { envelope: signed, payload },
        signed.correlationId,
      );
      if (!result.ok) {
        return { ok: false, error: result.error, retryable: result.error.retryable };
      }
      return {
        ok: true,
        body: result.value,
        correlationId: signed.correlationId,
      };
    },

    async health(): Promise<TransportHealth> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const unavailable: TransportHealth = {
        status: 'UNAVAILABLE',
        killSwitchEngaged: false,
        contractVersion: null,
      };
      try {
        const response = await fetchImpl(`${config.baseUrl}/api/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            path: 'service:complianceServiceHealth',
            args: {},
            format: 'json',
          }),
          signal: controller.signal,
          redirect: 'error',
        });
        const destErr = destinationError(response, `health-${now()}`);
        if (destErr || !response.ok) return unavailable;
        let parsed: unknown;
        try {
          parsed = await response.json();
        } catch {
          return unavailable;
        }
        if (!isPlainObject(parsed) || parsed['status'] !== 'success') return unavailable;
        const value = parsed['value'];
        if (!isPlainObject(value)) return unavailable;
        // The real Core health report uses HEALTHY / DEGRADED / UNHEALTHY and
        // carries schemaVersion (not contractVersion) and no kill switch field.
        const reported = typeof value['status'] === 'string' ? value['status'] : '';
        const status: TransportHealth['status'] =
          reported === 'HEALTHY'
            ? 'AVAILABLE'
            : reported === 'DEGRADED'
              ? 'DEGRADED'
              : 'UNAVAILABLE';
        const contractVersion =
          typeof value['schemaVersion'] === 'string'
            ? (value['schemaVersion'] as string)
            : typeof value['contractVersion'] === 'string'
              ? (value['contractVersion'] as string)
              : null;
        return {
          status,
          killSwitchEngaged: false,
          contractVersion,
        };
      } catch {
        return unavailable;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
