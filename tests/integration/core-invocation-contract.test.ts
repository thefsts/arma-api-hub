// Phase 9 Chat 1 / P0 — the Compliance Core INVOCATION CONTRACT (PM finding 2).
//
// The older boundary POSTed to an ASSUMED `${coreEndpoint}/v1/governed` path.
// The vendored Core service contract declares a CONVEX_SERVICE_FUNCTION
// surface — its entrypoints are `service.*` identifiers, not URLs — so that
// path was invented, not contracted.
//
// This suite proves the replacement:
//
//   1. an UNCONFIRMED invocation contract fails closed and PRESERVES the work
//      (HELD: never dead-lettered, no retry budget consumed, no egress);
//   2. a confirmed contract missing explicit paths fails closed (no default
//      path is ever assumed);
//   3. a confirmed contract missing receipt-verification material fails closed;
//   4. a confirmed contract dispatches to the CONFIRMED path only — never
//      `/v1/governed`;
//   5. a 2xx that is not a verifiable, request-bound signed receipt is
//      REJECTED (AMBIGUOUS), never treated as success;
//   6. an originating identity bound to one tenant cannot relay for another
//      (cross-tenant denial, TERMINAL, no egress);
//   7. structurally, the worker boundary source contains no assumed path.
//
// Evidence class: CONFIGURED DEVELOPMENT RUNTIME (injected fetch; the
// contract, the transport and the receipt verifier are the REAL modules).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  buildGovernedEnvelope,
  buildSignedReceipt,
  sha256Hex,
  type GovernedRequest,
  type TransportResult,
} from '@arma/compliance-core-client';
import {
  buildCoreTransport,
  type DevelopmentBoundaryDeps,
} from '../../apps/worker/src/boundary.js';

const NOW = 1_700_000_000_000;
const SECRET = 'test-signing-secret-0000000000000001';
const RECEIPT_SECRET = 'test-receipt-secret-0000000000000001';
const ISSUER = 'compliance-core';
const KEY_ID = 'core-receipt-key-0001';
const SERVICE_IDENTITY = 'arma-hub-development';
const CRED_REF = 'key-arma-0001';
const CORE_BASE = 'https://core-development.example.test';
const CONTRACT_DIR = fileURLToPath(
  new URL('../../contracts/compliance-core/core-handoff', import.meta.url),
);

const TENANT_A = 'SYNTH-TENANT-A';
const TENANT_B = 'SYNTH-TENANT-B';

function envelope(
  over: Partial<Parameters<typeof buildGovernedEnvelope>[0]> = {},
): GovernedRequest {
  return buildGovernedEnvelope({
    apiVersion: 'v1',
    tenantId: TENANT_A,
    serviceIdentityId: SERVICE_IDENTITY,
    productId: 'arma-system-360',
    environment: 'PRODUCTION',
    action: 'compliance.applicability.read',
    resourceType: 'applicabilityAssessment',
    resourceId: 'RES-1',
    timestamp: NOW,
    nonce: 'nonce-0123456789abcdef',
    requestId: 'req-00000001',
    correlationId: 'corr-0000001',
    idempotencyKey: 'idem-0000001',
    payload: { asOf: '2026-09-16' },
    secret: SECRET,
    ...over,
  });
}

const GOVERNED_BODY = JSON.stringify({ asOf: '2026-09-16' });

interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

