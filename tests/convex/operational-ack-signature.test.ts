// Convex: server-side signed acknowledgement verification (Phase 1A).
//
// The `/operations/outbox/ack` route verifies the detached HMAC-SHA256
// signature over the ack identity fields BEFORE recording the ack. These tests
// prove the fail-closed behaviour and the key-rotation keyring:
//
//   * a signature with the current key is accepted
//   * a signature with the previous key is accepted (rotation window)
//   * an unknown keyId is rejected
//   * a tampered field is rejected
//   * an unsigned ack is rejected
//   * no configured keyring rejects every ack

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signOperationalAck } from '@arma/observability';
import { setup, type TestConvex } from '../convex/helpers.js';

const OPERATIONS_TOKEN = 'synthetic-operations-token-0002';
const CURRENT_KEY = 'synthetic-ack-key-current-0001';
const CURRENT_KEY_ID = 'hub-outbox-ack-v2';
const PREVIOUS_KEY = 'synthetic-ack-key-previous-0000';
const PREVIOUS_KEY_ID = 'hub-outbox-ack-v1';
const ENV = 'DEVELOPMENT';
const SVC = 'svc-hub-a';
const NOW = 1_700_000_000_000;

process.env.ARMA_OPERATIONS_AUTH_TOKEN = OPERATIONS_TOKEN;
process.env.ARMA_OUTBOX_ACTOR = 'service:api-hub-outbox';

beforeEach(() => {
  vi.stubEnv('ARMA_OUTBOX_ACK_SIGNING_KEY', CURRENT_KEY);
  vi.stubEnv('ARMA_OUTBOX_ACK_KEY_ID', CURRENT_KEY_ID);
  vi.stubEnv('ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY', PREVIOUS_KEY);
  vi.stubEnv('ARMA_OUTBOX_ACK_PREVIOUS_KEY_ID', PREVIOUS_KEY_ID);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function post(
  t: TestConvex,
  path: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await t.fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${OPERATIONS_TOKEN}`,
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

async function enqueueEntry(t: TestConvex) {
  const entry = {
    outboxId: 'obx_ack_0001',
    exportId: 'exp_ack_0001',
    eventType: 'apiHub.operationalAlertRaised',
    schemaVersion: '1.0.0',
    environment: ENV,
    serviceId: SVC,
    correlationId: 'corr_ack_0001',
    idempotencyKey: 'idem-key-ack-0001',
    payloadJson: JSON.stringify({
      eventType: 'apiHub.operationalAlertRaised',
      alertKind: 'CONNECTOR_FAILURE',
      severity: 'WARNING',
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    }),
    payloadDigest: 'a'.repeat(64),
    maxAttempts: 3,
    now: NOW,
  };
  const result = await post(t, '/operations/outbox/enqueue', entry);
  expect(result.status).toBe(201);
  return entry;
}

function ackIdentity(entry: { exportId: string; idempotencyKey: string; correlationId: string }) {
  return {
    exportId: entry.exportId,
    idempotencyKey: entry.idempotencyKey,
    acknowledgedBy: 'regivanta:ingest',
    ackReference: 'ack_ref_001',
    acknowledgedAt: NOW + 60,
    environment: ENV,
    correlationId: entry.correlationId,
  };
}

function ackBody(
  entry: { exportId: string; idempotencyKey: string; correlationId: string },
  signed: { replayDigest: string; signature: unknown },
) {
  return {
    ackId: 'ack_00000001',
    ...ackIdentity(entry),
    replayDigest: signed.replayDigest,
    signature: signed.signature,
    now: NOW + 60,
  };
}

describe('signed acknowledgement verification', () => {
  it('accepts a signature made with the current key', async () => {
    const t = setup();
    const entry = await enqueueEntry(t);
    const signed = signOperationalAck(ackIdentity(entry), CURRENT_KEY, CURRENT_KEY_ID);
    const result = await post(t, '/operations/outbox/ack', ackBody(entry, signed));
    expect(result.status).toBe(200);
    expect(result.body['result']).toBe('ACKNOWLEDGED');
  });

  it('accepts a signature made with the previous key during rotation', async () => {
    const t = setup();
    const entry = await enqueueEntry(t);
    const signed = signOperationalAck(ackIdentity(entry), PREVIOUS_KEY, PREVIOUS_KEY_ID);
    const result = await post(t, '/operations/outbox/ack', ackBody(entry, signed));
    expect(result.status).toBe(200);
    expect(result.body['result']).toBe('ACKNOWLEDGED');
  });

  it('rejects an unknown keyId', async () => {
    const t = setup();
    const entry = await enqueueEntry(t);
    const signed = signOperationalAck(ackIdentity(entry), CURRENT_KEY, 'hub-outbox-ack-v9');
    const result = await post(t, '/operations/outbox/ack', ackBody(entry, signed));
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('ACK_UNKNOWN_KEY_ID');
  });

  it('rejects a tampered field even with a valid-looking signature', async () => {
    const t = setup();
    const entry = await enqueueEntry(t);
    const signed = signOperationalAck(ackIdentity(entry), CURRENT_KEY, CURRENT_KEY_ID);
    const tampered = {
      ...ackBody(entry, signed),
      acknowledgedBy: 'regivanta:attacker',
    };
    const result = await post(t, '/operations/outbox/ack', tampered);
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('ACK_INVALID_SIGNATURE');
  });

  it('rejects an unsigned acknowledgement', async () => {
    const t = setup();
    const entry = await enqueueEntry(t);
    const signed = signOperationalAck(ackIdentity(entry), CURRENT_KEY, CURRENT_KEY_ID);
    const body = ackBody(entry, signed);
    const unsigned = { ...body, signature: undefined };
    const result = await post(t, '/operations/outbox/ack', unsigned);
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('ACK_MALFORMED');
  });

  it('rejects every acknowledgement when no keyring is configured', async () => {
    vi.stubEnv('ARMA_OUTBOX_ACK_SIGNING_KEY', '');
    vi.stubEnv('ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY', '');
    const t = setup();
    const entry = await enqueueEntry(t);
    const signed = signOperationalAck(ackIdentity(entry), CURRENT_KEY, CURRENT_KEY_ID);
    const result = await post(t, '/operations/outbox/ack', ackBody(entry, signed));
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('ACK_NO_KEYRING');
  });
});
