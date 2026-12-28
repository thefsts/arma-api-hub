// Phase 9 · Chat 2 — Compliance Core compatible transport adapter.
//
// Proves the adapter models the Core's ACTUAL declared invocation surface
// (Convex service functions) and fails closed rather than calling the assumed
// `POST /v1/governed` + `GET /health` HTTP paths that the Core contract does
// not declare.
//
// PM-confirmed corrections (issue #11) exercised here:
//   #1 explicit environment binding
//   #2/#3 AMBIGUOUS/HELD outcomes preserved; no blind retry of uncertain execution
//   #4/#5 receipt identity, request binding, correlation, body hash, signature
//   #6 acceptance is NOT completed execution
//   #7 malformed successful responses rejected
//   #8 health, readiness, version and kill-switch validation

import { describe, expect, it, vi } from 'vitest';
import {
  CoreEndpointContractError,
  assertCoreEndpointContract,
  buildGovernedEnvelope,
  buildSignedReceipt,
  createCoreServiceTransport,
  createUnconfirmedCoreTransport,
  detectCoreSurfaceDeclaration,
  loadCoreServiceContract,
  sha256Hex,
  type CoreEndpointContract,
  type CoreInvocationRequest,
  type CoreServiceEntrypoints,
  type CoreServiceInvoker,
  type CoreServiceTransportConfig,
  type ReceiptVerificationConfig,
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

const RECEIPT_SECRET = 'synthetic-receipt-secret';
const RECEIPT_ISSUER = 'arma-compliance-core';
const RECEIPT_KEY_ID = 'core-key-0001';
const NOW = 1_700_000_000_000;

const RECEIPT_VERIFICATION: ReceiptVerificationConfig = {
  expectedIssuer: RECEIPT_ISSUER,
  secret: RECEIPT_SECRET,
  expectedKeyId: RECEIPT_KEY_ID,
  now: () => NOW,
};

function confirmedContract(overrides: Partial<CoreEndpointContract> = {}): CoreEndpointContract {
  return {
    surface: 'CONVEX_SERVICE_FUNCTION',
    confirmed: true,
    environment: 'DEVELOPMENT',
    baseUrl: 'https://core-development.example.invalid',
    contractVersion: '1.0.0',
    apiVersion: 'v1',
    serviceIdentityId: 'svc-arma-api-hub-dev',
    credentialReference: 'CORE_DEV_CREDENTIAL_REF',
    ...overrides,
  };
}

function envelope(
  serviceIdentityId = 'svc-arma-api-hub-dev',
  environment = 'DEVELOPMENT',
  tenantId = 'SYNTH-TENANT-A',
) {
  return buildGovernedEnvelope({
    apiVersion: 'v1',
    tenantId,
    serviceIdentityId,
    productId: 'arma-system-360',
    environment,
    action: 'evidence.read',
    resourceType: 'evidence',
    resourceId: 'ev-000001',
    timestamp: NOW,
    nonce: 'nonce-0000000000000001',
    requestId: 'req-00000001',
    correlationId: 'corr-0000001',
    idempotencyKey: 'idem-00000001',
    payload: { subject: 'SYNTH' },
    secret: 'synthetic-test-secret',
  });
}

const GOVERNED_BODY = JSON.stringify({ subject: 'SYNTH' });

/** Build a valid signed receipt bound to the exact request + body. */
function receiptFor(
  signed: ReturnType<typeof envelope>,
  governedBody: string,
  overrides: Partial<Parameters<typeof buildSignedReceipt>[0]> = {},
) {
  return buildSignedReceipt({
    receiptId: 'rcpt-00000001',
    subjectId: signed.requestId,
    subjectType: 'SERVICE_REQUEST',
    status: 'ACCEPTED',
    accepted: true,
    receivedBodyHash: sha256Hex(governedBody),
    acceptedAt: String(NOW),
    issuer: RECEIPT_ISSUER,
    keyId: RECEIPT_KEY_ID,
    correlationId: signed.correlationId,
    secret: RECEIPT_SECRET,
    ...overrides,
  });
}

/** An invoker that acknowledges governed requests with a valid signed receipt. */
function acceptingInvoker(calls?: CoreInvocationRequest[]): CoreServiceInvoker {
  return async (request) => {
    calls?.push(request);
    if (request.kind === 'invoke') {
      return { ok: true, body: JSON.stringify(receiptFor(request.signed, request.governedBody)) };
    }
    if (request.kind === 'health') {
      return {
        ok: true,
        body: JSON.stringify({
          status: 'AVAILABLE',
          contractVersion: '1.0.0',
          checkedAt: String(NOW),
        }),
      };
    }
    return {
      ok: true,
      body: JSON.stringify({ status: 'READY', contractVersion: '1.0.0', checkedAt: String(NOW) }),
    };
  };
}

const DECLARED_CONTRACT = loadCoreServiceContract(CORE_DIR);

function transportWith(invoker: CoreServiceInvoker, overrides: Partial<CoreEndpointContract> = {}) {
  return createCoreServiceTransport({
    endpoint: confirmedContract(overrides),
    invoker,
    declaredContract: DECLARED_CONTRACT,
    entrypoints: ENTRYPOINTS,
    receiptVerification: RECEIPT_VERIFICATION,
    now: () => NOW,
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

  it('rejects an unknown environment (PM #1 explicit environment binding)', () => {
    try {
      assertCoreEndpointContract(
        confirmedContract({
          environment: 'STAGING' as unknown as CoreEndpointContract['environment'],
        }),
      );
      throw new Error('expected CORE_ENVIRONMENT_INVALID');
    } catch (err) {
      expect((err as CoreEndpointContractError).code).toBe('CORE_ENVIRONMENT_INVALID');
    }
  });

  it('rejects a credential reference that looks like secret material (PM #1)', () => {
    try {
      // Assemble the PEM marker at runtime so the secret scanner's high-signal
      // private-key rule is not tripped by a literal block in test source.
      const pemMarker = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
      assertCoreEndpointContract(confirmedContract({ credentialReference: pemMarker }));
      throw new Error('expected CORE_CREDENTIAL_REFERENCE_INVALID');
    } catch (err) {
      expect((err as CoreEndpointContractError).code).toBe('CORE_CREDENTIAL_REFERENCE_INVALID');
    }
  });
});

describe('createCoreServiceTransport — actual Convex service interface', () => {
  it('forwards via the injected invoker using the declared invoke entrypoint', async () => {
    const calls: CoreInvocationRequest[] = [];
    const transport = transportWith(acceptingInvoker(calls));

    const signed = envelope();
    const result = await transport.forward(signed, GOVERNED_BODY);

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.kind).toBe('invoke');
    expect(calls[0]?.entrypoint).toBe('service.invokeComplianceService');
    expect(calls[0]?.credentialReference).toBe('CORE_DEV_CREDENTIAL_REF');
    expect(calls[0]?.serviceIdentityId).toBe('svc-arma-api-hub-dev');
  });

  it('rejects a service identity mismatch without calling the Core', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWith(invoker);
    const result = await transport.forward(envelope('svc-someone-else'), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBe('AUTHENTICATION_FAILED');
    expect(invoker).not.toHaveBeenCalled();
  });

  it('rejects a cross-environment request locally (PM #1)', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWith(invoker);
    const result = await transport.forward(
      envelope('svc-arma-api-hub-dev', 'PRODUCTION'),
      GOVERNED_BODY,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('ENVIRONMENT_DENIED');
      expect(result.error.context?.['disposition']).toBe('TERMINAL');
    }
    expect(invoker).not.toHaveBeenCalled();
  });

  it('rejects a cross-version request locally', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWith(invoker);
    const signed = { ...envelope(), apiVersion: 'v2' };
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBe('UNSUPPORTED_VERSION');
    expect(invoker).not.toHaveBeenCalled();
  });

  it('rejects a structurally invalid envelope without calling the Core', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWith(invoker);
    const broken = { ...envelope(), signature: '' };
    const result = await transport.forward(broken, '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBe('VALIDATION_FAILED');
    expect(invoker).not.toHaveBeenCalled();
  });

  it('maps a timeout to an AMBIGUOUS, non-retryable CORE_TIMEOUT (PM #2/#3)', async () => {
    const invoker = vi.fn(
      () => new Promise<{ ok: true; body: string }>(() => {}), // never resolves
    );
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      declaredContract: DECLARED_CONTRACT,
      entrypoints: ENTRYPOINTS,
      receiptVerification: RECEIPT_VERIFICATION,
      timeoutMs: 100,
      now: () => NOW,
    });
    const result = await transport.forward(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('CORE_TIMEOUT');
      expect(result.retryable).toBe(false);
      expect(result.error.retryable).toBe(false);
      expect(result.error.context?.['disposition']).toBe('AMBIGUOUS');
    }
  });

  it('preserves AMBIGUOUS on an invoker throw (post-dispatch uncertainty)', async () => {
    const invoker = vi.fn(async () => {
      throw new Error('socket hang up');
    });
    const transport = transportWith(invoker);
    const result = await transport.forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('DEPENDENCY_UNAVAILABLE');
      expect(result.retryable).toBe(false);
      expect(result.error.context?.['disposition']).toBe('AMBIGUOUS');
      expect(result.error.context?.['cause']).toBe('INVOKER_THREW');
    }
  });

  it('classifies 429 as CLEAN_RETRYABLE, 5xx as AMBIGUOUS, and 4xx as TERMINAL (PM #2/#3)', async () => {
    const transportFor = (httpStatus: number, code: string) =>
      transportWith(vi.fn(async () => ({ ok: false as const, code, httpStatus })));

    const retryable = await transportFor(429, 'RATE_LIMITED').forward(envelope(), GOVERNED_BODY);
    expect(retryable.ok).toBe(false);
    if (!retryable.ok) {
      expect(retryable.retryable).toBe(true);
      expect(retryable.error.context?.['disposition']).toBe('CLEAN_RETRYABLE');
    }

    const ambiguous = await transportFor(503, 'CORE_UNAVAILABLE').forward(
      envelope(),
      GOVERNED_BODY,
    );
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) {
      expect(ambiguous.retryable).toBe(false);
      expect(ambiguous.error.context?.['disposition']).toBe('AMBIGUOUS');
    }

    const terminal = await transportFor(403, 'AUTHORIZATION_DENIED').forward(
      envelope(),
      GOVERNED_BODY,
    );
    expect(terminal.ok).toBe(false);
    if (!terminal.ok) {
      expect(terminal.retryable).toBe(false);
      expect(terminal.error.context?.['disposition']).toBe('TERMINAL');
    }
  });

  it('rejects a malformed successful response body (PM #7)', async () => {
    const transport = transportWith(vi.fn(async () => ({ ok: true as const, body: 'not-json' })));
    const result = await transport.forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('VALIDATION_FAILED');
      expect(result.error.context?.['reason']).toBe('RECEIPT_MALFORMED');
    }
  });

  it('rejects a success body that is JSON but not a signed receipt (PM #4/#7)', async () => {
    const transport = transportWith(
      vi.fn(async () => ({ ok: true as const, body: '{"status":"RECEIVED"}' })),
    );
    const result = await transport.forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.context?.['reason']).toBe('RECEIPT_MALFORMED');
  });

  it('rejects a receipt with an invalid signature (PM #5)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      const receipt = receiptFor(request.signed, request.governedBody);
      const tampered = {
        ...receipt,
        signature: { ...receipt.signature, value: receipt.signature.value.replace(/^./, 'x') },
      };
      return { ok: true, body: JSON.stringify(tampered) };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('INTEGRITY_FAILED');
      expect(result.error.context?.['reason']).toBe('RECEIPT_SIGNATURE_INVALID');
    }
  });

  it('rejects a receipt from an untrusted issuer (PM #4/#5)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      return {
        ok: true,
        body: JSON.stringify(
          receiptFor(request.signed, request.governedBody, { issuer: 'rogue-issuer' }),
        ),
      };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.context?.['reason']).toBe('RECEIPT_ISSUER_UNTRUSTED');
  });

  it('rejects a receipt with an untrusted key id (PM #5)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      return {
        ok: true,
        body: JSON.stringify(
          receiptFor(request.signed, request.governedBody, { keyId: 'rogue-key-0001' }),
        ),
      };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.context?.['reason']).toBe('RECEIPT_KEY_UNTRUSTED');
  });

  it('rejects a receipt bound to a different request id (PM #4/#5)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      return {
        ok: true,
        body: JSON.stringify(
          receiptFor(request.signed, request.governedBody, { subjectId: 'req-99999999' }),
        ),
      };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.context?.['reason']).toBe('RECEIPT_REQUEST_BINDING_MISMATCH');
  });

  it('rejects a receipt with a mismatched correlation id (PM #5)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      return {
        ok: true,
        body: JSON.stringify(
          receiptFor(request.signed, request.governedBody, { correlationId: 'corr-9999999' }),
        ),
      };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.context?.['reason']).toBe('RECEIPT_CORRELATION_MISMATCH');
  });

  it('rejects a receipt with a mismatched received body hash (PM #5)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      return {
        ok: true,
        body: JSON.stringify(
          receiptFor(request.signed, request.governedBody, {
            receivedBodyHash: sha256Hex('{"subject":"OTHER"}'),
          }),
        ),
      };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.context?.['reason']).toBe('RECEIPT_BODY_HASH_MISMATCH');
  });

  it('maps a REJECTED receipt to a terminal failure (PM #6)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind !== 'invoke') return { ok: true, body: '{}' };
      return {
        ok: true,
        body: JSON.stringify(
          receiptFor(request.signed, request.governedBody, {
            status: 'REJECTED',
            accepted: false,
            reasonCode: 'POLICY_DENIED',
          }),
        ),
      };
    };
    const result = await transportWith(invoker).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('POLICY_DENIED');
      expect(result.retryable).toBe(false);
      expect(result.error.context?.['disposition']).toBe('TERMINAL');
      expect(result.error.context?.['receiptStatus']).toBe('REJECTED');
    }
  });

  it('treats an ACCEPTED receipt as acceptance, not completed execution (PM #6)', async () => {
    const result = await transportWith(acceptingInvoker()).forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // The body is the raw signed receipt (an acknowledgement), never a
      // compliance verdict or completed-execution result.
      const parsed = JSON.parse(result.body) as { status: string; accepted: boolean };
      expect(parsed.status).toBe('ACCEPTED');
      expect(parsed.accepted).toBe(true);
    }
  });

  it('health() probes health + readiness and validates version/kill-switch (PM #8)', async () => {
    const kinds: string[] = [];
    const invoker: CoreServiceInvoker = async (request) => {
      kinds.push(request.kind);
      if (request.kind === 'health') {
        return {
          ok: true,
          body: JSON.stringify({
            status: 'AVAILABLE',
            contractVersion: '1.0.0',
            killSwitchEngaged: false,
            checkedAt: String(NOW),
          }),
        };
      }
      return {
        ok: true,
        body: JSON.stringify({ status: 'READY', contractVersion: '1.0.0', checkedAt: String(NOW) }),
      };
    };
    const transport = transportWith(invoker);
    const health = await transport.health();
    expect(health.status).toBe('AVAILABLE');
    expect(health.contractVersion).toBe('1.0.0');
    expect(health.killSwitchEngaged).toBe(false);
    expect(kinds).toEqual(['health', 'readiness']);
  });

  it('health() reports UNAVAILABLE when the contract version mismatches (PM #8)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind === 'health') {
        return {
          ok: true,
          body: JSON.stringify({
            status: 'AVAILABLE',
            contractVersion: '2.0.0',
            checkedAt: String(NOW),
          }),
        };
      }
      return {
        ok: true,
        body: JSON.stringify({ status: 'READY', contractVersion: '2.0.0', checkedAt: String(NOW) }),
      };
    };
    const health = await transportWith(invoker).health();
    expect(health.status).toBe('UNAVAILABLE');
    expect(health.contractVersion).toBeNull();
  });

  it('health() reports UNAVAILABLE when readiness is NOT_READY (PM #8)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind === 'health') {
        return {
          ok: true,
          body: JSON.stringify({
            status: 'AVAILABLE',
            contractVersion: '1.0.0',
            checkedAt: String(NOW),
          }),
        };
      }
      return {
        ok: true,
        body: JSON.stringify({
          status: 'NOT_READY',
          contractVersion: '1.0.0',
          checkedAt: String(NOW),
        }),
      };
    };
    const health = await transportWith(invoker).health();
    expect(health.status).toBe('UNAVAILABLE');
  });

  it('health() propagates killSwitchEngaged from health/readiness (PM #8)', async () => {
    const invoker: CoreServiceInvoker = async (request) => {
      if (request.kind === 'health') {
        return {
          ok: true,
          body: JSON.stringify({
            status: 'AVAILABLE',
            contractVersion: '1.0.0',
            killSwitchEngaged: true,
            checkedAt: String(NOW),
          }),
        };
      }
      return {
        ok: true,
        body: JSON.stringify({ status: 'READY', contractVersion: '1.0.0', checkedAt: String(NOW) }),
      };
    };
    const health = await transportWith(invoker).health();
    expect(health.killSwitchEngaged).toBe(true);
  });

  it('health() reports UNAVAILABLE on a malformed probe body (PM #8)', async () => {
    const invoker: CoreServiceInvoker = async () => ({ ok: true, body: 'not-json' });
    const health = await transportWith(invoker).health();
    expect(health.status).toBe('UNAVAILABLE');
  });

  it('fails closed at construction when the endpoint is unconfirmed', () => {
    expect(() =>
      createCoreServiceTransport({
        endpoint: confirmedContract({ confirmed: false }),
        invoker: vi.fn(async () => ({ ok: true as const, body: '{}' })),
        declaredContract: DECLARED_CONTRACT,
        entrypoints: ENTRYPOINTS,
        receiptVerification: RECEIPT_VERIFICATION,
      }),
    ).toThrowError(CoreEndpointContractError);
  });

  it('fails closed at construction when receipt verification material is missing', () => {
    expect(() =>
      createCoreServiceTransport({
        endpoint: confirmedContract(),
        invoker: vi.fn(async () => ({ ok: true as const, body: '{}' })),
        declaredContract: DECLARED_CONTRACT,
        entrypoints: ENTRYPOINTS,
        receiptVerification: { expectedIssuer: '', secret: '' },
      }),
    ).toThrowError(CoreEndpointContractError);
  });
});

