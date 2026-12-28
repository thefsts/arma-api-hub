// Parity between the convex-local SLO math and the @arma/observability package.
//
// Convex functions run in a V8 isolate and cannot import `@arma/observability`
// (which depends on `node:crypto`). `convex/lib/sloCompute.ts` is therefore a
// deliberate, minimal mirror of the package's pure `computeSloWindow` math.
// This test proves the two implementations agree field-by-field across a
// spread of inputs, so they can never silently drift.

import { describe, expect, it } from 'vitest';
import {
  INITIAL_INTERNAL_TARGETS as PACKAGE_TARGETS,
  SLO_COMPLIANCE_CLAIM as PACKAGE_CLAIM,
  SLO_TARGET_CLASS as PACKAGE_CLASS,
  computeSloWindow as packageComputeSloWindow,
  percentile as packagePercentile,
} from '@arma/observability';
import {
  INITIAL_INTERNAL_TARGETS as LOCAL_TARGETS,
  SLO_COMPLIANCE_CLAIM as LOCAL_CLAIM,
  SLO_TARGET_CLASS as LOCAL_CLASS,
  computeSloWindow as localComputeSloWindow,
  percentile as localPercentile,
  type SloWindowInput,
} from '../../convex/lib/sloCompute.js';

const baseInput: SloWindowInput = {
  windowId: 'win-parity-1',
  windowStart: 1_700_000_000_000,
  windowEnd: 1_700_000_300_000,
  totalRequests: 100,
  successes: 100,
  failures: 0,
  latenciesMs: [10, 20, 30, 40, 50],
  retries: 0,
  rateLimited: 0,
  deadLettered: 0,
  dependencyUnavailableMinutes: 0,
  observedMinutes: 5,
};

const scenarios: Array<{ name: string; input: SloWindowInput }> = [
  { name: 'clean window', input: baseInput },
  {
    name: 'empty window',
    input: {
      ...baseInput,
      totalRequests: 0,
      successes: 0,
      failures: 0,
      latenciesMs: [],
      observedMinutes: 0,
    },
  },
  {
    name: 'success ratio breach',
    input: { ...baseInput, successes: 90, failures: 10 },
  },
  {
    name: 'latency breaches',
    input: { ...baseInput, latenciesMs: [100, 500, 900, 1500, 2000] },
  },
  {
    name: 'availability breach',
    input: { ...baseInput, dependencyUnavailableMinutes: 1, observedMinutes: 5 },
  },
  {
    name: 'retry, rate-limit and dead-letter breaches',
    input: {
      ...baseInput,
      retries: 10,
      rateLimited: 5,
      deadLettered: 3,
    },
  },
  {
    name: 'all breaches at once',
    input: {
      ...baseInput,
      totalRequests: 50,
      successes: 10,
      failures: 40,
      latenciesMs: [1500, 2000, 2500],
      retries: 20,
      rateLimited: 10,
      deadLettered: 5,
      dependencyUnavailableMinutes: 4,
      observedMinutes: 5,
    },
  },
];

describe('convex-local SLO math parity with @arma/observability', () => {
  it('exposes identical constants', () => {
    expect(LOCAL_TARGETS).toEqual(PACKAGE_TARGETS);
    expect(LOCAL_CLASS).toBe(PACKAGE_CLASS);
    expect(LOCAL_CLAIM).toBe(PACKAGE_CLAIM);
  });

  it('computes identical percentiles', () => {
    const sets: number[][] = [
      [],
      [5],
      [5, 1, 4, 2, 3],
      [100, 200, 300, 400, 500, 600, 700],
      [1, 1, 1, 1, 1],
    ];
    for (const values of sets) {
      for (const p of [50, 90, 95, 99, 100]) {
        expect(localPercentile(values, p)).toBe(packagePercentile(values, p));
      }
    }
  });

  it.each(scenarios)('matches field-by-field: $name', ({ input }) => {
    const local = localComputeSloWindow(input);
    const pkg = packageComputeSloWindow(input);

    expect(local.windowId).toBe(pkg.windowId);
    expect(local.windowStart).toBe(pkg.windowStart);
    expect(local.windowEnd).toBe(pkg.windowEnd);
    expect(local.totalRequests).toBe(pkg.totalRequests);
    expect(local.successRatio).toBe(pkg.successRatio);
    expect(local.latencyP50Ms).toBe(pkg.latencyP50Ms);
    expect(local.latencyP95Ms).toBe(pkg.latencyP95Ms);
    expect(local.latencyP99Ms).toBe(pkg.latencyP99Ms);
    expect(local.availabilityRatio).toBe(pkg.availabilityRatio);
    expect(local.retryRate).toBe(pkg.retryRate);
    expect(local.rateLimitEventRate).toBe(pkg.rateLimitEventRate);
    expect(local.deadLetterRate).toBe(pkg.deadLetterRate);
    expect(local.targetClass).toBe(pkg.targetClass);
    expect(local.complianceClaim).toBe(pkg.complianceClaim);
    expect([...local.breaches]).toEqual([...pkg.breaches]);
  });
});
