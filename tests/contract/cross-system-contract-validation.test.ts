// Cross-system contract validation + compatibility regression (P0 Chat 2, item 9).
//
// The two cross-system contract records in this repository are the machine-readable
// authority for the Hub <-> Compliance Core and Hub <-> AI Hub boundaries:
//
//   contracts/compliance-core/core-invocation-contract.json
//   contracts/ai-hub/ai-hub-connector-contract.json
//
// This suite proves, automatically, that:
//
//   1. each contract is well-formed and versioned;
//   2. the Core invocation contract's registry projection agrees with the
//      vendored authoritative Core registry (26 / 19 routable / 7 unroutable,
//      22 Core scopes, 8 Hub scopes, 11 governed actions) and with the
//      vendored service contract (6 entrypoints, version negotiation);
//   3. the Core invocation contract invents NO HTTP endpoint
//      (httpEndpointsDeclared=false, declaredHttpPaths=[]);
//   4. the receipt-trust failure vocabulary in both contracts equals the real
//      ReceiptVerificationFailureReason union and the real receipt constants
//      (schema version, freshness, acceptance-is-not-completion);
//   5. both contracts fail closed on every unconfirmed receiving-side value
//      (null path, empty operation names, UNCONFIRMED issuer/key, BLOCKED
//      blockers) and never claim proven live interoperability;
//   6. the AI Hub discrepancy record carries the verified evidence
//      (/v1/service-requests VERIFIED_ABSENT, /v1/operations
//      VERIFIED_AI_HUB_CLIENT_CONNECTOR, /v1/dispatch VERIFIED_PRESENT_IN_HUB_CODE);
//   7. the two contracts are mutually compatible: same contractVersion, same
//      reviewed SHAs, same review date, same receipt vocabulary.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION,
  RECEIPT_DEFAULT_MAX_AGE_MS,
  RECEIPT_FUTURE_SKEW_MS,
  RECEIPT_SCHEMA_VERSION,
} from '@arma/compliance-core-client';

const ROOT = process.cwd();

const readJson = <T>(rel: string): T => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as T;

interface CoreContract {
  readonly contractId: string;
  readonly contractVersion: string;
  readonly referenceDate: string;
  readonly recordStatus: string;
  readonly invocationSurface: {
    readonly kind: string;
    readonly httpEndpointsDeclared: boolean;
    readonly declaredHttpPaths: readonly string[];
    readonly entrypoints: Record<string, string>;
  };
  readonly receiptSigning: {
    readonly acceptanceIsNotCompletion: boolean;
    readonly acceptanceIsNotVerdict: boolean;
    readonly failureReasons: readonly string[];
    readonly statuses: readonly string[];
    readonly trustedIssuerRequired: boolean;
    readonly trustedKeyIdRequired: boolean;
  };
  readonly versionCompatibility: {
    readonly contractVersion: string;
    readonly apiVersion: string;
    readonly supportedApiVersions: readonly string[];
    readonly wireToCoreVersion: Record<string, string>;
  };
  readonly registry: {
    readonly operations: number;
    readonly coreScopes: number;
    readonly hubScopes: number;
    readonly governedActions: number;
    readonly routable: number;
    readonly unroutable: readonly string[];
    readonly unmappedOperationsActivated: boolean;
  };
  readonly honestyInvariants: readonly string[];
  readonly receivingSideBlockers: readonly {
    readonly id: string;
    readonly status: string;
    readonly owner: string;
  }[];
  readonly lastReviewed: string;
  readonly reviewedAgainst: Record<string, string>;
  readonly confirmationStatus: {
    readonly state: string;
    readonly liveInteroperability: string;
  };
}