describe('createCoreServiceTransport — PM #1 trusted configuration binding', () => {
  function expectContractError(fn: () => unknown, code: string): void {
    try {
      fn();
    } catch (err) {
      expect((err as CoreEndpointContractError).code).toBe(code);
      return;
    }
    throw new Error(`expected CoreEndpointContractError ${code}`);
  }

  const baseConfig = (): CoreServiceTransportConfig => ({
    endpoint: confirmedContract(),
    invoker: vi.fn(async () => ({ ok: true as const, body: '{}' })),
    declaredContract: DECLARED_CONTRACT,
    entrypoints: ENTRYPOINTS,
    receiptVerification: RECEIPT_VERIFICATION,
    now: () => NOW,
  });

  it('requires the authoritative declared contract (trusted config, not caller assertion)', () => {
    const config = baseConfig();
    const { declaredContract: _omit, ...withoutDeclared } = config;
    expectContractError(
      () => createCoreServiceTransport(withoutDeclared as CoreServiceTransportConfig),
      'CORE_DECLARED_CONTRACT_MISSING',
    );
  });

  it('rejects an endpoint contractVersion that does not match the declared contract', () => {
    expectContractError(
      () =>
        createCoreServiceTransport({
          ...baseConfig(),
          endpoint: confirmedContract({ contractVersion: '2.0.0' }),
        }),
      'CORE_CONTRACT_VERSION_UNSUPPORTED',
    );
  });

  it('rejects an endpoint apiVersion not declared in supportedApiVersions', () => {
    expectContractError(
      () =>
        createCoreServiceTransport({
          ...baseConfig(),
          endpoint: confirmedContract({ apiVersion: 'v2' }),
        }),
      'CORE_API_VERSION_UNSUPPORTED',
    );
  });

  it('rejects a substituted invoker entrypoint (permitted entrypoints enforced)', () => {
    expectContractError(
      () =>
        createCoreServiceTransport({
          ...baseConfig(),
          entrypoints: { ...ENTRYPOINTS, invoke: 'service.someOtherFunction' },
        }),
      'CORE_ENTRYPOINT_NOT_PERMITTED',
    );
  });

  it('requires https for a non-DEVELOPMENT endpoint', () => {
    expectContractError(
      () =>
        createCoreServiceTransport({
          ...baseConfig(),
          endpoint: confirmedContract({
            environment: 'PRODUCTION',
            baseUrl: 'http://core-prod.example.invalid',
          }),
        }),
      'CORE_ENDPOINT_TLS_REQUIRED',
    );
  });

  it('rejects an out-of-bounds timeoutMs', () => {
    for (const timeoutMs of [10, 120_000, Number.NaN]) {
      expectContractError(
        () => createCoreServiceTransport({ ...baseConfig(), timeoutMs }),
        'CORE_TIMEOUT_INVALID',
      );
    }
  });

  it('maps a wire apiVersion (1.1.0) to the declared Core apiVersion (v1) and forwards', async () => {
    const calls: CoreInvocationRequest[] = [];
    const transport = transportWith(acceptingInvoker(calls));
    const signed = { ...envelope(), apiVersion: '1.1.0' };
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('fails closed on a wire apiVersion with no declared mapping', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWith(invoker);
    const signed = { ...envelope(), apiVersion: '9.9.9' };
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('UNSUPPORTED_VERSION');
      expect(result.disposition).toBe('TERMINAL');
    }
    expect(invoker).not.toHaveBeenCalled();
  });
});

