# Shared Resend Webhook Integration — API Hub Side

## Status

**Implementation: complete and verified against synthetic fixtures.**
**Live activation: NOT PERFORMED — deliberately blocked pending PM approval.**

No live webhook was registered in the Resend dashboard, no production
deployment was made, no production payload was sent to development, and no
real email was sent. Every test uses synthetic DEVELOPMENT fixtures and a
runtime-assembled synthetic signing key. The implementation lives on branch
`phase9/chat3-resend-webhook` and is submitted for PM review.

The centralized receiver serves three products from one shared endpoint:
QUALIVANTA (`qualivanta.tech`), REGIVANTA (`regivanta.com`) and OPERON CRM
(`operoncrm.com`). The sender domain is only a consistency check against the
registered ownership record; it is never treated as tenant or system
authority.

## Endpoint

| Purpose | Method | Path | Authentication |
| --- | --- | --- | --- |
| Inbound Resend/Svix webhook receiver | `POST` | `/v1/webhooks/resend` | Svix signature headers (`svix-id`, `svix-timestamp`, `svix-signature`) verified against the raw body |
| Provider-message ownership registration | `POST` | `/v1/webhooks/resend/ownership` | Bearer `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` plus delegated boundary service identity |

The routes are registered in `convex/http.ts`. The intended DEVELOPMENT URL is
`https://merry-mockingbird-631.convex.site/v1/webhooks/resend`, but this is a
**planned URL, not yet deployed or verified**. Before registering the endpoint
in the Resend dashboard, confirm the actual HTTP Actions URL of the API Hub
development Convex deployment in its deployment settings. There is no
production fallback: the receiver fails closed when `ARMA_ENVIRONMENT` is not
bound to a valid environment.

## Environment variables

All names are published in the sanitized `.env.example`; no secret values are
committed. The signing secret is server-side only.

| Variable | Purpose | Default |
| --- | --- | --- |
| `RESEND_WEBHOOK_SECRET` | Endpoint-specific Resend/Svix signing secret (`whsec_…`), used only by the Node verifier action | unset → fail closed (`SECRET_UNCONFIGURED`) |
| `ARMA_ENVIRONMENT` | Binds the deployment to `DEVELOPMENT`, `PREVIEW` or `PRODUCTION` | unset → fail closed (`ENVIRONMENT_UNBOUND`) |
| `ARMA_RESEND_WEBHOOK_ENABLED` | Master receiver flag | `false` |
| `ARMA_RESEND_FORWARDING_ENABLED` | Outbound forwarding readiness (independent of receive) | `false` |
| `ARMA_RESEND_SOURCE_ID` | Provider account/source identifier for this registration | unset → fail closed (`SOURCE_UNBOUND`) |
| `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` | Bearer token for the ownership registration route | unset → fail closed |
| `ARMA_RESEND_OWNERSHIP_SERVICE_ID` | Delegated SERVICE principal identity for the ownership boundary | unset → fail closed (`BOUNDARY_IDENTITY_UNBOUND`) |

Ingress does **not** require `RESEND_API_KEY`. Forwarding additionally honors
the existing transport kill switches `API_HUB_OUTBOUND_DELIVERY_DISABLED` and
`API_HUB_CONNECTOR_DELIVERY_DISABLED`; either being `true` prevents enqueueing.
Receive and forward readiness are separate: an event can be durably accepted
with forwarding disabled.

## Subscribed events

The receiver accepts exactly five Resend event types and rejects any other
type with `400 INVALID_EVENT`:

- `email.delivered`
- `email.bounced`
- `email.complained`
- `email.failed`
- `email.delivery_delayed`

These are the subscription names to select in the Resend dashboard once live
activation is approved.

## Signature verification

Verification happens before any parsing or dispatch, against the original,
unmodified request body. The Node action `convex/resendVerifier.ts` (internal
only — no public Convex RPC is added) computes the Svix signed content
`${svix-id}.${svix-timestamp}.${rawBody}`, decodes the `whsec_` base64 signing
secret, and compares an HMAC-SHA256 digest with every `v1` signature candidate
using a constant-time comparison without short-circuiting, so secret rotation
(multiple signatures in the header) is supported. Timestamps older or newer
than 300 seconds are rejected as stale. Missing secret, malformed headers,
invalid signature and stale timestamp all fail closed. Secrets and raw email
payloads are never logged.

## Ownership registration and routing

Routing is driven by trusted provider-message ownership records in the
`providerMessageOwnership` table, not by webhook payload fields. When a product
sends an email, it registers the provider `email_id` from the existing send
response through the authenticated ownership route. Registration validates that
the service owns the declared system and environment, that the sender domain is
consistent with the system, that the tenant (for tenant-scoped ownership) is
authorized for the service, that the service kill switch is not engaged, and
that any destination endpoint is active, allow-listed, owned by the service and
an allowed public HTTPS URL. Collisions and forged mappings are rejected.

