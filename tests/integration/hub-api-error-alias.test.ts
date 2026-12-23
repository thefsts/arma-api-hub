// Phase 9 · Chat 2 — Chat 6 admission/policy reconciliation.
//
// Proves the ARMA API Hub runtime error codes and the Chat 6 admission/policy
// codes (credential-service binding, tenant-required validation, signature key
// binding, replay denial) are normalised onto the closed SDK denial vocabulary
// before mapping, that the normalisation never expands the bounded vocabulary,
// and that unknown codes still FAIL CLOSED. HELD, AMBIGUOUS, TERMINAL and
// CLEAN_RETRYABLE remain distinct.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildSignedReceipt,
  sha256Hex,
  type GovernedRequest,
  type ReceiptVerificationConfig,
} from '@arma/compliance-core-client';
import {
  CORE_DENIAL_CODES,
  DENIAL_MAPPING,
  HUB_API_ERROR_ALIASES,
  HUB_DENIAL_CODES,
  createHttpHubTransport,
  mapCoreDenial,
  normalizeHubErrorCode,
  type FetchLikeResponse,
  type HubEndpointContract,
} from '@fsts/governed-product-client';

interface AliasContract {
  readonly aliases: Readonly<Record<string, string>>;
  readonly counts: { readonly aliases: number };
  readonly failClosedDefault: { readonly code: string; readonly disposition: string };
}

const CONTRACT = JSON.parse(
  readFileSync('contracts/governed-product/hub-api-error-alias.json', 'utf8'),
) as AliasContract;

const CANONICAL = new Set<string>([...CORE_DENIAL_CODES, ...HUB_DENIAL_CODES]);

const NOW = 1_800_000_000_000;
const RECEIPT_SECRET = 'synthetic-hub-receipt-secret';
const RECEIPT_VERIFICATION: ReceiptVerificationConfig = {
  expectedIssuer: 'arma-api-hub',
  secret: RECEIPT_SECRET,
  expectedKeyId: 'hub-key-0001',
  now: () => NOW,
};

function contract(): HubEndpointContract {
  return {
    confirmed: true,
    baseUrl: 'https://hub-development.example.invalid',
    invokePath: '/owner-confirmed/governed',
    healthPath: '/owner-confirmed/health',
    environment: 'DEVELOPMENT',
    apiVersion: '1.0.0',
  };
}

function envelope(): GovernedRequest {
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
  };
}

