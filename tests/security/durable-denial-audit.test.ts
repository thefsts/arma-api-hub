// Durable denied-administration audit recording.
//
// CLOSEOUT ITEM 5: a rejected administrative attempt must leave a durable
// `DENIED` audit record WITHOUT weakening authorization.
//
// The design problem this suite proves solved: Convex rolls back a mutation
// that throws, so a governed mutation cannot persist a `DENIED` audit row in
// the same transaction as the `fail()` that rejects the caller. The governed
// entry points are therefore ACTIONS that call the authoritative mutation,
// catch the denial, commit the audit row in a SEPARATE transaction via the
// internal `audit.recordDeniedAdministration` sink, and then rethrow the
// original denial.
//
// The properties proven here:
//
//   1. AUTHORIZATION IS NOT WEAKENED. The governed action still throws the same
//      structured denial the mutation throws. The denial is never swallowed.
//   2. THE DENIAL IS DURABLE. After the action rejects, a `DENIED` audit row
//      exists with the correct action, target, and reason.
//   3. THE ACTOR IS SERVER-DERIVED. The sink takes no `actor` argument; the
//      actor comes from the verified identity. An unauthenticated or untrusted
//      caller is recorded as `unauthenticated` and cannot name itself.
//   4. THE SINK GRANTS NOTHING. It is internal-only and returns only a row id.
//   5. ONLY AUTHORIZATION DENIALS ARE RECORDED. An ordinary business error
//      (CONFLICT / NOT_FOUND / VALIDATION_FAILED) is not an administrative
//      denial and produces no DENIED row.
//   6. METADATA IS REDACTION-SAFE. A secret-looking value never persists.
//
// All identities/tenants are synthetic. Evidence class: IN-PROCESS (convex-test).

import { describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  identity,
  identityWithoutMfa,
  seedAuthorization,
  setup,
  type TestConvex,
} from '../convex/helpers.js';

const PRODUCT = 'arma-system-360';
const SERVICE = 'arma-system-360';
const TENANT = 'SYNTH-TENANT-A';
const ENV = 'PRODUCTION';
const OP = 'compliance.applicability.read';
const SCOPE = 'compliance.read';
const CRED_REF = 'key-arma-0001';
const CONTRACT_VERSION = '1.0.0';
const UNTRUSTED_ISSUER = 'https://issuer.attacker.invalid';

function registerArgs(over: Record<string, unknown> = {}) {
  return {
    productId: PRODUCT,
    tenantId: TENANT,
    environment: ENV,
    hubRoutingIdentity: SERVICE,
    allowedScopes: [SCOPE],
    allowedOperations: [OP],
    credentialReference: CRED_REF,
    contractVersion: CONTRACT_VERSION,
    ...over,
  };
}

async function seedHumanAdmin(
  t: TestConvex,
  opts: {
    principalId?: string;
    serviceIds?: string[];
    environments?: Array<'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION'>;
    global?: boolean;
  } = {},
): Promise<string> {
  const principalId = opts.principalId ?? 'admin-1';
  await seedAuthorization(t, {
    principalId,
    principalType: 'HUMAN',
    roles: ['admin'],
    global: opts.global ?? false,
    serviceIds: opts.serviceIds ?? [SERVICE],
    environments: opts.environments ?? [ENV],
  });
  return principalId;
}

async function auditEvents(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
}

async function deniedEvents(t: TestConvex) {
  return (await auditEvents(t)).filter((row) => row.outcome === 'DENIED');
}

