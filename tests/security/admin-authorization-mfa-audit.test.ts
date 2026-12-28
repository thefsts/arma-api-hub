// Governed administrative authorization — MFA assurance and audit attribution.
//
// TASK 003: the canonical FSTS_OWNER / FSTS_SUPER_ADMIN administrative
// requirements are reconciled against the Hub's actual authorization
// architecture (trusted issuer -> verified subject -> durable
// `principalAuthorizations` -> HUMAN + admin role + explicit `global` grant).
//
// This suite proves the three properties that reconciliation adds:
//
//   1. MFA ASSURANCE. A governed administrative action (onboarding register /
//      advanceState / setLifecycleState) requires a verified second-factor
//      claim (`amr` or `acr`) on the identity from the trusted issuer. A
//      password-only identity is denied even when it holds a durable admin
//      binding. Fails closed.
//   2. INDIVIDUAL AUDIT ATTRIBUTION. Every successful governed administrative
//      action writes an audit event whose `actor` is the verified principal
//      that performed it — in the same transaction as the write.
//   3. OWNER / SUPER-ADMIN MAPPING. A global HUMAN admin (the durable model of
//      FSTS_OWNER / FSTS_SUPER_ADMIN) can administer across every environment
//      and service identity; a scoped admin cannot. Neither can a SERVICE
//      principal, even with an admin role and MFA.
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

describe('governed administrative authority — MFA assurance', () => {
  it('denies a password-only admin (no second factor) on register', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const passwordOnly = t.withIdentity(identityWithoutMfa('admin-1'));
    await expect(
      passwordOnly.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);
  });

  it('denies an identity with no amr/acr claim at all', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const bare = t.withIdentity({ subject: 'admin-1', issuer: 'https://issuer.test.arma.local' });
    await expect(
      bare.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);
  });

  it('accepts a second-factor amr claim', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const mfa = t.withIdentity(identity('admin-1'));
    const onboardingId = await mfa.mutation(internal.productOnboardings.register, registerArgs());
    expect(onboardingId).toMatch(/^onb/);
  });

  it('accepts an acr=mfa assurance claim', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const mfa = t.withIdentity({
      subject: 'admin-1',
      issuer: 'https://issuer.test.arma.local',
      acr: 'mfa',
    });
    const onboardingId = await mfa.mutation(internal.productOnboardings.register, registerArgs());
    expect(onboardingId).toMatch(/^onb/);
  });

  it('still denies a SERVICE principal with an admin role and MFA', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: 'svc-self',
      principalType: 'SERVICE',
      roles: ['admin'],
      serviceIds: [SERVICE],
      environments: [ENV],
    });
    const service = t.withIdentity(identity('svc-self'));
    await expect(
      service.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/human|FORBIDDEN/i);
  });

  it('denies a password-only admin on advanceState and setLifecycleState', async () => {
    const t = setup();
    await seedHumanAdmin(t);
    const mfa = t.withIdentity(identity('admin-1'));
    const onboardingId = await mfa.mutation(internal.productOnboardings.register, registerArgs());

    const passwordOnly = t.withIdentity(identityWithoutMfa('admin-1'));
    await expect(
      passwordOnly.mutation(internal.productOnboardings.advanceState, {
        onboardingId,
        to: 'REVIEWED',
      }),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);
    await expect(
      passwordOnly.mutation(internal.productOnboardings.setLifecycleState, {
        onboardingId,
        state: 'SUSPENDED',
      }),
    ).rejects.toThrow(/MFA|FORBIDDEN/i);
  });
});

