// Synthetic non-production testing identity tests.
//
// A synthetic DEVELOPMENT-only identity exists so a product can be exercised
// against a non-production Hub/Core WITHOUT relaxing any production manifest.
// These tests prove that boundary holds in both directions:
//   * the synthetic identity is valid and DEVELOPMENT-only;
//   * the production reference manifests still omit DEVELOPMENT.

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  containsSecretPattern,
  isRoutableOperation,
  validateGovernedManifest,
} from '@fsts/governed-product-client';
import { REFERENCE_MANIFESTS } from './index.js';

const SYNTH_DIR = 'contracts/governed-product/synthetic-identities';
const REFERENCE_DIR = 'contracts/governed-product/reference-adapters';

const schema = JSON.parse(
  readFileSync(resolve(process.cwd(), 'contracts/governed-product/manifest.schema.json'), 'utf8'),
);
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

const syntheticFiles = readdirSync(resolve(process.cwd(), SYNTH_DIR)).filter((f) =>
  f.endsWith('.manifest.json'),
);

describe('synthetic non-production identities', () => {
  it('declares at least the QUALIVANTA development testing identity', () => {
    expect(syntheticFiles).toContain('qualivanta-development.manifest.json');
  });

  it('is NOT part of the authoritative reference manifests', () => {
    const referenceIds = REFERENCE_MANIFESTS.map((m) => m.productId);
    for (const file of syntheticFiles) {
      const manifest = JSON.parse(
        readFileSync(resolve(process.cwd(), SYNTH_DIR, file), 'utf8'),
      ) as { productId: string };
      expect(referenceIds, file).not.toContain(manifest.productId);
    }
  });

  for (const file of syntheticFiles) {
    describe(file, () => {
      const manifest = JSON.parse(
        readFileSync(resolve(process.cwd(), SYNTH_DIR, file), 'utf8'),
      ) as {
        productId: string;
        supportedEnvironments: readonly string[];
        requiredOperations: readonly string[];
        killSwitch: { scope: string; scopeRef?: string };
        hubRoute: { directCoreAccess: boolean };
      };

      it('is accepted by BOTH the JSON Schema and the runtime validator', () => {
        expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
        expect(() => validateGovernedManifest(manifest)).not.toThrow();
      });

      it('is DEVELOPMENT-only (never PREVIEW or PRODUCTION)', () => {
        expect(manifest.supportedEnvironments).toEqual(['DEVELOPMENT']);
      });

      it('binds its kill switch to the DEVELOPMENT environment', () => {
        expect(manifest.killSwitch.scope).toBe('ENVIRONMENT');
        expect(manifest.killSwitch.scopeRef).toBe('DEVELOPMENT');
      });

      it('declares only routable operations', () => {
        for (const op of manifest.requiredOperations) {
          expect(isRoutableOperation(op), `${manifest.productId}:${op}`).toBe(true);
        }
      });

      it('never opens a direct Core path', () => {
        expect(manifest.hubRoute.directCoreAccess).toBe(false);
      });

      it('carries no secret material', () => {
        expect(containsSecretPattern(JSON.stringify(manifest))).toBe(false);
      });
    });
  }
});

describe('production authorization is not weakened', () => {
  it('every authoritative reference manifest still omits DEVELOPMENT', () => {
    for (const entry of REFERENCE_MANIFESTS) {
      expect(entry.manifest.supportedEnvironments, entry.productId).not.toContain('DEVELOPMENT');
    }
  });

  it('every reference manifest on disk still omits DEVELOPMENT', () => {
    const files = readdirSync(resolve(process.cwd(), REFERENCE_DIR)).filter((f) =>
      f.endsWith('.manifest.json'),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const manifest = JSON.parse(
        readFileSync(resolve(process.cwd(), REFERENCE_DIR, file), 'utf8'),
      ) as { supportedEnvironments: readonly string[] };
      expect(manifest.supportedEnvironments, file).not.toContain('DEVELOPMENT');
    }
  });
});
