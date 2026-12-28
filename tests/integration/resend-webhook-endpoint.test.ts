// Integration tests for the shared Resend webhook HTTP boundary.
//
// These drive the REAL `convex/http.ts` routes through convex-test's `t.fetch`
// (the actual httpRouter + httpAction + internal Node verifier action +
// durable mutations), proving the whole path from a signed Svix request to a
// persisted, deduplicated event.
//
// Every fixture is synthetic and DEVELOPMENT-scoped. The signing secret is
// assembled at runtime so no literal credential appears in the source tree.
// No live webhook is registered and no real email is sent.

import { createHmac } from 'node:crypto';

import { afterEach, describe, expect, it } from 'vitest';

import { setup, seedAuthorization, type TestConvex } from '../convex/helpers.js';

const SIGNING_KEY = ['synthetic', 'resend', 'signing', 'key', '0001'].join('-');
const OWNERSHIP_TOKEN = ['synthetic', 'resend', 'ownership', 'token', '0001'].join('-');
const SOURCE = 'resend-source-dev-0001';
const BOUNDARY_SERVICE = 'api-hub-webhook-boundary';
const SERVICE = 'qualivanta-notifications';
const TENANT = 'tenant-alpha';
const MESSAGE = 'em_00000000000000000000000001';
const EVENT = 'msg_00000000000000000000000001';

process.env.ARMA_ENVIRONMENT = 'DEVELOPMENT';
process.env.ARMA_RESEND_WEBHOOK_ENABLED = 'true';
process.env.ARMA_RESEND_FORWARDING_ENABLED = 'false';
process.env.ARMA_RESEND_SOURCE_ID = SOURCE;
process.env.ARMA_RESEND_OWNERSHIP_AUTH_TOKEN = OWNERSHIP_TOKEN;
process.env.ARMA_RESEND_OWNERSHIP_SERVICE_ID = BOUNDARY_SERVICE;
process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from(SIGNING_KEY, 'utf8').toString('base64')}`;
delete process.env.API_HUB_OUTBOUND_DELIVERY_DISABLED;
delete process.env.API_HUB_CONNECTOR_DELIVERY_DISABLED;

interface HttpResult {
  status: number;
  body: Record<string, unknown>;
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
    await ctx.db.insert('services', {
      serviceId: SERVICE,
      systemId: 'QUALIVANTA',
      name: 'QUALIVANTA Notifications',
      lifecycle: 'ACTIVE',
      environment: 'DEVELOPMENT',
      audience: 'INTERNAL',
      capabilities: ['email.send'],
      authorizedTenantIds: [TENANT],
      owner: 'fsts',
      dataClassification: 'CONFIDENTIAL',
      killSwitchEngaged: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  // The HTTP boundary acts as a SERVICE principal delegated to the owning
  // service in DEVELOPMENT.
  await seedAuthorization(t, {
    principalId: BOUNDARY_SERVICE,
    principalType: 'SERVICE',
    roles: ['service'],
    global: false,
    serviceIds: [SERVICE],
    environments: ['DEVELOPMENT'],
  });
}

function sign(svixId: string, timestamp: string, rawBody: string, key = SIGNING_KEY): string {
  const digest = createHmac('sha256', key)
    .update(`${svixId}.${timestamp}.${rawBody}`)
    .digest('base64');
  return `v1,${digest}`;
}

function eventBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'email.delivered',
    created_at: new Date().toISOString(),
    data: {
      email_id: MESSAGE,
      from: 'notifications@qualivanta.tech',
      to: ['recipient@example.com'],
    },
    ...over,
  };
}

interface SignedOptions {
  svixId?: string;
  timestamp?: string;
  key?: string;
  signatureOverride?: string;
  omitHeaders?: boolean;
}

async function postSigned(
  t: TestConvex,
  rawBody: string,
  options: SignedOptions = {},
): Promise<HttpResult> {
  const svixId = options.svixId ?? EVENT;
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.omitHeaders !== true) {
    headers['svix-id'] = svixId;
    headers['svix-timestamp'] = timestamp;
    headers['svix-signature'] =
      options.signatureOverride ?? sign(svixId, timestamp, rawBody, options.key);
  }
  const response = await t.fetch('/v1/webhooks/resend', {
    method: 'POST',
    headers,
    body: rawBody,
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

function ownershipBody(over: Record<string, unknown> = {}): Record<string, unknown> {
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

async function postOwnership(
  t: TestConvex,
  body: unknown,
  token: string | null = OWNERSHIP_TOKEN,
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  const response = await t.fetch('/v1/webhooks/resend/ownership', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

afterEach(() => {
  process.env.ARMA_RESEND_WEBHOOK_ENABLED = 'true';
  process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from(SIGNING_KEY, 'utf8').toString('base64')}`;
});

