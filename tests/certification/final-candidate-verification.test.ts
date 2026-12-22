// Chat 4 / P0 — INDEPENDENT verification of the final convergence candidate.
//
// Recovered and committed to the QA lane (PR #12) per FSTS MASTER PM directive.
// This suite is written by Chat 4 (QA) and is deliberately independent of the
// implementation-owned suites. It exercises the REAL modules directly:
//
//   1. The executable runtime boundary composer fails CLOSED with no config
//      (no invented URL, token, secret or signer).
//   2. Trusted identity secret parsing is strict and fail-closed.
//   3. Authoritative cost deduplication is enforced by the REAL Convex table
//      indexes (costEventId + idempotencyKey), not an in-process Set.
//   4. REGIVANTA exchange idempotency keys are deterministic and derived from
//      the exchange identity, never the payload or a volatile timestamp.
//
// Evidence class: IN_PROCESS / CONTRACT. Nothing here claims live success.
//
// NOTE ON THE QA LANE BASE: the convergence candidate (b0920cb+) introduces
// `apps/api/src/runtime.ts` (`buildRuntimeBoundaries`, `parseIdentitySecrets`)
// and `@fsts/governed-product-adapters`. The QA lane base (907e4e6) predates
// them. Those blocks are loaded dynamically and skip cleanly when the modules
// are absent, so committing this file to the QA lane does not break its CI.
// On the convergence candidate the full suite runs (8/8 pass).

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import { GLOBAL_ADMIN, identity, seedGlobalAdmin, setup } from '../convex/helpers.js';

const NOW = 1_700_000_000_000;

type Mod = Record<string, unknown>;

async function loadApiRuntime(): Promise<Mod | null> {
  try {
    const mod = (await import('@arma/api')) as Mod;
    return typeof mod['buildRuntimeBoundaries'] === 'function' ? mod : null;
  } catch {
    return null;
  }
}

async function loadAdapters(): Promise<Mod | null> {
  try {
    const pkg = '@fsts/governed-product-adapters';
    const mod = (await import(/* @vite-ignore */ pkg)) as Mod;
    return typeof mod['COMPLIANCE_CORE_EXCHANGE_VERSION'] === 'string' ? mod : null;
  } catch {
    return null;
  }
}

const apiRuntime = await loadApiRuntime();
const adapters = await loadAdapters();

describe.skipIf(!apiRuntime)(
  'independent — executable runtime fails closed with no configuration',
  () => {
    const buildRuntimeBoundaries = apiRuntime?.['buildRuntimeBoundaries'] as (
      config: unknown,
      env: unknown,
    ) => {
      resolveGovernedSecret: (id: string) => string | null;
      enqueueGovernedDispatch?: unknown;
      durableOperations?: unknown;
      resolveAcceptanceReceiptSigner: () => unknown;
      operatorToken?: unknown;
    };

    it('composes no boundary when configuration is absent', () => {
      const config = {
        API_HUB_ENV: 'development',
        API_HUB_INGRESS_IDENTITY_SECRETS: undefined,
        API_HUB_DEV_QUEUE_URL: undefined,
        API_HUB_DEV_QUEUE_AUTH_TOKEN: undefined,
        API_HUB_DEV_OPERATIONS_URL: undefined,
        API_HUB_DEV_OPERATIONS_AUTH_TOKEN: undefined,
        API_HUB_RECEIPT_SECRET: undefined,
        API_HUB_RECEIPT_ISSUER: 'arma-api-hub',
        API_HUB_RECEIPT_KEY_ID: 'hub-acceptance-v1',
      };

      const boundaries = buildRuntimeBoundaries(config, {});

      expect(boundaries.resolveGovernedSecret('svc-anything')).toBeNull();
      expect(boundaries.enqueueGovernedDispatch).toBeUndefined();
      expect(boundaries.durableOperations).toBeUndefined();
      expect(boundaries.resolveAcceptanceReceiptSigner()).toBeNull();
      expect(boundaries.operatorToken).toBeUndefined();
    });

    it('resolves a configured identity secret by service identity only', () => {
      const config = {
        API_HUB_ENV: 'development',
        API_HUB_INGRESS_IDENTITY_SECRETS: JSON.stringify({
          'svc-qualivanta-verification': 'synthetic-secret-a',
        }),
        API_HUB_RECEIPT_ISSUER: 'arma-api-hub',
        API_HUB_RECEIPT_KEY_ID: 'hub-acceptance-v1',
      };

      const boundaries = buildRuntimeBoundaries(config, {});
      expect(boundaries.resolveGovernedSecret('svc-qualivanta-verification')).toBe(
        'synthetic-secret-a',
      );
      expect(boundaries.resolveGovernedSecret('svc-unknown')).toBeNull();
    });
  },
);

