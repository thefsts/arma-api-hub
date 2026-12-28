// FSTS Governed Product — FSTS AI Hub integration (compliance decision binding).
//
// FSTS AI Hub is the AI-policy-enforcement authority. It submits a signed
// compliance-decision request and consumes the Compliance Core's decision. It
// does NOT sign decisions, does NOT hold compliance authority, and does NOT
// create a competing compliance or signing authority. This module reconciles
// the AI Hub's gate/delivery contracts with the governed SDK and Core contracts.
//
// Mirrored verbatim from FSTS AI Hub (thefsts/fsts-ai-hub):
//   - connectors/compliance-hub/src/gate.ts
//       ComplianceGateDenialCode (12), default maxDecisionAgeMs / clockSkewMs
//   - connectors/api-hub/src/delivery.ts
//       ApiHubDeliveryErrorCode (17)
//   - packages/contracts/src/compliance-hub.ts
//       COMPLIANCE_HUB_CONTRACT_VERSION, ComplianceDecisionOutcome,
//       PolicyVersionCompatibility, checkPolicyVersionCompatibility
//   - packages/contracts/src/api-hub.ts
//       API_HUB_ENVELOPE_SCHEMA_VERSION, API_HUB_ACCEPTED_SCHEMA_VERSIONS
//
// AI Hub is the authority for these shapes. This file is a read-only mirror; it
// is never the authority and never modifies the AI Hub.
//
// DECISION SURFACE — the AI Hub assumes a `POST /v1/decisions` decision surface
// and a `GET /v1/policies/applicable` policy surface. The Compliance Core LIVE
// SERVICE has NO such decision operation (26 operations, none named `decision`).
// That surface is therefore recorded UNCONFIRMED and fails closed: this module
// never invents an endpoint and never lets a caller assume one exists.

import { canonicalize, sha256Hex } from '@arma/compliance-core-client';
import { failInterop, requireNonEmpty } from './interop-contracts.js';

/** AI Hub `COMPLIANCE_HUB_CONTRACT_VERSION`. */
export const AI_HUB_COMPLIANCE_CONTRACT_VERSION = 'v1' as const;

/** AI Hub `API_HUB_ENVELOPE_SCHEMA_VERSION`. */
export const AI_HUB_ENVELOPE_SCHEMA_VERSION = '1.0.0' as const;

/** AI Hub `API_HUB_ACCEPTED_SCHEMA_VERSIONS`. */
export const AI_HUB_ACCEPTED_SCHEMA_VERSIONS = ['1.0.0'] as const;

/** AI Hub gate defaults (gate.ts). */
export const AI_HUB_DEFAULT_MAX_DECISION_AGE_MS = 5 * 60_000;
export const AI_HUB_DEFAULT_CLOCK_SKEW_MS = 30_000;

/** AI Hub `ComplianceDecisionOutcome`. */
export const AI_HUB_DECISION_OUTCOMES = [
  'allow',
  'deny',
  'require_approval',
  'allow_with_redaction',
] as const;
export type AiHubDecisionOutcome = (typeof AI_HUB_DECISION_OUTCOMES)[number];

/** AI Hub `ComplianceGateDenialCode` (verbatim, 12 codes). */
export const AI_HUB_GATE_DENIAL_CODES = [
  'invalid_request',
  'denied',
  'require_approval',
  'timeout',
  'unavailable',
  'malformed_response',
  'invalid_signature',
  'scope_mismatch',
  'stale_decision',
  'policy_version_mismatch',
  'missing_policy',
  'ambiguous_decision',
] as const;
export type AiHubGateDenialCode = (typeof AI_HUB_GATE_DENIAL_CODES)[number];