describe('createCoreServiceTransport — PM #2 explicit disposition preservation', () => {
  it('exposes disposition and correlationId at the top level of TransportResult', async () => {
    const invoker = vi.fn(async () => {
      throw new Error('socket hang up');
    });
    const transport = transportWith(invoker);
    const signed = envelope();
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.correlationId).toBe(signed.correlationId);
      expect(result.retryable).toBe(false);
      expect(result.error.context?.['idempotencyKey']).toBe(signed.idempotencyKey);
      expect(result.error.context?.['correlationId']).toBe(signed.correlationId);
    }
  });

  it('quarantines an accepted-then-timeout outcome: AMBIGUOUS, single dispatch, correlation preserved', async () => {
    // The invoker accepts the request but answers after the transport timeout.
    let dispatches = 0;
    const invoker: CoreServiceInvoker = (request) => {
      dispatches += 1;
      const accepted = JSON.stringify(receiptFor(request.signed, request.governedBody));
      return new Promise((resolve) => {
        setTimeout(() => resolve({ ok: true, body: accepted }), 250);
      });
    };
    const transport = createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      declaredContract: DECLARED_CONTRACT,
      entrypoints: ENTRYPOINTS,
      receiptVerification: RECEIPT_VERIFICATION,
      timeoutMs: 100,
      now: () => NOW,
    });
    const signed = envelope();
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('CORE_TIMEOUT');
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.retryable).toBe(false);
      expect(result.correlationId).toBe(signed.correlationId);
      expect(result.error.context?.['idempotencyKey']).toBe(signed.idempotencyKey);
    }
    // Exactly one dispatch: the transport never re-sends an ambiguous request.
    expect(dispatches).toBe(1);
  });

  it('quarantines a reset after acceptance: AMBIGUOUS, no duplicate dispatch', async () => {
    let dispatches = 0;
    const invoker: CoreServiceInvoker = async () => {
      dispatches += 1;
      throw new Error('ECONNRESET');
    };
    const transport = transportWith(invoker);
    const signed = envelope();
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.retryable).toBe(false);
      expect(result.correlationId).toBe(signed.correlationId);
      expect(result.error.context?.['idempotencyKey']).toBe(signed.idempotencyKey);
    }
    expect(dispatches).toBe(1);
  });

  it('quarantines a 5xx after acceptance: AMBIGUOUS, never blind-retry', async () => {
    const invoker = vi.fn(async () => ({
      ok: false as const,
      code: 'DEPENDENCY_UNAVAILABLE',
      httpStatus: 500,
    }));
    const transport = transportWith(invoker);
    const result = await transport.forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.retryable).toBe(false);
      expect(result.error.context?.['httpStatus']).toBe(500);
    }
  });

  it('preserves HELD for a governance hold (INTEGRATION_INACTIVE)', async () => {
    const invoker = vi.fn(async () => ({
      ok: false as const,
      code: 'INTEGRATION_INACTIVE',
      httpStatus: 403,
    }));
    const transport = transportWith(invoker);
    const result = await transport.forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('INTEGRATION_INACTIVE');
      expect(result.disposition).toBe('HELD');
      expect(result.retryable).toBe(false);
    }
  });

  it('collapses an unknown failure code to a bounded INTERNAL_FAILURE (no untrusted text)', async () => {
    const invoker = vi.fn(async () => ({
      ok: false as const,
      code: 'SOME_UNTRUSTED_UPSTREAM_TEXT <script>',
      httpStatus: 502,
    }));
    const transport = transportWith(invoker);
    const result = await transport.forward(envelope(), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('INTERNAL_FAILURE');
      expect(result.error.message).not.toContain('SOME_UNTRUSTED');
      expect(result.error.message).not.toContain('<script>');
      expect(result.error.context?.['unknownCode']).toBe(true);
      expect(result.disposition).toBe('AMBIGUOUS');
    }
  });
});

