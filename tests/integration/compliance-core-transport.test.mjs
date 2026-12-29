// ARMA API Hub — Compliance Core transport adapter tests (Batch 009 Addendum 019 · P2).
//
// Run with: node --test tests/integration/compliance-core-transport.test.mjs
//
// Covers the transport-only adapter that realizes ComplianceCoreTransport
// against the Core's governed service entry point. Every case asserts that the
// adapter fails closed on Hub-side defects and never manufactures a compliance
// verdict from a transport outcome.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  assertNoDirectCoreDatabaseAccess,
  buildGovernedEnvelope,
  computeRequestSignature,
} from '../../packages/compliance-core-client/src/index.ts';
import {
  assertTransportConfig,
  classifyCoreErrorBody,
  createComplianceCoreTransport,
  TransportConfigError,
} from '../../packages/compliance-core-client/src/transport.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');

const SECRET = 'transport-test-secret-value-not-a-real-credential';
const BASE_URL = 'https://dusty-kookabura-339.convex.cloud';
const SERVICE_IDENTITY = 'si-transport-test';

function envelope(overrides = {}) {
  return buildGovernedEnvelope({
    apiVersion: 'v1',
    tenantId: 'tenant-dev-1',
    serviceIdentityId: SERVICE_IDENTITY,
    productId: 'product-dev-1',
    environment: 'development',
    action: 'observation.record',
    resourceType: 'observation',
    resourceId: 'OBS-1',
    timestamp: 1798571000000,
    nonce: 'nonce-transport-0001',
    requestId: 'req-transport-0001',
    correlationId: 'corr-transport-0001',
    idempotencyKey: 'idem-transport-0001',
    payload: { note: 'synthetic' },
    secret: SECRET,
    ...overrides,
  });
}

function recordingFetch(responder) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return responder(url, init);
  };
  return { calls, fetchImpl };
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function config(overrides = {}) {
  return {
    baseUrl: BASE_URL,
    deploymentName: 'dusty-kookabura-339',
    serviceIdentityId: SERVICE_IDENTITY,
    environment: 'development',
    resolveSecret: async () => SECRET,
    ...overrides,
  };
}

// --- configuration ---------------------------------------------------------

test('config: an https origin, a service identity and a secret resolver are required', () => {
  assert.throws(() => assertTransportConfig(config({ baseUrl: 'http://insecure.example' })), TransportConfigError);
  assert.throws(() => assertTransportConfig(config({ baseUrl: 'https://x.example/path' })), TransportConfigError);
  assert.throws(() => assertTransportConfig(config({ serviceIdentityId: '' })), TransportConfigError);
  assert.throws(() => assertTransportConfig(config({ resolveSecret: 'not-a-function' })), TransportConfigError);
  assert.doesNotThrow(() => assertTransportConfig(config()));
});

test('config: a production Core transport requires explicit opt-in', () => {
  assert.throws(() => assertTransportConfig(config({ environment: 'production' })), TransportConfigError);
  assert.doesNotThrow(() => assertTransportConfig(config({ environment: 'production', allowProduction: true })));
});

// --- fail-closed before the request leaves the Hub -------------------------

test('forward: an unresolved credential reference fails closed and sends nothing', async () => {
  const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ status: 'success', value: {} }));
  const transport = createComplianceCoreTransport(config({ resolveSecret: async () => null }), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'CREDENTIAL_UNKNOWN');
  assert.equal(result.error.errorClass, 'AUTHENTICATION');
  assert.equal(result.retryable, false);
  assert.equal(calls.length, 0);
});

test('forward: a signature that does not match the envelope is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ status: 'success', value: {} }));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const tampered = { ...envelope(), signature: 'a'.repeat(64) };
  const result = await transport.forward(tampered, JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'SIGNATURE_INVALID');
  assert.equal(result.retryable, false);
  assert.equal(calls.length, 0);
});

test('forward: an envelope for another environment is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ status: 'success', value: {} }));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(
    envelope({ environment: 'production' }),
    JSON.stringify({ note: 'synthetic' }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'ENVIRONMENT_MISMATCH');
  assert.equal(calls.length, 0);
});

test('forward: a non-JSON governed body is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ status: 'success', value: {} }));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), 'not json');
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'MALFORMED_PAYLOAD');
  assert.equal(calls.length, 0);
});

// --- forwarding ------------------------------------------------------------

