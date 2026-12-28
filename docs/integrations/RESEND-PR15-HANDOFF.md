# Shared Resend Receiver — Consumer Integration Handoff (QUALIVANTA, REGIVANTA, OPERON CRM)

**Document ID:** `FSTS-RESEND-CONSUMER-HANDOFF`
**Record version:** `2.0.0` (supersedes `1.0.0`, the PR #15 handoff, on the same branch)
**Lane:** Phase 9 — Chat 3 — P0 Product Integrations
**Owner:** FSTS Platform / Chat 3 (AI #3)
**Branch:** `phase9/chat3-portfolio-inventory` (PR #18, draft, do not merge)
**Receiver implementation:** PR #10 @ `b0920cb8c7ea5576a843d48f56611b82cdff13ef` (commits `bdfd73b`, `4def718`, `2ee8dde`, `3f1d37d`)
**Original PR #15 head:** `3774ebf3150fc439e5f87c8276ba81907bd0233f` (CI run 50741849604, pass)
**Approved development environment:** Convex — ARMA / arma-api-hub / `merry-mockingbird-631`

---

## 0. Status of this handoff

**The receiver is already in PR #10. This lane did not rebuild it, did not modify it, and did not re-implement any part of it.**

Every file of PR #15 that carries Resend behaviour is **byte-identical** in PR #10 at `b0920cb`:

| File | PR #15 `3774ebf` vs PR #10 `b0920cb` |
| --- | --- |
| `convex/resendWebhooks.ts` | identical |
| `convex/resendVerifier.ts` | identical |
| `convex/lib/resendVerification.ts` | identical |
| `packages/contracts/src/resend.ts` | identical |
| `tests/unit/resend-verification.test.ts` | identical |
| `tests/convex/resend-webhooks.test.ts` | identical |
| `tests/integration/resend-webhook-endpoint.test.ts` | identical |
| `docs/integrations/RESEND-WEBHOOK.md` | identical |
| `docs/runbooks/RESEND-WEBHOOK.md` | identical |

The four remaining PR #15 files (`.env.example`, `convex/http.ts`, `convex/lib/returns.ts`, `convex/schema.ts`) differ because PR #10 integrated the same receiver into a boundary that had since evolved. PR #15 is therefore **superseded by PR #10**, not outstanding. See `docs/integration/LANE-CONSOLIDATION-LEDGER.md`.

What this document adds is the **consumer side**: the three isolated product contracts, the five supported events, and the enforcement matrix that proves no duplicate processing and no unauthorized forwarding.

---

## 1. The receiver contract as implemented (read-only summary)

| Aspect | Value |
| --- | --- |
| Webhook route | `POST /v1/webhooks/resend` (`RESEND_WEBHOOK_PATH`) |
| Ownership route | `POST /v1/webhooks/resend/ownership` (`RESEND_OWNERSHIP_REGISTRATION_PATH`) |
| Receiver flag | `ARMA_RESEND_WEBHOOK_ENABLED === 'true'` (off by default) |
| Forwarding flags | `ARMA_RESEND_FORWARDING_ENABLED === 'true'` **and** `API_HUB_OUTBOUND_DELIVERY_DISABLED !== 'true'` **and** `API_HUB_CONNECTOR_DELIVERY_DISABLED !== 'true'` |
| Provider account binding | `ARMA_RESEND_SOURCE_ID` (the provider account/source the receiver is bound to) |
| Signing secret | `RESEND_WEBHOOK_SECRET` (`whsec_…`), server-side only |
| Ownership route auth | bearer `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`; boundary service `ARMA_RESEND_OWNERSHIP_SERVICE_ID` |
| Deployment environment | `ARMA_ENVIRONMENT` ∈ `DEVELOPMENT` \| `PREVIEW` \| `PRODUCTION`; unbound ⇒ fail closed |
| Signature | Svix headers; signed content `${svix-id}.${svix-timestamp}.${rawBody}`; base64-decode, HMAC-SHA256, `timingSafeEqual` over **all** `v1` candidates with no short-circuit; 300 s tolerance |
| Bounds | body ≤ 65 536 bytes (`RESEND_MAX_BODY_BYTES`), signature header ≤ 4 096 chars |
| Verification reasons | `OK`, `SECRET_UNCONFIGURED` (503), `SECRET_INVALID`, `SIGNATURE_INVALID`, `STALE_TIMESTAMP` (401) |
| Dedup key | provider + `providerSourceId` + Svix event id, with the payload hash stored alongside |
| Normalized event | `normalizedResendEventSchema`, `schemaVersion` `1.0.0` |
| Non-claims | every stored row and every normalized event carries `complianceClaim: 'NONE'`, `certificationClaim: 'NONE'` |
| Retention | events 90 days; quarantine 30 days |

### 1.1 The five supported events

`RESEND_SUPPORTED_EVENT_TYPES` — exactly these five, no others:

| Resend event | `eventType` | Consumer meaning (consumer-owned) |
| --- | --- | --- |
| delivered | `email.delivered` | the provider reports the message reached the recipient domain. **Not** a compliance or quality verdict. |
| bounced | `email.bounced` | the provider reports a permanent delivery failure. Consumer decides what that means for its own address book; the Hub never auto-suppresses or auto-resends. |
| complained | `email.complained` | the recipient marked the message as spam. Consumer owns complaint handling. |
| failed | `email.failed` | the provider reports a send/delivery failure. **A delivery failure is not an email send failure** — the consumer's own send record is authoritative for whether the send succeeded. |
| delivery delayed | `email.delivery_delayed` | the provider reports a temporary delay. Out-of-order arrival is normal and must not regress a later `delivered`/`bounced` state. |

Any other event type is rejected at the boundary (`INVALID_EVENT`, 400) and never stored.

### 1.2 Acceptance dispositions returned to the provider

| Situation | HTTP | Result |
| --- | --- | --- |
| New verified event, ownership present | 200 | `ACCEPTED` |
| Exact replay (same id, same hash) | 200 | `DUPLICATE` |
| Same id, different body | 409 | `CONFLICT` + quarantine `CONFLICTING_PAYLOAD` |
| No ownership record yet | 202 | `HELD` (`UNKNOWN_PROVIDER_MESSAGE`) |
| Revoked / expired ownership, or domain / system / tenant / environment mismatch | 202 | `QUARANTINED` with the reason |

Quarantine reasons (closed set): `UNKNOWN_PROVIDER_MESSAGE`, `OWNERSHIP_REVOKED`, `OWNERSHIP_EXPIRED`, `ENVIRONMENT_MISMATCH`, `DOMAIN_MISMATCH`, `SYSTEM_MISMATCH`, `TENANT_MISMATCH`, `CONFLICTING_PAYLOAD`, `DESTINATION_NOT_ALLOWED`.

### 1.3 Forwarding dispositions

`NOT_ENQUEUED` (forwarding off), `ENQUEUED` (durable delivery queued), `HELD_NO_DESTINATION` (forwarding on but no usable destination), plus quarantine `DESTINATION_NOT_ALLOWED` for a refused destination. A destination must be an **active, allow-listed `webhookEndpoints` row bound to the owning service**, at an exact public HTTPS URL with no embedded credentials, no fragment, and no loopback/private/link-local host (`localhost`, `127.`, `10.`, `192.168.`, `169.254.`, `172.16`–`172.31`, `0.`, `::1`, `fc..`, `fe80:` are refused). There are no arbitrary redirects and no SSRF. Consumer databases are never accessed.

---

## 2. The seven enforcement requirements, mapped

| Requirement | Mechanism in the receiver (PR #10) | Evidence |
| --- | --- | --- |
| Durable deduplication | single atomic Convex mutation keyed by provider + `providerSourceId` + Svix event id with the payload hash stored alongside; exact replay ⇒ `DUPLICATE` 200, differing body ⇒ `CONFLICT` 409 | `tests/convex/resend-webhooks.test.ts` (replay, conflict, concurrent duplicates, per-recipient ids, out-of-order) |
| Source-account binding | `ARMA_RESEND_SOURCE_ID` is the receiver's provider account; the ownership record stores `providerSourceId`; lookup is `(providerSourceId, providerMessageId)` | `convex/resendWebhooks.ts` `findOwnership`; integration tests |
| Trusted ownership resolution | routing authority is the `providerMessageOwnership` table — **never** a webhook payload field; no ownership ⇒ `HELD`, never a guessed tenant | `acceptEventInternal` step 3 |
| Destination allow-listing | `webhookEndpoints` must be active, allow-listed, service-bound and an allowed public HTTPS URL; `isAllowedHttpsDestination` blocks loopback/private/link-local | `resolveForwarding`; unit + convex tests |
| Authenticated delivery | Svix HMAC-SHA256 over `${svix-id}.${svix-timestamp}.${rawBody}`, `timingSafeEqual` over all `v1` candidates, 300 s tolerance, fail-closed reason set | `tests/unit/resend-verification.test.ts` (26), `tests/integration/resend-webhook-endpoint.test.ts` (17) |
| Tenant isolation | `scope: TENANT` requires a `tenantId` the service is authorized for (`service.authorizedTenantIds`); `scope: SYSTEM` must not carry a tenant; the normalized event carries only the ownership's tenant; `recipientDomain` is the only recipient data | `performRegistration`, `acceptEventInternal` step 4 |
| Retry-safe consumer acknowledgements | the receiver returns 200 only after **durable** acceptance or an exact replay, so a provider retry is safe; the normalized event carries the ownership's stable `idempotencyKey` and `providerEventId` for consumer-side dedup | `acceptVerifiedResendEvent`; integration tests |

### 2.1 A sender domain alone must never establish ownership

`resendSenderDomainSchema` is a closed enum of exactly three domains, and `RESEND_SENDER_DOMAIN_TO_SYSTEM` maps each to one system. That map is used **only** as a consistency check:

- at registration, `systemForSenderDomain(senderDomain) !== systemId` ⇒ `VALIDATION_FAILED`;
- at acceptance, a domain that does not match the ownership's recorded `senderDomain` ⇒ quarantine `DOMAIN_MISMATCH`; a domain whose system does not match the ownership's `systemId` ⇒ quarantine `SYSTEM_MISMATCH`.

The domain never authorizes routing, never selects a tenant, and never substitutes for a `providerMessageOwnership` row. A webhook whose domain is correct but whose ownership record is absent is **held**, not routed.

---

## 3. Isolation between the three consumers

The three contracts are isolated by construction, not by convention:

| Isolation axis | How it is enforced |
| --- | --- |
| System | `resendSystemSchema` is a closed enum of `QUALIVANTA`, `REGIVANTA`, `OPERON_CRM`; the service must belong to the declared system (`service.systemId !== systemId` ⇒ `FORBIDDEN`) |
| Domain | one domain per system; mismatch ⇒ `DOMAIN_MISMATCH` / `SYSTEM_MISMATCH` |
| Tenant | tenant-scoped ownership requires an authorized tenant; the normalized event carries only that tenant |
| Destination | a destination endpoint must be bound to the **same** service (`endpoint.serviceId !== serviceId` ⇒ `FORBIDDEN`) |
| Service | the boundary is bound to `ARMA_RESEND_OWNERSHIP_SERVICE_ID`; the registering service must exist, be in the same environment, have its kill switch clear, and belong to the declared system |
| Payload | the normalized event carries no subject, no body, no raw recipients, no secrets, no unrelated tenant data |

There is no shared consumer state, no cross-system fan-out, and no path by which one product's event can be delivered to another product's destination.

---

## 4. Consumer contract A — QUALIVANTA (`qualivanta.tech`)

**System id:** `QUALIVANTA` · **Sender domain:** `qualivanta.tech` · **Service:** `svc-qualivanta-verification` (manifest routing identity) · **Manifest environments:** `PREVIEW`, `PRODUCTION`

### 4.1 Existing email send flow

QUALIVANTA already sends transactional email through Resend. The existing send path is recorded in the API Hub integration guide as `apps/platform/lib/providers/resend.ts`. **This lane cannot read that repository** (`thefsts/qualivanta` is outside the token scope), so the send flow is **not verified here**; the contract below is what the API Hub side requires of it.

The existing send flow must remain the only sender. Nothing in the Hub sends email, retries a send, or changes a send decision.

### 4.2 Provider message ownership registration

Immediately after the existing send call returns its provider `email_id`, QUALIVANTA registers ownership — it does **not** change the send, and it does **not** block the send on registration:

```
POST /v1/webhooks/resend/ownership
Authorization: Bearer <ARMA_RESEND_OWNERSHIP_AUTH_TOKEN>
Content-Type: application/json
```

| Field | Value |
| --- | --- |
| `providerSourceId` | the Hub's provider-account reference (not a secret) |
| `providerMessageId` | the Resend `email_id` returned by the send response |
| `systemId` | `QUALIVANTA` |
| `scope` | `TENANT` (with `tenantId`) or `SYSTEM` (without `tenantId`) |
| `tenantId` | required for `TENANT`; must be in `service.authorizedTenantIds` |
| `environment` | the service's environment (`DEVELOPMENT` only once a synthetic identity exists) |
| `serviceId` | `svc-qualivanta-verification` |
| `messageRef` | QUALIVANTA's own message reference |
| `correlationId` | the correlation id of the send |
| `causationId` | optional |
| `idempotencyKey` | stable per message; a key may not be reused for a different message |
| `senderDomain` | `qualivanta.tech` |
| `destinationEndpointId` | optional; must be an active, allow-listed endpoint bound to the same service |
| `expiresAt` | optional future timestamp |

Registration returns `CREATED` or `EXISTING` (idempotent on the same key/message) and reconciles any held events for that provider message in a bounded pass (`MAX_RECONCILE_ROWS = 50`).

### 4.3 Tenant mapping

QUALIVANTA is the tenant authority for its own customers. The Hub does not infer a tenant: it accepts a `tenantId` only when the service is authorized for it, and it stores that tenant on the ownership record. A `SYSTEM`-scoped binding is permitted only when the message genuinely is not tenant-specific. A tenant mismatch at acceptance is quarantined, never re-assigned.

### 4.4 Normalized event consumer

The consumer path is recorded as `apps/platform/lib/notifications/webhook.ts`. QUALIVANTA must:

1. verify the delivery is the Hub's authenticated delivery (not a raw Resend webhook);
2. dedupe on `providerEventId` **and** `idempotencyKey`;
3. treat `eventType` as an observation about the provider, never as a quality or compliance conclusion;
4. apply its own local email-status semantics, keeping `email.failed` distinct from a send failure;
5. acknowledge idempotently — a redelivery of an already-processed `providerEventId` is acknowledged, not re-applied.

### 4.5 Preservation

QUALIVANTA remains the QA-evidence authority and the release-assurance owner (`GOLD` is release assurance). The direct QUALIVANTA ↔ REGIVANTA Assurance Bridge V1 (`fts-assurance-bridge/v1`, owner `REGIVANTA_AI_2`) is **not** replaced, not called, and not re-implemented by this integration.

---

## 5. Consumer contract B — REGIVANTA (`regivanta.com`)

**System id:** `REGIVANTA` · **Sender domain:** `regivanta.com` · **Service:** `svc-regivanta-operations` · **Manifest environments:** `PREVIEW`, `PRODUCTION`

### 5.1 Existing email send flow

REGIVANTA sends its own notification email through Resend. Its existing delivery semantics are recorded under `notificationDelivery` and must be **preserved exactly**. This lane cannot read `thefsts/regivanta` (outside token scope), so the send flow is **not verified here**.

### 5.2 Provider message ownership registration

Identical route, auth and field set as §4.2, with `systemId: REGIVANTA`, `serviceId: svc-regivanta-operations`, `senderDomain: regivanta.com`. Registration is additive: it records who owns the provider message; it does not change REGIVANTA's send.

### 5.3 Tenant mapping

REGIVANTA is the tenant authority for its own customers. Same rule as §4.3: tenant-scoped binding requires an authorized tenant; the Hub never guesses a tenant from the payload.

### 5.4 Normalized event consumer

REGIVANTA consumes the same `normalizedResendEventSchema` v1.0.0. It must preserve `notificationDelivery` semantics, dedupe on `providerEventId` + `idempotencyKey`, and acknowledge idempotently. **The Hub does not recompute allocation, margin or profitability from a delivery event.** A delivery outcome is an operational signal, never a financial record.

### 5.5 Preservation of REGIVANTA ownership

REGIVANTA owns incident lifecycle, WorkOps, Aegis, risk, drift and financial governance. The Hub exports signals and owns the transport evidence that it emitted them. See `docs/integrations/REGIVANTA-RECEIVING-CONTRACT.md` for the full reconciliation against the receiving-side contract.

---

## 6. Consumer contract C — OPERON CRM (`operoncrm.com`)

**System id:** `OPERON_CRM` · **Sender domain:** `operoncrm.com` · **Service:** not yet registered in this repository (no manifest) · **Environments:** none declared

### 6.1 Existing email send flow

OPERON CRM sends its own email through Resend; the consumer path is recorded as `crm-platform/apps/convex/convex/emailService.ts`. This lane cannot read the OPERON CRM repository, so the send flow is **not verified here**.

### 6.2 Provider message ownership registration

Identical route, auth and field set as §4.2, with `systemId: OPERON_CRM`, `senderDomain: operoncrm.com`. Two things are **outstanding on the OPERON CRM side** before registration can succeed:

1. **Service identity.** The Hub requires a registered `services` row in the same environment, belonging to the `OPERON_CRM` system, with the kill switch clear. OPERON CRM has no manifest and no routing identity in this repository, so no such service exists yet. This is a governed-onboarding prerequisite, not a Resend-specific gap.
2. **Provider-id-to-org mapping.** OPERON CRM must map its own organization/tenant to the `tenantId` it registers. The Hub will not derive an org from the Resend payload, and will not access the OPERON CRM database.

### 6.3 Tenant mapping

Same rule as §4.3. OPERON CRM's organization id is the tenant authority; the Hub accepts it only when the service is authorized for it.

### 6.4 Normalized event consumer

OPERON CRM consumes the same `normalizedResendEventSchema` v1.0.0 in `crm-platform/apps/convex/convex/emailService.ts`: dedupe on `providerEventId` + `idempotencyKey`, apply its own email-status semantics, acknowledge idempotently. The Hub never accesses the OPERON CRM database.

---

## 7. What is verified, and how

| Claim | Evidence class |
| --- | --- |
| Receiver routes, signature verification, dedup, ownership, forwarding, retention | **in-process** — `tests/convex/resend-webhooks.test.ts` (29) and `tests/unit/resend-verification.test.ts` (26) |
| Signed HTTP boundary, config guards, 200/202/400/401/409/413 responses | **in-process HTTP** — `tests/integration/resend-webhook-endpoint.test.ts` (17) driving `convex/http.ts` via `t.fetch` with signed Svix requests |
| PR #10 exact-head CI | **CI** — run `51164067726`, success |
| PR #15 exact-head CI | **CI** — run `50741849604`, success |
| Product-side send flow, ownership registration call site, tenant mapping, consumer handler | **NOT VERIFIED** — product repositories are outside this lane's token scope; the file paths are recorded from the integration guide and the PM directive |
| Live Resend delivery, live webhook activation | **NOT DONE** — no activation, no real email sent |

---

## 8. What this lane did NOT do

- Did **not** rebuild, modify or duplicate the receiver in PR #10.
- Did **not** send a real email, activate Resend, or enable `ARMA_RESEND_WEBHOOK_ENABLED` / `ARMA_RESEND_FORWARDING_ENABLED`.
- Did **not** create a manifest, service identity or destination endpoint for OPERON CRM.
- Did **not** change any product repository.
- Did **not** replace the direct QUALIVANTA ↔ REGIVANTA Assurance Bridge V1.
- Did **not** change existing email functionality in any product.

---

## 9. Cross-chat dependencies

- **Chat 1:** shared router/schema ownership — the receiver lives in `convex/http.ts` and `convex/schema.ts`; any further change to those files is Chat 1's to integrate.
- **Chat 2:** contract ownership — `packages/contracts/src/resend.ts` and the synthetic QUALIVANTA `DEVELOPMENT` identity (outstanding).
- **QUALIVANTA lane** (`chat7/third-party-services-provider-integrations`): implement the ownership call in `apps/platform/lib/providers/resend.ts` and the consumer in `apps/platform/lib/notifications/webhook.ts`.
- **REGIVANTA lane:** preserve `notificationDelivery`; implement the consumer; confirm the receiving-side contract (issue #22).
- **OPERON CRM lane:** confirm the provider-id-to-org mapping and the service identity, then implement the consumer in `crm-platform/apps/convex/convex/emailService.ts`.
- **PM:** approval required for any additional Resend source/account configuration or live webhook activation.
