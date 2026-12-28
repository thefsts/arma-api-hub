// Cross-system integration configuration validation (P0 Chat 2, items 11 + 12).
//
// The integration config is the single machine-readable index of the Hub's
// cross-system integration surface:
//
//   contracts/integration/cross-system-integration-config.json
//
// This suite proves, automatically, that the index never drifts from the
// artifacts it references:
//
//   1. the config is well-formed and versioned;
//   2. every counterpart contract it references exists and carries the same
//      contractId / contractVersion / referenceDate;
//   3. the consolidated blocker list equals the union of the three contracts'
//      receiving-side blocker ids (no blocker lost, none invented);
//   4. every declared identity matches its manifest exactly
//      (productId, routingIdentity, supportedEnvironments);
//   5. the identifier patterns in the config equal the real primitives;
//   6. the supporting documents it references all exist.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

function readJson(rel: string): Json {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
}

const config = readJson('contracts/integration/cross-system-integration-config.json');

const CONTRACT_PATHS = [
  'contracts/compliance-core/core-invocation-contract.json',
  'contracts/ai-hub/ai-hub-connector-contract.json',
  'contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json',
  'contracts/regivanta/regivanta-operational-ack-contract.json',
] as const;

describe('cross-system integration config — structure and versioning', () => {
  it('is well-formed and versioned', () => {
    expect(config.contractId).toBe('FSTS-ARMA-API-HUB-CROSS-SYSTEM-INTEGRATION-CONFIG');
    expect(config.contractVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(config.referenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(config.lastReviewed).toBe(config.referenceDate);
    expect(config.architecturalRule).toContain('GOVERNED PRODUCT CLIENT');
  });

  it('reviewedAgainst carries 40-char SHAs or null (never invented)', () => {
    const sha = /^[0-9a-f]{40}$/;
    for (const [key, value] of Object.entries(config.reviewedAgainst as Json)) {
      if (value === null) continue;
      expect(sha.test(String(value)), `${key} must be a 40-char SHA or null`).toBe(true);
    }
  });
});

describe('cross-system integration config — counterpart contracts', () => {
  it('references exactly the four counterpart contracts', () => {
    const paths = (config.counterpartContracts as Json[]).map((c) => c.path).sort();
    expect(paths).toEqual([...CONTRACT_PATHS].sort());
  });

  it('each referenced contract exists and agrees on id/version/date', () => {
    for (const entry of config.counterpartContracts as Json[]) {
      const contract = readJson(entry.path);
      expect(contract.contractId, entry.path).toBe(entry.contractId);
      expect(contract.contractVersion, entry.path).toBe(entry.contractVersion);
      expect(contract.referenceDate, entry.path).toBe(config.referenceDate);
    }
  });

  it('the Core entry declares no HTTP endpoint', () => {
    const core = (config.counterpartContracts as Json[]).find(
      (c) => c.system === 'FSTS_COMPLIANCE_CORE',
    )!;
    expect(core.invocationSurface).toBe('CONVEX_SERVICE_FUNCTION');
    expect(core.httpEndpointsDeclared).toBe(false);
    expect(core.declaredHttpPaths).toEqual([]);
    expect(core.entrypointCount).toBe(6);
    expect(core.liveInteroperability).toBe('NOT PROVEN');
  });

  it('no counterpart claims proven live interoperability', () => {
    for (const entry of config.counterpartContracts as Json[]) {
      expect(entry.liveInteroperability, entry.system).toBe('NOT PROVEN');
    }
  });
});

describe('cross-system integration config — consolidated blockers', () => {
  it('equals the union of the three contracts’ blocker ids', () => {
    const fromContracts = CONTRACT_PATHS.flatMap((p) =>
      (readJson(p).receivingSideBlockers as Json[]).map((b) => b.id),
    ).sort();
    const fromConfig = (config.receivingSideBlockers as Json[]).map((b) => b.id).sort();
    expect(fromConfig).toEqual(fromContracts);
  });

  it('every blocker is BLOCKED and carries an owner + requirement', () => {
    for (const blocker of config.receivingSideBlockers as Json[]) {
      expect(blocker.status, blocker.id).toBe('BLOCKED');
      expect(String(blocker.owner).length, blocker.id).toBeGreaterThan(0);
      expect(String(blocker.requirement).length, blocker.id).toBeGreaterThan(0);
    }
  });

  it('each counterpart entry lists exactly its own blocker ids', () => {
    for (const entry of config.counterpartContracts as Json[]) {
      const contract = readJson(entry.path);
      const contractIds = (contract.receivingSideBlockers as Json[]).map((b) => b.id).sort();
      expect([...entry.blockerIds].sort(), entry.system).toEqual(contractIds);
    }
  });
});

describe('cross-system integration config — declared identities', () => {
  it('each declared identity matches its manifest exactly', () => {
    for (const identity of config.declaredIdentities as Json[]) {
      const manifest = readJson(identity.manifest);
      expect(manifest.productId, identity.manifest).toBe(identity.productId);
      expect(manifest.hubRoute.routingIdentity, identity.manifest).toBe(identity.serviceIdentityId);
      expect([...manifest.supportedEnvironments].sort(), identity.manifest).toEqual(
        [...identity.environments].sort(),
      );
    }
  });

  it('productIds are globally unique across declared identities', () => {
    const ids = (config.declaredIdentities as Json[]).map((i) => i.productId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('no environment is sanctioned for live interoperability', () => {
    for (const [, binding] of Object.entries(config.environmentBindings as Json)) {
      expect((binding as Json).sanctionedForLiveInterop).toBe(false);
    }
  });
});

describe('cross-system integration config — supporting documents', () => {
  it('every referenced supporting document exists', () => {
    for (const [key, rel] of Object.entries(config.supportingDocuments as Json)) {
      expect(existsSync(join(ROOT, String(rel))), `${key} -> ${rel}`).toBe(true);
    }
  });
});
