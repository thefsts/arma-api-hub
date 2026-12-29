// ARMA API Hub — Compliance Core transport adapter tests
// (Batch 009 Addendum 019 · P2, corrected in Addendum 020 · P2).
//
// Run with: node --test tests/integration/compliance-core-transport.test.mjs
//
// Covers the transport-only adapter that realizes ComplianceCoreTransport
// against the Core's governed service entry point. Fixtures reproduce the REAL
// Core response contract (convex/lib/serviceContract.ts ServiceResponseEnvelope
// wrapped in Convex's { status: "success", value } envelope), not simplified
// mocks. Every case asserts that the adapter fails closed on Hub-side defects
// and never manufactures a compliance verdict from a transport outcome.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  assertNoDirectCoreDatabaseAccess,
  buildGovernedEnvelope,
  computeRequestSignature,
  hashPayload,
} from '../../packages/compliance-core-client/src/index.ts';
import {
  assertTransportConfig,
  classifyCoreErrorBody,
  createComplianceCoreTransport,
  parseServiceEnvelope,
  TransportConfigError,
} from '../../packages/compliance-core-client/src/transport.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');

const SECRET = 'transport-test-secret-value-not-a-real-credential';
const BASE_URL = 'https://dusty-kookabura-339.convex.cloud';
const SERVICE_IDENTITY = 'si-transport-test';
const PAYLOAD = { note: 'synthetic' };

// --- REAL Core response contract fixtures ----------------------------------
// Mirrors convex/lib/serviceContract.ts buildServiceResponse / buildServiceFailure.

function coreServiceResponse(overrides = {}) {
  return {
    ok: true,
    status: 'OK',
    operation: 'observation.record',
    apiVersion: 'v1',
    correlationId: 'corr-transport-0001',
    requestId: 'req-transport-0001',
    contractVersion: '1.0.0',
    auditRef: 'api-req-transport-0001',
    replay: false,
    result: { outcome: 'ACCEPTED', recordId: 'rec-1' },
    error: null,
    retry: { retryable: false, code: null },
    ...overrides,
  };
}

function coreServiceFailure(code, overrides = {}) {
  const retryable = overrides.retryable === true;
  return {
    ok: false,
    status: 'FAIL',
    operation: 'observation.record',
    apiVersion: 'v1',
    correlationId: 'corr-transport-0001',
    requestId: 'req-transport-0001',
    contractVersion: '1.0.0',
    auditRef: 'api-req-transport-0001',
    replay: false,
    result: null,
    error: { code, message: `core refused: ${code}`, retryable },
    retry: { retryable, code },
    ...overrides,
  };
}

// Convex HTTP envelope wrapping a real service envelope.
function convexSuccess(serviceEnvelope) {
  return { status: 'success', value: serviceEnvelope };
}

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
    payload: PAYLOAD,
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

function jsonResponse(body, status = 200, url = `${BASE_URL}/api/mutation`) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    json: async () => body,
  };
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
  assert.throws(
    () => assertTransportConfig(config({ baseUrl: 'http://insecure.example' })),
    TransportConfigError,
  );
  assert.throws(
    () => assertTransportConfig(config({ baseUrl: 'https://x.example/path' })),
    TransportConfigError,
  );
  assert.throws(
    () => assertTransportConfig(config({ serviceIdentityId: '' })),
    TransportConfigError,
  );
  assert.throws(
    () => assertTransportConfig(config({ resolveSecret: 'not-a-function' })),
    TransportConfigError,
  );
  assert.doesNotThrow(() => assertTransportConfig(config()));
});

test('config: baseUrl must bind to the configured deployment name exactly', () => {
  // A deployment name that does not match the addressed host is rejected.
  assert.throws(
    () => assertTransportConfig(config({ deploymentName: 'wry-starling-882' })),
    TransportConfigError,
  );
  // A non-convex host is rejected even if it is https.
  assert.throws(
    () =>
      assertTransportConfig(
        config({
          baseUrl: 'https://dusty-kookabura-339.example.com',
          deploymentName: 'dusty-kookabura-339',
        }),
      ),
    TransportConfigError,
  );
});

