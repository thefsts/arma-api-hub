# Resend PR #15 — Final Integration Handoff

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 3 (portfolio mapping and Resend integration handoff)
**PR:** #15 — `phase9/chat3-resend-webhook` → `phase9/final-api-hub-convergence` (DRAFT, not merged)
**Issue:** #14 — Shared Resend delivery webhook receiver for QUALIVANTA, REGIVANTA and OPERON CRM
**Status:** Implementation complete and verified against synthetic DEVELOPMENT fixtures.
**Live activation: NOT PERFORMED.** No Resend dashboard webhook was registered, no
production deployment was made, no production payload was sent to development,
and no real email was sent.

This document is the **final handoff** for the Resend receiver. It restates the
exact delivered contract so that the three consumer products (QUALIVANTA,
REGIVANTA, OPERON CRM), the convergence steward (Chat 1), the contract lane
(Chat 2) and the QA lane (Chat 4) can consume PR #15 without re-implementing it.
It does not duplicate the implementation, and it does not activate anything.

---

## 1. Exact references

| Item | Value |
| --- | --- |
| Branch | `phase9/chat3-resend-webhook` |
| PR | #15 (draft, base `phase9/final-api-hub-convergence`) |
| Head SHA | `3774ebf3150fc439e5f87c8276ba81907bd0233f` |
| Exact-head CI | run `50741849604` — success |
| Owner setup report | PR #15 comment `issuecomment-7903573705` |
| Convergence base merged | `origin/phase9/final-api-hub-convergence` @ `22f4deb` (merged cleanly, no overlap with Resend files) |
| Commits | `55dec38` implementation · `e9af887` unit + convex tests · `cff444f` integration tests · `4cde6e6` docs + env + lint · `3774ebf` merge of convergence base |

