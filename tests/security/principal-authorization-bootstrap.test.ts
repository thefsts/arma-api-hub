// Principal-authorization bootstrap and provisioning — deterministic tests.
//
// Before convex/principalAuthorizations.ts existed, the `principalAuthorizations`
// table was read by convex/lib/authz.ts but never written by any module, so the
// authorization layer could not be booted: every caller failed closed with
// FORBIDDEN. These tests prove the new writer path is:
//
//   * single-use for the one global HUMAN owner (`bootstrap`),
//   * scoped-only for governed provisioning (`create`),
//   * fail-closed on duplicate ACTIVE bindings and on SERVICE+admin,
//   * audited on every write,
//   * authorization-gated on reads, and
//   * immediately effective in `resolveAuthorizationContext` (a bootstrapped
//     owner can actually authorize; a revoked binding loses access).

import { describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import {
  GLOBAL_ADMIN,
  identity,
  seedAuthorization,
  seedGlobalAdmin,
  setup,
  type TestConvex,
} from '../convex/helpers.js';

async function auditRows(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
}

async function bindings(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query('principalAuthorizations').collect());
}

describe('principal-authorization bootstrap — single use', () => {
  it('creates the one global HUMAN admin binding and audits it', async () => {
    const t = setup();
    const id = await t.mutation(internal.principalAuthorizations.bootstrap, {
      principalId: GLOBAL_ADMIN,
      roles: ['admin'],
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
      actor: 'owner-bootstrap',
    });
    expect(typeof id).toBe('string');

    const rows = await bindings(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      principalId: GLOBAL_ADMIN,
      principalType: 'HUMAN',
      roles: ['admin'],
      global: true,
      state: 'ACTIVE',
    });

    const audits = await auditRows(t);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'owner-bootstrap',
      action: 'principalAuthorization.bootstrap',
      targetType: 'principalAuthorization',
      targetId: GLOBAL_ADMIN,
      outcome: 'SUCCESS',
    });
    expect(audits[0].metadata).toMatchObject({ scope: 'global', status: 'ACTIVE' });
  });

  it('refuses a second bootstrap while a global owner exists', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.bootstrap, {
      principalId: GLOBAL_ADMIN,
      roles: ['admin'],
    });
    await expect(
      t.mutation(internal.principalAuthorizations.bootstrap, {
        principalId: 'second-global-admin',
        roles: ['admin'],
      }),
    ).rejects.toThrow(/CONFLICT|single-use/i);

    const rows = await bindings(t);
    expect(rows).toHaveLength(1);
    expect(rows[0].principalId).toBe(GLOBAL_ADMIN);
  });

  it('refuses a second bootstrap even after the global owner is revoked', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.bootstrap, {
      principalId: GLOBAL_ADMIN,
      roles: ['admin'],
    });
    await t.mutation(internal.principalAuthorizations.revoke, {
      principalId: GLOBAL_ADMIN,
      reason: 'test revocation',
    });
    await expect(
      t.mutation(internal.principalAuthorizations.bootstrap, {
        principalId: 'replacement-owner',
        roles: ['admin'],
      }),
    ).rejects.toThrow(/CONFLICT|single-use/i);

    const rows = await bindings(t);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('REVOKED');
  });

  it('refuses bootstrap when a global HUMAN binding was seeded directly', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await expect(
      t.mutation(internal.principalAuthorizations.bootstrap, {
        principalId: 'other-owner',
        roles: ['admin'],
      }),
    ).rejects.toThrow(/CONFLICT|single-use/i);
  });

  it('refuses bootstrap with an empty principalId or empty roles', async () => {
    const t = setup();
    await expect(
      t.mutation(internal.principalAuthorizations.bootstrap, {
        principalId: '   ',
        roles: ['admin'],
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|required/i);
    await expect(
      t.mutation(internal.principalAuthorizations.bootstrap, {
        principalId: GLOBAL_ADMIN,
        roles: [],
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|required/i);
    expect(await bindings(t)).toHaveLength(0);
  });

  it('refuses bootstrap for a principal that already has an ACTIVE binding', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: GLOBAL_ADMIN,
      principalType: 'HUMAN',
      roles: ['viewer'],
      global: false,
    });
    await expect(
      t.mutation(internal.principalAuthorizations.bootstrap, {
        principalId: GLOBAL_ADMIN,
        roles: ['admin'],
      }),
    ).rejects.toThrow(/CONFLICT/i);
    expect(await bindings(t)).toHaveLength(1);
  });
});

