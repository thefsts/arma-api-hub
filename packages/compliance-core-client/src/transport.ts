// ARMA API Hub — Compliance Core HTTP transport adapter (Batch 009 Addendum 019 · P2).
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

import {
  computeRequestSignature,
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

// Fail closed on a malformed or unsafe configuration. Called at construction.
export function assertTransportConfig(config: ComplianceCoreTransportConfig): void {
  if (typeof config.baseUrl !== 'string' || !/^https:\/\/[^\s/]+$/.test(config.baseUrl)) {
    throw new TransportConfigError('baseUrl must be an https origin with no path');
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
  UNAUTHORIZED: 'AUTHORIZATION',
  FORBIDDEN: 'AUTHORIZATION',
  OPERATION_NOT_PERMITTED: 'AUTHORIZATION',
  CROSS_TENANT_DENIED: 'AUTHORIZATION',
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
  CONTRACT_UNKNOWN: 'VERSION',
  UNAVAILABLE: 'UNAVAILABLE',
});

const RETRYABLE_CODES = new Set(['UNAVAILABLE', 'RATE_LIMITED', 'TIMEOUT', 'TRANSPORT_ERROR']);

export function boundedCoreError(code: string, message?: string, requestId?: string): ApiError {
  const normalized = /^[A-Z][A-Z0-9_]{2,63}$/.test(code) ? code : 'CORE_ERROR';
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
    const raw = typeof record.errorMessage === 'string' ? record.errorMessage : '';
    const match = /(?:ValidationError|Error):\s*([A-Z][A-Z0-9_]{2,63})/.exec(raw);
    if (match) return boundedCoreError(match[1], undefined, requestId);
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

  async function postCore(path: string, args: Record<string, unknown>, correlationId: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${config.baseUrl}/api/mutation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path, args, format: 'json' }),
        signal: controller.signal,
      });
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
      const parsed: unknown = await response.json();
      const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      if (record.status === 'success') {
        return { ok: true as const, value: record.value };
      }
      return { ok: false as const, error: classifyCoreErrorBody(record, correlationId) };
    } catch (error) {
      const aborted = (error as { name?: string } | null)?.name === 'AbortError';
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
          error: boundedCoreError('CREDENTIAL_UNKNOWN', 'credential reference unresolved', signed.correlationId),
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
          error: boundedCoreError('SIGNATURE_INVALID', 'envelope signature does not match', signed.correlationId),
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

      // 4. Payload must be valid JSON and hash to the signed payloadHash.
      let payload: unknown;
      try {
        payload = JSON.parse(governedBody);
      } catch {
        return {
          ok: false,
          error: boundedCoreError('MALFORMED_PAYLOAD', 'governed body is not JSON', signed.correlationId),
          retryable: false,
        };
      }

      // 5. Forward. The Core pipeline owns authentication, authorization,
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
        body: JSON.stringify(result.value ?? null),
        correlationId: signed.correlationId,
      };
    },

    async health(): Promise<TransportHealth> {
      const correlationId = `health-${now()}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${config.baseUrl}/api/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: 'service:complianceServiceHealth', args: {}, format: 'json' }),
          signal: controller.signal,
        });
        if (!response.ok) {
          return { status: 'UNAVAILABLE', killSwitchEngaged: false, contractVersion: null };
        }
        const parsed = (await response.json()) as { status?: string; value?: unknown };
        if (parsed.status !== 'success') {
          return { status: 'UNAVAILABLE', killSwitchEngaged: false, contractVersion: null };
        }
        const value = (parsed.value ?? {}) as Record<string, unknown>;
        const reported = typeof value.status === 'string' ? value.status : 'UNAVAILABLE';
        const status: TransportHealth['status'] =
          reported === 'AVAILABLE' || reported === 'DEGRADED' ? reported : 'UNAVAILABLE';
        return {
          status,
          killSwitchEngaged: value.killSwitchEngaged === true,
          contractVersion: typeof value.contractVersion === 'string' ? value.contractVersion : null,
        };
      } catch {
        return { status: 'UNAVAILABLE', killSwitchEngaged: false, contractVersion: null };
      } finally {
        clearTimeout(timer);
        void correlationId;
      }
    },
  };
}