interface AiHubContract {
  readonly contractId: string;
  readonly contractVersion: string;
  readonly referenceDate: string;
  readonly canonicalConnectorRequest: {
    readonly routing: { readonly httpPath: string | null };
    readonly operationNames: { readonly declared: readonly string[] };
  };
  readonly signedReceiptTrust: {
    readonly subjectTypeRequired: string;
    readonly freshness: { readonly maxAgeMs: number; readonly futureSkewMs: number };
    readonly failureReasons: readonly string[];
    readonly trustedIssuer: { readonly value: string | null; readonly status: string };
    readonly trustedKey: { readonly value: string | null; readonly status: string };
  };
  readonly acceptedVersusCompleted: {
    readonly invariant: string;
    readonly acceptedStatuses: readonly string[];
    readonly rejectedStatuses: readonly string[];
  };
  readonly versionCompatibility: {
    readonly contractVersion: string;
    readonly schemaVersion: string;
    readonly supportedApiVersions: readonly string[];
    readonly unsupportedVersionCode: string;
  };
  readonly receivingSideBlockers: readonly {
    readonly id: string;
    readonly status: string;
    readonly owner: string;
  }[];
  readonly contractDiscrepancy: {
    readonly id: string;
    readonly status: string;
    readonly candidateSurfaces: readonly {
      readonly path: string;
      readonly verification: string;
    }[];
    readonly hubBehaviourUntilResolved: string;
  };
  readonly lastReviewed: string;
  readonly reviewedAgainst: Record<string, string>;
}

const core = readJson<CoreContract>('contracts/compliance-core/core-invocation-contract.json');
const aiHub = readJson<AiHubContract>('contracts/ai-hub/ai-hub-connector-contract.json');

// The real receipt-verification failure vocabulary, mirrored from
// packages/compliance-core-client/src/core-transport.ts (ReceiptVerificationFailureReason).
const RECEIPT_FAILURE_REASONS = [
  'RECEIPT_MALFORMED',
  'RECEIPT_SCHEMA_VERSION_UNSUPPORTED',
  'RECEIPT_ISSUER_UNTRUSTED',
  'RECEIPT_KEY_UNTRUSTED',
  'RECEIPT_REQUEST_BINDING_MISMATCH',
  'RECEIPT_CORRELATION_MISMATCH',
  'RECEIPT_BODY_HASH_MISMATCH',
  'RECEIPT_HASH_MISMATCH',
  'RECEIPT_SIGNATURE_INVALID',
  'RECEIPT_STATUS_INCONSISTENT',
  'RECEIPT_STALE',
];

// Vendored authoritative Core registry (contracts/compliance-core/core-handoff).
interface VendoredContract {
  readonly contractVersion: string;
  readonly supportedApiVersions: readonly string[];
  readonly defaultApiVersion: string;
  readonly wireToCoreVersion: Record<string, string>;
  readonly entrypoints: Record<string, string>;
}
interface VendoredOperationRegistry {
  readonly counts: { readonly operations: number; readonly governedActions: number };
  readonly operations: readonly { readonly operationId: string }[];
}
interface VendoredScopeRegistry {
  readonly counts: { readonly coreScopes: number; readonly hubScopes: number };
  readonly coreScopes: readonly string[];
  readonly hubScopeToCoreScopes: Record<string, readonly string[]>;
}
interface OperationHubScope {
  readonly counts: {
    readonly operations: number;
    readonly routable: number;
    readonly unroutable: number;
  };
  readonly operations: Record<string, { readonly hubScopes: readonly string[] }>;
}

const CORE_HANDOFF = 'contracts/compliance-core/core-handoff/registry/service';
const vendoredContract = readJson<VendoredContract>(`${CORE_HANDOFF}/contract.json`);
const vendoredOps = readJson<VendoredOperationRegistry>(`${CORE_HANDOFF}/operation-registry.json`);
const vendoredScopes = readJson<VendoredScopeRegistry>(`${CORE_HANDOFF}/scope-registry.json`);
const hubScope = readJson<OperationHubScope>('contracts/governed-product/operation-hub-scope.json');

