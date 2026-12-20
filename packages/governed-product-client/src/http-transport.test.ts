// Governed Product Client — HTTP Hub transport adapter tests.
//
// Proves the adapter is fail-closed: no default endpoint, no cross-environment
// or cross-version forwarding, bounded status→code mapping, and timeout/network
// failures throw so the client classifies them AMBIGUOUS.

import { describe, expect, it, vi } from 'vitest';
import type { GovernedRequest } from '@arma/compliance-core-client';
import {
  HubEndpointContractError,
  assertHubEndpointContract,
  createHttpHubTransport,
  type FetchLike,
  type FetchLikeResponse,
  type HubEndpointContract,
} from './http-transport.js';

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
    timestamp: 1_800_000_000_000,
    nonce: 'nonce-0000-00000001',
    requestId: 'req-0000-00000001',
    correlationId: 'corr-0000-00000001',
    idempotencyKey: 'idem-0000-00000001',
    payloadHash: 'a'.repeat(64),
    signature: 'b'.repeat(64),
    ...overrides,
  };
}

function response(status: number, body = ''): FetchLikeResponse {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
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
});

describe('createHttpHubTransport — bounded egress', () => {
  it('POSTs the signed envelope to the confirmed invoke path with correlation headers', async () => {
    const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return response(200, '{"accepted":true}');
    };
    const transport = createHttpHubTransport({ endpoint: contract(), fetchImpl });
    const result = await transport.send(envelope(), '{"reference":"ref-1"}');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body).toBe('{"accepted":true}');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://hub-development.example.invalid/owner-confirmed/governed');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers['x-arma-request-id']).toBe('req-0000-00000001');
    expect(calls[0]?.init.headers['x-arma-correlation-id']).toBe('corr-0000-00000001');
    expect(calls[0]?.init.headers['x-arma-environment']).toBe('DEVELOPMENT');
    const body = JSON.parse(calls[0]?.init.body ?? '{}') as Record<string, unknown>;
    expect(body['envelope']).toBeTruthy();
    expect(body['body']).toBe('{"reference":"ref-1"}');
  });

  it('rejects a cross-environment envelope locally without calling the Hub', async () => {
    const fetchImpl = vi.fn(async () => response(200, '{}'));
    const transport = createHttpHubTransport({ endpoint: contract(), fetchImpl });
    const result = await transport.send(envelope({ environment: 'PRODUCTION' }), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ENVIRONMENT_DENIED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a cross-version envelope locally without calling the Hub', async () => {
    const fetchImpl = vi.fn(async () => response(200, '{}'));
    const transport = createHttpHubTransport({ endpoint: contract(), fetchImpl });
    const result = await transport.send(envelope({ apiVersion: '1.1.0' }), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNSUPPORTED_VERSION');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps HTTP status to bounded codes', async () => {
    const cases: Array<[number, string, boolean]> = [
      [401, 'AUTHENTICATION_FAILED', false],
      [403, 'AUTHORIZATION_DENIED', false],
      [409, 'IDEMPOTENCY_CONFLICT', false],
      [429, 'RATE_LIMITED', true],
      [503, 'DEPENDENCY_UNAVAILABLE', true],
      [400, 'VALIDATION_FAILED', false],
    ];
    for (const [status, code, retryable] of cases) {
      const transport = createHttpHubTransport({
        endpoint: contract(),
        fetchImpl: async () => response(status, ''),
      });
      const result = await transport.send(envelope(), '{}');
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(code);
        expect(result.retryable).toBe(retryable);
      }
    }
  });

  it('prefers a bounded error code from the Hub response body', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(403, '{"error":"TENANT_ACCESS_DENIED"}'),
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
    const transport = createHttpHubTransport({ endpoint: contract(), fetchImpl, timeoutMs: 10 });
    await expect(transport.send(envelope(), '{}')).rejects.toThrow();
  });

  it('health() reports availability and parses killSwitchEngaged', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, '{"killSwitchEngaged":true}'),
    });
    const health = await transport.health();
    expect(health.available).toBe(true);
    expect(health.killSwitchEngaged).toBe(true);

    const down = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => {
        throw new Error('network');
      },
    });
    const downHealth = await down.health();
    expect(downHealth.available).toBe(false);
  });
});
