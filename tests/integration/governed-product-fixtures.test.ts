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

  it('exposes health/readiness fixtures with expected states', () => {
    const hubAvailable = readJson<{ status: string; contractVersion: string }>(
      'hub-health.available.json',
    );
    expect(hubAvailable.status).toBe('AVAILABLE');
    expect(hubAvailable.contractVersion).toBe('1.0.0');

    const hubDegraded = readJson<{ killSwitchEngaged: boolean }>('hub-health.degraded.json');
    expect(hubDegraded.killSwitchEngaged).toBe(true);

    const coreHealth = readJson<{ status: string }>('core-health.available.json');
    expect(coreHealth.status).toBe('HEALTHY');

    const coreReady = readJson<{ status: string }>('core-readiness.ready.json');
    expect(coreReady.status).toBe('READY');

    const coreNotReady = readJson<{ status: string }>('core-readiness.not-ready.json');
    expect(coreNotReady.status).toBe('NOT_READY');
  });
});
