// ARMA API Hub — Compliance Core transport adapter (Phase 9 · Chat 2).
//
// WHY THIS FILE EXISTS
// --------------------
// Earlier API Hub work (the Phase 8 worker boundary) assumed the Core exposes:
//
//     POST {coreEndpoint}/v1/governed
//     GET  {coreEndpoint}/health
//
// Those HTTP paths are NOT declared anywhere in the vendored Compliance Core
// contract tree. The authoritative Core handoff manifest
// (`contracts/compliance-core/core-handoff/handoff-manifest.json`) and the live
// service contract (`registry/service/contract.json`) declare the Core's
// invocation surface as **Convex service functions**:
//
//     service.invokeComplianceService          (governed invocation)
//     service.describeComplianceService        (describe)
//     service.getComplianceServiceContract     (contract)
//     service.complianceServiceHealth          (health)
//     service.complianceServiceReadiness       (readiness)
//     service.registerComplianceServiceContracts
//
// This module is the compatible adapter. It does NOT invent endpoints. It
// models the Core's ACTUAL declared invocation interface, and it fails closed
// when the runtime has not been given a confirmed surface.
//
// LOCKED ARCHITECTURE (never weakened):
//   FSTS products -> ARMA API Hub -> FSTS Compliance Core.
//   * The Hub transports. The Core decides.
//   * The Hub NEVER opens a Compliance Core Convex database connection. The
//     Convex service function is reached through an INJECTED invoker supplied
//     by the runtime (a Core-owned governed HTTP action / gateway).
//   * There is no default URL, no default path, and no production fallback.
//     An unconfirmed surface fails closed with DEPENDENCY_UNAVAILABLE.
//
// Transport success is NEVER a compliance verdict.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiError } from '@arma/contracts';
import type {
  ComplianceCoreTransport,
  GovernedRequest,
  TransportHealth,
  TransportResult,
} from './index.js';
import { validateGovernedEnvelope } from './index.js';

// ---------------------------------------------------------------------------
// The Core's declared invocation surface (consumed verbatim from the vendored
// Core contract — never restated by hand).
// ---------------------------------------------------------------------------
export interface CoreServiceEntrypoints {
  readonly invoke: string;
  readonly describe: string;
  readonly contract: string;
  readonly health: string;
  readonly readiness: string;
  readonly registerContracts: string;
}

interface RawCoreServiceContract {
  readonly handoffId: string;
  readonly handoffVersion: string;
  readonly contractVersion: string;
  readonly supportedApiVersions: readonly string[];
  readonly defaultApiVersion: string;
  readonly entrypoints: CoreServiceEntrypoints;
  readonly counts: {
    readonly operations: number;
    readonly scopes: number;
    readonly governedActions: number;
    readonly failureCodes: number;
    readonly mandatedFailureCodes: number;
  };
}

export const CORE_SERVICE_CONTRACT_RELATIVE_PATH = 'registry/service/contract.json';

export interface CoreServiceContract {
  readonly handoffId: string;
  readonly handoffVersion: string;
  readonly contractVersion: string;
  readonly supportedApiVersions: readonly string[];
  readonly defaultApiVersion: string;
  readonly entrypoints: CoreServiceEntrypoints;
  readonly counts: RawCoreServiceContract['counts'];
}

/** Load the authoritative Core service contract from the vendored Core tree. */
export function loadCoreServiceContract(dir: string): CoreServiceContract {
  const raw = JSON.parse(
    readFileSync(join(dir, CORE_SERVICE_CONTRACT_RELATIVE_PATH), 'utf8'),
  ) as RawCoreServiceContract;
  return Object.freeze({
    handoffId: raw.handoffId,
    handoffVersion: raw.handoffVersion,
    contractVersion: raw.contractVersion,
    supportedApiVersions: Object.freeze([...raw.supportedApiVersions]),
    defaultApiVersion: raw.defaultApiVersion,
    entrypoints: Object.freeze({ ...raw.entrypoints }),
    counts: Object.freeze({ ...raw.counts }),
  });
}

