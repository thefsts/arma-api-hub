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
// TRANSPORT SUCCESS IS NEVER A COMPLIANCE VERDICT, AND ACCEPTANCE IS NEVER
// COMPLETED EXECUTION. A verified receipt with status ACCEPTED means the Core
// accepted the governed request for processing; it does NOT mean the request
// completed, and it is NOT a compliance decision. The Compliance Core owns
// compliance authority and state.
//
// PM-CONFIRMED CORRECTIONS (Phase 9 P0, issue #11)
// ------------------------------------------------
//   1. Explicit environment binding on the Core endpoint contract.
//   2. Preserve AMBIGUOUS and HELD delivery outcomes (in ApiError.context).
//   3. Never blindly retry uncertain downstream execution (5xx/timeout => AMBIGUOUS).
//   4. Validate actual response and receipt identity.
//   5. Verify signature, request binding, correlation and body hash.
//   6. Distinguish acceptance from completed execution.
//   7. Reject malformed successful responses.
//   8. Validate health, readiness, version and kill-switch state.
//   9. Prevent unapproved endpoint redirects (HTTP_GATEWAY surface).
//  10. Product-to-Hub transport is distinct from Hub-to-Core transport.

import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signedReceiptSchema } from '@arma/contracts';
import type { ApiError, SignedReceipt } from '@arma/contracts';
import type {
  ComplianceCoreTransport,
  GovernedRequest,
  TransportHealth,
  TransportResult,
} from './index.js';
import { canonicalize, hmacSha256Hex, sha256Hex, validateGovernedEnvelope } from './index.js';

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

/** Environments a Core endpoint contract may bind to (mirrors the SDK set). */
export const CORE_ENVIRONMENTS = Object.freeze(['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'] as const);
export type CoreEnvironment = (typeof CORE_ENVIRONMENTS)[number];

