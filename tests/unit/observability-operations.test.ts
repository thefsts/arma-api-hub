// Phase 9 (Chat 3) — operational events, component health, readiness, and
// operational metrics.
//
// Honesty rules: a READY service or a healthy component is never a compliance
// verdict. UNKNOWN never silently becomes AVAILABLE. Every derived result
// carries complianceClaim=NONE and certificationClaim=NONE.

import { describe, expect, it } from 'vitest';
import {
  OPERATIONAL_EVENT_CATEGORIES,
  OPERATIONAL_EVENT_KINDS,
  OPERATIONAL_EVENT_SEVERITIES,
  assertOperationalHonesty,
  computeOperationalMetrics,
  deriveComponentHealth,
  deriveServiceReadiness,
  isComponentKind,
  isOperationalEventKind,
  operationalEventCategory,
  operationalEventSeverity,
  summarizeIncidents,
  type ComponentHealthCheck,
} from '@arma/observability';

const NOW = 1_700_000_000_000;
const FRESH = 60_000;

function comp(overrides: Partial<ComponentHealthCheck> = {}): ComponentHealthCheck {
  return {
    componentId: 'core',
    componentKind: 'DEPENDENCY',
    mandatory: true,
    state: 'AVAILABLE',
    observedAt: NOW,
    ...overrides,
  };
}

function health(checks: readonly ComponentHealthCheck[], killSwitchEngaged?: boolean) {
  return deriveComponentHealth({
    checks,
    now: NOW,
    freshnessWindowMs: FRESH,
    ...(killSwitchEngaged !== undefined ? { killSwitchEngaged } : {}),
  });
}

describe('operational event taxonomy', () => {
  it('covers every mandated operational event kind', () => {
    for (const kind of [
      'CREDENTIAL_EXPIRING',
      'CREDENTIAL_REVOKED',
      'KILL_SWITCH_ENGAGED',
      'KILL_SWITCH_RELEASED',
      'VENDOR_SHUTDOWN_ACTIVATED',
      'VENDOR_SHUTDOWN_RELEASED',
      'SPENDING_LIMIT_WARNING',
      'SPENDING_LIMIT_THROTTLED',
      'SPENDING_LIMIT_BLOCKED',
      'INCIDENT_OPENED',
      'INCIDENT_RESOLVED',
      'RECONCILIATION_REQUIRED',
      'RECONCILIATION_RESOLVED',
      // Phase 9 Chat 3 — operational delivery event kinds.
      'CREDENTIAL_EXPIRED',
      'COST_CONTROL_DENIED',
      'CONNECTOR_FAILURE',
      'DEPENDENCY_OUTAGE',
      'DELIVERY_FAILURE',
      'DEAD_LETTER',
      'AUTHORIZATION_FAILURE',
      'SERVICE_DEGRADED',
    ]) {
      expect(isOperationalEventKind(kind)).toBe(true);
    }
    expect(OPERATIONAL_EVENT_KINDS).toHaveLength(21);
  });

  it('maps every kind to a closed category and fixed severity', () => {
    for (const kind of OPERATIONAL_EVENT_KINDS) {
      expect(OPERATIONAL_EVENT_CATEGORIES).toContain(operationalEventCategory(kind));
      expect(OPERATIONAL_EVENT_SEVERITIES).toContain(operationalEventSeverity(kind));
    }
    expect(operationalEventCategory('KILL_SWITCH_ENGAGED')).toBe('KILL_SWITCH');
    expect(operationalEventSeverity('KILL_SWITCH_ENGAGED')).toBe('CRITICAL');
    expect(operationalEventSeverity('INCIDENT_RESOLVED')).toBe('INFO');
  });

  it('rejects unknown kinds', () => {
    expect(isOperationalEventKind('COMPLIANT')).toBe(false);
    expect(isOperationalEventKind('')).toBe(false);
  });

  it('knows the closed component kind set', () => {
    for (const kind of [
      'CONNECTOR',
      'VENDOR',
      'WORKER',
      'QUEUE',
      'ROUTING_GATE',
      'DEPENDENCY',
      'SERVICE',
    ]) {
      expect(isComponentKind(kind)).toBe(true);
    }
    expect(isComponentKind('CERTIFIED')).toBe(false);
  });
});