test('forward: posts the signed envelope to the Core governed service entry point', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse({ status: 'success', value: { outcome: 'ACCEPTED', recordId: 'rec-1' } }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const signed = envelope();
  const result = await transport.forward(signed, JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.ok, true);
  assert.equal(result.correlationId, signed.correlationId);
  assert.deepEqual(JSON.parse(result.body), { outcome: 'ACCEPTED', recordId: 'rec-1' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE_URL}/api/mutation`);
  assert.equal(calls[0].body.path, 'service:invokeComplianceService');
  assert.equal(calls[0].body.format, 'json');
  assert.equal(calls[0].body.args.envelope.signature, signed.signature);
  assert.deepEqual(calls[0].body.args.payload, { note: 'synthetic' });
});

test('forward: the adapter never re-signs, rewrites or widens the envelope', async () => {
  const { calls, fetchImpl } = recordingFetch(() => jsonResponse({ status: 'success', value: {} }));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const signed = envelope();
  await transport.forward(signed, JSON.stringify({ note: 'synthetic' }));
  const sent = calls[0].body.args.envelope;
  assert.deepEqual(Object.keys(sent).sort(), Object.keys(signed).sort());
  const { signature, ...fields } = sent;
  assert.equal(computeRequestSignature(fields, SECRET), signature);
  // No tenant/role/principal authority is added on the wire.
  assert.equal('principalId' in sent, false);
  assert.equal('role' in sent, false);
});

// --- bounded failure mapping ----------------------------------------------

test('forward: a Core UNAUTHENTICATED error maps to a bounded, non-retryable error', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({ status: 'error', errorMessage: 'Uncaught ValidationError: caller is not authenticated\n at ...' }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'UNAUTHENTICATED');
  assert.equal(result.error.errorClass, 'AUTHENTICATION');
  assert.equal(result.retryable, false);
  assert.equal(/at \.\.\./.test(JSON.stringify(result)), false);
});

test('forward: a Core ArgumentValidationError maps to MALFORMED_PAYLOAD', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({ status: 'error', errorMessage: 'ArgumentValidationError: Object contains extra field' }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.error.error, 'MALFORMED_PAYLOAD');
  assert.equal(result.error.errorClass, 'INPUT');
});

test('forward: a Core rate-limit refusal maps to a retryable RATE_LIMIT', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({ status: 'error', errorMessage: 'ValidationError: RATE_LIMITED' }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.error.error, 'RATE_LIMITED');
  assert.equal(result.error.errorClass, 'RATE_LIMIT');
  assert.equal(result.retryable, true);
});

test('forward: an HTTP 429 from the Core deployment is retryable', async () => {
  const { fetchImpl } = recordingFetch(() => jsonResponse({}, 429));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'RATE_LIMITED');
  assert.equal(result.retryable, true);
});

test('forward: a transport failure or timeout is bounded and retryable', async () => {
  const failing = createComplianceCoreTransport(config(), {
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  const result = await failing.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(result.error.error, 'TRANSPORT_ERROR');
  assert.equal(result.error.errorClass, 'DOWNSTREAM');
  assert.equal(result.retryable, true);

  const aborting = createComplianceCoreTransport(config(), {
    fetchImpl: async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  const timedOut = await aborting.forward(envelope(), JSON.stringify({ note: 'synthetic' }));
  assert.equal(timedOut.error.error, 'TIMEOUT');
  assert.equal(timedOut.retryable, true);
});

test('classify: an unclassified Core error never leaks the raw stack', () => {
  const error = classifyCoreErrorBody({ status: 'error', errorMessage: 'boom\n at secretFile.ts:1:1' }, 'corr-1');
  assert.equal(error.error, 'CORE_ERROR');
  assert.equal(error.errorClass, 'DOWNSTREAM');
  assert.equal(JSON.stringify(error).includes('secretFile'), false);
});

// --- health ---------------------------------------------------------------

test('health: maps the Core health report and fails closed on an unreachable Core', async () => {
  const healthy = createComplianceCoreTransport(config(), {
    fetchImpl: async () =>
      jsonResponse({ status: 'success', value: { status: 'AVAILABLE', killSwitchEngaged: false, contractVersion: '1.0.0' } }),
  });
  assert.deepEqual(await healthy.health(), {
    status: 'AVAILABLE',
    killSwitchEngaged: false,
    contractVersion: '1.0.0',
  });

  const unreachable = createComplianceCoreTransport(config(), {
    fetchImpl: async () => {
      throw new Error('down');
    },
  });
  assert.deepEqual(await unreachable.health(), {
    status: 'UNAVAILABLE',
    killSwitchEngaged: false,
    contractVersion: null,
  });
});

// --- structural guarantees -------------------------------------------------

test('boundary: the transport adapter never accesses the Core database', () => {
  const src = readFileSync(join(REPO, 'packages', 'compliance-core-client', 'src', 'transport.ts'), 'utf8');
  assert.doesNotThrow(() => assertNoDirectCoreDatabaseAccess(src));
});

test('boundary: the transport adapter embeds no credential material', () => {
  const src = readFileSync(join(REPO, 'packages', 'compliance-core-client', 'src', 'transport.ts'), 'utf8');
  assert.equal(/FSTS_API_SECRET_|FSTS_API_REFERENCE_SECRET/.test(src), false);
  assert.equal(/[A-Za-z0-9+/]{40,}={0,2}/.test(src), false);
  // The only credential input is a resolver function.
  assert.match(src, /resolveSecret: \(\) => Promise<string \| null>/);
});
