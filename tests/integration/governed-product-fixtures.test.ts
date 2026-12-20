// Phase 9 · Chat 2 — versioned governed-product fixtures for consumer systems.
//
// Proves the committed fixtures under contracts/governed-product/fixtures/v1.0.0
// are internally consistent and verifiable with the shared receipt verifier, so
// consumer systems (Chat 1 worker, Chat 4 certification) can rely on them.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifySignedReceipt } from '@arma/compliance-core-client';

const FIXTURE_DIR = 'contracts/governed-product/fixtures/v1.0.0';

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8')) as T;
}

interface FixtureManifest {
  readonly fixtureSetVersion: string;
  readonly contractVersion: string;
  readonly apiVersion: string;
  readonly verification: {
    readonly issuer: string;
    readonly keyId: string;
    readonly secret: string;
  };
  readonly binding: {
    readonly requestId: string;
    readonly correlationId: string;
    readonly governedBody: string;
    readonly receivedBodyHash: string;
    readonly acceptedAt: string;
  };
  readonly coreVerification: {
    readonly issuer: string;
    readonly keyId: string;
    readonly secret: string;
  };
  readonly coreBinding: {
    readonly requestId: string;
    readonly correlationId: string;
    readonly governedBody: string;
    readonly receivedBodyHash: string;
    readonly acceptedAt: string;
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
