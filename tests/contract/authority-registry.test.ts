// Authority registry drift guard.
//
// `DEFAULT_AUTHORITY_REGISTRY` in @arma/compliance-core-client is a closed
// projection of the generated Core handoff registries. This test asserts the
// projection matches the JSON registries EXACTLY, so the two can never silently
// drift. If the generated registries change, this test fails until the
// projection is updated — the binding surface stays auditable.
//
// Evidence class: IN-PROCESS (pure registry projection + bindAuthority).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTHORITY_REGISTRY,
  bindAuthority,
  loadOperationRegistry,
  loadScopeRegistry,
  type GovernedRequest,
  type RoutingRoute,
} from '@arma/compliance-core-client';

const coreHandoffDir = fileURLToPath(
  new URL('../../contracts/compliance-core/core-handoff', import.meta.url),
);

interface ContractJson {
  readonly contractVersion: string;
}

function loadContract(): ContractJson {
  return JSON.parse(
    readFileSync(join(coreHandoffDir, 'registry/service/contract.json'), 'utf8'),
  ) as ContractJson;
}

/** Derive the expected governed-action table from the generated registry. */
function expectedActions() {
  const registry = loadOperationRegistry(coreHandoffDir);
  const byAction = new Map<string, { scopes: Set<string>; resourceTypes: Set<string> }>();
  for (const op of registry.operations) {
    if (op.governedAction === null) continue;
    const entry = byAction.get(op.governedAction) ?? {
      scopes: new Set<string>(),
      resourceTypes: new Set<string>(),
    };
    entry.scopes.add(op.requiredScope);
    entry.resourceTypes.add(op.resourceType);
    byAction.set(op.governedAction, entry);
  }
  return [...byAction.entries()]
    .map(([governedAction, entry]) => ({
      governedAction,
      requiredCoreScopes: [...entry.scopes].sort(),
      resourceTypes: [...entry.resourceTypes].sort(),
    }))
    .sort((a, b) => a.governedAction.localeCompare(b.governedAction));
}

describe('authority registry drift guard', () => {
  it('governed actions match the generated operation registry exactly', () => {
    const actual = [...DEFAULT_AUTHORITY_REGISTRY.actions]
      .map((entry) => ({
        governedAction: entry.governedAction,
        requiredCoreScopes: [...entry.requiredCoreScopes].sort(),
        resourceTypes: [...entry.resourceTypes].sort(),
      }))
      .sort((a, b) => a.governedAction.localeCompare(b.governedAction));
    expect(actual).toEqual(expectedActions());
  });

  it('hub scope -> Core scope map matches the generated scope registry exactly', () => {
    const scopeRegistry = loadScopeRegistry(coreHandoffDir);
    expect(DEFAULT_AUTHORITY_REGISTRY.hubScopeToCoreScopes).toEqual(
      scopeRegistry.hubScopeToCoreScopes,
    );
  });

  it('supported contract versions match the generated contract version', () => {
    const contract = loadContract();
    expect(DEFAULT_AUTHORITY_REGISTRY.supportedContractVersions).toEqual([
      contract.contractVersion,
    ]);
  });
});

function route(over: Partial<RoutingRoute> = {}): RoutingRoute {
  return {
    productId: 'arma-system-360',
    tenantId: 'SYNTH-TENANT-A',
    environment: 'PRODUCTION',
    hubRoutingIdentity: 'arma-system-360',
    operation: 'compliance.applicability.read',
    scope: 'compliance.read',
    contractVersion: '1.0.0',
    apiVersion: '1.1.0',
    credentialReference: 'key-arma-0001',
    ...over,
  };
}

function signed(over: Partial<GovernedRequest> = {}): GovernedRequest {
  return {
    apiVersion: '1.1.0',
    tenantId: 'SYNTH-TENANT-A',
    serviceIdentityId: 'arma-system-360',
    productId: 'arma-system-360',
    environment: 'PRODUCTION',
    action: 'compliance.applicability.read',
    resourceType: 'applicabilityAssessment',
    resourceId: 'RES-1',
    timestamp: 1_700_000_000_000,
    nonce: 'nonce-0123456789abcdef',
    requestId: 'req-00000001',
    correlationId: 'corr-0000001',
    idempotencyKey: 'idem-0000001',
    payloadHash: 'hash',
    signature: 'sig',
    ...over,
  };
}

describe('bindAuthority', () => {
  it('accepts a fully-bound route + envelope', () => {
    expect(bindAuthority(route(), signed())).toEqual({ ok: true });
  });

  it('denies an unsupported contract version (TERMINAL)', () => {
    expect(bindAuthority(route({ contractVersion: '9.9.9' }), signed())).toEqual({
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      disposition: 'TERMINAL',
    });
  });

  it('denies an unknown governed action (TERMINAL)', () => {
    const op = 'compliance.secret.exfiltrate';
    expect(bindAuthority(route({ operation: op }), signed({ action: op }))).toEqual({
      ok: false,
      code: 'UNKNOWN_OPERATION',
      disposition: 'TERMINAL',
    });
  });

  it('denies a resourceType not allowed for the governed action (TERMINAL)', () => {
    expect(bindAuthority(route(), signed({ resourceType: 'evidenceRecord' }))).toEqual({
      ok: false,
      code: 'RESOURCE_TYPE_MISMATCH',
      disposition: 'TERMINAL',
    });
  });

  it('denies an unmapped scope (TERMINAL)', () => {
    expect(bindAuthority(route({ scope: 'compliance.read.extended' }), signed())).toEqual({
      ok: false,
      code: 'SCOPE_DENIED',
      disposition: 'TERMINAL',
    });
  });

  it('denies a mapped scope that does not grant the required Core scope (TERMINAL)', () => {
    expect(bindAuthority(route({ scope: 'telemetry.write' }), signed())).toEqual({
      ok: false,
      code: 'SCOPE_DENIED',
      disposition: 'TERMINAL',
    });
  });

  it('denies an empty resourceId (TERMINAL)', () => {
    expect(bindAuthority(route(), signed({ resourceId: '   ' }))).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
      disposition: 'TERMINAL',
    });
  });
});
