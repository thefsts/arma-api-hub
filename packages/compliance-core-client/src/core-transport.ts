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
  DeliveryDisposition,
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
  readonly wireToCoreVersion: Readonly<Record<string, string>>;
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
export const CORE_FAILURE_TAXONOMY_RELATIVE_PATH = 'registry/service/failure-taxonomy.json';

export interface CoreServiceContract {
  readonly handoffId: string;
  readonly handoffVersion: string;
  readonly contractVersion: string;
  readonly supportedApiVersions: readonly string[];
  readonly defaultApiVersion: string;
  /** Wire (envelope) apiVersion -> Core governed apiVersion mapping. */
  readonly wireToCoreVersion: Readonly<Record<string, string>>;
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
    wireToCoreVersion: Object.freeze({ ...raw.wireToCoreVersion }),
    entrypoints: Object.freeze({ ...raw.entrypoints }),
    counts: Object.freeze({ ...raw.counts }),
  });
}

/**
 * Closed set of Core failure codes, verbatim from the vendored
 * `registry/service/failure-taxonomy.json`. An outcome code that is NOT in this
 * set is never echoed back to a caller: it collapses to a bounded safe failure.
 * (A drift test asserts this list matches the vendored taxonomy.)
 */
export const CORE_FAILURE_CODES = Object.freeze([
  'AUTHENTICATION_FAILED',
  'AUTHORIZATION_DENIED',
  'TENANT_DENIED',
  'PRODUCT_DENIED',
  'ENVIRONMENT_DENIED',
  'SCOPE_DENIED',
  'INTEGRATION_INACTIVE',
  'REPLAY_DENIED',
  'STALE_REQUEST',
  'INTEGRITY_FAILED',
  'IDEMPOTENCY_CONFLICT',
  'RATE_LIMITED',
  'UNSUPPORTED_VERSION',
  'UNKNOWN_OPERATION',
  'VALIDATION_FAILED',
  'DEPENDENCY_UNAVAILABLE',
  'INTERNAL_FAILURE',
  'NOT_FOUND',
] as const);

export type CoreFailureCode = (typeof CORE_FAILURE_CODES)[number];

export function isKnownCoreFailureCode(code: string): code is CoreFailureCode {
  return (CORE_FAILURE_CODES as readonly string[]).includes(code);
}

/**
 * Core failure codes that represent a governance hold rather than a terminal
 * rejection: the integration is not active, so work is preserved (HELD) and
 * does not consume retry budget. Never flattened to TERMINAL.
 */
export const CORE_HELD_FAILURE_CODES = Object.freeze(['INTEGRATION_INACTIVE'] as const);

export function isCoreHeldFailureCode(code: string): boolean {
  return (CORE_HELD_FAILURE_CODES as readonly string[]).includes(code);
}

/**
 * Resolve a wire (envelope) apiVersion to the Core governed apiVersion using
 * the vendored contract's declared mapping. Unsupported versions fail closed
 * (return null) — no silent downgrade or implicit upgrade.
 */
export function resolveCoreApiVersion(
  wireApiVersion: string,
  contract: Pick<CoreServiceContract, 'supportedApiVersions' | 'wireToCoreVersion'>,
): string | null {
  if (contract.supportedApiVersions.includes(wireApiVersion)) return wireApiVersion;
  const mapped = contract.wireToCoreVersion[wireApiVersion];
  if (typeof mapped === 'string' && contract.supportedApiVersions.includes(mapped)) {
    return mapped;
  }
  return null;
}

/**
 * Validate that the configured invoker entrypoints are EXACTLY the Core's
 * declared Convex service functions. A caller cannot substitute an arbitrary
 * entrypoint; an unpermitted entrypoint fails closed at construction.
 */
