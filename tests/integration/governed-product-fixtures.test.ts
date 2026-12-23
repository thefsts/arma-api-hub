// Phase 9 · Chat 2 — versioned governed-product fixtures for consumer systems.
//
// Proves the committed fixtures under contracts/governed-product/fixtures/v1.0.0
// are internally consistent and verifiable with the shared receipt verifier, so
// consumer systems (Chat 1 worker, Chat 4 certification) can rely on them.
//
// The fixture set covers all three trust boundaries:
//   Product -> Hub   (arma-api-hub issuer)
//   Hub -> Core      (arma-compliance-core issuer)
//   Hub -> AI Hub    (SYNTHETIC aihub-synthetic-fixture issuer — real values are
//                     a receiving-side blocker, see contracts/ai-hub/*)
// plus negative compatibility fixtures that MUST be rejected fail-closed.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiExecutionCostReferenceSchema } from '@arma/contracts';
import { verifySignedReceipt } from '@arma/compliance-core-client';
import { validateGovernedManifest } from '@fsts/governed-product-client';

const FIXTURE_DIR = 'contracts/governed-product/fixtures/v1.0.0';

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8')) as T;
}

interface VerificationBlock {
  readonly issuer: string;
  readonly keyId: string;
  readonly secret: string;
}

interface BindingBlock {
  readonly requestId: string;
  readonly correlationId: string;
  readonly governedBody: string;
  readonly receivedBodyHash: string;
  readonly acceptedAt: string;
}

interface CompatibilityFixture {
  readonly file: string;
  readonly kind: 'SIGNED_RECEIPT' | 'GOVERNED_MANIFEST';
  readonly expectedOutcome: string;
  readonly expectedReason?: string;
  readonly expectedError?: string;
}

interface FixtureManifest {
  readonly fixtureSetVersion: string;
  readonly contractVersion: string;
  readonly apiVersion: string;
  readonly verification: VerificationBlock;
  readonly binding: BindingBlock;
  readonly coreVerification: VerificationBlock;
  readonly coreBinding: BindingBlock;
  readonly aiHubVerification: VerificationBlock & { readonly synthetic: boolean };
  readonly aiHubBinding: BindingBlock;
  readonly compatibilityFixtures: {
    readonly fixtures: readonly CompatibilityFixture[];
  };
}

const manifest = readJson<FixtureManifest>('fixture-manifest.json');

const verificationConfig = {
  expectedIssuer: manifest.verification.issuer,
  secret: manifest.verification.secret,
  expectedKeyId: manifest.verification.keyId,
  now: () => Number(manifest.binding.acceptedAt),
};

const binding = {
  expectedRequestId: manifest.binding.requestId,
  expectedCorrelationId: manifest.binding.correlationId,
  expectedBodyHash: manifest.binding.receivedBodyHash,
};

const coreVerificationConfig = {
  expectedIssuer: manifest.coreVerification.issuer,
  secret: manifest.coreVerification.secret,
  expectedKeyId: manifest.coreVerification.keyId,
  now: () => Number(manifest.coreBinding.acceptedAt),
};

const coreBinding = {
  expectedRequestId: manifest.coreBinding.requestId,
  expectedCorrelationId: manifest.coreBinding.correlationId,
  expectedBodyHash: manifest.coreBinding.receivedBodyHash,
};

const aiHubVerificationConfig = {
  expectedIssuer: manifest.aiHubVerification.issuer,
  secret: manifest.aiHubVerification.secret,
  expectedKeyId: manifest.aiHubVerification.keyId,
  now: () => Number(manifest.aiHubBinding.acceptedAt),
};

const aiHubBinding = {
  expectedRequestId: manifest.aiHubBinding.requestId,
  expectedCorrelationId: manifest.aiHubBinding.correlationId,
  expectedBodyHash: manifest.aiHubBinding.receivedBodyHash,
};

