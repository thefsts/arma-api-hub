// Phase 1A/1B reconciliation invariants (P0 Chat 2, 2026-12-27).
//
// This suite locks in the machine-checkable claims made by the Phase 1A/1B
// reconciliation report:
//
//   1. the cross-system integration config indexes exactly four counterpart
//      contracts, including the new REGIVANTA operational-ack contract;
//   2. the Compliance Core and AI Hub contracts carry a phase1aReconciliation
//      block whose SHAs are 40-char hex or null and whose honesty flags hold
//      (no invented endpoint, live interoperability NOT PROVEN);
//   3. the REGIVANTA contract is fail-closed: no HTTP path, credential
//      reference only, trusted issuer/key UNCONFIRMED, four receiving-side
//      blockers;
//   4. the Phase 1A/1B evidence documents referenced by the report exist.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

function readJson(rel: string): Json {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
}

const SHA = /^[0-9a-f]{40}$/;

const config = readJson('contracts/integration/cross-system-integration-config.json');
const core = readJson('contracts/compliance-core/core-invocation-contract.json');
const aiHub = readJson('contracts/ai-hub/ai-hub-connector-contract.json');
const qualivanta = readJson(
  'contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json',
);
const regivanta = readJson('contracts/regivanta/regivanta-operational-ack-contract.json');

describe('phase 1A/1B — integration config indexes four counterpart contracts', () => {
  it('lists exactly the four counterpart contracts', () => {
    const ids = (config.counterpartContracts as Json[]).map((c) => c.contractId);
    expect(ids).toEqual([
      'FSTS-ARMA-API-HUB-CORE-INVOCATION',
      'FSTS-ARMA-API-HUB-AI-HUB-CONNECTOR',
      'FSTS-ARMA-API-HUB-QUALIVANTA-DEVELOPMENT-EVIDENCE-EXCHANGE',
      'FSTS-ARMA-API-HUB-REGIVANTA-OPERATIONAL-ACK',
    ]);
  });

  it('includes the four REGIVANTA blockers in the consolidated list', () => {
    const blockerIds = (config.receivingSideBlockers as Json[]).map((b) => b.blockerId ?? b.id);
    for (const id of [
      'REGIVANTA-AUTH-CONFIRM',
      'REGIVANTA-ACK-CONTRACT',
      'REGIVANTA-BRIDGE-PRESERVATION',
      'REGIVANTA-RECEIPT-KEY',
    ]) {
      expect(blockerIds).toContain(id);
    }
  });
});

describe('phase 1A/1B — Compliance Core reconciliation block', () => {
  const block = core.phase1aReconciliation as Json;

  it('exists and records the 404 access boundary honestly', () => {
    expect(block).toBeTruthy();
    expect(block.reviewedOn).toBe('2026-12-27');
    expect(block.coreRepositoryAccess.accessibleFromThisLane).toBe(false);
    expect(block.coreRepositoryAccess.httpStatus).toBe(404);
  });

  it('pins the newest observable Core authority as a 40-char SHA', () => {
    expect(SHA.test(block.newestObservableCoreAuthority.coreMain)).toBe(true);
    expect(SHA.test(block.newestObservableCoreAuthority.corePinnedRegistry)).toBe(true);
  });

  it('declares no invented HTTP endpoint and NOT PROVEN live interop', () => {
    expect(block.noInventedEndpoint).toBe(true);
    expect(block.liveInteroperability).toBe('NOT PROVEN');
    expect(block.contractReconciliation.httpEndpointsDeclared).toBe(false);
    expect(block.contractReconciliation.declaredHttpPaths).toEqual([]);
    expect(block.contractReconciliation.invocationSurface).toBe('CONVEX_SERVICE_FUNCTION');
    expect(block.contractReconciliation.entrypoints).toBe(6);
    expect(block.contractReconciliation.operations).toBe(26);
    expect(block.contractReconciliation.routable).toBe(19);
    expect(block.contractReconciliation.unroutable).toBe(7);
  });
});

describe('phase 1A/1B — AI Hub reconciliation block', () => {
  const block = aiHub.phase1aReconciliation as Json;

  it('exists and pins the AI Hub main SHA', () => {
    expect(block).toBeTruthy();
    expect(block.reviewedOn).toBe('2026-12-27');
    expect(SHA.test(block.aiHubMain)).toBe(true);
  });

  it('records the discrepancy as evidenced but pending owner confirmation, fail-closed', () => {
    expect(block.discrepancyResolution.status).toBe('EVIDENCE_RESOLVED_PENDING_OWNER_CONFIRMATION');
    expect(block.discrepancyResolution.hubBehaviourUntilResolved).toBe('FAIL_CLOSED');
    expect(block.discrepancyResolution.noEndpointInvented).toBe(true);
    expect(block.liveInteroperability).toBe('NOT PROVEN');
  });

  it('records the newly verified AI Hub evidence paths', () => {
    expect(block.newlyVerifiedEvidence.apiHubIntegrationDoc.path).toBe(
      'docs/integrations/API-HUB.md',
    );
    expect(block.newlyVerifiedEvidence.integrationGateway.path).toBe(
      'services/integration-gateway/src/index.ts',
    );
    expect(block.newlyVerifiedEvidence.serviceIdentityModel.path).toBe(
      'packages/security/src/service-identity.ts',
    );
  });
});

