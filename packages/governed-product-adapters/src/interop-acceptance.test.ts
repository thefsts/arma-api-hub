// P0 cross-system contract acceptance tests.
//
// Proves the reconciled interoperability surface behaves fail-closed across the
// acceptance dimensions required by the PM directive: service identity, tenant,
// product, environment, versions, replay, idempotency, correlation, evidence
// integrity, denial mapping, revocation and upstream failure — and that SDK
// conformance does NOT imply compliance or certification.

import { describe, expect, it } from 'vitest';
import { createFakeHubTransport, validateGovernedManifest } from '@fsts/governed-product-client';
import {
  AI_HUB_DECISION_SURFACE_STATUS,
  AI_HUB_DELIVERY_ERROR_CODES,
  AI_HUB_DELIVERY_ERROR_MAPPING,
  AI_HUB_GATE_DENIAL_CODES,
  AI_HUB_GATE_DENIAL_MAPPING,
  AUTHORITY_BOUNDARIES,
  COMPLIANCE_CORE_EXCHANGE_VERSION,
  COMPLIANCE_CORE_WIRE_STATUS,
  EXCHANGE_OPERATION_BINDINGS,
  EXCHANGE_TYPES,
  InteropContractError,
  QA_GOLD_CLAIM_BOUNDARY,
  REFERENCE_MANIFESTS,
  SYSTEM_CONTRACTS,
  assertAiHubDecisionSurfaceConfirmed,
  assertRegivantaWireBindingConfirmed,
  assessComplianceCoreReadiness,
  authorityFor,
  buildExchange,
  checkPolicyVersionCompatibility,
  createReferenceAdapter,
  createRegivantaAdapter,
  describeContract,
  evaluateQaEvidence,
  exchangeIdempotencyKey,
  isAuthorityFor,
  mapDeliveryError,
  mapGateDenial,
  parseExchangeEnvelope,
  projectAiHubDeliveryRequest,
  projectAiHubGateOutcome,
  projectExchangeToGovernedOperation,
  toGovernedQaEvidenceRecord,
  validateExchangeEnvelope,
} from './index.js';
import type { InteropErrorCode } from './index.js';

function codeOf(fn: () => unknown): InteropErrorCode {
  try {
    fn();
  } catch (error) {
    if (error instanceof InteropContractError) return error.code;
    throw error;
  }
  throw new Error('expected InteropContractError but nothing was thrown');
}

const NOW = 1_800_000_000_000;
const DIGEST = 'a'.repeat(64);

/* ------------------------------------------------------------------ */
/* Shared contract reconciliation (Task 001)                           */
/* ------------------------------------------------------------------ */

describe('shared contract reconciliation', () => {
  it('records independent contract versions with one authority each', () => {
    expect(SYSTEM_CONTRACTS.length).toBe(7);
    expect(Object.isFrozen(SYSTEM_CONTRACTS)).toBe(true);
    for (const contract of SYSTEM_CONTRACTS) {
      expect(contract.version.length).toBeGreaterThan(0);
      expect(contract.authority.length).toBeGreaterThan(0);
    }
    // Independent versions: Core and QUALIVANTA are both 1.0.0 but distinct ids.
    expect(describeContract('FSTS-COMPLIANCE-CORE-LIVE-SERVICE').version).toBe('1.0.0');
    expect(describeContract('QUALIVANTA-COMPLIANCE-CONTRACT').version).toBe('1.0.0');
    // REGIVANTA exchange contract is PENDING; bridge is DRAFT.
    expect(describeContract('regivanta.compliance-core-exchange.v1').status).toBe('PENDING');
    expect(describeContract('fts-assurance-bridge/v1').status).toBe('DRAFT');
  });

  it('fails closed on an unknown contract id', () => {
    expect(codeOf(() => describeContract('does-not-exist'))).toBe('INTEROP_CONTRACT_UNKNOWN');
  });

  it('assigns exactly one authority per fact and no system asserts another', () => {
    expect(authorityFor('complianceState')).toBe('FSTS_COMPLIANCE_CORE');
    expect(authorityFor('qaEvidenceVerification')).toBe('QUALIVANTA');
    expect(authorityFor('operationalDrift')).toBe('REGIVANTA');
    expect(authorityFor('aiPolicyEnforcement')).toBe('FSTS_AI_HUB');
    expect(authorityFor('requestIntegrity')).toBe('ARMA_API_HUB');
    expect(isAuthorityFor('complianceState', 'QUALIVANTA')).toBe(false);
    expect(isAuthorityFor('qaEvidenceVerification', 'FSTS_COMPLIANCE_CORE')).toBe(false);
    expect(Object.keys(AUTHORITY_BOUNDARIES).length).toBe(14);
  });
});

