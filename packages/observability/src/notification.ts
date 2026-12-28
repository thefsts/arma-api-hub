// ARMA API Hub — notification delivery states (Phase 9, Chat 3).
//
// The centralized Resend webhook receiver records provider email events. This
// module maps those provider event types onto a small, closed notification
// delivery state so the Hub can distinguish a delivered email from a delayed,
// bounced, complained or failed one — and so a delivery acknowledgement is only
// recorded for an email the provider confirmed as delivered.
//
// This is a pure mapping: no I/O, no clock reads.

/** Closed set of notification delivery states derived from provider events. */
export const NOTIFICATION_DELIVERY_STATES = [
  'DELIVERED',
  'DELAYED',
  'BOUNCED',
  'COMPLAINED',
  'FAILED',
] as const;

export type NotificationDeliveryState = (typeof NOTIFICATION_DELIVERY_STATES)[number];

/**
 * Mapping from the supported Resend email event types to the Hub's notification
 * delivery state. Mirrors `RESEND_SUPPORTED_EVENT_TYPES` in the receiver.
 */
export const RESEND_EVENT_TO_NOTIFICATION_STATE: Readonly<
  Record<string, NotificationDeliveryState>
> = {
  'email.delivered': 'DELIVERED',
  'email.delivery_delayed': 'DELAYED',
  'email.bounced': 'BOUNCED',
  'email.complained': 'COMPLAINED',
  'email.failed': 'FAILED',
};

/** Map a Resend event type to a notification delivery state, or undefined. */
export function notificationStateForResendEvent(
  eventType: string,
): NotificationDeliveryState | undefined {
  return RESEND_EVENT_TO_NOTIFICATION_STATE[eventType];
}

/** Coarse notification outcome used to decide acknowledgement and escalation. */
export const NOTIFICATION_OUTCOMES = ['ACKNOWLEDGED', 'PENDING', 'FAILED'] as const;
export type NotificationOutcome = (typeof NOTIFICATION_OUTCOMES)[number];

/**
 * Classify a delivery state:
 *   DELIVERED              -> ACKNOWLEDGED (provider confirmed delivery)
 *   DELAYED                -> PENDING      (still in flight; not yet delivered)
 *   BOUNCED/COMPLAINED/FAILED -> FAILED    (terminal, observable failure)
 */
export const NOTIFICATION_OUTCOME_BY_STATE: Readonly<
  Record<NotificationDeliveryState, NotificationOutcome>
> = {
  DELIVERED: 'ACKNOWLEDGED',
  DELAYED: 'PENDING',
  BOUNCED: 'FAILED',
  COMPLAINED: 'FAILED',
  FAILED: 'FAILED',
};

export function notificationOutcome(state: NotificationDeliveryState): NotificationOutcome {
  return NOTIFICATION_OUTCOME_BY_STATE[state];
}

/** True only when the provider confirmed delivery. */
export function isNotificationAcknowledged(state: NotificationDeliveryState): boolean {
  return NOTIFICATION_OUTCOME_BY_STATE[state] === 'ACKNOWLEDGED';
}

/** True when the state is a terminal, observable failure. */
export function isNotificationFailed(state: NotificationDeliveryState): boolean {
  return NOTIFICATION_OUTCOME_BY_STATE[state] === 'FAILED';
}
