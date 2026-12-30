// Addendum 031 P0-05 — LIVE AI Hub -> API Hub validation harness.
//
// The API Hub's `/v1/validate` route is: (1) parse with
// `serviceRequestEnvelopeSchema`, (2) resolve the secret for the key id,
// (3) `verifyCanonicalRequestSignature`. This harness runs those EXACT
// primitives from `@arma/contracts` and `@arma/crypto` against envelopes built
// by the AI Hub's real Convex client module (`convex/lib/apiHubClient.ts`),
// using the AI Hub's provisioned API Hub credential.
//
// The AI Hub's outbound delivery kill switch remains DISABLED; this proves the
// credential + envelope contract end-to-end without enabling delivery.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { serviceRequestEnvelopeSchema, validate } from '@arma/contracts';
import { verifyCanonicalRequestSignature } from '@arma/crypto';
import {
  buildApiHubServiceRequestEnvelope,
  deliverApiHubServiceRequest,
} from '/workspace/repos/fsts-ai-hub/convex/lib/apiHubClient.ts';

const SECRET = readFileSync('/root/.fsts-temp/api_hub_ai_hub_secret.txt', 'utf8').trim();
const KEY_ID = 'local-dev-key-fsts-ai-hub-0001';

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
    path: '/v1/validate',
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

describe('AI Hub -> API Hub signed service request (live provisioned credential)', () => {
  it('accepts the AI Hub signed envelope', async () => {
    const ts = Date.now();
    const envelope = await buildApiHubServiceRequestEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      secret: SECRET,
      correlationId: `corr-aihub-apihub-${ts}`,
      idempotencyKey: `idem-aihub-apihub-${ts}`,
      tenantId: 'fsts-internal',
      timestamp: ts,
    });
    const result = validateEnvelope(envelope);
    expect(result.status).toBe(200);
    expect(result.requestId).toBe(`req-corr-aihub-apihub-${ts}`);
  });

  it('denies a tampered signature (SIGNATURE_INVALID)', async () => {
    const ts = Date.now();
    const envelope = await buildApiHubServiceRequestEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      secret: SECRET,
      correlationId: `corr-aihub-tamper-${ts}`,
      timestamp: ts,
    });
    const tampered = { ...envelope, signature: { ...envelope.signature, value: '0'.repeat(64) } };
    const result = validateEnvelope(tampered);
    expect(result.status).toBe(401);
    expect(result.error).toBe('SIGNATURE_SIGNATURE_MISMATCH');
  });

  it('denies an unknown key id (CREDENTIAL_UNKNOWN)', async () => {
    const ts = Date.now();
    const envelope = await buildApiHubServiceRequestEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      secret: SECRET,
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

  it('denies a stale timestamp (clock skew)', async () => {
    const stale = Date.now() - 10 * 60 * 1000;
    const envelope = await buildApiHubServiceRequestEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true }),
      secret: SECRET,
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

  it('AI Hub outbound delivery remains fail-closed (no listener)', async () => {
    const ts = Date.now();
    const envelope = await buildApiHubServiceRequestEnvelope({
      operation: 'evidence.record',
      body: JSON.stringify({ synthetic: true, ts }),
      secret: SECRET,
      correlationId: `corr-aihub-disabled-${ts}`,
      timestamp: ts,
    });
    const outcome = await deliverApiHubServiceRequest({
      baseUrl: 'http://127.0.0.1:1',
      envelope,
    });
    // No server is listening; delivery must fail closed (never ACCEPTED).
    expect(outcome.accepted).toBe(false);
    expect(outcome.status).toBe('ERROR');
  });
});