/** AI Hub `ApiHubDeliveryErrorCode` (verbatim, 17 codes). */
export const AI_HUB_DELIVERY_ERROR_CODES = [
  'outbound_disabled',
  'invalid_request',
  'missing_signer',
  'missing_service_token',
  'unsupported_transport',
  'invalid_response',
  'schema_version_unsupported',
  'idempotency_conflict',
  'rejected',
  'upstream_error',
  'timeout',
  'circuit_open',
  'untrusted_receipt_key',
  'untrusted_receipt_issuer',
  'invalid_receipt_signature',
  'receipt_binding_mismatch',
  'receipt_missing',
] as const;
export type AiHubDeliveryErrorCode = (typeof AI_HUB_DELIVERY_ERROR_CODES)[number];

/* ------------------------------------------------------------------ */
/* Decision surface — UNCONFIRMED, fail-closed                         */
/* ------------------------------------------------------------------ */

export const AI_HUB_DECISION_SURFACE_STATUS = 'UNCONFIRMED' as const;

/**
 * The AI Hub assumes `POST /v1/decisions` + `GET /v1/policies/applicable`. The
 * Compliance Core LIVE SERVICE exposes neither. Until the Compliance Core PM
 * supplies an approved decision operation, this ALWAYS throws. It never invents
 * an endpoint and never creates a competing compliance authority.
 */
export function assertAiHubDecisionSurfaceConfirmed(): never {
  failInterop(
    'AI_HUB_DECISION_SURFACE_UNCONFIRMED',
    'AI Hub assumes POST /v1/decisions + GET /v1/policies/applicable, but the Compliance Core LIVE SERVICE has no decision operation. Awaiting PM-approved decision surface.',
  );
}

/* ------------------------------------------------------------------ */
/* Policy-version compatibility (mirror of AI Hub contracts)           */
/* ------------------------------------------------------------------ */

export interface PolicyVersionCompatibility {
  readonly requiredPolicyVersion: string;
  readonly acceptedPolicyVersions: readonly string[];
  readonly allowNewerPatch: boolean;
  readonly allowNewerMinor: boolean;
}

export interface PolicyVersionCompatibilityResult {
  readonly compatible: boolean;
  readonly reason: string;
}

function parseSemVer(value: string): { major: number; minor: number; patch: number } | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/**
 * Mirror of AI Hub `checkPolicyVersionCompatibility`. Fails closed: an
 * unparseable version, a major drift, an older version, or any drift not
 * explicitly allowed is incompatible. The default is exact-match.
 */
export function checkPolicyVersionCompatibility(
  actualPolicyVersion: string,
  expectation: PolicyVersionCompatibility,
): PolicyVersionCompatibilityResult {
  const actual = parseSemVer(actualPolicyVersion);
  const required = parseSemVer(expectation.requiredPolicyVersion);
  if (!actual || !required) {
    return { compatible: false, reason: 'unparseable policy version' };
  }
  if (actualPolicyVersion === expectation.requiredPolicyVersion) {
    return { compatible: true, reason: 'exact policy version match' };
  }
  if (expectation.acceptedPolicyVersions.includes(actualPolicyVersion)) {
    return { compatible: true, reason: 'policy version explicitly accepted' };
  }
  if (actual.major !== required.major) {
    return {
      compatible: false,
      reason: `policy major version drift (${actualPolicyVersion} vs ${expectation.requiredPolicyVersion})`,
    };
  }
  if (actual.minor !== required.minor) {
    if (actual.minor > required.minor && expectation.allowNewerMinor) {
      return { compatible: true, reason: 'newer minor policy version allowed' };
    }
    return {
      compatible: false,
      reason: `policy minor version drift (${actualPolicyVersion} vs ${expectation.requiredPolicyVersion})`,
    };
  }
  if (actual.patch !== required.patch) {
    if (actual.patch > required.patch && expectation.allowNewerPatch) {
      return { compatible: true, reason: 'newer patch policy version allowed' };
    }
    return {
      compatible: false,
      reason: `policy patch version drift (${actualPolicyVersion} vs ${expectation.requiredPolicyVersion})`,
    };
  }
  return { compatible: false, reason: 'policy version incompatible' };
}

/* ------------------------------------------------------------------ */
/* Signed-field envelope projection (signing delegated to the SDK)     */
/* ------------------------------------------------------------------ */

