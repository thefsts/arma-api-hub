// Governed Product Client — HTTP Hub transport adapter tests.
//
// Proves the adapter is fail-closed: no default endpoint, no cross-environment
// or cross-version forwarding, no unapproved redirects, a 2xx response is only
// trusted as a verified signed receipt bound to the request, bounded status→code
// mapping, health/version/kill-switch validation, and timeout/network failures
// throw so the client classifies them AMBIGUOUS.
//
// PM-confirmed corrections (issue #11) exercised here:
//   #4/#5 receipt identity, request binding, correlation, body hash, signature
//   #6 acceptance is NOT completed execution
//   #7 malformed successful responses rejected
//   #8 health, readiness, version and kill-switch validation
//   #9 unapproved endpoint redirects prevented

import { describe, expect, it, vi } from 'vitest';
import {
  buildSignedReceipt,
  sha256Hex,
  type GovernedRequest,
  type ReceiptVerificationConfig,
} from '@arma/compliance-core-client';
import {
  HubEndpointContractError,
  assertHubEndpointContract,
  createHttpHubTransport,
  type FetchLike,
  type FetchLikeResponse,
  type HubEndpointContract,
} from './http-transport.js';

const RECEIPT_SECRET = 'synthetic-hub-receipt-secret';
const RECEIPT_ISSUER = 'arma-api-hub';
const RECEIPT_KEY_ID = 'hub-key-0001';
const NOW = 1_800_000_000_000;

const RECEIPT_VERIFICATION: ReceiptVerificationConfig = {
  expectedIssuer: RECEIPT_ISSUER,
  secret: RECEIPT_SECRET,
  expectedKeyId: RECEIPT_KEY_ID,
  now: () => NOW,
};

function contract(overrides: Partial<HubEndpointContract> = {}): HubEndpointContract {
  return {
    confirmed: true,
    baseUrl: 'https://hub-development.example.invalid',
    invokePath: '/owner-confirmed/governed',
    healthPath: '/owner-confirmed/health',
    environment: 'DEVELOPMENT',
    apiVersion: '1.0.0',
    ...overrides,
  };
}

function envelope(overrides: Partial<GovernedRequest> = {}): GovernedRequest {
  return {
    apiVersion: '1.0.0',
    tenantId: 'SYNTH-TENANT-A',
    serviceIdentityId: 'svc-conformance-subject',
    productId: 'conformance-subject',
    environment: 'DEVELOPMENT',
    action: 'evidence.record',
    resourceType: 'evidence',
    resourceId: 'ev-000001',
    timestamp: NOW,
    nonce: 'nonce-0000-00000001',
    requestId: 'req-0000-00000001',
    correlationId: 'corr-0000-00000001',
    idempotencyKey: 'idem-0000-00000001',
    payloadHash: 'a'.repeat(64),
    signature: 'b'.repeat(64),
    ...overrides,
  };
}

function receiptFor(
  env: GovernedRequest,
  body: string,
  overrides: Partial<Parameters<typeof buildSignedReceipt>[0]> = {},
) {
  return buildSignedReceipt({
    receiptId: 'rcpt-00000001',
    subjectId: env.requestId,
    subjectType: 'SERVICE_REQUEST',
    status: 'ACCEPTED',
    accepted: true,
    receivedBodyHash: sha256Hex(body),
    acceptedAt: String(NOW),
    issuer: RECEIPT_ISSUER,
    keyId: RECEIPT_KEY_ID,
    correlationId: env.correlationId,
    secret: RECEIPT_SECRET,
    ...overrides,
  });
}

function response(
  status: number,
  body = '',
  extra: Partial<FetchLikeResponse> = {},
): FetchLikeResponse {
  return { ok: status >= 200 && status < 300, status, text: async () => body, ...extra };
}