describe('principal-authorization create — scoped provisioning', () => {
  it('creates a scoped SERVICE binding with global:false and audits it', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.create, {
      principalId: 'svc-dev-qualivanta',
      principalType: 'SERVICE',
      roles: ['service'],
      serviceIds: ['svc-dev-qualivanta'],
      environments: ['DEVELOPMENT'],
      capabilities: ['compliance:submit'],
      actor: 'provisioning',
    });
    const rows = await bindings(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      principalId: 'svc-dev-qualivanta',
      principalType: 'SERVICE',
      roles: ['service'],
      global: false,
      serviceIds: ['svc-dev-qualivanta'],
      environments: ['DEVELOPMENT'],
      state: 'ACTIVE',
    });

    const audits = await auditRows(t);
    expect(audits.some((a) => a.action === 'principalAuthorization.create')).toBe(true);
  });

  it('never mints a global binding through create', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.create, {
      principalId: 'human-operator',
      principalType: 'HUMAN',
      roles: ['operator'],
      systemIds: ['sys-1'],
    });
    const rows = await bindings(t);
    expect(rows[0].global).toBe(false);
  });

  it('rejects a SERVICE principal holding the admin role', async () => {
    const t = setup();
    await expect(
      t.mutation(internal.principalAuthorizations.create, {
        principalId: 'svc-admin',
        principalType: 'SERVICE',
        roles: ['admin'],
        serviceIds: ['svc-admin'],
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|admin/i);
    expect(await bindings(t)).toHaveLength(0);
  });

  it('rejects a duplicate ACTIVE binding for the same principal', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.create, {
      principalId: 'svc-dup',
      principalType: 'SERVICE',
      roles: ['service'],
      serviceIds: ['svc-dup'],
    });
    await expect(
      t.mutation(internal.principalAuthorizations.create, {
        principalId: 'svc-dup',
        principalType: 'SERVICE',
        roles: ['service'],
        serviceIds: ['svc-dup'],
      }),
    ).rejects.toThrow(/CONFLICT/i);
    expect(await bindings(t)).toHaveLength(1);
  });

  it('rejects empty principalId and empty roles', async () => {
    const t = setup();
    await expect(
      t.mutation(internal.principalAuthorizations.create, {
        principalId: '',
        principalType: 'HUMAN',
        roles: ['viewer'],
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|required/i);
    await expect(
      t.mutation(internal.principalAuthorizations.create, {
        principalId: 'human-empty-roles',
        principalType: 'HUMAN',
        roles: [],
      }),
    ).rejects.toThrow(/VALIDATION_FAILED|required/i);
  });
});

describe('principal-authorization lifecycle — setState and revoke', () => {
  it('suspends, reactivates and revokes a binding with audit records', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.create, {
      principalId: 'svc-lifecycle',
      principalType: 'SERVICE',
      roles: ['service'],
      serviceIds: ['svc-lifecycle'],
    });

    await t.mutation(internal.principalAuthorizations.setState, {
      principalId: 'svc-lifecycle',
      state: 'SUSPENDED',
    });
    let rows = await bindings(t);
    expect(rows[0].state).toBe('SUSPENDED');

    await t.mutation(internal.principalAuthorizations.setState, {
      principalId: 'svc-lifecycle',
      state: 'ACTIVE',
    });
    rows = await bindings(t);
    expect(rows[0].state).toBe('ACTIVE');

    await t.mutation(internal.principalAuthorizations.revoke, {
      principalId: 'svc-lifecycle',
      reason: 'decommissioned',
    });
    rows = await bindings(t);
    expect(rows[0].state).toBe('REVOKED');

    const actions = (await auditRows(t)).map((a) => a.action);
    expect(actions).toContain('principalAuthorization.create');
    expect(actions.filter((a) => a === 'principalAuthorization.setState')).toHaveLength(2);
    expect(actions).toContain('principalAuthorization.revoke');
  });

  it('fails closed when transitioning an unknown binding', async () => {
    const t = setup();
    await expect(
      t.mutation(internal.principalAuthorizations.setState, {
        principalId: 'does-not-exist',
        state: 'SUSPENDED',
      }),
    ).rejects.toThrow(/NOT_FOUND/i);
    await expect(
      t.mutation(internal.principalAuthorizations.revoke, {
        principalId: 'does-not-exist',
        reason: 'n/a',
      }),
    ).rejects.toThrow(/NOT_FOUND/i);
  });
});

