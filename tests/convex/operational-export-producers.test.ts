// Convex tests for the five non-alert REGIVANTA export producers (Phase 1A).
//
// Each producer writes a STRICT envelope matching its contract schema. These
// tests prove that:
//   * the export is enqueued in the same transaction as the condition,
//   * the payload parses against the strict schema for its event type,
//   * `payloadDigest` is the SHA-256 of the exact `payloadJson`,
//   * the envelope carries complianceClaim/certificationClaim = NONE,
//   * an unbound environment writes nothing.

import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  costAttributionExportSchema,
  dependencyHealthExportSchema,
  operationalIncidentExportSchema,
  serviceAvailabilityExportSchema,
  systemHealthExportSchema,
} from '@arma/contracts';
import { internal } from '../../convex/_generated/api.js';
import { identity, seedAuthorization, setup, type TestConvex } from './helpers.js';

const SVC_A = 'svc-a';

beforeEach(() => {
  vi.stubEnv('ARMA_ENVIRONMENT', 'DEVELOPMENT');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function seedOperator(
  t: TestConvex,
  environments: Array<'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION'> = ['DEVELOPMENT'],
  tenantIds: string[] = [],
) {
  await seedAuthorization(t, {
    principalId: 'exp-op',
    principalType: 'HUMAN',
    roles: ['operator'],
    serviceIds: [SVC_A],
    tenantIds,
    environments,
  });
  return t.withIdentity(identity('exp-op'));
}

const outbox = (t: TestConvex) => t.run((ctx) => ctx.db.query('operationalOutbox').collect());

function digestOf(row: { payloadJson: string }): string {
  return createHash('sha256').update(row.payloadJson).digest('hex');
}

describe('dependency health export producer', () => {
  it('enqueues a contract-valid dependencyHealth export with a matching digest', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await op.mutation(internal.observability.recordDependencyHealth, {
      snapshot: {
        snapshotId: 'snap-exp-0001',
        dependencyId: 'dep-core',
        dependencyType: 'CORE',
        environment: 'DEVELOPMENT',
        state: 'AVAILABLE',
        observedAt: 1_700_000_000_100,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      },
    });
    const rows = await outbox(t);
    const row = rows.find((r) => r.eventType === 'apiHub.dependencyHealthReported');
    expect(row).toBeDefined();
    const payload = dependencyHealthExportSchema.parse(JSON.parse(row!.payloadJson));
    expect(payload.dependencies).toHaveLength(1);
    expect(payload.dependencies[0]).toMatchObject({
      componentId: 'dep-core',
      componentKind: 'DEPENDENCY',
      mandatory: true,
      state: 'AVAILABLE',
    });
    expect(payload.complianceClaim).toBe('NONE');
    expect(payload.certificationClaim).toBe('NONE');
    expect(row!.payloadDigest).toBe(digestOf(row!));
  });
});

describe('system health export producer', () => {
  it('enqueues a systemHealth export when the derived aggregate state changes', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await op.mutation(internal.observability.recordComponentHealth, {
      snapshot: {
        snapshotId: 'cmp-exp-0001',
        componentId: 'svc-a',
        componentKind: 'SERVICE',
        environment: 'DEVELOPMENT',
        mandatory: true,
        state: 'UNAVAILABLE',
        observedAt: Date.now(),
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      },
    });
    const rows = await outbox(t);
    const row = rows.find((r) => r.eventType === 'apiHub.systemHealthReported');
    expect(row).toBeDefined();
    const payload = systemHealthExportSchema.parse(JSON.parse(row!.payloadJson));
    expect(payload.state).toBe('UNAVAILABLE');
    expect(payload.reasons.length).toBeGreaterThan(0);
    expect(row!.payloadDigest).toBe(digestOf(row!));
  });
});

describe('service availability export producer', () => {
  it('enqueues a serviceAvailability export for a single-environment caller', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await op.mutation(internal.observability.computeSloWindow, {
      window: {
        windowId: 'slo-exp-0001',
        windowStart: 1_700_000_000_000,
        windowEnd: 1_700_000_600_000,
        totalRequests: 100,
        successRatio: 0.99,
        latencyP50Ms: 10,
        latencyP95Ms: 40,
        latencyP99Ms: 90,
        availabilityRatio: 0.999,
        retryRate: 0.01,
        rateLimitEventRate: 0,
        deadLetterRate: 0,
        targetClass: 'INTERNAL_OPERATIONAL_TARGET',
        complianceClaim: 'NONE',
        breaches: [],
      },
    });
    const rows = await outbox(t);
    const row = rows.find((r) => r.eventType === 'apiHub.serviceAvailabilityReported');
    expect(row).toBeDefined();
    const payload = serviceAvailabilityExportSchema.parse(JSON.parse(row!.payloadJson));
    expect(payload.state).toBe('AVAILABLE');
    expect(payload.requests).toBe(100);
    expect(payload.targetClass).toBe('INTERNAL_OPERATIONAL_TARGET');
    expect(row!.payloadDigest).toBe(digestOf(row!));
  });

  it('writes nothing when the caller is bound to more than one environment', async () => {
    const t = setup();
    const op = await seedOperator(t, ['DEVELOPMENT', 'PRODUCTION']);
    await op.mutation(internal.observability.computeSloWindow, {
      window: {
        windowId: 'slo-exp-0002',
        windowStart: 1_700_000_000_000,
        windowEnd: 1_700_000_600_000,
        totalRequests: 100,
        successRatio: 0.99,
        latencyP50Ms: 10,
        latencyP95Ms: 40,
        latencyP99Ms: 90,
        availabilityRatio: 0.999,
        retryRate: 0.01,
        rateLimitEventRate: 0,
        deadLetterRate: 0,
        targetClass: 'INTERNAL_OPERATIONAL_TARGET',
        complianceClaim: 'NONE',
        breaches: [],
      },
    });
    const rows = await outbox(t);
    expect(rows.filter((r) => r.eventType === 'apiHub.serviceAvailabilityReported')).toHaveLength(
      0,
    );
  });
});