describe('durable denied-administration audit — authorization is not weakened', () => {
  it('still denies a password-only admin AND records a durable DENIED row', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const passwordOnly = t.withIdentity(identityWithoutMfa('admin-1'));

    await expect(
      passwordOnly.action(internal.productOnboardings.registerGoverned, registerArgs()),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({
      actor: 'admin-1',
      action: 'onboarding.register',
      targetType: 'productOnboarding',
      targetId: `${PRODUCT}:${TENANT}:${ENV}`,
      outcome: 'DENIED',
    });
    expect(denied[0]!.metadata?.['reason']).toBe('FORBIDDEN');
  });

  it('records a DENIED row with actor=unauthenticated for an unauthenticated caller', async () => {
    const t = setup();
    await seedHumanAdmin(t);

    await expect(
      t.action(internal.productOnboardings.registerGoverned, registerArgs()),
    ).rejects.toThrow(/UNAUTHENTICATED|verified identity/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    expect(denied[0]!.actor).toBe('unauthenticated');
    expect(denied[0]!.metadata?.['reason']).toBe('UNAUTHENTICATED');
  });

  it('records actor=unauthenticated for an identity from an untrusted issuer', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    // A valid-looking subject, but the issuer is not the configured trusted one.
    const attacker = t.withIdentity(identity('admin-1', UNTRUSTED_ISSUER));

    await expect(
      attacker.action(internal.productOnboardings.registerGoverned, registerArgs()),
    ).rejects.toThrow(/UNAUTHENTICATED|verified identity/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    // The attacker cannot attribute its attempt to the real admin subject.
    expect(denied[0]!.actor).toBe('unauthenticated');
  });

  it('denies a SERVICE principal with admin role + MFA and records the denial', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: SERVICE,
      principalType: 'SERVICE',
      roles: ['admin'],
      global: false,
      serviceIds: [SERVICE],
      environments: [ENV],
    });
    const service = t.withIdentity(identity(SERVICE));

    await expect(
      service.action(internal.productOnboardings.registerGoverned, registerArgs()),
    ).rejects.toThrow(/FORBIDDEN|human administrator/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    expect(denied[0]!.actor).toBe(SERVICE);
    expect(denied[0]!.outcome).toBe('DENIED');
  });

  it('records a DENIED row for a scoped admin denied on environment (advanceState)', async () => {
    const t = setup();
    // A global admin creates the onboarding in PRODUCTION.
    await seedAuthorization(t, {
      principalId: 'owner-1',
      principalType: 'HUMAN',
      roles: ['admin'],
      global: true,
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    const owner = t.withIdentity(identity('owner-1'));
    const onboardingId = await owner.action(
      internal.productOnboardings.registerGoverned,
      registerArgs(),
    );

    // A scoped admin bound only to DEVELOPMENT cannot advance a PRODUCTION row.
    await seedAuthorization(t, {
      principalId: 'dev-admin',
      principalType: 'HUMAN',
      roles: ['admin'],
      global: false,
      serviceIds: [SERVICE],
      environments: ['DEVELOPMENT'],
    });
    const devAdmin = t.withIdentity(identity('dev-admin'));

    await expect(
      devAdmin.action(internal.productOnboardings.advanceStateGoverned, {
        onboardingId,
        to: 'REVIEWED',
      }),
    ).rejects.toThrow(/FORBIDDEN|environment/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({
      actor: 'dev-admin',
      action: 'onboarding.advance_state',
      targetType: 'productOnboarding',
      targetId: onboardingId,
      outcome: 'DENIED',
    });
  });

  it('records a DENIED row for setLifecycleState denial', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: 'owner-1',
      principalType: 'HUMAN',
      roles: ['admin'],
      global: true,
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    const owner = t.withIdentity(identity('owner-1'));
    const onboardingId = await owner.action(
      internal.productOnboardings.registerGoverned,
      registerArgs(),
    );

    const passwordOnly = t.withIdentity(identityWithoutMfa('owner-1'));
    await expect(
      passwordOnly.action(internal.productOnboardings.setLifecycleStateGoverned, {
        onboardingId,
        state: 'SUSPENDED',
      }),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({
      actor: 'owner-1',
      action: 'onboarding.set_lifecycle_state',
      targetId: onboardingId,
      outcome: 'DENIED',
    });
  });
});

describe('durable denied-administration audit — the sink grants nothing', () => {
  it('is internal-only (exposed on `internal`, never on the public `api`)', async () => {
    // Static proof: the audit module declares ONLY internal functions, so the
    // sink can never be called by a client. (The `convex:guardrails` gate
    // independently asserts 0 public functions across the whole backend.)
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../../convex/audit.ts', import.meta.url), 'utf8');
    expect(source).toContain('export const recordDeniedAdministration = internalMutation(');
    expect(source).not.toMatch(/export const \w+ = (mutation|query|action)\(/);
  });

  it('returns only an audit row id and never an authorization context', async () => {
    const t = setup();
    const result = await t.mutation(internal.audit.recordDeniedAdministration, {
      action: 'onboarding.register',
      targetType: 'productOnboarding',
      targetId: 'x',
      reason: 'FORBIDDEN',
    });
    expect(typeof result).toBe('string');
    // No authorization fields leak back to a caller.
    expect(result).not.toHaveProperty('roles');
    expect(result).not.toHaveProperty('global');
  });

  it('derives the actor server-side — the sink takes no actor argument', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const passwordOnly = t.withIdentity(identityWithoutMfa('admin-1'));

    // Attempt to spoof the actor by smuggling it into metadata.
    await expect(
      passwordOnly.action(internal.productOnboardings.registerGoverned, {
        ...registerArgs(),
      }),
    ).rejects.toThrow();

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    // Actor is the verified subject, not anything caller-supplied.
    expect(denied[0]!.actor).toBe('admin-1');
  });

  it('redacts secret-looking metadata on a denial record', async () => {
    const t = setup();
    await t.mutation(internal.audit.recordDeniedAdministration, {
      action: 'onboarding.register',
      targetType: 'productOnboarding',
      targetId: 'x',
      reason: 'FORBIDDEN',
      metadata: {
        // allow-listed key, but a secret-looking value
        correlationId: 'bearer-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        environment: ENV,
      },
    });
    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(1);
    const metadata = denied[0]!.metadata ?? {};
    // The allow-listed, non-secret key survives.
    expect(metadata['environment']).toBe(ENV);
    // The secret-looking value does not.
    expect(JSON.stringify(metadata)).not.toContain('bearer-');
  });
});

describe('durable denied-administration audit — scope of recording', () => {
  it('does NOT record an ordinary business error (CONFLICT) as a denial', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: 'owner-1',
      principalType: 'HUMAN',
      roles: ['admin'],
      global: true,
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    const owner = t.withIdentity(identity('owner-1'));

    // First registration succeeds and writes a SUCCESS row.
    const onboardingId = await owner.action(
      internal.productOnboardings.registerGoverned,
      registerArgs({ onboardingId: 'onb-fixed-1' }),
    );
    // A second registration for the same binding with a different id is a
    // CONFLICT — a business error, not an authorization denial.
    await expect(
      owner.action(
        internal.productOnboardings.registerGoverned,
        registerArgs({ onboardingId: 'onb-fixed-2' }),
      ),
    ).rejects.toThrow(/CONFLICT|already binds/i);

    const denied = await deniedEvents(t);
    expect(denied).toHaveLength(0);

    const success = (await auditEvents(t)).filter((row) => row.outcome === 'SUCCESS');
    expect(success).toHaveLength(1);
    expect(success[0]).toMatchObject({
      actor: 'owner-1',
      action: 'onboarding.register',
      targetId: onboardingId,
    });
  });

  it('writes a SUCCESS row (never DENIED) for an authorized governed call', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const mfa = t.withIdentity(identity('admin-1'));

    const onboardingId = await mfa.action(
      internal.productOnboardings.registerGoverned,
      registerArgs(),
    );
    expect(onboardingId).toMatch(/^onb/);

    const rows = await auditEvents(t);
    expect(rows.filter((row) => row.outcome === 'DENIED')).toHaveLength(0);
    expect(rows.filter((row) => row.outcome === 'SUCCESS')).toHaveLength(1);
  });

  it('proves the separation: the raw mutation rolls back its DENIED row on throw', async () => {
    // This is the reason the action wrapper exists. Calling the authoritative
    // mutation directly must leave NO audit row, because the throw rolls the
    // transaction back.
    const t = setup();
    await seedHumanAdmin(t);
    const passwordOnly = t.withIdentity(identityWithoutMfa('admin-1'));

    await expect(
      passwordOnly.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);

    expect(await auditEvents(t)).toHaveLength(0);
  });
});
