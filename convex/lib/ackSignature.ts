// Server-side signed acknowledgement verification (Phase 1A).
//
// An acknowledgement is the receiving system (REGIVANTA) confirming it durably
// accepted an operational export. The Hub verifies the detached HMAC-SHA256
// signature over the ack identity fields BEFORE it records the ack, so a forged
// or tampered acknowledgement can never mark an export ACKNOWLEDGED.
//
// This mirrors `packages/observability/src/acknowledgement.ts` exactly: the
// signed string is `operational-ack:v1:<replayDigest>` where `replayDigest` is
// the SHA-256 of the canonical (sorted-key) JSON of the seven identity fields.
// Convex has no Node `crypto`, so the digest and HMAC use WebCrypto.
//
// KEY ROTATION: the keyring accepts the CURRENT key and, optionally, the
// PREVIOUS key. A key is identified by `keyId` in the signature, so a rotation
// is: publish the new key as current, keep the old key as previous, wait for
// all in-flight acks to drain, then drop the previous key. An unknown keyId is
// rejected; an unsigned ack is rejected whenever the keyring is configured, and
// rejected always when no key is configured (fail closed).

const ACK_SIGNATURE_ALGORITHM = 'HMAC-SHA256';
const SIGNING_STRING_PREFIX = 'operational-ack:v1:';

/** The seven fields that identify one acknowledgement. */
export interface AckIdentity {
  readonly exportId: string;
  readonly idempotencyKey: string;
  readonly acknowledgedBy: string;
  readonly ackReference: string;
  readonly acknowledgedAt: number;
  readonly environment: string;
  readonly correlationId: string;
}

export interface AckSignatureInput {
  readonly algorithm: string;
  readonly keyId: string;
  readonly value: string;
}

export type AckSignatureResult =
  | 'VERIFIED'
  | 'NO_KEYRING'
  | 'UNSUPPORTED_ALGORITHM'
  | 'MALFORMED'
  | 'UNKNOWN_KEY_ID'
  | 'INVALID_SIGNATURE';

export interface AckSignatureVerification {
  readonly result: AckSignatureResult;
  readonly keyId?: string;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Deterministic replay digest over the ack identity fields. */
export async function computeAckReplayDigestHex(identity: AckIdentity): Promise<string> {
  return await sha256Hex(
    canonicalJson({
      exportId: identity.exportId,
      idempotencyKey: identity.idempotencyKey,
      acknowledgedBy: identity.acknowledgedBy,
      ackReference: identity.ackReference,
      acknowledgedAt: identity.acknowledgedAt,
      environment: identity.environment,
      correlationId: identity.correlationId,
    }),
  );
}

async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time-ish hex comparison (length check then per-byte XOR). */
function hexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  if (!/^[0-9a-f]+$/.test(a) || !/^[0-9a-f]+$/.test(b)) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

interface KeyringEntry {
  readonly keyId: string;
  readonly key: string;
}

/**
 * The configured acknowledgement keyring: the current key plus, when present,
 * the previous key kept for rotation. Empty when no key is configured.
 */
export function ackKeyring(): KeyringEntry[] {
  const entries: KeyringEntry[] = [];
  const currentKey = process.env.ARMA_OUTBOX_ACK_SIGNING_KEY;
  const currentId = process.env.ARMA_OUTBOX_ACK_KEY_ID ?? 'hub-outbox-ack-v1';
  if (typeof currentKey === 'string' && currentKey.length > 0) {
    entries.push({ keyId: currentId, key: currentKey });
  }
  const previousKey = process.env.ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY;
  const previousId = process.env.ARMA_OUTBOX_ACK_PREVIOUS_KEY_ID;
  if (
    typeof previousKey === 'string' &&
    previousKey.length > 0 &&
    typeof previousId === 'string' &&
    previousId.length > 0 &&
    previousId !== currentId
  ) {
    entries.push({ keyId: previousId, key: previousKey });
  }
  return entries;
}

/**
 * Verify a detached acknowledgement signature. Fail closed on every mismatch:
 * missing signature, unsupported algorithm, malformed hex, unknown keyId, or a
 * signature computed over different fields.
 */
export async function verifyAckSignature(
  identity: AckIdentity,
  replayDigest: string,
  signature: AckSignatureInput | undefined,
): Promise<AckSignatureVerification> {
  const keyring = ackKeyring();
  if (keyring.length === 0) return { result: 'NO_KEYRING' };
  if (signature === undefined) return { result: 'MALFORMED' };
  if (signature.algorithm !== ACK_SIGNATURE_ALGORITHM) {
    return { result: 'UNSUPPORTED_ALGORITHM' };
  }
  if (!/^[0-9a-f]{64}$/.test(signature.value)) return { result: 'MALFORMED' };
  const entry = keyring.find((candidate) => candidate.keyId === signature.keyId);
  if (entry === undefined) return { result: 'UNKNOWN_KEY_ID' };

  // The signature must be over the recomputed digest, and the caller-supplied
  // replayDigest must equal that same digest. A tampered field changes both.
  const expectedDigest = await computeAckReplayDigestHex(identity);
  if (!hexEquals(expectedDigest, replayDigest)) {
    return { result: 'INVALID_SIGNATURE', keyId: entry.keyId };
  }
  const expectedValue = await hmacSha256Hex(entry.key, `${SIGNING_STRING_PREFIX}${expectedDigest}`);
  return hexEquals(expectedValue, signature.value)
    ? { result: 'VERIFIED', keyId: entry.keyId }
    : { result: 'INVALID_SIGNATURE', keyId: entry.keyId };
}