/**
 * Fields that the API Hub / governed SDK owns and signs. A caller must NEVER
 * supply these — they are derived by the governed SDK from trusted inputs. A
 * caller-supplied signed field is rejected fail-closed.
 */
export const AI_HUB_CALLER_SUPPLIED_SIGNED_FIELDS = [
  'nonce',
  'signature',
  'payloadHash',
  'bodyHash',
  'timestamp',
  'keyId',
  'serviceId',
  'requestId',
  'apiVersion',
  'serviceIdentityId',
] as const;

/** AI Hub `ApiHubDeliveryRequest` (mirrored shape). */
export interface AiHubDeliveryRequest {
  readonly operation: string;
  readonly tenantId: string;
  readonly organizationId?: string;
  readonly classification: string;
  readonly correlationId: string;
  readonly idempotencyKey: string;
  readonly body: unknown;
  readonly destination?: string;
}

export interface AiHubProjectionOptions {
  readonly now: number;
  readonly maxAgeMs?: number;
  readonly clockSkewMs?: number;
}

export interface GovernedAiHubDeliveryProjection {
  readonly operation: string;
  readonly tenantId: string;
  readonly organizationId?: string;
  readonly classification: string;
  readonly correlationId: string;
  readonly idempotencyKey: string;
  /** Derived by the SDK — never caller-supplied. */
  readonly payloadHash: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly body: unknown;
  /** Signing is owned by the governed SDK (14 signed fields), not this module. */
  readonly signingDelegatedToGovernedSdk: true;
}

/**
 * Project an AI Hub delivery request into the governed SDK's request fields.
 * Rejects any caller-supplied signed field, computes `payloadHash` from the
 * canonical body, and enforces freshness against a trusted clock. It does NOT
 * sign — the governed SDK signs the 14 SIGNED_FIELDS.
 */
export function projectAiHubDeliveryRequest(
  input: AiHubDeliveryRequest & Record<string, unknown>,
  options: AiHubProjectionOptions,
): GovernedAiHubDeliveryProjection {
  for (const field of AI_HUB_CALLER_SUPPLIED_SIGNED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      failInterop(
        'AI_HUB_CALLER_SUPPLIED_SIGNED_FIELD',
        `caller must not supply signed field "${field}" — it is derived by the governed SDK`,
      );
    }
  }
  const now = options.now;
  if (!Number.isFinite(now) || now <= 0) {
    failInterop('AI_HUB_REQUEST_STALE', 'trusted clock is invalid');
  }
  const maxAgeMs = options.maxAgeMs ?? AI_HUB_DEFAULT_MAX_DECISION_AGE_MS;
  const skewMs = options.clockSkewMs ?? AI_HUB_DEFAULT_CLOCK_SKEW_MS;

  const operation = requireNonEmpty(input.operation, 'operation', 'AI_HUB_REQUEST_INVALID');
  const tenantId = requireNonEmpty(input.tenantId, 'tenantId', 'AI_HUB_REQUEST_INVALID');
  const classification = requireNonEmpty(
    input.classification,
    'classification',
    'AI_HUB_REQUEST_INVALID',
  );
  const correlationId = requireNonEmpty(
    input.correlationId,
    'correlationId',
    'AI_HUB_REQUEST_INVALID',
  );
  const idempotencyKey = requireNonEmpty(
    input.idempotencyKey,
    'idempotencyKey',
    'AI_HUB_REQUEST_INVALID',
  );

  const issuedAt = now;
  const expiresAt = now + maxAgeMs;
  if (expiresAt <= issuedAt + skewMs) {
    failInterop('AI_HUB_REQUEST_STALE', 'freshness window is not positive');
  }

  const payloadHash = sha256Hex(canonicalize(input.body));

  return {
    operation,
    tenantId,
    ...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
    classification,
    correlationId,
    idempotencyKey,
    payloadHash,
    issuedAt,
    expiresAt,
    body: input.body,
    signingDelegatedToGovernedSdk: true,
  };
}

