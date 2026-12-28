// ARMA API Hub — internal routing-gate support (Phase 8).
//
// The authenticated routing-gate HTTP endpoint (see `convex/http.ts`) invokes
// the existing internal routing authority (`internal.productOnboardings.route`)
// and needs one side-effecting guard: replay protection. This module owns the
// replay record. It is deliberately separate from `convex/nonces.ts`, which is
// a service-facing resource that requires a verified user identity; the gate is
// called by the Hub worker over an authenticated service channel (bearer
// token), so it records its nonces through this internal mutation instead.
//
// Every function here is INTERNAL.

import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { fail } from './lib/errors';

/** Maximum lifetime of a recorded gate nonce (bounded replay window). */
export const MAX_GATE_NONCE_WINDOW_MS = 300_000;

export const recordNonce = internalMutation({
  args: {
    serviceId: v.string(),
    nonce: v.string(),
    now: v.number(),
    validityMs: v.number(),
  },
  returns: v.object({ accepted: v.boolean() }),
  handler: async (ctx, args) => {
    if (args.serviceId.trim().length === 0) {
      fail('VALIDATION_FAILED', 'serviceId is required.');
    }
    if (args.nonce.trim().length === 0) {
      fail('VALIDATION_FAILED', 'nonce is required.');
    }
    if (!Number.isInteger(args.now) || args.now < 0) {
      fail('VALIDATION_FAILED', 'now must be a non-negative integer.');
    }
    if (
      !Number.isInteger(args.validityMs) ||
      args.validityMs < 1 ||
      args.validityMs > MAX_GATE_NONCE_WINDOW_MS
    ) {
      fail('VALIDATION_FAILED', 'validityMs is outside the bounded replay window.', {
        maxMs: MAX_GATE_NONCE_WINDOW_MS,
      });
    }

    const existing = await ctx.db
      .query('nonceRecords')
      .withIndex('by_serviceId_nonce', (q) =>
        q.eq('serviceId', args.serviceId).eq('nonce', args.nonce),
      )
      .first();

    if (existing !== null && existing.expiresAt > args.now) {
      // Replay: the nonce is still inside its validity window.
      return { accepted: false };
    }

    if (existing !== null) {
      await ctx.db.patch(existing._id, {
        keyId: 'routing-gate',
        seenAt: args.now,
        expiresAt: args.now + args.validityMs,
      });
      return { accepted: true };
    }

    await ctx.db.insert('nonceRecords', {
      nonce: args.nonce,
      serviceId: args.serviceId,
      keyId: 'routing-gate',
      seenAt: args.now,
      expiresAt: args.now + args.validityMs,
    });
    return { accepted: true };
  },
});
