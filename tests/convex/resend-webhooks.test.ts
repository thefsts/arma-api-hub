// Convex behaviour tests for the shared Resend webhook core.
//
// These exercise the durable functions in `convex/resendWebhooks.ts` directly:
// ownership registration and reconciliation, atomic idempotent acceptance,
// replay/conflict handling, system/tenant/environment isolation, forwarding
// dispositions, retention, and the explicit non-claims. All values are
// synthetic DEVELOPMENT fixtures.

import { afterEach, describe, expect, it } from 'vitest';

import { internal } from '../../convex/_generated/api.js';
import {
  GLOBAL_ADMIN,
  identity,
  seedAuthorization,
  seedGlobalAdmin,
  setup,
  type TestConvex,
} from '../convex/helpers.js';

process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
process.env.ARMA_RESEND_WEBHOOK_ENABLED = 'true';
process.env.ARMA_RESEND_FORWARDING_ENABLED = 'false';
delete process.env.API_HUB_OUTBOUND_DELIVERY_DISABLED;
delete process.env.API_HUB_CONNECTOR_DELIVERY_DISABLED;

const SOURCE = 'resend-source-dev-0001';
const SERVICE = 'qualivanta-notifications';
const TENANT = 'tenant-alpha';
const MESSAGE = 'em_00000000000000000000000001';
const EVENT = 'msg_00000000000000000000000001';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const NOW = 1_750_000_000_000;

interface OwnershipOverrides {
  ownershipId?: string;
  providerSourceId?: string;
  providerMessageId?: string;
  systemId?: 'QUALIVANTA' | 'REGIVANTA' | 'OPERON_CRM';
  scope?: 'TENANT' | 'SYSTEM';
  tenantId?: string;
  environment?: 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';
  serviceId?: string;
  senderDomain?: string;
  destinationEndpointId?: string;
  status?: 'ACTIVE' | 'REVOKED';
  expiresAt?: number;
}

