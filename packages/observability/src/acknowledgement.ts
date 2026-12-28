// ARMA API Hub — signed operational acknowledgement (Phase 9, Chat 3).
//
// An acknowledgement is the receiving system (REGIVANTA) confirming it durably
// accepted an operational export. The Hub must be able to (a) prove the
// acknowledgement refers to the exact export it sent, and (b) reject a forged
// or tampered acknowledgement.
//
// This module is pure: it derives a deterministic replay digest from the ack
// fields and computes/verifies an HMAC-SHA256 signature over that digest. The
// signing key is supplied by the caller and never stored in an export, an ack
// row, or a log line.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalJson, stringDigest } from './outbox.js';

/** The only signature algorithm accepted for operational acknowledgements. */
export const ACK_SIGNATURE_ALGORITHM = 'HMAC-SHA256' as const;

/** Fields that identify one acknowledgement unambiguously. */
export interface AckReplayDigestInput {
  readonly exportId: string;
  readonly idempotencyKey: string;
  readonly acknowledgedBy: string;
  readonly ackReference: string;
  readonly acknowledgedAt: number;
  readonly environment: string;
  readonly correlationId: string;
}

/**
 * Deterministic SHA-256 digest over the ack identity fields. Two acknowledgements
 * of the same export with the same content produce the same digest; any change
 * to a field changes the digest, so a replay can be distinguished from a
 * conflicting acknowledgement.
 */
export function computeAckReplayDigest(input: AckReplayDigestInput): string {
  return stringDigest(
    canonicalJson({
      exportId: input.exportId,
      idempotencyKey: input.idempotencyKey,
      acknowledgedBy: input.acknowledgedBy,
      ackReference: input.ackReference,
      acknowledgedAt: input.acknowledgedAt,
      environment: input.environment,
      correlationId: input.correlationId,
    }),
  );
}

/** The canonical string that is signed for an acknowledgement. */
export function canonicalAckSigningString(input: AckReplayDigestInput): string {
  return `operational-ack:v1:${computeAckReplayDigest(input)}`;
}

/** Compute the HMAC-SHA256 signature value (lowercase hex) for an ack. */
export function computeAckSignatureValue(input: AckReplayDigestInput, signingKey: string): string {
  if (typeof signingKey !== 'string' || signingKey.length === 0) {
    throw new Error('computeAckSignatureValue: signingKey must be a non-empty string');
  }
  return createHmac('sha256', signingKey).update(canonicalAckSigningString(input)).digest('hex');
}

export interface AckSignature {
  readonly algorithm: typeof ACK_SIGNATURE_ALGORITHM;
  readonly keyId: string;
  readonly value: string;
}

export interface SignedAck {
  readonly replayDigest: string;
  readonly signature: AckSignature;
}

/**
 * Sign an acknowledgement. Returns the replay digest (to be stored on the ack
 * row) and the detached signature (to be verified on receipt).
 */
export function signOperationalAck(
  input: AckReplayDigestInput,
  signingKey: string,
  keyId: string,
): SignedAck {
  if (typeof keyId !== 'string' || keyId.length === 0) {
    throw new Error('signOperationalAck: keyId must be a non-empty string');
  }
  return {
    replayDigest: computeAckReplayDigest(input),
    signature: {
      algorithm: ACK_SIGNATURE_ALGORITHM,
      keyId,
      value: computeAckSignatureValue(input, signingKey),
    },
  };
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verify a detached acknowledgement signature. Fails closed on any mismatch,
 * including a wrong algorithm, a non-hex value, or a tampered field.
 */
export function verifyOperationalAckSignature(
  input: AckReplayDigestInput,
  signature: AckSignature,
  signingKey: string,
): boolean {
  if (signature.algorithm !== ACK_SIGNATURE_ALGORITHM) return false;
  if (!/^[0-9a-f]{64}$/.test(signature.value)) return false;
  const expected = computeAckSignatureValue(input, signingKey);
  return timingSafeEqualHex(expected, signature.value);
}