test('config: a production Core transport requires explicit opt-in', () => {
  assert.throws(
    () => assertTransportConfig(config({ environment: 'production' })),
    TransportConfigError,
  );
  assert.doesNotThrow(() =>
    assertTransportConfig(config({ environment: 'production', allowProduction: true })),
  );
});

// --- fail-closed before the request leaves the Hub -------------------------

test('forward: an unresolved credential reference fails closed and sends nothing', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config({ resolveSecret: async () => null }), {
    fetchImpl,
  });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'CREDENTIAL_UNKNOWN');
  assert.equal(result.error.errorClass, 'AUTHENTICATION');
  assert.equal(result.retryable, false);
  assert.equal(calls.length, 0);
});

test('forward: a signature that does not match the envelope is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const tampered = { ...envelope(), signature: 'a'.repeat(64) };
  const result = await transport.forward(tampered, JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'SIGNATURE_INVALID');
  assert.equal(result.retryable, false);
  assert.equal(calls.length, 0);
});

test('forward: an envelope for another environment is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(
    envelope({ environment: 'production' }),
    JSON.stringify(PAYLOAD),
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'ENVIRONMENT_MISMATCH');
  assert.equal(calls.length, 0);
});

test('forward: an envelope signed for another service identity is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(
    envelope({ serviceIdentityId: 'si-some-other-identity' }),
    JSON.stringify(PAYLOAD),
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'SERVICE_IDENTITY_MISMATCH');
  assert.equal(result.error.errorClass, 'AUTHORIZATION');
  assert.equal(calls.length, 0);
});

test('forward: a non-JSON governed body is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), 'not json');
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'MALFORMED_PAYLOAD');
  assert.equal(calls.length, 0);
});