// ---------------------------------------------------------------------------
// Surface declaration detection — does the Core contract declare an HTTP
// surface? (It does not today. We detect rather than assume.)
// ---------------------------------------------------------------------------
export interface CoreSurfaceDeclaration {
  readonly invocationSurface: 'CONVEX_SERVICE_FUNCTION';
  readonly httpEndpointsDeclared: boolean;
  readonly declaredHttpPaths: readonly string[];
  readonly entrypoints: CoreServiceEntrypoints;
}

const HTTP_PATH_PATTERN = /(^|\s)\/[A-Za-z0-9._\-/]+/;

/**
 * Inspect the vendored Core contract for any declared HTTP endpoint path.
 *
 * The contract declares Convex service function identifiers (`service.foo`),
 * not URL paths. This function returns `httpEndpointsDeclared: false` unless a
 * path-like token is actually present in the contract. It never assumes.
 */
export function detectCoreSurfaceDeclaration(dir: string): CoreSurfaceDeclaration {
  const contract = loadCoreServiceContract(dir);
  const paths = new Set<string>();
  for (const value of Object.values(contract.entrypoints)) {
    if (typeof value === 'string' && HTTP_PATH_PATTERN.test(value)) paths.add(value);
  }
  return Object.freeze({
    invocationSurface: 'CONVEX_SERVICE_FUNCTION' as const,
    httpEndpointsDeclared: paths.size > 0,
    declaredHttpPaths: Object.freeze([...paths].sort()),
    entrypoints: contract.entrypoints,
  });
}

// ---------------------------------------------------------------------------
// Endpoint contract — the runtime-supplied, owner-confirmed surface.
// ---------------------------------------------------------------------------
export type CoreSurfaceKind = 'CONVEX_SERVICE_FUNCTION' | 'HTTP_GATEWAY';

export interface CoreEndpointContract {
  /** Which surface the Core owner has confirmed for this environment. */
  readonly surface: CoreSurfaceKind;
  /**
   * `true` ONLY when the Core owner has confirmed this surface out-of-band.
   * An unconfirmed contract fails closed — the adapter never guesses.
   */
  readonly confirmed: boolean;
  /** Absolute base URL of the Core governed boundary (no trailing slash). */
  readonly baseUrl: string;
  /**
   * HTTP path of the governed invocation endpoint. REQUIRED for HTTP_GATEWAY.
   * There is NO default. `/v1/governed` is NOT assumed.
   */
  readonly invokePath?: string;
  /** HTTP path of the health endpoint. REQUIRED for HTTP_GATEWAY. No default. */
  readonly healthPath?: string;
  /** HTTP path of the readiness endpoint. REQUIRED for HTTP_GATEWAY. */
  readonly readinessPath?: string;
  /** Core contract version the endpoint serves. Must be in the supported set. */
  readonly contractVersion: string;
  /** Governed API version the endpoint serves. Must be in the supported set. */
  readonly apiVersion: string;
  /** Service identity the Hub presents to the Core. */
  readonly serviceIdentityId: string;
  /** Credential REFERENCE (a name). Never secret material. */
  readonly credentialReference: string;
}

export class CoreEndpointContractError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CoreEndpointContractError';
    this.code = code;
  }
}

const SUPPORTED_CORE_CONTRACT_VERSIONS = Object.freeze(['1.0.0'] as const);
const SUPPORTED_CORE_API_VERSIONS = Object.freeze(['v1'] as const);

function isAbsoluteHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Fail-closed validation of the runtime endpoint contract.
 *
 * This is the gate that prevents the API Hub from ever calling an invented
 * endpoint. If the Core owner has not confirmed the surface, or an HTTP surface
 * is claimed without explicit paths, construction fails.
 */