describe('principal-authorization reads — authorization gating', () => {
  it('denies an unauthenticated caller', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await expect(
      t.query(internal.principalAuthorizations.getByPrincipalId, { principalId: GLOBAL_ADMIN }),
    ).rejects.toThrow(/UNAUTHENTICATED|FORBIDDEN/i);
    await expect(t.query(internal.principalAuthorizations.list, {})).rejects.toThrow(
      /UNAUTHENTICATED|FORBIDDEN/i,
    );
  });

  it('denies an identity from an untrusted issuer', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    const forged = t.withIdentity(identity(GLOBAL_ADMIN, 'https://evil.example.invalid'));
    await expect(
      forged.query(internal.principalAuthorizations.getByPrincipalId, {
        principalId: GLOBAL_ADMIN,
      }),
    ).rejects.toThrow(/UNAUTHENTICATED|FORBIDDEN/i);
  });

  it('denies an authenticated principal with no binding', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    const stranger = t.withIdentity(identity('stranger'));
    await expect(stranger.query(internal.principalAuthorizations.list, {})).rejects.toThrow(
      /FORBIDDEN/i,
    );
  });

  it('denies a principal whose binding is SUSPENDED or REVOKED', async () => {
    const t = setup();
    await seedAuthorization(t, {
      principalId: 'suspended-admin',
      principalType: 'HUMAN',
      roles: ['admin'],
      global: true,
      state: 'SUSPENDED',
    });
    const suspended = t.withIdentity(identity('suspended-admin'));
    await expect(suspended.query(internal.principalAuthorizations.list, {})).rejects.toThrow(
      /FORBIDDEN/i,
    );
  });

  it('allows a bootstrapped global admin to read bindings', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.bootstrap, {
      principalId: GLOBAL_ADMIN,
      roles: ['admin'],
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    const admin = t.withIdentity(identity(GLOBAL_ADMIN));
    const record = await admin.query(internal.principalAuthorizations.getByPrincipalId, {
      principalId: GLOBAL_ADMIN,
    });
    expect(record).not.toBeNull();
    expect(record!.principalId).toBe(GLOBAL_ADMIN);

    const all = await admin.query(internal.principalAuthorizations.list, { limit: 10 });
    expect(all).toHaveLength(1);
  });

  it('returns null for a principal with no ACTIVE binding', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    const admin = t.withIdentity(identity(GLOBAL_ADMIN));
    const record = await admin.query(internal.principalAuthorizations.getByPrincipalId, {
      principalId: 'unknown-principal',
    });
    expect(record).toBeNull();
  });
});

describe('principal-authorization bootstrap — end-to-end authorization effect', () => {
  it('a bootstrapped owner can authorize a previously-denied internal query', async () => {
    const t = setup();
    // Before bootstrap: a verified identity with no binding is denied.
    const before = t.withIdentity(identity(GLOBAL_ADMIN));
    await expect(before.query(internal.principalAuthorizations.list, {})).rejects.toThrow(
      /FORBIDDEN/i,
    );

    // Bootstrap the owner, then the same identity is authorized.
    await t.mutation(internal.principalAuthorizations.bootstrap, {
      principalId: GLOBAL_ADMIN,
      roles: ['admin'],
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    const after = t.withIdentity(identity(GLOBAL_ADMIN));
    const rows = await after.query(internal.principalAuthorizations.list, {});
    expect(rows).toHaveLength(1);

    // Revoking the owner immediately removes access (fail closed).
    await t.mutation(internal.principalAuthorizations.revoke, {
      principalId: GLOBAL_ADMIN,
      reason: 'offboarding',
    });
    await expect(after.query(internal.principalAuthorizations.list, {})).rejects.toThrow(
      /FORBIDDEN/i,
    );
  });

  it('a scoped service binding cannot read unrelated bindings through list', async () => {
    const t = setup();
    await t.mutation(internal.principalAuthorizations.bootstrap, {
      principalId: GLOBAL_ADMIN,
      roles: ['admin'],
      environments: ['DEVELOPMENT', 'PREVIEW', 'PRODUCTION'],
    });
    await t.mutation(internal.principalAuthorizations.create, {
      principalId: 'svc-scoped',
      principalType: 'SERVICE',
      roles: ['service'],
      serviceIds: ['svc-scoped'],
    });
    // `service` is not one of the roles permitted to enumerate bindings.
    const svc = t.withIdentity(identity('svc-scoped'));
    await expect(svc.query(internal.principalAuthorizations.list, {})).rejects.toThrow(
      /FORBIDDEN/i,
    );
  });
});
