// FSTS Governed Product — QUALIVANTA integration (governed QA evidence).
//
// QUALIVANTA is the QA-evidence authority. This module consumes QUALIVANTA's
// VERIFIED QA evidence references and projects them into a governed
// `evidence.record` payload. It never carries raw artifacts, never re-verifies
// bytes locally, and never asserts a compliance or certification conclusion.
//
// SCOPE BOUNDARY — the direct QUALIVANTA <-> REGIVANTA Assurance Bridge
// (`fts-assurance-bridge/v1`) is a SEPARATE contract owned by REGIVANTA AI #2.
// This module does NOT replace it, does NOT call it, and does NOT re-implement
// its envelope, its HMAC scheme, or its evidence-manifest hash formula. The
// bridge remains the sole QUALIVANTA <-> REGIVANTA assurance path.
//
// Mirrored verbatim from QUALIVANTA (thefsts/qualivanta):
//   - QaEvidenceMetadata            apps/platform/lib/compliance/contracts.ts
//   - EvidenceVerificationAttestation apps/platform/lib/assurance/evidence-integrity.ts
//   - normalizeDigest / isSha256Hex  apps/platform/lib/assurance/evidence-integrity.ts
//   - DEFAULT_VERIFICATION_MAX_AGE_MS / VERIFICATION_CLOCK_SKEW_MS
//
// QUALIVANTA is the authority for these shapes. This file is a read-only mirror;
// it is never the authority and never modifies QUALIVANTA.

import { failInterop, requireNonEmpty } from './interop-contracts.js';
import type { InteropErrorCode } from './interop-contracts.js';

/** QUALIVANTA `COMPLIANCE_CONTRACT_VERSION`. Independent of the Core version. */
export const QA_EVIDENCE_CONTRACT_VERSION = '1.0.0';

/** QUALIVANTA `DEFAULT_VERIFICATION_MAX_AGE_MS` (30 days). */
export const QA_VERIFICATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** QUALIVANTA `VERIFICATION_CLOCK_SKEW_MS` (5 minutes). */
export const QA_VERIFICATION_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * The direct QUALIVANTA <-> REGIVANTA bridge. Recorded here as a reference so
 * it is explicit that this module does NOT replace it.
 */
export const BRIDGE_V1_CONTRACT_ID = 'fts-assurance-bridge/v1';
export const BRIDGE_V1_OWNER = 'REGIVANTA_AI_2';
export const BRIDGE_V1_IS_REPLACED_BY_GOVERNED_INTEGRATION = false as const;

/** QUALIVANTA `EvidenceFreshness`. */
export type QaEvidenceFreshness = 'FRESH' | 'STALE' | 'EXPIRED' | 'NOT_APPLICABLE';

/** QUALIVANTA `EvidenceValidation`. */
export type QaEvidenceValidation = 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';

/** QUALIVANTA `EvidenceVerificationLevel`. */
export type QaEvidenceVerificationLevel = 'METADATA_ONLY' | 'BYTE_VERIFIED';

/** QUALIVANTA `ArtifactVerificationStatus`. */
export type QaArtifactVerificationStatus =
  | 'VERIFIED'
  | 'MISMATCH'
  | 'MISSING'
  | 'INACCESSIBLE'
  | 'SOURCE_NOT_AUTHORIZED'
  | 'ARTIFACT_VERSION_MISMATCH';

/**
 * Mirror of QUALIVANTA `QaEvidenceMetadata`.
 *
 * `collectedAt` is an ISO-8601 string; `expiresAt`, `integrityHash` and
 * `secureExternalReference` are nullable in QUALIVANTA. A governed evidence
 * record requires a non-null integrity hash and a secure external reference.
 */
