// Governed service tenant scope — deterministic tests.
//
// `evaluatePolicy` enforces tenant isolation only when a service's
// `authorizedTenantIds` is non-empty. `services:setAuthorizedTenantIds` is the
// governed, audited way to declare that scope without re-registering the
// service. These tests prove it is fail-closed and that it actually turns on
// tenant isolation in the policy engine.

import { describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import { evaluatePolicy, InMemoryPolicyRegistry } from '@arma/policy';
import { syntheticActiveService } from '@arma/testing';
import { seedGlobalAdmin, setup, type TestConvex } from '../convex/helpers.js';

async function auditRows(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query('auditEvents').collect());
}

async function seedService(t: TestConvex, serviceId: string, authorizedTenantIds: string[] = []) {
  await t.run(async (ctx) => {
    await ctx.db.insert('services', {
      serviceId,
      systemId: 'FSTS',
      name: serviceId,
      lifecycle: 'DEVELOPMENT',
      environment: 'DEVELOPMENT',
      audience: 'fsts-api-hub',
      capabilities: ['compliance.read'],
      authorizedTenantIds,
      owner: 'fsts',
      dataClassification: 'INTERNAL',
      killSwitchEngaged: false,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
  });
}

async function serviceRecord(t: TestConvex, serviceId: string) {
  return await t.run(async (ctx) => {
    const rows = await ctx.db.query('services').collect();
    return rows.find((r) => r.serviceId === serviceId) ?? null;
  });
}

describe('services:setAuthorizedTenantIds', () => {
  it('sets the tenant scope in place and audits it', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedService(t, 'svc-qualivanta-release-assurance');

    const returned = await t.mutation(internal.services.setAuthorizedTenantIds, {
      serviceId: 'svc-qualivanta-release-assurance',
      authorizedTenantIds: ['fsts-internal'],
      actor: 'fsts-owner-addendum-033a',
      reason: 'Batch 009 Addendum 033A - owner-approved fsts-internal development tenant scope',
    });
    expect(returned).toBe('svc-qualivanta-release-assurance');

    const record = await serviceRecord(t, 'svc-qualivanta-release-assurance');
    expect(record?.authorizedTenantIds).toEqual(['fsts-internal']);

    const audits = await auditRows(t);
    const audit = audits.find((a) => a.action === 'service.setAuthorizedTenantIds');
    expect(audit).toMatchObject({
      actor: 'fsts-owner-addendum-033a',
      targetType: 'service',
      targetId: 'svc-qualivanta-release-assurance',
      outcome: 'SUCCESS',
    });
    expect(audit?.metadata).toMatchObject({
      action: 'setAuthorizedTenantIds',
      tenantId: 'fsts-internal',
    });
  });

  it('fails closed with NOT_FOUND for an unknown service', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await expect(
      t.mutation(internal.services.setAuthorizedTenantIds, {
        serviceId: 'svc-does-not-exist',
        authorizedTenantIds: ['fsts-internal'],
      }),
    ).rejects.toThrow(/NOT_FOUND|not found/i);
  });

  it('refuses an empty tenant list (never widens scope to unrestricted)', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedService(t, 'svc-regivanta-production-assurance', ['fsts-internal']);
    await expect(
      t.mutation(internal.services.setAuthorizedTenantIds, {
        serviceId: 'svc-regivanta-production-assurance',
        authorizedTenantIds: [],
      }),
    ).rejects.toThrow(/empty/i);
    const record = await serviceRecord(t, 'svc-regivanta-production-assurance');
    expect(record?.authorizedTenantIds).toEqual(['fsts-internal']);
  });

  it('refuses a no-op update', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedService(t, 'svc-regivanta-production-assurance', ['fsts-internal']);
    await expect(
      t.mutation(internal.services.setAuthorizedTenantIds, {
        serviceId: 'svc-regivanta-production-assurance',
        authorizedTenantIds: ['fsts-internal'],
      }),
    ).rejects.toThrow(/already/i);
  });

  it('turns on tenant isolation in the policy engine (TENANT_MISMATCH)', async () => {
    const t = setup();
    await seedGlobalAdmin(t);
    await seedService(t, 'svc-qualivanta-release-assurance');

    // Before: empty scope means no tenant restriction is declared.
    const before = await serviceRecord(t, 'svc-qualivanta-release-assurance');
    const registryBefore = new InMemoryPolicyRegistry();
    registryBefore.register(
      syntheticActiveService({
        serviceId: 'svc-qualivanta-release-assurance',
        authorizedTenantIds: before?.authorizedTenantIds ?? [],
      }),
    );
    const decisionBefore = evaluatePolicy(registryBefore, {
      serviceId: 'svc-qualivanta-release-assurance',
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'INTERNAL',
      tenant: { tenantId: 'tenant-other' },
    });
    expect(decisionBefore.ok).toBe(true);

    await t.mutation(internal.services.setAuthorizedTenantIds, {
      serviceId: 'svc-qualivanta-release-assurance',
      authorizedTenantIds: ['fsts-internal'],
    });

    // After: a request from another tenant is denied.
    const after = await serviceRecord(t, 'svc-qualivanta-release-assurance');
    const registryAfter = new InMemoryPolicyRegistry();
    registryAfter.register(
      syntheticActiveService({
        serviceId: 'svc-qualivanta-release-assurance',
        authorizedTenantIds: after?.authorizedTenantIds ?? [],
      }),
    );
    const decisionAfter = evaluatePolicy(registryAfter, {
      serviceId: 'svc-qualivanta-release-assurance',
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'INTERNAL',
      tenant: { tenantId: 'tenant-other' },
    });
    expect(decisionAfter.ok).toBe(false);
    if (!decisionAfter.ok) expect(decisionAfter.code).toBe('TENANT_MISMATCH');

    // And the approved tenant is allowed.
    const allowed = evaluatePolicy(registryAfter, {
      serviceId: 'svc-qualivanta-release-assurance',
      capability: 'events.subscribe',
      direction: 'INBOUND',
      classification: 'INTERNAL',
      tenant: { tenantId: 'fsts-internal' },
    });
    expect(allowed.ok).toBe(true);
  });
});
