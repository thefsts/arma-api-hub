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

The mapping lives in `packages/observability/src/notification.ts` and is
unit tested, along with the outbound transport and its acknowledgement helper
(`tests/unit/notification-transport.test.ts`). The receiver does not call the
mapping; stored webhook events keep their original event type. The outbound
transport is complete and fail-closed (disabled by default) but no Hub runtime
path originates a notification yet.

## Reconciliation

An event with no ownership record is held, never routed, and is reconciled when
ownership is registered. A conflicting replay is quarantined. Nothing is resent
automatically. Activation and live verification have not been performed.
