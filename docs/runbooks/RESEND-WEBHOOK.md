# Runbook — Shared Resend Webhook Receiver

## Scope

Operational runbook for the centralized Resend/Svix webhook receiver serving
QUALIVANTA, REGIVANTA and OPERON CRM from one shared endpoint in `convex/http.ts`.
This runbook covers safe enablement in DEVELOPMENT, verification, incident
response and rollback. Live activation in any environment requires PM approval
and a controlled change; this runbook does not authorize it by itself.

## Preconditions before enabling

1. Confirm the actual HTTP Actions URL of the API Hub Convex deployment in its
   deployment settings. Do not assume the planned URL.
2. Set `ARMA_ENVIRONMENT` to the exact target environment (`DEVELOPMENT` for
   any approved development trial). Never point a development deployment at
   production payloads.
3. Provision `RESEND_WEBHOOK_SECRET` server-side from the Resend dashboard's
   endpoint signing secret. Never commit it or paste it into a ticket.
4. Set `ARMA_RESEND_SOURCE_ID` to the provider account/source identifier that
   senders use when registering ownership.
5. Provision `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` and
   `ARMA_RESEND_OWNERSHIP_SERVICE_ID`, and ensure the boundary service has an
   active SERVICE authorization binding delegated to each owning service in the
   target environment.
6. Leave `ARMA_RESEND_WEBHOOK_ENABLED=false` and
   `ARMA_RESEND_FORWARDING_ENABLED=false` until every step above is verified.

## Enabling the receiver (receive only)

1. Set `ARMA_RESEND_WEBHOOK_ENABLED=true`. Keep forwarding `false`.
2. Register `POST <verified-dev-url>/v1/webhooks/resend` in the Resend
   dashboard for the five events: `email.delivered`, `email.bounced`,
   `email.complained`, `email.failed`, `email.delivery_delayed`.
3. Send a synthetic test event. Expect `200 ACCEPTED` when ownership exists, or
   `202 HELD` when it does not yet exist. Both are correct; neither forwards.
4. Confirm `resendWebhookEvents` holds a redacted normalized event and that no
   secret or raw payload was logged.

## Enabling forwarding

1. Register a destination `webhookEndpoints` row per consumer: active,
   allow-listed, bound to the owning service, exact public HTTPS URL, no
   credentials or fragment.
2. Reference it from the ownership record via `destinationEndpointId`.
3. Set `ARMA_RESEND_FORWARDING_ENABLED=true` and confirm the outbound kill
   switches `API_HUB_OUTBOUND_DELIVERY_DISABLED` and
   `API_HUB_CONNECTOR_DELIVERY_DISABLED` are clear.
4. Verify an event transitions to `forwardStatus: 'ENQUEUED'` and a
   `webhookDeliveries` row is created. A missing destination yields
   `HELD_NO_DESTINATION`; a non-allow-listed or private destination is
   quarantined as `DESTINATION_NOT_ALLOWED` and never enqueued.

## Kill switches and rollback

- Set `ARMA_RESEND_WEBHOOK_ENABLED=false` to reject all inbound deliveries with
  `404 WEBHOOK_RECEIVER_DISABLED` immediately. This is the fastest rollback.
- Set `ARMA_RESEND_FORWARDING_ENABLED=false` to stop enqueueing new forward
  deliveries while still accepting and storing events.
- Setting `API_HUB_OUTBOUND_DELIVERY_DISABLED=true` or
  `API_HUB_CONNECTOR_DELIVERY_DISABLED=true` also stops forwarding.
- Engaging a service's kill switch blocks new ownership registration for that
  service.

## Failure responses and what they mean

| Response | Meaning | Action |
| --- | --- | --- |
| `404 WEBHOOK_RECEIVER_DISABLED` | Receiver flag is off | Enable flag if activation is approved |
| `503 ENVIRONMENT_UNBOUND` | `ARMA_ENVIRONMENT` missing/invalid | Bind the environment |
| `503 SOURCE_UNBOUND` | `ARMA_RESEND_SOURCE_ID` missing/invalid | Set the source id |
| `503 SECRET_UNCONFIGURED` | Signing secret not set | Provision `RESEND_WEBHOOK_SECRET` |
| `401 MISSING_SIGNATURE_HEADERS` / `INVALID_SIGNATURE_HEADERS` | Svix headers absent or malformed | Check the provider configuration |
| `401 SIGNATURE_INVALID` | Signature does not match the raw body | Verify the secret and that no proxy rewrote the body |
| `401 STALE_TIMESTAMP` | Timestamp outside the 300s tolerance | Check clock skew |
| `400 INVALID_BODY` / `INVALID_EVENT` | Body not JSON or event shape invalid | Inspect the provider event; never log raw payloads |
| `413 PAYLOAD_TOO_LARGE` | Body exceeds 64 KiB | Investigate an anomalous payload |
| `409 CONFLICT` | Same Svix event id with a different body | Treat as tampering or provider anomaly; review quarantine |
| `202 HELD` / `QUARANTINED` | Durably recorded but not routable | Review ownership and quarantine records |

## Quarantine and reconciliation

Events with no ownership record are held as `UNKNOWN_PROVIDER_MESSAGE`. When the
sending system registers ownership for that provider message, held events are
reconciled in a bounded pass and marked `RESOLVED`. Revoked or expired
ownership, and domain, system, tenant or environment mismatches, are
quarantined with an explicit reason and never routed. Use the internal
`listResendWebhookQuarantine` query (global admin) to review, and
`purgeExpiredResendWebhooks` for retention cleanup.

## Non-claims

Every ownership, event and quarantine row carries `complianceClaim: 'NONE'` and
`certificationClaim: 'NONE'`. A transport outcome is never a compliance
verdict, and a delivery failure is not an email send failure. A webhook never
triggers an automatic resend.
