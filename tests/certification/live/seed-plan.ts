// ARMA API Hub — live DEVELOPMENT E2E harness: synthetic seed plan (Chat 4).
//
// The harness does NOT seed the control plane itself. Seeding requires a
// verified HUMAN administrator identity (`convex/lib/authz.ts`
// `requireAuthorizationContext`), which the harness never holds. Instead the
// harness emits an ordered, reviewable seed plan with the exact mutation names
// and payloads; the operator executes it with an admin identity against the
// DEVELOPMENT deployment (see docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md).
//
// Every value is SYNTHETIC and DEVELOPMENT-scoped. A PRODUCTION onboarding row
// is never referenced or created.

import type { LiveConfig } from './config.js';

export const SYNTHETIC = {
  tenantId: 'SYNTH-TENANT-E2E-01',
  productId: 'arma-system-360',
  environment: 'DEVELOPMENT',
  hubRoutingIdentity: 'arma-system-360',
  allowedScope: 'compliance.read',
  allowedOperation: 'compliance.applicability.read',
  contractVersion: '1.0.0',
  connectorId: 'conn-synth-e2e-01',
  vendorId: 'vnd-synth-e2e-01',
  plan: 'synthetic-plan',
  currency: 'USD',
  onboardingId: 'onb-synth-e2e-01',
} as const;

export const LIFECYCLE_PATH = [
  'REVIEWED',
  'APPROVED',
  'PROVISIONED',
  'VERIFIED',
  'ACTIVE',
] as const;

export type SeedStepKind = 'mutation' | 'table';

export interface SeedStep {
  readonly id: string;
  readonly kind: SeedStepKind;
  /** `module:function` for a mutation, or the table name for a direct insert. */
  readonly target: string;
  readonly args: Record<string, unknown>;
  readonly note: string;
}

/**
 * The ordered synthetic seed plan for the DEVELOPMENT deployment. Steps that
 * create durable authorization bindings are `table` steps because the control
 * plane exposes no mutation for them (they are seeded directly, as the
 * certification fixtures do).
 */
