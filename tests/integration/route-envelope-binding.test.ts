// Phase 8 PM HOLD — Section 2: complete route <-> signed-envelope binding.
//
// The governed dispatcher forwards a signed envelope to the Compliance Core ONLY
// after the routing gate returns an explicit ALLOW. The ALLOW carries a resolved
// `route` (the trusted routing authority's view of the request). Defense in
// depth requires that the forwarded envelope is tied to that trusted route on
// EVERY authority-bearing field, so two independently caller-supplied values can
// never disagree and slip through.
//
// The bound fields are:
//
//   route.productId          == signed.productId
//   route.tenantId           == signed.tenantId
//   route.environment        == signed.environment
//   route.hubRoutingIdentity == signed.serviceIdentityId
//   route.apiVersion         == signed.apiVersion
//   route.operation          == signed.action
//
// This suite drives the REAL dispatcher with a permissive (compromised) gate and
// a spy transport, and proves that a mismatch on ANY ONE of those fields fails
// closed with ROUTE_ENVELOPE_MISMATCH (TERMINAL) and NEVER reaches the transport.
//
// It also proves authority binding: route.scope and route.contractVersion have
// no signed-envelope counterpart, and signed.resourceType/resourceId have no
// routing counterpart. They are bound via the trusted contract registries
// (bindAuthority) so authorization for one scope/contract cannot dispatch a
// different operation or resource.
//
// Evidence class: IN-PROCESS (pure dispatcher + spy transport).

import { describe, expect, it } from 'vitest';
import {
  buildGovernedEnvelope,
  createGovernedDispatcher,
  type ComplianceCoreTransport,
  type GovernedRequest,
  type RoutingDecision,
  type RoutingGateRequest,
  type RoutingRoute,
  type TransportResult,
} from '@arma/compliance-core-client';

const NOW = 1_700_000_000_000;
const PRODUCT = 'arma-system-360';
const TENANT = 'SYNTH-TENANT-A';
const ENV = 'PRODUCTION';
const ROUTING_IDENTITY = 'arma-system-360';
const API_VERSION = '1.1.0';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';
const CONTRACT_VERSION = '1.0.0';
const CRED_REF = 'key-arma-0001';
const SECRET = 'synthetic-binding-secret';

/** The trusted route the gate resolves (the authority's view). */
function trustedRoute(over: Partial<RoutingRoute> = {}): RoutingRoute {
  return {
    productId: PRODUCT,
    tenantId: TENANT,
    environment: ENV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    operation: OP,
    scope: SCOPE,
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
    credentialReference: CRED_REF,
    ...over,
  };
}

/** A gate that always ALLOWs with the trusted route (models a compromised gate). */
function permissiveGate(route: RoutingRoute = trustedRoute()) {
  return async (_request: RoutingGateRequest): Promise<RoutingDecision> => ({
    allowed: true,
    route,
  });
}