export function assertCoreEntrypointsPermitted(
  configured: CoreServiceEntrypoints,
  declared: CoreServiceEntrypoints,
): void {
  for (const key of Object.keys(declared) as Array<keyof CoreServiceEntrypoints>) {
    if (configured[key] !== declared[key]) {
      throw new CoreEndpointContractError(
        'CORE_ENTRYPOINT_NOT_PERMITTED',
        `Compliance Core invoker entrypoint "${key}" is not the declared service entrypoint`,
      );
    }
  }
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

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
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
  // PM correction #1: enforce an approved TLS destination. Only DEVELOPMENT may
  // use plain http; PREVIEW and PRODUCTION must be https.
  if (contract.environment !== 'DEVELOPMENT' && !isHttpsUrl(contract.baseUrl)) {
    throw new CoreEndpointContractError(
      'CORE_ENDPOINT_TLS_REQUIRED',
      `Compliance Core baseUrl must use https in ${contract.environment}`,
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
  | 'RECEIPT_SCHEMA_VERSION_UNSUPPORTED'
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

  // Version compatibility: a receipt that is well-formed but declares an
  // unsupported schemaVersion is rejected fail-closed (no silent downgrade).
  if (receipt.schemaVersion !== RECEIPT_SCHEMA_VERSION) {
    return { ok: false, code: 'VALIDATION_FAILED', reason: 'RECEIPT_SCHEMA_VERSION_UNSUPPORTED' };
  }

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
// Delivery disposition (imported from ./index.js) is preserved BOTH as an
// explicit top-level field on TransportResult AND in ApiError.context so an
// AMBIGUOUS or HELD outcome is never flattened into a blind retry or terminal.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The injected invoker seam — the ONLY way the Hub reaches the Core.
// ---------------------------------------------------------------------------
export interface CoreInvocationBase {
  /** The Core's declared entrypoint identifier, e.g. `service.invokeComplianceService`. */
  readonly entrypoint: string;
  /**
   * The Hub's own authenticated principal presented to the Core on the
   * Hub->Core hop (`CoreEndpointContract.serviceIdentityId`).
   *
   * This is DISTINCT from the originating signed service identity carried in
   * the governed envelope (`signed.serviceIdentityId`). The Core authorizes the
   * Hub principal; the originating identity is audit/attribution metadata. Do
   * not conflate the two. See `originatingServiceIdentityId` below.
   */
  readonly serviceIdentityId: string;
  /**
   * The originating service identity that signed the governed envelope (the
   * product/service that originated the request). Present on `invoke` requests;
   * absent on health/readiness probes. Never used as the Hub's principal.
   */
  readonly originatingServiceIdentityId?: string;
  /** Tenant the originating request belongs to (audit linkage). */
  readonly tenantId?: string;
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

/**
 * An approved originating service identity bound to this Hub->Core deployment.
 *
 * The `serviceIdentityId` here is the identity that signs the governed envelope
 * (the originating product/service). It is DISTINCT from the Hub's own
 * authenticated principal (`CoreEndpointContract.serviceIdentityId`) that the
 * Core authorizes on the Hub->Core hop. Binding originating identities to
 * approved tenants in trusted configuration lets one Hub relay for multiple
 * originating products/tenants without weakening authentication.
 */
export interface CoreOriginatingBinding {
  /** Originating signed service identity (the envelope `serviceIdentityId`). */
  readonly serviceIdentityId: string;
  /** Approved tenants this originating identity may act for. */
  readonly tenantIds: readonly string[];
}

// ---------------------------------------------------------------------------
// The compatible transport.
// ---------------------------------------------------------------------------
export interface CoreServiceTransportConfig {
  readonly endpoint: CoreEndpointContract;
  readonly invoker: CoreServiceInvoker;
  /**
   * The authoritative Core service contract (from `loadCoreServiceContract`).
   * Trusted configuration: the transport validates the endpoint's contract/api
   * version, the wire->Core version mapping, and the permitted invoker
   * entrypoints against it. Never derived from a caller request.
   */
  readonly declaredContract: CoreServiceContract;
  readonly entrypoints: CoreServiceEntrypoints;
  /**
   * Approved originating service identities (products/services) that this Hub
   * may relay to the Core, each bound to the tenants it may act for. Trusted
   * configuration, never caller assertions.
   *
   * When omitted, the transport accepts only the Hub's own
   * `endpoint.serviceIdentityId` as the originating identity (single-identity,
   * backwards-compatible mode). When provided, the envelope's
   * `serviceIdentityId` must match an approved binding AND its `tenantId` must
   * be in that binding's approved `tenantIds`; otherwise the request is
   * rejected before dispatch. The Hub always presents its own principal
   * (`endpoint.serviceIdentityId`) to the Core regardless of the originating
   * identity.
   */
  readonly approvedOriginatingIdentities?: readonly CoreOriginatingBinding[];
  /**
   * Receipt verification material. REQUIRED: a successful outcome that cannot
   * be verified as a signed receipt bound to the request is rejected.
   */
  readonly receiptVerification: ReceiptVerificationConfig;
  readonly timeoutMs?: number;
  /**
   * Maximum age of a health/readiness probe observation before it is treated
   * as UNKNOWN (not available). Defaults to 5 minutes.
   */
  readonly healthMaxAgeMs?: number;
  /** Clock injection for deterministic health-freshness tests. */
  readonly now?: () => number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 60_000;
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

interface BoundedFailureInput {
  readonly code: string;
  readonly errorClass: ApiError['errorClass'];
  readonly requestId: string;
  readonly correlationId: string;
  readonly retryable: boolean;
  readonly message: string;
  readonly disposition: DeliveryDisposition;
  readonly idempotencyKey?: string;
  readonly extraContext?: Record<string, string | number | boolean | null>;
}

function boundedFailure(input: BoundedFailureInput): TransportResult {
  const context: Record<string, string | number | boolean | null> = {
    disposition: input.disposition,
    correlationId: input.correlationId,
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    ...(input.extraContext ?? {}),
  };
  const error: ApiError = {
    schemaVersion: API_ERROR_SCHEMA_VERSION,
    error: input.code,
    errorClass: input.errorClass,
    message: input.message,
    requestId: input.requestId,
    retryable: input.retryable,
    context,
  };
  // Explicit top-level disposition (PM correction #2) so a worker never has to
  // dig into ApiError.context and never treats AMBIGUOUS/HELD as terminal.
  return {
    ok: false,
    retryable: input.retryable,
    error,
    disposition: input.disposition,
    correlationId: input.correlationId,
  };
}

interface ParsedProbe {
  readonly parsed: boolean;
  readonly status: string | null;
  readonly killSwitchEngaged: boolean;
  readonly contractVersion: string | null;
  readonly checkedAt: number | null;
}

const EMPTY_PROBE: ParsedProbe = Object.freeze({
  parsed: false,
  status: null,
  killSwitchEngaged: false,
  contractVersion: null,
  checkedAt: null,
});

function parseProbeTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parseProbeBody(body: string): ParsedProbe {
  try {
    const obj = JSON.parse(body) as unknown;
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      return EMPTY_PROBE;
    }
    const record = obj as Record<string, unknown>;
    return {
      parsed: true,
      status: typeof record['status'] === 'string' ? record['status'] : null,
      killSwitchEngaged: record['killSwitchEngaged'] === true,
      contractVersion:
        typeof record['contractVersion'] === 'string' ? record['contractVersion'] : null,
      checkedAt: parseProbeTimestamp(record['checkedAt'] ?? record['observedAt']),
    };
  } catch {
    return EMPTY_PROBE;
  }
}

const CORE_HEALTH_MAX_AGE_MS = 5 * 60 * 1000;
const CORE_HEALTH_FUTURE_SKEW_MS = 30 * 1000;

function isFreshProbe(
  probe: ParsedProbe,
  nowMs: number,
  maxAgeMs: number = CORE_HEALTH_MAX_AGE_MS,
): boolean {
  if (probe.checkedAt === null) return false;
  const age = nowMs - probe.checkedAt;
  return age <= maxAgeMs && age >= -CORE_HEALTH_FUTURE_SKEW_MS;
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
function assertOriginatingBindings(bindings: readonly CoreOriginatingBinding[] | undefined): void {
  if (bindings === undefined) return;
  if (!Array.isArray(bindings) || bindings.length === 0) {
    throw new CoreEndpointContractError(
      'CORE_ORIGINATING_BINDING_INVALID',
      'approvedOriginatingIdentities must be a non-empty list when provided',
    );
  }
  for (const binding of bindings) {
    if (
      !binding ||
      typeof binding.serviceIdentityId !== 'string' ||
      binding.serviceIdentityId.trim().length === 0
    ) {
      throw new CoreEndpointContractError(
        'CORE_ORIGINATING_BINDING_INVALID',
        'each approved originating identity must declare a non-empty serviceIdentityId',
      );
    }
    if (
      !Array.isArray(binding.tenantIds) ||
      binding.tenantIds.length === 0 ||
      binding.tenantIds.some((t: unknown) => typeof t !== 'string' || t.trim().length === 0)
    ) {
      throw new CoreEndpointContractError(
        'CORE_ORIGINATING_BINDING_INVALID',
        'each approved originating identity must declare at least one approved tenant',
      );
    }
  }
}

type OriginatingIdentityCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: 'AUTHENTICATION_FAILED' | 'TENANT_DENIED';
      readonly errorClass: 'AUTHENTICATION' | 'AUTHORIZATION';
      readonly message: string;
    };

/**
 * Resolve and authorize the originating signed service identity.
 *
 * The originating identity (`signed.serviceIdentityId`) is DISTINCT from the
 * Hub's authenticated principal (`endpoint.serviceIdentityId`). In
 * single-identity mode (no `approvedOriginatingIdentities`), the originating
 * identity must equal the Hub's own confirmed identity. In multi-identity mode,
 * the originating identity must match an approved binding AND its tenant must
 * be approved for that binding. The Hub principal presented to the Core is
 * always `endpoint.serviceIdentityId` and is never derived from the envelope.
 */
function resolveOriginatingIdentity(
  signed: GovernedRequest,
  config: CoreServiceTransportConfig,
): OriginatingIdentityCheck {
  const bindings = config.approvedOriginatingIdentities;
  if (bindings === undefined) {
    if (signed.serviceIdentityId !== config.endpoint.serviceIdentityId) {
      return {
        ok: false,
        code: 'AUTHENTICATION_FAILED',
        errorClass: 'AUTHENTICATION',
        message:
          'Governed envelope service identity does not match the confirmed Core endpoint identity',
      };
    }
    return { ok: true };
  }
  const binding = bindings.find((b) => b.serviceIdentityId === signed.serviceIdentityId);
  if (!binding) {
    return {
      ok: false,
      code: 'AUTHENTICATION_FAILED',
      errorClass: 'AUTHENTICATION',
      message:
        'Governed envelope service identity is not an approved originating identity for this Hub',
    };
  }
  if (!binding.tenantIds.includes(signed.tenantId)) {
    return {
      ok: false,
      code: 'TENANT_DENIED',
      errorClass: 'AUTHORIZATION',
      message: 'Governed envelope tenant is not approved for this originating identity',
    };
  }
  return { ok: true };
}

export function createCoreServiceTransport(
  config: CoreServiceTransportConfig,
): ComplianceCoreTransport {
  assertCoreEndpointContract(config.endpoint);
  if (
    !config.declaredContract ||
    typeof config.declaredContract.contractVersion !== 'string' ||
    !Array.isArray(config.declaredContract.supportedApiVersions)
  ) {
    throw new CoreEndpointContractError(
      'CORE_DECLARED_CONTRACT_MISSING',
      'Compliance Core transport requires the authoritative declared service contract',
    );
  }
  // The endpoint must serve the declared contract version and a supported Core
  // apiVersion, and the wire->Core mapping must resolve to the endpoint version.
  if (config.endpoint.contractVersion !== config.declaredContract.contractVersion) {
    throw new CoreEndpointContractError(
      'CORE_CONTRACT_VERSION_UNSUPPORTED',
      'Compliance Core endpoint contractVersion does not match the declared service contract',
    );
  }
  if (!config.declaredContract.supportedApiVersions.includes(config.endpoint.apiVersion)) {
    throw new CoreEndpointContractError(
      'CORE_API_VERSION_UNSUPPORTED',
      'Compliance Core endpoint apiVersion is not declared by the service contract',
    );
  }
  if (
    !config.declaredContract.supportedApiVersions.includes(
      config.declaredContract.defaultApiVersion,
    )
  ) {
    throw new CoreEndpointContractError(
      'CORE_API_VERSION_UNSUPPORTED',
      'Compliance Core declared defaultApiVersion is not in supportedApiVersions',
    );
  }
  // PM correction #1: the permitted invoker entrypoint must be the declared
  // Convex service function. A caller cannot substitute an arbitrary entrypoint.
  assertCoreEntrypointsPermitted(config.entrypoints, config.declaredContract.entrypoints);
  assertOriginatingBindings(config.approvedOriginatingIdentities);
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
  if (!Number.isFinite(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
    throw new CoreEndpointContractError(
      'CORE_TIMEOUT_INVALID',
      `Compliance Core transport timeoutMs must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
    );
  }
  const verification = config.receiptVerification;
  const healthMaxAgeMs = config.healthMaxAgeMs ?? CORE_HEALTH_MAX_AGE_MS;
  if (!Number.isFinite(healthMaxAgeMs) || healthMaxAgeMs <= 0) {
    throw new CoreEndpointContractError(
      'CORE_HEALTH_MAX_AGE_INVALID',
      'Compliance Core transport healthMaxAgeMs must be a positive finite number',
    );
  }
  const now = config.now ?? (() => Date.now());

  return {
    async forward(signed: GovernedRequest, governedBody: string): Promise<TransportResult> {
      const structural = validateGovernedEnvelope(signed);
      if (!structural.ok) {
        return boundedFailure({
          code: 'VALIDATION_FAILED',
          errorClass: 'INPUT',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message: 'Governed envelope failed local structural validation; not forwarded',
          disposition: 'TERMINAL',
        });
      }
      // PM follow-up: the originating signed service identity is DISTINCT from
      // the Hub's authenticated principal. Authorize the originating identity
      // (and its tenant) via trusted configuration; the Hub always presents its
      // own principal (`endpoint.serviceIdentityId`) to the Core.
      const originating = resolveOriginatingIdentity(signed, config);
      if (!originating.ok) {
        return boundedFailure({
          code: originating.code,
          errorClass: originating.errorClass,
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message: originating.message,
          disposition: 'TERMINAL',
        });
      }
      if (signed.environment !== config.endpoint.environment) {
        return boundedFailure({
          code: 'ENVIRONMENT_DENIED',
          errorClass: 'AUTHORIZATION',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message:
            'Governed envelope environment does not match the confirmed Core endpoint environment',
          disposition: 'TERMINAL',
        });
      }
      const coreApiVersion = resolveCoreApiVersion(signed.apiVersion, config.declaredContract);
      if (coreApiVersion === null || coreApiVersion !== config.endpoint.apiVersion) {
        return boundedFailure({
          code: 'UNSUPPORTED_VERSION',
          errorClass: 'VERSION',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message:
            'Governed envelope apiVersion does not map to the confirmed Core endpoint apiVersion',
          disposition: 'TERMINAL',
        });
      }

      let outcome: CoreInvocationOutcome;
      try {
        outcome = await withTimeout(
          config.invoker({
            kind: 'invoke',
            entrypoint: config.entrypoints.invoke,
            signed,
            governedBody,
            // Hub principal presented to the Core (never the originating id).
            serviceIdentityId: config.endpoint.serviceIdentityId,
            // Originating identity + tenant for audit/attribution.
            originatingServiceIdentityId: signed.serviceIdentityId,
            tenantId: signed.tenantId,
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
          return boundedFailure({
            code: 'CORE_TIMEOUT',
            errorClass: 'TRANSPORT',
            requestId: signed.requestId,
            correlationId: signed.correlationId,
            idempotencyKey: signed.idempotencyKey,
            retryable: false,
            message: 'Compliance Core invocation timed out (outcome ambiguous)',
            disposition: 'AMBIGUOUS',
            extraContext: { cause: 'TIMEOUT' },
          });
        }
        return boundedFailure({
          code: 'DEPENDENCY_UNAVAILABLE',
          errorClass: 'UNAVAILABLE',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message:
            'Compliance Core invocation failed before a bounded outcome was received (outcome ambiguous)',
          disposition: 'AMBIGUOUS',
          extraContext: { cause: 'INVOKER_THREW' },
        });
      }

      if (!outcome.ok) {
        const status = outcome.httpStatus ?? 0;
        const knownCode = isKnownCoreFailureCode(outcome.code);
        // Unknown/untrusted codes are never echoed back to a caller; collapse
        // to the contract's bounded fallback (INTERNAL_FAILURE).
        const code = knownCode ? outcome.code : 'INTERNAL_FAILURE';
        let disposition: DeliveryDisposition;
        let retryable: boolean;
        if (knownCode && isCoreHeldFailureCode(code)) {
          // Governance hold: preserve work, do not retry, do not dead-letter.
          disposition = 'HELD';
          retryable = false;
        } else if (knownCode && status === 429) {
          // 429 is demonstrably pre-acceptance: safe to retry.
          disposition = 'CLEAN_RETRYABLE';
          retryable = true;
        } else if (status >= 400 && status < 500) {
          // 4xx: rejected before acceptance; terminal.
          disposition = 'TERMINAL';
          retryable = false;
        } else {
          // 5xx, unknown status, or an unknown code: the remote may have
          // accepted the request. Quarantine as AMBIGUOUS; never blind-retry.
          disposition = 'AMBIGUOUS';
          retryable = false;
        }
        return boundedFailure({
          code,
          errorClass: 'DOWNSTREAM',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable,
          message: knownCode
            ? `Compliance Core returned a bounded failure (${code})`
            : 'Compliance Core returned an unknown failure code; collapsed to a bounded safe failure',
          disposition,
          extraContext: { httpStatus: status, ...(knownCode ? {} : { unknownCode: true }) },
        });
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
        return boundedFailure({
          code: verificationResult.code,
          errorClass: 'DOWNSTREAM',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message: 'Compliance Core returned a successful outcome that failed receipt verification',
          disposition: 'AMBIGUOUS',
          extraContext: { reason: verificationResult.reason },
        });
      }

      const receipt = verificationResult.receipt;
      if (receipt.status === 'REJECTED' || receipt.status === 'DEAD_LETTERED') {
        return boundedFailure({
          code: receipt.reasonCode ?? 'VALIDATION_FAILED',
          errorClass: 'DOWNSTREAM',
          requestId: signed.requestId,
          correlationId: signed.correlationId,
          idempotencyKey: signed.idempotencyKey,
          retryable: false,
          message: `Compliance Core rejected the governed request (${receipt.status})`,
          disposition: 'TERMINAL',
          extraContext: { receiptId: receipt.receiptId, receiptStatus: receipt.status },
        });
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
        // PM correction #3: a probe observation without a timestamp, or one
        // that is stale/future-dated, is UNKNOWN — never reported as available.
        if (!isFreshProbe(health, now(), healthMaxAgeMs)) {
          return {
            status: 'UNAVAILABLE',
            killSwitchEngaged: health.killSwitchEngaged,
            contractVersion: null,
          };
        }
        // Kill-switch engaged is an explicit operational stop: not available.
        if (health.killSwitchEngaged) {
          return {
            status: 'UNAVAILABLE',
            killSwitchEngaged: true,
            contractVersion: health.contractVersion,
          };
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
        if (killSwitchEngaged) {
          return {
            status: 'UNAVAILABLE',
            killSwitchEngaged: true,
            contractVersion: config.endpoint.contractVersion,
          };
        }
        // Readiness must also be a fresh, validated observation. A missing or
        // stale readiness timestamp is UNKNOWN — degraded, never READY.
        if (readiness.parsed && !isFreshProbe(readiness, now(), healthMaxAgeMs)) {
          return {
            status: 'DEGRADED',
            killSwitchEngaged,
            contractVersion: config.endpoint.contractVersion,
          };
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
  const failure = (signed: GovernedRequest): TransportResult =>
    boundedFailure({
      code: 'DEPENDENCY_UNAVAILABLE',
      errorClass: 'UNAVAILABLE',
      requestId: signed.requestId,
      correlationId: signed.correlationId,
      idempotencyKey: signed.idempotencyKey,
      retryable: false,
      message: `Compliance Core endpoint contract unconfirmed: ${reason}`,
      disposition: 'TERMINAL',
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

// Re-export the hash primitives used to build receipts so consumers (and the
// Product->Hub adapter) can produce matching fixtures without importing
// node:crypto directly.
export { sha256Hex as receiptBodyHash };
export function receiptSignatureFor(receiptHash: string, secret: string): string {
  return hmacSha256Hex(secret, receiptHash);
}
export const RECEIPT_HASH_ALGORITHM = 'sha256' as const;
export const RECEIPT_SIGNATURE_ALGORITHM = 'HMAC-SHA256' as const;