Changed files (all on the PR #15 branch):

- `packages/contracts/src/resend.ts` — Resend contracts, exported from `@arma/contracts`
- `convex/lib/resendVerification.ts` — pure verification/normalization helpers
- `convex/resendVerifier.ts` — Node internal action for HMAC verification
- `convex/resendWebhooks.ts` — ownership, acceptance, dedup, quarantine, forwarding
- `convex/schema.ts`, `convex/lib/validators.ts`, `convex/lib/returns.ts` — 3 tables + validators
- `convex/http.ts` — two HTTP routes
- `convex/_generated/api.d.ts` — module declarations
- `.env.example` — Resend environment template (placeholders only)
- `docs/integrations/RESEND-WEBHOOK.md`, `docs/runbooks/RESEND-WEBHOOK.md`
- `tests/unit/resend-verification.test.ts`, `tests/convex/resend-webhooks.test.ts`,
  `tests/integration/resend-webhook-endpoint.test.ts`

---

## 2. Ownership registration contract

Routing is driven by **trusted provider-message ownership records**, never by
webhook payload fields. The sender domain is only a consistency check against
the ownership record; it is never treated as tenant or system authority.

**Route:** `POST /v1/webhooks/resend/ownership`

**Authentication:** bearer `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` (compared
constant-time) **plus** a delegated boundary service identity
`ARMA_RESEND_OWNERSHIP_SERVICE_ID`. Unset token → `401`; unset boundary identity
→ `503 BOUNDARY_IDENTITY_UNBOUND`.

**Allow-listed fields** (`providerMessageOwnershipRegistrationSchema`):

| Field | Required | Notes |
| --- | --- | --- |
| `providerSourceId` | yes | provider account/source identifier |
| `providerMessageId` | yes | the Resend `email_id` from the existing send response |
| `systemId` | yes | `QUALIVANTA` \| `REGIVANTA` \| `OPERON_CRM` |
| `scope` | yes | `TENANT` \| `SYSTEM` |
| `tenantId` | conditional | required for `TENANT` scope |
| `environment` | yes | `DEVELOPMENT` \| `PREVIEW` \| `PRODUCTION` |
| `serviceId` | yes | the product service that sent the email |
| `messageRef` | yes | product-side message reference |
| `correlationId` | yes | correlation identifier |
| `causationId` | no | causation identifier |
| `idempotencyKey` | yes | idempotent registration key |
| `senderDomain` | yes | `qualivanta.tech` \| `regivanta.com` \| `operoncrm.com` |
| `destinationEndpointId` | no | active, allow-listed `webhookEndpoints` row |
| `expiresAt` | no | ownership expiry |

**Validation performed by the boundary mutation:**

- The boundary service must own the declared `systemId` and `environment`
  (`requireServiceDelegation`), and the tenant (for `TENANT` scope) must be
  authorized for the service.
- `senderDomain` must map to the declared `systemId`
  (`RESEND_SENDER_DOMAIN_TO_SYSTEM`).
- The service kill switch must not be engaged.
- Any `destinationEndpointId` must be active, allow-listed, owned by the
  service, and an allowed public HTTPS URL.
- Unknown fields are rejected (`400 UNKNOWN_FIELD`); missing/invalid required
  fields are rejected (`400 INVALID_FIELD`); collisions and forged mappings are
  rejected (`409 OWNERSHIP_REJECTED`).

**Durable record:** `providerMessageOwnership` table, indexed by `ownershipId`,
`idempotencyKey`, `providerMessageId`, `serviceId`, `systemId`, `status`.
Each row carries `complianceClaim: 'NONE'` and `certificationClaim: 'NONE'`.

**Late ownership:** if a webhook arrives before its ownership record exists, the
event is durably held as quarantine (`UNKNOWN_PROVIDER_MESSAGE`) and never fanned
out or assigned a guessed tenant. When ownership is later registered, held
events for that provider message are reconciled in a bounded pass
(`MAX_RECONCILE_ROWS = 50`).

**Revocation:** `revokeProviderMessageOwnership` sets status `REVOKED`; a
subsequent webhook for that message is quarantined `OWNERSHIP_REVOKED`.
Expired ownership is quarantined `OWNERSHIP_EXPIRED`.

---

## 3. Signature verification contract

Verification happens **before any parsing or dispatch**, against the original,
unmodified request body.

- **Headers:** `svix-id`, `svix-timestamp`, `svix-signature`. Missing → `401
  MISSING_SIGNATURE_HEADERS`; malformed → `401 INVALID_SIGNATURE_HEADERS`.
- **Signed content:** `${svix-id}.${svix-timestamp}.${rawBody}`.
- **Secret:** `RESEND_WEBHOOK_SECRET` (`whsec_…`), read only by the Node internal
  action `convex/resendVerifier.ts`. Unset → `503` (`SECRET_UNCONFIGURED`).
- **Algorithm:** base64-decode the `whsec_` secret, HMAC-SHA256 over the signed
  content, compare against **every** `v1` signature candidate with
  `timingSafeEqual` and **no short-circuit**, so secret rotation (multiple
  signatures in the header) is supported.
- **Freshness:** timestamps older or newer than 300 seconds
  (`RESEND_SIGNATURE_TOLERANCE_SECONDS = 300`) are rejected as stale.
- **Fail-closed reasons:** `SECRET_UNCONFIGURED`, `STALE_TIMESTAMP`,
  `SECRET_INVALID`, `SIGNATURE_INVALID`, `OK`.
- **Bounds:** body ≤ 65 536 bytes (`RESEND_MAX_BODY_BYTES`), signature header ≤
  4 096 chars. Oversize body → `413 PAYLOAD_TOO_LARGE`.
- **No logging of secrets or raw email payloads.** Only a `payloadHash` is
  returned by the verifier.

The verifier is an **internal** Convex action; no public Convex RPC is added.

---

## 4. Deduplication and replay protection

Acceptance is a **single atomic Convex mutation** keyed by provider + provider
source + Svix event id, with the payload hash stored alongside. A `200` is
returned only after durable acceptance or an exact replay.

| Situation | HTTP | Result |
| --- | --- | --- |
| New verified event, ownership present | 200 | `ACCEPTED` |
| Exact replay (same id, same hash) | 200 | `DUPLICATE` |
| Same id, different body | 409 | `CONFLICT` + quarantine `CONFLICTING_PAYLOAD` |
| No ownership yet | 202 | `HELD` (`UNKNOWN_PROVIDER_MESSAGE`) |
| Revoked/expired ownership, domain/system/tenant/environment mismatch | 202 | `QUARANTINED` with reason |

Additional pinned properties:

- Legitimate **distinct** event ids for the same email (for example
  per-recipient outcomes) are preserved as separate events.
- **Out-of-order** delayed, delivered, complained and bounced events are all
  accepted without regressing each other.
- Concurrent duplicates resolve to one accepted row plus `DUPLICATE`.
- The consumer owns local email-status semantics; a delivery failure is **not**
  an email send failure and a webhook never triggers an automatic resend.
- Quarantine reasons (12): `UNKNOWN_PROVIDER_MESSAGE`, `OWNERSHIP_REVOKED`,
  `OWNERSHIP_EXPIRED`, `ENVIRONMENT_MISMATCH`, `DOMAIN_MISMATCH`,
  `SYSTEM_MISMATCH`, `TENANT_MISMATCH`, `CONFLICTING_PAYLOAD`,
  `DESTINATION_NOT_ALLOWED`, and the remaining bounded reasons in
  `resendQuarantineReasonSchema`.

---

## 5. Forwarding contract

Forwarding is **off by default** and is independent of receive readiness: an
event can be durably accepted with forwarding disabled.

**Enablement requires all of:**

- `ARMA_RESEND_WEBHOOK_ENABLED === 'true'`
- `ARMA_RESEND_FORWARDING_ENABLED === 'true'`
- `API_HUB_OUTBOUND_DELIVERY_DISABLED !== 'true'`
- `API_HUB_CONNECTOR_DELIVERY_DISABLED !== 'true'`

**Destination requirements:** each destination must be a `webhookEndpoints` row
that is active, allow-listed, bound to the owning service, and an exact public
HTTPS URL with no embedded credentials, no fragment and no private or loopback
host (`isAllowedHttpsDestination` blocks `localhost`, `127.0.0.0/8`, `10/8`,
`192.168/16`, `169.254/16`, `172.16–31/12`, `0/8`, `::1`, `fc00::/7`,
`fe80::/10`). There are no arbitrary redirects and no SSRF.

**Dispositions (`forwardStatus`):**

| Situation | `forwardStatus` |
| --- | --- |
| Forwarding disabled | `NOT_ENQUEUED` |
| Forwarding enabled, destination configured and allowed | `ENQUEUED` |
| Forwarding enabled, no destination configured | `HELD_NO_DESTINATION` |
| Destination not allow-listed / private | refused + quarantine `DESTINATION_NOT_ALLOWED` |

Consumer databases are never accessed; if the consumer contract is unavailable
the scoped event is held, not forwarded.

---

## 6. Normalized event and non-claims

Each accepted event stores a redacted, versioned (`1.0.0`) normalized JSON
record (`normalizedResendEventSchema`): `schemaVersion`, `provider: 'RESEND'`,
`providerEventId`, `providerMessageId`, `systemId`, `scope`, optional `tenantId`,
`environment`, `serviceId`, `eventType`, `occurredAt`, `receivedAt`,
`correlationId`, optional `causationId`, `idempotencyKey`, optional
`recipientDomain`, `ownershipId`, and the explicit non-claims
`complianceClaim: 'NONE'` and `certificationClaim: 'NONE'`.

Subject, body, raw recipients, secrets and unrelated tenant data are **never**
included. A transport outcome is never a compliance verdict.

**Subscribed event types (exactly five):** `email.delivered`, `email.bounced`,
`email.complained`, `email.failed`, `email.delivery_delayed`. Any other type is
rejected with `400 INVALID_EVENT`.

**Retention:** events 90 days, quarantine 30 days; `purgeExpiredResendWebhooks`
purges only expired rows.

---

## 7. Consumer contracts

Each consumer registers ownership at send time and consumes the normalized event
through its own local path. The Hub never reads a consumer database.

### 7.1 QUALIVANTA (`qualivanta.tech`)

- **Register ownership** from the existing send response in
  `apps/platform/lib/providers/resend.ts`: take the provider `email_id` and call
  `POST /v1/webhooks/resend/ownership` with `systemId: 'QUALIVANTA'`,
  `senderDomain: 'qualivanta.tech'`, the service id and correlation/idempotency
  identifiers.
- **Consume** normalized events in `apps/platform/lib/notifications/webhook.ts`,
  keyed by `providerEventId` + `providerMessageId`, and update local email
  status only. Do not treat a delivery failure as a send failure and do not
  auto-resend.

### 7.2 REGIVANTA (`regivanta.com`)

- **Preserve** `notificationDelivery` semantics and REGIVANTA's authoritative
  operational and financial responsibilities (allocation, margin, profitability).
- **Consume** normalized events without the API Hub recomputing allocation or
  margin; the Hub exports transport facts only.
- **Receiving-side acknowledgement:** see §8 (issue #22 coordination).

### 7.3 OPERON CRM (`operoncrm.com`)

- **Confirm** the provider-id-to-org mapping before live activation.
- **Consume** normalized events in `crm-platform/apps/convex/convex/emailService.ts`
  without the API Hub accessing its database.
- Register ownership with `systemId: 'OPERON_CRM'`, `senderDomain:
  'operoncrm.com'`.

### 7.4 Cross-lane coordination

- **Chat 1 (convergence steward):** coordinate the shared router/schema changes
  and any telemetry event-kind extension; the Resend tables and routes must be
  preserved through convergence.
- **Chat 2 (contracts):** coordinate any contract change to
  `packages/contracts/src/resend.ts`.
- **Chat 4 (QA):** independent exact-head certification; no certification claim
  is made by this lane.

---

## 8. REGIVANTA receiving-side acknowledgement contract (issue #22)

**Honest status:** issue #22 is **not** in `thefsts/arma-api-hub` (the only
repository reachable with the API Hub delivery token). The PM tracker (issue
#11 comment) records it as
`https://github.com/thefsts/regivanta/issues/22`. `gh issue view 22 --repo
thefsts/regivanta` and `gh api repos/thefsts/regivanta` both return **404 Not
Found** — the token is scoped to `thefsts/arma-api-hub` only. This lane
therefore **could not read or comment on issue #22**, and **did not invent a
REGIVANTA endpoint or interface**.

What the Hub side already implements for the receiving-side acknowledgement
(durable operational delivery, PR #9) is the contract REGIVANTA must confirm:

**Ack schema (`operationalExportAckSchema`, `packages/contracts/src/regivanta.ts`):**

| Field | Meaning |
| --- | --- |
| `ackId` | opaque ack identifier |
| `exportId` | the export being acknowledged |
| `outboxId` | the durable outbox entry |
| `idempotencyKey` | matches the export's idempotency key |
| `acknowledgedBy` | receiving principal |
| `ackReference` | receiver-side reference |
| `acknowledgedAt` | timestamp |
| `environment` | must match the export environment |
| `correlationId` | must match the export correlation |
| `replayDigest` | SHA-256 replay digest |
| `complianceClaim` | literal `NONE` |
| `certificationClaim` | literal `NONE` |

**Ack result vocabulary:** `ACKNOWLEDGED`, `ALREADY_ACKNOWLEDGED`, `NOT_FOUND`,
`CONFLICT`.

**Ack semantics pinned by tests:**

- One ack per `exportId`; replay with the same key and reference is
  `ALREADY_ACKNOWLEDGED`; different content is `CONFLICT`.
- An `UNCERTAIN` delivery attempt is retried with the **same** `idempotencyKey`
  and `exportId`, so the receiver can deduplicate; it never produces a second
  logical export or a second charge.
- `payloadDigest` is the SHA-256 of the exact `payloadJson` string; the Hub
  stores both and never recomputes the digest.
- Scoped auth: a producer or reader for another service is rejected
  (`FORBIDDEN`).

**What REGIVANTA must confirm under issue #22 (to be relayed by the PM, since
this lane cannot post there):**

1. The receiving endpoint URL and transport (HTTPS, allow-listed).
2. The credential reference (reference only, never secret material) and the
   REGIVANTA-side principal that will acknowledge.
3. That REGIVANTA will return the `operationalExportAckSchema` shape and use the
   ack result vocabulary above.
4. Its dedupe key (the Hub sends the same `idempotencyKey` + `exportId` on
   retry).
5. Its retention and reconciliation window.
6. That REGIVANTA will not assert compliance or certification and will not
   expect the Hub to compute allocation or margin.
7. For Resend specifically: the receiving-side ack for a forwarded Resend event
   is the HTTP `2xx` from the destination endpoint; the Hub records
   `deliveryId` and `forwardStatus`. REGIVANTA should confirm it will treat a
   forwarded event idempotently on `providerEventId` + `providerMessageId`.

This is a **request for confirmation**, not an activated interface.

---

## 9. Environment and activation gates

| Variable | Purpose | Default |
| --- | --- | --- |
| `RESEND_WEBHOOK_SECRET` | Svix signing secret (`whsec_…`), Node verifier only | unset → fail closed |
| `ARMA_ENVIRONMENT` | `DEVELOPMENT` \| `PREVIEW` \| `PRODUCTION` | unset → `ENVIRONMENT_UNBOUND` |
| `ARMA_RESEND_WEBHOOK_ENABLED` | master receiver flag | `false` |
| `ARMA_RESEND_FORWARDING_ENABLED` | outbound forwarding readiness | `false` |
| `ARMA_RESEND_SOURCE_ID` | provider account/source id | unset → `SOURCE_UNBOUND` |
| `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` | bearer for ownership route | unset → fail closed |
| `ARMA_RESEND_OWNERSHIP_SERVICE_ID` | delegated boundary principal | unset → `BOUNDARY_IDENTITY_UNBOUND` |

Ingress does **not** require `RESEND_API_KEY`. Forwarding additionally honors
`API_HUB_OUTBOUND_DELIVERY_DISABLED` and `API_HUB_CONNECTOR_DELIVERY_DISABLED`.

**Planned DEVELOPMENT URL:**
`https://merry-mockingbird-631.convex.site/v1/webhooks/resend` — this is a
**planned URL, not yet deployed or verified**. Confirm the actual HTTP Actions
URL in the Convex deployment settings before registering it in the Resend
dashboard. There is no production fallback.

**Activation still requires PM approval** for: live webhook registration in the
Resend dashboard, any additional Resend source/account configuration, and any
production deployment.

---

## 10. Test evidence

| Suite | Tests | Scope |
| --- | --- | --- |
| `tests/unit/resend-verification.test.ts` | 26 | allowlists, sender/recipient extraction, Svix header parsing, freshness, signed content, payload validation, destination guard, body bounds |
| `tests/convex/resend-webhooks.test.ts` | 29 | ownership registration, atomic acceptance, replay/conflict, concurrent duplicates, per-recipient and out-of-order events, all five event types, isolation and quarantine, reconciliation, forwarding dispositions, retention, non-claims |
| `tests/integration/resend-webhook-endpoint.test.ts` | 17 | real `convex/http.ts` boundary via `t.fetch` with signed Svix requests: configuration guards, bad/stale signature, tampered body, malformed body, unsupported type, oversize, durable acceptance, dedup, conflict, held-then-reconciled, ownership authorization and validation |

- Full `pnpm validate` on the head: exit 0 — format:check, lint, typecheck,
  convex:guardrails, test (69 files passed / 1 skipped; 1320 tests passed /
  4 skipped), build, secret:scan (clean, 438 tracked files), deps:check
  (19 workspace packages clean; 3 moderate audit advisories, non-blocking at
  `--audit-level high`).
- Exact-head CI run `50741849604` — success.
- All tests are **synthetic / in-process**; no live Resend call was made.

---

## 11. Preservation

- **Direct Assurance Bridge V1** (`fts-assurance-bridge/v1`, between QUALIVANTA
  and REGIVANTA) is untouched. PR #15 changes no Assurance Bridge file and does
  not route the bridge through the Hub.
- **Existing email functionality** is untouched. The receiver is additive: it
  consumes Resend delivery events and never sends, resends or blocks email.
- **No new sandbox, database, paid service, live webhook activation, production
  deployment or merge.**

---

## 12. Open items for PM approval

1. Approve live webhook registration in the Resend dashboard for the five
   subscribed event types, against the confirmed DEVELOPMENT HTTP Actions URL.
2. Relay the REGIVANTA receiving-side acknowledgement contract (§8) to issue #22
   (this lane cannot access `thefsts/regivanta`).
3. Confirm QUALIVANTA and OPERON CRM consumer wiring (ownership registration
   from the send response and event consumption).
4. Approve any contract change to `packages/contracts/src/resend.ts` through
   Chat 2, and preserve the Resend tables/routes through Chat 1 convergence.
5. Direct Chat 4 to independently certify the exact PR #15 head.