export interface QaEvidenceMetadata {
  readonly evidenceId: string;
  readonly evidenceType: string;
  readonly environment: string;
  readonly collectedAt: string;
  readonly expiresAt: string | null;
  readonly freshnessStatus: QaEvidenceFreshness;
  readonly validationStatus: QaEvidenceValidation;
  readonly integrityHash: string | null;
  readonly secureExternalReference: string | null;
  readonly testRunId?: string;
  readonly testResultId?: string;
}

/**
 * Mirror of QUALIVANTA `EvidenceVerificationAttestation`.
 *
 * Only `status: 'VERIFIED'` with `method: 'BYTE_VERIFIED'` is admissible as
 * governed evidence. A `METADATA_ONLY` attestation proves nothing about the
 * bytes and is rejected.
 */
export interface EvidenceVerificationAttestation {
  readonly evidenceId: string;
  readonly verificationId?: string;
  readonly status: QaArtifactVerificationStatus;
  readonly method: QaEvidenceVerificationLevel;
  readonly expectedDigest?: string;
  readonly computedDigest?: string;
  readonly artifactVersion?: string;
  readonly verifierId?: string;
  readonly verifiedAt?: number;
  readonly organizationId?: string;
  readonly projectId?: string;
  readonly createdAt?: number;
}

/** The trusted scope a verification attestation is evaluated against. */
export interface QaVerificationScope {
  readonly organizationId: string;
  readonly projectId: string;
  readonly now: number;
  readonly maxAgeMs?: number;
}

/** A single bounded verification failure. */
export interface QaEvidenceFailure {
  readonly code: InteropErrorCode;
  readonly detail: string;
}

/** Result of evaluating a QA evidence reference. Never a compliance verdict. */
export interface QaEvidenceVerificationResult {
  readonly ok: boolean;
  readonly failures: readonly QaEvidenceFailure[];
}

const SHA256_HEX = /^[0-9a-f]{64}$/i;

/** Mirror of QUALIVANTA `normalizeDigest` — strips an optional `sha256:` scheme. */
export function normalizeDigest(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.trim().toLowerCase();
  return trimmed.startsWith('sha256:') ? trimmed.slice('sha256:'.length) : trimmed;
}

/** Mirror of QUALIVANTA `isSha256Hex`. */
export function isSha256Hex(value: string | null | undefined): boolean {
  return SHA256_HEX.test(normalizeDigest(value));
}

// ---------------------------------------------------------------------------
// Raw-artifact rejection.
//
// A governed evidence record is metadata + a secure reference. The artifact
// bytes never leave QUALIVANTA. Any payload carrying artifact content is
// rejected before it can be forwarded.
// ---------------------------------------------------------------------------
const RAW_ARTIFACT_KEYS: readonly string[] = Object.freeze([
  'raw',
  'rawContent',
  'rawEvidence',
  'artifactBytes',
  'artifactContent',
  'blob',
  'content',
  'fileContents',
  'documentBody',
  'screenshotBytes',
  'buffer',
]);

export function assertNoRawArtifactPayload(payload: unknown, path = 'payload'): void {
  if (payload === null || typeof payload !== 'object') return;
  if (Array.isArray(payload)) {
    payload.forEach((item, i) => assertNoRawArtifactPayload(item, `${path}[${i}]`));
    return;
  }
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (RAW_ARTIFACT_KEYS.includes(key) && value !== undefined && value !== null) {
      failInterop(
        'QA_EVIDENCE_RAW_PAYLOAD_REJECTED',
        `${path}.${key} carries raw artifact content; a governed evidence record is metadata and a secure reference only`,
      );
    }
    assertNoRawArtifactPayload(value, `${path}.${key}`);
  }
}