describe('phase 1A/1B — QUALIVANTA boundary references', () => {
  it('records counterpart boundary references without claiming authority', () => {
    const refs = qualivanta.counterpartBoundaryReferences as Json;
    expect(refs).toBeTruthy();
    expect(refs.aiHubQualivantaBoundary.repository).toBe('thefsts/fsts-ai-hub');
    expect(SHA.test(refs.aiHubQualivantaBoundary.sha)).toBe(true);
    expect(refs.regivantaBridgePreservation.contract).toBe('fts-assurance-bridge/v1');
    // REGIVANTA is not accessible from this lane, so the SHA stays null.
    expect(refs.regivantaBridgePreservation.sha).toBeNull();
  });
});

describe('phase 1A/1B — REGIVANTA operational-ack contract is fail-closed', () => {
  it('declares its identity and versions', () => {
    expect(regivanta.contractId).toBe('FSTS-ARMA-API-HUB-REGIVANTA-OPERATIONAL-ACK');
    expect(regivanta.contractVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(regivanta.referenceDate).toBe('2026-12-27');
    expect(regivanta.declaredIdentity.productId).toBe('regivanta');
    expect(regivanta.declaredIdentity.serviceIdentityId).toBe('svc-regivanta-operations');
    expect(regivanta.declaredIdentity.directCoreAccess).toBe(false);
  });

  it('uses the Hub governed ingress with credential-reference-only auth', () => {
    expect(regivanta.authentication.surface).toBe('HUB_GOVERNED_INGRESS');
    expect(regivanta.authentication.hubGovernedIngressPath).toBe('/v1/dispatch');
    expect(regivanta.authentication.credentialReferenceOnly).toBe(true);
    expect(regivanta.authentication.rawCredentialAccepted).toBe(false);
  });

  it('declares no HTTP ack path and unconfirmed issuer/key', () => {
    const ack = regivanta.operationalAcknowledgement;
    expect(ack.transport.httpPath).toBeNull();
    expect(ack.transport.failClosed).toBe(true);
    expect(ack.acknowledgementReceipt.trustedIssuer.value).toBeNull();
    expect(ack.acknowledgementReceipt.trustedIssuer.status).toBe('UNCONFIRMED');
    expect(ack.acknowledgementReceipt.trustedKey.value).toBeNull();
    expect(ack.acknowledgementReceipt.trustedKey.status).toBe('UNCONFIRMED');
    expect(ack.acknowledgementReceipt.acceptedIsNotCompleted).toBe(true);
    expect(ack.acknowledgementReceipt.failureReasons).toHaveLength(11);
  });

  it('carries the four REGIVANTA receiving-side blockers', () => {
    const ids = (regivanta.receivingSideBlockers as Json[]).map((b) => b.id);
    expect(ids).toEqual([
      'REGIVANTA-AUTH-CONFIRM',
      'REGIVANTA-ACK-CONTRACT',
      'REGIVANTA-BRIDGE-PRESERVATION',
      'REGIVANTA-RECEIPT-KEY',
    ]);
    for (const blocker of regivanta.receivingSideBlockers as Json[]) {
      expect(blocker.status).toBe('BLOCKED');
    }
  });

  it('preserves the direct QUALIVANTA-REGIVANTA assurance bridge', () => {
    expect(regivanta.preservedExistingBridge.contract).toBe('fts-assurance-bridge/v1');
    expect(regivanta.preservedExistingBridge.sha).toBeNull();
  });
});

describe('phase 1A/1B — evidence documents exist', () => {
  const docs = [
    'docs/integration/PHASE1A-PHASE1B-RECONCILIATION-2026-12-27.md',
    'docs/integration/PHASE1B-AI-HUB-REUSE-RECORD.md',
    'docs/integration/CREDENTIAL-REVOCATION-RECEIPT-VERIFICATION.md',
    'docs/integration/AI-HUB-RECONCILIATION.md',
    'docs/integration/IDENTIFIER-CONVENTIONS.md',
  ];

  for (const doc of docs) {
    it(`exists: ${doc}`, () => {
      expect(existsSync(join(ROOT, doc))).toBe(true);
    });
  }
});