describe('operational incident export producer', () => {
  it('enqueues an OPEN then a RESOLVED incident export', async () => {
    const t = setup();
    const incidentId = await t.mutation(internal.connectors.openIncident, {
      connectorId: 'conn-0001',
      severity: 'CRITICAL',
      summary: 'Connector unreachable',
    });
    await t.mutation(internal.connectors.setIncidentStatus, {
      incidentId,
      status: 'RESOLVED',
    });
    const rows = (await outbox(t)).filter(
      (r) => r.eventType === 'apiHub.operationalIncidentReported',
    );
    expect(rows).toHaveLength(2);
    const payloads = rows.map((row) =>
      operationalIncidentExportSchema.parse(JSON.parse(row.payloadJson)),
    );
    expect(payloads.map((p) => p.status).sort()).toEqual(['OPEN', 'RESOLVED']);
    expect(payloads.every((p) => p.incidentRef === incidentId)).toBe(true);
    for (const row of rows) expect(row.payloadDigest).toBe(digestOf(row));
  });
});

describe('cost attribution export producer', () => {
  it('enqueues a contract-valid costAttribution export from cost events', async () => {
    const t = setup();
    const op = await seedOperator(t, ['DEVELOPMENT'], ['ten_a']);
    await t.run(async (ctx) => {
      await ctx.db.insert('apiCostEvents', {
        costEventId: 'cost-exp-0001',
        sourceHub: 'ARMA_API_HUB',
        eventVersion: '1.0.0',
        schemaVersion: '1.0.0',
        vendorId: 'vendor-a',
        connectorId: 'conn-0001',
        systemId: 'sys-a',
        serviceId: SVC_A,
        tenantId: 'ten_a',
        correlationId: 'corr-exp-0001',
        idempotencyKey: 'idem-exp-0001',
        requestId: 'req-exp-0001',
        quantity: 10,
        unitType: 'REQUEST',
        amountMinor: 250,
        currency: 'USD',
        pricingVersionId: 'price-v1',
        costStatus: 'FINALIZED',
        calculationVersion: '1.0.0',
        effectiveDate: 1_700_000_000_000,
        auditRef: 'audit-exp-0001',
        billingPeriod: '2025-01',
        createdAt: 1_700_000_000_000,
      });
    });
    const result = await op.mutation(internal.costEvents.enqueueCostAttributionExport, {
      billingPeriod: '2025-01',
      environment: 'DEVELOPMENT',
    });
    expect(result).toBe('ENQUEUED');
    const rows = await outbox(t);
    const row = rows.find((r) => r.eventType === 'apiHub.costAttributionProvided');
    expect(row).toBeDefined();
    const payload = costAttributionExportSchema.parse(JSON.parse(row!.payloadJson));
    expect(payload.billingPeriod).toBe('2025-01');
    expect(payload.totalMinor).toBe(250);
    expect(payload.currency).toBe('USD');
    expect(payload.records[0]).toMatchObject({
      costEventId: 'cost-exp-0001',
      amountMinor: 250,
    });
    expect(row!.payloadDigest).toBe(digestOf(row!));
  });

  it('is idempotent for an unchanged billing period', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('apiCostEvents', {
        costEventId: 'cost-exp-0002',
        sourceHub: 'ARMA_API_HUB',
        eventVersion: '1.0.0',
        schemaVersion: '1.0.0',
        vendorId: 'vendor-a',
        connectorId: 'conn-0001',
        systemId: 'sys-a',
        serviceId: SVC_A,
        correlationId: 'corr-exp-0002',
        idempotencyKey: 'idem-exp-0002',
        requestId: 'req-exp-0002',
        quantity: 1,
        unitType: 'REQUEST',
        amountMinor: 100,
        currency: 'USD',
        pricingVersionId: 'price-v1',
        costStatus: 'FINALIZED',
        calculationVersion: '1.0.0',
        effectiveDate: 1_700_000_000_000,
        auditRef: 'audit-exp-0002',
        billingPeriod: '2025-02',
        createdAt: 1_700_000_000_000,
      });
    });
    const first = await op.mutation(internal.costEvents.enqueueCostAttributionExport, {
      billingPeriod: '2025-02',
      environment: 'DEVELOPMENT',
    });
    const second = await op.mutation(internal.costEvents.enqueueCostAttributionExport, {
      billingPeriod: '2025-02',
      environment: 'DEVELOPMENT',
    });
    expect(first).toBe('ENQUEUED');
    expect(second).toBe('EXISTING');
    const rows = (await outbox(t)).filter((r) => r.eventType === 'apiHub.costAttributionProvided');
    expect(rows).toHaveLength(1);
  });
});