// ---------------------------------------------------------------------------
// Verification evaluation — mirrors QUALIVANTA `verificationRowFailures`.
// ---------------------------------------------------------------------------
export function evaluateQaEvidence(
  metadata: QaEvidenceMetadata,
  attestation: EvidenceVerificationAttestation,
  scope: QaVerificationScope,
): QaEvidenceVerificationResult {
  const failures: QaEvidenceFailure[] = [];

  if (attestation.evidenceId !== metadata.evidenceId) {
    failures.push({
      code: 'QA_EVIDENCE_TENANT_MISMATCH',
      detail: 'attestation.evidenceId does not match the evidence record',
    });
  }
  if (attestation.status !== 'VERIFIED') {
    failures.push({
      code: 'QA_EVIDENCE_INTEGRITY_UNVERIFIED',
      detail: `artifact verification status is ${attestation.status}, not VERIFIED`,
    });
  }
  if (attestation.method !== 'BYTE_VERIFIED') {
    failures.push({
      code: 'QA_EVIDENCE_METADATA_ONLY',
      detail: `verification method is ${attestation.method}; only BYTE_VERIFIED backs governed evidence`,
    });
  }
  if (
    attestation.organizationId !== undefined &&
    attestation.organizationId !== scope.organizationId
  ) {
    failures.push({
      code: 'QA_EVIDENCE_TENANT_MISMATCH',
      detail: 'attestation organization scope does not match the trusted scope',
    });
  }
  if (attestation.projectId !== undefined && attestation.projectId !== scope.projectId) {
    failures.push({
      code: 'QA_EVIDENCE_TENANT_MISMATCH',
      detail: 'attestation project scope does not match the trusted scope',
    });
  }

  const persisted = normalizeDigest(metadata.integrityHash);
  const expected = normalizeDigest(attestation.expectedDigest);
  const computed = normalizeDigest(attestation.computedDigest);
  if (!isSha256Hex(persisted)) {
    failures.push({
      code: 'QA_EVIDENCE_DIGEST_MISMATCH',
      detail: 'evidence integrityHash is missing or not a SHA-256 hex digest',
    });
  } else if (expected !== persisted || computed !== persisted) {
    failures.push({
      code: 'QA_EVIDENCE_DIGEST_MISMATCH',
      detail: 'expected/computed verification digests do not equal the persisted integrity hash',
    });
  }

  if (typeof attestation.verifiedAt !== 'number' || !Number.isFinite(attestation.verifiedAt)) {
    failures.push({
      code: 'QA_EVIDENCE_INTEGRITY_UNVERIFIED',
      detail: 'attestation has no verification timestamp',
    });
  } else {
    const maxAge = scope.maxAgeMs ?? QA_VERIFICATION_MAX_AGE_MS;
    if (attestation.verifiedAt > scope.now + QA_VERIFICATION_CLOCK_SKEW_MS) {
      failures.push({
        code: 'QA_EVIDENCE_FUTURE_DATED',
        detail: 'verification timestamp is in the future beyond the tolerated clock skew',
      });
    } else if (scope.now - attestation.verifiedAt > maxAge) {
      failures.push({
        code: 'QA_EVIDENCE_STALE',
        detail: 'verification timestamp is older than the maximum verification age',
      });
    }
  }

  return Object.freeze({ ok: failures.length === 0, failures: Object.freeze(failures) });
}

// ---------------------------------------------------------------------------
// Governed evidence record projection.
// ---------------------------------------------------------------------------
export interface QaGovernedEvidenceInput {
  readonly metadata: QaEvidenceMetadata;
  readonly attestation: EvidenceVerificationAttestation;
  readonly scope: QaVerificationScope;
  /** Provenance fields QUALIVANTA publishes; optional, metadata only. */
  readonly provenance?: Readonly<Record<string, string>>;
}

/**
 * The governed `evidence.record` payload. Metadata + secure reference only.
 * Carries NO verdict field and NO raw artifact.
 */