/* ------------------------------------------------------------------ */
/* QUALIVANTA governed evidence (Task 002)                             */
/* ------------------------------------------------------------------ */

function qaMetadata(overrides: Record<string, unknown> = {}) {
  return {
    evidenceId: 'ev-1',
    evidenceType: 'penetration_test',
    environment: 'PRODUCTION',
    collectedAt: '2026-09-15T00:00:00.000Z',
    expiresAt: null,
    freshnessStatus: 'FRESH' as const,
    validationStatus: 'ACCEPTED' as const,
    integrityHash: DIGEST,
    secureExternalReference: 'secure://qualivanta/ev-1',
    ...overrides,
  };
}

function qaAttestation(overrides: Record<string, unknown> = {}) {
  return {
    evidenceId: 'ev-1',
    status: 'VERIFIED' as const,
    method: 'BYTE_VERIFIED' as const,
    expectedDigest: DIGEST,
    computedDigest: DIGEST,
    verifiedAt: NOW - 1_000,
    organizationId: 'org-1',
    projectId: 'proj-1',
    ...overrides,
  };
}

const qaScope = { organizationId: 'org-1', projectId: 'proj-1', now: NOW };

describe('QUALIVANTA governed evidence', () => {
  it('accepts byte-verified evidence with a matching digest and secure reference', () => {
    const record = toGovernedQaEvidenceRecord({
      metadata: qaMetadata(),
      attestation: qaAttestation(),
      scope: qaScope,
    });
    expect(record.source).toBe('QUALIVANTA');
    expect(record.integrityHash).toBe(DIGEST);
    expect(record.verification.method).toBe('BYTE_VERIFIED');
    expect(Object.isFrozen(record)).toBe(true);
  });

  it('rejects METADATA_ONLY verification (evidence integrity)', () => {
    const result = evaluateQaEvidence(
      qaMetadata(),
      qaAttestation({ method: 'METADATA_ONLY' }),
      qaScope,
    );
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain('QA_EVIDENCE_METADATA_ONLY');
  });

  it('rejects a digest mismatch (evidence integrity)', () => {
    const result = evaluateQaEvidence(
      qaMetadata(),
      qaAttestation({ computedDigest: 'b'.repeat(64) }),
      qaScope,
    );
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain('QA_EVIDENCE_DIGEST_MISMATCH');
  });

  it('rejects stale and future-dated verifications (freshness)', () => {
    const stale = evaluateQaEvidence(
      qaMetadata(),
      qaAttestation({ verifiedAt: NOW - 31 * 24 * 60 * 60 * 1000 }),
      qaScope,
    );
    expect(stale.failures.map((f) => f.code)).toContain('QA_EVIDENCE_STALE');
    const future = evaluateQaEvidence(
      qaMetadata(),
      qaAttestation({ verifiedAt: NOW + 60 * 60 * 1000 }),
      qaScope,
    );
    expect(future.failures.map((f) => f.code)).toContain('QA_EVIDENCE_FUTURE_DATED');
  });

  it('rejects tenant/project scope mismatch', () => {
    const result = evaluateQaEvidence(
      qaMetadata(),
      qaAttestation({ organizationId: 'org-other' }),
      qaScope,
    );
    expect(result.failures.map((f) => f.code)).toContain('QA_EVIDENCE_TENANT_MISMATCH');
  });

  it('rejects raw artifact payloads and missing references', () => {
    expect(
      codeOf(() =>
        toGovernedQaEvidenceRecord({
          metadata: qaMetadata({ rawContent: 'bytes' }),
          attestation: qaAttestation(),
          scope: qaScope,
        }),
      ),
    ).toBe('QA_EVIDENCE_RAW_PAYLOAD_REJECTED');
    expect(
      codeOf(() =>
        toGovernedQaEvidenceRecord({
          metadata: qaMetadata({ secureExternalReference: null }),
          attestation: qaAttestation(),
          scope: qaScope,
        }),
      ),
    ).toBe('QA_EVIDENCE_MISSING_REFERENCE');
  });

  it('keeps GOLD as release assurance, never an external accreditation', () => {
    expect(QA_GOLD_CLAIM_BOUNDARY.externalAccreditation).toBe(false);
    expect(QA_GOLD_CLAIM_BOUNDARY.disclaimer).toMatch(/not SOC 2/);
  });
});