If a webhook arrives before its ownership record exists, the event is durably
held as quarantine (`UNKNOWN_PROVIDER_MESSAGE`) and never fanned out or
assigned a guessed tenant. When the ownership record is later registered, held
events for that provider message are reconciled in a bounded pass.

## Deduplication and replay protection

Acceptance is a single atomic Convex mutation keyed by provider + provider
source + Svix event id, with the payload hash stored alongside. A 200 is
returned only after durable acceptance or an exact replay. The dispositions are:

| Situation | HTTP | Result |
| --- | --- | --- |
| New verified event, ownership present | 200 | `ACCEPTED` |
| Exact replay (same id, same hash) | 200 | `DUPLICATE` |
| Same id, different body | 409 | `CONFLICT` + quarantine `CONFLICTING_PAYLOAD` |
| No ownership yet | 202 | `HELD` (`UNKNOWN_PROVIDER_MESSAGE`) |
| Revoked/expired ownership, domain/system/tenant/environment mismatch | 202 | `QUARANTINED` with reason |

Legitimate distinct event ids for the same email (for example per-recipient
outcomes) are preserved as separate events, and out-of-order delayed,
delivered, complained and bounced events are all accepted without regressing
each other. The consumer owns local email-status semantics; a delivery failure
is not an email send failure and a webhook never triggers an automatic resend.

## Normalized event

Each accepted event stores a redacted, versioned (`1.0.0`) normalized JSON
record: provider event id, provider message id, system, scope, optional tenant,
environment, service, event type, occurrence and received timestamps,
correlation/causation/idempotency, optional recipient domain, ownership id, and
the explicit non-claims `complianceClaim: 'NONE'` and `certificationClaim:
'NONE'`. Subject, body, raw recipients, secrets and unrelated tenant data are
never included.

## Destination registration requirements

Forwarding is off by default and requires both `ARMA_RESEND_WEBHOOK_ENABLED`
and `ARMA_RESEND_FORWARDING_ENABLED` to be `true`, with the outbound kill
switches clear. Each destination must be a `webhookEndpoints` row that is
active, allow-listed, bound to the owning service, and an exact public HTTPS
URL with no embedded credentials, no fragment and no private or loopback host.
An ownership record references its destination via `destinationEndpointId`.
If forwarding is enabled but no destination is configured, the event is held
with `forwardStatus: 'HELD_NO_DESTINATION'`; a non-allow-listed or private
destination is refused and quarantined as `DESTINATION_NOT_ALLOWED`. There are
no arbitrary redirects and no SSRF. Consumer databases are never accessed; if
the consumer contract is unavailable the scoped event is held, not forwarded.

## Evidence

- `tests/unit/resend-verification.test.ts` — 26 unit tests for the allowlists,
  sender/recipient extraction, Svix header parsing, freshness, signed content,
  payload validation, destination guard and body bounds.
- `tests/convex/resend-webhooks.test.ts` — 29 Convex behaviour tests for
  ownership registration, atomic acceptance, replay/conflict, concurrent
  duplicates, per-recipient and out-of-order events, all five event types,
  isolation and quarantine, reconciliation, forwarding dispositions, retention
  and non-claims.
- `tests/integration/resend-webhook-endpoint.test.ts` — 17 integration tests
  driving the real `convex/http.ts` boundary through `t.fetch` with signed Svix
  requests: configuration guards (disabled flag, missing secret, bad/stale
  signature, tampered body, malformed body, unsupported type, oversize), durable
  acceptance, deduplication, conflict, held-then-reconciled, and ownership
  registration authorization and validation.

## Remaining cross-system dependencies

- **QUALIVANTA** (`chat7/third-party-services-provider-integrations`): register
  provider `email_id` ownership from the existing send response in
  `apps/platform/lib/providers/resend.ts`, and consume normalized events in
  `apps/platform/lib/notifications/webhook.ts`.
- **REGIVANTA**: preserve `notificationDelivery` semantics and its authoritative
  operational and financial responsibilities; consume events without API Hub
  recomputing allocation or margin.
- **OPERON CRM**: confirm provider-id-to-org mapping and consume events in
  `crm-platform/apps/convex/convex/emailService.ts` without API Hub accessing
  its database.
- **Chat 1**: coordinate the shared router/schema changes and any telemetry
  event-kind extension; **Chat 2**: coordinate contract changes. PM approval is
  required for any additional Resend source/account configuration or live
  webhook activation.