export interface GovernedQaEvidenceRecord {
  /** Secure reference — satisfies the governed client's raw-evidence guard. */
  readonly reference: string;
  readonly source: 'QUALIVANTA';
  readonly contractVersion: string;
  readonly evidenceId: string;
  readonly evidenceType: string;
  readonly environment: string;
  readonly collectedAt: string;
  readonly expiresAt: string | null;
  readonly freshnessStatus: QaEvidenceFreshness;
  readonly validationStatus: QaEvidenceValidation;
  readonly integrityHash: string;
  readonly verification: {
    readonly verificationId?: string;
    readonly status: QaArtifactVerificationStatus;
    readonly method: QaEvidenceVerificationLevel;
    readonly verifiedAt: number;
    readonly verifierId?: string;
  };
  readonly testRunId?: string;
  readonly testResultId?: string;
  readonly provenance?: Readonly<Record<string, string>>;
}

/**
 * Project a QUALIVANTA QA evidence reference into a governed `evidence.record`
 * payload. Fails closed — throws InteropContractError — on any unverified,
 * metadata-only, stale, mismatched, reference-less or raw-artifact input.
 */
export function toGovernedQaEvidenceRecord(
  input: QaGovernedEvidenceInput,
): GovernedQaEvidenceRecord {
  const { metadata, attestation, scope } = input;

  requireNonEmpty(metadata.evidenceId, 'metadata.evidenceId', 'QA_EVIDENCE_MISSING_REFERENCE');
  requireNonEmpty(metadata.evidenceType, 'metadata.evidenceType', 'QA_EVIDENCE_MISSING_REFERENCE');
  requireNonEmpty(metadata.environment, 'metadata.environment', 'QA_EVIDENCE_MISSING_REFERENCE');
  requireNonEmpty(
    metadata.secureExternalReference,
    'metadata.secureExternalReference',
    'QA_EVIDENCE_MISSING_REFERENCE',
  );

  assertNoRawArtifactPayload(metadata as unknown as Record<string, unknown>, 'metadata');
  assertNoRawArtifactPayload(attestation as unknown as Record<string, unknown>, 'attestation');
  if (input.provenance) {
    assertNoRawArtifactPayload(input.provenance, 'provenance');
  }

  const result = evaluateQaEvidence(metadata, attestation, scope);
  const first = result.failures[0];
  if (first) failInterop(first.code, first.detail);

  const reference = metadata.secureExternalReference as string;
  const integrityHash = normalizeDigest(metadata.integrityHash);

  const record: GovernedQaEvidenceRecord = {
    reference,
    source: 'QUALIVANTA',
    contractVersion: QA_EVIDENCE_CONTRACT_VERSION,
    evidenceId: metadata.evidenceId,
    evidenceType: metadata.evidenceType,
    environment: metadata.environment,
    collectedAt: metadata.collectedAt,
    expiresAt: metadata.expiresAt,
    freshnessStatus: metadata.freshnessStatus,
    validationStatus: metadata.validationStatus,
    integrityHash,
    verification: {
      ...(attestation.verificationId ? { verificationId: attestation.verificationId } : {}),
      status: attestation.status,
      method: attestation.method,
      verifiedAt: attestation.verifiedAt as number,
      ...(attestation.verifierId ? { verifierId: attestation.verifierId } : {}),
    },
    ...(metadata.testRunId ? { testRunId: metadata.testRunId } : {}),
    ...(metadata.testResultId ? { testResultId: metadata.testResultId } : {}),
    ...(input.provenance ? { provenance: Object.freeze({ ...input.provenance }) } : {}),
  };

  return Object.freeze(record);
}

/**
 * QUALIVANTA `goldClaimBoundary()`. `GOLD` is QUALIVANTA release assurance and
 * is NOT an external accreditation. Consumed as a disclaimer; never re-asserted
 * as a certification.
 */
export const QA_GOLD_CLAIM_BOUNDARY = Object.freeze({
  state: 'GOLD',
  disclaimer:
    'GOLD is QUALIVANTA release assurance. It is not SOC 2, ISO, FedRAMP, HIPAA, or any other external accreditation.',
  externalAccreditation: false,
} as const);
