// Registry preservation — the authoritative Compliance Core registry is
// preserved verbatim: 26 operations, 22 Core scopes, 8 Hub scopes, 11 governed
// actions. 19 operations are routable through the Hub scope vocabulary; the 7
// unmapped operations MUST stay unmapped (fail closed) and MUST NOT be
// activated.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  OPERATION_COUNT,
  ROUTABLE_OPERATION_COUNT,
  UNROUTABLE_OPERATION_COUNT,
  isRoutableOperation,
} from '@fsts/governed-product-client';

const CORE = 'contracts/compliance-core/core-handoff/registry/service';
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(CORE, path), 'utf8')) as T;

interface OperationEntry {
  readonly operationId: string;
  readonly kind: string;
  readonly requiredScope: string;
  readonly resourceType: string;
  readonly evidenceSensitive: boolean;
}

interface OperationRegistry {
  readonly counts: { readonly operations: number; readonly governedActions: number };
  readonly operations: readonly OperationEntry[];
  readonly governedActions: readonly {
    readonly action: string;
    readonly operations: readonly string[];
  }[];
}

interface ScopeRegistry {
  readonly counts: { readonly coreScopes: number; readonly hubScopes: number };
  readonly coreScopes: readonly string[];
  readonly hubScopeToCoreScopes: Record<string, readonly string[]>;
}

interface ServiceContract {
  readonly contractVersion: string;
  readonly supportedApiVersions: readonly string[];
  readonly defaultApiVersion: string;
  readonly wireToCoreVersion: Record<string, string>;
  readonly entrypoints: Record<string, string>;
  readonly counts: Record<string, number>;
}

interface OperationHubScope {
  readonly counts: {
    readonly operations: number;
    readonly routable: number;
    readonly unroutable: number;
  };
  readonly source: { readonly coreMainSha: string };
  readonly operations: Record<
    string,
    {
      readonly requiredCoreScope: string;
      readonly hubScopes: readonly string[];
      readonly kind: string;
      readonly resourceType: string;
      readonly evidenceSensitive: boolean;
    }
  >;
}

const operationRegistry = readJson<OperationRegistry>('operation-registry.json');
const scopeRegistry = readJson<ScopeRegistry>('scope-registry.json');
const serviceContract = readJson<ServiceContract>('contract.json');
const hubScope = JSON.parse(
  readFileSync('contracts/governed-product/operation-hub-scope.json', 'utf8'),
) as OperationHubScope;
const intake = JSON.parse(
  readFileSync('contracts/compliance-core/intake-manifest.json', 'utf8'),
) as { baselines: { complianceCore: { sha: string } } };

const UNROUTABLE = [
  'exception.request',
  'exception.decide',
  'remediation.create',
  'remediation.action.record',
  'remediation.close',
  'remediation.reopen',
  'readiness.snapshot.record',
];

describe('authoritative Core registry preservation', () => {
  it('preserves 26 operations and 11 governed actions', () => {
    expect(operationRegistry.counts.operations).toBe(26);
    expect(operationRegistry.operations.length).toBe(26);
    expect(operationRegistry.counts.governedActions).toBe(11);
    expect(operationRegistry.governedActions.length).toBe(11);
    expect(new Set(operationRegistry.operations.map((o) => o.operationId)).size).toBe(26);
  });

  it('preserves 22 Core scopes and 8 Hub scopes', () => {
    expect(scopeRegistry.counts.coreScopes).toBe(22);
    expect(scopeRegistry.coreScopes.length).toBe(22);
    expect(scopeRegistry.counts.hubScopes).toBe(8);
    expect(Object.keys(scopeRegistry.hubScopeToCoreScopes).length).toBe(8);
  });

  it('preserves the service contract entrypoints and version negotiation', () => {
    expect(serviceContract.contractVersion).toBe('1.0.0');
    expect(serviceContract.supportedApiVersions).toEqual(['v1']);
    expect(serviceContract.defaultApiVersion).toBe('v1');
    expect(serviceContract.wireToCoreVersion).toEqual({ '1.0.0': 'v1', '1.1.0': 'v1' });
    expect(Object.keys(serviceContract.entrypoints).sort()).toEqual([
      'contract',
      'describe',
      'health',
      'invoke',
      'readiness',
      'registerContracts',
    ]);
  });

  it('pins the derived operation binding to the vendored Core SHA', () => {
    expect(hubScope.source.coreMainSha).toBe(intake.baselines.complianceCore.sha);
  });

  it('preserves the 26 / 19 routable / 7 unroutable split', () => {
    expect(hubScope.counts).toEqual({ operations: 26, routable: 19, unroutable: 7 });
    expect(Object.keys(hubScope.operations).length).toBe(26);

    const routable = Object.entries(hubScope.operations).filter(([, v]) => v.hubScopes.length > 0);
    const unroutable = Object.entries(hubScope.operations).filter(
      ([, v]) => v.hubScopes.length === 0,
    );
    expect(routable.length).toBe(19);
    expect(unroutable.length).toBe(7);

    // The generated constants agree with the JSON projection.
    expect(OPERATION_COUNT).toBe(26);
    expect(ROUTABLE_OPERATION_COUNT).toBe(19);
    expect(UNROUTABLE_OPERATION_COUNT).toBe(7);
  });

  it('keeps the 7 unmapped operations unmapped and non-routable (fail closed)', () => {
    const unroutableIds = Object.entries(hubScope.operations)
      .filter(([, v]) => v.hubScopes.length === 0)
      .map(([id]) => id)
      .sort();
    expect(unroutableIds).toEqual([...UNROUTABLE].sort());

    for (const op of UNROUTABLE) {
      expect(isRoutableOperation(op), op).toBe(false);
      expect(hubScope.operations[op]?.hubScopes, op).toEqual([]);
    }
  });

  it('activates no operation that is not in the authoritative registry', () => {
    const registryIds = new Set(operationRegistry.operations.map((o) => o.operationId));
    const bindingIds = Object.keys(hubScope.operations);

    // Exact set equality: no extra operation, none dropped.
    expect(new Set(bindingIds)).toEqual(registryIds);

    for (const id of bindingIds) {
      if (isRoutableOperation(id)) {
        expect(registryIds.has(id), id).toBe(true);
      }
    }
  });

  it('binds every routable operation to a known Hub scope and the registry Core scope', () => {
    const hubScopes = new Set(Object.keys(scopeRegistry.hubScopeToCoreScopes));
    const coreScopes = new Set(scopeRegistry.coreScopes);

    for (const entry of operationRegistry.operations) {
      const projected = hubScope.operations[entry.operationId];
      expect(projected, entry.operationId).toBeDefined();
      expect(projected!.requiredCoreScope, entry.operationId).toBe(entry.requiredScope);
      expect(projected!.kind, entry.operationId).toBe(entry.kind);
      expect(projected!.resourceType, entry.operationId).toBe(entry.resourceType);
      expect(projected!.evidenceSensitive, entry.operationId).toBe(entry.evidenceSensitive);

      expect(coreScopes.has(entry.requiredScope), entry.operationId).toBe(true);

      for (const scope of projected!.hubScopes) {
        expect(hubScopes.has(scope), `${entry.operationId} -> ${scope}`).toBe(true);
        // The Hub scope must actually authorize the operation's Core scope.
        expect(
          scopeRegistry.hubScopeToCoreScopes[scope],
          `${entry.operationId} -> ${scope}`,
        ).toContain(entry.requiredScope);
      }
    }
  });
});
