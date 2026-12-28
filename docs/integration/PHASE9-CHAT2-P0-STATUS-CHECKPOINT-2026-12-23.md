# ARMA API HUB — P0 FULL DEVELOPMENT STATUS CHECKPOINT

**Lane:** Chat 2 — SDK / Core / AI Hub contract coordination
**Branch:** `phase9/chat3-governed-product-implementation`
**PR:** #8 (draft, base `main`, mergeable, mergeStateStatus CLEAN)
**Report date:** 2026-12-23
**Status:** Checkpoint only. No new development assignment started. All authorized work preserved, committed and pushed.

---

## 0. Exact repository state at time of report

| Item | Value | Evidence class |
| --- | --- | --- |
| Repository | `thefsts/arma-api-hub` | Verified via GitHub API |
| `main` SHA | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | Verified via GitHub API |
| My branch (local HEAD) | `45db87237f415241bfa39fb809824047cb3f572c` | Verified via `git rev-parse HEAD` |
| My branch (remote HEAD) | `45db87237f415241bfa39fb809824047cb3f572c` | Verified via GitHub API branch endpoint |
| Local vs remote | identical (0 unpushed commits) | Verified |
| Working tree | clean (no uncommitted changes) | Verified via `git status --porcelain` |
| PR #8 | open, draft, base `main`, `mergeable: true` | Verified via GitHub API |
| PR #8 exact-head CI | run `51194537983` — **success** (`Verify (Node 24 / pnpm)`) | Verified via GitHub API check-runs |
| Convergence PR #10 head | `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` (draft, base `main`, mergeable) | Verified via GitHub API |
| My branch vs PR #10 head | **diverged: 20 ahead / 30 behind** | Verified via `git rev-list --left-right --count` |
| Merge conflicts with PR #10 | none reported by GitHub (`mergeable: true`) | Verified |
| My closeout commit in PR #10? | **NO** — see §17 | Verified via `git cat-file` / `git diff` |

---

## 1. Original assignment