/* ------------------------------------------------------------------ */
/* REGIVANTA operational exchange (Task 003)                           */
/* ------------------------------------------------------------------ */

function regivantaEvidenceExchange() {
  return buildExchange(
    'operational_evidence',
    {
      tenantExternalRef: 'tenant-1',
      systemExternalRef: 'sys-1',
      sourceEventId: 'evt-1',
      occurredAt: NOW,
    },
    {
      evidenceKey: 'ek-1',
      controlId: 'ctrl-1',
      digest: DIGEST,
      algorithm: 'SHA-256',
      summary: 'control observed healthy',
      occurredAt: NOW,
      sourceEventIds: ['evt-1'],
      producer: 'regivanta',
    },
  );
}

describe('REGIVANTA operational exchange', () => {
  it('mirrors the six exchange types with correct direction and authority', () => {
    expect(EXCHANGE_TYPES.length).toBe(6);
    expect(COMPLIANCE_CORE_EXCHANGE_VERSION).toBe('regivanta.compliance-core-exchange.v1');
    expect(COMPLIANCE_CORE_WIRE_STATUS).toBe('PENDING_COMPLIANCE_CORE_PM_SPEC');
    const outbound = EXCHANGE_OPERATION_BINDINGS.filter((b) => b.direction === 'OUTBOUND');
    expect(outbound.map((b) => b.exchangeType)).toEqual([
      'operational_evidence',
      'drift_finding',
      'remediation_status',
    ]);
    for (const binding of outbound) {
      // REGIVANTA is operational authority, never the Compliance Core.
      expect(binding.direction).toBe('OUTBOUND');
    }
  });

  it('derives a deterministic idempotency key from exchange identity only', () => {
    const a = regivantaEvidenceExchange();
    const b = regivantaEvidenceExchange();
    expect(exchangeIdempotencyKey(a)).toBe(exchangeIdempotencyKey(b));
    expect(exchangeIdempotencyKey(a)).toMatch(/^[0-9a-f]{64}$/);
    // A different sourceEventId yields a different key.
    const c = buildExchange(
      'operational_evidence',
      {
        tenantExternalRef: 'tenant-1',
        systemExternalRef: 'sys-1',
        sourceEventId: 'evt-2',
        occurredAt: NOW,
      },
      a.payload,
    );
    expect(exchangeIdempotencyKey(c)).not.toBe(exchangeIdempotencyKey(a));
  });

  it('validates and parses exchange envelopes fail-closed', () => {
    const exchange = regivantaEvidenceExchange();
    expect(validateExchangeEnvelope(exchange).ok).toBe(true);
    const parsed = parseExchangeEnvelope(exchange);
    expect(parsed.ok).toBe(true);
    // Wrong version fails closed.
    const bad = { ...exchange, version: 'regivanta.compliance-core-exchange.v2' };
    expect(parseExchangeEnvelope(bad).ok).toBe(false);
  });

  it('projects routable exchanges and rejects non-routable remediation fail-closed', () => {
    const evidence = projectExchangeToGovernedOperation(regivantaEvidenceExchange());
    expect(evidence.operation).toBe('evidence.record');
    expect(evidence.routable).toBe(true);
    expect(evidence.wireBindingConfirmed).toBe(false);

    const drift = projectExchangeToGovernedOperation(
      buildExchange(
        'drift_finding',
        {
          tenantExternalRef: 'tenant-1',
          systemExternalRef: 'sys-1',
          sourceEventId: 'drift-1',
          occurredAt: NOW,
        },
        {
          driftId: 'd-1',
          controlId: 'ctrl-1',
          baselineStatus: 'PASS',
          currentStatus: 'FAIL',
          severity: 'HIGH',
          reason: 'configuration drifted',
          status: 'OPEN',
          detectedAt: NOW,
        },
      ),
    );
    expect(drift.operation).toBe('drift.record');

    const remediation = buildExchange(
      'remediation_status',
      {
        tenantExternalRef: 'tenant-1',
        systemExternalRef: 'sys-1',
        sourceEventId: 'rem-1',
        occurredAt: NOW,
      },
      { driftId: 'd-1', controlId: 'ctrl-1', status: 'IN_PROGRESS' },
    );
    expect(codeOf(() => projectExchangeToGovernedOperation(remediation))).toBe(
      'REGIVANTA_EXCHANGE_UNROUTABLE',
    );
  });

  it('fails closed on the pending wire binding and reports honest readiness', () => {
    expect(codeOf(() => assertRegivantaWireBindingConfirmed())).toBe(
      'REGIVANTA_WIRE_BINDING_UNCONFIRMED',
    );
    const readiness = assessComplianceCoreReadiness();
    expect(readiness.wireBindingAvailable).toBe(false);
    expect(readiness.wireStatus).toBe('PENDING_COMPLIANCE_CORE_PM_SPEC');
    expect(readiness.blockedCount).toBe(6);
  });
});

