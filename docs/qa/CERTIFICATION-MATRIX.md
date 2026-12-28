# Release Certification Matrix — ARMA API Hub

Owner: **Chat 4 (QA / Security / Release Certification)**.

> **Status note added by Chat 1 (integration steward) — not a QA finding.**
> This document is Chat 4's certification record as captured on the PR #12
> baseline. The eight defects it records as FAIL/OPEN (SEC-01..SEC-04,
> DQ-04..DQ-07) have since been repaired on the convergence candidate and their
> `it.fails` markers removed; see `docs/qa/DEFECT-REGISTER.md` (current status)
> and `docs/quality/DEFECT-REGISTER.md` (Chat 6 repairs, DEF-001..DEF-011).
> Chat 4 must re-run this matrix against the final candidate SHA to issue an
> independent verdict; the verdicts below are **not** current release status.

This matrix is the authoritative record of what has been **verified by an
executable test** and what has not. Statuses are strictly:

| Status | Meaning |
| --- | --- |
| **PASS** | Verified by a passing automated test in `tests/certification/` (or the existing suite) on the recorded baseline. Evidence is the test name. |
| **FAIL** | Verified as broken by a confirmed defect (`it.fails`). See `docs/qa/DEFECT-REGISTER.md`. |
| **BLOCKED** | Cannot be verified because a dependency is missing or inaccessible. The blocking dependency is named. |
| **NOT EXECUTED** | A plan exists but the test has not been run (e.g. live DEVELOPMENT E2E, capacity tests). Never marked PASS from code inspection alone. |