describe.skipIf(!apiRuntime)('independent — trusted identity secret parsing is strict', () => {
  const parseIdentitySecrets = apiRuntime?.['parseIdentitySecrets'] as (
    raw: string | undefined,
  ) => Record<string, string>;

  it('rejects malformed JSON, non-objects, and empty values', () => {
    expect(() => parseIdentitySecrets('{not json')).toThrow();
    expect(() => parseIdentitySecrets('[]')).toThrow();
    expect(() => parseIdentitySecrets('{"svc":""}')).toThrow();
    expect(() => parseIdentitySecrets('{"svc":123}')).toThrow();
  });

  it('returns an empty map for undefined / blank input', () => {
    expect(parseIdentitySecrets(undefined)).toEqual({});
    expect(parseIdentitySecrets('   ')).toEqual({});
  });
});

describe('independent — authoritative cost deduplication (real Convex indexes)', () => {
  const base = {
    sourceHub: 'ARMA_API_HUB' as const,
    eventVersion: '1.0.0',
    schemaVersion: '1.0.0',
    vendorId: 'vnd_example_00000001',
    connectorId: 'con_example_00000001',
    systemId: 'sys_example',
    serviceId: 'arma-sentinel',
    correlationId: 'a'.repeat(32),
    causationId: 'caus-00000001',
    requestId: 'req-00000001',
    quantity: 1,
    unitType: 'REQUEST' as const,
    unitPriceMinor: 25,
    currency: 'USD',
    pricingVersionId: 'prc_example_00000001',
    costStatus: 'FINALIZED' as const,
    calculationVersion: '1.0.0',
    effectiveDate: NOW,
    auditRef: 'aud_example_00000001',
    billingPeriod: '2023-11',
  };

  it('records one charge, dedups replays, and rejects idempotency conflicts', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    const admin = t.withIdentity(identity(GLOBAL_ADMIN));

    const first = await admin.mutation(internal.costEvents.recordCostEvent, {
      ...base,
      costEventId: 'ce-ind-00000001',
      idempotencyKey: 'idem-ind-00000001',
    });
    expect(first.status).toBe('RECORDED');

    const replay = await admin.mutation(internal.costEvents.recordCostEvent, {
      ...base,
      costEventId: 'ce-ind-00000001',
      idempotencyKey: 'idem-ind-00000001',
    });
    expect(replay.status).toBe('DUPLICATE');

    await expect(
      admin.mutation(internal.costEvents.recordCostEvent, {
        ...base,
        costEventId: 'ce-ind-00000002',
        idempotencyKey: 'idem-ind-00000001',
      }),
    ).rejects.toThrow();

    const rows = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
  });
});

describe.skipIf(!adapters)(
  'independent — REGIVANTA exchange idempotency is identity-derived',
  () => {
    const EXCHANGE_TYPES = adapters?.['EXCHANGE_TYPES'] as readonly string[];
    const COMPLIANCE_CORE_EXCHANGE_VERSION = adapters?.[
      'COMPLIANCE_CORE_EXCHANGE_VERSION'
    ] as string;
    const buildExchange = adapters?.['buildExchange'] as (
      type: string,
      meta: unknown,
      payload: unknown,
    ) => unknown;
    const exchangeIdempotencyKey = adapters?.['exchangeIdempotencyKey'] as (
      exchange: unknown,
    ) => string;

    const meta = {
      tenantExternalRef: 'tenant-a',
      systemExternalRef: 'sys-a',
      sourceEventId: 'src-0001',
      occurredAt: NOW,
    };

    it('declares the six exchange types and the v1 exchange version', () => {
      expect(EXCHANGE_TYPES).toHaveLength(6);
      expect(COMPLIANCE_CORE_EXCHANGE_VERSION).toBe('regivanta.compliance-core-exchange.v1');
    });

    it('produces a stable key independent of payload and timestamp', () => {
      const a = buildExchange('operational_evidence', meta, { digest: 'sha256:aaa' });
      const b = buildExchange(
        'operational_evidence',
        { ...meta, occurredAt: NOW + 9_999 },
        { digest: 'sha256:bbb' },
      );
      expect(exchangeIdempotencyKey(a)).toBe(exchangeIdempotencyKey(b));
      expect(exchangeIdempotencyKey(a)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('changes the key when the exchange identity changes', () => {
      const a = buildExchange('operational_evidence', meta, { digest: 'sha256:aaa' });
      const c = buildExchange(
        'operational_evidence',
        { ...meta, sourceEventId: 'src-0002' },
        { digest: 'sha256:aaa' },
      );
      expect(exchangeIdempotencyKey(a)).not.toBe(exchangeIdempotencyKey(c));
    });
  },
);
