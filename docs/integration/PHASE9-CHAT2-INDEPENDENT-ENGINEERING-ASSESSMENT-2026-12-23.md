# ARMA API HUB — P0 INDEPENDENT ENGINEERING ASSESSMENT ADDENDUM

**Lane:** Chat 2 — SDK / Core / AI Hub contract coordination
**Branch:** `phase9/chat3-governed-product-implementation`
**PR:** #8 (draft, base `main`, mergeable)
**Report date:** 2026-12-23
**Status:** Independent engineering assessment. **New findings only.** No implementation scope expanded. No code changed by this addendum.

---

## 0. Scope, method and honesty statement

This addendum is the independent engineering assessment requested in addition to the P0 full development status checkpoint (`docs/integration/PHASE9-CHAT2-P0-STATUS-CHECKPOINT-2026-12-23.md`). That checkpoint has already been delivered; this document **does not repeat it**. It contains only new findings, missing requirements and independent recommendations.

The assessment was performed against the **actual implementation**, not against the contracts/docs lane. The authoritative implementation is PR #10 head `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` (local ref `pr10head2`). PR #8 (`2552abf`) is a contracts/docs/package lane whose `apps/api/src/app.ts` is 94 lines with only `/healthz`, `/readyz`, `/v1/validate`; the real Hub HTTP surface (`/v1/dispatch`, `/v1/operations/*`) lives in PR #10. Every finding below cites the PR #10 file and line where it was verified.

**Honesty invariants applied throughout:** PASS ≠ COMPLIANT, IMPLEMENTED ≠ CERTIFIED, READY ≠ CERTIFIED, APPROVED ≠ RELEASED, RECEIVED ≠ APPLIED, APPROVED ≠ ACTIVE, PROVISIONED ≠ VERIFIED, HEALTHY ≠ COMPLIANT, ACCEPTED ≠ COMPLETED, UNKNOWN ≠ HEALTHY. Nothing here is a certification, a capacity claim, or a live-integration claim.

**Evidence classes used:** `[VERIFIED]` = read directly from the repository at `pr10head2` or via GitHub API; `[CODE-LEVEL]` = inferred from code structure with exact reference; `[ESTIMATE]` = engineering-hours estimate, not a commitment; `[UNVERIFIED]` = could not be confirmed because the repository was not reachable.

### 0.1 Effective Ninja GitHub repository permissions — verified, not assumed

The `permissions` object returned by the GitHub API is all-false on both reachable repositories and is therefore uninformative. Effective access was verified by probing real endpoints:

| Repository | Contents | Branches | Issues | Actions | Effective read | Write |
| --- | --- | --- | --- | --- | --- | --- |
| `thefsts/arma-api-hub` | 200 | 200 | 200 | 200 | **YES** `[VERIFIED]` | push via `GITHUB_TOKEN` to existing branch only `[VERIFIED]` |
| `thefsts/fsts-ai-hub` | 200 | 200 | 200 | 200 | **YES** `[VERIFIED]` | not attempted / not authorized |
| `thefsts/FSTS-COMPLIANCE-CORE` | 404 | — | — | — | **NO** `[VERIFIED]` | no |
| `thefsts/regivanta` | 404 | — | — | — | **NO** `[VERIFIED]` | no |
| `thefsts/qualivanta` | 404 | — | — | — | **NO** `[VERIFIED]` | no |

`gh api repos/thefsts/arma-api-hub/installation` returns HTTP 401 "A JSON web token could not be decoded" (installation tokens are not JWTs). `gh api user/repos` returns 403 "Resource not accessible by integration". `gh api orgs/thefsts/repos` returns 404. Authenticated identity is `superninja-app[bot]` via `GITHUB_TOKEN`. **Consequence:** the Hub and AI Hub can be verified directly; Core, REGIVANTA and QUALIVANTA cannot be verified from this session and any statement about them is `[UNVERIFIED]` unless it comes from a committed contract artifact.

---

## 1. Important functionality we are missing

