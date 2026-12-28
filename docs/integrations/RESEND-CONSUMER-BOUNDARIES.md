# Resend Receiver: Consumer Boundaries and Reconciliation

The receiver is unchanged by this work. `RESEND-WEBHOOK.md` and
`RESEND-PR15-HANDOFF.md` remain authoritative for routes, verification,
ownership, deduplication and per-product contracts.

## Boundaries

| System | Domain | May do | May not do |
| --- | --- | --- | --- |
| QUALIVANTA | `qualivanta.tech` | Register its own message ids; consume its events | Read other systems' events |
| REGIVANTA | `regivanta.com` | Same; keeps `notificationDelivery` semantics | Receive financial conclusions from the Hub |
| OPERON CRM | `operoncrm.com` | Same, once it has a service identity | Have the Hub read its database |

## Event distinctions

| Resend event | Notification state | Outcome |
| --- | --- | --- |
| `email.delivered` | delivered | ACKNOWLEDGED |
| `email.delivery_delayed` | delayed | PENDING |
| `email.bounced` | bounced | FAILED |
| `email.complained` | complained | FAILED |
| `email.failed` | failed | FAILED |

The mapping lives in `packages/observability/src/notification.ts`. It is unit
tested but the receiver does not call it, and no runtime path sends a
notification. Stored webhook events keep their original event type.

## Reconciliation

An event with no ownership record is held, never routed, and is reconciled when
ownership is registered. A conflicting replay is quarantined. Nothing is resent
automatically. Activation and live verification have not been performed.
