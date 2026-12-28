# Phase 9 — Chat 3 — Phase 1B Reuse Evaluation

**Date:** 2026-12-28 (UTC)
**Repository:** `thefsts/arma-api-hub` (only repository reachable from this lane's token)
**Lane branch:** `phase9/chat3-operational-delivery` (PR #22, DRAFT)
**Scope:** Evaluate existing authorized Resend, notification, webhook and delivery
implementations from the five priority systems, reuse suitable QUALIVANTA and
REGIVANTA adapters and testing patterns, and confirm no duplicate delivery
engine, incident management system or provider account is created.

---

## 1. The five priority systems — access status

| System | Repository | Access from this lane | Consequence |
| --- | --- | --- | --- |
| ARMA System 360 | `thefsts/arma-system-360` | **404** | No source readable; nothing attributed. |
| PATCHES | `thefsts/patches` | **404** | No source readable; nothing attributed. |
| ARMA Law Shield | `thefsts/arma-lawshield` | **404** | No source readable; nothing attributed. |
| QUALIVANTA | `thefsts/qualivanta` | **404** | No source readable; only the in-repo read-only mirror is available (see §2). |
| REGIVANTA | `thefsts/regivanta` | **404** (re-confirmed this session) | No source readable; only the in-repo read-only mirror is available (see §2). |

This matches the standing record in `docs/planning/REUSE-ASSESSMENT.md` and
`docs/integration/CHAT7-PROVIDER-COST-INVENTORY.md`. **No code, pattern or
credential is attributed to a repository that could not be read.** A follow-up
reuse pass is recommended once read access is granted.

The seven repositories that *are* reachable (`arma-api-hub`,
`arma-partner-api-sandbox`, `fsts-ai-hub`, `operon-marketing`, `TAYA`,
`TAYA-Website`, `thefsts.github.io`) were already assessed in
`docs/planning/REUSE-ASSESSMENT.md`; the only control-plane source among them
(`arma-partner-api-sandbox`) was reused in earlier phases and is not
re-evaluated here.

---

## 2. What is reused (already inside this repository)

Because the five priority systems are unreachable, Phase 1B reuse is limited to
material **already present in `arma-api-hub`** — including the vendored/mirrored
QUALIVANTA and REGIVANTA contracts. All of it is reused in place; nothing is
copied into a second engine.

### 2.1 QUALIVANTA adapter and testing patterns

| Artifact | What it provides | How it is reused |
| --- | --- | --- |
| `packages/governed-product-adapters/src/qualivanta-integration.ts` | Read-only mirror of QUALIVANTA's QA-evidence contract: `QA_EVIDENCE_CONTRACT_VERSION`, freshness/validation/verification-level vocabularies, `evaluateQaEvidence`, `assertNoRawArtifactPayload`, governed evidence input. | Consumed as the authoritative shape for QUALIVANTA QA evidence; never re-implemented. |
| `packages/governed-product-adapters/src/interop-contracts.ts` | `SYSTEM_CONTRACTS`, `AUTHORITY_BOUNDARIES`, `authorityFor` / `isAuthorityFor`, `describeContract`. | Used to assert authority boundaries (e.g. `qaEvidenceVerification` → QUALIVANTA; `complianceState` is not QUALIVANTA's). |
| `packages/governed-product-adapters/src/interop-acceptance.test.ts` | Acceptance-test pattern: service identity, tenant, product, environment, versions, replay, idempotency, correlation, evidence integrity, denial mapping, revocation, upstream failure. | Reused as the testing pattern for fail-closed interop behaviour; the Phase 1A suites follow the same structure (seed identity → act → assert fail-closed outcome). |
| `packages/governed-product-adapters/src/synthetic-identities.test.ts` | Pattern for a DEVELOPMENT-only synthetic identity that never relaxes a production manifest. | Reused as the pattern for environment-scoped test seeding (`seedAuthorization` / `identity` in `tests/convex/*`). |

### 2.2 REGIVANTA adapter and testing patterns

| Artifact | What it provides | How it is reused |
| --- | --- | --- |
| `packages/governed-product-adapters/src/regivanta-integration.ts` | Read-only mirror of REGIVANTA's compliance-core exchange v1: `EXCHANGE_TYPES`, `EXCHANGE_DEFINITIONS`, `buildExchange`, `exchangeIdempotencyKey`, `validateExchangeEnvelope`, `parseExchangeEnvelope`, `assertDigestOnlyPayload`, `assertRegivantaWireBindingConfirmed`. | Consumed as the authoritative shape for REGIVANTA exchanges; the outbound wire binding stays fail-closed (`PENDING_COMPLIANCE_CORE_PM_SPEC`) and is not bypassed. |
| `packages/contracts/src/regivanta.ts` | Schemas for the six `apiHub.*` REGIVANTA export types. | Used by the Phase 1A producers (`convex/lib/operationalEmit.ts`) and asserted in `tests/convex/operational-export-producers.test.ts`. |
| `tests/convex/operational-export-producers.test.ts` (new this pass) | Pattern: producer → contract schema parse → digest match → idempotent replay. | Extends the existing acceptance pattern to the six export types. |

### 2.3 Resend, notification, webhook and delivery implementations reused

| Concern | Existing implementation reused | Evidence |
| --- | --- | --- |
| Resend webhook receiver | `convex/resendWebhooks.ts` + `packages/contracts/src/resend.ts` — ownership registration, signature verification, atomic dedupe, quarantine, retention. | `tests/convex/resend-webhooks.test.ts` (29 tests), `resend-webhook-endpoint.test.ts` (17), `resend-verification.test.ts` (26). |
| Webhook delivery tables | `convex/webhooks.ts` — endpoints, deliveries, attempts, dead-letter, due-delivery claim. | Existing suites pass; no second delivery table introduced. |
| Notification mapping | `packages/observability/src/notification.ts` — `RESEND_EVENT_TO_NOTIFICATION_STATE`, `notificationStateForResendEvent`, outcome mapping. | `tests/unit/notification-transport.test.ts`. |
| Notification transport | `apps/worker/src/notificationTransport.ts` — `DisabledNotificationTransport`, `HttpNotificationTransport` (idempotency-key header), `loadNotificationTransport` (fail-closed), `dispatchNotification` single call site. | `tests/unit/notification-transport.test.ts` (12 tests). |
| Outbox delivery driver | `apps/worker/src/outboxDriver.ts` + `outboxBoundary.ts` — lease, fencing, bounded retry, outcomes. | `tests/unit/operational-delivery.test.ts` (30), `tests/convex/operational-outbox-fencing.test.ts` (6). |
| Acknowledgement verification | `convex/lib/ackSignature.ts` (new) — server-side HMAC-SHA256 verification with a rotating keyring. | `tests/convex/operational-ack-signature.test.ts` (6). |

---

## 3. No duplicate engines, incident systems or provider accounts

| Prohibited duplication | Confirmation |
| --- | --- |
| Duplicate delivery engine | **None.** One outbox (`operationalOutbox`), one driver (`apps/worker/src/outboxDriver.ts`), one webhook delivery table set (`convex/webhooks.ts`). The Phase 1A work extends these; it adds no second queue or driver. |
| Duplicate incident management system | **None.** `convex/connectors.ts` keeps `connectorIncidents` as a Hub-side signal only; the new `emitOperationalIncidentExport` reports the observation to REGIVANTA, which retains incident lifecycle authority. The Hub does not implement acknowledgement, assignment, escalation or resolution workflow. |
| Duplicate provider account | **None.** No new Resend account, domain, API key or provider credential was created or requested. `loadNotificationTransport` reads an existing endpoint/token from config and stays disabled unless every gate is satisfied. |
| Duplicate cost/allocation authority | **None.** `apiCostEvents` remains the single cost authority (one insert site); the cost-attribution export carries attribution only and REGIVANTA owns allocation. |

---

## 4. Gaps and owner actions

| Gap | Owner | Action |
| --- | --- | --- |
| Five priority-system repositories are 404 to this lane | FSTS PM / repo owners | Grant read access, or supply the relevant Resend/notification/webhook/delivery source for a follow-up reuse pass. |
| REGIVANTA receiving endpoint, ingestion authorization and receiver idempotency unconfirmed | REGIVANTA owner / PM | Supply the endpoint, authorization scope and durable idempotency confirmation (see `PHASE9-CHAT3-PHASE1A-INTEGRATION-AND-BLOCKERS.md` §2). |
| Outbound activation | PM / release owner | Requires separate authorization; outbound stays disabled and fail-closed until then. |
| QUALIVANTA/REGIVANTA adapters are read-only mirrors, not live integrations | Owning lanes | Confirm wire bindings before any live dispatch; `assertRegivantaWireBindingConfirmed()` remains fail-closed. |

---

## 5. Constraints honoured

- No duplicate delivery engine, incident management system or provider account.
- No code attributed to an unreachable repository.
- No merge, deploy, Resend activation, real email, billing, new sandbox/database
  or manifest creation.
- No secret exposed; no fabricated verification.