describe('component health derivation', () => {
  it('returns UNKNOWN with no observations', () => {
    const result = health([]);
    expect(result.state).toBe('UNKNOWN');
    expect(result.reasons).toContain('NO_COMPONENT_OBSERVATIONS');
  });

  it('returns AVAILABLE only when every component is fresh and available', () => {
    const result = health([
      comp(),
      comp({ componentId: 'worker', componentKind: 'WORKER', mandatory: false }),
    ]);
    expect(result.state).toBe('AVAILABLE');
    expect(result.complianceClaim).toBe('NONE');
    expect(result.certificationClaim).toBe('NONE');
  });

  it('fails closed to UNAVAILABLE when the kill switch is engaged', () => {
    const result = health([comp()], true);
    expect(result.state).toBe('UNAVAILABLE');
    expect(result.reasons).toContain('KILL_SWITCH_ENGAGED');
  });

  it('returns UNKNOWN when a mandatory component is stale', () => {
    const result = health([comp({ observedAt: NOW - FRESH - 1 })]);
    expect(result.state).toBe('UNKNOWN');
    expect(result.staleComponents).toContain('core');
  });

  it('returns UNAVAILABLE when a mandatory component is unavailable', () => {
    const result = health([comp({ state: 'UNAVAILABLE' })]);
    expect(result.state).toBe('UNAVAILABLE');
    expect(result.unavailableComponents).toContain('core');
  });

  it('returns DEGRADED when only an optional component is unavailable', () => {
    const result = health([
      comp(),
      comp({
        componentId: 'connector-x',
        componentKind: 'CONNECTOR',
        mandatory: false,
        state: 'UNAVAILABLE',
      }),
    ]);
    expect(result.state).toBe('DEGRADED');
  });

  it('never upgrades an UNKNOWN component to AVAILABLE', () => {
    const result = health([
      comp(),
      comp({ componentId: 'queue', componentKind: 'QUEUE', mandatory: false, state: 'UNKNOWN' }),
    ]);
    expect(result.state).toBe('UNKNOWN');
  });
});

describe('service readiness derivation', () => {
  it('is READY when AVAILABLE or DEGRADED', () => {
    expect(
      deriveServiceReadiness({ checks: [comp()], now: NOW, freshnessWindowMs: FRESH }).readiness,
    ).toBe('READY');
    expect(
      deriveServiceReadiness({
        checks: [
          comp(),
          comp({
            componentId: 'connector-x',
            componentKind: 'CONNECTOR',
            mandatory: false,
            state: 'UNAVAILABLE',
          }),
        ],
        now: NOW,
        freshnessWindowMs: FRESH,
      }).readiness,
    ).toBe('READY');
  });

  it('is NOT_READY when UNKNOWN or UNAVAILABLE', () => {
    expect(
      deriveServiceReadiness({
        checks: [comp({ state: 'UNAVAILABLE' })],
        now: NOW,
        freshnessWindowMs: FRESH,
      }).readiness,
    ).toBe('NOT_READY');
    expect(
      deriveServiceReadiness({ checks: [], now: NOW, freshnessWindowMs: FRESH }).readiness,
    ).toBe('NOT_READY');
  });

  it('reports blocking mandatory components', () => {
    const result = deriveServiceReadiness({
      checks: [comp({ state: 'UNAVAILABLE' })],
      now: NOW,
      freshnessWindowMs: FRESH,
    });
    expect(result.blockingComponents).toContain('core');
    expect(result.complianceClaim).toBe('NONE');
  });
});

