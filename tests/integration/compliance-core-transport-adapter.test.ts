// Phase 9 · Chat 2 — Compliance Core compatible transport adapter.
//
// Proves the adapter models the Core's ACTUAL declared invocation surface
// (Convex service functions) and fails closed rather than calling the assumed
// `POST /v1/governed` + `GET /health` HTTP paths that the Core contract does
// not declare.

import { describe, expect, it, vi } from 'vitest';
import {
  CoreEndpointContractError,
  assertCoreEndpointContract,
  buildGovernedEnvelope,
  createCoreServiceTransport,
  createUnconfirmedCoreTransport,
  detectCoreSurfaceDeclaration,
  loadCoreServiceContract,
  type CoreEndpointContract,
  type CoreInvocationRequest,
  type CoreServiceEntrypoints,
} from '@arma/compliance-core-client';

const CORE_DIR = 'contracts/compliance-core/core-handoff';

const ENTRYPOINTS: CoreServiceEntrypoints = {
  invoke: 'service.invokeComplianceService',
  describe: 'service.describeComplianceService',
  contract: 'service.getComplianceServiceContract',
  health: 'service.complianceServiceHealth',
  readiness: 'service.complianceServiceReadiness',
  registerContracts: 'service.registerComplianceServiceContracts',
};

function confirmedContract(overrides: Partial<CoreEndpointContract> = {}): CoreEndpointContract {
  return {
    surface: 'CONVEX_SERVICE_FUNCTION',
    confirmed: true,
    baseUrl: 'https://core-development.example.invalid',
    contractVersion: '1.0.0',
    apiVersion: 'v1',
    serviceIdentityId: 'svc-arma-api-hub-dev',
    credentialReference: 'CORE_DEV_CREDENTIAL_REF',
    ...overrides,
  };
}

function envelope(serviceIdentityId = 'svc-arma-api-hub-dev') {
  return buildGovernedEnvelope({
    apiVersion: 'v1',
    tenantId: 'SYNTH-TENANT-A',
    serviceIdentityId,
    productId: 'arma-system-360',
    environment: 'DEVELOPMENT',
    action: 'evidence.read',
    resourceType: 'evidence',
    resourceId: 'ev-000001',
    timestamp: 1_700_000_000_000,
    nonce: 'nonce-0000000000000001',
    requestId: 'req-00000001',
    correlationId: 'corr-0000001',
    idempotencyKey: 'idem-00000001',
    payload: { subject: 'SYNTH' },
    secret: 'synthetic-test-secret',
  });
}

describe('Core surface declaration (consumed from vendored contract)', () => {
  it('declares Convex service functions and NO HTTP endpoint paths', () => {
    const surface = detectCoreSurfaceDeclaration(CORE_DIR);
    expect(surface.invocationSurface).toBe('CONVEX_SERVICE_FUNCTION');
    expect(surface.httpEndpointsDeclared).toBe(false);
    expect(surface.declaredHttpPaths).toEqual([]);
    expect(surface.entrypoints.invoke).toBe('service.invokeComplianceService');
    expect(surface.entrypoints.health).toBe('service.complianceServiceHealth');
  });

  it('loads the authoritative contract version and supported API versions', () => {
    const contract = loadCoreServiceContract(CORE_DIR);
    expect(contract.contractVersion).toBe('1.0.0');
    expect(contract.supportedApiVersions).toContain('v1');
    expect(contract.counts.operations).toBeGreaterThan(0);
  });
});

describe('assertCoreEndpointContract — fail closed', () => {
  it('rejects an unconfirmed endpoint contract', () => {
    expect(() => assertCoreEndpointContract(confirmedContract({ confirmed: false }))).toThrowError(
      CoreEndpointContractError,
    );
    try {
      assertCoreEndpointContract(confirmedContract({ confirmed: false }));
    } catch (err) {
      expect((err as CoreEndpointContractError).code).toBe('CORE_ENDPOINT_UNCONFIRMED');
    }
  });

  it('never assumes /v1/governed: HTTP_GATEWAY without explicit paths is rejected', () => {
    const gateway = confirmedContract({ surface: 'HTTP_GATEWAY' });
    expect(() => assertCoreEndpointContract(gateway)).toThrowError(CoreEndpointContractError);
    try {
      assertCoreEndpointContract(gateway);
    } catch (err) {
      expect((err as CoreEndpointContractError).code).toBe('CORE_ENDPOINT_PATH_MISSING');
    }
  });

  it('accepts an HTTP_GATEWAY only with explicit owner-supplied paths', () => {
    const gateway = confirmedContract({
      surface: 'HTTP_GATEWAY',
      invokePath: '/owner-confirmed/governed',
      healthPath: '/owner-confirmed/health',
      readinessPath: '/owner-confirmed/readiness',
    });
    expect(() => assertCoreEndpointContract(gateway)).not.toThrow();
  });

  it('rejects unsupported contract/api versions, missing identity, missing credential ref', () => {
    const cases: Array<[Partial<CoreEndpointContract>, string]> = [
      [{ contractVersion: '9.9.9' }, 'CORE_CONTRACT_VERSION_UNSUPPORTED'],
      [{ apiVersion: 'v9' }, 'CORE_API_VERSION_UNSUPPORTED'],
      [{ serviceIdentityId: '   ' }, 'CORE_SERVICE_IDENTITY_MISSING'],
      [{ credentialReference: '  ' }, 'CORE_CREDENTIAL_REFERENCE_MISSING'],
      [{ baseUrl: 'not-a-url' }, 'CORE_ENDPOINT_INVALID'],
    ];
    for (const [override, code] of cases) {
      try {
        assertCoreEndpointContract(confirmedContract(override));
        throw new Error(`expected ${code}`);
      } catch (err) {
        expect((err as CoreEndpointContractError).code).toBe(code);
      }
    }
  });
});

