// Audit events.
//
// Writing audit records is a privileged operation and is exposed only as an
// internal mutation. Phase 0: reading recent audit records is an INTERNAL query
// gated by a durable-record role check. Metadata is redaction-safe: secrets,
// signatures, credentials, and protected payloads are dropped before storage.

import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { auditOutcomeValidator } from './lib/validators';
import { getVerifiedSubject, requireAuthorizationContext, requireRole } from './lib/authz';
import { auditEventDoc } from './lib/returns';
import { writeAuditEvent } from './lib/audit';

export const write = internalMutation({
  args: {
    actor: v.string(),
    action: v.string(),
    targetType: v.string(),
    targetId: v.string(),
    outcome: auditOutcomeValidator,
    correlationId: v.optional(v.string()),
    metadata: v.optional(v.record(v.string(), v.string())),
  },
  returns: v.id('auditEvents'),
  handler: async (ctx, args) => {
    return await writeAuditEvent(ctx, {
      actor: args.actor,
      action: args.action,
      targetType: args.targetType,
      targetId: args.targetId,
      outcome: args.outcome,
      ...(args.correlationId !== undefined ? { correlationId: args.correlationId } : {}),
      ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
    });
  },
});

import { emitOperationalEvent } from './lib/operationalEmit';
/**
 * Durable sink for REJECTED administrative attempts.
 *
 * WHY THIS IS A SEPARATE TRANSACTION
 * ----------------------------------
 * Convex rolls back a mutation that throws. A governed administrative mutation
 * therefore cannot persist a `DENIED` audit row in the same transaction as the
 * `fail()` that rejects the caller: the row would be rolled back with it. The
 * only way to record a rejected attempt durably is a second, independent
 * transaction that commits after the denial has been decided.
 *
 * The governed entry points (`productOnboardings.registerGoverned`,
 * `advanceStateGoverned`, `setLifecycleStateGoverned`) are ACTIONS: an action
 * is not transactional, so it can catch the denial thrown by the authoritative
 * mutation, commit this audit row, and then rethrow the original denial. The
 * authorization decision itself is unchanged and still fails closed — this
 * mutation is written AFTER the denial, never instead of it.
 *
 * WHY THIS DOES NOT WEAKEN AUTHORIZATION
 * ---------------------------------------
 *   * It is an `internalMutation`: it is not client-callable, so no caller can
 *     use it to write, alter, or forge an audit record.
 *   * It performs NO authorization grant of any kind. It returns only the id
 *     of the row it inserted; it never resolves or returns an authorization
 *     context, and it cannot be used to obtain access.
 *   * `actor` is NEVER caller-supplied. It is derived server-side from the
 *     verified identity (`getVerifiedSubject`, which fails closed to null). An
 *     unauthenticated or untrusted caller is recorded as `unauthenticated`,
 *     so a denied caller cannot attribute its attempt to another principal.
 *   * Metadata is passed through `redactMetadata` (allow-list + secret
 *     pattern), so a rejected attempt can never persist a secret.
 */
export const recordDeniedAdministration = internalMutation({
  args: {
    action: v.string(),
    targetType: v.string(),
    targetId: v.string(),
    reason: v.optional(v.string()),
    correlationId: v.optional(v.string()),
    metadata: v.optional(v.record(v.string(), v.string())),
  },
  returns: v.id('auditEvents'),
  handler: async (ctx, args) => {
    // Server-derived actor. A caller that cannot be verified is recorded as
    // `unauthenticated` rather than being allowed to name itself.
    const subject = await getVerifiedSubject(ctx);
    const actor = subject ?? 'unauthenticated';
    const auditId = await writeAuditEvent(ctx, {
      actor,
      action: args.action,
      targetType: args.targetType,
      targetId: args.targetId,
      outcome: 'DENIED',
      ...(args.correlationId !== undefined ? { correlationId: args.correlationId } : {}),
      metadata: {
        ...(args.metadata ?? {}),
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
      },
    });
    // At most one alert per actor, action and hour.
    await emitOperationalEvent(ctx, {
      eventKind: 'AUTHORIZATION_FAILURE',
      dedupeKey: `denied:${actor}:${args.action}:${Math.floor(Date.now() / 3_600_000)}`,
      subjectRef: args.targetId,
    });
    return auditId;
  },
});

export const listRecent = internalQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(auditEventDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, ['admin', 'operator', 'viewer']);
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    return await ctx.db.query('auditEvents').withIndex('by_createdAt').order('desc').take(limit);
  },
});

export const listByTarget = internalQuery({
  args: { targetType: v.string(), targetId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(auditEventDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireRole(authz, ['admin', 'operator', 'viewer']);
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    return await ctx.db
      .query('auditEvents')
      .withIndex('by_targetType_targetId', (q) =>
        q.eq('targetType', args.targetType).eq('targetId', args.targetId),
      )
      .order('desc')
      .take(limit);
  },
});
