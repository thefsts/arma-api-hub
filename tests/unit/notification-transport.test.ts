// Unit: outbound notification transport + delivery acknowledgement (Phase 9,
// Chat 3, task 1A.8).
//
// Pins the fail-closed behaviour of the outbound notification transport and the
// provider-event -> acknowledgement mapping. No network call is made unless the
// transport is explicitly enabled, outbound delivery is permitted, and an
// endpoint + credential are configured.

import { describe, expect, it } from 'vitest';
import type { ApiHubConfig } from '@arma/config';
import {
  DisabledNotificationTransport,
  HttpNotificationTransport,
  dispatchNotification,
  loadNotificationTransport,
  notificationAcknowledgementForEvent,
  type NotificationMessage,
} from '../../apps/worker/src/notificationTransport.js';

const MESSAGE: NotificationMessage = {
  notificationId: 'ntf_00000001',
  idempotencyKey: 'idem-ntf-00000001',
  recipient: 'ops@example.test',
  from: 'alerts@example.test',
  subject: 'Operational alert',
  bodyText: 'A synthetic test notification.',
  correlationId: 'corr_00000001',
  environment: 'DEVELOPMENT',
  systemId: 'svc-a',
};

function config(overrides: Record<string, unknown> = {}): ApiHubConfig {
  return {
    API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED: false,
    API_HUB_OUTBOUND_DELIVERY_DISABLED: true,
    API_HUB_DEV_NOTIFICATION_ENDPOINT: undefined,
    API_HUB_DEV_NOTIFICATION_AUTH_TOKEN: undefined,
    API_HUB_DEV_REQUEST_TIMEOUT_MS: 5000,
    ...overrides,
  } as unknown as ApiHubConfig;
}

describe('loadNotificationTransport \u2014 fail closed', () => {
  it('returns a disabled transport by default', async () => {
    const transport = loadNotificationTransport(config());
    expect(transport.enabled).toBe(false);
    expect(await transport.send()).toEqual({
      status: 'DISABLED',
      errorCode: 'NOTIFICATION_TRANSPORT_DISABLED',
    });
  });

  it('stays disabled when enabled but outbound delivery is disabled', () => {
    const transport = loadNotificationTransport(
      config({
        API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED: true,
        API_HUB_OUTBOUND_DELIVERY_DISABLED: true,
        API_HUB_DEV_NOTIFICATION_ENDPOINT: 'https://example.test/send',
        API_HUB_DEV_NOTIFICATION_AUTH_TOKEN: 'synthetic-token',
      }),
    );
    expect(transport.enabled).toBe(false);
  });

  it('stays disabled when the endpoint or credential is missing', () => {
    const noEndpoint = loadNotificationTransport(
      config({
        API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED: true,
        API_HUB_OUTBOUND_DELIVERY_DISABLED: false,
        API_HUB_DEV_NOTIFICATION_AUTH_TOKEN: 'synthetic-token',
      }),
    );
    const noToken = loadNotificationTransport(
      config({
        API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED: true,
        API_HUB_OUTBOUND_DELIVERY_DISABLED: false,
        API_HUB_DEV_NOTIFICATION_ENDPOINT: 'https://example.test/send',
      }),
    );
    expect(noEndpoint.enabled).toBe(false);
    expect(noToken.enabled).toBe(false);
  });

  it('is enabled only when every gate is satisfied', () => {
    const transport = loadNotificationTransport(
      config({
        API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED: true,
        API_HUB_OUTBOUND_DELIVERY_DISABLED: false,
        API_HUB_DEV_NOTIFICATION_ENDPOINT: 'https://example.test/send',
        API_HUB_DEV_NOTIFICATION_AUTH_TOKEN: 'synthetic-token',
      }),
    );
    expect(transport.enabled).toBe(true);
  });
});