**Baseline under certification:** branch `phase8/qa-certification` (draft PR
#12; exact head recorded in the PR description and final QA report; derived
from PR #6 head `9db1d1ce2842bb41d53b4ef5dd6ad1f4014bcc64`), main HEAD
`0d4a9405b900f6370b4506b60e165c38324fd55e`. Re-verify the SHA and counts before
quoting this matrix; do not assume they remain current.

---

## 1. Durable queue certification (§3 — 19 properties)

Suite: `tests/certification/durable-queue-certification.test.ts` (53 tests).

| # | Property | Status | Evidence (test) |
| --- | --- | --- | --- |
| 1 | Durable enqueue | **PASS** | `persists a job as a durable READY row with its full identity`; `rejects a job with no resolvable tenant/environment partition`; `rejects an oversized payload (bounded payload size)`; `rejects a non-object payload`; `rejects a job missing required envelope fields` |
| 2 | Conflicting duplicate payloads | **PASS** | `rejects a conflicting PAYLOAD for the same jobId (DQ-01 fixed)`; `rejects a conflicting job type for the same jobId`; `rejects a conflicting tenant partition for the same jobId` |
| 3 | Atomic reservation | **PASS** | `a second reserve returns null while the only job is in flight`; `records reservation ownership and lease expiry on the durable row` |
| 4 | Concurrent workers | **PASS** | `12 concurrent workers each claim a distinct job (no double-claim)` |
| 5 | Reservation ownership | **PASS** | `records reservation ownership and lease expiry on the durable row`; `a live lease blocks a second worker from claiming the same job` |
| 6 | Lease fencing | **PASS** | `rejects an unfenced ack of a leased job (fail closed)`; `rejects a stale worker hold, dead-letter and quarantine after lease transfer` |
| 7 | Stale worker acknowledgment | **PASS** | `rejects a stale worker ack after another worker acquired the lease`; `allows the current lease owner to acknowledge` |
| 8 | Expired lease recovery | **PASS** | `reclaims an expired lease without consuming the retry budget` |
| 9 | Worker crash recovery | **PASS** | `a worker restart loses nothing: a crashed worker lease is reclaimed by the next worker`; `dead-letters a poison job once lease recoveries exhaust the bound` |
| 10 | Bounded retry | **FAIL** | **DQ-05** — `enforces the bounded attempt budget on the durable path` (`it.fails`). Lease recovery is bounded; the attempt budget for clean retryable failures is not. |
| 11 | Backoff | **PASS** (schedule) / **FAIL** (durable application) | `computes a bounded exponential backoff schedule` passes; the durable retry transition is **DQ-04** — `schedules a retry on the durable row (attempt, availableAt, READY)` (`it.fails`). |
| 12 | Tenant isolation | **PASS** | `reserve scoped to a partition never claims another tenant job`; `size is scoped to a partition`; `release is scoped to a partition`; `rejects a partial partition instead of widening to the global index` |
| 13 | Environment isolation | **PASS** | `isolates environments: a DEVELOPMENT reservation never claims PRODUCTION work` |
| 14 | Held-job persistence | **PASS** | `a hold preserves the job and its retry budget, and it is not reservable while held`; `a hold never resurrects an acknowledged job` |
| 15 | Authenticated release | **PASS** | `release requires authentication`; `release returns held work to READY with availableAt = now, preserving identity` |
| 16 | Dead-letter behavior | **PASS** | `dead-letters an in-flight job with its reason and terminal status`; `a dead-lettered job is terminal: replay returns DEAD_LETTERED and never re-enqueues`; `a dead-lettered job is terminal and cannot be resurrected by a sweep` |
| 17 | Reconciliation quarantine | **PASS** | `quarantines an ambiguous delivery and never releases or reserves it`; `a governance hold never downgrades a quarantined job to HELD`; `quarantine survives lease expiry (a quarantine is not a lease)` |
| 18 | Duplicate delivery | **PASS** | `treats a byte-identical replay as idempotent (no duplicate row)`; `an idempotent replay never resets a job that has already been reserved` |
| 19 | Unauthorized transitions | **PASS** | `rejects a transition on a job that does not exist`; `rejects a malformed request body`; `rejects a transition with a missing jobId`; `rejects an ack of a job that is not in flight` |

**Durable queue gate: FAIL** — two confirmed High defects (DQ-04, DQ-05) block
a PASS. Everything else in §3 is verified.

---

## 2. Security certification (§4 — 21 properties)

Suite: `tests/certification/security-certification.test.ts` (51 tests). The
suite drives the **real** authenticated HTTP boundary (`convex/http.ts` via
`convex-test` `t.fetch`) and the **real** internal routing authority
(`internal.productOnboardings.route`). Zero public Convex functions is **not**
treated as proof of HTTP security; the HTTP endpoints are exercised directly.

| # | Property | Status | Evidence (test) |
| --- | --- | --- | --- |
| 1 | Invalid authentication | **PASS** | `rejects a request with no bearer token`; `rejects a wrong bearer token`; `rejects a non-bearer (Basic) authorization scheme` |
| 2 | Wrong service identity | **PASS** | `denies when the gate service has no durable authorization binding`; `denies when the gate service is delegated for a different environment`; `denies when the gate service is delegated for a different routing identity`; `fails closed when the gate service identity is unbound` |
| 3 | Cross-tenant | **PASS** | `denies a cross-tenant request (no cross-tenant routing)` |
| 4 | Cross-environment | **PASS** | `denies a request for a different environment than the deployment`; `denies a PRODUCTION request against a DEVELOPMENT deployment`; `fails closed when the deployment environment is unbound` |
| 5 | Invalid / expired / revoked credentials | **FAIL** (unprovisioned) / **PASS** (expired, revoked) | **SEC-01** — `denies when the credential reference has no provisioned credential version` (`it.fails`). `denies a revoked credential with a permanent TERMINAL disposition`, `denies an expired credential`, `fails closed on a non-finite (NaN) credential expiry` pass. |
| 6 | Nonce replay | **PASS** | `rejects a replayed nonce inside the validity window`; `rejects a short nonce` |
| 7 | Clock skew | **PASS** | `rejects a caller clock in the past beyond the skew window`; `rejects a caller clock in the future beyond the skew window`; `evaluates credential expiry against the SERVER clock, not the caller clock` |
| 8 | Unauthorized scope / operation | **PASS** | `denies an unauthorized scope`; `denies an unknown operation` |
| 9 | Resource substitution | **PASS** | `denies product substitution (resource substitution)`; `denies a routing-identity substitution` |
| 10 | API version mismatch | **PASS** | `denies an API version mismatch` |
| 11 | Contract version mismatch | **PASS** | `denies a contract version mismatch` |
| 12 | Malformed input | **PASS** | `rejects an unknown field`; `rejects a missing required field`; `rejects a non-string field`; `rejects a non-object JSON body`; `rejects an empty body`; `rejects a negative evaluation clock`; `rejects a fractional evaluation clock` |
| 13 | Oversized input | **PASS** | `rejects an over-long field`; `rejects an oversized body` |
| 14 | Secret exposure | **PASS** | `never echoes the bearer token in a response`; `never records the bearer token in the audit log`; `never exposes secret material or algorithm in the routing decision`; `returns a bounded error body with only an error key on 401`; `returns a bounded denial body with only allowed/code/disposition` |
| 15 | Unauthorized queue access | **PASS** | `fails closed when the queue token is not configured`; `rejects a malformed job payload`; `rejects a malformed partition (partial tenant/environment)`; `records no unauthorized audit action for a rejected request` |
| 16 | Queue token used against routing gate | **PASS** | `the queue token cannot call the routing gate` |
| 17 | Routing token used against queue | **PASS** | `the routing-gate token cannot call the queue`; `the routing-gate token cannot call any queue route` |
| 18 | Fail-closed behavior | **PASS** | `fails closed when the gate token is not configured`; `fails closed when the queue token is not configured`; `a rejected non-positive lease still fails closed (job stays READY, unleased)` |
| 19 | Bounded 4xx for bad lease input | **FAIL** | **SEC-02** — `rejects a non-positive lease with a bounded 4xx` (`it.fails`). Fail-closed is preserved (companion passing test). |

**Security gate: FAIL** — one confirmed High defect (SEC-01) and one Medium
defect (SEC-02) block a PASS.

---

## 2b. Expanded security certification (§5 of the P0 directive)

Suite: `tests/certification/expanded-security-certification.test.ts` (50 tests,
5 of them `it.fails` recording confirmed defects). This suite extends the
security certification across the wider attack surface named in §5.

| Area | Status | Evidence / defect |
| --- | --- | --- |
| Cross-tenant / product / service / environment access | **PASS** | Cross-tenant gate denied (`PRODUCT_DENIED`), environment escalation denied (`ENVIRONMENT_MISMATCH`). |
| Forged routing identities | **PASS** | Routing-identity substitution denied (`GATE_UNAUTHORIZED`). |
| Credential expiry / revocation / rotation | **FAIL** | **SEC-04** — `revoking a credential is permanent: a later activation cannot restore it` (`it.fails`). Expiry boundary and rotation PASS. |
| Forged / stale / mismatched receipts | **FAIL** | **SEC-03** — `refuses to mark a receipt verified when its body hash is not a valid SHA-256 digest` and `... when its body hash mismatches the recorded body` (`it.fails` ×2). |
| Unauthorized registration / activation | **PASS** | Authorization-context and admin-authority guards enforced. |
| Nonce replay and idempotency conflicts | **PASS** | Replayed nonce rejected; fresh nonce accepted; idempotency conflict on differing `costEventId`. |
| Duplicate queue reservations | **PASS** | Second reserve returns null while in flight; duplicate enqueue is idempotent. |
| Partition-scoped lease recovery | **FAIL** | **DQ-06** — `a partition-scoped reservation does not reclaim another tenant's expired lease` (`it.fails`). `reclaimExpiredLeases` runs over the global index on every `reserve`. |
| Stale worker acknowledgements | **FAIL** | **DQ-07** — `rejects a stale ack from a superseded reservation by the SAME worker` (`it.fails`). `assertLeaseFence` compares only the `leaseOwner` string, not a generation. |
| Durable retries and restart recovery | **FAIL** | **DQ-04** / **DQ-05** (see §1). |
| Ambiguous delivery quarantine | **PASS** | Quarantine preserved; never auto-replayed. |
| Temporary governance holds | **PASS** | Hold/release preserves identity and retry budget. |
| Kill switches and vendor shutdown controls | **PASS** | Connector/control-plane kill switch and ACTIVE vendor shutdown hold budget-free. |
| Duplicate cost charges | **PASS** | Cost-event dedupe records one row across replay. |
| Contract version drift | **PASS** | Contract-version mismatch denied. |
| Evidence tampering and secret leakage | **PASS** | Evidence manifest binds commit + deployment + hashed evidence; no secret value appears in manifest or evidence file. |

**Expanded security gate: FAIL** — SEC-03, SEC-04, DQ-06, DQ-07 (all High) are
open. All other §5 properties PASS.

---

## 3. Governance certification (§5 — 15 properties)

Suite: `tests/certification/governance-certification.test.ts` (20 tests).

| # | Property | Status | Evidence (test) |
| --- | --- | --- | --- |
| 1 | Allowed dispatch | **PASS** | `dispatches an authorized job exactly once (allowed dispatch)` |
| 2 | Denied dispatch | **PASS** | `dead-letters a denied dispatch and never forwards it` |
| 3 | Connector kill switch | **PASS** | `a connector kill switch holds the job budget-free, then resumes on release` |
| 4 | Control-plane kill switch | **PASS** | `a control-plane kill switch holds the job and resumes on release` |
| 5 | Vendor shutdown | **PASS** | `an ACTIVE vendor shutdown holds the job and resumes on release` |
| 6 | Spend-limit hold | **PASS** | `a BLOCK limit at/over the limit holds the job budget-free`; `a THROTTLE limit at/over the limit holds the job`; `a BLOCK limit below the limit allows dispatch` |
| 7 | Onboarding suspension | **PASS** | `a SUSPENDED onboarding holds the job budget-free` |
| 8 | Credential revocation | **PASS** | `a revoked credential dead-letters the job and is never forwarded`; `revocation is not bypassed by a released kill switch` |
| 9 | Temporary hold and release | **PASS** | `preserves job identity and retry budget across hold and release, then dispatches once` |
| 10 | Routing-gate outage | **PASS** | `a routing gate that throws holds the job budget-free and never forwards` |
| 11 | Retryable transport failure | **PASS** | `retries a clean retryable failure with bounded backoff and preserves correlation`; `dead-letters once the retry budget is exhausted` |
| 12 | Ambiguous delivery quarantine | **PASS** | `quarantines an ambiguous outcome and never auto-replays it` |
| 13 | No unauthorized forwarding | **PASS** | `never touches the transport for a denied or held job` |
| 14 | No duplicate cost event | **PASS** | `records exactly one cost event across a duplicate replay (no duplicate cost)` |
| 15 | Preserved correlation and causation | **PASS** | `preserves correlation and causation on the authoritative cost event`; `preserves correlation on the envelope forwarded to the Compliance Core` |

**Governance gate: PASS** at the in-process worker/control-plane layer. The
live DEVELOPMENT verification of the same properties is **NOT EXECUTED** (see
§6 below).

---

## 3b. Cross-system integration testing (§6 of the P0 directive)

Suite: `tests/certification/cross-system-compatibility.test.ts` (28 tests: 25
passed, 3 skipped). Every block is labelled with its **evidence class** so a
mocked, in-process, or blocked result is never reported as live.

| Integration | Evidence class | Status | Evidence |
| --- | --- | --- | --- |
| API Hub ↔ Compliance Core | **IN-PROCESS** (real Core conformance fixture + real Hub gate) | **PASS** | 12 required contracts present; forwards only after the real gate allows; denial never touches the transport; real Core boundary accepts the envelope; version negotiation fails closed; no direct Core DB access; transport outcome is never a compliance verdict; legal-change notification is transport-only; scope mapping fails closed; unknown failure code → `INTERNAL_FAILURE`; authority registry aligned. |
| AI Hub ↔ API Hub | **CONTRACT** (shared cost contracts; no live AI Hub) | **PASS** | `apiHub.aiExecutionCostReference` validates; no monetary fields; `sourceHub=FSTS_AI_HUB`; no prompt/model/reasoning; `recordCostEvent` dedupe (RECORDED → DUPLICATE, one row); closed schema vocabulary. |
| API Hub ↔ REGIVANTA | **CONTRACT** (cost export contract; no live REGIVANTA) | **PASS** | `apiHub.costExport` validates; no profitability/margin fields; total equals sum; integer minor units; ISO currency; target fixed `REGIVANTA`. |
| API Hub ↔ QUALIVANTA | **BLOCKED** (live interoperability) | **BLOCKED** | 3 `it.skip` tests (never passing): live test-execution/verified-result exchange, live evidence-manifest/release-verification exchange, live GOLD certification issuance. |
| API Hub ↔ QUALIVANTA | **IN-PROCESS** (Hub-side boundary invariants) | **PASS** | No GOLD/certification-issuing Convex function exists; health/readiness `certificationClaim=NONE`; evidence manifest binds commit + deployment + hashed evidence with no secret values. |

**Cross-system gate: PASS (in-process / contract) / BLOCKED (live QUALIVANTA).**
No live cross-system interoperability is claimed.

---

## 4. Release gates (§9)

| Gate | Status | Basis |
| --- | --- | --- |
| Functionality | **PASS** | Existing suite + 239 certification tests (124 + 50 expanded + 28 cross-system + 37 harness); `pnpm test` green (667 passed / 4 skipped). |
| Integration | **PASS** (in-process / contract) / **BLOCKED** (live QUALIVANTA) / **NOT EXECUTED** (live Core, live AI Hub, live REGIVANTA) | In-process worker ↔ routing gate ↔ Core transport composition and the cross-system contract suite pass. Live cross-system boundaries are not executed. |
| Security | **FAIL** | SEC-01 (High), SEC-02 (Medium), SEC-03 (High), SEC-04 (High) open. All other §4/§5 properties PASS. |
| Data isolation | **PASS** (except DQ-06) | Tenant + environment isolation in the queue and at the routing gate PASS; **DQ-06** (partition-scoped lease recovery) is open. |
| Durability | **FAIL** | DQ-04, DQ-05, DQ-06, DQ-07 (all High) open. Enqueue, atomic reservation, lease fencing, crash recovery, quarantine, dead-letter all PASS. |
| Recovery | **FAIL** (partition scope) / **PASS** (global) | Expired-lease recovery, worker crash recovery, bounded lease recoveries, quarantine survives lease expiry PASS; **DQ-06** blocks partition-scoped recovery. |
| Cost accuracy | **PASS** (in-process) | Cost-event dedup and correlation/causation preservation in the governance suite; cost contracts validate. Live cost-event dedup **NOT EXECUTED**. |
| Operational monitoring | **NOT EXECUTED** | Observability implementation is owned by Chat 3 (PR #9); no QA certification test drives the live observability surface. |
| Performance | **NOT EXECUTED** | Plan prepared — see `docs/qa/PERFORMANCE-TEST-PLAN.md`. No capacity claim is made from code inspection. |
| Rollback | **PASS** (in-process) / **NOT EXECUTED** (live) | Kill-switch hold/release and revocation-not-bypassed are covered in-process. Live rollback procedure is prepared in the E2E runbook. |
| Live development verification | **NOT EXECUTED** | Harness prepared — see `docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md`. Requires PM confirmation of deployment and owner authorization of the test window. |

**Overall release certification: NOT CERTIFIED.** Security and Durability gates
are FAIL (SEC-01, SEC-02, SEC-03, SEC-04, DQ-04, DQ-05, DQ-06, DQ-07 open),
several gates are NOT EXECUTED (performance, operational monitoring, live
verification), and live QUALIVANTA integration is BLOCKED. No gate is marked
PASS without test evidence. **PM release recommendation: DO NOT RELEASE** until
the open High defects are corrected and independently retested.

---

## 5. QUALIVANTA integration (§2)

| Item | Status | Note |
| --- | --- | --- |
| Inspect `thefsts/qualivanta` | **BLOCKED** | The repository is not resolvable with the current GitHub token scope (`gh repo view thefsts/qualivanta` → "Could not resolve to a Repository"). Only `thefsts/arma-api-hub` is in scope. |
| Reuse existing QA contracts | **BLOCKED** | Depends on the inspection above. No contract is fabricated. |
| Register API Hub project | **BLOCKED** | Depends on the inspection above. |
| QA certification / GOLD status | **NOT CLAIMED** | No QUALIVANTA certification or GOLD status is asserted. |

**Exact missing dependency:** read access to the `thefsts/qualivanta` repository
(or a PM-supplied export of its API/testing contracts) so the existing QA
capabilities — API testing, automated test execution, GitHub integration,
deployment verification, evidence persistence, defect reporting, retesting,
release decisions, certification history — can be inspected and reused rather
than duplicated. QUALIVANTA is not modified.

**Prepared integration requirements:** `docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md`
covers the eight requirement areas (test-execution references, verified result
exchange, evidence manifest and hashes, repository and exact commit identity,
deployment and environment identity, defect references and retest results,
release verification records, integration health), preserves the existing
direct QUALIVANTA–REGIVANTA Bridge V1, and records prepared artifacts versus
blocked items. The evidence-manifest helper lives in
`tests/certification/live/manifest.ts`.

---

## 6. Live DEVELOPMENT E2E (§6)

| Item | Status | Note |
| --- | --- | --- |
| Harness prepared | **PASS** | `tests/certification/live/` — see `docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md`. |
| Preflight + environment validation | **PASS** (unit-tested with synthetic env) | `tests/certification/live-harness.test.ts`. |
| Synthetic seeding | **PASS** (prepared) | Uses the existing onboarding lifecycle mutations; DEVELOPMENT only. |
| Live execution | **NOT EXECUTED** | Requires PM confirmation of deployment and owner authorization of the test window. No live test has been run. |
| Evidence collection + redaction | **PASS** (unit-tested) | Redaction tested with synthetic secret values. |
| Evidence manifest + hashes | **PASS** (unit-tested) | `tests/certification/live/manifest.ts` — SHA-256 of exact evidence bytes, deterministic manifest digest, no secret values disclosed. |
| Rollback / cleanup | **PASS** (prepared) | Disable boundary, engage kill switch, revoke credential, suspend/revoke onboarding. |

---

## 7. Sandbox consolidation (PM directive)

| Item | Status | Note |
| --- | --- | --- |
| Sandbox resources discovered | **PASS** | None. See `docs/qa/SANDBOX-CONSOLIDATION-REPORT.md`. |
| Active dependencies on a sandbox | **PASS** | None. |
| QA procedures redirected to approved DEVELOPMENT environment | **PASS** | This matrix, the E2E harness, and the certification runbook target only `merry-mockingbird-631` (DEVELOPMENT). |
| Development / production isolation | **PASS** | Separate `ARMA_ENVIRONMENT` / `API_HUB_ENV` bindings; the routing gate rejects a mismatched environment; the worker fails closed outside DEVELOPMENT. |

---

## How to reproduce

```bash
# Node 24 must be on PATH (sandbox: export PATH=/workspace/.node24/bin:$PATH)
node --version
pnpm install --frozen-lockfile
npx vitest run tests/certification         # 7 files (6 executed, 1 live-skipped), 240 tests (239 executed)
npx vitest run                             # full suite: 40 passed / 1 skipped (live), 667 passed / 4 skipped
pnpm convex:guardrails                     # 140 internal / 0 public
pnpm validate                              # format, lint, typecheck, guardrails, test, build, secret:scan, deps:check
```

The live suite `tests/certification/live-development-e2e.test.ts` is skipped by
default (it is `describe.skipIf(!AUTHORIZED)`) and is the one skipped file in the
full run. It executes only inside an authorized DEVELOPMENT window.

A `it.fails` test that starts **passing** means the corresponding defect has
been fixed: convert it to `it`, update `docs/qa/DEFECT-REGISTER.md`, and
re-run the matrix.