async function seedProduct(t: TestConvex): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('systems', {
      systemId: 'QUALIVANTA',
      name: 'QUALIVANTA',
      slug: 'qualivanta',
      ownership: 'FSTS_OWNED',
      lifecycle: 'ACTIVE',
      environment: 'DEVELOPMENT',
      owner: 'fsts',
      dataClassification: 'CONFIDENTIAL',
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert('systems', {
      systemId: 'REGIVANTA',
      name: 'REGIVANTA',
      slug: 'regivanta',
      ownership: 'FSTS_OWNED',
      lifecycle: 'ACTIVE',
      environment: 'DEVELOPMENT',
      owner: 'fsts',
      dataClassification: 'CONFIDENTIAL',
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert('services', {
      serviceId: SERVICE,
      systemId: 'QUALIVANTA',
      name: 'QUALIVANTA Notifications',
      lifecycle: 'ACTIVE',
      environment: 'DEVELOPMENT',
      audience: 'internal',
      capabilities: ['resend.send'],
      authorizedTenantIds: [TENANT],
      owner: 'fsts',
      dataClassification: 'CONFIDENTIAL',
      killSwitchEngaged: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  await seedAuthorization(t, {
    principalId: SERVICE,
    principalType: 'SERVICE',
    roles: ['service'],
    serviceIds: [SERVICE],
    systemIds: ['QUALIVANTA'],
    tenantIds: [TENANT],
    environments: ['DEVELOPMENT'],
  });
}

function registration(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    providerSourceId: SOURCE,
    providerMessageId: MESSAGE,
    systemId: 'QUALIVANTA',
    scope: 'TENANT',
    tenantId: TENANT,
    environment: 'DEVELOPMENT',
    serviceId: SERVICE,
    messageRef: 'message-ref-0001',
    correlationId: 'correlation-0001',
    idempotencyKey: 'idempotency-key-0001',
    senderDomain: 'qualivanta.tech',
    ...over,
  };
}

async function registerOwnership(
  t: TestConvex,
  over: Record<string, unknown> = {},
): Promise<{ ownershipId: string; status: string; reconciledEventIds: string[] }> {
  return await t
    .withIdentity(identity(SERVICE))
    .mutation(
      internal.resendWebhooks.registerProviderMessageOwnership,
      registration(over) as never,
    );
}

async function insertOwnership(t: TestConvex, over: OwnershipOverrides = {}): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('providerMessageOwnership', {
      ownershipId: over.ownershipId ?? 'pmo_manual_0001',
      provider: 'RESEND',
      providerSourceId: over.providerSourceId ?? SOURCE,
      providerMessageId: over.providerMessageId ?? MESSAGE,
      systemId: over.systemId ?? 'QUALIVANTA',
      scope: over.scope ?? 'TENANT',
      ...(over.scope === 'SYSTEM' ? {} : { tenantId: over.tenantId ?? TENANT }),
      environment: over.environment ?? 'DEVELOPMENT',
      serviceId: over.serviceId ?? SERVICE,
      messageRef: 'message-ref-0001',
      correlationId: 'correlation-0001',
      idempotencyKey: 'idempotency-key-0001',
      senderDomain: over.senderDomain ?? 'qualivanta.tech',
      ...(over.destinationEndpointId !== undefined
        ? { destinationEndpointId: over.destinationEndpointId }
        : {}),
      status: over.status ?? 'ACTIVE',
      registeredAt: 1,
      ...(over.expiresAt !== undefined ? { expiresAt: over.expiresAt } : {}),
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
  });
}

function acceptArgs(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    providerSourceId: SOURCE,
    providerEventId: EVENT,
    providerMessageId: MESSAGE,
    payloadHash: HASH_A,
    eventType: 'email.delivered',
    senderDomain: 'qualivanta.tech',
    occurredAt: NOW,
    receivedAt: NOW,
    environment: 'DEVELOPMENT',
    ...over,
  };
}

async function accept(
  t: TestConvex,
  over: Record<string, unknown> = {},
): Promise<{ status: string; eventId?: string; reason?: string; forwardStatus?: string }> {
  return await t.mutation(
    internal.resendWebhooks.acceptVerifiedResendEvent,
    acceptArgs(over) as never,
  );
}

async function listEvents(t: TestConvex, serviceId = SERVICE) {
  return await t
    .withIdentity(identity(serviceId))
    .query(internal.resendWebhooks.listResendWebhookEvents, { serviceId });
}

async function listQuarantine(t: TestConvex) {
  const existing = await t.run(async (ctx) => {
    const rows = await ctx.db.query('principalAuthorizations').take(50);
    return rows.some((row) => row.principalId === GLOBAL_ADMIN);
  });
  if (!existing) {
    await seedGlobalAdmin(t);
  }
  return await t
    .withIdentity(identity(GLOBAL_ADMIN))
    .query(internal.resendWebhooks.listResendWebhookQuarantine, { environment: 'DEVELOPMENT' });
}

afterEach(() => {
  process.env.ARMA_RESEND_FORWARDING_ENABLED = 'false';
  delete process.env.API_HUB_OUTBOUND_DELIVERY_DISABLED;
  delete process.env.API_HUB_CONNECTOR_DELIVERY_DISABLED;
});

describe('ownership registration', () => {
  it('registers a tenant-scoped ownership and is idempotent', async () => {
    const t = setup();
    await seedProduct(t);
    const first = await registerOwnership(t);
    expect(first.status).toBe('CREATED');
    expect(first.ownershipId).toMatch(/^pmo_/);
    const second = await registerOwnership(t);
    expect(second.status).toBe('EXISTING');
    expect(second.ownershipId).toBe(first.ownershipId);
  });

  it('rejects a forged system binding (service does not own the system)', async () => {
    const t = setup();
    await seedProduct(t);
    await expect(
      registerOwnership(t, { systemId: 'REGIVANTA', senderDomain: 'regivanta.com' }),
    ).rejects.toThrow();
  });

  it('rejects a sender domain inconsistent with the declared system', async () => {
    const t = setup();
    await seedProduct(t);
    await expect(registerOwnership(t, { senderDomain: 'regivanta.com' })).rejects.toThrow();
  });

  it('rejects a tenant the service is not authorized for', async () => {
    const t = setup();
    await seedProduct(t);
    await expect(registerOwnership(t, { tenantId: 'tenant-other' })).rejects.toThrow();
  });

  it('rejects a system-scoped binding that carries a tenantId', async () => {
    const t = setup();
    await seedProduct(t);
    await expect(registerOwnership(t, { scope: 'SYSTEM', tenantId: TENANT })).rejects.toThrow();
  });

  it('rejects an idempotency key reused for a different provider message', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    await expect(
      registerOwnership(t, { providerMessageId: 'em_00000000000000000000000002' }),
    ).rejects.toThrow();
  });

  it('rejects registration when the service kill switch is engaged', async () => {
    const t = setup();
    await seedProduct(t);
    await t.run(async (ctx) => {
      const service = await ctx.db
        .query('services')
        .withIndex('by_serviceId', (q) => q.eq('serviceId', SERVICE))
        .first();
      await ctx.db.patch(service!._id, { killSwitchEngaged: true });
    });
    await expect(registerOwnership(t)).rejects.toThrow();
  });
});

describe('atomic acceptance and deduplication', () => {
  it('accepts a verified event and stores a redacted normalized event', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    const result = await accept(t);
    expect(result.status).toBe('ACCEPTED');
    expect(result.forwardStatus).toBe('NOT_ENQUEUED');
    expect(result.eventId).toMatch(/^rwe_/);

    const events = await listEvents(t);
    expect(events).toHaveLength(1);
    const stored = events[0]!;
    expect(stored.complianceClaim).toBe('NONE');
    expect(stored.certificationClaim).toBe('NONE');
    const normalized = JSON.parse(stored.normalizedJson) as Record<string, unknown>;
    expect(normalized['schemaVersion']).toBe('1.0.0');
    expect(normalized['systemId']).toBe('QUALIVANTA');
    expect(normalized['tenantId']).toBe(TENANT);
    expect(normalized['eventType']).toBe('email.delivered');
    expect(JSON.stringify(normalized)).not.toMatch(/subject|body|secret/i);
  });

  it('acknowledges an exact replay as DUPLICATE without a second row', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    const first = await accept(t);
    const second = await accept(t);
    expect(second.status).toBe('DUPLICATE');
    expect(second.eventId).toBe(first.eventId);
    expect(await listEvents(t)).toHaveLength(1);
  });

  it('quarantines a same-id different-body delivery as CONFLICT', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    await accept(t);
    const conflict = await accept(t, { payloadHash: HASH_B });
    expect(conflict.status).toBe('CONFLICT');
    expect(conflict.reason).toBe('CONFLICTING_PAYLOAD');
    expect(await listEvents(t)).toHaveLength(1);
    const quarantine = await listQuarantine(t);
    expect(quarantine.some((row) => row.reason === 'CONFLICTING_PAYLOAD')).toBe(true);
  });

  it('serializes concurrent duplicate deliveries to a single durable event', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    const results = await Promise.allSettled([accept(t), accept(t)]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(await listEvents(t)).toHaveLength(1);
  });

  it('preserves distinct per-recipient events for the same message', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    const a = await accept(t, {
      providerEventId: 'msg_00000000000000000000000001',
      recipientDomain: 'example.com',
    });
    const b = await accept(t, {
      providerEventId: 'msg_00000000000000000000000002',
      recipientDomain: 'other.com',
    });
    expect(a.status).toBe('ACCEPTED');
    expect(b.status).toBe('ACCEPTED');
    expect(a.eventId).not.toBe(b.eventId);
    expect(await listEvents(t)).toHaveLength(2);
  });

  it('preserves out-of-order delayed, delivered, and complained events', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    const delayed = await accept(t, {
      providerEventId: 'msg_00000000000000000000000011',
      eventType: 'email.delivery_delayed',
    });
    const delivered = await accept(t, {
      providerEventId: 'msg_00000000000000000000000012',
      eventType: 'email.delivered',
    });
    const complained = await accept(t, {
      providerEventId: 'msg_00000000000000000000000013',
      eventType: 'email.complained',
    });
    expect([delayed.status, delivered.status, complained.status]).toEqual([
      'ACCEPTED',
      'ACCEPTED',
      'ACCEPTED',
    ]);
    const events = await listEvents(t);
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.eventType).sort()).toEqual([
      'email.complained',
      'email.delivered',
      'email.delivery_delayed',
    ]);
  });

  it('supports all five event types', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    const types = [
      'email.delivered',
      'email.bounced',
      'email.complained',
      'email.failed',
      'email.delivery_delayed',
    ];
    for (let i = 0; i < types.length; i += 1) {
      const result = await accept(t, {
        providerEventId: `msg_0000000000000000000000002${i}`,
        eventType: types[i],
      });
      expect(result.status).toBe('ACCEPTED');
    }
    expect(await listEvents(t)).toHaveLength(5);
  });
});