describe('createCoreServiceTransport — actual Convex service interface', () => {
  it('forwards via the injected invoker using the declared invoke entrypoint', async () => {
    const calls: CoreInvocationRequest[] = [];
    const invoker = vi.fn(async (request: CoreInvocationRequest) => {
      calls.push(request);
      return { ok: true as const, body: '{"status":"RECEIVED"}' };
    });
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      entrypoints: ENTRYPOINTS,
    });

    const signed = envelope();
    const result = await transport.forward(signed, JSON.stringify({ subject: 'SYNTH' }));

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.kind).toBe('invoke');
    expect(calls[0]?.entrypoint).toBe('service.invokeComplianceService');
    expect(calls[0]?.credentialReference).toBe('CORE_DEV_CREDENTIAL_REF');
    expect(calls[0]?.serviceIdentityId).toBe('svc-arma-api-hub-dev');
  });

  it('rejects a service identity mismatch without calling the Core', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      entrypoints: ENTRYPOINTS,
    });
    const result = await transport.forward(envelope('svc-someone-else'), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBe('AUTHENTICATION_FAILED');
    expect(invoker).not.toHaveBeenCalled();
  });

  it('rejects a structurally invalid envelope without calling the Core', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      entrypoints: ENTRYPOINTS,
    });
    const broken = { ...envelope(), signature: '' };
    const result = await transport.forward(broken, '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBe('VALIDATION_FAILED');
    expect(invoker).not.toHaveBeenCalled();
  });

  it('maps a timeout to an ambiguous, non-retryable CORE_TIMEOUT', async () => {
    const invoker = vi.fn(
      () => new Promise<{ ok: true; body: string }>(() => {}), // never resolves
    );
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      entrypoints: ENTRYPOINTS,
      timeoutMs: 10,
    });
    const result = await transport.forward(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('CORE_TIMEOUT');
      expect(result.retryable).toBe(false);
      expect(result.error.retryable).toBe(false);
    }
  });

  it('classifies 5xx/429 as retryable and 4xx as terminal', async () => {
    const transportFor = (httpStatus: number, code: string) =>
      createCoreServiceTransport({
        endpoint: confirmedContract(),
        invoker: vi.fn(async () => ({ ok: false as const, code, httpStatus })),
        entrypoints: ENTRYPOINTS,
      });

    const retryable = await transportFor(503, 'CORE_UNAVAILABLE').forward(envelope(), '{}');
    expect(retryable.ok).toBe(false);
    if (!retryable.ok) expect(retryable.retryable).toBe(true);

    const terminal = await transportFor(403, 'AUTHORIZATION_DENIED').forward(envelope(), '{}');
    expect(terminal.ok).toBe(false);
    if (!terminal.ok) expect(terminal.retryable).toBe(false);
  });

  it('health() probes the declared health entrypoint', async () => {
    const invoker = vi.fn(async (request: CoreInvocationRequest) => {
      expect(request.kind).toBe('health');
      expect(request.entrypoint).toBe('service.complianceServiceHealth');
      return { ok: true as const, body: '{"status":"AVAILABLE"}' };
    });
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      entrypoints: ENTRYPOINTS,
    });
    const health = await transport.health();
    expect(health.status).toBe('AVAILABLE');
    expect(health.contractVersion).toBe('1.0.0');
  });

  it('fails closed at construction when the endpoint is unconfirmed', () => {
    expect(() =>
      createCoreServiceTransport({
        endpoint: confirmedContract({ confirmed: false }),
        invoker: vi.fn(async () => ({ ok: true as const, body: '{}' })),
        entrypoints: ENTRYPOINTS,
      }),
    ).toThrowError(CoreEndpointContractError);
  });
});

describe('createUnconfirmedCoreTransport — default when no surface is confirmed', () => {
  it('always returns DEPENDENCY_UNAVAILABLE and reports UNAVAILABLE health', async () => {
    const transport = createUnconfirmedCoreTransport('no owner-confirmed Core surface');
    const result = await transport.forward(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('DEPENDENCY_UNAVAILABLE');
      expect(result.retryable).toBe(false);
    }
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
    expect(health.killSwitchEngaged).toBe(true);
  });
});