describe('governed-product fixtures v1.0.0', () => {
  it('declares a compatible versioned fixture set', () => {
    expect(manifest.fixtureSetVersion).toBe('1.0.0');
    expect(manifest.contractVersion).toBe('1.0.0');
    expect(manifest.apiVersion).toBe('1.0.0');
  });

  it('verifies the accepted receipt fixture', () => {
    const raw = readFileSync(join(FIXTURE_DIR, 'signed-receipt.accepted.json'), 'utf8');
    const result = verifySignedReceipt(raw, binding, verificationConfig);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.status).toBe('ACCEPTED');
      expect(result.receipt.accepted).toBe(true);
    }
  });

  it('verifies the rejected receipt fixture', () => {
    const raw = readFileSync(join(FIXTURE_DIR, 'signed-receipt.rejected.json'), 'utf8');
    const result = verifySignedReceipt(raw, binding, verificationConfig);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.status).toBe('REJECTED');
      expect(result.receipt.accepted).toBe(false);
      expect(result.receipt.reasonCode).toBe('POLICY_DENIED');
    }
  });

  it('verifies the DUPLICATE receipt fixture (accepted=true, idempotent replay)', () => {
    const raw = readFileSync(join(FIXTURE_DIR, 'signed-receipt.duplicate.json'), 'utf8');
    const result = verifySignedReceipt(raw, binding, verificationConfig);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.status).toBe('DUPLICATE');
      // A duplicate is ACCEPTED for processing — never a second side effect,
      // and never a completion claim.
      expect(result.receipt.accepted).toBe(true);
    }
  });

  it('rejects a tampered receipt fixture (body hash mismatch)', () => {
    const raw = readFileSync(join(FIXTURE_DIR, 'signed-receipt.accepted.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const tampered = JSON.stringify({ ...parsed, receivedBodyHash: 'f'.repeat(64) });
    const result = verifySignedReceipt(tampered, binding, verificationConfig);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_BODY_HASH_MISMATCH');
  });

  it('verifies the Core-boundary receipt pair (Hub worker -> Compliance Core)', () => {
    const acceptedRaw = readFileSync(join(FIXTURE_DIR, 'core-receipt.accepted.json'), 'utf8');
    const accepted = verifySignedReceipt(acceptedRaw, coreBinding, coreVerificationConfig);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.receipt.status).toBe('ACCEPTED');
      expect(accepted.receipt.accepted).toBe(true);
      expect(accepted.receipt.issuer).toBe('arma-compliance-core');
    }

    const rejectedRaw = readFileSync(join(FIXTURE_DIR, 'core-receipt.rejected.json'), 'utf8');
    const rejected = verifySignedReceipt(rejectedRaw, coreBinding, coreVerificationConfig);
    expect(rejected.ok).toBe(true);
    if (rejected.ok) {
      expect(rejected.receipt.status).toBe('REJECTED');
      expect(rejected.receipt.accepted).toBe(false);
      expect(rejected.receipt.reasonCode).toBe('POLICY_DENIED');
    }
  });

  it('rejects a Core receipt fixture verified with the Hub key material', () => {
    const acceptedRaw = readFileSync(join(FIXTURE_DIR, 'core-receipt.accepted.json'), 'utf8');
    const result = verifySignedReceipt(acceptedRaw, coreBinding, verificationConfig);
    expect(result.ok).toBe(false);
  });

  it('verifies the AI Hub-boundary receipt triple (accepted / duplicate / rejected)', () => {
    expect(manifest.aiHubVerification.synthetic).toBe(true);

    for (const [file, status, accepted] of [
      ['aihub-receipt.accepted.json', 'ACCEPTED', true],
      ['aihub-receipt.duplicate.json', 'DUPLICATE', true],
      ['aihub-receipt.rejected.json', 'REJECTED', false],
    ] as const) {
      const raw = readFileSync(join(FIXTURE_DIR, file), 'utf8');
      const result = verifySignedReceipt(raw, aiHubBinding, aiHubVerificationConfig);
      expect(result.ok, file).toBe(true);
      if (result.ok) {
        expect(result.receipt.status, file).toBe(status);
        expect(result.receipt.accepted, file).toBe(accepted);
      }
    }
  });

  it('rejects an AI Hub receipt fixture verified with the Hub key material', () => {
    const raw = readFileSync(join(FIXTURE_DIR, 'aihub-receipt.accepted.json'), 'utf8');
    const result = verifySignedReceipt(raw, aiHubBinding, verificationConfig);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_ISSUER_UNTRUSTED');
  });

  it('exposes a valid AI Hub cost-event reference fixture (no monetary amount)', () => {
    const raw = readJson<Record<string, unknown>>('aihub-cost-reference.json');
    const parsed = aiExecutionCostReferenceSchema.safeParse(raw);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(raw['sourceHub']).toBe('FSTS_AI_HUB');
    // The reference must never carry a monetary amount.
    for (const forbidden of ['amount', 'amountMinor', 'currency', 'unitPrice', 'totalCost']) {
      expect(Object.keys(raw), forbidden).not.toContain(forbidden);
    }
  });

  it('exposes health/readiness fixtures with expected states and freshness timestamps', () => {
    const hubAvailable = readJson<{
      status: string;
      contractVersion: string;
      checkedAt: string;
    }>('hub-health.available.json');
    expect(hubAvailable.status).toBe('AVAILABLE');
    expect(hubAvailable.contractVersion).toBe('1.0.0');
    expect(Number.isFinite(Number(hubAvailable.checkedAt))).toBe(true);

    const hubDegraded = readJson<{ killSwitchEngaged: boolean; checkedAt: string }>(
      'hub-health.degraded.json',
    );
    expect(hubDegraded.killSwitchEngaged).toBe(true);
    expect(Number.isFinite(Number(hubDegraded.checkedAt))).toBe(true);

    const coreHealth = readJson<{ status: string; checkedAt: string }>(
      'core-health.available.json',
    );
    expect(coreHealth.status).toBe('HEALTHY');
    expect(Number.isFinite(Number(coreHealth.checkedAt))).toBe(true);

    const coreReady = readJson<{ status: string; checkedAt: string }>('core-readiness.ready.json');
    expect(coreReady.status).toBe('READY');
    expect(Number.isFinite(Number(coreReady.checkedAt))).toBe(true);

    const coreNotReady = readJson<{ status: string; checkedAt: string }>(
      'core-readiness.not-ready.json',
    );
    expect(coreNotReady.status).toBe('NOT_READY');
    expect(Number.isFinite(Number(coreNotReady.checkedAt))).toBe(true);
  });
});

