// Convex authentication configuration (Phase 1A, item 9).
//
// The config must never introduce a placeholder issuer. It is driven by
// `ARMA_TRUSTED_ISSUER` and fails closed: with the issuer unset, no provider
// is configured and no caller identity can be accepted.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AuthConfigModule = {
  default: { providers: Array<Record<string, unknown>> };
};

async function loadConfig(): Promise<AuthConfigModule> {
  vi.resetModules();
  return (await import('../../convex/auth.config.js')) as AuthConfigModule;
}

const ORIGINAL_ISSUER = process.env.ARMA_TRUSTED_ISSUER;
const ORIGINAL_AUDIENCE = process.env.ARMA_TRUSTED_AUDIENCE;

beforeEach(() => {
  delete process.env.ARMA_TRUSTED_ISSUER;
  delete process.env.ARMA_TRUSTED_AUDIENCE;
});

afterEach(() => {
  if (ORIGINAL_ISSUER === undefined) delete process.env.ARMA_TRUSTED_ISSUER;
  else process.env.ARMA_TRUSTED_ISSUER = ORIGINAL_ISSUER;
  if (ORIGINAL_AUDIENCE === undefined) delete process.env.ARMA_TRUSTED_AUDIENCE;
  else process.env.ARMA_TRUSTED_AUDIENCE = ORIGINAL_AUDIENCE;
});

describe('convex/auth.config.ts', () => {
  it('configures no provider when ARMA_TRUSTED_ISSUER is unset (fail closed)', async () => {
    const config = await loadConfig();
    expect(config.default.providers).toEqual([]);
  });

  it('configures no provider when ARMA_TRUSTED_ISSUER is blank', async () => {
    process.env.ARMA_TRUSTED_ISSUER = '   ';
    const config = await loadConfig();
    expect(config.default.providers).toEqual([]);
  });

  it('trusts exactly the configured issuer when ARMA_TRUSTED_ISSUER is set', async () => {
    process.env.ARMA_TRUSTED_ISSUER = 'https://issuer.test.arma.local';
    const config = await loadConfig();
    expect(config.default.providers).toEqual([
      { domain: 'https://issuer.test.arma.local', applicationID: 'arma-api-hub' },
    ]);
  });

  it('uses ARMA_TRUSTED_AUDIENCE as the application id when set', async () => {
    process.env.ARMA_TRUSTED_ISSUER = 'https://issuer.test.arma.local';
    process.env.ARMA_TRUSTED_AUDIENCE = 'arma-api-hub-production';
    const config = await loadConfig();
    expect(config.default.providers).toEqual([
      { domain: 'https://issuer.test.arma.local', applicationID: 'arma-api-hub-production' },
    ]);
  });

  it('never configures a placeholder or example issuer', async () => {
    const config = await loadConfig();
    const serialized = JSON.stringify(config.default);
    expect(serialized).not.toMatch(/example\.com|placeholder|clerk|auth0|localhost/i);
  });
});