### REC-01 — No automatic scheduling layer at all (no `convex/crons.ts`, no `scheduler`)
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `git grep -nE "crons|scheduler" pr10head2 -- convex apps packages` returns **zero matches**. There is no `convex/crons.ts`. Consequently nothing drives: retry scheduling, lease-expiry sweep, outbox drain, SLO window computation, retention/GC, or quota-window reset. The retry schedule exists as a constant (`apps/worker/src/retry.ts`: `RETRY_SCHEDULE_MS = [1_000, 5_000, 30_000, 120_000, 600_000]`, `MAX_RETRY_ATTEMPTS`, `computeBackoff`, `canAutoRetry`) but is never scheduled by a durable timer; the worker loop (`apps/worker/src/loop.ts`, `createWorkerLoop`) is single-flight and must be started externally.
- **Reusable code:** `convex/jobQueue.ts` already exposes `reserve`/`reschedule`/`dead-letter`/`hold`/`reconcile` mutations and `MAX_SWEEP = 200`; `convex/observability.ts` persists SLO windows and the outbox; `apps/worker/src/retry.ts` already defines the backoff schedule.
- **Proposed solution:** Add `convex/crons.ts` with `cronJobs()` registering: (a) a 30s queue sweep that calls the existing `jobQueue` reconcile/reschedule path for due jobs and expired leases; (b) a 60s outbox drain; (c) a 5-minute SLO window roll-up; (d) a daily retention/GC job. Each cron must be idempotent and bounded (`MAX_SWEEP`), and must emit an operational event on partial progress.
- **Responsible system / lane:** API Hub — Chat 3 (implementation lane, PR #10).
- **Est. hours:** 12–16 `[ESTIMATE]`.
- **Security implications:** Cron entrypoints must remain internal-only (`internalMutation`/`internalQuery`), never exposed via `convex/http.ts`. A sweep that trusts unauthenticated input would be a privilege-escalation surface.
- **Dependencies:** `convex/jobQueue.ts`, `convex/observability.ts`, `apps/worker/src/retry.ts` (all present in PR #10).
- **January impact:** **BLOCKER.** Without a scheduler, every recovery and monitoring loop is manual; the Hub cannot self-recover and cannot prove SLO windows.

### REC-02 — No ingress rate limiting or abuse control
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `git grep -nE "rateLimit|RATE_LIMIT|rate_limit" pr10head2 -- apps/api/src` returns **zero matches**. `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md` claims `convex/rateLimits.ts` exists; `git ls-tree` shows **no such file** — the only rate-limit touchpoint is `rateLimitWindows` inside `convex/costControls.ts`. `/v1/dispatch` (`apps/api/src/app.ts` line 542) and `/v1/validate` have no per-identity or per-IP throttle.
- **Reusable code:** `rateLimitWindows` table and the `consumeQuota`/threshold pattern in `convex/costControls.ts`; `operatorTokenMatches` timing-safe comparison in `apps/api/src/operations.ts`.
- **Proposed solution:** Add an ingress limiter keyed on `serviceIdentityId` (and optionally source IP) in the pre-dispatch validation chain, backed by `rateLimitWindows` with atomic window increment, returning a `429` with a stable denial code added to `HUB_DENIAL_CODES`. Enforce a hard cap on `/v1/validate` to protect the signature-verification path (a signature oracle).
- **Responsible system / lane:** API Hub — Chat 3 (ingress) with Chat 4 (security review).
- **Est. hours:** 10–14 `[ESTIMATE]`.
- **Security implications:** **High.** An unthrottled `/v1/validate` is a signature-verification oracle and a CPU-exhaustion vector; an unthrottled `/v1/dispatch` is a queue-flood vector. Rate limiting is a security control, not only a cost control.
- **Dependencies:** `convex/costControls.ts` window model; `HUB_DENIAL_CODES` in `packages/contracts`.
- **January impact:** **BLOCKER** for any exposure beyond a trusted internal caller.

### REC-03 — HTTP server has no body limit or timeouts
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `apps/api/src/app.ts` line 238 constructs `Fastify({ logger: false })` with **no** `bodyLimit`, `requestTimeout`, `connectionTimeout` or `keepAliveTimeout`; `git grep -nE "bodyLimit|requestTimeout|connectionTimeout|keepAliveTimeout" pr10head2 -- apps` returns zero matches.
- **Reusable code:** none needed; Fastify options are built-in.
- **Proposed solution:** Set `bodyLimit` (e.g. 256 KiB, aligned with `MAX_PAYLOAD_BYTES = 65_536` in `convex/jobQueue.ts` plus envelope overhead), `requestTimeout`, `connectionTimeout`, `keepAliveTimeout`, and a `maxParamLength`. Fail closed with a stable error envelope on limit breach.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 2–4 `[ESTIMATE]`.
- **Security implications:** **High.** Unbounded request bodies are a memory-exhaustion DoS; unbounded slow connections are a slowloris vector.
- **Dependencies:** none.
- **January impact:** **BLOCKER** for safe exposure.

### REC-04 — No circuit breaker or dependency-failure isolation
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `git grep -niE "circuit.?breaker|circuitBreaker" pr10head2 -- apps packages` returns zero matches. The only `circuit_open` reference is a string mapping in `packages/governed-product-adapters/src/ai-hub-integration.ts` line 374 (`circuit_open` → `{ code: 'DEPENDENCY_UNAVAILABLE', disposition: 'CLEAN_RETRYABLE' }`). There is no breaker state machine, no half-open probe, no per-dependency isolation.
- **Reusable code:** the `FailureClass` model in `apps/worker/src/retry.ts` (`CLEAN_RETRYABLE` / `AMBIGUOUS` / `TERMINAL`) and the `connectorHealth` table in `convex/schema.ts`.
- **Proposed solution:** Implement a breaker keyed per destination dependency (Core, AI Hub, vendor connectors) with closed/open/half-open states persisted in `connectorHealth`, driven by the cron sweep. While open, fail fast with `DEPENDENCY_UNAVAILABLE` and `CLEAN_RETRYABLE` rather than queuing retries into a dead dependency.
- **Responsible system / lane:** API Hub — Chat 3 (worker) with Chat 2 (adapter contract).
- **Est. hours:** 12–16 `[ESTIMATE]`.
- **Security implications:** Low; reduces retry storms that could be amplified into a denial-of-service against Core.
- **Dependencies:** REC-01 (scheduler), `connectorHealth`, `retry.ts`.
- **January impact:** Degraded resilience; not a hard blocker if the dependency set is small, but recommended before internal production.

### REC-05 — Durable incident model is absent; `connectorIncidents` is orphaned
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `convex/schema.ts` defines `connectorIncidents` and `connectorHealth`, but `git ls-tree -r --name-only pr10head2 -- convex | grep -i incident` returns **no module**. There is no `convex/incidents.ts`; no mutation creates, transitions or closes an incident. The FSTS workflow requires "durable incident or defect".
- **Reusable code:** `connectorIncidents` table, `convex/audit.ts` (`write`, `listByTarget`), `apps/api/src/operations.ts` (`OperationalEventBuffer`, durability labels `DURABLE` vs `IN_PROCESS_NON_AUTHORITATIVE`).
- **Proposed solution:** Add `convex/incidents.ts` with a small state machine (OPEN → ACKNOWLEDGED → INVESTIGATING → RESOLVED → CLOSED, plus REOPENED), internal-only mutations, and an audit event per transition. Wire operational events of severity ≥ threshold to auto-open an incident via the cron sweep.
- **Responsible system / lane:** API Hub — Chat 3; incident taxonomy aligned with Chat 4.
- **Est. hours:** 14–18 `[ESTIMATE]`.
- **Security implications:** Low; incident records must be append-only and audit-linked.
- **Dependencies:** REC-01, REC-10 (notification).
- **January impact:** **Blocker for the full FSTS workflow** (detection → durable incident). Not a blocker for transport-only readiness.

### REC-06 — No audit export or tamper-evident stream
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `convex/audit.ts` exposes only `write`, `recordDeniedAdministration`, `listRecent`, `listByTarget` — all internal, no export, no streaming, no hash chain. `git grep -nE "export|stream"` on that file shows only the mutation/query exports.
- **Reusable code:** `convex/audit.ts`, `convex/observability.ts` outbox, `packages/observability/src/outbox.ts`.
- **Proposed solution:** Add an append-only audit export to the existing outbox with periodic signed export receipts, plus a per-record hash chain (`prevHash`, `hash`) so tampering is detectable. Export sink must be a governed, authenticated destination.
- **Responsible system / lane:** API Hub — Chat 3 with Chat 4 (security).
- **Est. hours:** 10–14 `[ESTIMATE]`.
- **Security implications:** Medium; export destination credentials must be resolved via `resolveGovernedSecret` and never held by the ingress.
- **Dependencies:** `convex/observability.ts` outbox, REC-01 (drain).
- **January impact:** Needed for any compliance claim; not a transport blocker.

### REC-07 — No human notification or acknowledgement delivery
- **Priority:** P0 (see REC-52–55 for the full treatment)
- **Evidence:** `[VERIFIED]` `git grep -niE "pagerduty|slack|opsgenie|alertmanager|oncall|on-call" pr10head2 -- apps packages convex docs` returns **zero matches**. There is no alerting path to a human. `/v1/metrics` (Prometheus text) and `/v1/operations/*` (operator read model) exist but nothing pushes an alert.
- **Reusable code:** `webhookEndpoints`, `webhookDeliveries`, `deliveryAttempts`, `resendWebhookEvents` tables in `convex/schema.ts`; `packages/observability/src/outbox.ts`.
- **Proposed solution:** See REC-52–55. Minimum viable: a durable notification outbox with acknowledgement tracking and an escalation timer, delivered through the existing webhook delivery machinery.
- **Responsible system / lane:** API Hub — Chat 3 with Chat 4 (on-call runbook).
- **Est. hours:** covered in REC-52–55.
- **Security implications:** Notification payloads must be redacted (no secrets, no raw credentials).
- **Dependencies:** REC-01, REC-05.
- **January impact:** **BLOCKER** — an outage with no human notification is an undetected outage.

### REC-08 — No backup, restore or disaster-recovery procedure or verification
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `git grep -niE "disaster|backup|restore" pr10head2 -- docs` returns only incidental matches (a `backup/pre-rebase` git branch mention and rollback prose in `CONVERGENCE-DEPLOYMENT-PACKAGE.md` line 190 "requires no data restore"). There is no backup runbook, no RPO/RTO statement, no restore drill.
- **Reusable code:** none.
- **Proposed solution:** Document Convex backup/restore procedure for the approved deployment (`merry-mockingbird-631`), define RPO/RTO, and run a documented restore drill into a non-production deployment. Record the drill result; do not claim a recovery capability that was not exercised.
- **Responsible system / lane:** API Hub — Chat 3 (operations) with FSTS owner (infrastructure authority).
- **Est. hours:** 8–12 `[ESTIMATE]` (excluding any vendor cost).
- **Security implications:** Backups contain credential *references* and audit data; restore access must be restricted and audited.
- **Dependencies:** Approved infrastructure only; no new hosted sandbox.
- **January impact:** **BLOCKER** for internal production readiness.

### REC-09 — Operational console and docs app are stubs
- **Priority:** P2
- **Evidence:** `[VERIFIED]` `apps/console/src/index.ts` re-exports only `renderConsoleShell` / `CONSOLE_SECTIONS` from `./shell.js`; `apps/docs/src/index.ts` exports `DOCS_SECTIONS` only. Neither is a functioning operator UI.
- **Reusable code:** `apps/api/src/operations.ts` read model; `packages/ui`.
- **Proposed solution:** Defer a full console. For January, the operator surface is the authenticated `/v1/operations/*` API plus a runbook; a console is a convenience, not a readiness gate.
- **Responsible system / lane:** API Hub — Chat 3 (deferred).
- **Est. hours:** 40+ `[ESTIMATE]` if built.
- **Security implications:** A console would add an authenticated UI surface and session management; deferring avoids that risk.
- **Dependencies:** none for deferral.
- **January impact:** None if deferred; see REC-65.

---

## 2. Functionality required before internal production

### REC-10 — Cron-driven lease sweep, retry scheduling and outbox drain
- **Priority:** P0
- **Evidence:** `[VERIFIED]` same as REC-01. `convex/jobQueue.ts` has `JobQueueStatus = 'READY'|'IN_FLIGHT'|'HELD'|'QUARANTINED'|'ACKED'|'DEAD_LETTERED'`, atomic reservation, lease fencing and `MAX_SWEEP = 200`, but nothing calls the sweep on a timer.
- **Reusable code:** `convex/jobQueue.ts` (`reserve`, `reschedule`, `dead-letter`, `reconcile`), `convex/observability.ts` outbox, `apps/worker/src/loop.ts`.
- **Proposed solution:** Implement REC-01 with explicit lease-expiry detection (stale `IN_FLIGHT` past lease → requeue or quarantine), retry scheduling from `RETRY_SCHEDULE_MS`, and outbox drain. Emit an operational event per sweep with counts.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 12–16 `[ESTIMATE]` (overlaps REC-01; count once).
- **Security implications:** Internal-only; bounded sweep.
- **Dependencies:** REC-01.
- **January impact:** **BLOCKER.**

### REC-11 — Minimal on-call alerting and SLO burn alerts
- **Priority:** P0
- **Evidence:** `[VERIFIED]` REC-07; `docs/operations/SLO-INTERNAL-TARGETS.md` defines targets but nothing evaluates them on a timer or alerts on burn.
- **Reusable code:** `convex/observability.ts` SLO window persistence; `packages/observability/src/slo.ts`.
- **Proposed solution:** Evaluate SLO windows on a cron, emit `apiHub.sloBurn` events, route to the notification outbox (REC-52). Start with one channel and one escalation step; do not build a full paging stack.
- **Responsible system / lane:** API Hub — Chat 3 with Chat 4 (on-call).
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Redact payloads; authenticate the notification sink.
- **Dependencies:** REC-01, REC-52.
- **January impact:** **BLOCKER.**

### REC-12 — Backup/restore verification and RPO/RTO
- **Priority:** P0
- **Evidence:** REC-08.
- **Reusable code:** none.
- **Proposed solution:** As REC-08; add a documented, dated restore drill result to `docs/operations/`.
- **Responsible system / lane:** API Hub — Chat 3 with FSTS owner.
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Restrict and audit restore access.
- **Dependencies:** Approved infrastructure only.
- **January impact:** **BLOCKER.**

### REC-13 — Ingress rate limiting
- **Priority:** P0
- **Evidence:** REC-02.
- **Reusable code:** `rateLimitWindows` in `convex/costControls.ts`.
- **Proposed solution:** As REC-02.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** 10–14 `[ESTIMATE]`.
- **Security implications:** High (see REC-02).
- **Dependencies:** `HUB_DENIAL_CODES`.
- **January impact:** **BLOCKER.**

### REC-14 — Execute the performance and capacity test plan
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `docs/qa/PERFORMANCE-TEST-PLAN.md` states **"Status: NOT EXECUTED"** and "no capacity gate may be marked PASS until the bounded plan below has been run". `git ls-tree -r --name-only pr10head2 | grep -iE "perf|load|bench"` returns only the plan document — **no test code**.
- **Reusable code:** none; the plan is the spec.
- **Proposed solution:** Implement the bounded load tests against the approved DEVELOPMENT deployment (`merry-mockingbird-631`), record results, and only then mark a capacity gate. Until then, no capacity claim.
- **Responsible system / lane:** API Hub — Chat 4 (QA) with Chat 3 (implementation support).
- **Est. hours:** 16–24 `[ESTIMATE]`.
- **Security implications:** Load tests must target DEVELOPMENT only and must not be represented as production verification.
- **Dependencies:** REC-01, REC-03 (so limits exist to test).
- **January impact:** **BLOCKER** for a capacity claim; not a transport blocker.

### REC-15 — Audit export and retention enforcement
- **Priority:** P1
- **Evidence:** REC-06; `packages/observability/src/retention.ts` exists but nothing schedules retention enforcement (no cron).
- **Reusable code:** `packages/observability/src/retention.ts`, `convex/audit.ts`.
- **Proposed solution:** Schedule retention enforcement via cron and export audit to the outbox with signed receipts.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** 10–14 `[ESTIMATE]`.
- **Security implications:** Medium.
- **Dependencies:** REC-01.
- **January impact:** Compliance readiness; not a transport blocker.

---

## 3. Functionality required before commercial release

### REC-16 — Quota consumption is non-atomic (read-then-patch)
- **Priority:** P0 (commercial)
- **Evidence:** `[VERIFIED]` `convex/costControls.ts` `consumeQuota` (line 155) reads the quota doc, computes `consumedQuantity = quota.consumedQuantity + args.amount`, then `ctx.db.patch`. Under concurrent invocations this is a lost-update race; there is no reserve/commit/release.
- **Reusable code:** the existing `quotaAllocations` table and `evaluateThreshold`.
- **Proposed solution:** Replace read-then-patch with an atomic reserve/commit/release model (reserve increments with optimistic concurrency or a serialized mutation per quota), commit on verified usage, release on failure. Emit a durable receipt per reservation.
- **Responsible system / lane:** API Hub — Chat 3 (cost controls) with REGIVANTA (financial governance) `[UNVERIFIED — REGIVANTA repo unreachable]`.
- **Est. hours:** 14–20 `[ESTIMATE]`.
- **Security implications:** Medium; prevents over-consumption and under-billing.
- **Dependencies:** REGIVANTA Cost Guard contract (REC-20).
- **January impact:** Not a transport blocker; **blocker for commercial release**.

### REC-17 — Tenant and customer attribution are optional
- **Priority:** P0 (commercial)
- **Evidence:** `[VERIFIED]` `packages/contracts/src/cost.ts` lines 85–86 and 263–264: `tenantId: opaqueIdSchema.optional()` and `customerRef: opaqueIdSchema.optional()`. Without mandatory attribution, usage cannot be reliably attributed to a product/tenant for metering or charge.
- **Reusable code:** `opaqueIdSchema`; `apiUsageRecords` table.
- **Proposed solution:** Make `tenantId` and `customerRef` required on the commercial usage/charge contracts (or introduce a strict variant), and reject unattributed usage at the metering boundary. Keep the governed transport contract unchanged where attribution is genuinely optional for internal calls.
- **Responsible system / lane:** API Hub — Chat 2 (contracts) with Chat 3 (enforcement).
- **Est. hours:** 4–8 `[ESTIMATE]`.
- **Security implications:** Low; improves auditability.
- **Dependencies:** none.
- **January impact:** Commercial only.

### REC-18 — Commercial infrastructure capabilities are largely unimplemented
- **Priority:** P1 (commercial)
- **Evidence:** `[VERIFIED]` `convex/schema.ts` defines `apiVendors`, `vendorPriceVersions`, `connectorSubscriptions`, `apiUsageRecords`, `apiCostEvents`, `quotaAllocations`, `usageBudgets`, `spendingLimits`, `costAnomalies`, `costReconciliations`, `costExportReceipts`, `vendorShutdownControls` — the **data model exists** — but there is no subscription-entitlement enforcement, no per-request allowance check wired into `/v1/dispatch`, no pricing-version resolution at charge time, no durable charge receipt, and no financial reconciliation job. The Hub must **not** become a separate billing engine.
- **Reusable code:** the cost tables above; `packages/contracts/src/cost.ts`; `convex/costControls.ts`.
- **Proposed solution:** Keep the Hub as governed transport + metering *evidence*. Emit durable usage/cost events to REGIVANTA (the financial governance authority) rather than computing charges in the Hub. Add an entitlement check (does this service identity have an active subscription/allowance?) as a gate before dispatch, and a durable usage receipt per accepted dispatch.
- **Responsible system / lane:** API Hub — Chat 3 (evidence emission); REGIVANTA — financial authority `[UNVERIFIED]`.
- **Est. hours:** 24–36 `[ESTIMATE]` (Hub side only).
- **Security implications:** Medium; entitlement bypass would be a commercial-integrity defect.
- **Dependencies:** REGIVANTA Cost Guard contract; approved pricing-version history.
- **January impact:** Not a transport blocker; **blocker for commercial release**. Live billing remains disabled.

### REC-19 — Duplicate-charge prevention across retries is not proven
- **Priority:** P0 (commercial)
- **Evidence:** `[CODE-LEVEL]` `convex/jobQueue.ts` provides idempotent enqueue by `jobId = signed.requestId` and the ingress replay boundary is the durable idempotency check; however `apiUsageRecords` has no documented idempotency key tying a usage record to the dispatch `requestId`, and the quota path (REC-16) is non-atomic. Duplicate usage on retry cannot be ruled out from code inspection alone.
- **Reusable code:** `idempotencyRecords`, `apiUsageRecords`, `convex/idempotency.ts`.
- **Proposed solution:** Key every usage/cost event on the dispatch `requestId` (and `idempotencyKey`), enforce uniqueness at write time, and add a regression test proving a retried dispatch produces exactly one usage record.
- **Responsible system / lane:** API Hub — Chat 3 with Chat 4 (test).
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-16, REC-18.
- **January impact:** Commercial only.

### REC-20 — REGIVANTA Cost Guard integration contract is not confirmed
- **Priority:** P1 (commercial)
- **Evidence:** `[UNVERIFIED]` `thefsts/regivanta` is unreachable (HTTP 404). The Hub has `packages/contracts/src/regivanta.ts` and cost tables, but no confirmed authoritative REGIVANTA Cost Guard contract from this session.
- **Reusable code:** `packages/contracts/src/regivanta.ts`.
- **Proposed solution:** Obtain the authoritative REGIVANTA Cost Guard contract through an authorized channel; reconcile the Hub's cost-event schema against it; keep the integration disabled until confirmed.
- **Responsible system / lane:** REGIVANTA (authority) with API Hub — Chat 2 (contracts).
- **Est. hours:** 8–12 `[ESTIMATE]` (Hub side).
- **Security implications:** Low.
- **Dependencies:** Cross-repo access to REGIVANTA (currently blocked).
- **January impact:** Commercial only.

### REC-21 — Credential isolation per tenant/service identity needs an explicit verification test
- **Priority:** P1
- **Evidence:** `[CODE-LEVEL]` `convex/credentials.ts` stores key **references only** (never key material) with versions and `getByKeyId`; `resolveGovernedSecret(serviceIdentityId)` is called in the ingress. Isolation is structurally plausible but there is no dedicated cross-tenant credential-isolation test cited in this assessment.
- **Reusable code:** `convex/credentials.ts`, `convex/audit.ts` (`recordDeniedAdministration`).
- **Proposed solution:** Add a security test proving a service identity cannot resolve another identity's credential and that denied attempts are audited. Reuse the existing security test suite (`tests/security/`).
- **Responsible system / lane:** API Hub — Chat 4 (security).
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** **High** if a gap exists.
- **Dependencies:** none.
- **January impact:** Should be closed before internal production.

### REC-22 — Per-subscription rate-limit tiers
- **Priority:** P2 (commercial)
- **Evidence:** REC-02; no tiering exists.
- **Reusable code:** `rateLimitWindows`, `connectorSubscriptions`.
- **Proposed solution:** Derive limit tiers from subscription entitlements once REC-18 exists.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-02, REC-18.
- **January impact:** Commercial only.

---

## 4. Architectural weaknesses

### REC-23 — Duplicated retry, outbox, idempotency and queue implementations
- **Priority:** P1
- **Evidence:** `[VERIFIED]`
  - Retry: `apps/worker/src/retry.ts` **and** `packages/governed-product-client/src/retry.ts`.
  - Outbox: `packages/observability/src/outbox.ts` **and** `convex/observability.ts` (and tests in `tests/contract/regivanta-outbox.test.ts`, `tests/convex/operational-outbox.test.ts`, `tests/unit/outbox.test.ts`).
  - Idempotency: `convex/idempotency.ts` **and** fixtures `tests/fixtures/core-handoff/convex/lib/idempotency.ts` and `tests/fixtures/core-handoff/packages/api-hub-contract/src/idempotency.mjs`.
  - Queue: `apps/worker/src/queue.ts` (`InMemoryQueue`, "local/tests only") **and** `convex/jobQueue.ts` (durable).
- **Reusable code:** the durable implementations (`convex/jobQueue.ts`, `convex/idempotency.ts`, `convex/observability.ts`) should be the single source of truth; the client-side retry in `packages/governed-product-client/src/retry.ts` serves a different boundary (product→Hub) and should be explicitly documented as distinct rather than merged blindly.
- **Proposed solution:** Consolidate worker retry onto one module; document the outbox as one durable implementation with the client-side helper clearly scoped; keep `InMemoryQueue` strictly test-only and assert it is never wired in production composition (`apps/worker/src/composition.ts`). Fixture duplicates are acceptable as test fixtures but must be labelled.
- **Responsible system / lane:** API Hub — Chat 3 with Chat 2 (package boundaries).
- **Est. hours:** 10–16 `[ESTIMATE]`.
- **Security implications:** Low; reduces drift risk between two retry policies.
- **Dependencies:** none.
- **January impact:** Maintainability; not a hard blocker.

### REC-24 — Seven unroutable Core operations and scope vocabulary drift
- **Priority:** P1
- **Evidence:** `[VERIFIED]` Core registry: 26 operations / 19 routable / 7 unroutable (`exception.request`, `exception.decide`, `remediation.create`, `remediation.action.record`, `remediation.close`, `remediation.reopen`, `readiness.snapshot.record`); 22 `coreScopes`, 8 `hubScopes`; 11 governed actions. The unroutable operations are exactly the incident/remediation lifecycle operations the FSTS workflow needs.
- **Reusable code:** `packages/compliance-core-client/src/index.ts`, `contracts/compliance-core/`.
- **Proposed solution:** Track the 7 unroutable operations as a named dependency on Core; do not implement them in the Hub. Document the mapping from Hub scope → Core scope and add a contract test that fails if the registries drift.
- **Responsible system / lane:** Compliance Core (authority) with API Hub — Chat 2 (contracts).
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** Core registry `[UNVERIFIED — repo unreachable]`.
- **January impact:** Blocks the incident/remediation portion of the FSTS workflow.

### REC-25 — Worker loop is externally started; no supervision or restart policy
- **Priority:** P1
- **Evidence:** `[CODE-LEVEL]` `apps/worker/src/loop.ts` (`createWorkerLoop`) is single-flight with graceful drain and idempotent stop, but nothing supervises it; `apps/worker/src/main.ts` must be launched by an external process manager. There is no documented restart/supervision policy in `docs/operations/RUNTIME-HOSTING-PLAN.md` that this assessment could verify.
- **Reusable code:** `createWorkerLoop` (`onTickError`, `onStop` hooks).
- **Proposed solution:** Document the hosting/supervision model (process manager, restart policy, health probe) and ensure `onTickError` surfaces to the operational event buffer. Prefer cron-driven work over a long-lived loop where possible.
- **Responsible system / lane:** API Hub — Chat 3 (operations).
- **Est. hours:** 4–8 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-01.
- **January impact:** Operational reliability.

### REC-26 — No boot-time configuration guard / environment assertion
- **Priority:** P2
- **Evidence:** `[CODE-LEVEL]` the ingress fails closed per-request (`ENVIRONMENT_MISMATCH` 403, `INGRESS_NOT_CONFIGURED` 503, `RECEIPT_SIGNING_NOT_CONFIGURED` 503), which is good, but there is no documented startup assertion that required secrets/signers are present so misconfiguration is discovered at boot rather than on first request.
- **Reusable code:** `packages/config`.
- **Proposed solution:** Add a startup self-check that logs (not prints secrets) which required capabilities are configured and refuses to report ready if a required signer is absent.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–6 `[ESTIMATE]`.
- **Security implications:** Low; avoids leaking secrets in logs.
- **Dependencies:** none.
- **January impact:** Operational.

---

## 5. Security and authorization weaknesses

### REC-27 — Unthrottled signature-verification oracle
- **Priority:** P0
- **Evidence:** REC-02; `/v1/validate` performs signature verification (`verifyCanonicalRequestSignature`) and `replayGuard.consume` with no rate limit (`apps/api/src/app.ts`).
- **Reusable code:** `apps/api/src/operations.ts` timing-safe comparison pattern.
- **Proposed solution:** Rate limit `/v1/validate` per identity/IP; add a hard cap and backoff. Consider requiring a valid identity before expensive verification.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** included in REC-02.
- **Security implications:** **High.**
- **Dependencies:** REC-02.
- **January impact:** **BLOCKER.**

### REC-28 — Audit immutability and export
- **Priority:** P1
- **Evidence:** REC-06.
- **Reusable code:** `convex/audit.ts`.
- **Proposed solution:** Hash-chain audit records and export via outbox with signed receipts.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** included in REC-06.
- **Security implications:** Medium.
- **Dependencies:** REC-01.
- **January impact:** Compliance readiness.

### REC-29 — Credential rotation and expiry automation
- **Priority:** P1
- **Evidence:** `[CODE-LEVEL]` `convex/credentials.ts` supports versions and `getByKeyId`; `docs/qa/DEFECT-REGISTER.md` records SEC-04 (revocation permanence) as FIXED, and expiry boundary/rotation PASS. There is no scheduled rotation or expiry reminder.
- **Reusable code:** `convex/credentials.ts`, `convex/crons.ts` (REC-01).
- **Proposed solution:** Schedule an expiry scan that emits operational events before a credential expires; never auto-rotate without an authorization gate.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Medium; prevents expiry outages.
- **Dependencies:** REC-01.
- **January impact:** Operational.

### REC-30 — Single shared operator token with no per-operator identity
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `apps/api/src/operations.ts` `operatorTokenMatches(provided, expected)` returns `'OK' | 'NOT_CONFIGURED' | 'DENIED'` using `timingSafeEqual` — a single shared token. There is no per-operator identity, so `/v1/operations/*` access cannot be attributed to a named operator in the audit log.
- **Reusable code:** `operatorTokenMatches`, `convex/audit.ts`.
- **Proposed solution:** Move to per-operator credentials (or at minimum a token-per-operator map) so operations access is attributable; record the operator identity in audit events.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** **Medium-High**; shared credentials defeat accountability.
- **Dependencies:** `convex/audit.ts`.
- **January impact:** Recommended before internal production.

### REC-31 — Replay boundary asymmetry between `/v1/validate` and `/v1/dispatch`
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `/v1/validate` uses a volatile nonce guard (`replayGuard.consume(serviceId, nonce)` → `NONCE_REPLAYED`); `/v1/dispatch` relies on the durable idempotency boundary (`jobId = signed.requestId`) rather than the nonce guard. The design intent is documented, but there is no test cited here proving that a replayed dispatch with the **same `requestId` but a different body/payloadHash** is rejected rather than deduplicated silently.
- **Reusable code:** `convex/idempotency.ts`, `convex/jobQueue.ts`.
- **Proposed solution:** Add a regression test: same `requestId`, different `payloadHash` → reject (not silently dedupe). Confirm the idempotency record stores and compares the payload hash.
- **Responsible system / lane:** API Hub — Chat 4 (security test) with Chat 3.
- **Est. hours:** 4–8 `[ESTIMATE]`.
- **Security implications:** **High** if a mutated replay is accepted.
- **Dependencies:** none.
- **January impact:** Should be closed before internal production.

### REC-32 — CI security gate coverage
- **Priority:** P2
- **Evidence:** `[VERIFIED]` PR #8 `pnpm validate` runs `secret:scan` and `deps:check`; PR #10 adds `deps:audit` (`pnpm audit --audit-level high`) and `sbom` (CycloneDX 1.5 via `scripts/sbom.mjs`). There is no SAST/static-analysis step beyond lint/typecheck.
- **Reusable code:** `scripts/sbom.mjs`, existing CI workflow.
- **Proposed solution:** Add a static-analysis step (e.g. a dependency-free lint rule set or a vetted SAST action) and keep `deps:audit` as a required gate. Do not add paid tooling (standing restriction: no additional spending).
- **Responsible system / lane:** API Hub — Chat 4 (CI).
- **Est. hours:** 4–8 `[ESTIMATE]`.
- **Security implications:** Medium.
- **Dependencies:** none.
- **January impact:** Optional.

---

## 6. Performance and scalability risks

### REC-33 — Unbounded request bodies and slow connections
- **Priority:** P0
- **Evidence:** REC-03.
- **Reusable code:** Fastify built-in options.
- **Proposed solution:** As REC-03.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 2–4 `[ESTIMATE]`.
- **Security implications:** High.
- **Dependencies:** none.
- **January impact:** **BLOCKER.**

### REC-34 — In-memory operational event ring buffer loses events on restart
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `apps/api/src/operations.ts` `OperationalEventBuffer` with `MAX_OPERATIONAL_EVENTS = 500`; durability labels distinguish `DURABLE` vs `IN_PROCESS_NON_AUTHORITATIVE`, and incident/reconciliation/spending-limit kinds are refused `503 DURABLE_STORE_REQUIRED` without a durable sink. The buffer itself is volatile.
- **Reusable code:** `operationalEvents` table in `convex/schema.ts`, `convex/observability.ts`.
- **Proposed solution:** Persist operational events to the durable `operationalEvents` table (already in schema) and treat the ring buffer as a cache only. Confirm the durable sink is wired in production composition.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** `operationalEvents` table.
- **January impact:** Operational visibility.

### REC-35 — No capacity numbers (load test not executed)
- **Priority:** P0
- **Evidence:** REC-14.
- **Reusable code:** none.
- **Proposed solution:** Execute the plan; record throughput/latency; no capacity claim until then.
- **Responsible system / lane:** API Hub — Chat 4.
- **Est. hours:** 16–24 `[ESTIMATE]`.
- **Security implications:** Load tests DEVELOPMENT-only.
- **Dependencies:** REC-01, REC-03.
- **January impact:** **BLOCKER** for capacity claims.

### REC-36 — Quota read-then-patch contention under load
- **Priority:** P1
- **Evidence:** REC-16.
- **Reusable code:** `quotaAllocations`.
- **Proposed solution:** Atomic reserve/commit/release (REC-16).
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** included in REC-16.
- **Security implications:** Medium.
- **Dependencies:** REC-16.
- **January impact:** Commercial.

### REC-37 — No caching for credential resolution / contract lookups
- **Priority:** P2
- **Evidence:** `[CODE-LEVEL]` `resolveGovernedSecret(serviceIdentityId)` is called per dispatch; `convex/credentials.ts` `getByKeyId` is a DB query. No cache layer is present.
- **Reusable code:** `convex/credentials.ts`.
- **Proposed solution:** Add a bounded, TTL-limited cache of credential *references* (never key material) if load testing shows it is a bottleneck. Do not cache secrets in process memory longer than necessary.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Medium; caching secret references increases exposure window if mis-scoped.
- **Dependencies:** REC-14 (measure first).
- **January impact:** Optional; measure before optimizing.

---

## 7. Automated recovery capabilities

### REC-38 — Retry schedule defined but not driven
- **Priority:** P0
- **Evidence:** REC-01; `apps/worker/src/retry.ts` defines `RETRY_SCHEDULE_MS`, `MAX_RETRY_ATTEMPTS`, `FailureClass`, `computeBackoff`, `canAutoRetry`, but no scheduler invokes retries.
- **Reusable code:** `apps/worker/src/retry.ts`, `convex/jobQueue.ts`.
- **Proposed solution:** Drive retries from the cron sweep using the existing schedule; respect `FailureClass` (`AMBIGUOUS` and `TERMINAL` must not auto-retry).
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** included in REC-01.
- **Security implications:** Low.
- **Dependencies:** REC-01.
- **January impact:** **BLOCKER.**

### REC-39 — No lease-expiry sweep
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `convex/jobQueue.ts` implements lease fencing and `IN_FLIGHT` status but nothing sweeps expired leases back to `READY`/`QUARANTINED` on a timer.
- **Reusable code:** `convex/jobQueue.ts` `reconcile`.
- **Proposed solution:** Cron sweep detects `IN_FLIGHT` past lease, requeues or quarantines, emits an operational event.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** included in REC-01.
- **Security implications:** Low.
- **Dependencies:** REC-01.
- **January impact:** **BLOCKER.**

### REC-40 — No dead-letter replay tooling or runbook automation
- **Priority:** P1
- **Evidence:** `[CODE-LEVEL]` `convex/jobQueue.ts` has `DEAD_LETTERED` status and `dead-letter` mutation; `convex/http.ts` exposes `/queue/dead-letter` and `/queue/release`. There is no documented replay runbook and no automated replay.
- **Reusable code:** `convex/jobQueue.ts`, `convex/http.ts` `/queue/release`.
- **Proposed solution:** Add a runbook for dead-letter triage and a governed replay command that requires operator authorization and emits an audit event.
- **Responsible system / lane:** API Hub — Chat 3 (operations).
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Medium; replay must be authorized and audited.
- **Dependencies:** REC-01.
- **January impact:** Operational.

### REC-41 — No self-healing for dependency outages
- **Priority:** P1
- **Evidence:** REC-04.
- **Reusable code:** `connectorHealth`, `retry.ts`.
- **Proposed solution:** Circuit breaker (REC-04) plus cron-driven half-open probes.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** included in REC-04.
- **Security implications:** Low.
- **Dependencies:** REC-01, REC-04.
- **January impact:** Resilience.

### REC-42 — No automatic quarantine on repeated failure
- **Priority:** P2
- **Evidence:** `[CODE-LEVEL]` `QUARANTINED` status exists in `convex/jobQueue.ts`; auto-quarantine on repeated failure is not driven by any timer.
- **Reusable code:** `convex/jobQueue.ts`.
- **Proposed solution:** Cron sweep auto-quarantines jobs exceeding `MAX_RETRY_ATTEMPTS` and emits an operational event.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–8 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-01.
- **January impact:** Operational.

---

## 8. Operational monitoring gaps

### REC-43 — No OTLP/OpenTelemetry export
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `git grep -niE "opentelemetry|otlp" pr10head2 -- apps packages` returns zero matches. Telemetry is in-process (`packages/observability/src/telemetry.ts`, `trace.ts`) and exposed via `/v1/metrics` Prometheus text only.
- **Reusable code:** `packages/observability/src/{telemetry,trace,operations}.ts`; AI Hub `telemetry` package (reuse candidate, REC-61).
- **Proposed solution:** Add an OTLP exporter behind a flag so traces/metrics can be shipped to a standard collector without vendor lock-in. Keep `/v1/metrics` as the fallback.
- **Responsible system / lane:** API Hub — Chat 3 (observability).
- **Est. hours:** 10–16 `[ESTIMATE]`.
- **Security implications:** Low; ensure trace attributes are redacted.
- **Dependencies:** none.
- **January impact:** Operational; not a hard blocker if `/v1/metrics` is scraped.

### REC-44 — No alerting path
- **Priority:** P0
- **Evidence:** REC-07.
- **Reusable code:** webhook delivery tables.
- **Proposed solution:** REC-52–55.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** see REC-52–55.
- **Security implications:** Redact payloads.
- **Dependencies:** REC-01, REC-05.
- **January impact:** **BLOCKER.**

### REC-45 — SLO windows not computed automatically
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `convex/observability.ts` persists SLO windows; no cron computes them. `docs/operations/SLO-INTERNAL-TARGETS.md` defines targets.
- **Reusable code:** `convex/observability.ts`, `packages/observability/src/slo.ts`.
- **Proposed solution:** Cron roll-up (REC-01) computes windows and emits burn events (REC-11).
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** included in REC-01 / REC-11.
- **Security implications:** Low.
- **Dependencies:** REC-01.
- **January impact:** Operational.

### REC-46 — No dashboards or operator console
- **Priority:** P2
- **Evidence:** REC-09.
- **Reusable code:** `/v1/operations/*` read model.
- **Proposed solution:** Defer; rely on `/v1/operations/*` and `/v1/metrics` plus runbook for January.
- **Responsible system / lane:** API Hub — Chat 3 (deferred).
- **Est. hours:** 40+ `[ESTIMATE]` if built.
- **Security implications:** Avoids new UI surface.
- **Dependencies:** none.
- **January impact:** None if deferred.

### REC-47 — Metrics scrape configuration not documented
- **Priority:** P2
- **Evidence:** `[CODE-LEVEL]` `/v1/metrics` exists (`apps/api/src/app.ts`); no scrape configuration or retention policy is documented in `docs/operations/OBSERVABILITY.md` that this assessment verified.
- **Reusable code:** `/v1/metrics`.
- **Proposed solution:** Document the scrape target, interval and retention; note that metrics are unauthenticated or authenticated per current route config and secure accordingly.
- **Responsible system / lane:** API Hub — Chat 3 (operations).
- **Est. hours:** 2–4 `[ESTIMATE]`.
- **Security implications:** Low; ensure metrics do not leak sensitive labels.
- **Dependencies:** none.
- **January impact:** Operational.

---

## 9. Governed AI-assisted investigation and remediation

**Boundary preserved:** API Hub = governed collection/transport; Compliance Core = regulatory authority; AI Hub = governed advisory analysis; QUALIVANTA = independent verification; REGIVANTA = monitoring/financial governance. The Hub must **not** become an AI decision-maker or a remediation authority.

### REC-48 — No governed investigation request contract to AI Hub
- **Priority:** P1
- **Evidence:** `[CODE-LEVEL]` `packages/governed-product-adapters/src/ai-hub-integration.ts` exists and maps `circuit_open` → `DEPENDENCY_UNAVAILABLE` (line 374), but there is no governed "investigation request" contract that carries an incident + evidence bundle to AI Hub for advisory analysis, and no receipt for the advisory output.
- **Reusable code:** `packages/governed-product-adapters/src/ai-hub-integration.ts`; AI Hub contracts `approvals`, `execution-authorization`, `audit`, `redaction` (reuse candidates, REC-61/62).
- **Proposed solution:** Define a governed `investigation.request` action (Hub → AI Hub) that transports an incident reference and a redacted evidence bundle, returns an advisory artifact with provenance (model, prompt hash, timestamp), and is marked `advisoryOnly: true`. The Hub transports; AI Hub analyses; no decision authority is granted.
- **Responsible system / lane:** API Hub — Chat 2 (contracts) with AI Hub (analysis authority).
- **Est. hours:** 12–18 `[ESTIMATE]`.
- **Security implications:** Medium; evidence bundles must be redacted (`packages/redaction` reuse) and never include secrets.
- **Dependencies:** AI Hub contract agreement (issue #10 open), REC-05 (incident model).
- **January impact:** Not a transport blocker; needed for the full FSTS workflow.

### REC-49 — No remediation recommendation artifact with human approval gate
- **Priority:** P1
- **Evidence:** `[VERIFIED]` Core registry lists `remediation.create`, `remediation.action.record`, `remediation.close`, `remediation.reopen` as **unroutable**; no Hub-side remediation artifact exists.
- **Reusable code:** AI Hub `approvals` contract (reuse candidate).
- **Proposed solution:** Define a remediation recommendation artifact (advisory) that requires explicit human authorization before any repair PR is opened. The Hub records the recommendation and the authorization decision in the audit log; it does not execute remediation.
- **Responsible system / lane:** Compliance Core (authority) with API Hub — Chat 2 (contracts).
- **Est. hours:** 10–14 `[ESTIMATE]` (Hub side).
- **Security implications:** Medium; approval gate prevents autonomous remediation.
- **Dependencies:** REC-48, Core unroutable operations (REC-24).
- **January impact:** Workflow completeness.

### REC-50 — No governed repair-PR authorization chain
- **Priority:** P2
- **Evidence:** `[CODE-LEVEL]` nothing in the Hub creates or authorizes a repair PR; the FSTS workflow requires "authorized repair PR" followed by "independent QA" and "authorized release".
- **Reusable code:** AI Hub `execution-authorization` contract (reuse candidate).
- **Proposed solution:** Keep PR creation outside the Hub. Define the authorization record (who approved, against which recommendation, which repository/branch) as an auditable artifact the Hub can store and verify. Independent QA (QUALIVANTA) and release authority remain external.
- **Responsible system / lane:** FSTS governance (owner/admin) with API Hub — Chat 2 (record contract).
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Medium; prevents unauthorized code change.
- **Dependencies:** REC-49, QUALIVANTA verification contract `[UNVERIFIED]`.
- **January impact:** Workflow completeness; not a transport blocker.

### REC-51 — No audit of AI-assisted decisions
- **Priority:** P1
- **Evidence:** REC-06; `convex/audit.ts` has no AI-provenance fields.
- **Reusable code:** `convex/audit.ts`, AI Hub `audit` contract.
- **Proposed solution:** Record model identity, prompt/contract version, input hash and output hash for every advisory artifact in the audit log.
- **Responsible system / lane:** API Hub — Chat 3 / Chat 4.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Medium; provenance prevents silent model drift.
- **Dependencies:** REC-48.
- **January impact:** Governance readiness.

---

## 10. Notification and acknowledgement delivery

### REC-52 — Durable notification outbox with acknowledgement tracking
- **Priority:** P0
- **Evidence:** `[VERIFIED]` `webhookEndpoints`, `webhookDeliveries`, `deliveryAttempts`, `resendWebhookEvents` tables exist in `convex/schema.ts`; `packages/observability/src/outbox.ts` and `convex/observability.ts` exist; but no notification flow is wired to incidents and no acknowledgement state is tracked.
- **Reusable code:** the webhook delivery tables; `packages/observability/src/outbox.ts`; Resend webhook events (`resendWebhookEvents`) for delivery receipts.
- **Proposed solution:** Wire incident/alert events into a durable notification outbox with per-recipient delivery attempts and an explicit acknowledgement record (`acknowledgedBy`, `acknowledgedAt`). Reuse the existing webhook delivery machinery rather than building a new one.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 12–18 `[ESTIMATE]`.
- **Security implications:** Medium; redact payloads; authenticate sinks.
- **Dependencies:** REC-01, REC-05.
- **January impact:** **BLOCKER.**

### REC-53 — Human notification channel
- **Priority:** P0
- **Evidence:** REC-07 (no Slack/PagerDuty/email alerting).
- **Reusable code:** `resendWebhookEvents` suggests Resend is already integrated for email; reuse it for notification delivery rather than adding a new vendor.
- **Proposed solution:** Deliver alerts via the already-present Resend integration (email) to on-call recipients; add a chat webhook only if an approved endpoint exists. No new paid vendor.
- **Responsible system / lane:** API Hub — Chat 3 with Chat 4 (on-call).
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Medium; recipient list and payload redaction.
- **Dependencies:** REC-52.
- **January impact:** **BLOCKER.**

### REC-54 — Escalation policy and SLA timers
- **Priority:** P1
- **Evidence:** `[CODE-LEVEL]` no escalation logic exists.
- **Reusable code:** `convex/crons.ts` (REC-01), notification outbox (REC-52).
- **Proposed solution:** Cron checks unacknowledged notifications past an SLA and escalates one level; records escalation in audit.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-01, REC-52.
- **January impact:** Operational.

### REC-55 — Delivery receipt and bounce handling
- **Priority:** P2
- **Evidence:** `[VERIFIED]` `resendWebhookEvents` and `resendWebhookQuarantine` tables exist.
- **Reusable code:** those tables.
- **Proposed solution:** Record delivery receipts and quarantine failed deliveries; expose in `/v1/operations/*`.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–8 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-52.
- **January impact:** Operational.

---

## 11. Duplicated infrastructure and development

### REC-56 — Consolidate retry implementations
- **Priority:** P1
- **Evidence:** REC-23 (`apps/worker/src/retry.ts` vs `packages/governed-product-client/src/retry.ts`).
- **Reusable code:** `apps/worker/src/retry.ts` (worker boundary); `packages/governed-product-client/src/retry.ts` (product→Hub boundary).
- **Proposed solution:** Document them as two distinct boundaries; if identical logic, extract a shared package. Do not merge across boundaries blindly.
- **Responsible system / lane:** API Hub — Chat 2 / Chat 3.
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** none.
- **January impact:** Maintainability.

### REC-57 — Consolidate outbox implementations
- **Priority:** P1
- **Evidence:** REC-23 (`packages/observability/src/outbox.ts` vs `convex/observability.ts`).
- **Reusable code:** both.
- **Proposed solution:** Designate one durable outbox implementation; the other becomes a thin client or is removed.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** none.
- **January impact:** Maintainability.

### REC-58 — Consolidate idempotency implementations
- **Priority:** P2
- **Evidence:** REC-23 (`convex/idempotency.ts` vs test fixtures).
- **Reusable code:** `convex/idempotency.ts`.
- **Proposed solution:** Label fixtures clearly as test-only; ensure no fixture copy is imported by production code.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–6 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** none.
- **January impact:** Maintainability.

### REC-59 — Consolidate queue abstractions
- **Priority:** P2
- **Evidence:** REC-23 (`apps/worker/src/queue.ts` `InMemoryQueue` vs `convex/jobQueue.ts`).
- **Reusable code:** `convex/jobQueue.ts`.
- **Proposed solution:** Assert in `apps/worker/src/composition.ts` that `InMemoryQueue` is never used in production composition; add a test.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–6 `[ESTIMATE]`.
- **Security implications:** Low; prevents a non-durable queue from being deployed.
- **Dependencies:** none.
- **January impact:** Operational.

### REC-60 — PR #8 / PR #10 lane divergence
- **Priority:** P1
- **Evidence:** `[VERIFIED]` my branch vs PR #10 head `e9f5cc3f`: **20 ahead / 30 behind** (diverged). PR #8 is contracts/docs; PR #10 is the implementation. `docs/integration/LANE-CONSOLIDATION-LEDGER.md` exists in PR #10.
- **Reusable code:** the ledger.
- **Proposed solution:** Per the standing restriction, **do not delete branches or close PRs without PM authorization**. Recommend the PM designate PR #10 as the single implementation lane and have this lane's contract/docs commits rebased or cherry-picked into it under authorization.
- **Responsible system / lane:** FSTS PM (authority) with Chat 2.
- **Est. hours:** 4–8 `[ESTIMATE]` (coordination, not code).
- **Security implications:** Low.
- **Dependencies:** PM authorization.
- **January impact:** Convergence risk if unresolved.

---

## 12. Reusable implementations across FSTS repositories

### REC-61 — Reuse AI Hub security and telemetry packages
- **Priority:** P1
- **Evidence:** `[VERIFIED]` `thefsts/fsts-ai-hub` is readable. Packages include `auth`, `config`, `policy`, `redaction`, `security` (service-identity), `telemetry`, `testing`, `contracts` (`ai-identity`, `approvals`, `audit`, `execution-authorization`, `execution`, `primitives`, `service-auth`, `suspension`, `tools`, `models`, `prompts`, `memory`, `organizations`, `cost`, `connectors`).
- **Reusable code:** `security/service-identity`, `redaction`, `telemetry`, `contracts/primitives`.
- **Proposed solution:** Compare the Hub's `packages/crypto`, `packages/auth`, `packages/observability` against AI Hub equivalents; extract shared FSTS primitives (service identity, redaction, telemetry) into a shared package rather than duplicating. Reuse only where the contract is identical; do not fork AI Hub code.
- **Responsible system / lane:** FSTS platform (shared) with API Hub — Chat 2.
- **Est. hours:** 16–24 `[ESTIMATE]`.
- **Security implications:** Medium; shared security code must be reviewed once, centrally.
- **Dependencies:** AI Hub PM agreement; cross-repo access to AI Hub (available).
- **January impact:** Maintainability; not a blocker.

### REC-62 — Reuse AI Hub approvals / audit / execution-authorization contracts
- **Priority:** P1
- **Evidence:** `[VERIFIED]` AI Hub exposes `contracts/approvals`, `contracts/audit`, `contracts/execution-authorization`.
- **Reusable code:** those contracts.
- **Proposed solution:** Align the Hub's remediation approval (REC-49) and audit (REC-51) artifacts with AI Hub's contract shapes so the two systems share one vocabulary.
- **Responsible system / lane:** API Hub — Chat 2 with AI Hub.
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-48, REC-49.
- **January impact:** Workflow completeness.

### REC-63 — Shared FSTS service-identity contract
- **Priority:** P2
- **Evidence:** `[VERIFIED]` Hub has `packages/auth`, `packages/contracts`; AI Hub has `security/service-identity` and `contracts/service-auth`; Core has its own registry `[UNVERIFIED]`.
- **Reusable code:** both.
- **Proposed solution:** Propose a single FSTS service-identity contract owned by the FSTS platform, with each system implementing it. Do not unilaterally change the Hub's identity contract.
- **Responsible system / lane:** FSTS platform with API Hub — Chat 2.
- **Est. hours:** 12–16 `[ESTIMATE]`.
- **Security implications:** Medium; identity contract must be authoritative.
- **Dependencies:** Cross-system agreement.
- **January impact:** Not a blocker.

### REC-64 — Shared error/denial vocabulary
- **Priority:** P2
- **Evidence:** `[VERIFIED]` Hub has 42 Core denial codes, 17 Hub denial codes, 30 aliases in `contracts/governed-product/hub-api-error-alias.json`; `UNKNOWN_DENIAL` → `UPSTREAM_UNAVAILABLE`/`TERMINAL`.
- **Reusable code:** the alias map.
- **Proposed solution:** Publish the denial vocabulary as a shared FSTS package so Core, AI Hub and REGIVANTA use one enum.
- **Responsible system / lane:** FSTS platform with API Hub — Chat 2.
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** Cross-system agreement.
- **January impact:** Not a blocker.

---

## 13. Functionality that can safely be deferred

### REC-65 — Operator console and docs site
- **Priority:** FUTURE
- **Evidence:** REC-09.
- **Reusable code:** `/v1/operations/*` read model.
- **Proposed solution:** Defer beyond January; the operator API and runbook suffice.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 40+ `[ESTIMATE]`.
- **Security implications:** Deferring avoids a new UI auth surface.
- **Dependencies:** none.
- **January impact:** None.

### REC-66 — Usage-optimization analytics (cache/batch/retry-waste)
- **Priority:** FUTURE
- **Evidence:** `[VERIFIED]` `convex/schema.ts` has `cacheUsageRecords`, `batchUsageRecords`, `retryWasteRecords`, `optimizationDecisions`, `costAnomalies`; no modules drive them.
- **Reusable code:** the tables.
- **Proposed solution:** Defer until commercial metering (REC-16/18) is live.
- **Responsible system / lane:** REGIVANTA (financial governance) `[UNVERIFIED]`.
- **Est. hours:** 30+ `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-18.
- **January impact:** None.

### REC-67 — Multi-region / high-availability topology
- **Priority:** FUTURE
- **Evidence:** `[CODE-LEVEL]` single approved deployment `merry-mockingbird-631`; no multi-region design.
- **Reusable code:** none.
- **Proposed solution:** Defer; January is single-deployment internal readiness.
- **Responsible system / lane:** FSTS owner (infrastructure).
- **Est. hours:** not estimated (requires infrastructure approval).
- **Security implications:** N/A.
- **Dependencies:** Infrastructure approval, spending.
- **January impact:** None.

### REC-68 — OTLP exporter (if `/v1/metrics` scrape suffices for January)
- **Priority:** FUTURE
- **Evidence:** REC-43.
- **Reusable code:** `packages/observability`.
- **Proposed solution:** Defer if Prometheus scrape of `/v1/metrics` is acceptable for January.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 10–16 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** none.
- **January impact:** None if deferred.

---

## 14. Anything that could prevent January operational readiness

| # | Risk | Priority | Evidence | Mitigation |
| --- | --- | --- | --- | --- |
| J1 | No scheduler → no automatic retry, lease sweep, outbox drain, SLO windows, retention | P0 | REC-01 `[VERIFIED]` | REC-01 / REC-10 |
| J2 | No human alerting → undetected outages | P0 | REC-07 `[VERIFIED]` | REC-52 / REC-53 |
| J3 | No backup/restore verification | P0 | REC-08 `[VERIFIED]` | REC-08 / REC-12 |
| J4 | No ingress rate limiting (signature oracle, queue flood) | P0 | REC-02 `[VERIFIED]` | REC-02 / REC-13 |
| J5 | No body limit / timeouts | P0 | REC-03 `[VERIFIED]` | REC-03 |
| J6 | Performance/capacity test not executed → no capacity gate | P0 | REC-14 `[VERIFIED]` | REC-14 |
| J7 | No durable incident model → FSTS workflow cannot close the loop | P1 | REC-05 `[VERIFIED]` | REC-05 |
| J8 | Core / REGIVANTA / QUALIVANTA unreachable → live integration unverifiable | P1 | §0.1 `[VERIFIED]` | Authorized access channel |
| J9 | PR #8 / PR #10 divergence (20 ahead / 30 behind) | P1 | REC-60 `[VERIFIED]` | PM convergence decision |
| J10 | 7 unroutable Core operations (incident/remediation) | P1 | REC-24 `[VERIFIED]` | Core authority |
| J11 | Quota non-atomic + optional tenant attribution | P0 (commercial) | REC-16 / REC-17 `[VERIFIED]` | Commercial lane |
| J12 | Single shared operator token | P1 | REC-30 `[VERIFIED]` | REC-30 |

**Bottom line:** the Hub's governed transport core (signed envelope, fail-closed ingress, durable queue with lease fencing, verified receipts, kill switches, audit) is solid and evidenced. What is missing for January is the **operational shell**: scheduling, alerting, backup/restore, ingress hardening and capacity evidence. Those are the P0 items.

---

## 15. The fastest clean and safe implementation sequence

Ordered by dependency and January impact. Hours are `[ESTIMATE]` and sum to **~110–150 hours** for the P0/P1 operational shell (excluding commercial metering and deferred items).

1. **S1 — Ingress hardening (REC-03, REC-02/13, REC-27): ~14–20 h.** Body limit, timeouts, rate limiting on `/v1/dispatch` and `/v1/validate`. No dependencies; immediate security win. Unblocks safe exposure.
2. **S2 — Scheduler (REC-01, REC-10, REC-38, REC-39): ~14–18 h.** `convex/crons.ts` driving queue sweep, retry schedule, outbox drain, SLO roll-up, retention. This is the keystone: it activates code that already exists.
3. **S3 — Incident + notification (REC-05, REC-52, REC-53, REC-11, REC-54): ~36–50 h.** Durable incident state machine, notification outbox, one human channel (reuse Resend), escalation timer, SLO burn alerts. Depends on S2.
4. **S4 — Backup/restore + capacity evidence (REC-08/12, REC-14): ~24–36 h.** Documented restore drill and bounded load test against DEVELOPMENT. Depends on S1/S2.
5. **S5 — Security/attribution closeout (REC-30, REC-31, REC-21, REC-06/15, REC-29): ~30–44 h.** Per-operator identity, replay-asymmetry test, credential isolation test, audit hash-chain + export, expiry scan.
6. **S6 — Resilience + dedup (REC-04, REC-25, REC-26, REC-34, REC-56–59): ~40–60 h.** Circuit breaker, worker supervision, boot guard, durable operational events, consolidation.

**Sequencing rationale:** S1 and S2 are independent of everything else and unlock the most risk reduction per hour. S3 depends on S2. S4 depends on S1/S2. S5 and S6 are parallelizable once S2 lands. Nothing in S1–S6 requires new infrastructure, new spending or a live deployment; all can be developed and tested locally and in the approved DEVELOPMENT deployment.

**Parallel lane work (not Hub implementation):** REC-24 (Core unroutable operations), REC-60 (PM convergence decision), REC-20 (REGIVANTA contract), REC-48–50 (AI Hub advisory contracts) — these belong to other systems/lanes and should not be implemented unilaterally by this lane.

---

## 16. Additional automation that would reduce FSTS manual operations

### REC-69 — Automated contract-conformance gate in CI
- **Priority:** P1
- **Evidence:** `[VERIFIED]` PR #10 has `governed-product-conformance` package and contract tests; conformance is run as tests but there is no explicit "contract drift" gate that fails when Hub/Core/AI Hub registries diverge.
- **Reusable code:** `packages/governed-product-conformance`, `contracts/`.
- **Proposed solution:** Add a CI job that diffs the committed contract artifacts against the pinned registry and fails on drift. Removes manual contract-reconciliation effort.
- **Responsible system / lane:** API Hub — Chat 4 (CI).
- **Est. hours:** 6–10 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** none.
- **January impact:** Reduces manual coordination.

### REC-70 — Automated SBOM and dependency-audit gate
- **Priority:** P2
- **Evidence:** `[VERIFIED]` PR #10 has `deps:audit` and `sbom`; PR #8 does not.
- **Reusable code:** `scripts/sbom.mjs`.
- **Proposed solution:** Make `deps:audit` and `sbom` required checks on the implementation lane; publish SBOM artifact per build.
- **Responsible system / lane:** API Hub — Chat 4.
- **Est. hours:** 2–4 `[ESTIMATE]`.
- **Security implications:** Positive.
- **Dependencies:** none.
- **January impact:** Compliance readiness.

### REC-71 — Automated credential-expiry reminders
- **Priority:** P1
- **Evidence:** REC-29.
- **Reusable code:** `convex/credentials.ts`, `convex/crons.ts`.
- **Proposed solution:** Cron scan emits operational events before expiry; notification via REC-52. Removes manual expiry tracking.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–6 `[ESTIMATE]`.
- **Security implications:** Medium.
- **Dependencies:** REC-01, REC-52.
- **January impact:** Operational.

### REC-72 — Automated incident creation from operational events
- **Priority:** P1
- **Evidence:** REC-05, REC-34.
- **Reusable code:** `operationalEvents`, `convex/audit.ts`.
- **Proposed solution:** Cron rule engine turns severity ≥ threshold operational events into incidents with deduplication. Removes manual incident triage.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-01, REC-05.
- **January impact:** Operational.

### REC-73 — Automated certification-matrix refresh
- **Priority:** P2
- **Evidence:** `[VERIFIED]` `docs/qa/CERTIFICATION-MATRIX.md` carries stale verdicts (baseline `phase8/qa-certification`); `docs/qa/DEFECT-REGISTER.md` records DQ-01..DQ-07 and SEC-01..SEC-04 all FIXED.
- **Reusable code:** the matrix and register.
- **Proposed solution:** Generate the certification matrix from test results in CI so verdicts are always current. Removes manual QA bookkeeping.
- **Responsible system / lane:** API Hub — Chat 4 (QA).
- **Est. hours:** 8–12 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** CI test reporting.
- **January impact:** Reduces manual QA effort.

### REC-74 — Automated dead-letter triage summary
- **Priority:** P2
- **Evidence:** REC-40.
- **Reusable code:** `convex/jobQueue.ts`.
- **Proposed solution:** Cron emits a daily dead-letter summary to the notification channel. Removes manual polling.
- **Responsible system / lane:** API Hub — Chat 3.
- **Est. hours:** 4–6 `[ESTIMATE]`.
- **Security implications:** Low.
- **Dependencies:** REC-01, REC-52.
- **January impact:** Operational.

---

## 17. Required evaluation — the complete FSTS operational workflow

Assessment of how the API Hub supports **Detection → durable incident or defect → investigation → notification → repair recommendation → authorized repair PR → independent QA → authorized release → monitoring → verified closure or reopening**, preserving authoritative system boundaries.

| Stage | Authority | Hub support today | Gap | Recommendation |
| --- | --- | --- | --- | --- |
| **Detection** | Hub (operational signals) + REGIVANTA (monitoring) | `/v1/metrics`, `/v1/operations/*`, `OperationalEventBuffer`, `operationalEvents` table, `connectorHealth` | No alerting; buffer volatile; no cron evaluation | REC-07, REC-34, REC-44, REC-72 |
| **Durable incident or defect** | Hub (records) / Compliance Core (regulatory) | `connectorIncidents` table exists but **no module** | No incident state machine | REC-05 |
| **Investigation** | AI Hub (advisory analysis) | `ai-hub-integration.ts` adapter exists | No governed investigation request contract | REC-48 |
| **Notification** | Hub (delivery) | webhook delivery tables + Resend integration exist | No notification flow, no acknowledgement | REC-52, REC-53, REC-54 |
| **Repair recommendation** | AI Hub (advisory) + Core (authority) | none | No recommendation artifact; Core remediation ops unroutable | REC-49, REC-24 |
| **Authorized repair PR** | FSTS governance (owner/admin) | none | No authorization record contract | REC-50 |
| **Independent QA** | QUALIVANTA (independent verification) | none in Hub (correct — not Hub's role) | QUALIVANTA unreachable `[UNVERIFIED]` | Boundary preserved; no Hub action |
| **Authorized release** | FSTS governance | none in Hub (correct) | — | Boundary preserved |
| **Monitoring** | Hub + REGIVANTA | metrics + operations read model | No alerting, no SLO automation | REC-11, REC-45 |
| **Verified closure or reopening** | Compliance Core / governance | none | No incident closure state machine; `remediation.close`/`reopen` unroutable | REC-05, REC-24 |

**Assessment:** the Hub currently supports **detection signals and governed transport**, and correctly does **not** claim authority over investigation, QA, release or regulatory closure. The workflow is broken at three Hub-owned points — durable incident, notification/acknowledgement, and closure/reopening — and at two cross-system points (Core remediation operations, QUALIVANTA verification) that this lane cannot implement. **The Hub cannot currently close the FSTS loop end-to-end.**

---

## 18. What this assessment did NOT do

- Did not change any implementation code; this is an assessment and recommendation document only.
- Did not expand implementation scope.
- Did not deploy, merge to `main`, force-push, rewrite history, delete branches or close PRs.
- Did not perform active security testing, load testing or any live verification.
- Did not enable live billing, incur spending or provision infrastructure.
- Did not expose or report any credential values.
- Did not claim any capability that was not verified in the repository at `pr10head2` or via the GitHub API.
- Did not repeat the December 23 status checkpoint; this document contains new findings only.

---

## 19. Summary of recommendations by priority

| Priority | Recommendations | Focus |
| --- | --- | --- |
| **P0** | REC-01, 02, 03, 07, 08, 10, 11, 12, 13, 14, 16, 17, 19, 27, 33, 38, 39, 44, 52, 53 | Scheduling, ingress hardening, alerting, backup/restore, capacity evidence, commercial attribution |
| **P1** | REC-04, 05, 06, 15, 18, 20, 21, 23, 24, 25, 28, 29, 30, 31, 34, 36, 40, 41, 43, 45, 48, 49, 51, 54, 56, 57, 60, 61, 62, 69, 71, 72 | Incident model, audit, resilience, AI-assisted workflow, reuse, automation |
| **P2** | REC-09, 22, 26, 32, 37, 42, 46, 47, 50, 55, 58, 59, 63, 64, 70, 73, 74 | Console, tiers, boot guard, SAST, caching, quarantine, shared contracts, CI |
| **FUTURE** | REC-65, 66, 67, 68 | Console UI, optimization analytics, multi-region, OTLP |

---

**END OF INDEPENDENT ENGINEERING ASSESSMENT ADDENDUM**