describe('isolation and quarantine', () => {
  it('holds an event with no ownership and reconciles it when ownership arrives', async () => {
    const t = setup();
    await seedProduct(t);
    const held = await accept(t);
    expect(held.status).toBe('HELD');
    expect(held.reason).toBe('UNKNOWN_PROVIDER_MESSAGE');
    expect(await listEvents(t)).toHaveLength(0);
    const quarantine = await listQuarantine(t);
    expect(quarantine.some((row) => row.status === 'HELD')).toBe(true);

    const registered = await registerOwnership(t);
    expect(registered.reconciledEventIds).toHaveLength(1);
    expect(await listEvents(t)).toHaveLength(1);
    const after = await listQuarantine(t);
    expect(after.some((row) => row.status === 'RESOLVED')).toBe(true);
  });

  it('quarantines a revoked ownership', async () => {
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t, { status: 'REVOKED' });
    const result = await accept(t);
    expect(result.status).toBe('QUARANTINED');
    expect(result.reason).toBe('OWNERSHIP_REVOKED');
  });

  it('quarantines an expired ownership', async () => {
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t, { expiresAt: NOW - 1_000 });
    const result = await accept(t);
    expect(result.status).toBe('QUARANTINED');
    expect(result.reason).toBe('OWNERSHIP_EXPIRED');
  });

  it('quarantines a sender domain mismatch', async () => {
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t, { senderDomain: 'qualivanta.tech' });
    const result = await accept(t, { senderDomain: 'regivanta.com' });
    expect(result.status).toBe('QUARANTINED');
    expect(result.reason).toBe('DOMAIN_MISMATCH');
  });

  it('quarantines a system mismatch', async () => {
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t, { systemId: 'QUALIVANTA', senderDomain: 'regivanta.com' });
    const result = await accept(t, { senderDomain: 'regivanta.com' });
    expect(result.status).toBe('QUARANTINED');
    expect(result.reason).toBe('SYSTEM_MISMATCH');
  });

  it('quarantines an environment mismatch', async () => {
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t);
    const result = await accept(t, { environment: 'PREVIEW' });
    expect(result.status).toBe('QUARANTINED');
    expect(result.reason).toBe('ENVIRONMENT_MISMATCH');
  });

  it('quarantines a tenant-scoped ownership with no tenant', async () => {
    const t = setup();
    await seedProduct(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('providerMessageOwnership', {
        ownershipId: 'pmo_no_tenant',
        provider: 'RESEND',
        providerSourceId: SOURCE,
        providerMessageId: MESSAGE,
        systemId: 'QUALIVANTA',
        scope: 'TENANT',
        environment: 'DEVELOPMENT',
        serviceId: SERVICE,
        messageRef: 'message-ref-0001',
        correlationId: 'correlation-0001',
        idempotencyKey: 'idempotency-key-0001',
        senderDomain: 'qualivanta.tech',
        status: 'ACTIVE',
        registeredAt: 1,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    });
    const result = await accept(t);
    expect(result.status).toBe('QUARANTINED');
    expect(result.reason).toBe('TENANT_MISMATCH');
  });

  it('isolates separate provider sources for the same provider message id', async () => {
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t, { providerSourceId: 'resend-source-dev-0001' });
    // A different source has no ownership for the same message id.
    const other = await accept(t, { providerSourceId: 'resend-source-dev-0002' });
    expect(other.status).toBe('HELD');
    const own = await accept(t, { providerSourceId: 'resend-source-dev-0001' });
    expect(own.status).toBe('ACCEPTED');
  });
});

