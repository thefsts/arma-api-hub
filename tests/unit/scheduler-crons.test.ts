// Guardrail for the single authoritative scheduler (`convex/crons.ts`).
//
// Phase 1A requirement 5: ONE authoritative scheduler using existing runtime
// functions. This test asserts the cron registrations exist, point at the
// system-context `scheduler.*` entry points, and run on the expected cadence.

import { describe, expect, it } from 'vitest';
import crons from '../../convex/crons.js';

type Registered = { name: string; schedule: { type: string; [k: string]: unknown } };

const registered = (crons as unknown as { crons: Record<string, Registered> }).crons;

describe('authoritative scheduler (convex/crons.ts)', () => {
  it('registers exactly the expected scheduled jobs', () => {
    expect(Object.keys(registered).sort()).toEqual([
      'capability-grant-expiry',
      'component-health-snapshot',
      'operational-metrics-rollup',
      'outbox-retention-purge',
      'retention-purge',
      'slo-window-rollup',
    ]);
  });

  it('routes every job to a system-context scheduler entry point', () => {
    for (const job of Object.values(registered)) {
      expect(job.name.startsWith('scheduler:')).toBe(true);
    }
    expect(registered['capability-grant-expiry']?.name).toBe('scheduler:runGrantExpiry');
    expect(registered['retention-purge']?.name).toBe('scheduler:runRetentionSweep');
    expect(registered['outbox-retention-purge']?.name).toBe('scheduler:runOutboxRetention');
    expect(registered['slo-window-rollup']?.name).toBe('scheduler:runSloRollup');
    expect(registered['operational-metrics-rollup']?.name).toBe(
      'scheduler:runOperationalMetricsRollup',
    );
    expect(registered['component-health-snapshot']?.name).toBe('scheduler:runHealthSnapshot');
  });

  it('runs grant expiry every minute and retention hourly', () => {
    expect(registered['capability-grant-expiry']?.schedule).toEqual({
      type: 'interval',
      minutes: 1,
    });
    expect(registered['retention-purge']?.schedule).toEqual({ type: 'interval', hours: 1 });
    expect(registered['outbox-retention-purge']?.schedule).toEqual({
      type: 'interval',
      hours: 1,
    });
  });

  it('runs the rollups and health snapshot every five minutes', () => {
    expect(registered['slo-window-rollup']?.schedule).toEqual({ type: 'interval', minutes: 5 });
    expect(registered['operational-metrics-rollup']?.schedule).toEqual({
      type: 'interval',
      minutes: 5,
    });
    expect(registered['component-health-snapshot']?.schedule).toEqual({
      type: 'interval',
      minutes: 5,
    });
  });
});