/** A transport whose Hub answers with a valid signed receipt for env/body. */
function acceptingTransport(
  env: GovernedRequest,
  body: string,
  opts: {
    calls?: Array<{ url: string; init: Parameters<FetchLike>[1] }>;
    extra?: Partial<FetchLikeResponse>;
    receiptOverrides?: Partial<Parameters<typeof buildSignedReceipt>[0]>;
  } = {},
) {
  const receiptJson = JSON.stringify(receiptFor(env, body, opts.receiptOverrides));
  const fetchImpl: FetchLike = async (url, init) => {
    opts.calls?.push({ url, init });
    return response(200, receiptJson, opts.extra);
  };
  return createHttpHubTransport({
    endpoint: contract(),
    fetchImpl,
    receiptVerification: RECEIPT_VERIFICATION,
  });
}

describe('assertHubEndpointContract — fail closed', () => {
  it('rejects an unconfirmed endpoint', () => {
    try {
      assertHubEndpointContract(contract({ confirmed: false }));
      throw new Error('expected throw');
    } catch (err) {
      expect((err as HubEndpointContractError).code).toBe('HUB_ENDPOINT_UNCONFIRMED');
    }
  });

  it('never assumes /v1/governed: missing paths are rejected', () => {
    for (const override of [{ invokePath: '' }, { healthPath: 'health' }]) {
      try {
        assertHubEndpointContract(contract(override));
        throw new Error('expected throw');
      } catch (err) {
        expect((err as HubEndpointContractError).code).toBe('HUB_ENDPOINT_PATH_MISSING');
      }
    }
  });

  it('rejects an unsupported apiVersion and invalid baseUrl', () => {
    try {
      assertHubEndpointContract(contract({ apiVersion: '9.9.9' }));
      throw new Error('expected throw');
    } catch (err) {
      expect((err as HubEndpointContractError).code).toBe('HUB_ENDPOINT_VERSION_UNSUPPORTED');
    }
    try {
      assertHubEndpointContract(contract({ baseUrl: 'nope' }));
      throw new Error('expected throw');
    } catch (err) {
      expect((err as HubEndpointContractError).code).toBe('HUB_ENDPOINT_INVALID');
    }
  });

  it('requires https for a non-DEVELOPMENT endpoint (PM #1)', () => {
    try {
      assertHubEndpointContract(
        contract({ environment: 'PRODUCTION', baseUrl: 'http://hub-prod.example.invalid' }),
      );
      throw new Error('expected throw');
    } catch (err) {
      expect((err as HubEndpointContractError).code).toBe('HUB_ENDPOINT_TLS_REQUIRED');
    }
  });
});