export function assertCoreEndpointContract(contract: CoreEndpointContract): void {
  if (!contract.confirmed) {
    throw new CoreEndpointContractError(
      'CORE_ENDPOINT_UNCONFIRMED',
      'Compliance Core endpoint contract is not confirmed by the Core owner; refusing to guess an endpoint',
    );
  }
  if (!isAbsoluteHttpUrl(contract.baseUrl)) {
    throw new CoreEndpointContractError(
      'CORE_ENDPOINT_INVALID',
      'Compliance Core baseUrl must be an absolute http(s) URL',
    );
  }
  if (!SUPPORTED_CORE_CONTRACT_VERSIONS.includes(contract.contractVersion as never)) {
    throw new CoreEndpointContractError(
      'CORE_CONTRACT_VERSION_UNSUPPORTED',
      `Compliance Core contract version ${contract.contractVersion} is not supported`,
    );
  }
  if (!SUPPORTED_CORE_API_VERSIONS.includes(contract.apiVersion as never)) {
    throw new CoreEndpointContractError(
      'CORE_API_VERSION_UNSUPPORTED',
      `Compliance Core API version ${contract.apiVersion} is not supported`,
    );
  }
  if (contract.serviceIdentityId.trim().length === 0) {
    throw new CoreEndpointContractError(
      'CORE_SERVICE_IDENTITY_MISSING',
      'Compliance Core service identity is required',
    );
  }
  if (contract.credentialReference.trim().length === 0) {
    throw new CoreEndpointContractError(
      'CORE_CREDENTIAL_REFERENCE_MISSING',
      'Compliance Core credential reference is required',
    );
  }
  if (contract.surface === 'HTTP_GATEWAY') {
    for (const [name, value] of [
      ['invokePath', contract.invokePath],
      ['healthPath', contract.healthPath],
      ['readinessPath', contract.readinessPath],
    ] as const) {
      if (typeof value !== 'string' || !value.startsWith('/')) {
        throw new CoreEndpointContractError(
          'CORE_ENDPOINT_PATH_MISSING',
          `HTTP_GATEWAY surface requires an explicit ${name} beginning with "/" (no default path is assumed)`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The injected invoker seam — the ONLY way the Hub reaches the Core.
// ---------------------------------------------------------------------------
export interface CoreInvocationBase {
  /** The Core's declared entrypoint identifier, e.g. `service.invokeComplianceService`. */
  readonly entrypoint: string;
  /** Service identity the Hub presents. */
  readonly serviceIdentityId: string;
  /** Credential reference (a name) the Core resolves out-of-band. */
  readonly credentialReference: string;
  /** Correlation id for audit linkage. */
  readonly correlationId: string;
  /** Request id for replay/idempotency linkage. */
  readonly requestId: string;
}

export interface CoreInvokeRequest extends CoreInvocationBase {
  readonly kind: 'invoke';
  /** The signed governed envelope. */
  readonly signed: GovernedRequest;
  /** The governed request body (already canonicalized by the caller). */
  readonly governedBody: string;
}

export interface CoreProbeRequest extends CoreInvocationBase {
  readonly kind: 'health' | 'readiness';
}

export type CoreInvocationRequest = CoreInvokeRequest | CoreProbeRequest;

export type CoreInvocationOutcome =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly code: string; readonly httpStatus?: number };

/**
 * The single egress seam to the Core. Supplied by the runtime (Chat 1's worker).
 * It MUST NOT open a Convex database connection; it calls the Core's governed
 * service function through an approved HTTP surface.
 */
export type CoreServiceInvoker = (request: CoreInvocationRequest) => Promise<CoreInvocationOutcome>;

// ---------------------------------------------------------------------------
// The compatible transport.
// ---------------------------------------------------------------------------
export interface CoreServiceTransportConfig {
  readonly endpoint: CoreEndpointContract;
  readonly invoker: CoreServiceInvoker;
  readonly entrypoints: CoreServiceEntrypoints;
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const API_ERROR_SCHEMA_VERSION = '1.0.0';

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => never): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        onTimeout();
      } catch (err) {
        reject(err);
      }
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function boundedFailure(
  code: string,
  errorClass: ApiError['errorClass'],
  requestId: string,
  retryable: boolean,
  message: string,
): TransportResult {
  const error: ApiError = {
    schemaVersion: API_ERROR_SCHEMA_VERSION,
    error: code,
    errorClass,
    message,
    requestId,
    retryable,
  };
  return { ok: false, retryable, error };
}

/**
 * Build the transport-only Compliance Core adapter against the Core's ACTUAL
 * declared invocation interface (Convex service functions).
 *
 * Fail-closed behaviour:
 *   * an unconfirmed endpoint contract throws at construction;
 *   * an envelope that fails local structural validation is never forwarded;
 *   * a timeout is AMBIGUOUS (never blindly retried);
 *   * an unknown failure code collapses to a bounded transport failure.
 */
export function createCoreServiceTransport(
  config: CoreServiceTransportConfig,
): ComplianceCoreTransport {
  assertCoreEndpointContract(config.endpoint);
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async forward(signed: GovernedRequest, governedBody: string): Promise<TransportResult> {
      const structural = validateGovernedEnvelope(signed);
      if (!structural.ok) {
        return boundedFailure(
          'VALIDATION_FAILED',
          'INPUT',
          signed.requestId,
          false,
          'Governed envelope failed local structural validation; not forwarded',
        );
      }
      if (signed.serviceIdentityId !== config.endpoint.serviceIdentityId) {
        return boundedFailure(
          'AUTHENTICATION_FAILED',
          'AUTHENTICATION',
          signed.requestId,
          false,
          'Governed envelope service identity does not match the confirmed Core endpoint identity',
        );
      }
      try {
        const outcome = await withTimeout(
          config.invoker({
            kind: 'invoke',
            entrypoint: config.entrypoints.invoke,
            signed,
            governedBody,
            serviceIdentityId: config.endpoint.serviceIdentityId,
            credentialReference: config.endpoint.credentialReference,
            correlationId: signed.correlationId,
            requestId: signed.requestId,
          }),
          timeoutMs,
          () => {
            throw new Error('CORE_TIMEOUT');
          },
        );
        if (outcome.ok) {
          return { ok: true, body: outcome.body, correlationId: signed.correlationId };
        }
        const status = outcome.httpStatus ?? 0;
        const retryable = status === 429 || status >= 500;
        return boundedFailure(
          outcome.code,
          'DOWNSTREAM',
          signed.requestId,
          retryable,
          `Compliance Core returned a bounded failure (${outcome.code})`,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message === 'CORE_TIMEOUT') {
          // The remote may have accepted the request. Never blindly retry.
          return boundedFailure(
            'CORE_TIMEOUT',
            'TRANSPORT',
            signed.requestId,
            false,
            'Compliance Core invocation timed out (outcome ambiguous)',
          );
        }
        return boundedFailure(
          'DEPENDENCY_UNAVAILABLE',
          'UNAVAILABLE',
          signed.requestId,
          true,
          'Compliance Core invocation failed before a bounded outcome was received',
        );
      }
    },

    async health(): Promise<TransportHealth> {
      try {
        const outcome = await withTimeout(
          config.invoker({
            kind: 'health',
            entrypoint: config.entrypoints.health,
            serviceIdentityId: config.endpoint.serviceIdentityId,
            credentialReference: config.endpoint.credentialReference,
            correlationId: 'health-probe',
            requestId: 'health-probe',
          }),
          timeoutMs,
          () => {
            throw new Error('CORE_TIMEOUT');
          },
        );
        if (!outcome.ok) {
          return { status: 'UNAVAILABLE', killSwitchEngaged: true, contractVersion: null };
        }
        return {
          status: 'AVAILABLE',
          killSwitchEngaged: false,
          contractVersion: config.endpoint.contractVersion,
        };
      } catch {
        return { status: 'UNAVAILABLE', killSwitchEngaged: true, contractVersion: null };
      }
    },
  };
}

/**
 * A transport that is permanently unavailable because no Core endpoint contract
 * has been confirmed. This is the DEFAULT when the runtime has no confirmed
 * surface. It never guesses an endpoint and never fabricates success.
 */
export function createUnconfirmedCoreTransport(reason: string): ComplianceCoreTransport {
  const failure = (requestId: string): TransportResult =>
    boundedFailure(
      'DEPENDENCY_UNAVAILABLE',
      'UNAVAILABLE',
      requestId,
      false,
      `Compliance Core endpoint contract unconfirmed: ${reason}`,
    );
  return {
    async forward(signed: GovernedRequest): Promise<TransportResult> {
      return failure(signed.requestId);
    },
    async health(): Promise<TransportHealth> {
      return { status: 'UNAVAILABLE', killSwitchEngaged: true, contractVersion: null };
    },
  };
}