function stubFetch(responder: (call: FetchCall) => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    const raw = init?.headers;
    if (raw !== undefined && !Array.isArray(raw) && !(raw instanceof Headers)) {
      for (const [k, v] of Object.entries(raw as Record<string, string>)) headers[k] = v;
    }
    const call: FetchCall = { url, method: init?.method ?? 'GET', headers };
    calls.push(call);
    return await responder(call);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function deps(over: Partial<DevelopmentBoundaryDeps> = {}): DevelopmentBoundaryDeps {
  return {
    routingGateUrl: 'https://hub.example.test',
    coreEndpoint: CORE_BASE,
    internalAuthToken: 'routing-gate-token-000000000001',
    serviceIdentity: SERVICE_IDENTITY,
    credentialReference: CRED_REF,
    credentialKeyId: CRED_REF,
    credentialAlgorithm: 'HMAC-SHA256',
    credentialSecret: SECRET,
    timeoutMs: 2_000,
    coreContract: {
      confirmed: true,
      surface: 'HTTP_GATEWAY',
      environment: 'PRODUCTION',
      baseUrl: CORE_BASE,
      invokePath: '/confirmed/invoke',
      healthPath: '/confirmed/health',
      readinessPath: '/confirmed/readiness',
      contractVersion: '1.0.0',
      apiVersion: 'v1',
      contractDir: CONTRACT_DIR,
      receiptIssuer: ISSUER,
      receiptSecret: RECEIPT_SECRET,
      receiptKeyId: KEY_ID,
    },
    ...over,
  };
}

function signedReceiptFor(signed: GovernedRequest): string {
  return JSON.stringify(
    buildSignedReceipt({
      receiptId: 'rcp-00000001',
      subjectId: signed.requestId,
      status: 'ACCEPTED',
      accepted: true,
      receivedBodyHash: sha256Hex(GOVERNED_BODY),
      acceptedAt: String(Date.now()),
      issuer: ISSUER,
      keyId: KEY_ID,
      correlationId: signed.correlationId,
      secret: RECEIPT_SECRET,
    }),
  );
}

describe('core invocation contract — fail closed and preserve work', () => {
  it('an UNCONFIRMED contract fails closed as HELD and never opens an egress', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse({ accepted: true }));
    const transport = buildCoreTransport(
      deps({
        fetchImpl,
        coreContract: {
          ...deps().coreContract,
          confirmed: false,
        },
      }),
      async () => ({ keyId: CRED_REF, algorithm: 'HMAC-SHA256', secret: SECRET }),
    );
    const result = (await transport.forward(envelope(), GOVERNED_BODY)) as Extract<
      TransportResult,
      { ok: false }
    >;
    expect(result.ok).toBe(false);
    expect(result.disposition).toBe('HELD');
    expect(result.error.error).toBe('CORE_ENDPOINT_UNCONFIRMED');
    expect(result.error.errorClass).toBe('UNAVAILABLE');
    // HELD is work-preserving: it is never a terminal dead-letter.
    expect(result.disposition).not.toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('a confirmed contract with no explicit invoke path fails closed (no default path)', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse({ accepted: true }));
    const base = deps();
    const transport = buildCoreTransport(
      deps({
        fetchImpl,
        coreContract: {
          confirmed: true,
          surface: 'HTTP_GATEWAY',
          environment: 'PRODUCTION',
          baseUrl: CORE_BASE,
          healthPath: '/confirmed/health',
          readinessPath: '/confirmed/readiness',
          contractVersion: '1.0.0',
          apiVersion: 'v1',
          contractDir: CONTRACT_DIR,
          receiptIssuer: ISSUER,
          receiptSecret: RECEIPT_SECRET,
          receiptKeyId: KEY_ID,
        },
      }),
      async () => ({ keyId: CRED_REF, algorithm: 'HMAC-SHA256', secret: SECRET }),
    );
    expect(base.coreContract.invokePath).toBe('/confirmed/invoke');
    const result = (await transport.forward(envelope(), GOVERNED_BODY)) as Extract<
      TransportResult,
      { ok: false }
    >;
    expect(result.ok).toBe(false);
    expect(result.disposition).toBe('HELD');
    expect(calls).toHaveLength(0);
  });

  it('a confirmed contract with no receipt verification material fails closed', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse({ accepted: true }));
    const transport = buildCoreTransport(
      deps({
        fetchImpl,
        coreContract: {
          ...deps().coreContract,
          receiptIssuer: undefined,
          receiptSecret: undefined,
        },
      }),
      async () => ({ keyId: CRED_REF, algorithm: 'HMAC-SHA256', secret: SECRET }),
    );
    const result = (await transport.forward(envelope(), GOVERNED_BODY)) as Extract<
      TransportResult,
      { ok: false }
    >;
    expect(result.ok).toBe(false);
    expect(result.disposition).toBe('HELD');
    expect(calls).toHaveLength(0);
  });

  it('a confirmed contract with an unreadable declared contract fails closed', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse({ accepted: true }));
    const transport = buildCoreTransport(
      deps({
        fetchImpl,
        coreContract: { ...deps().coreContract, contractDir: '/nonexistent/contract-dir' },
      }),
      async () => ({ keyId: CRED_REF, algorithm: 'HMAC-SHA256', secret: SECRET }),
    );
    const result = (await transport.forward(envelope(), GOVERNED_BODY)) as Extract<
      TransportResult,
      { ok: false }
    >;
    expect(result.ok).toBe(false);
    expect(result.disposition).toBe('HELD');
    expect(calls).toHaveLength(0);
  });
});