describe('resend webhook boundary — configuration guards', () => {
  it('returns 404 when the receiver flag is disabled', async () => {
    process.env.ARMA_RESEND_WEBHOOK_ENABLED = 'false';
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody());
    const result = await postSigned(t, raw);
    expect(result.status).toBe(404);
    expect(result.body['error']).toBe('WEBHOOK_RECEIVER_DISABLED');
  });

  it('returns 401 when signature headers are missing', async () => {
    const t = setup();
    await seedProduct(t);
    const result = await postSigned(t, JSON.stringify(eventBody()), { omitHeaders: true });
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('MISSING_SIGNATURE_HEADERS');
  });

  it('returns 503 when the signing secret is not configured', async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    const t = setup();
    await seedProduct(t);
    const result = await postSigned(t, JSON.stringify(eventBody()));
    expect(result.status).toBe(503);
    expect(result.body['error']).toBe('SECRET_UNCONFIGURED');
  });

  it('returns 401 for an invalid signature', async () => {
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody());
    const result = await postSigned(t, raw, { key: 'wrong-signing-key-0001' });
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('SIGNATURE_INVALID');
  });

  it('returns 401 for a stale timestamp', async () => {
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody());
    const stale = String(Math.floor(Date.now() / 1000) - 1_000);
    const result = await postSigned(t, raw, { timestamp: stale });
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('STALE_TIMESTAMP');
  });

  it('rejects a tampered body (signature over a different payload)', async () => {
    const t = setup();
    await seedProduct(t);
    const original = JSON.stringify(eventBody());
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = sign(EVENT, timestamp, original);
    const tampered = JSON.stringify(eventBody({ type: 'email.bounced' }));
    const result = await postSigned(t, tampered, { timestamp, signatureOverride: signature });
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('SIGNATURE_INVALID');
  });

  it('returns 400 for a malformed body with a valid signature', async () => {
    const t = setup();
    await seedProduct(t);
    const result = await postSigned(t, 'not-json');
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_BODY');
  });

  it('returns 400 for an unsupported event type', async () => {
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody({ type: 'email.opened' }));
    const result = await postSigned(t, raw);
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_EVENT');
  });

  it('returns 413 for an oversized body', async () => {
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody({ padding: 'x'.repeat(70_000) }));
    const result = await postSigned(t, raw);
    expect(result.status).toBe(413);
    expect(result.body['error']).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('resend webhook boundary — durable acceptance', () => {
  it('holds a verified event with no ownership record and returns 202', async () => {
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody());
    const result = await postSigned(t, raw);
    expect(result.status).toBe(202);
    expect(result.body['status']).toBe('HELD');
    expect(result.body['reason']).toBe('UNKNOWN_PROVIDER_MESSAGE');
  });

  it('accepts, deduplicates, and conflicts through the real boundary', async () => {
    const t = setup();
    await seedProduct(t);
    const registered = await postOwnership(t, ownershipBody());
    expect(registered.status).toBe(200);
    expect(registered.body['status']).toBe('CREATED');

    const raw = JSON.stringify(eventBody());
    const accepted = await postSigned(t, raw);
    expect(accepted.status).toBe(200);
    expect(accepted.body['status']).toBe('ACCEPTED');
    expect(accepted.body['forwardStatus']).toBe('NOT_ENQUEUED');
    expect(accepted.body['eventId']).toMatch(/^rwe_/);

    // Exact replay of the same signed payload is a duplicate, not a new row.
    const replay = await postSigned(t, raw);
    expect(replay.status).toBe(200);
    expect(replay.body['status']).toBe('DUPLICATE');
    expect(replay.body['eventId']).toBe(accepted.body['eventId']);

    // Same Svix event id with a different body is a conflict.
    const different = JSON.stringify(eventBody({ type: 'email.bounced' }));
    const conflict = await postSigned(t, different);
    expect(conflict.status).toBe(409);
    expect(conflict.body['status']).toBe('CONFLICT');

    const stored = await t.run(async (ctx) => await ctx.db.query('resendWebhookEvents').take(10));
    expect(stored).toHaveLength(1);
  });

  it('supports all five subscribed event types through the boundary', async () => {
    const t = setup();
    await seedProduct(t);
    await postOwnership(t, ownershipBody());
    const types = [
      'email.delivered',
      'email.bounced',
      'email.complained',
      'email.failed',
      'email.delivery_delayed',
    ];
    for (let i = 0; i < types.length; i += 1) {
      const raw = JSON.stringify(eventBody({ type: types[i] }));
      const result = await postSigned(t, raw, {
        svixId: `msg_0000000000000000000000003${i}`,
      });
      expect(result.status).toBe(200);
      expect(result.body['status']).toBe('ACCEPTED');
    }
    const stored = await t.run(async (ctx) => await ctx.db.query('resendWebhookEvents').take(10));
    expect(stored).toHaveLength(5);
  });

  it('reconciles a previously held event when ownership is registered', async () => {
    const t = setup();
    await seedProduct(t);
    const raw = JSON.stringify(eventBody());
    const held = await postSigned(t, raw);
    expect(held.status).toBe(202);

    const registered = await postOwnership(t, ownershipBody());
    expect(registered.status).toBe(200);
    expect(registered.body['reconciledEventIds']).toHaveLength(1);

    const stored = await t.run(async (ctx) => await ctx.db.query('resendWebhookEvents').take(10));
    expect(stored).toHaveLength(1);
  });
});

describe('resend webhook boundary — ownership registration', () => {
  it('requires the boundary bearer token', async () => {
    const t = setup();
    await seedProduct(t);
    const result = await postOwnership(t, ownershipBody(), null);
    expect(result.status).toBe(401);
    expect(result.body['error']).toBe('UNAUTHORIZED');
  });

  it('rejects unknown fields', async () => {
    const t = setup();
    await seedProduct(t);
    const result = await postOwnership(t, { ...ownershipBody(), unexpected: 'value' });
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('UNKNOWN_FIELD');
  });

  it('rejects a forged system binding', async () => {
    const t = setup();
    await seedProduct(t);
    const result = await postOwnership(
      t,
      ownershipBody({ systemId: 'REGIVANTA', senderDomain: 'regivanta.com' }),
    );
    expect(result.status).toBe(409);
    expect(result.body['error']).toBe('OWNERSHIP_REJECTED');
  });

  it('rejects an invalid system value', async () => {
    const t = setup();
    await seedProduct(t);
    const result = await postOwnership(t, ownershipBody({ systemId: 'UNKNOWN_SYSTEM' }));
    expect(result.status).toBe(400);
    expect(result.body['error']).toBe('INVALID_SYSTEM');
  });
});
