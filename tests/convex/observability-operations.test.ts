// Convex operational events / component health / readiness / metrics tests
// (Phase 9, Chat 3).
//
// These exercise the additive operational capabilities in
// `convex/observability.ts`:
//
//   * recordOperationalEvent / listOperationalEvents
//   * recordComponentHealth / getComponentHealth / getServiceReadiness
//   * recordOperationalMetrics / listOperationalMetrics
//   * purgeExpiredOperationalEvents
//
// Properties proven: privileged writes, duplicate-id CONFLICT, server-derived
// category/severity, bounded indexed reads, fail-closed derivation, and the
// honesty invariant (complianceClaim=NONE, certificationClaim=NONE).

import { describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import { identity, seedAuthorization, setup, type TestConvex } from '../convex/helpers.js';

const SVC_A = 'svc-a';
const SVC_B = 'svc-b';
const TEN_A = 'ten_a';
const TEN_B = 'ten_b';

async function seedOperator(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: 'ops-op',
    principalType: 'HUMAN',
    roles: ['operator'],
    serviceIds: [SVC_A],
    tenantIds: [TEN_A],
    environments: ['DEVELOPMENT', 'PRODUCTION'],
  });
  return t.withIdentity(identity('ops-op'));
}

async function seedViewer(t: TestConvex) {
  await seedAuthorization(t, {
    principalId: 'ops-viewer',
    principalType: 'HUMAN',
    roles: ['viewer'],
    serviceIds: [SVC_A],
    tenantIds: [TEN_A],
    environments: ['DEVELOPMENT'],
  });
  return t.withIdentity(identity('ops-viewer'));
}

let counter = 0;

function event(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    eventId: `evt_${String(counter).padStart(8, '0')}`,
    eventKind: 'KILL_SWITCH_ENGAGED' as const,
    environment: 'DEVELOPMENT' as const,
    observedAt: 1_700_000_000_000 + counter,
    serviceId: SVC_A,
    tenantId: TEN_A,
    complianceClaim: 'NONE' as const,
    certificationClaim: 'NONE' as const,
    ...overrides,
  };
}

function component(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    snapshotId: `csnap_${String(counter).padStart(8, '0')}`,
    componentId: 'core',
    componentKind: 'DEPENDENCY' as const,
    environment: 'DEVELOPMENT' as const,
    mandatory: true,
    state: 'AVAILABLE' as const,
    observedAt: 1_700_000_000_000 + counter,
    complianceClaim: 'NONE' as const,
    certificationClaim: 'NONE' as const,
    ...overrides,
  };
}

function metrics(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    windowId: `mwin_${String(counter).padStart(8, '0')}`,
    windowStart: 1_700_000_000_000,
    windowEnd: 1_700_000_060_000,
    environment: 'DEVELOPMENT' as const,
    throughputRequests: 100,
    throughputSuccesses: 99,
    throughputFailures: 1,
    throughputPerSecond: 100 / 60,
    retries: 1,
    retryRate: 0.01,
    heldJobs: 0,
    heldJobRate: 0,
    deadLettered: 0,
    deadLetterRate: 0,
    reconciliationRequired: 0,
    reconciliationResolved: 0,
    reconciliationOpen: 0,
    reconciliationResolutionRatio: 0,
    latencyP50Ms: 10,
    latencyP95Ms: 40,
    latencyP99Ms: 90,
    targetClass: 'INTERNAL_OPERATIONAL_TARGET' as const,
    complianceClaim: 'NONE' as const,
    breaches: [],
    ...overrides,
  };
}

describe('recordOperationalEvent / listOperationalEvents', () => {
  it('persists an event and derives category and severity server-side', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const input = event();

    const id = await op.mutation(internal.observability.recordOperationalEvent, {
      event: input,
      expiresAt: 1_800_000_000_000,
    });
    expect(id).toBe(input.eventId);

    const rows = await t.run((ctx) => ctx.db.query('operationalEvents').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.category).toBe('KILL_SWITCH');
    expect(rows[0]?.severity).toBe('CRITICAL');
    expect(rows[0]?.complianceClaim).toBe('NONE');
    expect(rows[0]?.certificationClaim).toBe('NONE');
    expect(rows[0]?.expiresAt).toBe(1_800_000_000_000);
  });

  it('rejects a duplicate eventId with CONFLICT', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const input = event();
    await op.mutation(internal.observability.recordOperationalEvent, { event: input });
    await expect(
      op.mutation(internal.observability.recordOperationalEvent, { event: input }),
    ).rejects.toThrow(/CONFLICT|already exists/i);
  });

  it('rejects a write in an environment the caller is not authorized for', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await expect(
      op.mutation(internal.observability.recordOperationalEvent, {
        event: event({ environment: 'PREVIEW' }),
      }),
    ).rejects.toThrow(/FORBIDDEN|environment/i);
  });

  it('lists events bounded and filters by kind and tenant', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await op.mutation(internal.observability.recordOperationalEvent, {
      event: event({ eventKind: 'CREDENTIAL_EXPIRING' }),
    });
    await op.mutation(internal.observability.recordOperationalEvent, {
      event: event({ eventKind: 'INCIDENT_OPENED', incidentRef: 'inc-9' }),
    });

    const all = await op.query(internal.observability.listOperationalEvents, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      from: 0,
      to: 1_800_000_000_000,
    });
    expect(all).toHaveLength(2);

    const filtered = await op.query(internal.observability.listOperationalEvents, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      from: 0,
      to: 1_800_000_000_000,
      eventKind: 'CREDENTIAL_EXPIRING',
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.eventKind).toBe('CREDENTIAL_EXPIRING');
  });

  it('fails closed when a viewer reads another tenant', async () => {
    const t = setup();
    const viewer = await seedViewer(t);
    await expect(
      viewer.query(internal.observability.listOperationalEvents, {
        serviceId: SVC_A,
        environment: 'DEVELOPMENT',
        from: 0,
        to: 1_800_000_000_000,
        tenantId: TEN_B,
      }),
    ).rejects.toThrow(/FORBIDDEN|tenant/i);
  });

  it('fails closed when a caller reads another service', async () => {
    const t = setup();
    const viewer = await seedViewer(t);
    await expect(
      viewer.query(internal.observability.listOperationalEvents, {
        serviceId: SVC_B,
        environment: 'DEVELOPMENT',
        from: 0,
        to: 1_800_000_000_000,
      }),
    ).rejects.toThrow(/FORBIDDEN|service/i);
  });
});

