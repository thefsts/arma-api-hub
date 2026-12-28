// ARMA API Hub — bounded maintenance primitives (Phase 9, Chat 1).
//
// These are the SINGLE implementations of the bounded, idempotent maintenance
// sweeps the Hub needs: capability-grant expiry, retention purges, and outbox
// retention. They contain NO authorization logic on purpose — the caller
// decides whether a human operator (an auth-gated internal mutation) or the
// authoritative scheduler (a system-context cron mutation) is allowed to run
// the sweep.
//
// Both callers delegate here, so the behaviour of a sweep can never drift
// between the operator-invoked path and the scheduled path. Every sweep is
// bounded by an explicit `take(limit)` and never uses `.collect()` or `.filter()`.

import type { Infer } from 'convex/values';
import type { MutationCtx } from '../_generated/server';
import type {
  componentHealthInputValidator,
  operationalMetricsInputValidator,
  sloWindowInputValidator,
} from './validators';
import { emitOperationalEvent } from './operationalEmit';

/** Terminal outbox statuses. A non-terminal entry is never purged. */
export const OUTBOX_TERMINAL_STATUSES = ['ACKNOWLEDGED', 'FAILED', 'ABANDONED'] as const;

/** Bound a caller-supplied limit to a safe range. */
export function boundedLimit(limit: number | undefined, fallback: number, max: number): number {
  return Math.min(Math.max(limit ?? fallback, 1), max);
}

/**
 * Transition ACTIVE capability grants whose `expiresAt` has passed into the
 * EXPIRED state. This is the ONLY place capability expiration is evaluated.
 */
export async function expireGrantsCore(
  ctx: MutationCtx,
  args: { now: number; limit?: number | undefined },
): Promise<number> {
  const limit = boundedLimit(args.limit, 100, 500);
  const due = await ctx.db
    .query('capabilityGrants')
    .withIndex('by_status_expiresAt', (q) => q.eq('status', 'ACTIVE').lte('expiresAt', args.now))
    .take(limit);
  for (const grant of due) {
    await ctx.db.patch(grant._id, { status: 'EXPIRED' });
  }
  return due.length;
}

/** Delete expired idempotency records, bounded. */
export async function purgeExpiredIdempotencyCore(
  ctx: MutationCtx,
  args: { now: number; limit?: number | undefined },
): Promise<number> {
  const limit = boundedLimit(args.limit, 100, 500);
  const expired = await ctx.db
    .query('idempotencyRecords')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit);
  for (const record of expired) {
    await ctx.db.delete(record._id);
  }
  return expired.length;
}

/** Delete expired nonce records, bounded. */
export async function purgeExpiredNoncesCore(
  ctx: MutationCtx,
  args: { now: number; limit?: number | undefined },
): Promise<number> {
  const limit = boundedLimit(args.limit, 100, 500);
  const expired = await ctx.db
    .query('nonceRecords')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit);
  for (const record of expired) {
    await ctx.db.delete(record._id);
  }
  return expired.length;
}

/** Delete transport observations whose governed retention window elapsed. */
export async function purgeExpiredObservationsCore(
  ctx: MutationCtx,
  args: { now: number; limit?: number | undefined },
): Promise<number> {
  const limit = boundedLimit(args.limit, 500, 2000);
  const expired = await ctx.db
    .query('transportObservations')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit);
  let purged = 0;
  for (const row of expired) {
    // Fail-closed retention: a row with no `expiresAt` is never treated as expired.
    if (row.expiresAt === undefined) continue;
    await ctx.db.delete(row._id);
    purged += 1;
  }
  return purged;
}

/** Delete operational events whose governed retention window elapsed. */
export async function purgeExpiredOperationalEventsCore(
  ctx: MutationCtx,
  args: { now: number; limit?: number | undefined },
): Promise<number> {
  const limit = boundedLimit(args.limit, 500, 2000);
  const expired = await ctx.db
    .query('operationalEvents')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit);
  let purged = 0;
  for (const row of expired) {
    if (row.expiresAt === undefined) continue;
    await ctx.db.delete(row._id);
    purged += 1;
  }
  return purged;
}

/**
 * Purge expired TERMINAL outbox entries and their attempt/ack rows, bounded.
 * A non-terminal entry is never purged: pending delivery survives retention
 * sweeps so restart recovery can still deliver it.
 */
