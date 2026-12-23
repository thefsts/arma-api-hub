'use node';

// ARMA API Hub — Resend webhook signature verification (Phase 9, Chat 3).
//
// This module runs in the Convex Node runtime so it can use `node:crypto` for
// HMAC-SHA256 verification of the Svix-signed Resend webhook envelope. It is an
// INTERNAL action only — there is no public Convex RPC. The only external
// surface is the HTTP Action in `convex/http.ts`, which calls this action.
//
// Security invariants:
//   * The signing secret is read exclusively from the server-side environment
//     (`RESEND_WEBHOOK_SECRET`); it is never logged, returned, or persisted.
//   * Verification is performed against the ORIGINAL, UNMODIFIED raw request
//     body before any parsing or dispatch.
//   * Missing secret fails closed (`SECRET_UNCONFIGURED`).
//   * Stale timestamps are rejected (`STALE_TIMESTAMP`).
//   * Multiple `v1` signatures are accepted for rotation safety; the comparison
//     is timing-safe.
//   * The payload hash (SHA-256 hex of the raw body) is returned for durable
//     deduplication and conflict detection; the raw body is never returned.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import {
  buildSvixSignedContent,
  isSvixTimestampFresh,
  parseSvixSignatureHeader,
} from './lib/resendVerification';

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_SECRET_LENGTH = 1_024;

/** Decode a base64 string, returning null on any malformed input. */
function decodeBase64(value: string): Buffer | null {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_SECRET_LENGTH ||
    value.length % 4 !== 0 ||
    !BASE64_PATTERN.test(value)
  ) {
    return null;
  }
  try {
    return Buffer.from(value, 'base64');
  } catch {
    return null;
  }
}

/**
 * Decode the Svix signing secret. Resend issues secrets prefixed with `whsec_`
 * whose remainder is base64-encoded key material. A secret without the prefix
 * is treated as base64 key material directly.
 */
function decodeSigningSecret(secret: string): Buffer | null {
  if (typeof secret !== 'string' || secret.length === 0 || secret.length > MAX_SECRET_LENGTH) {
    return null;
  }
  const material = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  return decodeBase64(material);
}

export const verifyResendSignature = internalAction({
  args: {
    rawBody: v.string(),
    svixId: v.string(),
    svixTimestamp: v.string(),
    svixSignature: v.string(),
    nowMs: v.number(),
  },
  returns: v.object({
    verified: v.boolean(),
    reason: v.string(),
    payloadHash: v.string(),
  }),
  handler: async (_ctx, args) => {
    const payloadHash = createHash('sha256').update(args.rawBody, 'utf8').digest('hex');

    const secret = process.env['RESEND_WEBHOOK_SECRET'];
    if (typeof secret !== 'string' || secret.length === 0) {
      return { verified: false, reason: 'SECRET_UNCONFIGURED', payloadHash };
    }

    if (!isSvixTimestampFresh(args.svixTimestamp, args.nowMs)) {
      return { verified: false, reason: 'STALE_TIMESTAMP', payloadHash };
    }

    const key = decodeSigningSecret(secret);
    if (key === null) {
      return { verified: false, reason: 'SECRET_INVALID', payloadHash };
    }

    const signatures = parseSvixSignatureHeader(args.svixSignature).filter(
      (entry) => entry.version === 'v1',
    );
    if (signatures.length === 0) {
      return { verified: false, reason: 'SIGNATURE_INVALID', payloadHash };
    }

    const signedContent = buildSvixSignedContent(args.svixId, args.svixTimestamp, args.rawBody);
    const expected = createHmac('sha256', key).update(signedContent, 'utf8').digest();

    let matched = false;
    for (const candidate of signatures) {
      const decoded = decodeBase64(candidate.signature);
      if (decoded === null || decoded.length !== expected.length) continue;
      // Evaluate every candidate without short-circuiting so timing does not
      // leak which (if any) signature matched.
      if (timingSafeEqual(decoded, expected)) {
        matched = true;
      }
    }

    return {
      verified: matched,
      reason: matched ? 'OK' : 'SIGNATURE_INVALID',
      payloadHash,
    };
  },
});
