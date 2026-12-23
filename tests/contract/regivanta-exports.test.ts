// Phase 9 — API Hub -> REGIVANTA oversight export contracts.
//
// These pin the boundary: API Hub supplies operational signals and cost
// attribution only; it never carries a compliance/certification claim, a
// margin/profitability/allocation field, or a secret.

import { describe, expect, it } from 'vitest';
import {
  REGIVANTA_EXPORT_SCHEMAS,
  costAttributionExportSchema,
  dependencyHealthExportSchema,
  operationalAlertExportSchema,
  operationalIncidentExportSchema,
  serviceAvailabilityExportSchema,
  systemHealthExportSchema,
} from '@arma/contracts';

const base = {
  exportId: 'exp_00000001',
  sourceHub: 'ARMA_API_HUB' as const,
  target: 'REGIVANTA' as const,
  schemaVersion: '1.0.0',
  environment: 'DEVELOPMENT' as const,
  correlationId: 'corr-regivanta-0001',
  idempotencyKey: 'idem-regivanta-0001',
  generatedAt: '1700000000000',
  complianceClaim: 'NONE' as const,
  certificationClaim: 'NONE' as const,
};

describe('REGIVANTA oversight export contracts', () => {
  it('registers all six oversight export types', () => {
    expect(Object.keys(REGIVANTA_EXPORT_SCHEMAS).sort()).toEqual([
      'apiHub.costAttributionProvided',
      'apiHub.dependencyHealthReported',
      'apiHub.operationalAlertRaised',
      'apiHub.operationalIncidentReported',
      'apiHub.serviceAvailabilityReported',
      'apiHub.systemHealthReported',
    ]);
  });

  it('validates a system health export', () => {
    const parsed = systemHealthExportSchema.safeParse({
      ...base,
      eventType: 'apiHub.systemHealthReported',
      state: 'AVAILABLE',
      reasons: [],
    });
    expect(parsed.success).toBe(true);
  });

  it('validates a dependency health export', () => {
    const parsed = dependencyHealthExportSchema.safeParse({
      ...base,
      eventType: 'apiHub.dependencyHealthReported',
      dependencies: [
        {
          componentId: 'core',
          componentKind: 'DEPENDENCY',
          mandatory: true,
          state: 'AVAILABLE',
          observedAt: '1700000000000',
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('validates an operational incident export', () => {
    const parsed = operationalIncidentExportSchema.safeParse({
      ...base,
      eventType: 'apiHub.operationalIncidentReported',
      incidentRef: 'inc_0001',
      status: 'OPEN',
      severity: 'CRITICAL',
      summary: 'vendor outage',
      openedAt: '1700000000000',
    });
    expect(parsed.success).toBe(true);
  });

  it('validates a service availability export with the internal target class', () => {
    const parsed = serviceAvailabilityExportSchema.safeParse({
      ...base,
      eventType: 'apiHub.serviceAvailabilityReported',
      windowStart: '1700000000000',
      windowEnd: '1700000060000',
      state: 'AVAILABLE',
      requests: 10,
      failures: 0,
      availabilityRatio: 1,
      targetClass: 'INTERNAL_OPERATIONAL_TARGET',
    });
    expect(parsed.success).toBe(true);
  });

  it('validates an operational alert export', () => {
    const parsed = operationalAlertExportSchema.safeParse({
      ...base,
      eventType: 'apiHub.operationalAlertRaised',
      alertId: 'alt_0001',
      alertKind: 'KILL_SWITCH_ENGAGED',
      severity: 'CRITICAL',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a compliance or certification claim', () => {
    expect(
      systemHealthExportSchema.safeParse({
        ...base,
        eventType: 'apiHub.systemHealthReported',
        state: 'AVAILABLE',
        reasons: [],
        complianceClaim: 'CERTIFIED',
      }).success,
    ).toBe(false);
  });

  it('cost attribution carries no allocation, margin, or profitability field', () => {
    const record = {
      ...base,
      eventType: 'apiHub.costAttributionProvided',
      billingPeriod: '2024-01',
      records: [
        {
          costEventId: 'cev_00000001',
          vendorId: 'vendor_x',
          connectorId: 'con_x',
          tenantId: 'tenant_a',
          productId: 'arma-sentinel',
          amountMinor: 25,
          currency: 'USD',
        },
      ],
      totalMinor: 25,
      currency: 'USD',
    };
    expect(costAttributionExportSchema.safeParse(record).success).toBe(true);
    for (const forbidden of ['marginMinor', 'profitMinor', 'allocationMinor', 'markupPct']) {
      expect(costAttributionExportSchema.safeParse({ ...record, [forbidden]: 1 }).success).toBe(
        false,
      );
    }
  });
});