export interface CoreEndpointContract {
  /** Which surface the Core owner has confirmed for this environment. */
  readonly surface: CoreSurfaceKind;
  /**
   * `true` ONLY when the Core owner has confirmed this surface out-of-band.
   * An unconfirmed contract fails closed — the adapter never guesses.
   */
  readonly confirmed: boolean;
  /**
   * The single environment this endpoint serves. PM finding #1: explicit
   * environment binding. A governed envelope whose environment differs is
   * rejected BEFORE any byte reaches the Core.
   */
  readonly environment: CoreEnvironment;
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

// A credential REFERENCE is an opaque name. This pattern rejects PEM blocks,
// raw hex/base64 blobs with whitespace, and anything that looks like secret
// material. The reference is resolved out-of-band; it is never the secret.
const CREDENTIAL_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/;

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
  if (!(CORE_ENVIRONMENTS as readonly string[]).includes(contract.environment)) {
    throw new CoreEndpointContractError(
      'CORE_ENVIRONMENT_INVALID',
      `Compliance Core endpoint environment ${String(contract.environment)} is not a known environment`,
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
  if (!CREDENTIAL_REFERENCE_PATTERN.test(contract.credentialReference)) {
    throw new CoreEndpointContractError(
      'CORE_CREDENTIAL_REFERENCE_INVALID',
      'Compliance Core credential reference must be an opaque reference name, not secret material',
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
// Signed receipt verification (shared by the Hub->Core and Product->Hub
// transports). A successful transport outcome is ONLY trustworthy when it is a
// signed receipt that binds the exact request, correlation, and body bytes.
// ---------------------------------------------------------------------------
export const RECEIPT_SCHEMA_VERSION = '1.0.0';
export const RECEIPT_DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;
export const RECEIPT_FUTURE_SKEW_MS = 30 * 1000;

/** Acceptance is NOT completed execution. */
export const RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION = true as const;

export interface ReceiptVerificationConfig {
  /** Expected issuer service identity of the signed receipt. */
  readonly expectedIssuer: string;
  /** Shared verification secret (resolved out-of-band; never persisted). */
  readonly secret: string;
  /** Optional expected keyId for key pinning / rotation. */
  readonly expectedKeyId?: string;
  /** Optional clock. Defaults to Date.now. */
  readonly now?: () => number;
  /** Optional max age (ms) for acceptedAt. Defaults to 5 minutes. */
  readonly maxAgeMs?: number;
}

export interface ReceiptBinding {
  /** The request id the receipt must acknowledge (subjectId). */
  readonly expectedRequestId: string;
  /** The correlation id the receipt must echo. */
  readonly expectedCorrelationId: string;
  /** SHA-256 of the exact body bytes the receiver received. */
  readonly expectedBodyHash: string;
}

export type ReceiptVerificationFailureReason =
  | 'RECEIPT_MALFORMED'
  | 'RECEIPT_ISSUER_UNTRUSTED'
  | 'RECEIPT_KEY_UNTRUSTED'
  | 'RECEIPT_REQUEST_BINDING_MISMATCH'
  | 'RECEIPT_CORRELATION_MISMATCH'
  | 'RECEIPT_BODY_HASH_MISMATCH'
  | 'RECEIPT_HASH_MISMATCH'
  | 'RECEIPT_SIGNATURE_INVALID'
  | 'RECEIPT_STATUS_INCONSISTENT'
  | 'RECEIPT_STALE';

export type ReceiptVerificationResult =
  | { readonly ok: true; readonly receipt: SignedReceipt }
  | {
      readonly ok: false;
      readonly code: 'VALIDATION_FAILED' | 'INTEGRITY_FAILED' | 'STALE_REQUEST';
      readonly reason: ReceiptVerificationFailureReason;
    };

function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

/** Strip the signature + receiptHash so the canonical body can be hashed. */
function receiptBodyForHash(receipt: SignedReceipt): Record<string, unknown> {
  const { signature: _signature, receiptHash: _receiptHash, ...body } = receipt;
  return body as Record<string, unknown>;
}

/** SHA-256 of the canonical receipt body (what is signed). */
export function computeReceiptHash(receipt: SignedReceipt): string {
  return sha256Hex(canonicalize(receiptBodyForHash(receipt)));
}

export interface BuildSignedReceiptInput {
  readonly receiptId: string;
  readonly subjectId: string;
  readonly subjectType?: SignedReceipt['subjectType'];
  readonly status: SignedReceipt['status'];
  readonly accepted: boolean;
  readonly receivedBodyHash: string;
  readonly acceptedAt: string;
  readonly issuer: string;
  readonly keyId: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly reasonCode?: string;
  readonly schemaVersion?: string;
  readonly secret: string;
}

/**
 * Build a signed receipt. Used by tests and versioned fixtures so consumers get
 * a deterministic, verifiable acknowledgement shape.
 */
export function buildSignedReceipt(input: BuildSignedReceiptInput): SignedReceipt {
  const body = {
    schemaVersion: input.schemaVersion ?? RECEIPT_SCHEMA_VERSION,
    receiptId: input.receiptId,
    subjectId: input.subjectId,
    subjectType: input.subjectType ?? 'SERVICE_REQUEST',
    status: input.status,
    accepted: input.accepted,
    receivedBodyHash: input.receivedBodyHash,
    acceptedAt: input.acceptedAt,
    issuer: input.issuer,
    correlation: input.causationId
      ? { correlationId: input.correlationId, causationId: input.causationId }
      : { correlationId: input.correlationId },
    ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
  };
  const receiptHash = sha256Hex(canonicalize(body));
  const signatureValue = hmacSha256Hex(input.secret, receiptHash);
  return {
    ...body,
    receiptHash,
    signature: { algorithm: 'HMAC-SHA256', keyId: input.keyId, value: signatureValue },
  } as SignedReceipt;
}

/**
 * Verify a signed receipt against the request it acknowledges.
 *
 * Fails closed on: malformed JSON/schema, untrusted issuer/key, request-binding
 * mismatch, correlation mismatch, body-hash mismatch, receipt-hash mismatch,
 * invalid signature, inconsistent status/accepted, and stale/future receipts.
 */
export function verifySignedReceipt(
  rawBody: string,
  binding: ReceiptBinding,
  config: ReceiptVerificationConfig,
): ReceiptVerificationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, code: 'VALIDATION_FAILED', reason: 'RECEIPT_MALFORMED' };
  }
  const schemaResult = signedReceiptSchema.safeParse(parsed);
  if (!schemaResult.success) {
    return { ok: false, code: 'VALIDATION_FAILED', reason: 'RECEIPT_MALFORMED' };
  }
  const receipt = schemaResult.data;

  if (receipt.issuer !== config.expectedIssuer) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_ISSUER_UNTRUSTED' };
  }
  if (config.expectedKeyId !== undefined && receipt.signature.keyId !== config.expectedKeyId) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_KEY_UNTRUSTED' };
  }
  if (
    receipt.subjectType !== 'SERVICE_REQUEST' ||
    receipt.subjectId !== binding.expectedRequestId
  ) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_REQUEST_BINDING_MISMATCH' };
  }
  if (receipt.correlation.correlationId !== binding.expectedCorrelationId) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_CORRELATION_MISMATCH' };
  }
  if (receipt.receivedBodyHash !== binding.expectedBodyHash) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_BODY_HASH_MISMATCH' };
  }

  const statusConsistent =
    (receipt.status === 'ACCEPTED' && receipt.accepted === true) ||
    (receipt.status === 'DUPLICATE' && receipt.accepted === true) ||
    ((receipt.status === 'REJECTED' || receipt.status === 'DEAD_LETTERED') &&
      receipt.accepted === false);
  if (!statusConsistent) {
    return { ok: false, code: 'VALIDATION_FAILED', reason: 'RECEIPT_STATUS_INCONSISTENT' };
  }

  const expectedHash = computeReceiptHash(receipt);
  if (!timingSafeEqualHex(expectedHash, receipt.receiptHash)) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_HASH_MISMATCH' };
  }

  if (receipt.signature.algorithm !== 'HMAC-SHA256') {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_SIGNATURE_INVALID' };
  }
  const expectedSignature = hmacSha256Hex(config.secret, receipt.receiptHash);
  if (!timingSafeEqualHex(expectedSignature, receipt.signature.value)) {
    return { ok: false, code: 'INTEGRITY_FAILED', reason: 'RECEIPT_SIGNATURE_INVALID' };
  }

  const now = config.now ? config.now() : Date.now();
  const acceptedAt = Number(receipt.acceptedAt);
  if (!Number.isFinite(acceptedAt)) {
    return { ok: false, code: 'VALIDATION_FAILED', reason: 'RECEIPT_MALFORMED' };
  }
  const maxAgeMs = config.maxAgeMs ?? RECEIPT_DEFAULT_MAX_AGE_MS;
  if (acceptedAt - now > RECEIPT_FUTURE_SKEW_MS || now - acceptedAt > maxAgeMs) {
    return { ok: false, code: 'STALE_REQUEST', reason: 'RECEIPT_STALE' };
  }

  return { ok: true, receipt };
}

