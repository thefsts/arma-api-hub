// Principal-authorization governed update — deterministic tests.
//
// `create` fails CONFLICT on a duplicate ACTIVE binding, so a scoped binding
// (for example a product service principal that must be narrowed to a tenant)
// could not previously be adjusted without a destructive revoke-and-recreate.
// `update` is the governed in-place path. These tests prove it is:
//
//   * able to narrow an ACTIVE scoped binding's tenant scope in place,
//   * fail-closed on global bindings (bootstrap-only),
//   * fail-closed on non-ACTIVE bindings,
//   * fail-closed on SERVICE + admin and on empty roles,
//   * fail-closed on a no-op update and on an unknown principal,
//   * audited with the changed fields and reason, and
//   * immediately effective in `getByPrincipalId`.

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

describe('principal-authorization governed update', () => {
  it('narrows an ACTIVE scoped SERVICE binding to a tenant in place and audits it', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedAuthorization(t, {
      principalId: 'svc-qualivanta-release-assurance',
      principalType: 'SERVICE',
      roles: ['service'],
      serviceIds: ['svc-qualivanta-release-assurance'],
      tenantIds: [],
      environments: ['DEVELOPMENT'],
    });

    const returned = await t.mutation(internal.principalAuthorizations.update, {
      principalId: 'svc-qualivanta-release-assurance',
      tenantIds: ['tenant-qualivanta-dev'],
      actor: 'owner-scoping',
      reason: 'Addendum 032 dev tenant scoping',
    });
    expect(returned).toBe('svc-qualivanta-release-assurance');

    const rows = (await bindings(t)).filter(
      (r) => r.principalId === 'svc-qualivanta-release-assurance',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      principalId: 'svc-qualivanta-release-assurance',
      principalType: 'SERVICE',
      roles: ['service'],
      global: false,
      state: 'ACTIVE',
      tenantIds: ['tenant-qualivanta-dev'],
      serviceIds: ['svc-qualivanta-release-assurance'],
    });

    const audits = await auditRows(t);
    const updateAudit = audits.find((a) => a.action === 'principalAuthorization.update');
    expect(updateAudit).toMatchObject({
      actor: 'owner-scoping',
      targetType: 'principalAuthorization',
      targetId: 'svc-qualivanta-release-assurance',
      outcome: 'SUCCESS',
    });
    expect(updateAudit?.metadata).toMatchObject({
      action: 'update',
      status: 'ACTIVE',
      changedFields: 'tenantIds',
      reason: 'Addendum 032 dev tenant scoping',
    });
  });

  it('refuses to update a global binding (bootstrap-only)', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await expect(
      t.mutation(internal.principalAuthorizations.update, {
        principalId: GLOBAL_ADMIN,
        tenantIds: ['tenant-x'],
      }),
    ).rejects.toThrow(/CONFLICT|bootstrap/i);

    const rows = await bindings(t);
    expect(rows[0]).toMatchObject({ global: true, tenantIds: [] });
  });

  it('refuses to update a non-ACTIVE binding', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedAuthorization(t, {
      principalId: 'svc-suspended',
      principalType: 'SERVICE',
      roles: ['service'],
      state: 'SUSPENDED',
    });
    await expect(
      t.mutation(internal.principalAuthorizations.update, {
        principalId: 'svc-suspended',
        tenantIds: ['tenant-x'],
      }),
    ).rejects.toThrow(/ACTIVE/i);
  });

  it('refuses to grant the admin role to a SERVICE principal', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedAuthorization(t, {
      principalId: 'svc-escalate',
      principalType: 'SERVICE',
      roles: ['service'],
    });
    await expect(
      t.mutation(internal.principalAuthorizations.update, {
        principalId: 'svc-escalate',
        roles: ['service', 'admin'],
      }),
    ).rejects.toThrow(/admin/i);
  });

  it('refuses an empty roles array', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedAuthorization(t, {
      principalId: 'svc-empty-roles',
      principalType: 'SERVICE',
      roles: ['service'],
    });
    await expect(
      t.mutation(internal.principalAuthorizations.update, {
        principalId: 'svc-empty-roles',
        roles: [],
      }),
    ).rejects.toThrow(/role/i);
  });

  it('refuses a no-op update with no mutable fields', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedAuthorization(t, {
      principalId: 'svc-noop',
      principalType: 'SERVICE',
      roles: ['service'],
    });
    await expect(
      t.mutation(internal.principalAuthorizations.update, { principalId: 'svc-noop' }),
    ).rejects.toThrow(/field/i);
  });

  it('fails closed with NOT_FOUND for an unknown principal', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await expect(
      t.mutation(internal.principalAuthorizations.update, {
        principalId: 'svc-does-not-exist',
        tenantIds: ['tenant-x'],
      }),
    ).rejects.toThrow(/NOT_FOUND|not found/i);
  });

  it('is immediately effective in getByPrincipalId', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedAuthorization(t, {
      principalId: 'svc-regivanta-production-assurance',
      principalType: 'SERVICE',
      roles: ['service'],
      tenantIds: [],
    });
    await t.mutation(internal.principalAuthorizations.update, {
      principalId: 'svc-regivanta-production-assurance',
      tenantIds: ['tenant-regivanta-dev'],
    });
    const admin = t.withIdentity(identity(GLOBAL_ADMIN));
    const record = await admin.query(internal.principalAuthorizations.getByPrincipalId, {
      principalId: 'svc-regivanta-production-assurance',
    });
    expect(record).toMatchObject({ tenantIds: ['tenant-regivanta-dev'], state: 'ACTIVE' });
  });
});
