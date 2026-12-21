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
 * malformed and must never be marked as metadata-validated.
 */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Validate a recorded receipt's METADATA before it is stamped.
 *
 * ---------------------------------------------------------------------------
 * PM finding 5 — WHAT THIS IS AND WHAT IT IS NOT
 * ---------------------------------------------------------------------------
 * This is METADATA VALIDATION. It is NOT cryptographic verification, and it
 * must never be named, documented, or consumed as if it were.
 *
 * The Hub stores only `bodyHash`, `signatureAlgorithm`, `keyId` and `serviceId`
 * for a receipt — it never stores the receipt's signature value and never
 * holds the issuer's signing secret. There is therefore nothing here that could
 * be cryptographically verified: no signature bytes to check and no trusted key
 * material to check them against.
 *
 * Cryptographic receipt verification exists, and it happens elsewhere, at the
 * party that actually holds the verification secret:
 *   * `verifySignedReceipt()` in `@arma/compliance-core-client` — used by the
 *     Product→Hub HTTP transport (a product verifies the Hub's acceptance
 *     receipt) and by the Hub→Core contract-backed transport (the Hub
 *     verifies the Core's execution receipt).
 *
 * What this mutation DOES check (fail closed — returns `false` and stamps
 * nothing when either fails):
 *   1. the recorded `bodyHash` is a well-formed SHA-256 digest; and
 *   2. the receipt's key binding (`keyId` + `serviceId`) resolves to a
 *      provisioned, non-revoked credential version. A receipt that claims a key
 *      no provisioned credential vouches for is not a well-formed receipt.
 *
 * On success it stamps `metadataValidatedAt` and `verificationKind:
 * 'METADATA_ONLY'`. The discriminator is written on every stamp so a reader can
 * never mistake this for a cryptographic verification.
 */
export const markMetadataValidated = internalMutation({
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

    // METADATA ONLY. No signature was checked — see the doc block above.
    await ctx.db.patch(record._id, {
      metadataValidatedAt: Date.now(),
      verificationKind: 'METADATA_ONLY',
    });
    return true;
  },
});