test('forward: a body that does not hash to the signed payloadHash is rejected locally', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const signed = envelope();
  const result = await transport.forward(signed, JSON.stringify({ note: 'tampered' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'PAYLOAD_HASH_MISMATCH');
  assert.equal(result.error.errorClass, 'AUTHENTICATION');
  assert.equal(result.retryable, false);
  assert.equal(calls.length, 0);
  // Sanity: the signed hash matches the original payload.
  assert.equal(hashPayload(PAYLOAD), signed.payloadHash);
});

// --- forwarding ------------------------------------------------------------

test('forward: posts the signed envelope to the Core governed service entry point', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const signed = envelope();
  const result = await transport.forward(signed, JSON.stringify(PAYLOAD));
  assert.equal(result.ok, true);
  assert.equal(result.correlationId, signed.correlationId);
  const body = JSON.parse(result.body);
  assert.deepEqual(body.result, { outcome: 'ACCEPTED', recordId: 'rec-1' });
  assert.equal(body.operation, 'observation.record');
  assert.equal(body.auditRef, 'api-req-transport-0001');
  assert.equal(body.replay, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE_URL}/api/mutation`);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].body.path, 'service:invokeComplianceService');
  assert.equal(calls[0].body.format, 'json');
  assert.equal(calls[0].body.args.envelope.signature, signed.signature);
  assert.deepEqual(calls[0].body.args.payload, PAYLOAD);
});

test('forward: the adapter never re-signs, rewrites or widens the envelope', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse())),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const signed = envelope();
  await transport.forward(signed, JSON.stringify(PAYLOAD));
  const sent = calls[0].body.args.envelope;
  assert.deepEqual(Object.keys(sent).sort(), Object.keys(signed).sort());
  const { signature, ...fields } = sent;
  assert.equal(computeRequestSignature(fields, SECRET), signature);
  // No tenant/role/principal authority is added on the wire.
  assert.equal('principalId' in sent, false);
  assert.equal('role' in sent, false);
});

// --- business-level rejection inside a Convex success (THE P2 CORRECTION) --

test('forward: a business-level FAIL inside a Convex success is a transport failure, not success', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceFailure('CROSS_TENANT_DENIED'))),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'CROSS_TENANT_DENIED');
  assert.equal(result.error.errorClass, 'AUTHORIZATION');
  assert.equal(result.retryable, false);
});

test('forward: a retryable business-level FAIL preserves the Core retryability', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceFailure('RATE_LIMITED', { retryable: true }))),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'RATE_LIMITED');
  assert.equal(result.retryable, true);
});

test('forward: a replayed Core success surfaces replay=true without re-materializing the result', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceResponse({ replay: true, result: null }))),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, true);
  const body = JSON.parse(result.body);
  assert.equal(body.replay, true);
  assert.equal(body.result, null);
});

test('forward: a NOT_FOUND business failure maps to NOT_FOUND and is not retryable', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess(coreServiceFailure('NOT_FOUND'))),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'NOT_FOUND');
  assert.equal(result.error.errorClass, 'NOT_FOUND');
  assert.equal(result.retryable, false);
});

// --- bounded failure mapping (Convex-level errors) -------------------------

test('forward: a Core UNAUTHENTICATED error maps to a bounded, non-retryable error', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({
      status: 'error',
      errorMessage: 'Uncaught ValidationError: caller is not authenticated\n at ...',
    }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'UNAUTHENTICATED');
  assert.equal(result.error.errorClass, 'AUTHENTICATION');
  assert.equal(result.retryable, false);
  assert.equal(/at \.\.\./.test(JSON.stringify(result)), false);
});

test('forward: a Core ArgumentValidationError maps to MALFORMED_PAYLOAD', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({
      status: 'error',
      errorMessage: 'ArgumentValidationError: Object contains extra field',
    }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.error.error, 'MALFORMED_PAYLOAD');
  assert.equal(result.error.errorClass, 'INPUT');
});

test('forward: a Core rate-limit refusal maps to a retryable RATE_LIMIT', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({ status: 'error', errorMessage: 'ValidationError: RATE_LIMITED' }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.error.error, 'RATE_LIMITED');
  assert.equal(result.error.errorClass, 'RATE_LIMIT');
  assert.equal(result.retryable, true);
});

test('forward: an HTTP 429 from the Core deployment is retryable', async () => {
  const { fetchImpl } = recordingFetch(() => jsonResponse({}, 429));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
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
  const result = await failing.forward(envelope(), JSON.stringify(PAYLOAD));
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
  const timedOut = await aborting.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(timedOut.error.error, 'TIMEOUT');
  assert.equal(timedOut.retryable, true);
});

// --- malformed / unexpected responses --------------------------------------

test('forward: a Convex success without a bounded service envelope fails closed', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({ status: 'success', value: { outcome: 'ACCEPTED' } }),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'MALFORMED_RESPONSE');
  assert.equal(result.error.errorClass, 'DOWNSTREAM');
  assert.equal(result.retryable, false);
});

test('forward: an inconsistent service envelope (ok/status disagree) fails closed', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse(convexSuccess({ ...coreServiceResponse(), ok: false, status: 'OK' })),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'MALFORMED_RESPONSE');
});

test('forward: a non-JSON Core response fails closed as MALFORMED_RESPONSE', async () => {
  const { fetchImpl } = recordingFetch(() => ({
    ok: true,
    status: 200,
    url: `${BASE_URL}/api/mutation`,
    json: async () => {
      throw new Error('bad json');
    },
  }));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'MALFORMED_RESPONSE');
});

test('forward: an unknown Convex status fails closed', async () => {
  const { fetchImpl } = recordingFetch(() => jsonResponse({ status: 'weird', value: null }));
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'MALFORMED_RESPONSE');
});

// --- redirect and destination validation -----------------------------------

test('forward: a 3xx redirect from the Core is refused', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse({}, 302, 'https://evil.example/api/mutation'),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'REDIRECT_BLOCKED');
  assert.equal(result.retryable, false);
});

test('forward: a response from a host other than the bound deployment is refused', async () => {
  const { fetchImpl } = recordingFetch(() =>
    jsonResponse(
      convexSuccess(coreServiceResponse()),
      200,
      'https://wry-starling-882.convex.cloud/api/mutation',
    ),
  );
  const transport = createComplianceCoreTransport(config(), { fetchImpl });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'DESTINATION_INVALID');
});

test('forward: a fetch redirect rejection is mapped to REDIRECT_BLOCKED', async () => {
  const transport = createComplianceCoreTransport(config(), {
    fetchImpl: async () => {
      throw new TypeError('fetch failed: unexpected redirect');
    },
  });
  const result = await transport.forward(envelope(), JSON.stringify(PAYLOAD));
  assert.equal(result.ok, false);
  assert.equal(result.error.error, 'REDIRECT_BLOCKED');
});

test('classify: an unclassified Core error never leaks the raw stack', () => {
  const error = classifyCoreErrorBody(
    { status: 'error', errorMessage: 'boom\n at secretFile.ts:1:1' },
    'corr-1',
  );
  assert.equal(error.error, 'CORE_ERROR');
  assert.equal(error.errorClass, 'DOWNSTREAM');
  assert.equal(JSON.stringify(error).includes('secretFile'), false);
});

test('parseServiceEnvelope: rejects shapes that are not the Core contract', () => {
  assert.equal(parseServiceEnvelope(null), null);
  assert.equal(parseServiceEnvelope({ outcome: 'ACCEPTED' }), null);
  assert.equal(parseServiceEnvelope({ ok: true, status: 'FAIL' }), null);
  assert.equal(
    parseServiceEnvelope({ ok: false, status: 'FAIL', error: { code: 'lowercase' } }),
    null,
  );
  const parsed = parseServiceEnvelope(coreServiceFailure('NOT_FOUND'));
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error.code, 'NOT_FOUND');
});

// --- health (real Core health contract) ------------------------------------

test('health: maps the real Core health report (HEALTHY + schemaVersion)', async () => {
  const realReport = {
    apiVersion: 'v1',
    certificationClaim: 'NONE',
    checkedAt: 1798574215089,
    checks: [
      {
        detail: 'every call traverses runGovernedPipeline',
        name: 'governed-pipeline',
        status: 'HEALTHY',
      },
      {
        detail: '26 operations projected from the closed catalog',
        name: 'operation-registry',
        status: 'HEALTHY',
      },
      {
        detail: '17 mandated bounded failure codes present',
        name: 'failure-taxonomy',
        status: 'HEALTHY',
      },
      { detail: 'PASS != COMPLIANT enforced', name: 'honesty-guards', status: 'HEALTHY' },
    ],
    complianceClaim: 'NONE',
    schemaVersion: '1.0.0',
    service: 'fsts-compliance-core-service',
    status: 'HEALTHY',
  };
  const healthy = createComplianceCoreTransport(config(), {
    fetchImpl: async () =>
      jsonResponse({ status: 'success', value: realReport }, 200, `${BASE_URL}/api/query`),
  });
  assert.deepEqual(await healthy.health(), {
    status: 'AVAILABLE',
    killSwitchEngaged: false,
    contractVersion: '1.0.0',
  });

  const degraded = createComplianceCoreTransport(config(), {
    fetchImpl: async () =>
      jsonResponse(
        { status: 'success', value: { ...realReport, status: 'DEGRADED' } },
        200,
        `${BASE_URL}/api/query`,
      ),
  });
  assert.equal((await degraded.health()).status, 'DEGRADED');

  const unhealthy = createComplianceCoreTransport(config(), {
    fetchImpl: async () =>
      jsonResponse(
        { status: 'success', value: { ...realReport, status: 'UNHEALTHY' } },
        200,
        `${BASE_URL}/api/query`,
      ),
  });
  assert.equal((await unhealthy.health()).status, 'UNAVAILABLE');
});

test('health: fails closed on an unreachable or redirected Core', async () => {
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

  const redirected = createComplianceCoreTransport(config(), {
    fetchImpl: async () => jsonResponse({}, 302, 'https://evil.example/api/query'),
  });
  assert.equal((await redirected.health()).status, 'UNAVAILABLE');
});

// --- structural guarantees -------------------------------------------------

test('boundary: the transport adapter never accesses the Core database', () => {
  const src = readFileSync(
    join(REPO, 'packages', 'compliance-core-client', 'src', 'transport.ts'),
    'utf8',
  );
  assert.doesNotThrow(() => assertNoDirectCoreDatabaseAccess(src));
});

test('boundary: the transport adapter embeds no credential material', () => {
  const src = readFileSync(
    join(REPO, 'packages', 'compliance-core-client', 'src', 'transport.ts'),
    'utf8',
  );
  assert.equal(/FSTS_API_SECRET_|FSTS_API_REFERENCE_SECRET/.test(src), false);
  assert.equal(/[A-Za-z0-9+/]{40,}={0,2}/.test(src), false);
  // The only credential input is a resolver function.
  assert.match(src, /resolveSecret: \(\) => Promise<string \| null>/);
});