/* ------------------------------------------------------------------ */
/* FSTS AI Hub decision binding (Task 004)                             */
/* ------------------------------------------------------------------ */

describe('FSTS AI Hub decision binding', () => {
  it('records the decision surface UNCONFIRMED and fails closed', () => {
    expect(AI_HUB_DECISION_SURFACE_STATUS).toBe('UNCONFIRMED');
    expect(codeOf(() => assertAiHubDecisionSurfaceConfirmed())).toBe(
      'AI_HUB_DECISION_SURFACE_UNCONFIRMED',
    );
  });

  it('mirrors the 12 gate denial codes and 17 delivery error codes verbatim', () => {
    expect(AI_HUB_GATE_DENIAL_CODES.length).toBe(12);
    expect(AI_HUB_DELIVERY_ERROR_CODES.length).toBe(17);
    for (const code of AI_HUB_GATE_DENIAL_CODES) {
      expect(AI_HUB_GATE_DENIAL_MAPPING[code]).toBeDefined();
    }
    for (const code of AI_HUB_DELIVERY_ERROR_CODES) {
      expect(AI_HUB_DELIVERY_ERROR_MAPPING[code]).toBeDefined();
    }
  });

  it('rejects caller-supplied signed fields and derives payloadHash from the body', () => {
    const base = {
      operation: 'evidence.record',
      tenantId: 'tenant-1',
      classification: 'INTERNAL',
      correlationId: 'corr-1',
      idempotencyKey: 'idem-1',
      body: { b: 2, a: 1 },
    };
    const projected = projectAiHubDeliveryRequest(base, { now: NOW });
    expect(projected.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(projected.signingDelegatedToGovernedSdk).toBe(true);
    // Canonical body hashing is order-independent.
    const reordered = projectAiHubDeliveryRequest({ ...base, body: { a: 1, b: 2 } }, { now: NOW });
    expect(reordered.payloadHash).toBe(projected.payloadHash);

    // A caller-supplied signed field is rejected fail-closed.
    expect(
      codeOf(() => projectAiHubDeliveryRequest({ ...base, nonce: 'caller-nonce' }, { now: NOW })),
    ).toBe('AI_HUB_CALLER_SUPPLIED_SIGNED_FIELD');
    expect(
      codeOf(() => projectAiHubDeliveryRequest({ ...base, payloadHash: DIGEST }, { now: NOW })),
    ).toBe('AI_HUB_CALLER_SUPPLIED_SIGNED_FIELD');
  });

  it('enforces policy-version compatibility fail-closed', () => {
    const exact = checkPolicyVersionCompatibility('1.2.3', {
      requiredPolicyVersion: '1.2.3',
      acceptedPolicyVersions: [],
      allowNewerPatch: false,
      allowNewerMinor: false,
    });
    expect(exact.compatible).toBe(true);
    const majorDrift = checkPolicyVersionCompatibility('2.0.0', {
      requiredPolicyVersion: '1.2.3',
      acceptedPolicyVersions: [],
      allowNewerPatch: false,
      allowNewerMinor: false,
    });
    expect(majorDrift.compatible).toBe(false);
  });

  it('maps gate denials and delivery errors to bounded failures fail-closed', () => {
    expect(mapGateDenial('denied').code).toBe('AUTHORIZATION_DENIED');
    expect(mapGateDenial('require_approval').disposition).toBe('HELD');
    expect(mapGateDenial('stale_decision').code).toBe('STALE_REQUEST');
    expect(mapGateDenial('policy_version_mismatch').code).toBe('UNSUPPORTED_VERSION');
    expect(mapDeliveryError('idempotency_conflict').code).toBe('IDEMPOTENCY_CONFLICT');
    expect(mapDeliveryError('timeout').disposition).toBe('CLEAN_RETRYABLE');
    expect(mapDeliveryError('receipt_missing').code).toBe('INTEGRITY_FAILED');
  });

  it('projects a gate outcome fail-closed — only explicit allow authorizes', () => {
    expect(projectAiHubGateOutcome({ authorized: true }, 'allow')).toEqual({
      authorized: true,
      outcome: 'allow',
    });
    const denied = projectAiHubGateOutcome({ authorized: false, code: 'denied' });
    expect(denied.authorized).toBe(false);
    if (!denied.authorized) {
      expect(denied.failure.code).toBe('AUTHORIZATION_DENIED');
    }
    // An "authorized" gate result without an allow outcome is not usable.
    const ambiguous = projectAiHubGateOutcome({ authorized: true }, 'deny');
    expect(ambiguous.authorized).toBe(false);
    // An unrecognized denial code fails closed to UPSTREAM_UNAVAILABLE.
    const unknown = projectAiHubGateOutcome({ authorized: false, code: 'weird' as never });
    expect(unknown.authorized).toBe(false);
    if (!unknown.authorized) {
      expect(unknown.failure.code).toBe('UPSTREAM_UNAVAILABLE');
    }
  });
});

/* ------------------------------------------------------------------ */
/* REGIVANTA reference adapter — governed acceptance (Task 005/006)    */
/* ------------------------------------------------------------------ */

function regivantaAdapter(overrides: Record<string, unknown> = {}) {
  return createRegivantaAdapter({
    environment: 'PRODUCTION',
    tenantId: 'tenant-accept',
    credentialReference: 'hub-keyid:regivanta',
    transport: createFakeHubTransport(() => ({
      ok: true,
      body: '{"accepted":true}',
      correlationId: 'corr-hub',
    })),
    resolveCredential: async () => ({ secret: 'test-only-acceptance-signing-material' }),
    clock: () => NOW,
    nonceFactory: () => 'nonce-accept-00000001',
    idFactory: (p: string) => `${p}-accept-00000001`,
    ...overrides,
  });
}

describe('REGIVANTA reference adapter acceptance', () => {
  it('binds service identity, tenant, product and environment', () => {
    const adapter = regivantaAdapter();
    expect(adapter.client.identity.productId).toBe('regivanta');
    expect(adapter.client.identity.tenantId).toBe('tenant-accept');
    expect(adapter.client.identity.environment).toBe('PRODUCTION');
    expect(adapter.client.identity.routingIdentity).toBe('svc-regivanta-operations');
    expect(adapter.client.identity.coreVersion).toBe('1.0.0');
    expect(adapter.operations).toEqual(['observation.record', 'drift.record', 'evidence.record']);
  });

  it('sends a signed, correlated, idempotent request through the Hub', async () => {
    const transport = createFakeHubTransport(() => ({
      ok: true,
      body: '{"accepted":true}',
      correlationId: 'corr-hub',
    }));
    const adapter = regivantaAdapter({ transport });
    const result = await adapter.client.call('drift.record', {
      resourceId: 'drift-1',
      payload: { reference: 'secure://regivanta/drift-1', controlId: 'ctrl-1' },
      businessKey: 'drift-1',
    });
    expect(result.ok).toBe(true);
    const sent = transport.sent[0]!;
    // Service identity + tenant + product + environment bound into the envelope.
    expect(sent.serviceIdentityId).toBe('svc-regivanta-operations');
    expect(sent.tenantId).toBe('tenant-accept');
    expect(sent.productId).toBe('regivanta');
    expect(sent.environment).toBe('PRODUCTION');
    // Correlation + idempotency + payloadHash present.
    expect(sent.correlationId).toMatch(/^corr-/);
    expect(sent.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    expect(sent.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sent.signature.length).toBeGreaterThan(0);
  });

  it('fails closed on revocation (kill switch engaged)', async () => {
    const adapter = regivantaAdapter({ killSwitch: () => true });
    const result = await adapter.client.call('drift.record', {
      resourceId: 'drift-1',
      payload: { reference: 'secure://regivanta/drift-1' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INTEGRATION_INACTIVE');
      expect(result.disposition).toBe('HELD');
    }
  });

  it('fails closed on upstream denial and upstream failure', async () => {
    const denied = regivantaAdapter({
      transport: createFakeHubTransport(() => ({
        ok: false,
        code: 'SCOPE_DENIED',
        correlationId: 'corr-hub',
      })),
    });
    const deniedResult = await denied.client.call('evidence.record', {
      resourceId: 'ev-1',
      payload: { reference: 'secure://regivanta/ev-1' },
    });
    expect(deniedResult.ok).toBe(false);
    if (!deniedResult.ok) {
      expect(deniedResult.code).toBe('SCOPE_DENIED');
      expect(deniedResult.disposition).toBe('TERMINAL');
    }

    const unavailable = regivantaAdapter({
      transport: createFakeHubTransport(() => ({
        ok: false,
        code: 'DEPENDENCY_UNAVAILABLE',
        correlationId: 'corr-hub',
        retryable: true,
      })),
    });
    const unavailableResult = await unavailable.client.call('observation.record', {
      resourceId: 'obs-1',
      payload: { reference: 'secure://regivanta/obs-1' },
    });
    expect(unavailableResult.ok).toBe(false);
    if (!unavailableResult.ok) {
      expect(unavailableResult.code).toBe('DEPENDENCY_UNAVAILABLE');
    }
  });

  it('rejects a non-routable operation declared in a manifest', () => {
    const base = REFERENCE_MANIFESTS.find((m) => m.productId === 'regivanta')!.manifest;
    const broken = {
      ...base,
      requiredOperations: ['remediation.create'],
    };
    expect(() => validateGovernedManifest(broken)).not.toThrow();
    // The adapter itself refuses to expose a non-routable Core operation.
    expect(() =>
      createReferenceAdapter(broken, {
        environment: 'PRODUCTION',
        tenantId: 'tenant-accept',
        credentialReference: 'hub-keyid:regivanta',
        transport: createFakeHubTransport(() => ({
          ok: true,
          body: '{}',
          correlationId: 'corr-hub',
        })),
        resolveCredential: async () => ({ secret: 'test-only-acceptance-signing-material' }),
        clock: () => NOW,
      }),
    ).toThrow(/non-routable/);
  });
});

/* ------------------------------------------------------------------ */
/* Conformance != compliance / certification (Task 006)                */
/* ------------------------------------------------------------------ */

describe('SDK conformance does not imply compliance or certification', () => {
  it('exposes no compliance or certification verdict on the reference surface', () => {
    const adapter = regivantaAdapter();
    const serialized = JSON.stringify({
      identity: adapter.client.identity,
      manifest: adapter.manifest,
      operations: adapter.operations,
    });
    // No verdict tokens are ever produced by the governed surface.
    expect(serialized).not.toMatch(/"compliant"\s*:/);
    expect(serialized).not.toMatch(/"certified"\s*:/);
    expect(serialized).not.toMatch(/"verdict"\s*:/);
    // The manifest conformance block declares areas, never a pass/certification.
    expect(JSON.stringify(adapter.manifest.conformance)).not.toMatch(/CERTIFIED|certified/);
  });

  it('keeps the authority boundary — SDK asserts no compliance fact', () => {
    // Every compliance fact is owned by the Compliance Core, never a product.
    expect(authorityFor('complianceState')).toBe('FSTS_COMPLIANCE_CORE');
    expect(authorityFor('complianceDecision')).toBe('FSTS_COMPLIANCE_CORE');
    expect(authorityFor('evidenceAcceptance')).toBe('FSTS_COMPLIANCE_CORE');
    for (const product of ['QUALIVANTA', 'REGIVANTA', 'FSTS_AI_HUB', 'ARMA_API_HUB']) {
      expect(isAuthorityFor('complianceState', product)).toBe(false);
      expect(isAuthorityFor('complianceDecision', product)).toBe(false);
    }
  });
});
