# ARMA API Hub — Chat 4 — Phase 1A Independent Verification

Owner: **Chat 4 (Independent QA / Security / Release Certification)**
Date: 2026-12-28
Role: independent verification. This report does **not** own any implementation
lane, does **not** approve its own corrections, and does **not** merge, deploy,
spend, or expand scope. No GOLD, production-readiness, or enterprise-certification
claim is made from mocked or in-process tests.

---

## 0. Exact tested and deployed SHAs

| Ref | SHA | State |
| --- | --- | --- |
| **Newest integrated convergence candidate** — PR #22 head | `325645700524ff77354663126b4186f38f04588a` | OPEN, MERGEABLE, DRAFT (`phase9/chat3-operational-delivery`) |
| PR #10 head (integrated into #22) | `62b8f5d78b6383fb6d54499459de7e7f675ec8f9` | OPEN, DRAFT (`phase9/final-api-hub-convergence`) |
| Prior candidate (previous assurance) | `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` | ancestor of `62b8f5d` |
| `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | **unchanged**; nothing merged to `main` |
| PR #20 (Chat 6 reconciliation) | `d598c87` | **MERGED** into `phase9/final-api-hub-convergence` |
| QA verification branch | `phase8/qa-final-verification-356822c` | QA head `1212c6a` (merge of `3256457` + this report) |

**Deployed SHA: none.** No deployment was executed by this lane. The only
approved Convex dev deployment (`merry-mockingbird-631`) was not modified; no
live environment was exercised.

Integration check: `62b8f5d` is an ancestor of `3256457` (PR #22 merges the
PR #10 convergence head and adds the durable operational-delivery runtime), so
`3256457` is the newest integrated candidate and the subject of this report.

---

## 1. Acceptance evidence (reproducible)

Environment: Node `24.13.0`, pnpm `10.34.5`, clean detached worktree at
`3256457`, `pnpm install --frozen-lockfile` (clean).

### 1.1 Full `pnpm validate` on `3256457` — **EXIT=0**

`format:check && lint && typecheck && convex:typecheck && convex:guardrails && test && build && secret:scan && deps:check`

| Gate | Result |
| --- | --- |
| format:check / lint / typecheck / convex:typecheck / convex:guardrails | PASS |
| test | **87 files passed / 1 skipped (88)**; **1,595 tests passed / 4 skipped (1,599)** |
| build | PASS |
| secret:scan | **clean — 535 tracked files** |
| deps:check | clean — 19 workspace packages |
| deps:audit | **0 known vulnerabilities** (`--audit-level high`) |
| sbom | CycloneDX 1.5 — 301 third-party + 19 workspace = **320 components** |
| **Overall** | **EXIT=0** |

### 1.2 Exact-head CI

| SHA | Workflow | Conclusion |
| --- | --- | --- |
| `3256457` (PR #22 head) | CI / "Verify (Node 24 / pnpm)" | **success** (run `52310082093`) |
| `62b8f5d` (PR #10 head) | CI | **success** |

### 1.3 Targeted suites on `3256457` — 18 files / **421 passed / 3 skipped**

| Suite | Tests | Result |
| --- | --- | --- |
| `tests/regression/chat6-repairs.test.ts` (DEF-001..011) | 27 | PASS |
| `tests/regression/chat6-dependency-hygiene.test.ts` (DEF-012..014) | 4 | PASS |
| `tests/convex/operational-delivery.test.ts` | 26 | PASS |
| `tests/convex/operational-emission.test.ts` | 5 | PASS |
| `tests/unit/operational-delivery.test.ts` | 29 | PASS |
| `tests/certification/durable-queue-certification.test.ts` (DQ-01..07) | 53 | PASS |
| `tests/certification/security-certification.test.ts` (SEC-01..04) | 51 | PASS |
| `tests/certification/expanded-security-certification.test.ts` | 50 | PASS |
| `tests/security/durable-denial-audit.test.ts` | 13 | PASS |
| `tests/security/admin-authorization-mfa-audit.test.ts` | 12 | PASS |
| `tests/security/cost-isolation.test.ts` | 12 | PASS |
| `tests/security/service-binding.test.ts` | 11 | PASS |
| `tests/convex/resend-webhooks.test.ts` | 29 | PASS |
| `tests/integration/resend-webhook-endpoint.test.ts` | 17 | PASS |
| `tests/integration/durable-replay-restart.test.ts` | 7 | PASS |
| `tests/certification/cross-system-compatibility.test.ts` | 28 (3 skipped) | PASS |
| `tests/convex/operational-outbox.test.ts` | 41 | PASS |
| `tests/integration/replay-idempotency-cost.test.ts` | 9 | PASS |

### 1.4 Independent QA probe — **15/15 PASS** on `3256457`

`tests/certification/independent-final-review.test.ts` (Chat 4 authored; now
carried in the candidate).

### 1.5 Passing / failing / skipped / blocked / unexecuted

- **Failing: 0.**
- **Skipped (4):** 1 × `live-development-e2e.test.ts` (owner-authorization gate);
  3 × `cross-system-compatibility.test.ts` (live QUALIVANTA test-execution,
  evidence-manifest, GOLD issuance — repo inaccessible).
- **Not executed:** live authenticated DEVELOPMENT E2E; `PERFORMANCE-TEST-PLAN.md`
  (plan only); live backup/restore; live AI Hub / Compliance Core / REGIVANTA /
  QUALIVANTA interop.

---

## 2. Phase 1A item-by-item result

### 2.1 Historical security and regression defects on the exact SHA
- **DEF-001..011** — all repaired; `chat6-repairs.test.ts` **27/27 PASS**.
- **DQ-01..07** — `durable-queue-certification.test.ts` **53/53 PASS**.
- **SEC-01..04** — `security-certification.test.ts` **51/51** +
  `expanded-security-certification.test.ts` **50/50 PASS**.
**PASS.**

### 2.2 Chat 6 repairs including DEF-014
The register (`docs/quality/DEFECT-REGISTER.md`) now defines **DEF-012**
(unused workspace dependency edges), **DEF-013** (stale Convex module references
in two ops docs), and **DEF-014** (architecture docs cited Compliance Core
modules as if local — annotated as sibling-repo). All repaired;
`chat6-dependency-hygiene.test.ts` **4/4 PASS**.
**Numbering note:** in my prior report I had provisionally assigned "DEF-012/013"
to the scheduler/outbox gaps; the repo's register now uses those IDs for
different Low defects. The scheduler/outbox gaps are tracked below as **R-01 /
R-02** to avoid ID collision.
**PASS.**

### 2.3 PR #22 after integration
`3256457` merges PR #10 head `62b8f5d` and adds the durable operational-delivery
runtime: `apps/worker/src/outboxDriver.ts`, `apps/worker/src/regivantaTarget.ts`,
`convex/lib/operationalEmit.ts`, outbox HTTP boundary routes
(`convex/http.ts` `/operations/outbox/*`), quarantine reconciliation
(`resolveQuarantined`, `listQuarantined` in `convex/jobQueue.ts`), signed ack
verification (`packages/observability/src/acknowledgement.ts`), notification and
producer modules. Exact-head CI green; full validate green.
**PASS.**

### 2.4 Operational scheduling, lease recovery, retention, grant expiry
- **Lease recovery** — durable queue lease fencing/recovery and quarantine
  reconciliation PASS at the mutation level (DQ-02/06/07; `operational-delivery`
  26/26).
- **Outbox delivery** — now **wired** to the worker tick
  (`apps/worker/src/main.ts` → `outboxDriver.runOnce`), with durable lease
  (`claimDueOperationalExports`, 30 s default lease), bounded retries, fail-closed
  default (`API_HUB_DEV_OUTBOX_ENABLED=false`). **R-02 closed at the worker-tick
  level.**
- **Scheduling** — still **no `convex/crons.ts`**. Multi-instance coordination is
  recorded as requirements only (`docs/operations/SCHEDULER-REQUIREMENTS.md`,
  "requirements recorded, not yet agreed", addressed to Chat 1). **R-01 OPEN.**
- **Retention purges and grant expiry** — `capabilities.expireGrants`,
  `purgeExpiredObservations`, `purgeExpiredOperationalEvents`,
  `purgeExpiredOperationalOutbox`, `idempotency.purgeExpired`,
  `nonces.purgeExpired`, `resendWebhooks.purgeExpired` still have **zero
  non-test callers**. **R-01 OPEN.**
**PARTIAL — lease recovery and outbox delivery PASS; scheduler/retention/grant
expiry OPEN.**

### 2.5 Trusted identities, MFA, privileged authorization boundaries
`requireGovernedAdminAuthority` (verified issuer → ACTIVE HUMAN → admin role →
MFA amr/acr), `hasMfaAssurance`, `requireMfaAssurance` verified;
`admin-authorization-mfa-audit` 12/12 and `durable-denial-audit` 13/13 PASS.
Service-identity binding 11/11 PASS.
**Residual (R-07, P1, OPEN):** MFA + governed authority is still enforced only on
the **3** `convex/productOnboardings.ts` mutations (lines 160, 251, 307); other
privileged mutations lack individual MFA.
**PASS with recorded residual risk.**

### 2.6 Dispatch-path cost controls and duplicate-charge prevention
`cost-isolation` 12/12, `replay-idempotency-cost` 9/9 PASS. `convex/costEvents.ts`
enforces one authoritative charge per `costEventId` and rejects an idempotency key
bound to a different `costEventId` (`IDEMPOTENCY_CONFLICT`); PR #22 adds a
`COST_CONTROL_DENIED` operational event emission on denied spending-limit
evaluation (`convex/costControls.ts`). `durable-replay-restart` proves no
duplicate vendor charge on retry. **PASS.**

### 2.7 Signed operational acknowledgements and durable receiver deduplication
- Pure ack signing/verification: `packages/observability/src/acknowledgement.ts`
  (HMAC-SHA256 over a canonical replay digest; timing-safe compare).
- Worker verifies the detached signature **and** the replay digest before
  recording, failing closed (`outbox.ack_rejected` with `ACK_SIGNATURE_INVALID` /
  `ACK_DIGEST_MISMATCH`) — `apps/worker/src/outboxDriver.ts:296-320`.
- Durable dedup: one ack per `exportId`; replay with same idempotencyKey +
  ackReference + acknowledgedBy returns `ALREADY_ACKNOWLEDGED`; differing fields
  return `CONFLICT` (`convex/observability.ts:1543-1555`).
- Unit negative tests: tampered input, wrong key, non-HMAC algorithm, malformed
  signature all rejected (`tests/unit/operational-delivery.test.ts`).
**Residual (P2, note):** the HTTP route `POST /operations/outbox/ack` requires the
operations bearer token but does not itself re-verify the HMAC signature or that
`replayDigest` equals the computed digest; signature verification is enforced on
the worker/receiver path. A direct authenticated caller could store an
unverified `replayDigest`. Recommend server-side digest re-computation at the
boundary route.
**PASS with recorded residual note.**

### 2.8 Live integration readiness — AI Hub, Compliance Core, QUALIVANTA, REGIVANTA
`docs/integration/OPERATIONAL-READINESS-MATRIX.md` states no product manifest
declares the only approved non-production environment (DEVELOPMENT), so no
product can be exercised end-to-end under its manifest identity; all product-side
items are unverified. AI Hub connector contract mismatch (`POST /v1/operations`)
remains open (R-11). Compliance Core transport fails closed. REGIVANTA ack
contract documented (`docs/integrations/REGIVANTA-OBSERVATION-ACK-CONTRACT.md`);
QUALIVANTA/REGIVANTA/Core repos are outside this lane's token scope (404).
**BLOCKED — no live interop claim.**

### 2.9 Authorized development testing
Not executed. No live environment or counterpart service is authorized/ready in
this pass; `live-development-e2e` stays gated on owner authorization.
**NOT EXECUTED (owner-gated).**

### 2.10 Rollback, restart, backup recovery evidence
- **Restart** — `durable-replay-restart.test.ts` 7/7 PASS (HELD/RETRY/
  RECONCILIATION state survives a serialized restart; cost dedup durable).
- **Rollback** — `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4 defines a
  configuration-first rollback (disable boundary → stop API → revert Convex
  functions; additive schema, no data restore; rotate tokens).
- **Backup/restore** — not independently exercised; live backup/restore with
  Chat 5 remains **NOT EXECUTED**.
**PARTIAL.**

### 2.11 January testing handoff for Justin
Prepared: `docs/qa/JANUARY-TESTING-HANDOFF-JUSTIN.md`.
**PASS.**

---

## 3. Independent GO / NO-GO

| Scope | Verdict |
| --- | --- |
| **Source merge** of `3256457` (PR #22, includes PR #10) | **GO** — with recorded residual risk (R-01 scheduler/retention/grant expiry, R-07 MFA scope, ack-route digest note) |
| **DEVELOPMENT deployment** | **CONDITIONAL GO** — after R-01 owner decision; no live deployment executed |
| **Live cross-system interop** (AI Hub / Core / QUALIVANTA / REGIVANTA) | **NO-GO / BLOCKED** |
| **Enterprise / GOLD certification** | **NOT CERTIFIED** — local/`convex-test` evidence only |

---

## 4. Remaining defects and correction requirements

| ID | Priority | Status | Owner | Requirement |
| --- | --- | --- | --- | --- |
| R-01 | P0 | OPEN | Chat 1/2 | Add `convex/crons.ts` (or agreed scheduler) invoking `expireGrants`, retention purges, SLO window, outbox claim; add scheduled-invocation test; agree `SCHEDULER-REQUIREMENTS.md` |
| R-07 | P1 | OPEN | Chat 1 | Extend `requireGovernedAdminAuthority` + MFA to all privileged mutations |
| R-11 | P1 | OPEN | Chat 2 | Reconcile AI Hub `POST /v1/operations` connector contract (issues #10/#11/#16) |
| ACK-HTTP | P2 | OPEN | Chat 3 | Re-verify HMAC/digest server-side at `POST /operations/outbox/ack` |
| LIVE-E2E | P1 | NOT EXECUTED | Owner | Authorize authenticated DEVELOPMENT E2E |
| PERF | P1 | NOT EXECUTED | Chat 4/owner | Execute `PERFORMANCE-TEST-PLAN.md` |
| BACKUP | P1 | NOT EXECUTED | Chat 5/owner | Exercise backup/restore |
| QUALIVANTA / REGIVANTA / CORE live | P2 | BLOCKED | Owner | Confirm contracts / grant repo access |

**Estimated remaining engineering hours:** ~30–56h (R-01 scheduler/retention
wiring ~10–18h; MFA scope ~6–10h; AI Hub connector ~6–10h; live E2E/perf/backup
~8–18h owner-gated).

---

## 5. Boundaries preserved

No merge to `main`, no deployment, no live billing/spending, no new
infrastructure, no active security testing, no force-push. All findings are
grounded in executed test output and exact file references.