export function buildSeedPlan(config: LiveConfig, gateServiceId: string): SeedStep[] {
  const steps: SeedStep[] = [];

  // 1. The human administrator who performs the privileged seeding. This
  //    binding is what makes `register` / `advanceState` / `createVersion`
  //    callable at all (they require admin authority for the environment and
  //    the Hub routing identity).
  steps.push({
    id: 'seed.admin-binding',
    kind: 'table',
    target: 'principalAuthorizations',
    args: {
      principalId: 'synth-e2e-admin',
      principalType: 'HUMAN',
      roles: ['admin'],
      global: false,
      systemIds: [],
      serviceIds: [SYNTHETIC.hubRoutingIdentity],
      tenantIds: [SYNTHETIC.tenantId],
      customerRefs: [],
      capabilities: [],
      environments: [SYNTHETIC.environment],
      state: 'ACTIVE',
    },
    note: 'Human administrator binding that authorizes the synthetic onboarding for DEVELOPMENT.',
  });

  // 2. The routing gate's durable SERVICE delegation. Without it the gate
  //    fails closed with GATE_UNAUTHORIZED for every request.
  steps.push({
    id: 'seed.gate-delegation',
    kind: 'table',
    target: 'principalAuthorizations',
    args: {
      principalId: gateServiceId,
      principalType: 'SERVICE',
      roles: ['service'],
      global: false,
      systemIds: [],
      serviceIds: [SYNTHETIC.hubRoutingIdentity],
      tenantIds: [],
      customerRefs: [],
      capabilities: [],
      environments: [SYNTHETIC.environment],
      state: 'ACTIVE',
    },
    note: 'SERVICE delegation the routing gate resolves ARMA_ROUTING_GATE_SERVICE_ID against.',
  });

  // 3. Synthetic vendor connector subscription (no real vendor endpoint).
  steps.push({
    id: 'seed.connector-subscription',
    kind: 'mutation',
    target: 'costVendors:registerSubscription',
    args: {
      connectorId: SYNTHETIC.connectorId,
      vendorId: SYNTHETIC.vendorId,
      serviceId: SYNTHETIC.hubRoutingIdentity,
      plan: SYNTHETIC.plan,
      lifecycle: 'ACTIVE',
      monthlyBaseMinor: 0,
      currency: SYNTHETIC.currency,
    },
    note: 'Synthetic connector subscription; never mapped to a real vendor endpoint.',
  });

  // 4. Synthetic onboarding, registered in PROPOSED with environment=DEVELOPMENT.
  steps.push({
    id: 'seed.onboarding-register',
    kind: 'mutation',
    target: 'productOnboardings:register',
    args: {
      onboardingId: SYNTHETIC.onboardingId,
      productId: SYNTHETIC.productId,
      tenantId: config.tenantId,
      environment: SYNTHETIC.environment,
      hubRoutingIdentity: SYNTHETIC.hubRoutingIdentity,
      allowedScopes: [SYNTHETIC.allowedScope],
      allowedOperations: [SYNTHETIC.allowedOperation],
      credentialReference: config.credentialReference,
      contractVersion: SYNTHETIC.contractVersion,
    },
    note: 'Synthetic onboarding scoped to DEVELOPMENT. A PRODUCTION row is never referenced.',
  });

  // 5. Walk the onboarding PROPOSED -> ACTIVE.
  for (const to of LIFECYCLE_PATH) {
    steps.push({
      id: `seed.onboarding-${to.toLowerCase()}`,
      kind: 'mutation',
      target: 'productOnboardings:advanceState',
      args: { onboardingId: SYNTHETIC.onboardingId, to },
      note: `Lifecycle transition to ${to}.`,
    });
  }

  // 6. Synthetic credential version, created and activated for the routing
  //    identity. Only the key id / reference lives in the control plane; the
  //    secret stays in the runtime environment.
  steps.push({
    id: 'seed.credential-create',
    kind: 'mutation',
    target: 'credentials:createVersion',
    args: {
      serviceId: SYNTHETIC.hubRoutingIdentity,
      keyId: config.credentialReference,
      algorithm: config.credentialAlgorithm,
    },
    note: 'Synthetic credential version for the routing identity (key id only, no secret).',
  });
  steps.push({
    id: 'seed.credential-activate',
    kind: 'mutation',
    target: 'credentials:activate',
    args: { keyId: config.credentialReference, version: 1 },
    note: 'Activate the synthetic credential version so the gate admits the route.',
  });

  return steps;
}

/**
 * Ordered cleanup plan for after the test window. Revocation is permanent and
 * cannot be bypassed; suspension is a temporary hold. The operator chooses
 * whether to leave the synthetic records for audit (default) or revoke them.
 */
export function buildCleanupPlan(config: LiveConfig): SeedStep[] {
  return [
    {
      id: 'cleanup.credential-revoke',
      kind: 'mutation',
      target: 'credentials:revoke',
      args: {
        keyId: config.credentialReference,
        version: 1,
        reason: 'synthetic-e2e-cleanup',
      },
      note: 'Revoke the synthetic credential version (permanent).',
    },
    {
      id: 'cleanup.onboarding-suspend',
      kind: 'mutation',
      target: 'productOnboardings:setLifecycleState',
      args: { onboardingId: SYNTHETIC.onboardingId, state: 'SUSPENDED' },
      note: 'Suspend the synthetic onboarding (temporary hold, reversible).',
    },
  ];
}

/** The ordered rollback plan: stop dispatch first, then revoke. */
export function buildRollbackPlan(config: LiveConfig): string[] {
  return [
    'Set API_HUB_DEV_BOUNDARY_ENABLED=false and restart the worker (boundary returns to its disabled default).',
    'Engage the CONTROL_PLANE / global kill switch to stop any outbound dispatch immediately (held work is preserved).',
    'Engage the connector kill switch for conn-synth-e2e-01 if only the synthetic connector must stop.',
    `Revoke the synthetic credential version (${config.credentialReference}) if it may have been exposed — revocation is permanent and cannot be bypassed.`,
    'Set the synthetic onboarding to SUSPENDED (temporary) or REVOKED (terminal) using the existing lifecycle control.',
    'Remove the synthetic credential secret and bearer tokens from the runtime environment.',
    'Confirm no production system was touched: the harness only ever targets the DEVELOPMENT deployment.',
  ];
}