const UNROUTABLE = [
  'exception.request',
  'exception.decide',
  'remediation.create',
  'remediation.action.record',
  'remediation.close',
  'remediation.reopen',
  'readiness.snapshot.record',
];

describe('cross-system contract records — well-formedness and versioning', () => {
  it('both contract records declare a contractId, contractVersion 1.0.0 and a review date', () => {
    for (const c of [core, aiHub]) {
      expect(typeof c.contractId).toBe('string');
      expect(c.contractId.length).toBeGreaterThan(0);
      expect(c.contractVersion).toBe('1.0.0');
      expect(c.referenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.lastReviewed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('the two contracts are mutually compatible (same version, SHAs, review date)', () => {
    expect(core.contractVersion).toBe(aiHub.contractVersion);
    expect(core.referenceDate).toBe(aiHub.referenceDate);
    expect(core.lastReviewed).toBe(aiHub.lastReviewed);
    expect(core.reviewedAgainst.hubMain).toBe(aiHub.reviewedAgainst.hubMain);
    expect(core.reviewedAgainst.convergenceCandidate).toBe(
      aiHub.reviewedAgainst.convergenceCandidate,
    );
    expect(core.reviewedAgainst.hubMain).toMatch(/^[0-9a-f]{40}$/);
    expect(core.reviewedAgainst.convergenceCandidate).toMatch(/^[0-9a-f]{40}$/);
    expect(aiHub.reviewedAgainst.aiHubMain).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('Compliance Core invocation contract — registry and surface', () => {
  it('projects the vendored authoritative Core registry verbatim', () => {
    expect(core.registry.operations).toBe(26);
    expect(core.registry.operations).toBe(vendoredOps.counts.operations);
    expect(core.registry.operations).toBe(vendoredOps.operations.length);
    expect(core.registry.governedActions).toBe(11);
    expect(core.registry.governedActions).toBe(vendoredOps.counts.governedActions);
    expect(core.registry.coreScopes).toBe(22);
    expect(core.registry.coreScopes).toBe(vendoredScopes.counts.coreScopes);
    expect(core.registry.coreScopes).toBe(vendoredScopes.coreScopes.length);
    expect(core.registry.hubScopes).toBe(8);
    expect(core.registry.hubScopes).toBe(vendoredScopes.counts.hubScopes);
    expect(core.registry.hubScopes).toBe(Object.keys(vendoredScopes.hubScopeToCoreScopes).length);
  });

  it('preserves the 19 routable / 7 unroutable split and activates nothing unmapped', () => {
    expect(core.registry.routable).toBe(19);
    expect(core.registry.routable).toBe(hubScope.counts.routable);
    expect(core.registry.unroutable.length).toBe(7);
    expect(core.registry.unroutable.length).toBe(hubScope.counts.unroutable);
    expect([...core.registry.unroutable].sort()).toEqual([...UNROUTABLE].sort());
    expect(core.registry.unmappedOperationsActivated).toBe(false);

    const projectedUnroutable = Object.entries(hubScope.operations)
      .filter(([, v]) => v.hubScopes.length === 0)
      .map(([id]) => id)
      .sort();
    expect(projectedUnroutable).toEqual([...UNROUTABLE].sort());
  });

  it('declares the six vendored Core service-function entrypoints and no HTTP endpoint', () => {
    expect(core.invocationSurface.kind).toBe('CONVEX_SERVICE_FUNCTION');
    expect(core.invocationSurface.httpEndpointsDeclared).toBe(false);
    expect(core.invocationSurface.declaredHttpPaths).toEqual([]);
    expect(Object.keys(core.invocationSurface.entrypoints).sort()).toEqual([
      'contract',
      'describe',
      'health',
      'invoke',
      'readiness',
      'registerContracts',
    ]);
    expect(core.invocationSurface.entrypoints).toEqual(vendoredContract.entrypoints);
    for (const value of Object.values(core.invocationSurface.entrypoints)) {
      expect(value.startsWith('service.'), value).toBe(true);
      expect(value).not.toMatch(/^https?:\/\//);
    }
  });

  it('matches the vendored version negotiation and keeps the three version axes distinct', () => {
    expect(core.versionCompatibility.contractVersion).toBe(vendoredContract.contractVersion);
    expect(core.versionCompatibility.apiVersion).toBe(vendoredContract.defaultApiVersion);
    expect(core.versionCompatibility.supportedApiVersions).toEqual(
      vendoredContract.supportedApiVersions,
    );
    expect(core.versionCompatibility.wireToCoreVersion).toEqual(vendoredContract.wireToCoreVersion);
  });
});

describe('receipt trust vocabulary agrees with the real code', () => {
  it('the real receipt constants are what both contracts claim', () => {
    expect(RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION).toBe(true);
    expect(RECEIPT_SCHEMA_VERSION).toBe('1.0.0');
    expect(RECEIPT_DEFAULT_MAX_AGE_MS).toBe(300_000);
    expect(RECEIPT_FUTURE_SKEW_MS).toBe(30_000);
  });

  it('both contracts list the exact real receipt failure reasons', () => {
    expect([...core.receiptSigning.failureReasons].sort()).toEqual(
      [...RECEIPT_FAILURE_REASONS].sort(),
    );
    expect([...aiHub.signedReceiptTrust.failureReasons].sort()).toEqual(
      [...RECEIPT_FAILURE_REASONS].sort(),
    );
  });

  it('freshness values in the AI Hub contract equal the real receipt constants', () => {
    expect(aiHub.signedReceiptTrust.freshness.maxAgeMs).toBe(RECEIPT_DEFAULT_MAX_AGE_MS);
    expect(aiHub.signedReceiptTrust.freshness.futureSkewMs).toBe(RECEIPT_FUTURE_SKEW_MS);
  });

  it('acceptance is never completion in either contract', () => {
    expect(core.receiptSigning.acceptanceIsNotCompletion).toBe(true);
    expect(core.receiptSigning.acceptanceIsNotVerdict).toBe(true);
    expect(aiHub.acceptedVersusCompleted.invariant).toBe('RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION');
    expect(aiHub.acceptedVersusCompleted.acceptedStatuses).toEqual(['ACCEPTED', 'DUPLICATE']);
    expect(aiHub.acceptedVersusCompleted.rejectedStatuses).toEqual(['REJECTED', 'DEAD_LETTERED']);
    expect(core.receiptSigning.statuses).toEqual([
      'ACCEPTED',
      'DUPLICATE',
      'REJECTED',
      'DEAD_LETTERED',
    ]);
    expect(core.honestyInvariants).toContain('ACCEPTED != COMPLETED');
    expect(core.honestyInvariants).toContain('RECEIVED != APPLIED');
  });
});

describe('both contracts fail closed on unconfirmed receiving-side values', () => {
  it('the AI Hub contract invents no path, operation name, issuer or key', () => {
    expect(aiHub.canonicalConnectorRequest.routing.httpPath).toBeNull();
    expect(aiHub.canonicalConnectorRequest.operationNames.declared).toEqual([]);
    expect(aiHub.signedReceiptTrust.trustedIssuer.value).toBeNull();
    expect(aiHub.signedReceiptTrust.trustedIssuer.status).toBe('UNCONFIRMED');
    expect(aiHub.signedReceiptTrust.trustedKey.value).toBeNull();
    expect(aiHub.signedReceiptTrust.trustedKey.status).toBe('UNCONFIRMED');
    expect(aiHub.signedReceiptTrust.subjectTypeRequired).toBe('SERVICE_REQUEST');
  });

  it('the Core contract requires a trusted issuer and key id', () => {
    expect(core.receiptSigning.trustedIssuerRequired).toBe(true);
    expect(core.receiptSigning.trustedKeyIdRequired).toBe(true);
  });

  it('every receiving-side blocker is BLOCKED and owned by a named PM', () => {
    for (const blocker of [...core.receivingSideBlockers, ...aiHub.receivingSideBlockers]) {
      expect(blocker.status).toBe('BLOCKED');
      expect(blocker.owner.length).toBeGreaterThan(0);
      expect(blocker.id.length).toBeGreaterThan(0);
    }
    expect(core.receivingSideBlockers.map((b) => b.id).sort()).toEqual([
      'CORE-46-AUTH-CONFIRM',
      'CORE-46-CREDENTIAL-RESOLUTION',
      'CORE-46-DEPLOYMENT',
      'CORE-46-RECEIPT-KEY',
    ]);
    expect(aiHub.receivingSideBlockers.map((b) => b.id).sort()).toEqual([
      'AIHUB-10-CONNECTOR-CONTRACT',
      'AIHUB-10-ISSUER-KEY-ROTATION',
      'AIHUB-10-OPERATION-NAMES',
      'AIHUB-10-SERVICE-IDENTITY',
    ]);
  });

  it('neither contract claims proven live interoperability', () => {
    expect(core.confirmationStatus.state).toBe('PARTIALLY_CONFIRMED_FAIL_CLOSED');
    expect(core.confirmationStatus.liveInteroperability).toMatch(/NOT PROVEN/);
    expect(aiHub.contractDiscrepancy.hubBehaviourUntilResolved).toMatch(/^FAIL_CLOSED/);
  });
});

describe('AI Hub discrepancy record carries the verified evidence', () => {
  it('records the verified verification status of each candidate surface', () => {
    const byPath = Object.fromEntries(
      aiHub.contractDiscrepancy.candidateSurfaces.map((s) => [s.path, s.verification]),
    );
    expect(byPath['/v1/dispatch']).toMatch(/^VERIFIED_PRESENT_IN_HUB_CODE/);
    expect(byPath['/v1/operations']).toMatch(/^VERIFIED_AI_HUB_CLIENT_CONNECTOR/);
    expect(byPath['/v1/service-requests']).toMatch(/^VERIFIED_ABSENT/);
    expect(aiHub.contractDiscrepancy.status).toBe('EVIDENCE_RESOLVED_PENDING_OWNER_CONFIRMATION');
    expect(aiHub.contractDiscrepancy.id).toBe('AIHUB-10-OPERATIONS-VS-SERVICE-REQUESTS');
  });

  it('the AI Hub contract version compatibility is self-consistent', () => {
    expect(aiHub.versionCompatibility.contractVersion).toBe('1.0.0');
    expect(aiHub.versionCompatibility.schemaVersion).toBe('1.0.0');
    expect(aiHub.versionCompatibility.supportedApiVersions).toEqual(['1.0.0']);
    expect(aiHub.versionCompatibility.unsupportedVersionCode).toBe('UNSUPPORTED_VERSION');
  });
});

interface QualivantaEvidenceExchange {
  readonly contractId: string;
  readonly contractVersion: string;
  readonly testIdentity: {
    readonly manifestRef: string;
    readonly productId: string;
    readonly supportedEnvironments: readonly string[];
    readonly directCoreAccess: boolean;
    readonly isReferenceAdapter: boolean;
  };
  readonly evidenceExchange: {
    readonly transport: { readonly httpPath: string | null; readonly failClosed: boolean };
    readonly referencesAndDigestsOnly: boolean;
    readonly rawEvidencePayloadsAllowed: boolean;
    readonly evidenceClasses: readonly string[];
    readonly resultStatusVocabulary: readonly string[];
    readonly evidenceManifest: {
      readonly manifestVersion: string;
      readonly hashAlgorithm: string;
      readonly requiredFields: readonly string[];
    };
    readonly redaction: { readonly valuesDisclosed: boolean };
    readonly environmentIdentity: {
      readonly environment: string;
      readonly deployment: string;
      readonly productionTargeting: boolean;
    };
  };
  readonly honestyInvariants: readonly string[];
  readonly receivingSideBlockers: readonly { readonly id: string; readonly status: string }[];
  readonly reviewedAgainst: Record<string, string | null>;
}

const qualivanta = readJson<QualivantaEvidenceExchange>(
  'contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json',
);

describe('QUALIVANTA DEVELOPMENT evidence-exchange contract', () => {
  it('is versioned and projects the DEVELOPMENT-only synthetic identity', () => {
    expect(qualivanta.contractId).toBe(
      'FSTS-ARMA-API-HUB-QUALIVANTA-DEVELOPMENT-EVIDENCE-EXCHANGE',
    );
    expect(qualivanta.contractVersion).toBe('1.0.0');
    expect(qualivanta.testIdentity.productId).toBe('qualivanta-development');
    expect(qualivanta.testIdentity.supportedEnvironments).toEqual(['DEVELOPMENT']);
    expect(qualivanta.testIdentity.directCoreAccess).toBe(false);
    expect(qualivanta.testIdentity.isReferenceAdapter).toBe(false);
    expect(qualivanta.testIdentity.manifestRef).toBe(
      'contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json',
    );
  });

  it('invents no endpoint and fails closed', () => {
    expect(qualivanta.evidenceExchange.transport.httpPath).toBeNull();
    expect(qualivanta.evidenceExchange.transport.failClosed).toBe(true);
    expect(qualivanta.reviewedAgainst.qualivantaMain).toBeNull();
  });

  it('exchanges references and digests only, never raw evidence or secret values', () => {
    expect(qualivanta.evidenceExchange.referencesAndDigestsOnly).toBe(true);
    expect(qualivanta.evidenceExchange.rawEvidencePayloadsAllowed).toBe(false);
    expect(qualivanta.evidenceExchange.redaction.valuesDisclosed).toBe(false);
    expect(qualivanta.evidenceExchange.evidenceManifest.manifestVersion).toBe('1.0.0');
    expect(qualivanta.evidenceExchange.evidenceManifest.hashAlgorithm).toBe('SHA-256');
  });

  it('keeps the closed evidence-class and result-status vocabularies', () => {
    expect(qualivanta.evidenceExchange.evidenceClasses).toEqual([
      'IN_PROCESS',
      'CONTRACT',
      'MOCKED',
      'LIVE',
      'BLOCKED',
    ]);
    expect(qualivanta.evidenceExchange.resultStatusVocabulary).toEqual([
      'PASS',
      'FAIL',
      'BLOCKED',
      'NOT_EXECUTED',
      'SKIPPED',
    ]);
  });

  it('never targets production and never claims a compliance/certification verdict', () => {
    expect(qualivanta.evidenceExchange.environmentIdentity.environment).toBe('DEVELOPMENT');
    expect(qualivanta.evidenceExchange.environmentIdentity.deployment).toBe(
      'merry-mockingbird-631',
    );
    expect(qualivanta.evidenceExchange.environmentIdentity.productionTargeting).toBe(false);
    expect(qualivanta.honestyInvariants).toContain('PASS != COMPLIANT');
    expect(qualivanta.honestyInvariants).toContain('READY != CERTIFIED');
    expect(qualivanta.honestyInvariants).toContain('BLOCKED != PASS');
  });

  it('records every QUALIVANTA-side dependency as BLOCKED', () => {
    expect(qualivanta.receivingSideBlockers.length).toBe(4);
    for (const blocker of qualivanta.receivingSideBlockers) {
      expect(blocker.status).toBe('BLOCKED');
    }
    expect(qualivanta.reviewedAgainst.hubMain).toBe(core.reviewedAgainst.hubMain);
    expect(qualivanta.reviewedAgainst.convergenceCandidate).toBe(
      core.reviewedAgainst.convergenceCandidate,
    );
  });
});