// ---------------------------------------------------------------------------
// Delivery disposition — preserved in the bounded ApiError.context so an
// AMBIGUOUS or HELD outcome is never flattened into a blind retry.
// ---------------------------------------------------------------------------
export type DeliveryDisposition = 'CLEAN_RETRYABLE' | 'AMBIGUOUS' | 'TERMINAL' | 'HELD';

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
  /**
   * Receipt verification material. REQUIRED: a successful outcome that cannot
   * be verified as a signed receipt bound to the request is rejected.
   */
  readonly receiptVerification: ReceiptVerificationConfig;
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
  disposition?: DeliveryDisposition,
  extraContext?: Record<string, string | number | boolean | null>,
): TransportResult {
  const context: Record<string, string | number | boolean | null> = {
    ...(disposition ? { disposition } : {}),
    ...(extraContext ?? {}),
  };
  const error: ApiError = {
    schemaVersion: API_ERROR_SCHEMA_VERSION,
    error: code,
    errorClass,
    message,
    requestId,
    retryable,
    ...(Object.keys(context).length > 0 ? { context } : {}),
  };
  return { ok: false, retryable, error };
}

interface ParsedProbe {
  readonly parsed: boolean;
  readonly status: string | null;
  readonly killSwitchEngaged: boolean;
  readonly contractVersion: string | null;
}

function parseProbeBody(body: string): ParsedProbe {
  try {
    const obj = JSON.parse(body) as unknown;
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      return { parsed: false, status: null, killSwitchEngaged: false, contractVersion: null };
    }
    const record = obj as Record<string, unknown>;
    return {
      parsed: true,
      status: typeof record['status'] === 'string' ? record['status'] : null,
      killSwitchEngaged: record['killSwitchEngaged'] === true,
      contractVersion:
        typeof record['contractVersion'] === 'string' ? record['contractVersion'] : null,
    };
  } catch {
    return { parsed: false, status: null, killSwitchEngaged: false, contractVersion: null };
  }
}