describe('operational metrics', () => {
  const base = {
    windowId: 'win_1',
    windowStart: 1_700_000_000_000,
    windowEnd: 1_700_000_060_000,
    environment: 'DEVELOPMENT' as const,
    requests: 1000,
    successes: 980,
    failures: 20,
    retries: 5,
    heldJobs: 0,
    deadLettered: 0,
    reconciliationRequired: 0,
    reconciliationResolved: 0,
    latenciesMs: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  };

  it('computes throughput, rates, and latency percentiles', () => {
    const metrics = computeOperationalMetrics(base);
    expect(metrics.throughputRequests).toBe(1000);
    expect(metrics.throughputPerSecond).toBeCloseTo(1000 / 60, 5);
    expect(metrics.retryRate).toBeCloseTo(0.005, 5);
    expect(metrics.deadLetterRate).toBe(0);
    expect(metrics.latencyP50Ms).toBeGreaterThan(0);
    expect(metrics.latencyP95Ms).toBeGreaterThanOrEqual(metrics.latencyP50Ms);
    expect(metrics.latencyP99Ms).toBeGreaterThanOrEqual(metrics.latencyP95Ms);
    expect(metrics.targetClass).toBe('INTERNAL_OPERATIONAL_TARGET');
    expect(metrics.complianceClaim).toBe('NONE');
    expect(metrics.breaches).toEqual([]);
  });

  it('flags held jobs, open reconciliation, and rate breaches', () => {
    const metrics = computeOperationalMetrics({
      ...base,
      retries: 100,
      heldJobs: 3,
      deadLettered: 5,
      reconciliationRequired: 4,
      reconciliationResolved: 1,
    });
    expect(metrics.reconciliationOpen).toBe(3);
    expect(metrics.breaches).toContain('RETRY_RATE_ABOVE_INTERNAL_TARGET');
    expect(metrics.breaches).toContain('HELD_JOBS_PRESENT');
    expect(metrics.breaches).toContain('RECONCILIATION_OPEN');
    expect(metrics.breaches).toContain('DEAD_LETTER_RATE_ABOVE_INTERNAL_TARGET');
  });

  it('handles a zero-length window without dividing by zero', () => {
    const metrics = computeOperationalMetrics({
      ...base,
      windowStart: 1_700_000_000_000,
      windowEnd: 1_700_000_000_000,
    });
    expect(metrics.throughputPerSecond).toBe(0);
  });
});

describe('incident summaries', () => {
  it('marks an incident open until a later resolution', () => {
    const open = summarizeIncidents([
      { eventKind: 'INCIDENT_OPENED', observedAt: 100, incidentRef: 'inc-1' },
    ]);
    expect(open[0]?.open).toBe(true);
    expect(open[0]?.severity).toBe('CRITICAL');

    const resolved = summarizeIncidents([
      { eventKind: 'INCIDENT_OPENED', observedAt: 100, incidentRef: 'inc-1' },
      { eventKind: 'INCIDENT_RESOLVED', observedAt: 200, incidentRef: 'inc-1' },
    ]);
    expect(resolved[0]?.open).toBe(false);
    expect(resolved[0]?.eventCount).toBe(2);
  });

  it('ignores events without an incident reference', () => {
    expect(summarizeIncidents([{ eventKind: 'KILL_SWITCH_ENGAGED', observedAt: 100 }])).toEqual([]);
  });
});

describe('operational honesty guard', () => {
  it('accepts an honest record', () => {
    expect(() =>
      assertOperationalHonesty({
        state: 'AVAILABLE',
        readiness: 'READY',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      }),
    ).not.toThrow();
  });

  it('rejects a compliance or certification claim', () => {
    expect(() => assertOperationalHonesty({ complianceClaim: 'COMPLIANT' })).toThrow();
    expect(() => assertOperationalHonesty({ certificationClaim: 'CERTIFIED' })).toThrow();
  });

  it('rejects a state outside the approved vocabulary', () => {
    expect(() => assertOperationalHonesty({ state: 'HEALTHY' })).toThrow();
    expect(() => assertOperationalHonesty({ readiness: 'CERTIFIED' })).toThrow();
  });
});