describe('HttpNotificationTransport \u2014 send', () => {
  it('sends with an idempotency key and returns the provider message id', async () => {
    let seenHeaders: Record<string, string> = {};
    let seenBody: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: 're_123' }), { status: 200 });
    }) as unknown as typeof fetch;
    const transport = new HttpNotificationTransport({
      endpoint: 'https://example.test/send',
      apiKey: 'synthetic-token',
      timeoutMs: 1000,
      fetchImpl,
    });
    const result = await transport.send(MESSAGE);
    expect(result).toEqual({ status: 'SENT', providerMessageId: 're_123' });
    expect(seenHeaders['idempotency-key']).toBe(MESSAGE.idempotencyKey);
    expect(seenHeaders['authorization']).toBe('Bearer synthetic-token');
    expect(seenBody['to']).toEqual([MESSAGE.recipient]);
  });

  it('reports a non-2xx response as FAILED', async () => {
    const fetchImpl = (async () =>
      new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const transport = new HttpNotificationTransport({
      endpoint: 'https://example.test/send',
      apiKey: 'synthetic-token',
      timeoutMs: 1000,
      fetchImpl,
    });
    const result = await transport.send(MESSAGE);
    expect(result).toEqual({ status: 'FAILED', errorCode: 'NOTIFICATION_HTTP_500' });
  });

  it('reports a missing provider id as FAILED', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    const transport = new HttpNotificationTransport({
      endpoint: 'https://example.test/send',
      apiKey: 'synthetic-token',
      timeoutMs: 1000,
      fetchImpl,
    });
    const result = await transport.send(MESSAGE);
    expect(result).toEqual({ status: 'FAILED', errorCode: 'NOTIFICATION_NO_PROVIDER_ID' });
  });

  it('reports a thrown transport error as FAILED', async () => {
    const fetchImpl = (async () => {
      throw new Error('boom');
    }) as unknown as typeof fetch;
    const transport = new HttpNotificationTransport({
      endpoint: 'https://example.test/send',
      apiKey: 'synthetic-token',
      timeoutMs: 1000,
      fetchImpl,
    });
    const result = await transport.send(MESSAGE);
    expect(result).toEqual({ status: 'FAILED', errorCode: 'NOTIFICATION_TRANSPORT_ERROR' });
  });
});

describe('dispatchNotification \u2014 single call site', () => {
  it('never sends through a disabled transport', async () => {
    const transport = new DisabledNotificationTransport();
    const result = await dispatchNotification(transport, MESSAGE);
    expect(result).toEqual({
      status: 'DISABLED',
      errorCode: 'NOTIFICATION_TRANSPORT_DISABLED',
    });
  });

  it('delegates to an enabled transport', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ id: 're_456' }), { status: 200 })) as unknown as typeof fetch;
    const transport = new HttpNotificationTransport({
      endpoint: 'https://example.test/send',
      apiKey: 'synthetic-token',
      timeoutMs: 1000,
      fetchImpl,
    });
    const result = await dispatchNotification(transport, MESSAGE);
    expect(result).toEqual({ status: 'SENT', providerMessageId: 're_456' });
  });
});

describe('notificationAcknowledgementForEvent', () => {
  it('acknowledges only email.delivered', () => {
    expect(notificationAcknowledgementForEvent('email.delivered')).toEqual({
      state: 'DELIVERED',
      outcome: 'ACKNOWLEDGED',
      acknowledged: true,
    });
    expect(notificationAcknowledgementForEvent('email.delivery_delayed')).toEqual({
      state: 'DELAYED',
      outcome: 'PENDING',
      acknowledged: false,
    });
    expect(notificationAcknowledgementForEvent('email.bounced')).toEqual({
      state: 'BOUNCED',
      outcome: 'FAILED',
      acknowledged: false,
    });
    expect(notificationAcknowledgementForEvent('email.complained')).toEqual({
      state: 'COMPLAINED',
      outcome: 'FAILED',
      acknowledged: false,
    });
    expect(notificationAcknowledgementForEvent('email.failed')).toEqual({
      state: 'FAILED',
      outcome: 'FAILED',
      acknowledged: false,
    });
  });

  it('returns undefined for an unknown event type', () => {
    expect(notificationAcknowledgementForEvent('email.opened')).toBeUndefined();
  });
});