describe('createHttpHubTransport — bounded egress', () => {
  it('POSTs the signed envelope and accepts a verified signed receipt (PM #4/#5/#6)', async () => {
    const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
    const env = envelope();
    const body = '{"reference":"ref-1"}';
    const receiptJson = JSON.stringify(receiptFor(env, body));
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return response(200, receiptJson, { url });
    };
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl,
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(env, body);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).toBe(receiptJson);
      expect(result.accepted).toBe(true);
      expect(result.receiptStatus).toBe('ACCEPTED');
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://hub-development.example.invalid/owner-confirmed/governed');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.redirect).toBe('manual');
    expect(calls[0]?.init.headers['x-arma-request-id']).toBe('req-0000-00000001');
    expect(calls[0]?.init.headers['x-arma-correlation-id']).toBe('corr-0000-00000001');
    expect(calls[0]?.init.headers['x-arma-environment']).toBe('DEVELOPMENT');
    const sent = JSON.parse(calls[0]?.init.body ?? '{}') as Record<string, unknown>;
    expect(sent['envelope']).toBeTruthy();
    expect(sent['body']).toBe(body);
  });

  it('rejects a cross-environment envelope locally without calling the Hub', async () => {
    const fetchImpl = vi.fn(async () => response(200, '{}'));
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl,
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope({ environment: 'PRODUCTION' }), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ENVIRONMENT_DENIED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a cross-version envelope locally without calling the Hub', async () => {
    const fetchImpl = vi.fn(async () => response(200, '{}'));
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl,
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope({ apiVersion: '1.1.0' }), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNSUPPORTED_VERSION');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps HTTP status to bounded codes and explicit dispositions (PM #2)', async () => {
    const cases: Array<[number, string, boolean, string]> = [
      [401, 'AUTHENTICATION_FAILED', false, 'TERMINAL'],
      [403, 'AUTHORIZATION_DENIED', false, 'TERMINAL'],
      [409, 'IDEMPOTENCY_CONFLICT', false, 'TERMINAL'],
      [429, 'RATE_LIMITED', true, 'CLEAN_RETRYABLE'],
      // 5xx may have happened after acceptance: AMBIGUOUS, never blind-retry.
      [503, 'DEPENDENCY_UNAVAILABLE', false, 'AMBIGUOUS'],
      [500, 'DEPENDENCY_UNAVAILABLE', false, 'AMBIGUOUS'],
      [400, 'VALIDATION_FAILED', false, 'TERMINAL'],
    ];
    for (const [status, code, retryable, disposition] of cases) {
      const transport = createHttpHubTransport({
        endpoint: contract(),
        fetchImpl: async () => response(status, ''),
        receiptVerification: RECEIPT_VERIFICATION,
      });
      const result = await transport.send(envelope(), '{}');
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(code);
        expect(result.retryable).toBe(retryable);
        expect(result.disposition).toBe(disposition);
      }
    }
  });

  it('prefers a bounded error code from the Hub response body', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(403, '{"error":"TENANT_ACCESS_DENIED"}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TENANT_ACCESS_DENIED');
  });

  it('throws on timeout so the client classifies the outcome AMBIGUOUS', async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl,
      receiptVerification: RECEIPT_VERIFICATION,
      timeoutMs: 100,
    });
    await expect(transport.send(envelope(), '{}')).rejects.toThrow();
  });

  it('rejects an out-of-bounds timeoutMs at construction (PM #1)', () => {
    for (const timeoutMs of [10, 120_000, Number.NaN]) {
      try {
        createHttpHubTransport({
          endpoint: contract(),
          fetchImpl: async () => response(200, '{}'),
          receiptVerification: RECEIPT_VERIFICATION,
          timeoutMs,
        });
        throw new Error('expected throw');
      } catch (err) {
        expect((err as HubEndpointContractError).code).toBe('HUB_TIMEOUT_INVALID');
      }
    }
  });

  it('ignores an unknown error code in the Hub body and maps from status (PM #3)', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(403, '{"error":"TOTALLY_UNKNOWN_CODE"}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('AUTHORIZATION_DENIED');
      expect(result.disposition).toBe('TERMINAL');
    }
  });

  it('treats a 2xx body-read failure as AMBIGUOUS (acceptance cannot be confirmed)', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => {
          throw new Error('stream aborted');
        },
      }),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INTEGRITY_FAILED');
      expect(result.reason).toBe('BODY_READ_FAILED');
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.retryable).toBe(false);
    }
  });

  it('fails closed at construction when receipt verification material is missing', () => {
    try {
      createHttpHubTransport({
        endpoint: contract(),
        fetchImpl: async () => response(200, '{}'),
        receiptVerification: { expectedIssuer: '', secret: '' },
      });
      throw new Error('expected throw');
    } catch (err) {
      expect((err as HubEndpointContractError).code).toBe('HUB_RECEIPT_VERIFICATION_MISSING');
    }
  });
});

describe('createHttpHubTransport — redirect prevention (PM #9)', () => {
  it('rejects a 3xx redirect response as an unapproved endpoint redirect', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(302, ''),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INTEGRITY_FAILED');
      expect(result.retryable).toBe(false);
      expect(result.reason).toBe('REDIRECT_DENIED');
    }
  });

  it('rejects a 2xx response flagged as redirected', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, { extra: { redirected: true } });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('REDIRECT_DENIED');
  });

  it('rejects a 2xx response whose final URL differs from the confirmed URL', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      extra: { url: 'https://attacker.example.invalid/owner-confirmed/governed' },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('REDIRECT_DENIED');
  });
});

