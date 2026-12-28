// Identifier conventions — cross-system reconciliation (P0 Chat 2, item 6).
//
// Proves the Hub-side identifier shapes are enforced consistently across every
// declared product manifest and every governed fixture, and that the AI Hub
// field-name divergence (environmentId / connectedSystemId) is recorded rather
// than silently mapped.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

const PRODUCT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const SERVICE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const OPAQUE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/;
const ENVIRONMENTS = ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'];

interface Manifest {
  readonly productId: string;
  readonly supportedEnvironments: readonly string[];
  readonly hubRoute: { readonly routingIdentity: string };
}

const readJson = <T>(rel: string): T => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as T;

function manifestsIn(dir: string): { file: string; manifest: Manifest }[] {
  return readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.manifest.json'))
    .map((file) => ({ file, manifest: readJson<Manifest>(join(dir, file)) }));
}

const referenceManifests = manifestsIn('contracts/governed-product/reference-adapters');
const syntheticManifests = manifestsIn('contracts/governed-product/synthetic-identities');
const allManifests = [...referenceManifests, ...syntheticManifests];

describe('identifier conventions — product manifests', () => {
  it('declares at least one reference and one synthetic manifest', () => {
    expect(referenceManifests.length).toBeGreaterThan(0);
    expect(syntheticManifests.length).toBeGreaterThan(0);
  });

  it('every productId is a lowercase hyphenated identifier and globally unique', () => {
    const ids = allManifests.map((m) => m.manifest.productId);
    for (const m of allManifests) {
      expect(PRODUCT_ID_PATTERN.test(m.manifest.productId), m.file).toBe(true);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every routingIdentity (serviceIdentityId) is a lowercase hyphenated identifier', () => {
    for (const m of allManifests) {
      expect(SERVICE_ID_PATTERN.test(m.manifest.hubRoute.routingIdentity), m.file).toBe(true);
    }
  });

  it('every declared environment is in the closed Hub enum', () => {
    for (const m of allManifests) {
      expect(m.manifest.supportedEnvironments.length, m.file).toBeGreaterThan(0);
      for (const env of m.manifest.supportedEnvironments) {
        expect(ENVIRONMENTS, `${m.file}:${env}`).toContain(env);
      }
    }
  });

  it('production reference manifests never declare DEVELOPMENT; the synthetic identity is DEVELOPMENT-only', () => {
    for (const m of referenceManifests) {
      expect(m.manifest.supportedEnvironments, m.file).not.toContain('DEVELOPMENT');
    }
    for (const m of syntheticManifests) {
      expect(m.manifest.supportedEnvironments, m.file).toEqual(['DEVELOPMENT']);
    }
  });
});

describe('identifier conventions — governed fixtures', () => {
  // Collect every tenantId / environment string literal used in the governed
  // fixture corpus so a malformed identifier cannot slip in.
  const fixtureDir = 'contracts/governed-product/fixtures';
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.json')) files.push(rel);
    }
  };
  walk(fixtureDir);

  it('has a non-empty governed fixture corpus', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('every tenantId literal is an opaque identifier and every environment literal is in the enum', () => {
    const tenantIds = new Set<string>();
    const environments = new Set<string>();
    const collect = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(collect);
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (k === 'tenantId' && typeof v === 'string') tenantIds.add(v);
          if (k === 'environment' && typeof v === 'string') environments.add(v);
          collect(v);
        }
      }
    };
    for (const file of files) collect(readJson<unknown>(file));

    for (const id of tenantIds) expect(OPAQUE_ID_PATTERN.test(id), id).toBe(true);
    for (const env of environments) expect(ENVIRONMENTS, env).toContain(env);
  });
});

describe('identifier conventions — AI Hub field-name divergence is recorded', () => {
  const aiHub = readJson<{
    contractDiscrepancy: {
      aiHubVerifiedEvidence: {
        schemaIncompatibility: { aiHubOperationRequestFields: readonly string[] };
      };
    };
  }>('contracts/ai-hub/ai-hub-connector-contract.json');

  it('records the AI Hub connector fields that differ from the Hub names', () => {
    const fields =
      aiHub.contractDiscrepancy.aiHubVerifiedEvidence.schemaIncompatibility
        .aiHubOperationRequestFields;
    expect(fields).toContain('tenantId');
    expect(fields).toContain('environmentId');
    expect(fields).toContain('connectedSystemId');
    expect(fields).toContain('correlationId');
    expect(fields).toContain('idempotencyKey');
  });
});