describe('core invocation contract — confirmed dispatch', () => {
  it('dispatches to the CONFIRMED path only, never to an assumed /v1/governed', async () => {
    const signed = envelope();
    const { fetchImpl, calls } = stubFetch(() =>
      jsonResponse(JSON.parse(signedReceiptFor(signed))),
    );
    const transport = buildCoreTransport(deps({ fetchImpl }), async (reference) => {
      expect(reference).toBe(CRED_REF);
      return { keyId: CRED_REF, algorithm: 'HMAC-SHA256', secret: SECRET };
    });
    const result = await transport.forward(signed, GOVERNED_BODY);
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${CORE_BASE}/confirmed/invoke`);
    expect(calls[0]?.url).not.toContain('/v1/governed');
    expect(calls[0]?.method).toBe('POST');
    // The Hub presents its OWN principal, and never transmits the secret.
    expect(calls[0]?.headers['x-arma-service-identity']).toBe(SERVICE_IDENTITY);
    expect(calls[0]?.headers['x-arma-credential-key-id']).toBe(CRED_REF);
    expect(calls[0]?.headers['x-arma-entrypoint']).toBe('service.invokeComplianceService');
    expect(JSON.stringify(calls[0]?.headers)).not.toContain(SECRET);
  });

  it('a 2xx that is NOT a verifiable signed receipt is rejected (AMBIGUOUS)', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse({ accepted: true }));
    const transport = buildCoreTransport(deps({ fetchImpl }), async () => ({
      keyId: CRED_REF,
      algorithm: 'HMAC-SHA256',
      secret: SECRET,
    }));
    const result = (await transport.forward(envelope(), GOVERNED_BODY)) as Extract<
      TransportResult,
      { ok: false }
    >;
    expect(calls).toHaveLength(1);
    expect(result.ok).toBe(false);
    expect(result.disposition).toBe('AMBIGUOUS');
  });

  it('a receipt bound to a different request is rejected (AMBIGUOUS)', async () => {
    const signed = envelope();
    const other = envelope({ requestId: 'req-00000002' });
    const { fetchImpl } = stubFetch(() => jsonResponse(JSON.parse(signedReceiptFor(other))));
    const transport = buildCoreTransport(deps({ fetchImpl }), async () => ({
      keyId: CRED_REF,
      algorithm: 'HMAC-SHA256',
      secret: SECRET,
    }));
    const result = (await transport.forward(signed, GOVERNED_BODY)) as Extract<
      TransportResult,
      { ok: false }
    >;
    expect(result.ok).toBe(false);
    expect(result.disposition).toBe('AMBIGUOUS');
  });

  it('a 429 from the Core is CLEAN_RETRYABLE; a 400 is TERMINAL; a 5xx is AMBIGUOUS', async () => {
    const signed = envelope();
    const cases: Array<[number, string]> = [
      [429, 'CLEAN_RETRYABLE'],
      [400, 'TERMINAL'],
      [503, 'AMBIGUOUS'],
    ];
    for (const [status, expected] of cases) {
      const { fetchImpl } = stubFetch(() => jsonResponse({ error: 'RATE_LIMITED' }, status));
      const transport = buildCoreTransport(deps({ fetchImpl }), async () => ({
        keyId: CRED_REF,
        algorithm: 'HMAC-SHA256',
        secret: SECRET,
      }));
      const result = (await transport.forward(signed, GOVERNED_BODY)) as Extract<
        TransportResult,
        { ok: false }
      >;
      expect(result.ok).toBe(false);
      expect(result.disposition).toBe(expected);
    }
  });

  it('an originating identity bound to one tenant cannot relay for another', async () => {
    const { fetchImpl, calls } = stubFetch(() => jsonResponse({ accepted: true }));
    const transport = buildCoreTransport(
      deps({
        fetchImpl,
        coreContract: {
          ...deps().coreContract,
          approvedOriginatingIdentities: [
            { serviceIdentityId: SERVICE_IDENTITY, tenantIds: [TENANT_A] },
          ],
        },
      }),
      async () => ({ keyId: CRED_REF, algorithm: 'HMAC-SHA256', secret: SECRET }),
    );
    const result = (await transport.forward(
      envelope({ tenantId: TENANT_B }),
      GOVERNED_BODY,
    )) as Extract<TransportResult, { ok: false }>;
    expect(result.ok).toBe(false);
    expect(result.error.error).toBe('TENANT_DENIED');
    expect(result.disposition).toBe('TERMINAL');
    // Denied BEFORE any byte reaches the Core.
    expect(calls).toHaveLength(0);
  });
});

describe('core invocation contract — structural', () => {
  it('the worker boundary source contains no assumed Core path', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const source = readFileSync(`${root}apps/worker/src/boundary.ts`, 'utf8');
    expect(source).not.toContain('/v1/governed');
    // The approved contract-backed transport is the only Core egress.
    expect(source).toContain('createCoreServiceTransport');
    // No literal direct transport call in the worker (structural invariant).
    expect(source).not.toMatch(/\.forward\s*\(/);
  });
});
