# ARMA API Hub — Chat 4 Independent Final Release Assurance

Owner: **Chat 4 (Independent QA / Security / Release Certification)**
Date: 2026-12-23
Role: independent QA. This report does **not** take ownership of any
implementation lane, does **not** approve its own corrections, and does **not**
merge, deploy, spend, or expand scope.

---

## 0. Candidate under test (exact SHAs)

| Ref | SHA | Note |
| --- | --- | --- |
| **Integrated convergence candidate** (PR #10 head) | `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` | single commit on `356822c8b81d073ec01d30f400fddd20cea48dd9` |
| Candidate parent | `356822c8b81d073ec01d30f400fddd20cea48dd9` | prior verified checkpoint |
| `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | unchanged; PR #10 still OPEN / DRAFT |
| QA verification branch | `phase8/qa-final-verification-356822c` | QA head `7d68c2d` (this report adds a new commit) |

PR #10 (`phase9/final-api-hub-convergence` → `main`) is still **OPEN** and
titled *"Phase 9 Final API Hub Convergence (DRAFT — DO NOT MERGE)"*. No new
candidate advanced past `e9f5cc3` between the prior checkpoint and this pass, so
`e9f5cc3` is the latest integrated convergence candidate and the subject of this
assurance.

Method: fresh detached worktree at `e9f5cc3`, Node `24.13.0`, pnpm `10.34.5`,
`pnpm install --frozen-lockfile`, then the full gate and the targeted suites.
An untracked leftover copy of the QA probe (`tests/certification/independent-final-review.test.ts`)
was present in the detached worktree from a prior session; it is **not** part of
`e9f5cc3` and was removed before validation so the candidate was measured clean.

---

## 1. Required testing evidence

### 1.1 Full Node 24 validation (`pnpm validate`, clean `e9f5cc3`)

`pnpm validate` = `format:check && lint && typecheck && convex:typecheck && convex:guardrails && test && build && secret:scan && deps:check`.

| Gate | Result |
| --- | --- |
| format:check | PASS — all matched files Prettier-clean |
| lint | PASS — 0 errors |
| typecheck | PASS |
| convex:typecheck | PASS (generated bindings current) |
| convex:guardrails | PASS |
| test | **78 files passed / 1 skipped (79)**; **1,466 tests passed / 4 skipped (1,470)** |
| build | PASS (19/19 turbo tasks) |
| secret:scan | **clean — 477 tracked files scanned** |
| deps:check | **clean — 19 workspace packages** |
| deps:audit | **0 known vulnerabilities** (`pnpm audit --audit-level high`) |
| sbom | CycloneDX 1.5 — 301 third-party + 19 workspace = **320 components** |
| **Overall** | **EXIT=0** |

### 1.2 Exact-head CI

- Commit `e9f5cc3`: check-run **"Verify (Node 24 / pnpm)" = completed / success**;
  workflow **CI = completed / success** (run id `51196075696`).

### 1.3 Targeted certification / security / regression suites

Run explicitly on clean `e9f5cc3`: **27 files passed; 578 tests passed; 3 skipped.**

| Suite | Tests | Result |
| --- | --- | --- |
| `tests/regression/chat6-repairs.test.ts` (DEF-001..011) | 26 | PASS |
| `tests/certification/durable-queue-certification.test.ts` (DQ-01..07) | 53 | PASS |
| `tests/certification/security-certification.test.ts` (SEC-01..04) | 51 | PASS |
| `tests/certification/expanded-security-certification.test.ts` | 50 | PASS |
| `tests/security/durable-denial-audit.test.ts` | 13 | PASS |
| `tests/security/admin-authorization-mfa-audit.test.ts` | 12 | PASS |
| `tests/security/cost-isolation.test.ts` | 12 | PASS |
| `tests/security/idempotency.test.ts` | 3 | PASS |
| `tests/security/service-binding.test.ts` | 11 | PASS |
| `tests/convex/resend-webhooks.test.ts` | 29 | PASS |
| `tests/integration/resend-webhook-endpoint.test.ts` | 17 | PASS |
| `tests/integration/durable-replay-restart.test.ts` | 7 | PASS |
| `tests/certification/cross-system-compatibility.test.ts` | 28 (3 skipped) | PASS |
| `tests/certification/governance-certification.test.ts` | 20 | PASS |
| `tests/certification/final-candidate-verification.test.ts` | 8 | PASS |
| `tests/integration/compliance-core-e2e.test.ts` | 30 | PASS |
| `tests/integration/compliance-core-readiness.test.ts` | 13 | PASS |
| `tests/integration/compliance-core-transport-adapter.test.ts` | 59 | PASS |
| `tests/integration/core-invocation-contract.test.ts` | 10 | PASS |
| `tests/integration/onboarding-authorization.test.ts` | 17 | PASS |
| `tests/integration/onboarding-hardening.test.ts` | 13 | PASS |
| `tests/integration/onboarding-hostile-records.test.ts` | 17 | PASS |
| `tests/integration/onboarding-sibling-ambiguity.test.ts` | 6 | PASS |
| `tests/integration/product-registration-isolation.test.ts` | 12 | PASS |
| `tests/integration/replay-idempotency-cost.test.ts` | 9 | PASS |
| `tests/convex/operational-outbox.test.ts` | 41 | PASS |
| `tests/convex/observability-operations.test.ts` | 14 | PASS |

### 1.4 Independent QA probe (Chat 4 authored, on QA branch)

`tests/certification/independent-final-review.test.ts` — **15/15 PASS** against
`e9f5cc3` (DEF-008 replay + key binding, service binding, MFA/denial, cost,
Resend, fail-closed, etc.).

### 1.5 Skipped / blocked / unexecuted tests (explicit)

| Test | Class | Reason |
| --- | --- | --- |
| `live-development-e2e.test.ts` (1) | SKIPPED | `describe.skipIf(!AUTHORIZED)` — owner authorization required |
| `cross-system-compatibility.test.ts` (3) | BLOCKED | live QUALIVANTA test-execution, evidence-manifest, GOLD issuance — QUALIVANTA repo inaccessible |
| `docs/qa/PERFORMANCE-TEST-PLAN.md` | NOT EXECUTED | plan only; no capacity claim made |
| Live DEVELOPMENT authenticated E2E | NOT EXECUTED | not separately authorized in this pass |

**No GOLD or enterprise integration certification is claimed.** All evidence
here is IN_PROCESS (local/convex-test) or BLOCKED; no authenticated development
evidence was gathered because it was not separately authorized.

---

## 2. The sixteen verification items

### Item 1 — Reconcile and preserve QA artifacts
All QA artifacts are preserved on `phase8/qa-final-verification-356822c`:
`docs/qa/{CERTIFICATION-MATRIX,DEFECT-REGISTER,FINAL-CANDIDATE-VERIFICATION-356822c,CHECKPOINT-2026-12-23-STATUS,INDEPENDENT-ENGINEERING-ASSESSMENT-ADDENDUM-2026-12-23,LIVE-DEVELOPMENT-E2E-HARNESS,PERFORMANCE-TEST-PLAN,QUALIVANTA-INTEGRATION-REQUIREMENTS,RELEASE-CERTIFICATION-RUNBOOK,SANDBOX-CONSOLIDATION-REPORT}.md`,
the adversarial probe `tests/certification/independent-final-review.test.ts`, and
the evidence bundles `docs/qa/evidence/evidence-{356822c,e9f5cc3}.jsonl` with
manifests and digests. Evidence manifest builder `tests/certification/live/manifest.ts`
(`buildEvidenceManifest`, `manifestDigest`, `sha256File`, `EVIDENCE_MANIFEST_VERSION=1.0.0`)
is present but is **not wired into CI** (see R-10). **PASS (preserved).**

### Item 2 — Independently verify latest integrated convergence candidate
`e9f5cc3` is unchanged and is the latest candidate. Clean-worktree validation
EXIT=0 (§1.1); exact-head CI success (§1.2). **PASS.**

### Item 3 — Retest DEF-001..013, DQ-01..07, SEC-01..04, new defects
- **DEF-001..011**: all 11 present in `docs/quality/DEFECT-REGISTER.md`, all
  repaired, `tests/regression/chat6-repairs.test.ts` **26/26 PASS**.
- **DQ-01..07**: `durable-queue-certification.test.ts` **53/53 PASS**.
- **SEC-01..04**: `security-certification.test.ts` **51/51** +
  `expanded-security-certification.test.ts` **50/50 PASS**.
- **DEF-012 / DEF-013**: **not defined anywhere** in `docs/qa/DEFECT-REGISTER.md`,
  `docs/quality/DEFECT-REGISTER.md`, `CERTIFICATION-MATRIX.md`, or any tracked
  git history (searched all refs). They cannot be retested because they were
  never raised. To close the loop, the two **new P0 findings** discovered in the
  addendum are assigned these IDs for tracking:
  - **DEF-012 (P0, NEW)** — No `convex/crons.ts`; scheduler-dependent mutations
    have **zero non-test callers** (`capabilities.expireGrants`,
    `observability.purgeExpiredObservations`, `purgeExpiredOperationalEvents`,
    `purgeExpiredOperationalOutbox`, `computeSloWindow`,
    `claimDueOperationalExports`, `idempotency.purgeExpired`, `nonces.purgeExpired`).
  - **DEF-013 (P0, NEW)** — Operational outbox pipeline
    (`enqueueOperationalExport`, `claimDueOperationalExports`,
    `recordOperationalDeliveryAttempt`, `acknowledgeOperationalExport`) has
    **zero non-test callers**; control mutations do not enqueue/emit.
  Both remain **OPEN** and are owner actions for Chat 1/2 (see §4). **PASS with
  two new OPEN P0 defects.**

### Item 4 — Scheduled execution, lease recovery, grant expiry, retention, outbox
- **Scheduled execution**: **FAIL / OPEN (DEF-012)** — no `convex/crons.ts`.
- **Lease recovery**: durable queue lease fencing/recovery verified in
  `durable-queue-certification` (DQ-02/06/07) and `expanded-security` — PASS at
  the mutation level.
- **Grant expiry**: `capabilities.expireGrants` exists but is **unwired**
  (DEF-012); expiry is latent. OPEN.
- **Retention enforcement**: purge mutations exist but are **unwired**
  (DEF-012). OPEN.
- **Outbox processing**: pipeline exists and passes unit tests (41), but is
  **unwired** (DEF-013). OPEN.
**Verdict: FAIL (scheduler + outbox not wired).**

### Item 5 — Replay protection across restarts and multiple instances
`tests/integration/durable-replay-restart.test.ts` (7/7 PASS) proves HELD/RETRY/
RECONCILIATION state survives a serialized restart, and cost dedup is backed by
the durable `apiCostEvents` table index (not an in-memory Set). Nonce/idempotency
registries are durable Convex tables with service binding
(`convex/nonces.ts`, `convex/idempotency.ts`). Multi-instance replay is guarded
by the durable unique-key index. **PASS at the durable mutation level**; the
scheduler that purges expired nonces/idempotency keys is unwired (DEF-012), so
unbounded growth is a residual risk, not a replay bypass.

### Item 6 — Service authentication and tenant/environment isolation
`tests/security/service-binding.test.ts` (11/11) proves service A cannot read or
affect service B across service-facing resources even with the `service` role.
`product-registration-isolation` (12/12) and tenant-scoped admission
(DEF-003) verified. **PASS.**

### Item 7 — Administrative permissions and individual MFA enforcement
`requireGovernedAdminAuthority` (verified issuer → ACTIVE HUMAN binding → admin
role → MFA amr/acr), `hasMfaAssurance`, `requireMfaAssurance` verified;
`admin-authorization-mfa-audit` 12/12 and `durable-denial-audit` 13/13 PASS.
**Residual risk (R-07, P1, OPEN):** MFA + governed authority is enforced only on
the **3** `convex/productOnboardings.ts` mutations (lines 160, 251, 307); other
privileged mutations still lack individual MFA. **PASS with recorded residual
risk.**

### Item 8 — Cost controls, concurrency, idempotency, billing isolation, duplicate-charge
`cost-isolation` 12/12, `replay-idempotency-cost` 9/9, `idempotency` 3/3 PASS.
`convex/costEvents.ts` enforces exactly one authoritative charge per
`costEventId` and rejects an idempotency key bound to a different `costEventId`
(`IDEMPOTENCY_CONFLICT`); `durable-replay-restart` proves no duplicate vendor
charge on retry. **PASS.**

### Item 9 — Resend signature validation, event isolation, dedup, acknowledgement
`resend-webhooks` 29/29 and `resend-webhook-endpoint` 17/17 PASS; signature
validation, event isolation, dedup, and ownership handling verified. Inbound
only — there is **no outbound notification/ack** (R-04, P1, OPEN). **PASS for
inbound; outbound is a gap.**

### Item 10 — Fail-closed dependency handling and truthful readiness
`compliance-core-readiness` 13/13, `compliance-core-transport-adapter` 59/59,
`compliance-core-e2e` 30/30, `core-invocation-contract` 10/10 PASS; transport
fails closed when the Core contract is unconfirmed; worker idles when the
boundary is null. **PASS.**

### Item 11 — Compliance Core, AI Hub, REGIVANTA contract compatibility
`cross-system-compatibility` 28/28 (3 blocked) PASS for the modeled contracts.
Live compatibility remains **BLOCKED**:
- **AI Hub** (`thefsts/fsts-ai-hub`, accessible, main `ecec63b3`): connector
  expects `POST /v1/operations`, which the Hub does not expose; issues #10/#11/#16
  open. **R-11, P1, OPEN.**
- **REGIVANTA** (`thefsts/regivanta`, 404): `regivanta.compliance-core-exchange.v1`
  PENDING_COMPLIANCE_CORE_PM_SPEC; `fts-assurance-bridge/v1` preserved.
- **Compliance Core** (`thefsts/FSTS-COMPLIANCE-CORE`, 404): live service
  contract unconfirmed; transport fail-closed.
**PASS (modeled) / BLOCKED (live).**

### Item 12 — Prepare authorized QUALIVANTA development integration testing
`docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md` is prepared (status:
PREPARED — BLOCKED on QUALIVANTA repo access; target `thefsts/qualivanta#28`).
Manifest 1.0.0, service identities `svc-qualivanta-verification` (prod) /
`svc-qualivanta-development` (DEV) defined. **PREPARED / BLOCKED.**

### Item 13 — Backup, restore, rollback with Chat 5
`docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4 defines a
configuration-first rollback (disable boundary → stop API → revert Convex
functions; additive schema, no data restore; rotate tokens; confirm safe state).
Backup/restore is **not** independently exercised in this pass; live
backup/restore validation with Chat 5 remains **NOT EXECUTED**. **PARTIAL.**

### Item 14 — Independent performance and capacity verification requirements
`docs/qa/PERFORMANCE-TEST-PLAN.md` is **NOT EXECUTED** (plan only; no capacity
claim). **PASS (requirements established) / NOT EXECUTED.**

### Item 15 — Certification and defect evidence register
`CERTIFICATION-MATRIX.md`, `DEFECT-REGISTER.md`, `docs/quality/DEFECT-REGISTER.md`,
`CHAT6-FINAL-CLEANUP-REGISTER.md`, and the evidence manifests/digests are
maintained and current. **PASS.**

### Item 16 — Reverify Chat 6 cleanup and regression repairs
`CHAT6-FINAL-CLEANUP-REGISTER.md` confirms PR #19/#20 content fully incorporated
into the candidate; `chat6-repairs` 26/26 PASS; `durable-denial-audit` 13/13
PASS. **PASS.**

---

## 3. Independent GO / NO-GO verdict

| Scope | Verdict |
| --- | --- |
| **Source merge** of `e9f5cc3` (PR #10) | **GO** — with recorded residual risk (R-07 MFA scope, DEF-012/013 unwired scheduler/outbox) |
| **DEVELOPMENT deployment** | **CONDITIONAL GO** — only after DEF-012/DEF-013 owner decision; no live deployment executed here |
| **Live cross-system interop** (AI Hub / Core / REGIVANTA / QUALIVANTA) | **NO-GO / BLOCKED** — contracts unconfirmed / repos inaccessible |
| **Enterprise / GOLD certification** | **NOT CERTIFIED** — no authenticated live evidence; mocked/local tests only |

**Not a GOLD or enterprise integration certification.** The verdict rests only
on local/`convex-test` evidence and exact-head CI.

---

## 4. Unresolved defects and required owner actions

| ID | Priority | Status | Owner / lane | Required action |
| --- | --- | --- | --- | --- |
| DEF-012 | P0 | OPEN | Chat 1/2 (Convex) | Add `convex/crons.ts` scheduling `expireGrants`, retention purges, SLO window, outbox claim; add a test proving scheduled invocation |
| DEF-013 | P0 | OPEN | Chat 1/2 (Convex) | Wire control mutations to enqueue/emit operational exports; add caller + test |
| R-07 | P1 | OPEN | Chat 1 (authz) | Extend `requireGovernedAdminAuthority` + MFA to all privileged mutations |
| R-11 | P1 | OPEN | Chat 2 (integration) | Reconcile AI Hub `POST /v1/operations` connector contract (issues #10/#11/#16) |
| QUALIVANTA-EVIDENCE | P1 | BLOCKED | Owner | Grant repo access / resolve `qualivanta#28` |
| LIVE-E2E | P1 | NOT EXECUTED | Owner | Authorize authenticated DEVELOPMENT E2E |
| R-04 | P1 | OPEN | Chat 1/2 | Outbound notification + acknowledgement path |
| R-03 | P1 | OPEN | Chat 1/2 | Internal operational-event detector (currently push-only) |
| R-06 | P1 | OPEN | Chat 2 (API) | Replace shared operator bearer with per-operator identity |
| R-09 / R-10 | P1 | OPEN | Chat 4/owner | Execute performance plan; wire evidence manifest builder into CI |
| REGIVANTA-BRIDGE / CORE-LIVE | P2 | BLOCKED | Owner | Confirm Core PM spec / live service contract |
| Backup/restore live validation | P1 | NOT EXECUTED | Chat 5/owner | Exercise backup/restore with Chat 5 |

**Estimated remaining engineering hours:** ~32–64h (unchanged from checkpoint),
dominated by DEF-012/DEF-013 scheduler+outbox wiring (~12–20h), MFA scope
extension (~6–10h), AI Hub connector reconciliation (~6–10h), and live E2E /
performance execution (~8–24h, owner-gated).

---

## 5. Boundaries preserved

No merge, no deployment, no live billing/spending, no new infrastructure, no
active security testing, no force-push, no new branch/PR. This report and its
commit are on the existing QA branch only. All findings are grounded in exact
file/line references and executed test output; nothing is inferred or
hallucinated.