/* ------------------------------------------------------------------ */
/* Denial + delivery error mapping (fail-closed)                       */
/* ------------------------------------------------------------------ */

export interface GovernedFailureMapping {
  readonly code:
    | 'AUTHENTICATION_FAILED'
    | 'AUTHORIZATION_DENIED'
    | 'TENANT_DENIED'
    | 'PRODUCT_DENIED'
    | 'ENVIRONMENT_DENIED'
    | 'SCOPE_DENIED'
    | 'INTEGRATION_INACTIVE'
    | 'REPLAY_DENIED'
    | 'STALE_REQUEST'
    | 'INTEGRITY_FAILED'
    | 'IDEMPOTENCY_CONFLICT'
    | 'RATE_LIMITED'
    | 'UNSUPPORTED_VERSION'
    | 'UNKNOWN_OPERATION'
    | 'VALIDATION_FAILED'
    | 'DEPENDENCY_UNAVAILABLE'
    | 'CONFIG_INVALID'
    | 'CREDENTIAL_UNRESOLVED'
    | 'ROUTE_ENVELOPE_MISMATCH'
    | 'RAW_EVIDENCE_REJECTED'
    | 'FALSE_COMPLIANCE_CLAIM'
    | 'UPSTREAM_UNAVAILABLE';
  readonly disposition: 'CLEAN_RETRYABLE' | 'AMBIGUOUS' | 'TERMINAL' | 'HELD';
}

/**
 * Map an AI Hub gate denial code to a governed failure code + retry
 * disposition. Every mapping fails closed. `require_approval` is HELD (never
 * retried automatically) until a verified approval is bound.
 */
export const AI_HUB_GATE_DENIAL_MAPPING: Readonly<
  Record<AiHubGateDenialCode, GovernedFailureMapping>
> = Object.freeze({
  invalid_request: { code: 'VALIDATION_FAILED', disposition: 'TERMINAL' },
  denied: { code: 'AUTHORIZATION_DENIED', disposition: 'TERMINAL' },
  require_approval: { code: 'AUTHORIZATION_DENIED', disposition: 'HELD' },
  timeout: { code: 'DEPENDENCY_UNAVAILABLE', disposition: 'CLEAN_RETRYABLE' },
  unavailable: { code: 'DEPENDENCY_UNAVAILABLE', disposition: 'CLEAN_RETRYABLE' },
  malformed_response: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  invalid_signature: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  scope_mismatch: { code: 'SCOPE_DENIED', disposition: 'TERMINAL' },
  stale_decision: { code: 'STALE_REQUEST', disposition: 'TERMINAL' },
  policy_version_mismatch: { code: 'UNSUPPORTED_VERSION', disposition: 'TERMINAL' },
  missing_policy: { code: 'AUTHORIZATION_DENIED', disposition: 'TERMINAL' },
  ambiguous_decision: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
});

/**
 * Map an AI Hub delivery error code to a governed failure code + retry
 * disposition. Every mapping fails closed.
 */
export const AI_HUB_DELIVERY_ERROR_MAPPING: Readonly<
  Record<AiHubDeliveryErrorCode, GovernedFailureMapping>
> = Object.freeze({
  outbound_disabled: { code: 'INTEGRATION_INACTIVE', disposition: 'HELD' },
  invalid_request: { code: 'VALIDATION_FAILED', disposition: 'TERMINAL' },
  missing_signer: { code: 'CONFIG_INVALID', disposition: 'TERMINAL' },
  missing_service_token: { code: 'CREDENTIAL_UNRESOLVED', disposition: 'TERMINAL' },
  unsupported_transport: { code: 'CONFIG_INVALID', disposition: 'TERMINAL' },
  invalid_response: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  schema_version_unsupported: { code: 'UNSUPPORTED_VERSION', disposition: 'TERMINAL' },
  idempotency_conflict: { code: 'IDEMPOTENCY_CONFLICT', disposition: 'TERMINAL' },
  rejected: { code: 'AUTHORIZATION_DENIED', disposition: 'TERMINAL' },
  upstream_error: { code: 'DEPENDENCY_UNAVAILABLE', disposition: 'CLEAN_RETRYABLE' },
  timeout: { code: 'DEPENDENCY_UNAVAILABLE', disposition: 'CLEAN_RETRYABLE' },
  circuit_open: { code: 'DEPENDENCY_UNAVAILABLE', disposition: 'CLEAN_RETRYABLE' },
  untrusted_receipt_key: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  untrusted_receipt_issuer: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  invalid_receipt_signature: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  receipt_binding_mismatch: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
  receipt_missing: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
});

