// FSTS Governed Product — cross-system contract interoperability primitives.
//
// This module is the single place where the independently versioned contracts
// of five systems are NAMED and their authority boundaries are DECLARED.
//
// LOCKED ARCHITECTURE: PRODUCT -> GOVERNED SDK -> ARMA API HUB -> COMPLIANCE CORE.
//
// Nothing here grants authority. Every constant is a reference to a contract
// that another system owns. Where a contract is DRAFT, PENDING or UNCONFIRMED,
// that status is recorded verbatim and the dependent code path fails closed.
//
// PASS != COMPLIANT. Conformance to an integration contract is an integration
// fact, never a compliance or certification claim.

/** Version of this interoperability record (not of any upstream contract). */
export const CROSS_SYSTEM_INTEROP_VERSION = '1.0.0';

/** Contract lifecycle status as published by the owning system. */
export type ContractStatus = 'PUBLISHED' | 'DRAFT' | 'PENDING' | 'UNCONFIRMED';

/** A named, independently versioned upstream contract. */
export interface ContractVersionDescriptor {
  readonly system: string;
  readonly contractId: string;
  readonly version: string;
  readonly status: ContractStatus;
  /** The system that owns and may change this contract. */
  readonly authority: string;
}

/**
 * The five systems reconciled by this lane, each with its own contract
 * identifier and version. These versions move INDEPENDENTLY and are never
 * collapsed into a single version number.
 */
export const SYSTEM_CONTRACTS: readonly ContractVersionDescriptor[] = Object.freeze([
  Object.freeze({
    system: 'FSTS_COMPLIANCE_CORE',
    contractId: 'FSTS-COMPLIANCE-CORE-LIVE-SERVICE',
    version: '1.0.0',
    status: 'PUBLISHED',
    authority: 'FSTS_COMPLIANCE_CORE',
  }),
  Object.freeze({
    system: 'ARMA_API_HUB',
    contractId: 'FSTS-GOVERNED-PRODUCT-MANIFEST',
    version: '1.0.0',
    status: 'PUBLISHED',
    authority: 'ARMA_API_HUB',
  }),
  Object.freeze({
    system: 'ARMA_API_HUB',
    contractId: 'FSTS-GOVERNED-PRODUCT-OPERATION-HUB-SCOPE-BINDING',
    version: '1.0.0',
    status: 'PUBLISHED',
    authority: 'ARMA_API_HUB',
  }),
  Object.freeze({
    system: 'QUALIVANTA',
    contractId: 'QUALIVANTA-COMPLIANCE-CONTRACT',
    version: '1.0.0',
    status: 'PUBLISHED',
    authority: 'QUALIVANTA',
  }),
  Object.freeze({
    system: 'QUALIVANTA',
    contractId: 'fts-assurance-bridge/v1',
    version: 'v1',
    status: 'DRAFT',
    authority: 'REGIVANTA_AI_2',
  }),
  Object.freeze({
    system: 'REGIVANTA',
    contractId: 'regivanta.compliance-core-exchange.v1',
    version: 'v1',
    status: 'PENDING',
    authority: 'FSTS_COMPLIANCE_CORE',
  }),
  Object.freeze({
    system: 'FSTS_AI_HUB',
    contractId: 'COMPLIANCE_HUB_CONTRACT_VERSION',
    version: 'v1',
    status: 'PUBLISHED',
    authority: 'FSTS_AI_HUB',
  }),
]);

/** Look up a named contract descriptor. Fails closed on an unknown id. */
export function describeContract(contractId: string): ContractVersionDescriptor {
  const found = SYSTEM_CONTRACTS.find((c) => c.contractId === contractId);
  if (!found) {
    throw new InteropContractError(
      'INTEROP_CONTRACT_UNKNOWN',
      `no reconciled contract named ${contractId}`,
    );
  }
  return found;
}

/**
 * The authority boundary table. Each fact has exactly ONE authority. No system
 * in this table may assert a fact it does not own.
 */
export const AUTHORITY_BOUNDARIES = Object.freeze({
  complianceState: 'FSTS_COMPLIANCE_CORE',
  complianceDecision: 'FSTS_COMPLIANCE_CORE',
  evidenceAcceptance: 'FSTS_COMPLIANCE_CORE',
  integrationHealth: 'FSTS_COMPLIANCE_CORE',
  qaEvidenceVerification: 'QUALIVANTA',
  releaseAssurance: 'QUALIVANTA',
  operationalObservation: 'REGIVANTA',
  operationalIncident: 'REGIVANTA',
  operationalDrift: 'REGIVANTA',
  remediationTracking: 'REGIVANTA',
  aiPolicyEnforcement: 'FSTS_AI_HUB',
  requestIntegrity: 'ARMA_API_HUB',
  externalVendorCost: 'ARMA_API_HUB',
  aiExecutionCost: 'FSTS_AI_HUB',
} as const);

export type AuthorityFact = keyof typeof AUTHORITY_BOUNDARIES;
export type AuthoritySystem = (typeof AUTHORITY_BOUNDARIES)[AuthorityFact];

/** The sole authority for a fact. */
export function authorityFor(fact: AuthorityFact): AuthoritySystem {
  return AUTHORITY_BOUNDARIES[fact];
}

/** True when `system` is the sole authority for `fact`. */
export function isAuthorityFor(fact: AuthorityFact, system: string): boolean {
  return AUTHORITY_BOUNDARIES[fact] === system;
}

// ---------------------------------------------------------------------------
// Bounded interoperability errors.
//
// Every cross-system adapter failure is a typed, bounded code. No adapter
// throws raw upstream text, and no adapter converts a denial into a success.
// ---------------------------------------------------------------------------
export type InteropErrorCode =
  // QUALIVANTA QA evidence
  | 'QA_EVIDENCE_INTEGRITY_UNVERIFIED'
  | 'QA_EVIDENCE_METADATA_ONLY'
  | 'QA_EVIDENCE_DIGEST_MISMATCH'
  | 'QA_EVIDENCE_STALE'
  | 'QA_EVIDENCE_FUTURE_DATED'
  | 'QA_EVIDENCE_TENANT_MISMATCH'
  | 'QA_EVIDENCE_RAW_PAYLOAD_REJECTED'
  | 'QA_EVIDENCE_MISSING_REFERENCE'
  | 'QA_EVIDENCE_FALSE_CLAIM'
  // REGIVANTA exchange
  | 'REGIVANTA_WIRE_BINDING_UNCONFIRMED'
  | 'REGIVANTA_EXCHANGE_INVALID'
  | 'REGIVANTA_EXCHANGE_UNROUTABLE'
  // FSTS AI Hub decision surface
  | 'AI_HUB_DECISION_SURFACE_UNCONFIRMED'
  | 'AI_HUB_REQUEST_INVALID'
  | 'AI_HUB_REQUEST_STALE'
  | 'AI_HUB_CALLER_SUPPLIED_SIGNED_FIELD'
  | 'AI_HUB_DECISION_UNVERIFIED'
  // shared
  | 'INTEROP_CONTRACT_UNKNOWN';

export class InteropContractError extends Error {
  readonly code: InteropErrorCode;
  constructor(code: InteropErrorCode, message: string) {
    super(message);
    this.name = 'InteropContractError';
    this.code = code;
  }
}

export function failInterop(code: InteropErrorCode, message: string): never {
  throw new InteropContractError(code, message);
}

/** A non-empty string guard used across the adapters. */
export function requireNonEmpty(value: unknown, name: string, code: InteropErrorCode): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    failInterop(code, `${name} must be a non-empty string`);
  }
  return value as string;
}