describe('createCoreServiceTransport — PM #3 health freshness and unknown states', () => {
  function healthInvoker(
    healthBody: Record<string, unknown>,
    readinessBody: Record<string, unknown> = {
      status: 'READY',
      contractVersion: '1.0.0',
      checkedAt: String(NOW),
    },
  ): CoreServiceInvoker {
    return async (request) =>
      request.kind === 'health'
        ? { ok: true, body: JSON.stringify(healthBody) }
        : { ok: true, body: JSON.stringify(readinessBody) };
  }

  it('reports UNAVAILABLE when the health observation has no timestamp', async () => {
    const transport = transportWith(
      healthInvoker({ status: 'AVAILABLE', contractVersion: '1.0.0' }),
    );
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
    expect(health.contractVersion).toBeNull();
  });

  it('reports UNAVAILABLE when the health observation is stale', async () => {
    const stale = NOW - 10 * 60 * 1000;
    const transport = transportWith(
      healthInvoker({
        status: 'AVAILABLE',
        contractVersion: '1.0.0',
        checkedAt: String(stale),
      }),
    );
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
  });

  it('reports UNAVAILABLE when the health observation is future-dated beyond skew', async () => {
    const future = NOW + 5 * 60 * 1000;
    const transport = transportWith(
      healthInvoker({
        status: 'AVAILABLE',
        contractVersion: '1.0.0',
        checkedAt: String(future),
      }),
    );
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
  });

  it('reports UNAVAILABLE when the kill switch is engaged', async () => {
    const transport = transportWith(
      healthInvoker({
        status: 'AVAILABLE',
        contractVersion: '1.0.0',
        killSwitchEngaged: true,
        checkedAt: String(NOW),
      }),
    );
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
    expect(health.killSwitchEngaged).toBe(true);
  });

  it('keeps an unknown health status unknown (never AVAILABLE)', async () => {
    const transport = transportWith(
      healthInvoker({
        status: 'MYSTERY_STATE',
        contractVersion: '1.0.0',
        checkedAt: String(NOW),
      }),
    );
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
  });

  it('reports DEGRADED when the readiness observation is stale', async () => {
    const stale = NOW - 10 * 60 * 1000;
    const transport = transportWith(
      healthInvoker(
        { status: 'AVAILABLE', contractVersion: '1.0.0', checkedAt: String(NOW) },
        { status: 'READY', contractVersion: '1.0.0', checkedAt: String(stale) },
      ),
    );
    const health = await transport.health();
    expect(health.status).toBe('DEGRADED');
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
      expect(result.error.context?.['disposition']).toBe('TERMINAL');
    }
    const health = await transport.health();
    expect(health.status).toBe('UNAVAILABLE');
    expect(health.killSwitchEngaged).toBe(true);
  });
});