/**
 * Build the transport-only Compliance Core adapter against the Core's ACTUAL
 * declared invocation interface (Convex service functions).
 *
 * Fail-closed behaviour:
 *   * an unconfirmed endpoint contract throws at construction;
 *   * an envelope that fails local structural validation is never forwarded;
 *   * a cross-environment or cross-version envelope is rejected locally;
 *   * a timeout or thrown invoker is AMBIGUOUS (never blindly retried);
 *   * a successful outcome MUST be a signed receipt bound to the request;
 *   * an unknown failure code collapses to a bounded transport failure.
 */
export function createCoreServiceTransport(
  config: CoreServiceTransportConfig,
): ComplianceCoreTransport {
  assertCoreEndpointContract(config.endpoint);
  if (
    !config.receiptVerification ||
    config.receiptVerification.expectedIssuer.trim().length === 0 ||
    config.receiptVerification.secret.length === 0
  ) {
    throw new CoreEndpointContractError(
      'CORE_RECEIPT_VERIFICATION_MISSING',
      'Compliance Core transport requires receipt verification material (expected issuer + secret)',
    );
  }
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const verification = config.receiptVerification;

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
          'TERMINAL',
        );
      }
      if (signed.serviceIdentityId !== config.endpoint.serviceIdentityId) {
        return boundedFailure(
          'AUTHENTICATION_FAILED',
          'AUTHENTICATION',
          signed.requestId,
          false,
          'Governed envelope service identity does not match the confirmed Core endpoint identity',
          'TERMINAL',
        );
      }
      if (signed.environment !== config.endpoint.environment) {
        return boundedFailure(
          'ENVIRONMENT_DENIED',
          'AUTHORIZATION',
          signed.requestId,
          false,
          'Governed envelope environment does not match the confirmed Core endpoint environment',
          'TERMINAL',
        );
      }
      if (signed.apiVersion !== config.endpoint.apiVersion) {
        return boundedFailure(
          'UNSUPPORTED_VERSION',
          'VERSION',
          signed.requestId,
          false,
          'Governed envelope apiVersion is not compatible with the confirmed Core endpoint',
          'TERMINAL',
        );
      }

      let outcome: CoreInvocationOutcome;
      try {
        outcome = await withTimeout(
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
            'AMBIGUOUS',
            { cause: 'TIMEOUT' },
          );
        }
        return boundedFailure(
          'DEPENDENCY_UNAVAILABLE',
          'UNAVAILABLE',
          signed.requestId,
          false,
          'Compliance Core invocation failed before a bounded outcome was received (outcome ambiguous)',
          'AMBIGUOUS',
          { cause: 'INVOKER_THREW' },
        );
      }

      if (!outcome.ok) {
        const status = outcome.httpStatus ?? 0;
        // 429 is a clean, unexecuted retry. 5xx is uncertain execution and is
        // preserved as AMBIGUOUS (never blindly retried). 4xx is terminal.
        let disposition: DeliveryDisposition;
        let retryable: boolean;
        if (status === 429) {
          disposition = 'CLEAN_RETRYABLE';
          retryable = true;
        } else if (status >= 500) {
          disposition = 'AMBIGUOUS';
          retryable = false;
        } else if (status >= 400) {
          disposition = 'TERMINAL';
          retryable = false;
        } else {
          disposition = 'AMBIGUOUS';
          retryable = false;
        }
        return boundedFailure(
          outcome.code,
          'DOWNSTREAM',
          signed.requestId,
          retryable,
          `Compliance Core returned a bounded failure (${outcome.code})`,
          disposition,
          { httpStatus: status },
        );
      }

      // A successful outcome MUST be a verifiable signed receipt bound to the
      // exact request, correlation and body bytes. Otherwise it is rejected.
      const verificationResult = verifySignedReceipt(
        outcome.body,
        {
          expectedRequestId: signed.requestId,
          expectedCorrelationId: signed.correlationId,
          expectedBodyHash: sha256Hex(governedBody),
        },
        verification,
      );
      if (!verificationResult.ok) {
        return boundedFailure(
          verificationResult.code,
          'DOWNSTREAM',
          signed.requestId,
          false,
          'Compliance Core returned a successful outcome that failed receipt verification',
          'AMBIGUOUS',
          { reason: verificationResult.reason },
        );
      }

      const receipt = verificationResult.receipt;
      if (receipt.status === 'REJECTED' || receipt.status === 'DEAD_LETTERED') {
        return boundedFailure(
          receipt.reasonCode ?? 'VALIDATION_FAILED',
          'DOWNSTREAM',
          signed.requestId,
          false,
          `Compliance Core rejected the governed request (${receipt.status})`,
          'TERMINAL',
          { receiptId: receipt.receiptId, receiptStatus: receipt.status },
        );
      }

      // ACCEPTED or DUPLICATE: the Core accepted the request for processing.
      // This is acceptance, NOT completed execution and NOT a compliance verdict.
      return {
        ok: true,
        body: outcome.body,
        correlationId: signed.correlationId,
      };
    },

    async health(): Promise<TransportHealth> {
      try {
        const healthOutcome = await withTimeout(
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
        if (!healthOutcome.ok) {
          return { status: 'UNAVAILABLE', killSwitchEngaged: true, contractVersion: null };
        }
        const health = parseProbeBody(healthOutcome.body);
        if (!health.parsed) {
          return { status: 'UNAVAILABLE', killSwitchEngaged: false, contractVersion: null };
        }
        if (
          health.contractVersion !== null &&
          health.contractVersion !== config.endpoint.contractVersion
        ) {
          return {
            status: 'UNAVAILABLE',
            killSwitchEngaged: health.killSwitchEngaged,
            contractVersion: null,
          };
        }
        let status: TransportHealth['status'];
        if (health.status === 'HEALTHY' || health.status === 'AVAILABLE') {
          status = 'AVAILABLE';
        } else if (health.status === 'DEGRADED') {
          status = 'DEGRADED';
        } else {
          return {
            status: 'UNAVAILABLE',
            killSwitchEngaged: health.killSwitchEngaged,
            contractVersion: null,
          };
        }

        // Probe readiness as well. READY != CERTIFIED; readiness is operational.
        let readinessOutcome: CoreInvocationOutcome;
        try {
          readinessOutcome = await withTimeout(
            config.invoker({
              kind: 'readiness',
              entrypoint: config.entrypoints.readiness,
              serviceIdentityId: config.endpoint.serviceIdentityId,
              credentialReference: config.endpoint.credentialReference,
              correlationId: 'readiness-probe',
              requestId: 'readiness-probe',
            }),
            timeoutMs,
            () => {
              throw new Error('CORE_TIMEOUT');
            },
          );
        } catch {
          return {
            status: 'DEGRADED',
            killSwitchEngaged: health.killSwitchEngaged,
            contractVersion: config.endpoint.contractVersion,
          };
        }
        if (!readinessOutcome.ok) {
          return {
            status: 'DEGRADED',
            killSwitchEngaged: health.killSwitchEngaged,
            contractVersion: config.endpoint.contractVersion,
          };
        }
        const readiness = parseProbeBody(readinessOutcome.body);
        const killSwitchEngaged = health.killSwitchEngaged || readiness.killSwitchEngaged;
        if (
          readiness.contractVersion !== null &&
          readiness.contractVersion !== config.endpoint.contractVersion
        ) {
          return { status: 'UNAVAILABLE', killSwitchEngaged, contractVersion: null };
        }
        if (
          readiness.status === 'NOT_READY' ||
          readiness.status === 'UNHEALTHY' ||
          readiness.status === 'UNAVAILABLE'
        ) {
          return { status: 'UNAVAILABLE', killSwitchEngaged, contractVersion: null };
        }
        if (
          !readiness.parsed ||
          (readiness.status !== 'READY' && readiness.status !== 'AVAILABLE')
        ) {
          return {
            status: 'DEGRADED',
            killSwitchEngaged,
            contractVersion: config.endpoint.contractVersion,
          };
        }
        return {
          status,
          killSwitchEngaged,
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
      'TERMINAL',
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

// Re-export the hash primitives used to build receipts so consumers (and the
// Product->Hub adapter) can produce matching fixtures without importing
// node:crypto directly.
export { sha256Hex as receiptBodyHash };
export function receiptSignatureFor(receiptHash: string, secret: string): string {
  return hmacSha256Hex(secret, receiptHash);
}
export const RECEIPT_HASH_ALGORITHM = 'sha256' as const;
export const RECEIPT_SIGNATURE_ALGORITHM = 'HMAC-SHA256' as const;