describe('forwarding dispositions', () => {
  async function seedEndpoint(
    t: TestConvex,
    over: { url?: string; allowListed?: boolean; active?: boolean } = {},
  ): Promise<string> {
    const endpointId = 'whe_00000000000000000000000001';
    await t.run(async (ctx) => {
      await ctx.db.insert('webhookEndpoints', {
        endpointId,
        serviceId: SERVICE,
        url: over.url ?? 'https://api.qualivanta.tech/webhooks/resend',
        secretRef: 'secret-ref-0001',
        allowListed: over.allowListed ?? true,
        active: over.active ?? true,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    return endpointId;
  }

  it('does not forward when forwarding is disabled (default)', async () => {
    const t = setup();
    await seedProduct(t);
    const endpointId = await seedEndpoint(t);
    await insertOwnership(t, { destinationEndpointId: endpointId });
    const result = await accept(t);
    expect(result.forwardStatus).toBe('NOT_ENQUEUED');
    const deliveries = await t.run(async (ctx) => await ctx.db.query('webhookDeliveries').take(10));
    expect(deliveries).toHaveLength(0);
  });

  it('enqueues a delivery to an allowlisted HTTPS destination when enabled', async () => {
    process.env.ARMA_RESEND_FORWARDING_ENABLED = 'true';
    const t = setup();
    await seedProduct(t);
    const endpointId = await seedEndpoint(t);
    await insertOwnership(t, { destinationEndpointId: endpointId });
    const result = await accept(t);
    expect(result.forwardStatus).toBe('ENQUEUED');
    const deliveries = await t.run(async (ctx) => await ctx.db.query('webhookDeliveries').take(10));
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.endpointId).toBe(endpointId);
    expect(deliveries[0]!.status).toBe('PENDING');
  });

  it('holds with no destination when forwarding is enabled but none is configured', async () => {
    process.env.ARMA_RESEND_FORWARDING_ENABLED = 'true';
    const t = setup();
    await seedProduct(t);
    await insertOwnership(t);
    const result = await accept(t);
    expect(result.forwardStatus).toBe('HELD_NO_DESTINATION');
    const deliveries = await t.run(async (ctx) => await ctx.db.query('webhookDeliveries').take(10));
    expect(deliveries).toHaveLength(0);
  });

  it('refuses to forward to a non-allowlisted or private destination', async () => {
    process.env.ARMA_RESEND_FORWARDING_ENABLED = 'true';
    const t = setup();
    await seedProduct(t);
    const endpointId = await seedEndpoint(t, { url: 'https://127.0.0.1/internal' });
    await insertOwnership(t, { destinationEndpointId: endpointId });
    const result = await accept(t);
    expect(result.forwardStatus).toBe('HELD_NO_DESTINATION');
    const quarantine = await listQuarantine(t);
    expect(quarantine.some((row) => row.reason === 'DESTINATION_NOT_ALLOWED')).toBe(true);
    const deliveries = await t.run(async (ctx) => await ctx.db.query('webhookDeliveries').take(10));
    expect(deliveries).toHaveLength(0);
  });

  it('honors the existing outbound delivery kill switch', async () => {
    process.env.ARMA_RESEND_FORWARDING_ENABLED = 'true';
    process.env.API_HUB_OUTBOUND_DELIVERY_DISABLED = 'true';
    const t = setup();
    await seedProduct(t);
    const endpointId = await seedEndpoint(t);
    await insertOwnership(t, { destinationEndpointId: endpointId });
    const result = await accept(t);
    expect(result.forwardStatus).toBe('NOT_ENQUEUED');
  });
});

describe('retention and non-claims', () => {
  it('purges expired events and quarantine rows for a global admin', async () => {
    const t = setup();
    await seedProduct(t);
    await seedGlobalAdmin(t);
    await registerOwnership(t);
    await accept(t);
    const purged = await t
      .withIdentity(identity(GLOBAL_ADMIN))
      .mutation(internal.resendWebhooks.purgeExpiredResendWebhooks, { now: NOW + 1e15 });
    expect(purged.eventsPurged).toBe(1);
  });

  it('records non-claims on ownership and event rows', async () => {
    const t = setup();
    await seedProduct(t);
    await registerOwnership(t);
    await accept(t);
    const ownership = await t.run(async (ctx) => {
      const rows = await ctx.db.query('providerMessageOwnership').take(10);
      return rows[0]!;
    });
    expect(ownership.complianceClaim).toBe('NONE');
    expect(ownership.certificationClaim).toBe('NONE');
    const events = await listEvents(t);
    expect(events[0]!.complianceClaim).toBe('NONE');
    expect(events[0]!.certificationClaim).toBe('NONE');
  });
});