function signedEnvelope(
  over: Partial<Parameters<typeof buildGovernedEnvelope>[0]> = {},
): GovernedRequest {
  return buildGovernedEnvelope({
    apiVersion: API_VERSION,
    tenantId: TENANT,
    serviceIdentityId: ROUTING_IDENTITY,
    productId: PRODUCT,
    environment: ENV,
    action: OP,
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

function spyTransport(
  result: TransportResult = { ok: true, body: '{"accepted":true}', correlationId: 'corr-0000001' },
): { transport: ComplianceCoreTransport; calls: GovernedRequest[] } {
  const calls: GovernedRequest[] = [];
  return {
    calls,
    transport: {
      forward: async (signed: GovernedRequest): Promise<TransportResult> => {
        calls.push(signed);
        return result;
      },
      health: async () => ({
        status: 'AVAILABLE',
        killSwitchEngaged: false,
        contractVersion: '1.0.0',
      }),
    },
  };
}

function request(): RoutingGateRequest {
  return {
    productId: PRODUCT,
    tenantId: TENANT,
    environment: ENV,
    hubRoutingIdentity: ROUTING_IDENTITY,
    operation: OP,
    scope: SCOPE,
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
  };
}

async function dispatch(
  signed: GovernedRequest,
  route: RoutingRoute = trustedRoute(),
): Promise<{
  result: Awaited<ReturnType<ReturnType<typeof createGovernedDispatcher>['dispatch']>>;
  calls: GovernedRequest[];
}> {
  const { transport, calls } = spyTransport();
  const dispatcher = createGovernedDispatcher({ gate: permissiveGate(route), transport });
  const result = await dispatcher.dispatch({ request: request(), signed, governedBody: '{}' });
  return { result, calls };
}

describe('route <-> envelope binding — control', () => {
  it('a fully-matching envelope is forwarded exactly once', async () => {
    const { result, calls } = await dispatch(signedEnvelope());
    expect(result.dispatched).toBe(true);
    expect(calls).toHaveLength(1);
  });
});

describe('route <-> envelope binding — every bound field is enforced', () => {
  it('productId mismatch fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(signedEnvelope({ productId: 'other-product' }));
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('tenantId mismatch fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(signedEnvelope({ tenantId: 'SYNTH-TENANT-B' }));
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('environment mismatch fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(signedEnvelope({ environment: 'DEVELOPMENT' }));
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('hubRoutingIdentity <-> serviceIdentityId mismatch fails closed (TERMINAL)', async () => {
    const { result, calls } = await dispatch(
      signedEnvelope({ serviceIdentityId: 'some-other-identity' }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('apiVersion mismatch fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(signedEnvelope({ apiVersion: '1.0.0' }));
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('operation <-> action mismatch fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(
      signedEnvelope({ action: 'compliance.controls.read' }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('the mismatch check is symmetric: the route (not the envelope) is the authority', async () => {
    // The gate resolves a route for tenant B while the envelope is signed for
    // tenant A. The envelope is NOT silently rewritten to match the route; the
    // disagreement fails closed.
    const { result, calls } = await dispatch(
      signedEnvelope({ tenantId: TENANT }),
      trustedRoute({ tenantId: 'SYNTH-TENANT-B' }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('ROUTE_ENVELOPE_MISMATCH');
    expect(calls).toHaveLength(0);
  });
});

describe('route <-> envelope binding — authority binding (scope/contract/resource)', () => {
  // route.scope and route.contractVersion have no signed-envelope counterpart;
  // signed.resourceType/resourceId have no routing counterpart. They are bound
  // via the trusted contract registries (bindAuthority) so a caller cannot
  // obtain authorization for one scope/contract and dispatch a different
  // operation or resource. Every disagreement fails closed (TERMINAL) and is
  // never forwarded.
  it('an unsupported contractVersion fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(
      signedEnvelope(),
      trustedRoute({ contractVersion: '9.9.9' }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('UNSUPPORTED_VERSION');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('a scope not mapped to a Core scope fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(
      signedEnvelope(),
      trustedRoute({ scope: 'compliance.read.extended' }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('SCOPE_DENIED');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('a scope that does not grant the operation required Core scope fails closed (TERMINAL)', async () => {
    // telemetry.write maps to audit:write, which does not satisfy the
    // runtime:read required by compliance.applicability.read. Authorization for
    // one scope cannot be used to dispatch a different operation.
    const { result, calls } = await dispatch(
      signedEnvelope(),
      trustedRoute({ scope: 'telemetry.write' }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('SCOPE_DENIED');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('an unknown governed action fails closed (TERMINAL) and is never forwarded', async () => {
    // Both route.operation and signed.action agree on an operation that is not
    // in the governed-actions registry; the route<->envelope check passes but
    // authority binding refuses it.
    const unknownOp = 'compliance.secret.exfiltrate';
    const { result, calls } = await dispatch(
      signedEnvelope({ action: unknownOp }),
      trustedRoute({ operation: unknownOp }),
    );
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('UNKNOWN_OPERATION');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('a resourceType not allowed for the governed action fails closed (TERMINAL)', async () => {
    const { result, calls } = await dispatch(signedEnvelope({ resourceType: 'evidenceRecord' }));
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('RESOURCE_TYPE_MISMATCH');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('an empty resourceId fails closed (TERMINAL) and is never forwarded', async () => {
    const { result, calls } = await dispatch(signedEnvelope({ resourceId: '   ' }));
    expect(result.dispatched).toBe(false);
    if (result.dispatched) throw new Error('unreachable');
    expect(result.code).toBe('VALIDATION_FAILED');
    expect(result.disposition).toBe('TERMINAL');
    expect(calls).toHaveLength(0);
  });

  it('a fully-bound route + envelope still forwards exactly once', async () => {
    const { result, calls } = await dispatch(signedEnvelope());
    expect(result.dispatched).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