The assignment for this lane was the **P0 Final Contract Confirmation / Interoperability Closeout** (continued from PR #8):

1. Resolve Compliance Core issue #46 against its newest authoritative contract.
2. Coordinate AI Hub issue #10 — obtain formal agreement on `/v1/dispatch` as the governed ingress and reconcile the older connector paths.
3. Confirm service identities, authentication, credentials, operation scopes, receipt verification and version compatibility.
4. Return one consolidated contract-confirmation report with exact repository SHAs and remaining blockers, keeping all unconfirmed live integrations disabled. No merge, deployment or additional spending.

The current directive (2026-12-23) is a **status checkpoint**: complete the authorized assignment to a safe checkpoint, push completed work to the existing branch, and return the complete development status report. **No new development assignment is to be started.**

---

## 2. Completed tasks

All items below are **code-level / repository-verified** unless marked otherwise.

1. **Compliance Core issue #46 resolution against newest authority.** Recorded Core main `71221103e6005f6d6090ebec9efbcfd4cb9b1b3f` as `invocationSurface.newestCoreAuthority`; documented that Core names `service.invokeComplianceService` as the invocation surface but publishes **no approved HTTP URL**; enumerated the four remaining CORE-46 blockers; recorded `confirmationStatus.state = PARTIALLY_CONFIRMED_FAIL_CLOSED` and `liveInteroperability = NOT PROVEN`. In `contracts/compliance-core/core-invocation-contract.json`.
2. **Version-axis separation.** Added `versionCompatibility.versionAxes` distinguishing `hubWireVersion` / `coreApiVersion` / `schemaVersion` so the three are never conflated.
3. **`reviewedAgainst` provenance.** Recorded hub main `7b07b89…`, convergence candidate `356822c8…`, core main `71221103…`, core pinned registry `c7ac04b2…`, core rebaseline `2c8574d0…` in the Core contract.
4. **AI Hub #10 connector contract reconciliation.** Replaced the previous `contractDiscrepancy` block in `contracts/ai-hub/ai-hub-connector-contract.json` with `status: OPEN_PENDING_FORMAL_AGREEMENT`, `aiHubMain: 3fe0944594533685d1bd1786d42f076ae86d67d3`, `hubGovernedIngress` (POST `/v1/dispatch`, 202, strict `SignedReceipt`, `x-arma-trace-id` / `x-arma-job-id` / `x-arma-receipt-status`, fail-closed), `hubOperationsMonitoringRoutes` (4 routes, `isGovernedInvocationEndpoint: false`), `candidateSurfaces` (3 surfaces: `/v1/dispatch` server, `/v1/operations` AI Hub client, `/v1/service-requests` proposed), `formalAgreementRequest` (to AI Hub PM, status `REQUESTED_NOT_YET_CONFIRMED`), `resolutionRule`, `hubBehaviourUntilResolved: FAIL_CLOSED`, and `whatThisLaneDidNotDo`.
5. **AI Hub reconciliation narrative.** Updated `docs/integration/AI-HUB-RECONCILIATION.md` to describe `/v1/dispatch` governed ingress, distinguish `/v1/operations/*` as a monitoring surface, describe the AI Hub's existing connector, and add a formal-agreement section and blocked-dependency section.
6. **Consolidated contract-confirmation report.** Created `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` (391 lines, 14 sections) covering SHAs, evidence classification, Core #46, AI Hub #10, service identities, authentication, credentials, operation scopes, receipt verification, version compatibility, remaining blockers, cross-chat dependencies, explicit non-actions, and files changed.
7. **Error-alias reconciliation (prior commit `5a214d5`).** Added `contracts/governed-product/hub-api-error-alias.json` (30 aliases), `packages/governed-product-client/src/denial-map.ts` updates, and `tests/integration/hub-api-error-alias.test.ts`.
8. **PR #8 reporting.** Posted the closeout report to PR #8 (issuecomment-7971370348) and recorded the exact head and CI run.
9. **Checkpoint verification.** Re-verified remote head, PR state, CI, divergence from PR #10, cross-repo access, and re-ran the full validation pipeline at `45db872` (see §9).

---

## 3. Partially completed tasks

| Task | State | What remains |
| --- | --- | --- |
| AI Hub `/v1/dispatch` formal agreement | **REQUESTED_NOT_YET_CONFIRMED** | AI Hub PM has not formally confirmed `/v1/dispatch` as the single admission surface, nor supplied `serviceIdentityId` / `productId` / `action` names / `apiVersion` / receipt issuer-key-rotation / raw-bytes-vs-canonical-JSON / completion-reporting semantics. API Hub behaviour remains fail-closed until resolved. |
| Compliance Core #46 invocation binding | **PARTIALLY_CONFIRMED_FAIL_CLOSED** | Core names `service.invokeComplianceService` but publishes no approved HTTP URL; 4 CORE-46 blockers remain open. Live interoperability NOT PROVEN. |
| AI Hub main SHA in the contract | **STALE BY 1 COMMIT** | Contract records `aiHubMain: 3fe09445…`; AI Hub main is now `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` (`3fe09445` is an ancestor, 1 ahead / 0 behind). Not corrected in this checkpoint because no new development was authorized. |

---

## 4. Outstanding tasks

1. Reconcile the exact deltas between PR #8 `45db872` and PR #10 `e9f5cc3f` with Chat 1/2 under the existing closeout (PM instruction, comment 8001810695: "review exact deltas with Chat 1/2 under existing closeout, no blind wholesale merge"). **Not started — requires PM coordination.**
2. Obtain formal AI Hub agreement on `/v1/dispatch` and reconcile `/v1/operations` and `/v1/service-requests` consumer assumptions.
3. Refresh `aiHubMain` to `ecec63b3…` once a new development batch is authorized.
4. Compliance Core #46: obtain the approved HTTP invocation URL and close the 4 blockers.
5. Commercial infrastructure: joint entitlement contract proposal (see §20) — **not authorized**, not started.
6. Bundle 2 regulatory intelligence: scoped implementation — **not authorized**, not started (see §21).

---

## 5. Files created / changed

### This checkpoint
No source files changed. One documentation artifact added (this report).

### Closeout commit `45db872`
| File | Change |
| --- | --- |
| `contracts/compliance-core/core-invocation-contract.json` | Modified (newestCoreAuthority, versionAxes, reviewedAgainst, confirmationStatus) |
| `contracts/ai-hub/ai-hub-connector-contract.json` | Modified (governed ingress, monitoring routes, candidate surfaces, formal agreement request) |
| `docs/integration/AI-HUB-RECONCILIATION.md` | Modified |
| `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` | Added (391 lines) |

### Prior convergence commit `5a214d5`
| File | Change |
| --- | --- |
| `contracts/governed-product/hub-api-error-alias.json` | Added (30 aliases) |
| `packages/governed-product-client/src/denial-map.ts` | Modified |
| `packages/governed-product-client/src/http-transport.ts` | Modified |
| `tests/integration/hub-api-error-alias.test.ts` | Added |
| `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` | Modified |
| `docs/integration/PHASE9-CONVERGENCE-HANDOFF-PR8-TO-PR10.md` | Added |

### Whole branch vs `main`
102 files changed, 17,006 insertions(+), 2 deletions(-) — the governed-product client SDK, conformance suite, reference adapters, Core/AI Hub contracts, integration docs, and tests.

---

## 6. Bugs discovered

No new product defects were discovered in this checkpoint. Recorded findings that affect correctness of the integration contracts:

1. **Customer attribution is optional in cost/usage records.** `packages/contracts/src/cost.ts` declares `tenantId` and `customerRef` as `.optional()` (lines 85–86, 263–264). Matches the PM's finding in comment 8001810695: customer attribution must be trusted-derived and fail closed where commercial scope is mandatory. **Not repaired** (out of authorized scope).
2. **AI Hub main advanced past the recorded SHA.** `3fe09445…` → `ecec63b3…` (1 ahead). The contract's `aiHubMain` is now one commit behind.
3. **My closeout commit is not in PR #10.** `45db872` is not an ancestor of PR #10 head `e9f5cc3f`; PR #10 carries the earlier `5a214d5` versions of the three modified files and lacks `PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md`. Confirmed independently and consistent with PM comment 8001810695.

---

## 7. Bugs repaired

None in this checkpoint (no code changes authorized). Previously repaired in this lane (for the record): alias-map test failures for `CREDENTIAL_EXPIRED` / `CREDENTIAL_REVOKED` (canonical, not aliased) and `ROLLOUT_BLOCKED` → `INTEGRATION_INACTIVE` (HELD); stale `origin/phase9/final-api-hub-convergence` ref corrected by fetching PR #10 head directly.

---

## 8. Outstanding P0 / P1 / P2 defects

| Severity | Defect | Owner |
| --- | --- | --- |
| P0 | AI Hub `/v1/dispatch` formal agreement unconfirmed — AI Hub connector still points at `/v1/operations` (Bearer + `x-correlation-id`); `delivery.ts` defaults to `/v1/service-requests` and `/v1/connectors/health`. Governed ingress remains fail-closed. | AI Hub PM + API Hub PM |
| P0 | Compliance Core #46: no approved HTTP invocation URL published; 4 blockers open. | Compliance Core PM |
| P0 | Closeout artifacts in PR #8 `45db872` are not incorporated in PR #10 `e9f5cc3f` — convergence divergence. | Chat 1 / Chat 2 / PM |
| P1 | `tenantId` / `customerRef` optional in cost/usage records — commercial attribution not fail-closed. | Commercial infra workstream (not authorized) |
| P1 | `aiHubMain` recorded as `3fe09445` but actual is `ecec63b3`. | Chat 2 (next authorized batch) |
| P2 | No live deployment verification for any integration surface. | All lanes |

---

## 9. Test results and exact commands

**Environment:** Node `v24.21.0` (`/opt/node24/bin`), pnpm `10.34.5`, vitest 4.1.12, TypeScript 5.9.3.

**Command executed at head `45db872`:**

```bash
export PATH=/opt/node24/bin:$PATH
cd /workspace/repo
pnpm validate
```

`pnpm validate` = `format:check && lint && typecheck && convex:guardrails && test && build && secret:scan && deps:check`.

**Result:** `EXIT=0`.

| Stage | Result |
| --- | --- |
| `format:check` (prettier) | passed |
| `lint` (eslint) | passed |
| `typecheck` (turbo) | passed |
| `convex:guardrails` | "All Convex guardrails satisfied." |
| `test` (vitest run) | **31 test files passed (31), 457 tests passed (457), 0 failed, 0 skipped** |
| `build` (turbo) | **19 successful, 19 total** (full turbo cache) |
| `secret:scan` | clean — 353 tracked files scanned |
| `deps:check` | clean — 19 workspace packages |

Exact-head CI: run `51194537983` **success** (`Verify (Node 24 / pnpm)`), verified via GitHub API check-runs for `45db872`.

---

## 10. Security scan results

- `pnpm secret:scan` → `secret-scan: clean (353 tracked files scanned)`. No credential values are present in the repository or in this report.
- No new secrets introduced. `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json` declares `credentialReference.secretMaterial: false`.
- Credential handling remains fail-closed: `resolveGovernedSecret` returns `401 CREDENTIAL_UNKNOWN` for unknown identities; credential values are never logged or reported.

---

## 11. Dependency audit results

- `pnpm deps:check` → `dependency-check: clean (19 workspace packages)`.
- No new dependencies added in this checkpoint. No paid upgrades, no new packages, no spending.
- Note: AI Hub main `ecec63b3` is a dependabot security remediation commit; that is AI Hub's repository, not this one.

---

## 12. Build and typecheck results

- `pnpm build` → 19/19 packages successful.
- `pnpm typecheck` → passed across the workspace.
- No build or type errors at `45db872`.

---

## 13. Exact commit SHAs

| Ref | SHA |
| --- | --- |
| `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` |
| PR #8 / my branch head | `45db87237f415241bfa39fb809824047cb3f572c` |
| Prior convergence commit | `5a214d51cf403a3f7e89be62b318c20e63572ee5` |
| Prior delivery report commit | `04f592b8c672602964785952969…` |
| PR #10 head (convergence) | `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` |
| Compliance Core main (recorded) | `71221103e6005f6d6090ebec9efbcfd4cb9b1b3f` |
| AI Hub main (recorded in contract) | `3fe0944594533685d1bd1786d42f076ae86d67d3` |
| AI Hub main (actual, verified) | `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` |

---

## 14. Live vs mocked verification

| Surface | Verification level |
| --- | --- |
| Governed product client SDK, conformance suite, reference adapters | **Code-level + local test execution** (457 tests pass). Not live-verified. |
| Hub `/v1/dispatch` ingress | **Code-level + local test execution**. No live deployment verification. |
| Hub → Compliance Core invocation | **Contract-level only**; Core HTTP URL not published. Live interoperability NOT PROVEN. |
| AI Hub → Hub connector | **Code-level inspection of AI Hub repo** (`connectors/api-hub/src/index.ts` posts to `/v1/operations` with Bearer + `x-correlation-id`). Not live-verified. |
| Convex ARMA / arma-api-hub / merry-mockingbird-631 | Approved development deployment. **No live deployment performed in this checkpoint.** Last deployment ~3 months before 2026-12-22; `productionDeployed: false`. |
| Local test execution | Permitted and performed. **Not represented as live deployment verification.** |

---

## 15. Remaining engineering hours (estimates)

| Item | Estimate | Class |
| --- | --- | --- |
| AI Hub `/v1/dispatch` formal-agreement reconciliation + contract refresh | 6–12 h | Estimated |
| Compliance Core #46 HTTP binding + blocker closure | 8–16 h | Estimated |
| PR #8 → PR #10 delta reconciliation (3 files + 1 doc) | 2–4 h | Estimated |
| Commercial entitlement contract proposal (joint, not authorized) | 16–24 h | Estimated |
| Bundle 2 scoped implementation (not authorized) | 114–204 h (PM planning range) | Reported by PM |

---

## 16. Estimated completion percentage (with evidence)

| Dimension | Estimate | Supporting evidence |
| --- | --- | --- |
| Chat 2 authorized assignment (contract confirmation) | **~95%** | Core contract, AI Hub contract, reconciliation doc and consolidated report delivered and validated; remaining 5% is the PR #10 delta reconciliation and `aiHubMain` refresh. |
| Chat 2 lane overall (SDK + contracts + conformance) | **~90% code-level** | 102 files, 17,006 insertions, 457 tests passing, 19/19 builds. |
| Live interoperability verification | **0%** | No live deployment; Core HTTP URL unpublished; AI Hub agreement unconfirmed. |
| Internal production readiness | **~55%** (estimated) | Strong code-level coverage and fail-closed posture; no live verification, open P0 contract blockers. |
| Commercial readiness | **~15%** (estimated) | Reusable cost/observability/outbox primitives exist; entitlement authority, atomic quota lifecycle, customer attribution enforcement and pricing versioning are not implemented. |
| Actual live integration readiness | **0%** | Nothing live-verified. |

---

## 17. Final convergence reconciliation against PR #10 `e9f5cc3f`

### Unique work not yet incorporated into PR #10
`45db872` is **not** an ancestor of `e9f5cc3f`. Three files differ and one document is missing:

| File | Delta (PR #10 → my head) | In PR #10? |
| --- | --- | --- |
| `contracts/compliance-core/core-invocation-contract.json` | 33 insertions / 3 deletions | Yes, but at the older `5a214d5` version |
| `contracts/ai-hub/ai-hub-connector-contract.json` | 62 insertions / 12 deletions | Yes, but at the older `5a214d5` version |
| `docs/integration/AI-HUB-RECONCILIATION.md` | 51 insertions / 11 deletions | Yes, but at the older `5a214d5` version |
| `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` | 391 insertions / 0 deletions | **No — missing** |

### Duplicate / superseded implementation
None identified for my lane. PR #10 contains the earlier `5a214d5` versions of the three files, which are superseded (not duplicated) by `45db872`.

### Shared-file conflicts
None reported by GitHub (`mergeable: true`). My branch is 20 ahead / 30 behind PR #10 head. PR #10 contains substantial additional work (durable denial audit, genuine Convex bindings, Chat 5/6 reconciliation) that my branch does not have.

### Contract incompatibilities
- `aiHubMain` recorded as `3fe09445…`; actual AI Hub main is `ecec63b3…` (1 commit ahead).
- No other contract incompatibilities identified between `45db872` and `e9f5cc3f`.

### Missing regression tests
None identified for my lane's changes. `tests/integration/hub-api-error-alias.test.ts` covers the alias map; contract tests cover the Core and AI Hub contracts.

### Documentation differences
`PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` is the only documentation artifact absent from PR #10. `AI-HUB-RECONCILIATION.md` differs by 51/11 lines.

### Branches / PRs eligible for future cleanup (no action taken — requires PM authorization)
Open PRs observed: #20 (head `d34f4894`, base `phase9/final-api-hub-convergence`, CONFLICTING), #19 (`ed2175d4`, main, MERGEABLE), #18 (`217b2a3f`, main, MERGEABLE), #15 (`3774ebf3`, CONFLICTING), #13 (`e4eb09b5`, MERGEABLE), #12 (`d5cc9c98`, main, MERGEABLE), #10 (`e9f5cc3f`), #9 (`b1e3385e`, CONFLICTING), #8 (`45db8723`), #7 (`4ac26e04`).
**No branch was deleted and no PR was closed.** PM authorization required.

---

## 18. Cross-repository access verification (exact results)

The FSTS owner authorized cross-repository access. Access was tested through the connected GitHub API integration (`gh`, authenticated as `superninja-app[bot]`).

| Repository | Operation | Result |
| --- | --- | --- |
| `thefsts/arma-api-hub` | `gh api repos/thefsts/arma-api-hub` | **Accessible** |
| `thefsts/fsts-ai-hub` | `gh api repos/thefsts/fsts-ai-hub` | **Accessible** (default branch `main`, pushed 2026-12-22T22:56:05Z) |
| `thefsts/FSTS-COMPLIANCE-CORE` | `gh api repos/thefsts/FSTS-COMPLIANCE-CORE` | **HTTP 404 "Not Found"** |
| `thefsts/regivanta` | `gh api repos/thefsts/regivanta` | **HTTP 404 "Not Found"** |
| `thefsts/qualivanta` | `gh api repos/thefsts/qualivanta` | **HTTP 404 "Not Found"** |
| `gh api user/repos` | list repositories | **HTTP 403 "Resource not accessible by integration"** |
| `gh api orgs/thefsts/repos` | list org repositories | **HTTP 404 "Not Found"** |

Alternate name variants tried and also 404: `fsts-compliance-core`, `compliance-core`, `arma-compliance-core`, `fsts-core`, `fsts-regivanta`, `fsts-qualivanta`.

**Conclusion:** AI Hub is now directly readable and was verified. Compliance Core, REGIVANTA and QUALIVANTA repositories are not reachable through the current integration token; their status is reported from PM comments and contract artifacts only.

### AI Hub facts independently verified from the repository
- AI Hub main: `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` ("fix(deps): remediate security advisories on security/dependabot-remediation-dec2026 (#13)", 2026-12-21T15:28:43Z).
- `connectors/api-hub/src/index.ts`: `ApiHubConnector.invoke()` posts to `/v1/operations` with `content-type: application/json`, `authorization: Bearer ${token}`, `x-correlation-id`; validates with `ApiHubOperationRequestSchema` / `ApiHubOperationResponseSchema` from `@fsts/contracts`.
- `connectors/api-hub/src/delivery.ts`: defaults to `/v1/service-requests` and `/v1/connectors/health`; `serviceId = fsts-ai-hub`, `destination = fsts-api-hub`, trusted receipt issuers `["fsts-api-hub"]`; `API_HUB_OUTBOUND_DELIVERY_DISABLED` default `true`.
- `docs/integrations/API-HUB-GOVERNED-INGRESS-AND-RECEIPT.md` exists on branch `phase2/chat4-hub-integrations` (commit `3121201`, CI run `51184836587` success, 466 tests / 34 files). It documents `POST /v1/dispatch` as admission-only and lists the open questions (authoritative surface, `serviceIdentityId` / `productId` / `action` names / `apiVersion`, receipt issuer-key-rotation, raw bytes vs canonical JSON, completion reporting).

---

## 19. Cross-system interoperability status

| System | Authoritative contract | Version | Repository path | Service identity | Status | Remaining blockers |
| --- | --- | --- | --- | --- | --- | --- |
| **FSTS Compliance Core** | `contracts/compliance-core/core-invocation-contract.json` (FSTS-ARMA-API-HUB-CORE-INVOCATION) | contractVersion 1.0.0, supportedApiVersions `["v1"]` | `thefsts/FSTS-COMPLIANCE-CORE` (not accessible via integration; recorded from PM/contract) | Core principal bound separately from originating identity | **PARTIALLY_CONFIRMED_FAIL_CLOSED** | No approved HTTP invocation URL; 4 CORE-46 blockers; 7 unroutable operations; live interoperability NOT PROVEN |
| **FSTS AI Hub** | `contracts/ai-hub/ai-hub-connector-contract.json` | OPEN_PENDING_FORMAL_AGREEMENT | `thefsts/fsts-ai-hub` (accessible, main `ecec63b3`) | `fsts-ai-hub` (from `delivery.ts`) | **UNCONFIRMED — FAIL_CLOSED** | Formal agreement on `/v1/dispatch`; reconcile `/v1/operations` and `/v1/service-requests`; identity/action/apiVersion mapping; receipt issuer/key rotation; body encoding; completion semantics |
| **QUALIVANTA** | `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json` | manifest schema (governed-product) | `thefsts/qualivanta` (404, not accessible) | `svc-qualivanta-development`, productId `qualivanta-development`, environment `DEVELOPMENT` only | **Development identity defined; not live-verified** | Repository not accessible; credential reference (`hub-keyid`, `ROTATE_ON_COMPROMISE`, `secretMaterial: false`) not provisioned/verified live |
| **REGIVANTA** | `docs/integrations/REGIVANTA-RECEIVING-CONTRACT.md` v2.0.0 (per PM comment 7976039124, on PR #10 head `e9f5cc3f`, blob `171e728cb24f6b80ef4117b5f5017ba66ed3cd67`); `regivanta.compliance-core-exchange.v1` wire status `PENDING_COMPLIANCE_CORE_PM_SPEC` | v2.0.0 | `thefsts/regivanta` (404, not accessible) | — | **Contract handoff acknowledged; not live-verified** | `regivanta.compliance-core-exchange.v1` pending Core PM spec; repository not accessible; **QUALIVANTA–REGIVANTA Assurance Bridge V1 (`fts-assurance-bridge/v1`) preserved** |

**Preservation confirmation:** the QUALIVANTA–REGIVANTA Assurance Bridge V1 (`fts-assurance-bridge/v1`) is preserved and was not modified in this checkpoint.

---

## 20. Commercial infrastructure preparation review

Reviewed against the owner-approved commercial infrastructure directive. **No code changes were made; live billing remains disabled; no separate billing engine was created.**

### Existing reusable capabilities (verified in repository)
| Capability | Location | Status |
| --- | --- | --- |
| Cost event envelopes, currency (ISO-4217), integer minor units, pricing source | `packages/contracts/src/cost.ts` (308 lines) | Implemented |
| `apiHub.quotaThresholdReached` event schema | `packages/contracts/src/cost.ts` line 142 | Implemented |
| Rate-limit windows, quota allocations, budgets, spending limits | `convex/costControls.ts` | Implemented (code-level) |
| Cost events, optimization, vendor records | `convex/costEvents.ts`, `convex/costOptimization.ts`, `convex/costVendors.ts` | Implemented (code-level) |
| Durable outbox / bounded retry | `packages/observability/src/outbox.ts`, `convex/observability.ts`, `apps/worker/src/retry.ts` (HELD / AMBIGUOUS / TERMINAL / CLEAN_RETRYABLE) | Implemented (code-level) |
| Signed export contracts | `packages/contracts/src/cost.ts` `costExportEnvelopeSchema` | Implemented (code-level) |
| Durable receipts / governance | Hub `/v1/dispatch` acceptance receipts, durable idempotency | Implemented (code-level) |
| Service identity / tenant / customer-scoped observations | `contracts/governed-product/`, Hub ingress | Implemented (code-level) |

### Gaps (verified)
| Capability | State | Evidence |
| --- | --- | --- |
| Customer-specific API metering | **Gap** | `tenantId` and `customerRef` are `.optional()` in `cost.ts` (lines 85–86, 263–264) — attribution is not fail-closed |
| Subscription entitlements | **Gap** | No entitlement contract in repository; shared authority/version/issuer not agreed |
| Product and tenant attribution | **Partial** | Fields exist but optional; trusted derivation not enforced |
| Request allowances | **Gap** | No allowance model |
| Quotas and concurrency | **Partial** | `quotaAllocations` exists in `convex/costControls.ts`; reserve/commit/release/reconcile lifecycle and concurrency enforcement not verified |
| Rate limits | **Partial** | `rateLimitWindows` exists; provider-billable attempts vs customer entitlement consumption not separated |
| Credential isolation | **Partial** | `resolveGovernedSecret` fail-closed; per-customer credential isolation not implemented |
| Pricing version history | **Gap** | No pricing version registry |
| Duplicate usage/charge prevention | **Partial** | Durable idempotency boundary on `/v1/dispatch`; canonical usage IDs not implemented |
| Durable receipts | **Implemented (code-level)** | `SignedReceipt`, `verifySignedReceipt` |
| Financial reconciliation | **Gap** | REGIVANTA owns reconciliation; API Hub-side export exists but reconciliation is not implemented |
| REGIVANTA Cost Guard | **Gap** | Not implemented on API Hub side |

### Boundary confirmation
- The API Hub owns **external API and transport expense observations only**.
- AI Hub owns AI execution cost.
- REGIVANTA reconciles actual expenses once; allocations are separate.
- **No competing Stripe/billing/financial system was created.**
- **Live billing remains disabled.**
- **80% gross margin is a planning target only** — no profitability or capacity claim is made.
- Shared entitlement authority/version/issuer is **not yet agreed**; a jointly signed contract with QUALIVANTA / REGIVANTA / Master PM is required (customer, subscription, product, tenant, env, tier, add-on, allowances, effective/expiry, version, provisioning, revocation, durable replay/order handling, activation/revocation, partial-failure recovery).

---

## 21. Bundle 2 regulatory intelligence

### Existing capabilities in this repository
- **Governance transport:** API Hub provides governed collection/transport via `/v1/dispatch` and the governed-product client. No regulatory-source connector exists in this repository at `45db872`.
- **Core regulatory operation vocabulary:** `packages/compliance-core-client/src/index.ts` references `legal-regulatory-governance` (line 52) and `legal-regulatory-change-transport` (line 219); the Core registry contains 26 operations (19 routable / 7 unroutable).
- **No adapters** for Open States, LegiScan, EUR-Lex, Data.gov or NVD exist in this repository.

### Role preservation (per directive)
- API Hub = governed collection/transport.
- Compliance Core = regulatory authority.
- AI Hub = governed advisory analysis.
- QUALIVANTA = independent verification.
- REGIVANTA = monitoring/financial governance.

### Owner-reported configuration (per PM comment 7975380940)
`DATA_GOV_API_KEY`, `NVD_API_KEY`, `OPENSTATES_API_KEY` are **reported by the owner as saved in Convex**. **Deployment, reader binding and connectivity were NOT verified.** No credential values are reported here.

### Constraints
- Open States must use **API v3** only.
- **LegiScan** and **EUR-Lex** remain **disabled pending approval** (LegiScan application pending; EUR-Lex registration pending).
- No code changes were made on the candidate for Bundle 2; inventory returned before scoped implementation approval (PM planning range 114–204 engineering hours).

---

## 22. Approved infrastructure confirmation

| Requirement | Confirmation |
| --- | --- |
| Convex → ARMA → arma-api-hub → merry-mockingbird-631 | Confirmed as the approved development environment. No separate hosted sandbox created. |
| Replacement database | None created. |
| Unauthorized infrastructure | None created. |
| Unnecessary recurring costs | None incurred. No spending, no paid upgrades. |
| Development / production isolation | Preserved; `productionDeployed: false`. |
| Live deployment | **Not performed.** Local test execution was performed and is not represented as live deployment verification. |

---

## 23. Owner / admin requirements

- **Curtis Weems — FSTS_OWNER** and **Justin Thomas — FSTS_SUPER_ADMIN** are preserved as the approved human roles.
- Prior QA-only restriction for the designated super admin is superseded (per PM comment 7966335307).
- **Authorization approval is separate from provisioning, authentication and MFA verification.** Provisioning, authentication and MFA verification were **not** performed or verified in this checkpoint. Headless governance remains intact.

---

## 24. Required final report

| Field | Value |
| --- | --- |
| **Development completion percentage** | ~95% of the Chat 2 authorized assignment; ~90% of the lane overall (code-level). Live verification 0%. |
| **Internal production readiness** | ~55% (estimated). Fail-closed posture and 457 passing tests; no live verification; open P0 contract blockers. |
| **Commercial readiness** | ~15% (estimated). Reusable cost/observability/outbox primitives exist; entitlement authority, fail-closed customer attribution, atomic quota lifecycle, pricing versioning and reconciliation are not implemented. |
| **Actual live integration readiness** | 0%. Nothing live-verified. |
| **Remaining blockers** | (1) AI Hub `/v1/dispatch` formal agreement unconfirmed; (2) Compliance Core #46 HTTP URL unpublished, 4 blockers open; (3) PR #8 `45db872` deltas not incorporated in PR #10 `e9f5cc3f`; (4) `aiHubMain` stale by 1 commit; (5) no live verification. |
| **Remaining engineering hours** | 6–12 h AI Hub agreement; 8–16 h Core #46 binding; 2–4 h PR #10 delta reconciliation; 16–24 h commercial entitlement proposal (not authorized); 114–204 h Bundle 2 (not authorized). All estimates. |
| **Owner configuration requirements** | Verify Convex deployment/reader binding and connectivity for `DATA_GOV_API_KEY`, `NVD_API_KEY`, `OPENSTATES_API_KEY`; approve LegiScan and EUR-Lex; confirm entitlement authority ownership; confirm human-role provisioning and MFA verification separately from authorization. |
| **Recommended next assignment** | (a) Reconcile PR #8 `45db872` deltas into PR #10 under existing closeout (no blind merge); (b) obtain AI Hub formal `/v1/dispatch` agreement and refresh `aiHubMain` to `ecec63b3`; (c) obtain Compliance Core #46 approved HTTP invocation URL. Do not start commercial or Bundle 2 implementation until the entitlement contract and scoped approval exist. |
| **GO / NO-GO recommendation** | **NO-GO** for production deployment, live billing, and enterprise certification. **GO** to proceed with the PR #10 delta reconciliation and the two contract-closure items above. |

---

## 25. Evidence classification legend

| Class | Meaning |
| --- | --- |
| **Independently verified** | Confirmed directly via GitHub API, `git`, or command output at the exact SHA. |
| **Code-level** | Confirmed by reading repository source or running local tests/builds. |
| **Mocked** | Exercised against test doubles, not live services. |
| **Reported** | Stated by PM comments or other lanes; not independently verified. |
| **Estimated** | Engineering judgment; not measured. |
| **Unverified** | Not confirmed by any of the above. |

---

## 26. What this checkpoint did NOT do

- No new development assignment was started.
- No code changes were made.
- No merge to `main`, no force-push, no history rewrite, no branch deletion, no PR closure.
- No deployment, no live traffic, no new hosted sandbox, no replacement database.
- No spending, no paid upgrades, no live billing, no competing billing platform.
- No secret values were printed, logged or reported.
- No fabricated verification or certification.