describe('createHttpHubTransport — signed receipt verification (PM #4/#5/#6/#7)', () => {
  it('rejects a malformed (non-JSON) 2xx body', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, 'not-json'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('VALIDATION_FAILED');
      expect(result.reason).toBe('RECEIPT_MALFORMED');
      expect(result.disposition).toBe('AMBIGUOUS');
    }
  });

  it('rejects a 2xx JSON body that is not a signed receipt', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, '{"accepted":true}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_MALFORMED');
  });

  it('rejects a receipt with an invalid signature', async () => {
    const env = envelope();
    const body = '{}';
    const valid = receiptFor(env, body);
    const tampered = {
      ...valid,
      signature: { ...valid.signature, value: valid.signature.value.replace(/^./, 'x') },
    };
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, JSON.stringify(tampered)),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INTEGRITY_FAILED');
      expect(result.reason).toBe('RECEIPT_SIGNATURE_INVALID');
    }
  });

  it('rejects a receipt from an untrusted issuer', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      receiptOverrides: { issuer: 'rogue-issuer' },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_ISSUER_UNTRUSTED');
  });

  it('rejects a receipt with an untrusted key id', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      receiptOverrides: { keyId: 'rogue-key-0001' },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_KEY_UNTRUSTED');
  });

  it('rejects a receipt bound to a different request id', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      receiptOverrides: { subjectId: 'req-99999999' },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_REQUEST_BINDING_MISMATCH');
  });

  it('rejects a receipt with a mismatched correlation id', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      receiptOverrides: { correlationId: 'corr-9999999' },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_CORRELATION_MISMATCH');
  });

  it('rejects a receipt with a mismatched received body hash', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      receiptOverrides: { receivedBodyHash: sha256Hex('{"reference":"OTHER"}') },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('RECEIPT_BODY_HASH_MISMATCH');
  });

  it('maps a REJECTED receipt to a terminal failure', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body, {
      receiptOverrides: { status: 'REJECTED', accepted: false, reasonCode: 'POLICY_DENIED' },
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('POLICY_DENIED');
      expect(result.retryable).toBe(false);
      expect(result.reason).toBe('RECEIPT_REJECTED');
      expect(result.disposition).toBe('TERMINAL');
    }
  });

  it('treats ACCEPTED as acceptance, not completed execution (PM #6)', async () => {
    const env = envelope();
    const body = '{}';
    const transport = acceptingTransport(env, body);
    const result = await transport.send(env, body);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.accepted).toBe(true);
      expect(result.receiptStatus).toBe('ACCEPTED');
    }
  });
});

describe('createHttpHubTransport — health validation (PM #8)', () => {
  it('reports availability and parses killSwitchEngaged', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () =>
        response(
          200,
          JSON.stringify({
            status: 'AVAILABLE',
            killSwitchEngaged: true,
            checkedAt: String(NOW),
          }),
        ),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(true);
    expect(health.killSwitchEngaged).toBe(true);

    const down = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => {
        throw new Error('network');
      },
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const downHealth = await down.health();
    expect(downHealth.available).toBe(false);
  });

  it('reports unavailable when the health contract version mismatches', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () =>
        response(
          200,
          JSON.stringify({
            status: 'AVAILABLE',
            contractVersion: '2.0.0',
            checkedAt: String(NOW),
          }),
        ),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('reports unavailable when readiness is NOT_READY', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () =>
        response(
          200,
          JSON.stringify({
            status: 'AVAILABLE',
            readiness: 'NOT_READY',
            checkedAt: String(NOW),
          }),
        ),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('reports unavailable on an unparseable 2xx health body', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, 'not-json'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('reports unavailable on a health redirect', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(302, ''),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
    expect(health.killSwitchEngaged).toBe(true);
  });

  it('reports unavailable when the health observation has no timestamp (PM #3)', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, '{"status":"AVAILABLE"}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('reports unavailable when the health observation is stale (PM #3)', async () => {
    const stale = NOW - 10 * 60 * 1000;
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () =>
        response(200, JSON.stringify({ status: 'AVAILABLE', checkedAt: String(stale) })),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('reports unavailable when the health observation is future-dated (PM #3)', async () => {
    const future = NOW + 5 * 60 * 1000;
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () =>
        response(200, JSON.stringify({ status: 'AVAILABLE', checkedAt: String(future) })),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('keeps an unknown health status unknown (PM #3)', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () =>
        response(200, JSON.stringify({ status: 'MYSTERY_STATE', checkedAt: String(NOW) })),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });

  it('reports unavailable when the health body read fails', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => {
          throw new Error('stream aborted');
        },
      }),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const health = await transport.health();
    expect(health.available).toBe(false);
  });
});
