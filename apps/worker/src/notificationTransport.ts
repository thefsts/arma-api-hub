// ARMA API Hub — notification transport + delivery acknowledgement
// (Phase 9, Chat 3).
//
// The Hub already owns a centralized, signature-verified Resend WEBHOOK
// RECEIVER (`convex/resendWebhooks.ts`). This module adds the missing outbound
// half: a transport that sends a notification through the approved provider and
// returns the provider message id, so the receiver can later bind the provider's
// delivery events to the exact message the Hub sent.
//
// FAIL CLOSED: outbound activation is DISABLED by default. The transport is
// only constructed when it is explicitly enabled AND outbound delivery is not
// disabled AND an explicit endpoint + credential are configured. There is no
// default provider URL and no fallback. When disabled, `send` returns
// `{ status: 'DISABLED' }` and performs no network call — no real email is ever
// sent by a disabled or unconfigured transport.
//
// DELIVERY ACKNOWLEDGEMENT: a notification is only ACKNOWLEDGED when the
// provider's own delivery event says `email.delivered`. Delayed, bounced,
// complained and failed events are preserved as distinct states (see
// `@arma/observability` notification mapping) so a bounce is never reported as
// a delivery and a complaint is never silently dropped.

import type { ApiHubConfig } from '@arma/config';
import { isOutboundDeliveryEnabled } from '@arma/config';
import {
  notificationOutcome,
  notificationStateForResendEvent,
  type NotificationDeliveryState,
  type NotificationOutcome,
} from '@arma/observability';

/** A notification to deliver through the approved provider. */
export interface NotificationMessage {
  /** Hub-side notification identity (stable across retries). */
  readonly notificationId: string;
  /** Idempotency key presented to the provider so a retry is deduplicated. */
  readonly idempotencyKey: string;
  /** Recipient address. */
  readonly recipient: string;
  /** Verified sender address (must be on an approved sender domain). */
  readonly from: string;
  readonly subject: string;
  readonly bodyText: string;
  readonly correlationId: string;
  readonly environment: 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';
  /** Sending system identity (mirrors the Resend system registry). */
  readonly systemId: string;
  readonly tenantId?: string;
}

export type NotificationSendStatus = 'SENT' | 'DISABLED' | 'REJECTED' | 'FAILED';

export interface NotificationSendResult {
  readonly status: NotificationSendStatus;
  /** Provider message id returned by the send response (bind for webhooks). */
  readonly providerMessageId?: string;
  readonly errorCode?: string;
}

/** The outbound notification transport contract. */
export interface NotificationTransport {
  readonly enabled: boolean;
  send(message: NotificationMessage): Promise<NotificationSendResult>;
}

/**
 * A transport that never sends. This is the default: outbound notification
 * activation remains disabled until it is explicitly authorized.
 */
export class DisabledNotificationTransport implements NotificationTransport {
  readonly enabled = false;

  async send(): Promise<NotificationSendResult> {
    return { status: 'DISABLED', errorCode: 'NOTIFICATION_TRANSPORT_DISABLED' };
  }
}

export interface HttpNotificationTransportDeps {
  /** Explicit provider send endpoint (no default). */
  readonly endpoint: string;
  /** Provider credential (secret; env only, never logged). */
  readonly apiKey: string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
}

/**
 * HTTP notification transport for the approved provider.
 *
 * The provider message id from the send response is returned so the Hub can
 * register provider-message ownership and reconcile the provider's webhook
 * delivery events against this exact message. A send that returns a non-2xx or
 * a body without an id is a FAILURE — never reported as sent.
 */
export class HttpNotificationTransport implements NotificationTransport {
  readonly enabled = true;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: HttpNotificationTransportDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  async send(message: NotificationMessage): Promise<NotificationSendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.deps.timeoutMs);
    try {
      const response = await this.fetchImpl(this.deps.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.deps.apiKey}`,
          // Provider-side dedupe: a retry with the same key cannot send twice.
          'idempotency-key': message.idempotencyKey,
        },
        body: JSON.stringify({
          from: message.from,
          to: [message.recipient],
          subject: message.subject,
          text: message.bodyText,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        return { status: 'FAILED', errorCode: `NOTIFICATION_HTTP_${response.status}` };
      }
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      const id = body !== null && typeof body['id'] === 'string' ? (body['id'] as string) : null;
      if (id === null || id.length === 0) {
        return { status: 'FAILED', errorCode: 'NOTIFICATION_NO_PROVIDER_ID' };
      }
      return { status: 'SENT', providerMessageId: id };
    } catch {
      // Ambiguous: the provider may have accepted the message. Classified as
      // FAILED for the caller, but the idempotency key makes a retry safe.
      return { status: 'FAILED', errorCode: 'NOTIFICATION_TRANSPORT_ERROR' };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Load the notification transport. Returns the DISABLED transport unless the
 * transport is explicitly enabled AND outbound delivery is permitted AND an
 * endpoint + credential are configured. Never throws: a misconfigured transport
 * degrades to disabled rather than sending with a missing credential.
 */
export function loadNotificationTransport(config: ApiHubConfig): NotificationTransport {
  if (config.API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED !== true) {
    return new DisabledNotificationTransport();
  }
  if (!isOutboundDeliveryEnabled(config)) {
    return new DisabledNotificationTransport();
  }
  const endpoint = config.API_HUB_DEV_NOTIFICATION_ENDPOINT;
  const apiKey = config.API_HUB_DEV_NOTIFICATION_AUTH_TOKEN;
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    return new DisabledNotificationTransport();
  }
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    return new DisabledNotificationTransport();
  }
  return new HttpNotificationTransport({
    endpoint,
    apiKey,
    timeoutMs: config.API_HUB_DEV_REQUEST_TIMEOUT_MS,
  });
}

/**
 * Single runtime call site for sending a notification through a transport.
 *
 * Fail closed: a disabled transport performs no network call and returns
 * `DISABLED`. This is the only function a runtime path should call to send a
 * notification, so the disabled-by-default gate cannot be bypassed by calling
 * `send` directly on a transport that reports `enabled === false`.
 */
export async function dispatchNotification(
  transport: NotificationTransport,
  message: NotificationMessage,
): Promise<NotificationSendResult> {
  if (!transport.enabled) {
    return { status: 'DISABLED', errorCode: 'NOTIFICATION_TRANSPORT_DISABLED' };
  }
  return transport.send(message);
}

/**
 * The notification delivery acknowledgement derived from a provider event.
 *
 * `email.delivered` is the ONLY event that acknowledges delivery. A delayed
 * event stays PENDING; a bounce, complaint or failure is a terminal FAILED
 * outcome that must be observable. An unknown event type is not acknowledged
 * and not classified as a failure — it is `undefined` so the caller records it
 * as an unclassified observation rather than inventing a state.
 */
export interface NotificationAcknowledgement {
  readonly state: NotificationDeliveryState;
  readonly outcome: NotificationOutcome;
  readonly acknowledged: boolean;
}

export function notificationAcknowledgementForEvent(
  eventType: string,
): NotificationAcknowledgement | undefined {
  const state = notificationStateForResendEvent(eventType);
  if (state === undefined) return undefined;
  const outcome = notificationOutcome(state);
  return { state, outcome, acknowledged: outcome === 'ACKNOWLEDGED' };
}
