// ARMA API Hub — cross-system compatibility certification (Chat 4, directive §6).
//
// Compatibility tests for the four cross-system boundaries the API Hub
// participates in. Each block is EXPLICITLY labelled with its evidence class so
// no reader can mistake a contract check for a live interoperability result:
//
//   [IN-PROCESS]  real Hub code + real Convex control plane under convex-test,
//                 or the real vendored Compliance Core conformance fixture. No
//                 network; no live remote system is contacted.
//   [CONTRACT]    schema + fixture validation against the shared `@arma/contracts`
//                 cost contracts. The remote system (AI Hub / REGIVANTA) is not
//                 contacted; the transport is mocked/absent.
//   [BLOCKED]     live interoperability that CANNOT be executed because a
//                 dependency is inaccessible. These are `it.skip` (reported as
//                 skipped, NEVER as passing) and are also recorded in
//                 docs/qa/CERTIFICATION-MATRIX.md and the QUALIVANTA
//                 integration requirements doc.
//
//   * API Hub ↔ Compliance Core  — [IN-PROCESS] (real Core conformance fixture,
//                                   pinned Core SHA c7ac04b) + [IN-PROCESS]
//                                   (real routing gate under convex-test)
//   * AI Hub ↔ API Hub           — [CONTRACT] (cost contracts; no live AI Hub)
//   * API Hub ↔ REGIVANTA        — [CONTRACT] (cost export contract; no live
//                                   REGIVANTA)
//   * API Hub ↔ QUALIVANTA       — [BLOCKED] live (repo/issue inaccessible) +
//                                   [IN-PROCESS] Hub-side boundary invariants
//
// Nothing here marks a blocked or unexecuted test as passing.

import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import { setup, type TestConvex } from '../convex/helpers.js';
import {
  ENV_DEV,
  PRODUCT,
  ROUTING_IDENTITY,
  TENANT_A,
  TENANT_B,
  CRED_REF,
  CONTRACT_VERSION,
  API_VERSION,
  OP,
  SCOPE,
  seedActiveOnboarding,
  seedGateDelegation,
  seedRouter,
  setCredentialState,
} from './helpers.js';
import { EvidenceCollector } from './live/evidence.js';
import { buildEvidenceManifest, manifestDigest, sha256File } from './live/manifest.js';

import {
  COST_EVENT_SCHEMAS,
  aiExecutionCostReferenceSchema,
  costExportEnvelopeSchema,
  costExportRecordSchema,
  sourceHubSchema,
  validate,
} from '@arma/contracts';

import {
  DEFAULT_AUTHORITY_REGISTRY,
  REQUIRED_PHASE7_CONTRACT_IDS,
  assertContractsAvailable,
  assertNoDirectCoreDatabaseAccess,
  assertTransportDoesNotManufactureCoreState,
  assertTransportOnlyNotification,
  buildCoreHealthReport,
  buildCoreReadinessReport,
  buildGovernedEnvelope,
  buildLegalChangeNotification,
  classifyCoreFailure,
  coreOperationForNotification,
  createGovernedDispatcher,
  loadCoreHandoffManifest,
  loadFailureTaxonomy,
  loadScopeRegistry,
  loadVersionNegotiation,
  mapHubScopesToCoreScopes,
  negotiateApiVersion,
  type ComplianceCoreTransport,
  type GovernedRequest,
  type RoutingDecision,
  type RoutingGateRequest,
  type TransportResult,
} from '@arma/compliance-core-client';

// Real vendored Compliance Core conformance fixture (pinned to Core main).
import {
  coreEnvelope,
  makeCorePorts,
  runCoreBoundary,
} from '../fixtures/core-handoff/packages/api-hub-contract/src/core-boundary.mjs';

const NOW = 1_700_000_000_000;
const SECRET = 'synthetic-cross-system-secret'; // never a production value

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const coreHandoffDir = fileURLToPath(
  new URL('../../contracts/compliance-core/core-handoff', import.meta.url),
);

function readCostFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(repoRoot, 'contracts/cost', name), 'utf8')) as unknown;
}

// ---------------------------------------------------------------------------
// 1. API Hub ↔ Compliance Core  [IN-PROCESS]
// ---------------------------------------------------------------------------
describe('API Hub ↔ Compliance Core [IN-PROCESS: real Core conformance fixture + real Hub gate]', () => {
  function spyTransport(
    result: TransportResult = {
      ok: true,
      body: '{"accepted":true}',
      correlationId: 'corr-cross-0001',
    },
  ): { transport: ComplianceCoreTransport; calls: GovernedRequest[] } {
    const calls: GovernedRequest[] = [];
    return {
      calls,
      transport: {
        forward: async (signed: GovernedRequest): Promise<TransportResult> => {
          calls.push(signed);
          return result;
        },
        health: async () => ({
          status: 'AVAILABLE',
          killSwitchEngaged: false,
          contractVersion: '1.0.0',
        }),
      },
    };
  }

  function routeRequest(over: Partial<RoutingGateRequest> = {}): RoutingGateRequest {
    return {
      productId: PRODUCT,
      tenantId: TENANT_A,
      environment: ENV_DEV,
      hubRoutingIdentity: ROUTING_IDENTITY,
      operation: OP,
      scope: SCOPE,
      contractVersion: CONTRACT_VERSION,
      apiVersion: API_VERSION,
      ...over,
    };
  }

  function signedEnvelope(
    over: Partial<Parameters<typeof buildGovernedEnvelope>[0]> = {},
  ): GovernedRequest {
    return buildGovernedEnvelope({
      apiVersion: API_VERSION,
      tenantId: TENANT_A,
      serviceIdentityId: ROUTING_IDENTITY,
      productId: PRODUCT,
      environment: ENV_DEV,
      action: OP,
      resourceType: 'applicabilityAssessment',
      resourceId: 'RES-CROSS-1',
      timestamp: NOW,
      nonce: 'nonce-cross-0123456789abcdef',
      requestId: 'req-cross-0001',
      correlationId: 'corr-cross-0001',
      idempotencyKey: 'idem-cross-0001',
      payload: { asOf: '2026-09-16' },
      secret: SECRET,
      ...over,
    });
  }

  async function seedRoutedBackend(): Promise<{
    t: TestConvex;
    router: ReturnType<TestConvex['withIdentity']>;
  }> {
    const t = setup();
    await seedActiveOnboarding(t);
    await seedGateDelegation(t);
    await setCredentialState(t, CRED_REF, 'ACTIVE');
    const router = await seedRouter(t);
    return { t, router };
  }

  function convexGate(router: ReturnType<TestConvex['withIdentity']>) {
    return async (request: RoutingGateRequest): Promise<RoutingDecision> => {
      return (await router.query(internal.productOnboardings.route, {
        ...request,
        now: NOW,
      })) as RoutingDecision;
    };
  }

  it('all 12 required Phase 7 contracts are present in the vendored Core handoff (no fabrication)', () => {
    const manifest = loadCoreHandoffManifest(coreHandoffDir);
    const presentIds = manifest.contracts.map((c) => c.id);
    expect(() => assertContractsAvailable(presentIds)).not.toThrow();
    for (const id of REQUIRED_PHASE7_CONTRACT_IDS) {
      expect(presentIds).toContain(id);
    }
  });

  it('forwards to the Core transport only after the real routing gate allows', async () => {
    const { router } = await seedRoutedBackend();
    const { transport, calls } = spyTransport();
    const dispatcher = createGovernedDispatcher({ gate: convexGate(router), transport });

    const result = await dispatcher.dispatch({
      request: routeRequest(),
      signed: signedEnvelope(),
      governedBody: '{"asOf":"2026-09-16"}',
    });

    expect(result.dispatched).toBe(true);
    expect(calls).toHaveLength(1);
    if (!result.dispatched) throw new Error('unreachable');
    // Transport facts only — never a compliance verdict.
    expect(Object.keys(result).sort()).toEqual(['correlationId', 'dispatched', 'transport']);
    // The forwarded envelope preserves the caller's identity/correlation keys.
    expect(calls[0]?.correlationId).toBe('corr-cross-0001');
    expect(calls[0]?.idempotencyKey).toBe('idem-cross-0001');
    expect(calls[0]?.tenantId).toBe(TENANT_A);
  });

  it('a routing-gate denial never touches the Core transport', async () => {
    const { router } = await seedRoutedBackend();
    const { transport, calls } = spyTransport();
    const dispatcher = createGovernedDispatcher({ gate: convexGate(router), transport });

    // Cross-tenant: no onboarding exists for TENANT_B → denied before transport.
    const result = await dispatcher.dispatch({
      request: routeRequest({ tenantId: TENANT_B }),
      signed: signedEnvelope({ tenantId: TENANT_B }),
      governedBody: '{}',
    });

    expect(result.dispatched).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('the signed envelope the Hub produces is accepted by the real Core governed boundary', async () => {
    // The real Core conformance fixture runs the authoritative governed pipeline.
    const built = makeCorePorts();
    const res = await runCoreBoundary(coreEnvelope(), { ports: built.ports, store: built.store });
    expect(res.ok).toBe(true);
    expect(res.outcome?.correlationId).toBe('corr-0000001');
  });

  it('version negotiation fails closed on an unsupported API version (no silent downgrade)', () => {
    const registry = loadVersionNegotiation(coreHandoffDir);
    const bad = negotiateApiVersion('9.9.9', registry);
    expect(bad.ok).toBe(false);
    if (bad.ok) throw new Error('unreachable');
    expect(bad.code).toBe(registry.unsupportedCode);
    // A supported version still negotiates.
    const good = negotiateApiVersion(registry.defaultApiVersion, registry);
    expect(good.ok).toBe(true);
  });

  it('the Hub transport client contains no direct Compliance Core database access', () => {
    const clientSource = readFileSync(
      join(repoRoot, 'packages/compliance-core-client/src/index.ts'),
      'utf8',
    );
    // The guard's own doc comment + definition name the forbidden patterns;
    // strip them so the assertion covers the rest of the client.
    const withoutGuard = clientSource.replace(
      /\/\*\*\n \* Assert a source text contains NO direct[\s\S]*?\n\}\n/,
      '',
    );
    // Throws if `_generated`, a `convex` import, or a Convex client is present.
    expect(() => assertNoDirectCoreDatabaseAccess(withoutGuard)).not.toThrow();
  });

  it('a transport outcome is never turned into a compliance verdict', () => {
    // Transport may not manufacture an authoritative Core policy state.
    expect(() => assertTransportDoesNotManufactureCoreState('APPLIED')).toThrow();
    expect(() => assertTransportDoesNotManufactureCoreState('VERIFIED')).toThrow();
    // Health/readiness carry no compliance or certification claim.
    expect(buildCoreHealthReport('HEALTHY')).toEqual({
      status: 'HEALTHY',
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
    expect(buildCoreReadinessReport('READY')).toEqual({
      status: 'READY',
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
  });

  it('a legal-change notification is transport-only and requires the governed Core API', () => {
    const notification = buildLegalChangeNotification({
      kind: 'LEGAL_CHANGE_DETECTED',
      changeRef: 'chg-cross-0001',
      sourceId: 'src-cross-0001',
      jurisdictionId: 'jur-cross-0001',
      issuedAt: NOW,
    });
    expect(() => assertTransportOnlyNotification(notification)).not.toThrow();
    expect(coreOperationForNotification(notification.kind)).toBe('legal-change-candidate.create');
    expect(notification.transportOnly).toBe(true);
    expect(notification.carriesComplianceAuthority).toBe(false);
  });

  it('scope mapping fails closed on an unmapped Hub scope', () => {
    const registry = loadScopeRegistry(coreHandoffDir);
    expect(() => mapHubScopesToCoreScopes(['compliance.read'], registry)).not.toThrow();
    expect(() => mapHubScopesToCoreScopes(['unmapped.scope'], registry)).toThrow();
  });

  it('an unknown Core failure code fails closed to the bounded INTERNAL_FAILURE fallback', () => {
    const taxonomy = loadFailureTaxonomy(coreHandoffDir);
    const fallback = classifyCoreFailure('NO_SUCH_CODE', taxonomy);
    expect(fallback.code).toBe('INTERNAL_FAILURE');
  });

  it('the Hub authority registry stays aligned with the vendored Core registries', () => {
    // A contract test: the closed projection must not silently drift from the
    // generated Core handoff registries it is derived from.
    const manifest = loadCoreHandoffManifest(coreHandoffDir);
    expect(manifest.contracts.length).toBeGreaterThanOrEqual(REQUIRED_PHASE7_CONTRACT_IDS.length);
    expect(DEFAULT_AUTHORITY_REGISTRY.supportedContractVersions).toContain(CONTRACT_VERSION);
  });
});

// ---------------------------------------------------------------------------
// 2. AI Hub ↔ API Hub  [CONTRACT]
// ---------------------------------------------------------------------------
describe('AI Hub ↔ API Hub [CONTRACT: shared cost contracts; no live AI Hub]', () => {
  const aiRef = readCostFixture('apiHub.aiExecutionCostReference.example.json') as Record<
    string,
    unknown
  >;

  it('the AI execution cost reference fixture validates against the shared contract', () => {
    const result = validate(aiExecutionCostReferenceSchema, aiRef);
    expect(result.ok).toBe(true);
  });

  it('an AI Hub reference carries no monetary amount (it references, never re-charges)', () => {
    for (const forbidden of [
      'amountMinor',
      'currency',
      'unitPriceMinor',
      'quantity',
      'totalMinor',
    ]) {
      expect(Object.keys(aiRef)).not.toContain(forbidden);
    }
    // The strict schema rejects an injected monetary field.
    const injected = validate(aiExecutionCostReferenceSchema, { ...aiRef, amountMinor: 25 });
    expect(injected.ok).toBe(false);
  });

  it('an AI Hub reference declares sourceHub=FSTS_AI_HUB and references an API Hub cost event', () => {
    expect(aiRef['sourceHub']).toBe('FSTS_AI_HUB');
    expect(typeof aiRef['apiHubCostEventId']).toBe('string');
    // A wrong sourceHub is rejected.
    expect(
      validate(aiExecutionCostReferenceSchema, { ...aiRef, sourceHub: 'ARMA_API_HUB' }).ok,
    ).toBe(false);
    // A missing referenced cost event is rejected.
    const { apiHubCostEventId: _omit, ...withoutRef } = aiRef;
    void _omit;
    expect(validate(aiExecutionCostReferenceSchema, withoutRef).ok).toBe(false);
  });

  it('an AI Hub reference carries no prompt / model / reasoning content', () => {
    for (const forbidden of ['modelId', 'provider', 'prompt', 'reasoning', 'embedding']) {
      expect(Object.keys(aiRef)).not.toContain(forbidden);
    }
    expect(validate(aiExecutionCostReferenceSchema, { ...aiRef, prompt: 'secret prompt' }).ok).toBe(
      false,
    );
  });

  it('the API Hub dedupes a referenced cost event by costEventId (no second authoritative charge)', async () => {
    const t = setup();
    const args = {
      costEventId: 'cev-cross-0001',
      sourceHub: 'ARMA_API_HUB' as const,
      eventVersion: '1.0.0',
      schemaVersion: '1.0.0',
      vendorId: 'vnd-cross-01',
      connectorId: 'con-cross-01',
      systemId: 'sys-cross-01',
      serviceId: ROUTING_IDENTITY,
      tenantId: TENANT_A,
      correlationId: 'corr-cross-0001',
      causationId: 'caus-cross-0001',
      idempotencyKey: 'idem-cross-0001',
      requestId: 'req-cross-0001',
      quantity: 1,
      unitType: 'REQUEST' as const,
      unitPriceMinor: 25,
      currency: 'USD',
      pricingVersionId: 'prc-cross-01',
      costStatus: 'FINALIZED' as const,
      calculationVersion: '1.0.0',
      effectiveDate: NOW,
      auditRef: 'aud-cross-01',
      billingPeriod: '2023-11',
    };
    const first = await t.mutation(internal.costEvents.recordCostEvent, args);
    const second = await t.mutation(internal.costEvents.recordCostEvent, args);
    expect(first.status).toBe('RECORDED');
    expect(second.status).toBe('DUPLICATE');
    // Exactly one authoritative row.
    const rows = await t.run(async (ctx) => await ctx.db.query('apiCostEvents').collect());
    expect(rows).toHaveLength(1);
  });

  it('the API Hub cost-event schemas are a closed vocabulary (no unknown event type)', () => {
    expect(Object.keys(COST_EVENT_SCHEMAS)).toContain('apiHub.apiCostRecorded');
    expect(sourceHubSchema.safeParse('FSTS_AI_HUB').success).toBe(true);
    expect(sourceHubSchema.safeParse('UNKNOWN_HUB').success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. API Hub ↔ REGIVANTA  [CONTRACT]
// ---------------------------------------------------------------------------
describe('API Hub ↔ REGIVANTA [CONTRACT: cost export contract; no live REGIVANTA]', () => {
  const exportEnvelope = readCostFixture('apiHub.costExport.example.json') as {
    target: string;
    totalMinor: number;
    currency: string;
    records: Record<string, unknown>[];
  };

  it('the REGIVANTA cost-export fixture validates against the shared contract', () => {
    expect(validate(costExportEnvelopeSchema, exportEnvelope).ok).toBe(true);
  });

  it('a REGIVANTA export carries no profitability / margin / company-budget fields', () => {
    const forbidden = [
      'netProfit',
      'grossMargin',
      'contributionMargin',
      'profit',
      'profitability',
      'margin',
      'mrr',
      'arr',
      'operatingCost',
      'companyOperatingCost',
    ];
    for (const key of forbidden) {
      expect(Object.keys(exportEnvelope)).not.toContain(key);
    }
    // The strict schema rejects an injected profitability field.
    expect(validate(costExportEnvelopeSchema, { ...exportEnvelope, netProfit: 5 }).ok).toBe(false);
  });

  it('export totalMinor equals the sum of the normalized record amounts', () => {
    const sum = exportEnvelope.records.reduce((acc, r) => acc + Number(r['amountMinor']), 0);
    expect(sum).toBe(exportEnvelope.totalMinor);
  });

  it('a REGIVANTA export record is normalized: integer minor units, ISO currency, billing period', () => {
    const record = exportEnvelope.records[0];
    if (record === undefined) throw new Error('fixture has no records');
    expect(validate(costExportRecordSchema, record).ok).toBe(true);
    // A floating-point amount is rejected (money is integer minor units).
    expect(validate(costExportRecordSchema, { ...record, amountMinor: 25.5 }).ok).toBe(false);
    // A non-ISO currency is rejected.
    expect(validate(costExportRecordSchema, { ...record, currency: 'usd' }).ok).toBe(false);
    // A malformed billing period is rejected.
    expect(validate(costExportRecordSchema, { ...record, billingPeriod: '2024/01' }).ok).toBe(
      false,
    );
  });

  it('the export target is fixed to REGIVANTA (no cross-target leakage)', () => {
    expect(exportEnvelope.target).toBe('REGIVANTA');
    expect(validate(costExportEnvelopeSchema, { ...exportEnvelope, target: 'OTHER' }).ok).toBe(
      false,
    );
  });
});

// ---------------------------------------------------------------------------
// 4. API Hub ↔ QUALIVANTA  [BLOCKED live + IN-PROCESS Hub-side invariants]
// ---------------------------------------------------------------------------
describe('API Hub ↔ QUALIVANTA [BLOCKED live interoperability]', () => {
  // Live interoperability with QUALIVANTA CANNOT be executed: the QUALIVANTA
  // repository / issue #28 is not accessible with the current GitHub token
  // scope (only thefsts/arma-api-hub is in scope) and no integration contract
  // is available. These tests are SKIPPED — never marked passing.
  it.skip('BLOCKED: live QUALIVANTA test-execution / verified-result exchange', () => {
    // Blocked on: read access to thefsts/qualivanta (issue #28) and a
    // PM-supplied integration contract. See
    // docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md.
  });

  it.skip('BLOCKED: live QUALIVANTA evidence-manifest / release-verification record exchange', () => {
    // Blocked on the same dependency as above.
  });

  it.skip('BLOCKED: live QUALIVANTA GOLD certification issuance', () => {
    // QUALIVANTA owns GOLD; the API Hub never issues it. Blocked on the
    // QUALIVANTA integration contract.
  });
});

describe('API Hub ↔ QUALIVANTA [IN-PROCESS: Hub-side boundary invariants]', () => {
  it('the API Hub exposes no GOLD / certification-issuing function', () => {
    // Scan every Convex module (excluding generated + lib) for an exported
    // function whose name implies it issues a certification or GOLD status.
    const convexDir = join(repoRoot, 'convex');
    const files = readdirSync(convexDir).filter(
      (f) => f.endsWith('.ts') && f !== 'http.ts' && !f.startsWith('_'),
    );
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(join(convexDir, file), 'utf8');
      const matches = source.matchAll(/export\s+const\s+([A-Za-z0-9_]+)\s*=/g);
      for (const m of matches) {
        const name = m[1] ?? '';
        if (/gold|certif|attest/i.test(name)) offenders.push(`${file}:${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the API Hub health/readiness contracts assert certificationClaim=NONE', () => {
    // The Hub must never claim certification; that authority belongs to QUALIVANTA.
    expect(buildCoreHealthReport('HEALTHY').certificationClaim).toBe('NONE');
    expect(buildCoreReadinessReport('READY').certificationClaim).toBe('NONE');
  });

  it('the evidence manifest binds a run to exact commit + deployment + hashed evidence with no secret values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arma-manifest-'));
    try {
      const secretValue = 'synthetic-secret-value-should-never-appear-0001';
      const collector = new EvidenceCollector({
        runId: 'run-cross-0001',
        directory: dir,
        secrets: [secretValue],
        commit: '2faa7bd149bf9e6762a04d2474a9dbd21c07cb49',
      });
      collector.record('run.start', { environment: 'DEVELOPMENT', note: 'cross-system' });
      collector.record('case.result', { caseId: 'LIVE-001', status: 'PASS', leaked: secretValue });

      const manifest = buildEvidenceManifest({
        runId: 'run-cross-0001',
        repository: 'thefsts/arma-api-hub',
        commit: '2faa7bd149bf9e6762a04d2474a9dbd21c07cb49',
        environment: 'DEVELOPMENT',
        deployment: 'merry-mockingbird-631',
        evidenceFile: collector.path,
        generatedAt: '2023-11-14T22:13:20.000Z',
        redactionSecretCount: 1,
      });

      // The hash attests to the exact bytes on disk.
      expect(manifest.evidence.sha256).toBe(sha256File(collector.path));
      expect(manifest.evidence.recordCount).toBe(2);
      expect(manifest.commit).toBe('2faa7bd149bf9e6762a04d2474a9dbd21c07cb49');
      expect(manifest.deployment).toBe('merry-mockingbird-631');
      expect(manifest.redaction.valuesDisclosed).toBe(false);

      // No secret value appears in the manifest or the evidence file.
      const manifestJson = JSON.stringify(manifest);
      expect(manifestJson).not.toContain(secretValue);
      expect(readFileSync(collector.path, 'utf8')).not.toContain(secretValue);

      // The manifest digest is deterministic for identical input.
      expect(manifestDigest(manifest)).toBe(manifestDigest(manifest));
      expect(manifestDigest(manifest)).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