describe('governed-product compatibility fixtures (must reject fail-closed)', () => {
  const compat = manifest.compatibilityFixtures.fixtures;

  it('declares at least one fixture per unsupported version dimension', () => {
    expect(compat.length).toBeGreaterThanOrEqual(4);
    for (const fixture of compat) {
      expect(fixture.expectedOutcome).toBe('REJECTED');
    }
  });

  it('rejects a correctly signed receipt with an unsupported schemaVersion', () => {
    const entry = compat.find((f) => f.file.endsWith('unsupported-receipt-schema-version.json'));
    expect(entry).toBeDefined();
    const raw = readFileSync(join(FIXTURE_DIR, entry!.file), 'utf8');
    const result = verifySignedReceipt(raw, binding, verificationConfig);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('RECEIPT_SCHEMA_VERSION_UNSUPPORTED');
      expect(result.reason).toBe(entry!.expectedReason);
    }
  });

  it('rejects manifests with an unsupported contract/api/core version', () => {
    const manifestFixtures = compat.filter((f) => f.kind === 'GOVERNED_MANIFEST');
    expect(manifestFixtures.length).toBe(3);
    for (const entry of manifestFixtures) {
      const raw = readJson<unknown>(entry.file);
      expect(() => validateGovernedManifest(raw), entry.file).toThrow();
    }
  });
});
