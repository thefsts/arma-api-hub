// Signed receipt records.
//
// Receipts store hashes, algorithm metadata, and key references. They never
// store raw signatures, secrets, or protected payloads.
//
// Phase 0: every read is an INTERNAL query (see
// docs/security/ADR-0005-authentication-decision.md). Receipts are scoped to a
// service, so reads require the caller's server-derived service scope.
// Recording and verifying receipts are privileged internal operations.

import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import {
  filterByServiceScope,
  requireAuthorizationContext,
  requireServiceScope,
} from './lib/authz';
import { receiptRecordDoc } from './lib/returns';
import { newId } from './lib/ids';

export const get = internalQuery({
  args: { receiptId: v.string() },
  returns: v.union(receiptRecordDoc, v.null()),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    const record = await ctx.db
      .query('receiptRecords')
      .withIndex('by_receiptId', (q) => q.eq('receiptId', args.receiptId))
      .first();
    if (record === null) return null;
    requireServiceScope(authz, record.serviceId);
    return record;
  },
});

export const listByEvent = internalQuery({
  args: { eventId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(receiptRecordDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    const limit = Math.min(Math.max(args.limit ?? 100, 1), 500);
    const rows = await ctx.db
      .query('receiptRecords')
      .withIndex('by_eventId', (q) => q.eq('eventId', args.eventId))
      .take(limit);
    return filterByServiceScope(authz, rows, (row) => row.serviceId);
  },
});

export const record = internalMutation({
  args: {
    receiptId: v.optional(v.string()),
    eventId: v.string(),
    serviceId: v.string(),
    signatureAlgorithm: v.string(),
    keyId: v.string(),
    bodyHash: v.string(),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const receiptId = args.receiptId ?? newId('rcp');
    await ctx.db.insert('receiptRecords', {
      receiptId,
      eventId: args.eventId,
      serviceId: args.serviceId,
      signatureAlgorithm: args.signatureAlgorithm,
      keyId: args.keyId,
      bodyHash: args.bodyHash,
      issuedAt: Date.now(),
    });
    return receiptId;
  },
});

/**
 * A well-formed SHA-256 digest: 64 lowercase hexadecimal characters.
 * SEC-03: a receipt whose recorded `bodyHash` is not a valid SHA-256 digest is
 * malformed and must never be marked verified.
 */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Verify a recorded receipt before it can be marked verified (SEC-03).
 *
 * Fail closed (return `false`, never stamp `verifiedAt`) when:
 *   1. the recorded `bodyHash` is not a well-formed SHA-256 digest, or
 *   2. the receipt's key binding (`keyId` + `serviceId`) does not resolve to a
 *      provisioned, non-revoked credential version. A receipt that claims a
 *      body hash or key that no provisioned credential vouches for is not a
 *      verified receipt.
 *
 * Only a receipt that passes verification is stamped with `verifiedAt`.
 */
export const markVerified = internalMutation({
  args: { receiptId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query('receiptRecords')
      .withIndex('by_receiptId', (q) => q.eq('receiptId', args.receiptId))
      .first();
    if (!record) return false;

    // 1. The recorded body hash must be a valid SHA-256 digest.
    if (!SHA256_HEX.test(record.bodyHash)) return false;

    // 2. The receipt must bind to a provisioned credential version for the
    //    recorded service. A PENDING or REVOKED version cannot vouch for a
    //    receipt; a RETIRED version can (it may have signed before rotation).
    const versions = await ctx.db
      .query('credentialVersions')
      .withIndex('by_keyId', (q) => q.eq('keyId', record.keyId))
      .take(50);
    const provisioned = versions.some(
      (credential) =>
        credential.serviceId === record.serviceId &&
        (credential.state === 'ACTIVE' || credential.state === 'RETIRED'),
    );
    if (!provisioned) return false;

    await ctx.db.patch(record._id, { verifiedAt: Date.now() });
    return true;
  },
});
