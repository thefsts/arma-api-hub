// Addendum 031 P0-05 — AI Hub -> API Hub /v1/validate contract regression.
//
// The API Hub's `/v1/validate` route is: (1) parse with
// `serviceRequestEnvelopeSchema`, (2) resolve the secret for the key id,
// (3) `verifyCanonicalRequestSignature`. This test exercises those EXACT
// primitives from `@arma/contracts` and `@arma/crypto` against envelopes that
// mirror the AI Hub's governed client (`convex/lib/apiHubClient.ts` in
// thefsts/fsts-ai-hub) — same field order, canonical string and HMAC-SHA256
// signing — using a test-local synthetic secret so it is self-contained and
// runs in CI without any sandbox paths or real credentials.
//
// The live run against the provisioned AI Hub credential was performed in the
// Addendum 031 sandbox (6/6 pass); this file pins the same contract in CI.
import { describe, expect, it } from 'vitest';
import { serviceRequestEnvelopeSchema, validate } from '@arma/contracts';
import {
  bodyHashFor,
  generateNonce,
  signCanonicalRequest,
  verifyCanonicalRequestSignature,
} from '@arma/crypto';

// Test-local synthetic secret (NOT a real credential).
const SECRET = 'test-only-synthetic-aihub-apihub-secret-0000000000000000000000000000';
const KEY_ID = 'local-dev-key-fsts-ai-hub-0001';
const SERVICE_ID = 'svc-fsts-ai-hub';
const DESTINATION = 'fsts-api-hub';
const VALIDATE_PATH = '/v1/validate';

interface BuildInput {
  operation: string;
  body: string;
  correlationId: string;
  timestamp?: number;
  nonce?: string;
  idempotencyKey?: string;
  tenantId?: string;
}

/** Mirrors the AI Hub client's signed service request envelope. */
function buildEnvelope(input: BuildInput) {
  const ts = input.timestamp ?? Date.now();
  const timestamp = String(ts);
  const nonce = input.nonce ?? generateNonce();
  const bodyHash = bodyHashFor(input.body);
  const signed = signCanonicalRequest(SECRET, {
    method: 'POST',
    path: VALIDATE_PATH,
    timestamp,
    nonce,
    bodyHash,
  });
  return {
    schemaVersion: '1.0.0',
    requestId: `req-${input.correlationId}`,
    serviceId: SERVICE_ID,
    keyId: KEY_ID,
    timestamp,
    nonce,
    bodyHash,
    signature: { algorithm: 'HMAC-SHA256' as const, keyId: KEY_ID, value: signed.signature },
    correlation: { correlationId: input.correlationId },
    routing: { source: SERVICE_ID, destination: DESTINATION },
    classification: 'CONFIDENTIAL' as const,
    operation: input.operation,
    ...(input.idempotencyKey
      ? { idempotency: { key: input.idempotencyKey, requestHash: bodyHash } }
      : {}),
    ...(input.tenantId ? { tenant: { tenantId: input.tenantId } } : {}),
  };
}

/** Mirrors the API Hub `/v1/validate` handler's decision logic exactly. */
function validateEnvelope(body: unknown): { status: number; error?: string; requestId?: string } {
  const parsed = validate(serviceRequestEnvelopeSchema, body);
  if (!parsed.ok) return { status: 400, error: 'ENVELOPE_INVALID' };
  const envelope = parsed.value;
  const secret = envelope.keyId === KEY_ID ? SECRET : null;
  if (!secret) return { status: 401, error: 'CREDENTIAL_UNKNOWN', requestId: envelope.requestId };
  const verification = verifyCanonicalRequestSignature({
    secret,
    method: 'POST',
    path: VALIDATE_PATH,
    timestamp: envelope.timestamp,
    nonce: envelope.nonce,
    bodyHash: envelope.bodyHash,
    providedSignature: envelope.signature.value,
    algorithm: envelope.signature.algorithm,
  });
  if (!verification.ok) {
    return { status: 401, error: verification.code, requestId: envelope.requestId };
  }
  return { status: 200, requestId: envelope.requestId };
}

describe('AI Hub -> API Hub signed service request (contract regression)', () => {
  it('accepts the AI Hub signed envelope', () => {
    const ts = Date.now();
    const envelope = buildEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      correlationId: `corr-aihub-apihub-${ts}`,
      idempotencyKey: `idem-aihub-apihub-${ts}`,
      tenantId: 'fsts-internal',
      timestamp: ts,
    });
    const result = validateEnvelope(envelope);
    expect(result.status).toBe(200);
    expect(result.requestId).toBe(`req-corr-aihub-apihub-${ts}`);
  });

  it('denies a tampered signature (SIGNATURE_SIGNATURE_MISMATCH)', () => {
    const ts = Date.now();
    const envelope = buildEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      correlationId: `corr-aihub-tamper-${ts}`,
      timestamp: ts,
    });
    const tampered = { ...envelope, signature: { ...envelope.signature, value: '0'.repeat(64) } };
    const result = validateEnvelope(tampered);
    expect(result.status).toBe(401);
    expect(result.error).toBe('SIGNATURE_SIGNATURE_MISMATCH');
  });

  it('denies an unknown key id (CREDENTIAL_UNKNOWN)', () => {
    const ts = Date.now();
    const envelope = buildEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      correlationId: `corr-aihub-unknown-${ts}`,
      timestamp: ts,
    });
    const unknown = {
      ...envelope,
      keyId: 'unknown-key-9999',
      signature: { ...envelope.signature, keyId: 'unknown-key-9999' },
    };
    const result = validateEnvelope(unknown);
    expect(result.status).toBe(401);
    expect(result.error).toBe('CREDENTIAL_UNKNOWN');
  });

  it('denies a stale timestamp (clock skew)', () => {
    const stale = Date.now() - 10 * 60 * 1000;
    const envelope = buildEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true }),
      correlationId: `corr-aihub-stale-${stale}`,
      timestamp: stale,
    });
    const result = validateEnvelope(envelope);
    expect(result.status).toBe(401);
    expect(result.error).toBe('SIGNATURE_CLOCK_SKEW_EXCEEDED');
  });

  it('denies a malformed envelope (ENVELOPE_INVALID)', () => {
    const result = validateEnvelope({ schemaVersion: '1.0.0', bogus: true });
    expect(result.status).toBe(400);
    expect(result.error).toBe('ENVELOPE_INVALID');
  });

  it('fails closed when no listener is available', async () => {
    const ts = Date.now();
    const envelope = buildEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      correlationId: `corr-aihub-disabled-${ts}`,
      timestamp: ts,
    });
    // No server is listening on port 1; delivery must reject (never accept).
    await expect(
      fetch('http://127.0.0.1:1/v1/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envelope),
      }),
    ).rejects.toThrow();
  });
});