describe('component health and readiness', () => {
  it('records a snapshot and rejects a duplicate snapshotId', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const snap = component();
    const id = await op.mutation(internal.observability.recordComponentHealth, {
      snapshot: snap,
    });
    expect(id).toBe(snap.snapshotId);
    await expect(
      op.mutation(internal.observability.recordComponentHealth, { snapshot: snap }),
    ).rejects.toThrow(/CONFLICT/i);
  });

  it('derives AVAILABLE when every component is fresh and available', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const now = 1_700_000_100_000;
    await op.mutation(internal.observability.recordComponentHealth, {
      snapshot: component({ observedAt: now - 1000 }),
    });
    const health = await op.query(internal.observability.getComponentHealth, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now,
    });
    expect(health.state).toBe('AVAILABLE');
    expect(health.complianceClaim).toBe('NONE');
    expect(health.certificationClaim).toBe('NONE');
    expect(health.components).toHaveLength(1);
  });

  it('fails closed to UNKNOWN when a mandatory component is stale', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const now = 1_700_000_100_000;
    await op.mutation(internal.observability.recordComponentHealth, {
      snapshot: component({ observedAt: now - 120_000 }),
    });
    const health = await op.query(internal.observability.getComponentHealth, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now,
      freshnessWindowMs: 60_000,
    });
    expect(health.state).toBe('UNKNOWN');
    expect(health.reasons).toContain('MANDATORY_COMPONENT_STALE');
  });

  it('derives NOT_READY when a mandatory component is unavailable', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const now = 1_700_000_100_000;
    await op.mutation(internal.observability.recordComponentHealth, {
      snapshot: component({ state: 'UNAVAILABLE', observedAt: now - 1000 }),
    });
    const readiness = await op.query(internal.observability.getServiceReadiness, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now,
    });
    expect(readiness.readiness).toBe('NOT_READY');
    expect(readiness.state).toBe('UNAVAILABLE');
    expect(readiness.blockingComponents).toContain('core');
    expect(readiness.complianceClaim).toBe('NONE');
  });

  it('derives READY when a mandatory component is available', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const now = 1_700_000_100_000;
    await op.mutation(internal.observability.recordComponentHealth, {
      snapshot: component({ observedAt: now - 1000 }),
    });
    const readiness = await op.query(internal.observability.getServiceReadiness, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      now,
    });
    expect(readiness.readiness).toBe('READY');
    expect(readiness.certificationClaim).toBe('NONE');
  });
});

describe('operational metrics windows', () => {
  it('persists a metrics window and rejects a duplicate windowId', async () => {
    const t = setup();
    const op = await seedOperator(t);
    const win = metrics();
    const id = await op.mutation(internal.observability.recordOperationalMetrics, {
      window: win,
    });
    expect(id).toBe(win.windowId);
    await expect(
      op.mutation(internal.observability.recordOperationalMetrics, { window: win }),
    ).rejects.toThrow(/CONFLICT/i);
  });

  it('lists metrics windows bounded by environment and time', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await op.mutation(internal.observability.recordOperationalMetrics, {
      window: metrics({ windowStart: 1_700_000_000_000, windowEnd: 1_700_000_060_000 }),
    });
    const rows = await op.query(internal.observability.listOperationalMetrics, {
      serviceId: SVC_A,
      environment: 'DEVELOPMENT',
      from: 0,
      to: 1_800_000_000_000,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetClass).toBe('INTERNAL_OPERATIONAL_TARGET');
  });
});

describe('purgeExpiredOperationalEvents', () => {
  it('deletes only events whose retention window elapsed', async () => {
    const t = setup();
    const op = await seedOperator(t);
    await op.mutation(internal.observability.recordOperationalEvent, {
      event: event(),
      expiresAt: 1_700_000_000_000,
    });
    await op.mutation(internal.observability.recordOperationalEvent, {
      event: event(),
      expiresAt: 1_900_000_000_000,
    });
    const purged = await op.mutation(internal.observability.purgeExpiredOperationalEvents, {
      now: 1_800_000_000_000,
    });
    expect(purged).toBe(1);
    const remaining = await t.run((ctx) => ctx.db.query('operationalEvents').collect());
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.expiresAt).toBe(1_900_000_000_000);
  });
});