describe('PM follow-up — originating identity vs Hub-to-Core principal', () => {
  const BINDINGS = [
    { serviceIdentityId: 'svc-product-alpha', tenantIds: ['SYNTH-TENANT-A', 'SYNTH-TENANT-B'] },
    { serviceIdentityId: 'svc-product-beta', tenantIds: ['SYNTH-TENANT-C'] },
  ];

  function transportWithBindings(
    invoker: CoreServiceInvoker,
    bindings: typeof BINDINGS | undefined,
  ) {
    return createCoreServiceTransport({
      endpoint: confirmedContract(),
      invoker,
      declaredContract: DECLARED_CONTRACT,
      entrypoints: ENTRYPOINTS,
      receiptVerification: RECEIPT_VERIFICATION,
      now: () => NOW,
      ...(bindings !== undefined ? { approvedOriginatingIdentities: bindings } : {}),
    });
  }

  it('relays multiple approved originating products/tenants while presenting the Hub principal to Core', async () => {
    const calls: CoreInvocationRequest[] = [];
    const transport = transportWithBindings(acceptingInvoker(calls), BINDINGS);

    const alpha = await transport.forward(envelope('svc-product-alpha'), GOVERNED_BODY);
    const beta = await transport.forward(
      envelope('svc-product-beta', 'DEVELOPMENT', 'SYNTH-TENANT-C'),
      GOVERNED_BODY,
    );

    expect(alpha.ok).toBe(true);
    expect(beta.ok).toBe(true);
    expect(calls).toHaveLength(2);

    // The Core always sees the Hub's own authenticated principal ...
    expect(calls[0]?.serviceIdentityId).toBe('svc-arma-api-hub-dev');
    expect(calls[1]?.serviceIdentityId).toBe('svc-arma-api-hub-dev');
    // ... never the originating identity, which is carried separately for audit.
    expect(calls[0]?.originatingServiceIdentityId).toBe('svc-product-alpha');
    expect(calls[0]?.tenantId).toBe('SYNTH-TENANT-A');
    expect(calls[1]?.originatingServiceIdentityId).toBe('svc-product-beta');
    expect(calls[1]?.tenantId).toBe('SYNTH-TENANT-C');
  });

  it('rejects an unapproved originating identity without calling the Core', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWithBindings(invoker, BINDINGS);
    const result = await transport.forward(envelope('svc-rogue-product'), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('AUTHENTICATION_FAILED');
      expect(result.error.context?.['disposition']).toBe('TERMINAL');
    }
    expect(invoker).not.toHaveBeenCalled();
  });

  it('rejects an approved identity acting for an unapproved tenant without calling the Core', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWithBindings(invoker, BINDINGS);
    // alpha is approved for A/B, not C.
    const result = await transport.forward(
      envelope('svc-product-alpha', 'DEVELOPMENT', 'SYNTH-TENANT-C'),
      GOVERNED_BODY,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.error).toBe('TENANT_DENIED');
      expect(result.error.context?.['disposition']).toBe('TERMINAL');
    }
    expect(invoker).not.toHaveBeenCalled();
  });

  it('rejects malformed approved-originating binding configuration at construction', () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const bad: Array<readonly { serviceIdentityId: string; tenantIds: readonly string[] }[]> = [
      [],
      [{ serviceIdentityId: '   ', tenantIds: ['SYNTH-TENANT-A'] }],
      [{ serviceIdentityId: 'svc-product-alpha', tenantIds: [] }],
      [{ serviceIdentityId: 'svc-product-alpha', tenantIds: ['  '] }],
    ];
    for (const bindings of bad) {
      try {
        transportWithBindings(invoker, bindings);
        throw new Error('expected CORE_ORIGINATING_BINDING_INVALID');
      } catch (err) {
        expect((err as CoreEndpointContractError).code).toBe('CORE_ORIGINATING_BINDING_INVALID');
      }
    }
  });

  it('keeps single-identity mode fail-closed when no bindings are configured', async () => {
    const invoker = vi.fn(async () => ({ ok: true as const, body: '{}' }));
    const transport = transportWithBindings(invoker, undefined);
    const result = await transport.forward(envelope('svc-product-alpha'), GOVERNED_BODY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBe('AUTHENTICATION_FAILED');
    expect(invoker).not.toHaveBeenCalled();
  });
});