export function mapGateDenial(code: AiHubGateDenialCode): GovernedFailureMapping {
  const mapping = AI_HUB_GATE_DENIAL_MAPPING[code];
  if (!mapping) {
    return { code: 'UPSTREAM_UNAVAILABLE', disposition: 'AMBIGUOUS' };
  }
  return mapping;
}

export function mapDeliveryError(code: AiHubDeliveryErrorCode): GovernedFailureMapping {
  const mapping = AI_HUB_DELIVERY_ERROR_MAPPING[code];
  if (!mapping) {
    return { code: 'UPSTREAM_UNAVAILABLE', disposition: 'AMBIGUOUS' };
  }
  return mapping;
}

/* ------------------------------------------------------------------ */
/* Fail-closed gate outcome projection                                 */
/* ------------------------------------------------------------------ */

export interface AiHubGateOutcomeLike {
  readonly authorized: boolean;
  readonly code?: AiHubGateDenialCode;
  readonly reason?: string;
}

export type GovernedGateProjection =
  | {
      readonly authorized: true;
      readonly outcome: 'allow' | 'allow_with_redaction';
    }
  | {
      readonly authorized: false;
      readonly failure: GovernedFailureMapping;
      readonly reason: string;
    };

/**
 * Project an AI Hub gate outcome into a governed result. Only an explicit
 * `authorized: true` passes; every other path — including an unknown denial
 * code — fails closed to UPSTREAM_UNAVAILABLE / AMBIGUOUS.
 */
export function projectAiHubGateOutcome(
  outcome: AiHubGateOutcomeLike,
  outcomeDecision?: AiHubDecisionOutcome,
): GovernedGateProjection {
  if (outcome.authorized === true) {
    if (outcomeDecision === 'allow' || outcomeDecision === 'allow_with_redaction') {
      return { authorized: true, outcome: outcomeDecision };
    }
    // An "authorized" gate result without an allow outcome is not usable.
    return {
      authorized: false,
      failure: { code: 'INTEGRITY_FAILED', disposition: 'TERMINAL' },
      reason: 'gate reported authorized without an allow outcome (fail closed)',
    };
  }
  const code = outcome.code;
  if (code && (AI_HUB_GATE_DENIAL_CODES as readonly string[]).includes(code)) {
    return {
      authorized: false,
      failure: mapGateDenial(code),
      reason: outcome.reason ?? `AI Hub gate denied: ${code}`,
    };
  }
  return {
    authorized: false,
    failure: { code: 'UPSTREAM_UNAVAILABLE', disposition: 'AMBIGUOUS' },
    reason: outcome.reason ?? 'AI Hub gate returned an unrecognized denial (fail closed)',
  };
}

/** AI Hub is AI-policy-enforcement authority, not a compliance authority. */
export const AI_HUB_AUTHORITY_BOUNDARY = Object.freeze({
  system: 'FSTS_AI_HUB',
  aiPolicyEnforcementAuthority: true,
  complianceAuthority: false,
  signingAuthority: false,
  statement:
    'FSTS AI Hub enforces AI policy and consumes compliance decisions. It is NOT authoritative for compliance state, evidence acceptance or audit readiness, and it does NOT sign compliance decisions — those remain with FSTS Compliance Core.',
} as const);
