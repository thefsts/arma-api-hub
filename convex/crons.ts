// ARMA API Hub — the single authoritative scheduler (Phase 9, Chat 1).
//
// This is the ONE place scheduled work is registered. Every job below is a
// bounded, idempotent internal mutation in `convex/scheduler.ts`; none of them
// is client-callable. The scheduler activates code that already exists
// (capability expiry, retention purges, SLO/metrics rollups, health snapshots)
// without introducing a second queue, a second database, or a paid scheduler.
//
// Cadences:
//   * capability grant expiry        — every 1 minute
//   * retention purge                — every 1 hour
//   * outbox retention purge         — every 1 hour
//   * INTERNAL SLO window rollup     — every 5 minutes
//   * operational metrics rollup     — every 5 minutes
//   * component health snapshot      — every 5 minutes
//
// The governed-dispatch and outbox DELIVERY cadence is driven by the worker
// process (see apps/worker), not by this scheduler: delivery requires an
// outbound HTTP transport that a Convex mutation cannot perform. The scheduler
// owns the server-side maintenance, reconciliation and rollup cadence; the
// worker owns the bounded, jittered delivery cadence.

import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

crons.interval('capability-grant-expiry', { minutes: 1 }, internal.scheduler.runGrantExpiry, {});

crons.interval('retention-purge', { hours: 1 }, internal.scheduler.runRetentionSweep, {});

crons.interval('outbox-retention-purge', { hours: 1 }, internal.scheduler.runOutboxRetention, {});

crons.interval('slo-window-rollup', { minutes: 5 }, internal.scheduler.runSloRollup, {});

crons.interval(
  'operational-metrics-rollup',
  { minutes: 5 },
  internal.scheduler.runOperationalMetricsRollup,
  {},
);

crons.interval(
  'component-health-snapshot',
  { minutes: 5 },
  internal.scheduler.runHealthSnapshot,
  {},
);

export default crons;