export async function purgeExpiredOperationalOutboxCore(
  ctx: MutationCtx,
  args: { serviceId: string; environment: string; now: number; limit?: number | undefined },
): Promise<{ purged: number; purgedAttempts: number; purgedAcks: number }> {
  const limit = boundedLimit(args.limit, 100, 200);
  const candidates = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit * 2);

  let purged = 0;
  let purgedAttempts = 0;
  let purgedAcks = 0;
  for (const row of candidates) {
    if (purged >= limit) break;
    if (row.serviceId !== args.serviceId || row.environment !== args.environment) continue;
    if (!(OUTBOX_TERMINAL_STATUSES as readonly string[]).includes(row.status)) continue;
    const attempts = await ctx.db
      .query('operationalOutboxAttempts')
      .withIndex('by_outboxId_attemptNumber', (q) => q.eq('outboxId', row.outboxId))
      .take(50);
    for (const attempt of attempts) {
      await ctx.db.delete(attempt._id);
      purgedAttempts += 1;
    }
    const ack = await ctx.db
      .query('operationalExportAcks')
      .withIndex('by_outboxId', (q) => q.eq('outboxId', row.outboxId))
      .first();
    if (ack) {
      await ctx.db.delete(ack._id);
      purgedAcks += 1;
    }
    await ctx.db.delete(row._id);
    purged += 1;
  }
  return { purged, purgedAttempts, purgedAcks };
}

/** Delete expired Resend webhook events and quarantine rows, bounded. */
export async function purgeExpiredResendWebhooksCore(
  ctx: MutationCtx,
  args: { now: number; limit?: number | undefined },
): Promise<{ eventsPurged: number; quarantinePurged: number }> {
  const value = args.limit ?? 100;
  const limit = Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 1), 200) : 100;
  const events = await ctx.db
    .query('resendWebhookEvents')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit);
  for (const row of events) {
    await ctx.db.delete(row._id);
  }
  const quarantine = await ctx.db
    .query('resendWebhookQuarantine')
    .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
    .take(limit);
  for (const row of quarantine) {
    await ctx.db.delete(row._id);
  }
  return { eventsPurged: events.length, quarantinePurged: quarantine.length };
}

// ---------------------------------------------------------------------------
// Idempotent rollup writers used by the authoritative scheduler.
//
// These are NOT the operator-facing mutations (those keep their CONFLICT
// semantics in `observability.ts`). They are the scheduler's rollup writers:
// each computes a deterministic id, skips when a row with that id already
// exists (so a re-run of the same aligned window is a no-op), and otherwise
// inserts the row. They write the same table shape as the operator mutations.
// ---------------------------------------------------------------------------

/** Persist a computed INTERNAL SLO window idempotently. */
export async function persistSloWindowCore(
  ctx: MutationCtx,
  window: Infer<typeof sloWindowInputValidator>,
): Promise<{ windowId: string; created: boolean }> {
  const existing = await ctx.db
    .query('sloWindows')
    .withIndex('by_windowId', (q) => q.eq('windowId', window.windowId))
    .first();
  if (existing) return { windowId: window.windowId, created: false };
  await ctx.db.insert('sloWindows', { ...window, createdAt: Date.now() });
  return { windowId: window.windowId, created: true };
}

/** Persist a computed operational metrics window idempotently. */
export async function persistOperationalMetricsCore(
  ctx: MutationCtx,
  window: Infer<typeof operationalMetricsInputValidator>,
): Promise<{ windowId: string; created: boolean }> {
  const existing = await ctx.db
    .query('operationalMetricsWindows')
    .withIndex('by_windowId', (q) => q.eq('windowId', window.windowId))
    .first();
  if (existing) return { windowId: window.windowId, created: false };
  await ctx.db.insert('operationalMetricsWindows', { ...window, createdAt: Date.now() });
  return { windowId: window.windowId, created: true };
}

/**
 * Record a component health snapshot idempotently. On a DEGRADED/UNAVAILABLE
 * state an operational event is emitted (matching `recordComponentHealth`).
 */
export async function recordComponentHealthCore(
  ctx: MutationCtx,
  snapshot: Infer<typeof componentHealthInputValidator>,
): Promise<{ snapshotId: string; created: boolean }> {
  const existing = await ctx.db
    .query('componentHealthSnapshots')
    .withIndex('by_snapshotId', (q) => q.eq('snapshotId', snapshot.snapshotId))
    .first();
  if (existing) return { snapshotId: snapshot.snapshotId, created: false };
  await ctx.db.insert('componentHealthSnapshots', { ...snapshot });
  if (snapshot.state === 'UNAVAILABLE' || snapshot.state === 'DEGRADED') {
    await emitOperationalEvent(ctx, {
      eventKind: snapshot.componentKind === 'CONNECTOR' ? 'CONNECTOR_FAILURE' : 'SERVICE_DEGRADED',
      dedupeKey: `component:${snapshot.snapshotId}`,
      environment: snapshot.environment,
      subjectRef: snapshot.componentId,
    });
  }
  return { snapshotId: snapshot.snapshotId, created: true };
}