describe('governed administrative authority — individual audit attribution', () => {
  it('attributes a register to the verified principal in the same transaction', async () => {
    const t = setup();
    await seedHumanAdmin(t, { principalId: 'curtis.weems@fsts' });
    const admin = t.withIdentity(identity('curtis.weems@fsts'));
    const onboardingId = await admin.mutation(internal.productOnboardings.register, registerArgs());

    const events = await auditEvents(t);
    const registerEvent = events.find((e) => e.action === 'onboarding.register');
    expect(registerEvent).toBeDefined();
    expect(registerEvent?.actor).toBe('curtis.weems@fsts');
    expect(registerEvent?.targetType).toBe('productOnboarding');
    expect(registerEvent?.targetId).toBe(onboardingId);
    expect(registerEvent?.outcome).toBe('SUCCESS');
    expect(registerEvent?.metadata?.environment).toBe(ENV);
    expect(registerEvent?.metadata?.status).toBe('PROPOSED');
  });

  it('attributes advanceState and setLifecycleState to their own actors', async () => {
    const t = setup();
    await seedHumanAdmin(t, { principalId: 'curtis.weems@fsts' });
    await seedHumanAdmin(t, { principalId: 'justin.thomas@fsts' });

    const curtis = t.withIdentity(identity('curtis.weems@fsts'));
    const justin = t.withIdentity(identity('justin.thomas@fsts'));

    const onboardingId = await curtis.mutation(
      internal.productOnboardings.register,
      registerArgs(),
    );
    await justin.mutation(internal.productOnboardings.advanceState, {
      onboardingId,
      to: 'REVIEWED',
    });
    await justin.mutation(internal.productOnboardings.setLifecycleState, {
      onboardingId,
      state: 'SUSPENDED',
    });

    const events = await auditEvents(t);
    const advance = events.find((e) => e.action === 'onboarding.advance_state');
    const suspend = events.find((e) => e.action === 'onboarding.set_lifecycle_state');
    expect(advance?.actor).toBe('justin.thomas@fsts');
    expect(advance?.metadata?.status).toBe('REVIEWED');
    expect(advance?.metadata?.reason).toBe('PROPOSED->REVIEWED');
    expect(suspend?.actor).toBe('justin.thomas@fsts');
    expect(suspend?.metadata?.status).toBe('SUSPENDED');
  });

  it('never records a secret-bearing field in the audit metadata', async () => {
    const t = setup();
    await seedHumanAdmin(t, { principalId: 'admin-1' });
    const admin = t.withIdentity(identity('admin-1'));
    await admin.mutation(internal.productOnboardings.register, registerArgs());

    const events = await auditEvents(t);
    const registerEvent = events.find((e) => e.action === 'onboarding.register');
    const serialized = JSON.stringify(registerEvent?.metadata ?? {});
    // The credential reference must never leak into the audit record.
    expect(serialized).not.toContain(CRED_REF);
    expect(serialized.toLowerCase()).not.toContain('secret');
  });
});

describe('FSTS_OWNER / FSTS_SUPER_ADMIN — global administrative authority', () => {
  it('lets a global HUMAN admin administer any environment and service identity', async () => {
    const t = setup();
    await seedHumanAdmin(t, {
      principalId: 'justin.thomas@fsts',
      global: true,
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    const superAdmin = t.withIdentity(identity('justin.thomas@fsts'));

    // A different service identity and environment than the admin was seeded
    // with: the explicit global grant is the only source of cross-scope access.
    const onboardingId = await superAdmin.mutation(
      internal.productOnboardings.register,
      registerArgs({
        productId: 'other-product',
        hubRoutingIdentity: 'svc-other-product',
        environment: 'PREVIEW',
        tenantId: 'SYNTH-TENANT-B',
      }),
    );
    expect(onboardingId).toMatch(/^onb/);
  });

  it('does not let a scoped admin bind another service identity', async () => {
    const t = setup();
    await seedHumanAdmin(t, { principalId: 'scoped-admin', serviceIds: [SERVICE] });
    const scoped = t.withIdentity(identity('scoped-admin'));
    await expect(
      scoped.mutation(
        internal.productOnboardings.register,
        registerArgs({ hubRoutingIdentity: 'svc-other-product' }),
      ),
    ).rejects.toThrow(/service|FORBIDDEN/i);
  });

  it('does not let a scoped admin escalate to an environment outside its scope', async () => {
    const t = setup();
    await seedHumanAdmin(t, {
      principalId: 'dev-admin',
      environments: ['DEVELOPMENT'],
    });
    const devAdmin = t.withIdentity(identity('dev-admin'));
    await expect(
      devAdmin.mutation(internal.productOnboardings.register, registerArgs()),
    ).rejects.toThrow(/environment|FORBIDDEN/i);
  });
});