function response(status: number, body: string): FetchLikeResponse {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

describe('hub-api-error-alias — contract/SDK drift guard', () => {
  it('the JSON artifact and the SDK alias table are identical', () => {
    expect(HUB_API_ERROR_ALIASES).toEqual(CONTRACT.aliases);
    expect(Object.keys(CONTRACT.aliases).length).toBe(CONTRACT.counts.aliases);
  });

  it('every alias target is a canonical code with an explicit mapping', () => {
    for (const [alias, target] of Object.entries(CONTRACT.aliases)) {
      expect(CANONICAL.has(target), `${alias} -> ${target} must be canonical`).toBe(true);
      expect(DENIAL_MAPPING[target], `${target} must have a mapping`).toBeDefined();
    }
  });

  it('no alias shadows a canonical code', () => {
    for (const alias of Object.keys(CONTRACT.aliases)) {
      expect(CANONICAL.has(alias), `${alias} must not be canonical`).toBe(false);
    }
  });

  it('declares the fail-closed default', () => {
    expect(CONTRACT.failClosedDefault).toEqual({
      code: 'UPSTREAM_UNAVAILABLE',
      disposition: 'TERMINAL',
    });
  });
});

describe('normalizeHubErrorCode', () => {
  it('returns a canonical code unchanged', () => {
    for (const code of [...CORE_DENIAL_CODES, ...HUB_DENIAL_CODES]) {
      expect(normalizeHubErrorCode(code)).toBe(code);
    }
  });

  it('normalises every alias to its target', () => {
    for (const [alias, target] of Object.entries(CONTRACT.aliases)) {
      expect(normalizeHubErrorCode(alias)).toBe(target);
    }
  });

  it('fails closed (null) for an unknown code', () => {
    expect(normalizeHubErrorCode('TOTALLY_UNKNOWN_CODE')).toBeNull();
    expect(normalizeHubErrorCode('')).toBeNull();
  });

  it('covers every Hub-runtime and Chat 6 admission/policy code', () => {
    // Raw codes emitted by apps/api/src/app.ts (PR #10) and the Chat 6
    // admission / policy / auth packages (PR #19). Every one must normalise to
    // a canonical code (never null), so none silently falls back to status.
    const runtimeAndChat6Codes = [
      // runtime (PR #10)
      'CREDENTIAL_UNKNOWN',
      'SIGNATURE_ALGORITHM_UNSUPPORTED',
      'SIGNATURE_INPUT_INVALID',
      'SIGNATURE_TIMESTAMP_INVALID',
      'SIGNATURE_CLOCK_SKEW_EXCEEDED',
      'SIGNATURE_NONCE_INVALID',
      'SIGNATURE_BODY_HASH_INVALID',
      'SIGNATURE_SIGNATURE_MISMATCH',
      'ENVELOPE_INVALID',
      'ENVIRONMENT_MISMATCH',
      'INGRESS_NOT_CONFIGURED',
      'RECEIPT_SIGNING_NOT_CONFIGURED',
      // Chat 6 admission
      'AUDIENCE_MISMATCH',
      'BODY_HASH_MISMATCH',
      'CREDENTIAL_EXPIRED',
      'CREDENTIAL_REVOKED',
      'CREDENTIAL_SERVICE_MISMATCH',
      'NONCE_REPLAYED',
      'POLICY_DENIED',
      'SCHEMA_VERSION_UNSUPPORTED',
      'SIGNATURE_INVALID',
      'SIGNATURE_KEY_MISMATCH',
      // Chat 6 policy
      'CAPABILITY_DIRECTION_MISMATCH',
      'CAPABILITY_MISSING',
      'CLASSIFICATION_EXCEEDED',
      'DESTINATION_NOT_ALLOWED',
      'KILL_SWITCH_ENGAGED',
      'SERVICE_NOT_ACTIVE',
      'SERVICE_NOT_APPROVED',
      'SERVICE_UNKNOWN',
      'TENANT_MISMATCH',
      'TENANT_REQUIRED',
    ];
    for (const code of runtimeAndChat6Codes) {
      expect(normalizeHubErrorCode(code), `${code} must normalise`).not.toBeNull();
    }
  });
});

describe('Chat 6 reconciliation — dispositions stay distinct', () => {
  const cases: Array<[string, string, string, string]> = [
    // [hubCode, normalizedCode, boundedFailureCode, disposition]
    // credential-service binding
    ['CREDENTIAL_SERVICE_MISMATCH', 'AUTHENTICATION_FAILED', 'AUTHENTICATION_FAILED', 'TERMINAL'],
    // signature key binding
    ['SIGNATURE_KEY_MISMATCH', 'AUTHENTICATION_FAILED', 'AUTHENTICATION_FAILED', 'TERMINAL'],
    // tenant-required validation
    ['TENANT_REQUIRED', 'TENANT_DENIED', 'TENANT_DENIED', 'TERMINAL'],
    ['TENANT_MISMATCH', 'TENANT_DENIED', 'TENANT_DENIED', 'TERMINAL'],
    // replay denial
    ['NONCE_REPLAYED', 'REPLAY_DENIED', 'REPLAY_DENIED', 'TERMINAL'],
    // held states (distinct from TERMINAL)
    ['KILL_SWITCH_ENGAGED', 'ROLLOUT_BLOCKED', 'INTEGRATION_INACTIVE', 'HELD'],
    ['SERVICE_NOT_ACTIVE', 'ROLLOUT_BLOCKED', 'INTEGRATION_INACTIVE', 'HELD'],
    ['SERVICE_NOT_APPROVED', 'ROLLOUT_BLOCKED', 'INTEGRATION_INACTIVE', 'HELD'],
    // runtime / admission codes
    ['CREDENTIAL_UNKNOWN', 'AUTHENTICATION_FAILED', 'AUTHENTICATION_FAILED', 'TERMINAL'],
    ['CREDENTIAL_EXPIRED', 'CREDENTIAL_EXPIRED', 'CREDENTIAL_UNRESOLVED', 'TERMINAL'],
    ['ENVELOPE_INVALID', 'VALIDATION_FAILED', 'VALIDATION_FAILED', 'TERMINAL'],
    ['BODY_HASH_MISMATCH', 'INTEGRITY_FAILED', 'INTEGRITY_FAILED', 'TERMINAL'],
    ['SCHEMA_VERSION_UNSUPPORTED', 'UNSUPPORTED_VERSION', 'UNSUPPORTED_VERSION', 'TERMINAL'],
    ['POLICY_DENIED', 'AUTHORIZATION_DENIED', 'AUTHORIZATION_DENIED', 'TERMINAL'],
    ['ENVIRONMENT_MISMATCH', 'ENVIRONMENT_DENIED', 'ENVIRONMENT_DENIED', 'TERMINAL'],
    [
      'INGRESS_NOT_CONFIGURED',
      'DEPENDENCY_UNAVAILABLE',
      'DEPENDENCY_UNAVAILABLE',
      'CLEAN_RETRYABLE',
    ],
  ];

  it.each(cases)(
    '%s -> %s -> %s (%s)',
    (hubCode, expectedNormalized, expectedBounded, expectedDisposition) => {
      const normalized = normalizeHubErrorCode(hubCode);
      expect(normalized).toBe(expectedNormalized);
      const mapped = mapCoreDenial(normalized as string);
      expect(mapped.code).toBe(expectedBounded);
      expect(mapped.disposition).toBe(expectedDisposition);
      expect(mapped.cause).toBe(expectedNormalized);
    },
  );

  it('an unknown code still fails closed to UPSTREAM_UNAVAILABLE/TERMINAL', () => {
    expect(normalizeHubErrorCode('SOMETHING_NEW')).toBeNull();
    const mapped = mapCoreDenial('SOMETHING_NEW');
    expect(mapped.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(mapped.disposition).toBe('TERMINAL');
  });
});

describe('transport — Hub runtime error codes normalise from the response body', () => {
  it('maps a Chat 6 NONCE_REPLAYED body to REPLAY_DENIED/TERMINAL', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(401, '{"error":"NONCE_REPLAYED"}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('REPLAY_DENIED');
      expect(result.disposition).toBe('TERMINAL');
    }
  });

  it('maps a Chat 6 TENANT_REQUIRED body to TENANT_DENIED/TERMINAL', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(403, '{"error":"TENANT_REQUIRED"}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('TENANT_DENIED');
      expect(result.disposition).toBe('TERMINAL');
    }
  });

  it('maps a Chat 6 CREDENTIAL_SERVICE_MISMATCH body to AUTHENTICATION_FAILED', async () => {
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(401, '{"error":"CREDENTIAL_SERVICE_MISMATCH"}'),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(envelope(), '{}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('AUTHENTICATION_FAILED');
      expect(result.disposition).toBe('TERMINAL');
    }
  });

  it('still ignores an unknown code and falls back to the status-derived code', async () => {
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

  it('a 2xx accepted receipt still means acceptance, not completion', async () => {
    const env = envelope();
    const body = '{}';
    const receipt = buildSignedReceipt({
      receiptId: 'rcpt-00000001',
      subjectId: env.requestId,
      subjectType: 'SERVICE_REQUEST',
      status: 'ACCEPTED',
      accepted: true,
      receivedBodyHash: sha256Hex(body),
      acceptedAt: String(NOW),
      issuer: 'arma-api-hub',
      keyId: 'hub-key-0001',
      correlationId: env.correlationId,
      secret: RECEIPT_SECRET,
    });
    const transport = createHttpHubTransport({
      endpoint: contract(),
      fetchImpl: async () => response(200, JSON.stringify(receipt)),
      receiptVerification: RECEIPT_VERIFICATION,
    });
    const result = await transport.send(env, body);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receiptStatus).toBe('ACCEPTED');
    }
  });
});
