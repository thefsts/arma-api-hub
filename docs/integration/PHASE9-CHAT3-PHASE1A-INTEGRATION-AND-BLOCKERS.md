# Phase 9 — Chat 3 — Phase 1A Integration, Blockers and Boundary Evidence

**Date:** 2026-12-28 (UTC)
**Repository:** `thefsts/arma-api-hub` (only repository reachable from this lane's token)
**Git identity:** `thefsts <amorebey@gmail.com>`
**Lane branch:** `phase9/chat3-operational-delivery` (PR #22, DRAFT, base `main`)
**Convergence candidate:** `phase9/final-api-hub-convergence` (PR #10, DRAFT, base `main`)
**Approved development environment:** Convex — ARMA / arma-api-hub / `merry-mockingbird-631`

This document records the Phase 1A coordination items that are not code: the
PR #22 → PR #10 integration state, the REGIVANTA receiving-endpoint blocker,
the receiver-idempotency gate, and the operational-event / cost-attribution
boundary evidence. Nothing here merges, deploys, activates outbound delivery,
sends real email or touches billing.

---

## 1. 1A.1 — PR #22 into PR #10 integration state

### 1.1 What is verified

| Fact | Evidence |
| --- | --- |
| PR #22 head at the start of this Phase 1A pass | `325645700524ff77354663126b4186f38f04588a` |
| PR #10 head observed this session | `2e6be56e8409f86b4bec55ef4cb873da32977b4c` |
| `3256457` is an ancestor of `2e6be56` | `git merge-base --is-ancestor 3256457 origin/phase9/final-api-hub-convergence` → true |
| Commits on PR #10 after `3256457` | `5c0a9f6` (opt-in debug build + source-map policy), `beb1fb5` (eslint ignore + disposition register), `2e6be56` (Chat 6 Phase 1A closeout / Phase 1B reuse report) |
| Files touched by those commits | `.gitignore`, `apps/{api,worker}/package.json`, `apps/{api,worker}/tsconfig.debug.json`, `eslint.config.js`, `package.json`, `turbo.json`, `docs/operations/SOURCE-MAP-POLICY.md`, `docs/quality/CHAT6-*` — **none of them overlap** the Phase 1A files changed on this branch |
| Chat 6 disposition register | Records PR #22 as **MERGED into #10** (fast-forward) |

So the **pre-existing** PR #22 content is already inside the PR #10
convergence candidate. Chat 6 performed that fast-forward merge; this lane did
not repeat it and did not merge anything itself.

### 1.2 What this Phase 1A pass adds

The new Phase 1A completion commits are on `phase9/chat3-operational-delivery`
on top of `3256457`. They are **not** yet in `2e6be56`. Because `3256457` is an
ancestor of the convergence head, the new commits are a clean fast-forward
candidate onto PR #10 — no merge, no rebase and no conflict resolution is
required to land them.

Files added or changed in this Phase 1A pass (all additive, all inside the
operational-delivery boundary):

- `convex/lib/ackSignature.ts` (new) — server-side acknowledgement signature
  verification with a rotating keyring.
- `convex/lib/operationalEmit.ts` — the five non-alert REGIVANTA export
  producers (`systemHealth`, `dependencyHealth`, `operationalIncident`,
  `serviceAvailability`, `costAttribution`).
- `convex/connectors.ts`, `convex/costEvents.ts` — producer call sites.
- `convex/lib/validators.ts`, `convex/schema.ts`, `convex/lib/returns.ts`,
  `convex/observability.ts`, `convex/http.ts` — `retryBlocked` on delivery
  attempts (the receiver-idempotency gate).
- `apps/worker/src/{main,notificationTransport,outboxBoundary,outboxDriver}.ts`
  — `dispatchNotification` single call site and the
  `receiverIdempotencyConfirmed` gate.
- `packages/config/src/index.ts` — `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED`.
- `tests/convex/{operational-ack-signature,operational-export-producers,operational-outbox-fencing}.test.ts`
  and `tests/unit/notification-transport.test.ts` (new suites).
- `tests/unit/operational-delivery.test.ts` — gate coverage.
- `.env.example`, `docs/operations/DURABLE-OPERATIONAL-DELIVERY.md`,
  `docs/operations/SCHEDULER-REQUIREMENTS.md`,
  `docs/integrations/REGIVANTA-OBSERVATION-ACK-CONTRACT.md`,
  `docs/integrations/RESEND-CONSUMER-BOUNDARIES.md`.

### 1.3 Remaining divergence and owner action

- **Owner action (PM / Chat 6):** fast-forward `phase9/chat3-operational-delivery`
  into `phase9/final-api-hub-convergence` once this branch's exact-head CI is
  green. This lane does not merge.
- No other divergence exists between this branch and PR #10 beyond the three
  Chat 6 commits listed above.

---

## 2. 1A.3 — REGIVANTA receiving endpoint and ingestion authorization

**Status: BLOCKED — not confirmable from this lane.**

- `thefsts/regivanta` returns **404** to this lane's GitHub token
  (`gh repo view thefsts/regivanta` → "Could not resolve to a Repository"),
  re-confirmed during this pass. The same 404 is recorded for
  `arma-system-360`, `arma-lawshield`, `operon-crm`, `fsts-compliance-core`
  and `qualivanta` in `docs/planning/REUSE-ASSESSMENT.md` and
  `docs/integration/CHAT7-PROVIDER-COST-INVENTORY.md`.
- Because the repository is unreachable, **no receiving endpoint URL, no
  ingestion authorization credential, and no receiver-side idempotency
  implementation can be verified.** None is invented.
- Consequence: outbound delivery stays **disabled**. `API_HUB_DEV_OUTBOX_ENABLED`
  remains `false` and `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED`
  remains `false` (fail-closed). No notification transport is enabled.
- **Owner action (FSTS PM / REGIVANTA owner):** grant read access to
  `thefsts/regivanta`, or supply in writing (a) the receiving endpoint, (b) the
  ingestion authorization scope/credential reference, and (c) confirmation that
  the receiver deduplicates durably on `idempotencyKey`.

---

## 3. 1A.4 — Durable receiver-side idempotency gate

**Status: DONE (gate implemented and tested); receiver confirmation remains blocked under 1A.3.**

The Hub cannot verify REGIVANTA's receiver idempotency (see §2), so the safe
behaviour is to **never retry an UNCERTAIN delivery until that confirmation
exists**. That gate is now implemented end to end:

- `packages/config/src/index.ts` — `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED`
  (`booleanFlag(false)`, so it fails closed).
- `apps/worker/src/outboxDriver.ts` — when a receipt outcome is `UNCERTAIN` and
  `receiverIdempotencyConfirmed !== true`, the driver records the attempt with
  `retryBlocked: true` and emits `outbox.terminal_failure` with
  `errorCode: 'UNCERTAIN_RETRY_BLOCKED_RECEIVER_IDEMPOTENCY_UNCONFIRMED'`.
- `convex/observability.ts` (`outboxNextState`) — an `UNCERTAIN` outcome with
  `retryBlocked: true` resolves to `FAILED` (terminal), so the entry is not
  re-claimed. The attempt row keeps `outcome: UNCERTAIN` and
  `retryBlocked: true` for audit.
- `convex/lib/validators.ts`, `convex/schema.ts`, `convex/lib/returns.ts`,
  `convex/http.ts` — `retryBlocked` is a validated optional boolean on the
  attempt route and stored on `operationalOutboxAttempts`.
- `tests/unit/operational-delivery.test.ts` — new test "fails closed on
  UNCERTAIN when receiver idempotency is not confirmed" (retried 0, failed 1,
  attempt `retryBlocked: true`, terminal-failure event emitted). The two
  existing UNCERTAIN-retry tests now explicitly pass
  `receiverIdempotencyConfirmed: true`.
- `tests/convex/operational-outbox-fencing.test.ts` — proves the server-side
  state machine: `UNCERTAIN` + `retryBlocked` → `FAILED`/terminal; `UNCERTAIN`
  without it → `PENDING`.

When REGIVANTA confirms durable receiver-side dedupe on `idempotencyKey`, the
operator flips `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED=true` and
UNCERTAIN deliveries become retryable again. Until then the gate holds.

---

## 4. 1A.10 — Operational event and cost-attribution boundaries

**Status: VERIFIED — no duplicate event or cost creation across paths.**

| Path | Guarantee | Evidence |
| --- | --- | --- |
| `emitOperationalEvent` | `eventId` is derived deterministically from `environment:eventKind:dedupeKey`; a replay returns early and inserts neither a second event nor a second export. | `convex/lib/operationalEmit.ts`; `tests/convex/operational-emission.test.ts` — "a durable authorization denial emits AUTHORIZATION_FAILURE once per hour" (2 calls → 1 event, 1 outbox row). |
| `POST /operations/events` | Posting the same event twice yields exactly one outbox row. | `tests/convex/operational-emission.test.ts` — "an event posted to /operations/events is exported exactly once". |
| Alert export producer | `enqueueAlertExport` dedupes on `(eventType, environment, dedupeKey)`; a terminally failed alert export does not enqueue another alert. | `tests/convex/operational-emission.test.ts` — "a terminally failed alert export does not enqueue another alert" (events: `DEAD_LETTER`, `DELIVERY_FAILURE`; outbox rows: 1). |
| Typed export producers | Deterministic export id from `(eventType, environment, dedupeKey)`; a repeat returns `EXISTING`. | `tests/convex/operational-export-producers.test.ts` — "is idempotent for an unchanged billing period" (`EXISTING`). |
| Cost events | **Single** insert site for `apiCostEvents` (`convex/costEvents.ts` line ~255). One authoritative charge per `costEventId`, and an `idempotencyKey` replay returns `DUPLICATE`; a different `costEventId` on the same key is `IDEMPOTENCY_CONFLICT`. | `convex/costEvents.ts` `recordCostEvent`; single `insert('apiCostEvents')` grep. |
| Cost attribution export | Exports attribution only (tenant, product, connector, vendor, cost-event id, amount, currency) — never an allocation, margin or profitability field. REGIVANTA owns allocation. | `convex/costEvents.ts` `enqueueCostAttributionExport`; `tests/convex/operational-export-producers.test.ts`. |

The AI Hub ↔ API Hub cost boundary is unchanged: the AI Hub references an API
Hub cost event and never emits a second authoritative vendor charge
(`docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`,
`docs/decisions/0004-cost-ownership-and-normalized-events.md`).

---

## 5. Constraints honoured in this pass

- No merge into `main`; no merge into PR #10 by this lane; no force-push; no
  branch deletion.
- No deployment; no Resend activation; no real email; no live billing; no new
  sandbox or database; no manifest created.
- No secret exposed; no fabricated verification; all data in this document is
  read from the repository or from a tool result in this session.
