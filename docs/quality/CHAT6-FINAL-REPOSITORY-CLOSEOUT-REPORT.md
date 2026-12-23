# CHAT 6 — Final Repair and Repository Cleanup
## P0 — Final Repository Health and Regression Closeout

**Convergence candidate under review:** `phase9/final-api-hub-convergence` @ `356822c8b81d073ec01d30f400fddd20cea48dd9` (PR #10, base `main`)
**PM-verified main:** `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Exact-head CI on the candidate:** run `51180183813` — **SUCCESS**
**Author:** Chat 6 (system reliability and code repair lane)
**Actions taken in this session:** verification and reporting only. **No PR was closed, no branch was deleted, no new branch was created, nothing was pushed, and no deployment was performed.**

---

## 1. Integrated implementation vs PR #19 and PR #20

The eleven-defect repair assignment was **not** restarted. The convergence candidate was compared file-by-file against both repair branches.

### Method

For each of the 14 source files touched by the eleven defects, the convergence head was diffed against PR #20 head (`ec4603bc46696d4fd7370cbc1398062c0695f902`) and the non-comment ("logic") diff lines were isolated, so that comment relabelling could not be mistaken for a behavioural change. The regression suite `tests/regression/chat6-repairs.test.ts` was also compared and executed.

### Result: all eleven repairs are present and none is weakened

| Defect | Convergence file(s) | Logic-diff lines vs PR #20 | Finding |
| --- | --- | --- | --- |
| DEF-001 credential expiry | `packages/auth/src/index.ts` | 0 | Identical logic; only the `DEF-001` comment label was removed |
| DEF-002 service binding | `packages/policy/src/admission.ts` | 0 | Identical logic; `CREDENTIAL_SERVICE_MISMATCH` and `SIGNATURE_KEY_MISMATCH` both intact |
| DEF-003 tenant scope | `packages/policy/src/index.ts` | 9 | Dead inner `REGULATED && !request.tenant.tenantId` branch removed; outer `tenantScoped \|\| REGULATED → TENANT_REQUIRED` intact. Safe because `tenantId` is a non-empty `opaqueIdSchema`, so the inner check was unreachable |
| DEF-004 handler exception | `apps/worker/src/processor.ts` | 9 | Catch still maps to `AMBIGUOUS` → `HELD_FOR_REVIEW` (quarantined, never blind-retried, never lost); reason now carries the error message |
| DEF-005 retry/reservation | `apps/worker/src/queue.ts`, `processor.ts` | 31 | **Stronger** design: `releaseReservation?()` added to the `Queue` interface, `reserve` skips in-flight job ids, `enqueue` replaces any ready entry with the same id, `reschedule` replaces the ready entry. Only one `enqueue` caller exists (the processor fallback), and it releases before re-enqueueing |
| DEF-006 worker loop | `apps/worker/src/loop.ts`, `main.ts` | 54 | Rewritten state machine (`stopping`/`stopped`, required `onTickError`, draining `stop()`, single `onStop`, `isRunning()`); `main.ts` starts the loop before installing signal handlers |
| DEF-007 boolean env | `packages/config/src/index.ts` | 0 | Identical logic; `booleanFlag(true)` fail-closed default intact |
| DEF-008 replay + key binding | `apps/api/src/app.ts`, `apps/api/src/replay.ts` | 18 + 44 | **Stronger**: new bounded `InMemoryReplayGuard` (default 10,000 entries, window from `NONCE_VALIDITY_WINDOW_MS`); `BuildAppOptions.replayGuard` replaces `nonceRepository`; `/v1/validate` consumes the nonce after signature verification; `/v1/dispatch` deliberately retains its durable idempotency boundary (documented in-code: a legitimate retry reuses request identity); `NONCE_REPLAYED → REPLAY_DENIED` |
| DEF-009 bounded registries | `packages/database/src/index.ts` | 0 | Identical logic; TTL + `maxEntries` caps intact |
| DEF-010 graceful shutdown | `apps/api/src/lifecycle.ts`, `server.ts` | 15 + 11 | `Closable.close(): Promise<unknown>`; listen before registering handlers; `onError` sets `process.exitCode = 1` |
| DEF-011 startup metadata | `packages/observability/src/index.ts` | 0 | Identical logic; `environment` and `outboundDeliveryDisabled` still in `SAFE_METADATA_KEYS` |

**Regression suite:** `tests/regression/chat6-repairs.test.ts` is present on the convergence head with **26 tests** covering every defect (DEF-001 ×4, DEF-002 ×1, DEF-003 ×3, DEF-004 ×1, DEF-005 ×2, DEF-006 ×3, DEF-007 ×3, DEF-008 ×3, DEF-009 ×3, DEF-010 ×2, DEF-011 ×1). Executed in this session: **26/26 passed**. Relative to PR #20 the suite gained `bounds the in-process replay guard` and dropped the interim `treats a greater attempt … as a retry transition` test, which existed only to compensate for the older queue design and is superseded by the `releaseReservation` fix.

**Conclusion for item 1:** no repair from PR #19 or PR #20 was omitted or weakened. Six of the eleven are textually identical in logic, and the remaining five were re-implemented in an equivalent or stronger form.

---

## 2. Historical error root causes

Every failed CI run in the repository's history was inspected (5 failures out of the last 60 runs). **All five are resolved or explained; none is an open code defect.**

| Run | Branch / SHA | Failed step | Root cause | Status |
| --- | --- | --- | --- | --- |
| `51176774317` | `phase8/qa-certification` @ `80120c928d` | Format check | `tests/certification/final-candidate-verification.test.ts` was not Prettier-formatted | **Resolved.** Subsequent commits on the same branch (`138f5437`, `6d68304f`, `d5cc9c98`) all pass. On the convergence head `npx prettier --check` on that file reports "All matched files use Prettier code style" |
| `50565018720` | `phase9/api-hub-production-operations` @ `e8fe7eb469` | Secret scan | Literal `const OPERATOR_TOKEN = 'test-operator-token-value'` in `tests/e2e/operations-api.test.ts:21` tripped the generic bearer-assignment rule | **Resolved.** The fixture is now assembled at runtime (`['test','operator','token','value'].join('-')`); branch head `b1e3385eb7` has a green run (`50571970584`) and the convergence head scans clean |
| `41912839246` | `phase9/chat3-governed-product-implementation` @ `a12f1820e1` | Secret scan | Three findings: `packages/governed-product-adapters/src/adapters.test.ts:39` (bearer assignment), `packages/governed-product-conformance/src/areas.ts:314` (literal `-----BEGIN PRIVATE KEY-----`), `packages/governed-product-conformance/src/harness.ts:49` (bearer assignment) | **Resolved.** Fixtures now carry explicit `test-only` markers, and the PEM header is assembled at runtime (`['-----BEGIN','PRIVATE KEY-----abc'].join(' ')`). `node scripts/secret-scan.mjs` on the convergence head: **clean, 475 tracked files** |
| `41865136483` | `phase9/chat3-integration-factory-design` @ `4ac26e0477` | *(no step failed)* | Job ran 2026-11-04T16:13:41Z → 16:13:43Z (**~2 s**) with **zero steps executed** — a GitHub Actions runner/job-startup failure, not a code failure. Logs have since expired | **Explained, not a code defect.** This is why PR #7 still shows `UNSTABLE` at its head. Its content is fully superseded (see §5), so no rerun is needed |
| `41840904900` | `phase9/chat3-integration-factory-design` @ `7419bb7a71` | *(no step failed)* | Same signature: 2-second job, zero steps, same branch, earlier commit | **Explained, not a code defect** |

**Historical failures are closed out.** The only branch without a green CI run at its head is PR #7, and its blocker is infrastructure, not code — and its content is byte-identical to the convergence head.

---

## 3. Complete gate verification on the convergence head

Executed in a clean detached worktree at `356822c8b81d073ec01d30f400fddd20cea48dd9` with Node 24.21.0 / pnpm 10.34.5 and `pnpm install --frozen-lockfile` (clean; only the standard esbuild build-script notice).

| Gate | Result |
| --- | --- |
| `pnpm validate` (format:check → lint → typecheck → convex:guardrails → test → build → secret:scan → deps:check) | **EXIT 0 (green)** |
| Build | 19/19 workspace tasks successful |
| Test suite | **77 files passed, 1 skipped** (`live-development-e2e.test.ts`, gated on authorization); **1453 tests passed, 4 skipped, 0 failed** |
| Chat 6 regression suite | 26/26 passed |
| Secret scan | clean — 475 tracked files |
| Dependency check | clean — 19 workspace packages |
| `pnpm audit` | **0 advisories at any severity** (high, moderate, low all zero) |
| SBOM | 301 third-party + 19 first-party = 320 components (CycloneDX 1.5) |
| Dependency specifications | every spec is a registry semver range or `workspace:` (34 workspace links); no `file:`, `link:`, `git+`, or `http(s)` specs |
| Unused-dependency heuristic | no declared dependency flagged as unimported in any workspace package |
| Exact-head CI | run `51180183813` — **SUCCESS** |

The convergence candidate is **green on every build, dependency, security and regression gate**.

---

## 4. Final branch and PR disposition register

Repository inventory: **19 remote branches** (including `main`), **20 PRs** (#1–#5, #17 merged; #16 closed; 11 open).

### 4.1 PR disposition

| PR | Branch | Head | Base | State | CI @ head | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| #10 | `phase9/final-api-hub-convergence` | `356822c8b8` | main | OPEN draft, MERGEABLE/CLEAN | **success** `51180183813` | **ACTIVE — the single convergence candidate** |
| #20 | `repair/chat6-convergence-reconciliation` | `ec4603bc46` | convergence | OPEN draft, **CONFLICTING** | success `51178216541` | **SUPERSEDED by #10** — all artifacts preserved (§5.2) |
| #19 | `repair/chat6-build-recovery` | `ed2175d454` | main | OPEN draft, MERGEABLE/CLEAN | success `51164707103` | **SUPERSEDED by #10 (and #20)** — all artifacts preserved (§5.3) |
| #7 | `phase9/chat3-integration-factory-design` | `4ac26e0477` | main | OPEN draft, MERGEABLE/**UNSTABLE** | failure (infra, §2) | **SUPERSEDED** — 12/12 files byte-identical to convergence |
| #8 | `phase9/chat3-governed-product-implementation` | `45db87237f` | main | OPEN draft, MERGEABLE/CLEAN | success `51194537983` | **MOSTLY INTEGRATED** — 1 document not in convergence (§5.4) |
| #13 | `phase9/chat3-cross-system-interop` | `e4eb09b5a5` | convergence | OPEN draft, MERGEABLE/CLEAN | success `50720539131` | **MOSTLY INTEGRATED** — only the SBOM script rename (§5.4) |
| #15 | `phase9/chat3-resend-webhook` | `3774ebf315` | convergence | OPEN draft, **CONFLICTING** | success `50741849604` | **MOSTLY INTEGRATED** — no unique added file missing |
| #18 | `phase9/chat3-portfolio-inventory` | `217b2a3f62` | main | OPEN draft, MERGEABLE/CLEAN | success `51176743425` | **MOSTLY INTEGRATED** — 4 files, 2 identical, 2 superseded by newer convergence text |
| #12 | `phase8/qa-certification` | `d5cc9c9826` | main | OPEN draft, MERGEABLE/CLEAN | success `51177789480` | **QA lane — keep until final sign-off**; no unique added file missing |
| #6 | `phase8/api-hub-integration-review` | `ce8d787418` | main | OPEN draft, MERGEABLE/CLEAN | success `50571857216` | **Review lane — keep until final sign-off**; no unique added file missing |
| #9 | `phase9/api-hub-production-operations` | `b1e3385eb7` | main | OPEN draft, **CONFLICTING** | success `50571970584` | **Operations lane — keep until final sign-off**; no unique added file missing |
| #16 | `phase9/chat3-resend-webhook` | `3774ebf315` | main | CLOSED (superseded by #15) | — | **CLOSED — no action** |
| #1–#5, #17 | see §4.2 | — | main | MERGED | success | **MERGED — no action** |

### 4.2 Branch disposition

| Branch | Head | Ahead/behind main | PR | Disposition |
| --- | --- | --- | --- | --- |
| `main` | `7b07b89f14` | — | — | **Protected baseline** |
| `phase9/final-api-hub-convergence` | `356822c8b8` | 29 / 0 | #10 | **ACTIVE — keep** |
| `repair/chat6-convergence-reconciliation` | `ec4603bc46` | 29 / 0 | #20 | **Superseded — deletion candidate after PM approval** |
| `repair/chat6-build-recovery` | `ed2175d454` | 3 / 0 | #19 | **Superseded — deletion candidate after PM approval** |
| `phase9/chat3-integration-factory-design` | `4ac26e0477` | 2 / 7 | #7 | **Superseded — deletion candidate after PM approval** |
| `phase9/chat3-portfolio-inventory` | `217b2a3f62` | 2 / 0 | #18 | Keep until PM decides on #18 |
| `phase9/chat3-governed-product-implementation` | `45db87237f` | 20 / 0 | #8 | Keep — holds 1 unintegrated document |
| `phase9/chat3-cross-system-interop` | `e4eb09b5a5` | 15 / 1 | #13 | Keep until PM decides on #13 |
| `phase9/chat3-resend-webhook` | `3774ebf315` | 21 / 1 | #15 | Keep until PM decides on #15 |
| `phase8/qa-certification` | `d5cc9c9826` | 17 / 1 | #12 | Keep — QA lane |
| `phase8/api-hub-integration-review` | `ce8d787418` | 12 / 1 | #6 | Keep — review lane |
| `phase9/api-hub-production-operations` | `b1e3385eb7` | 8 / 1 | #9 | Keep — operations lane |
| `phase8/qa-final-verification-356822c` | `d037032` | 30 / 0 | **none** | **PRESERVE — holds 5 unintegrated QA artifacts (§5.4)** |
| `security/dependabot-remediation-dec2026` | `0349f3ba89` | 1 / 1 | #17 merged | **Redundant** — `git diff main <branch>` is empty (content identical) |
| `foundation/platform-runtime` | `ab20dc830d` | 0 / 12 | #1 merged | **Redundant** — ancestor of `main` |
| `phase7/compliance-core-integration` | `a00a2edc67` | 0 / 8 | #2 merged | **Redundant** — ancestor of `main` |
| `phase7/patches-lawshield-product-registration` | `d240470e44` | 0 / 5 | #4 merged | **Redundant** — ancestor of `main` |
| `phase8/arma-product-onboarding` | `98ca2140ad` | 0 / 6 | #3 merged | **Redundant** — ancestor of `main` |
| `phase8/chat5-hub-convergence` | `a486604adc` | 0 / 2 | #5 merged | **Redundant** — ancestor of `main` |

**Totals:** 1 active candidate; 3 superseded branches/PRs (#19, #20, #7); 6 merged-and-redundant branches; 7 lane branches to retain pending PM sign-off; 1 branch with unintegrated QA artifacts that must be preserved.

---

## 5. Superseded PRs and redundant branches — artifact-preservation evidence

The test applied was **added-file preservation**: for every branch, each file the branch *adds* relative to its merge-base with `main` was looked up in the convergence head, so that no unique work could be lost by closing the branch.

| Branch | Added files | Not present in convergence | Verdict |
| --- | --- | --- | --- |
| `repair/chat6-build-recovery` (#19) | 5 | **0** | Fully preserved |
| `repair/chat6-convergence-reconciliation` (#20) | 192 | **0** | Fully preserved |
| `phase9/chat3-integration-factory-design` (#7) | 12 | **0** | Fully preserved (byte-identical) |
| `phase9/chat3-portfolio-inventory` (#18) | 4 | **0** | Fully preserved |
| `phase9/chat3-resend-webhook` (#15) | 182 | **0** | Fully preserved |
| `phase9/api-hub-production-operations` (#9) | 42 | **0** | Fully preserved |
| `phase8/qa-certification` (#12) | 48 | **0** | Fully preserved |
| `phase8/api-hub-integration-review` (#6) | 22 | **0** | Fully preserved |
| `phase9/chat3-cross-system-interop` (#13) | 174 | **1** (`scripts/generate-sbom.mjs`) | Preserved — renamed, see §5.4 |
| `phase9/chat3-governed-product-implementation` (#8) | 97 | **2** (`scripts/generate-sbom.mjs`, `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md`) | Preserved — one rename, one genuine gap, see §5.4 |
| `phase8/qa-final-verification-356822c` (no PR) | 224 | **5** | **NOT preserved — must be integrated or explicitly archived** |

### 5.1 PR #7 — superseded, byte-identical

All 12 files added by PR #7 (the design-only integration-factory package: `docs/design/phase9-integration-factory/01-PACKAGE-API-DESIGN.md` … `reference-adapters/qualivanta.manifest.json`) exist in the convergence head with **identical blob hashes** (12 identical / 0 differing / 0 missing). Closing PR #7 loses nothing. Its `UNSTABLE` status is the 2-second runner failure documented in §2, not a code problem.

### 5.2 PR #20 — superseded, fully preserved

- **Added files:** 192 of 192 present in convergence.
- **Defect repairs:** all eleven present (§1), five logic-identical, six re-implemented equivalently or stronger.
- **Regression tests:** the 26-test suite is present and passing; the one dropped test is obsolete under the stronger `releaseReservation` design.
- **Documents:** both `docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md` (143 lines) and `docs/quality/DEFECT-REGISTER.md` exist on the convergence head.
- **Why it conflicts:** PR #20 was cut from `b0920cb8`; the convergence branch then advanced to `356822c8` (+65 files, +6312/−141). The conflict is purely the convergence branch moving ahead, not divergent intent.

**PR #20 can be closed with no lost work.**

### 5.3 PR #19 — superseded, fully preserved

- **Added files:** 5 of 5 present in convergence.
- **Defect repairs:** all eleven present (§1).
- **Regression tests:** the suite is present (26 tests, all passing).
- **Documents:** the defect register is present.

**PR #19 can be closed with no lost work.** It is superseded twice over — by PR #20 and by the convergence candidate.

### 5.4 The three preservation exceptions (must not be closed over)

1. **`phase8/qa-final-verification-356822c` — 5 unintegrated QA artifacts (highest-value finding).**
   This branch (no PR) carries Chat 4's independent verification of *this exact candidate*: `docs/qa/FINAL-CANDIDATE-VERIFICATION-356822c.md`, `docs/qa/evidence/evidence-356822c.jsonl`, `docs/qa/evidence/manifest-356822c.json`, `docs/qa/evidence/manifest-356822c.digest.txt`, and — most importantly — `tests/certification/independent-final-review.test.ts` (432 lines, 15 tests written from scratch against the public exports and HTTP boundary, explicitly *not* copied from Chat 6's suite).
   **I executed that suite against the convergence head in this session: 15/15 passed.** The file is therefore both compatible and safe to integrate, and it would add independent regression coverage for DEF-001/002/003/004/005/006/007/008/009/010/011 to the candidate. The report it accompanies records a **GO with recorded residual risk** for source-merge readiness and references exact-head CI run `51180183813` (verified: SUCCESS on `356822c8`).
2. **`docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md`** exists only on PR #8. It is a documentation artifact; the code it confirms is already integrated. It should be carried into convergence or explicitly archived before PR #8 is closed.
3. **`scripts/generate-sbom.mjs`** appears "missing" only because PR #10 renamed it to `scripts/sbom.mjs` and extended it (113 → 175 lines, adds purl generation, `dist/sbom/` output path, exit codes). The convergence docs already record the rename (`docs/integration/PHASE9-CONVERGENCE-HANDOFF-PR8-TO-PR10.md` lines 50 and 128; `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` line 536). **Not a gap.**

---

## 6. Unresolved errors, unsafe dependencies and unnecessary code

### 6.1 Unresolved errors

**None in code.** The only branch without a green CI run is PR #7, blocked by a runner startup failure, and its content is byte-identical to the convergence head. Every other open PR has a green run at its exact head SHA. `pnpm validate` is green on the candidate.

### 6.2 Unsafe dependencies

**None.** `pnpm audit` reports **0 advisories at every severity**. All dependency specs are registry semver ranges or `workspace:` links; no `file:`, `link:`, `git+`, or `http(s)` specifiers exist. The unused-dependency heuristic flagged nothing. The SBOM (320 components) is reproducible from the committed lockfile.

### 6.3 Unnecessary or stale content (hygiene, non-blocking)

| # | Item | Evidence | Impact |
| --- | --- | --- | --- |
| H-1 | `docs/quality/DEFECT-REGISTER.md` header is stale | Line 10–11 claim "**12 of 23 tests failed** … all 23 pass", but the suite has **26** tests and the register's own per-defect counts sum to 26. Line 4 still names `repair/chat6-build-recovery` as the repair branch | Misleading verification claim in a quality document |
| H-2 | DEF-004 register wording contradicts the code | Register says the exception is "dead-lettered" and names the test `DEF-004 a throwing handler dead-letters instead of losing the job`; the actual test is `… is quarantined instead of losing the job` and the outcome is `HELD_FOR_REVIEW` (quarantine), not dead-letter | Documentation/behaviour mismatch |
| H-3 | `todo.md` is tracked at the repository root | 72 lines of Phase 8 agent working notes ("Phase 8 PM HOLD Corrections"), last touched by commit `503f726` on 2026-12-20; it is a scratch file, not project documentation | Unnecessary tracked file in the shipped repository |
| H-4 | Duplicate Node version pins | `.nvmrc` = `24` and `.node-version` = `24.21.0`, both consistent with `engines.node: >=24.0.0 <25.0.0` | Redundant but harmless; pick one |
| H-5 | `docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md` describes a branch that is about to be closed | It is written as "Reconciliation branch: `repair/chat6-convergence-reconciliation`" with no final disposition note | Historical record; add a one-line disposition note when #20 is closed |

No dead code, no `TODO`/`FIXME`/`HACK`/`XXX` markers anywhere in `apps/` or `packages/` (0 occurrences), no build artifacts tracked (`dist/`, `node_modules/`, `.turbo/`, `coverage/` are all untracked), and no duplicated module logic beyond normal `index.ts`/`errors.ts` naming.

---

## 7. Proposed cleanup plan (single plan, PM approval required)

Nothing in this plan has been executed. Every step is gated on explicit PM approval, and **no step closes a PR, deletes a branch, or creates a new branch without that approval.**

**Step 1 — Integrate the preserved QA artifacts into the candidate (docs + test only).**
Add the five files from `phase8/qa-final-verification-356822c` to the `phase9/final-api-hub-convergence` branch (PR #10) in one commit: the four `docs/qa/**` verification artifacts and `tests/certification/independent-final-review.test.ts`. The test file was already proven green against `356822c8` (15/15). This is the only step that touches the candidate's tree; it is additive, test-and-docs only, and must be re-validated with `pnpm validate` before the PR is considered ready.

**Step 2 — Fix the documentation hygiene items in the same commit.**
Correct `docs/quality/DEFECT-REGISTER.md` (26 tests, correct branch reference, DEF-004 quarantine wording), add a final-disposition line to `docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md`, and carry over `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` from PR #8. Optionally remove the tracked root `todo.md` and drop one of `.nvmrc`/`.node-version`.

**Step 3 — Re-run the full gate set on the updated candidate.**
`pnpm install --frozen-lockfile` → `pnpm validate` → exact-head CI → confirm 1453 + 15 = 1468 tests pass with 0 failures and the secret scan stays clean.

**Step 4 — Merge PR #10 as the single convergence candidate.**
Only after Steps 1–3 and only on PM authorization. This is the one merge that retires the whole convergence effort.

**Step 5 — Close the superseded PRs.**
Close **#20**, **#19** and **#7** as superseded, each with a comment citing this report as the artifact-preservation evidence (§5.1–§5.3). #16 is already closed; #1–#5 and #17 are already merged. Keep **#6, #8, #9, #12, #13, #15, #18** open until the PM rules on each lane, since #8 still holds one document and the rest are lane-owned QA/review/operations records.

**Step 6 — Delete the redundant branches (after Step 5 and after a retention window).**
Delete the three superseded branches (`repair/chat6-convergence-reconciliation`, `repair/chat6-build-recovery`, `phase9/chat3-integration-factory-design`), the six merged branches (`foundation/platform-runtime`, `phase7/compliance-core-integration`, `phase7/patches-lawshield-product-registration`, `phase8/arma-product-onboarding`, `phase8/chat5-hub-convergence`, `security/dependabot-remediation-dec2026`), and — only once Step 1 has landed and been verified — `phase8/qa-final-verification-356822c`. No force-push, no history rewrite; branch deletion only.

**End state:** one convergence candidate (PR #10 → `main`), zero conflicting repair PRs, zero redundant branches, and every artifact of the eleven-defect repair effort, the design-only factory package, and Chat 4's independent verification preserved in the merged tree.

---

## Appendix — verification commands and observed output

```
# environment
node v24.21.0 / pnpm 10.34.5 / Node 24.21.0 tarball extracted to /tmp
git worktree at 356822c8b81d073ec01d30f400fddd20cea48dd9 (detached)

pnpm install --frozen-lockfile           -> clean (esbuild build-script notice only)
pnpm validate                            -> EXIT 0
  build                                  -> 19 successful, 19 total
  secret:scan                            -> clean (475 tracked files scanned)
  deps:check                             -> clean (19 workspace packages)
  pnpm audit --audit-level high          -> No known vulnerabilities found
  pnpm audit --json (all severities)     -> advisories: {} total: 0
  sbom                                   -> 301 third-party + 19 first-party = 320 components
pnpm test                                -> 77 files passed, 1 skipped; 1453 passed, 4 skipped, 0 failed
npx vitest run tests/regression/chat6-repairs.test.ts
                                         -> 1 file passed, 26 tests passed
npx vitest run tests/certification/independent-final-review.test.ts   (temporarily copied from QA branch)
                                         -> 1 file passed, 15 tests passed
npx prettier --check tests/certification/final-candidate-verification.test.ts
                                         -> All matched files use Prettier code style
node scripts/secret-scan.mjs             -> secret-scan: clean (475 tracked files scanned)
git diff origin/main origin/security/dependabot-remediation-dec2026   -> (empty)
gh run view 51180183813                  -> success, head 356822c8b8, branch phase9/final-api-hub-convergence
```

**Standing restrictions honoured:** no PR closed, no branch deleted, no force-push, no new branch created, no merge, no deployment, no destructive migration, no security check disabled, no fabricated verification result, no new infrastructure, no additional spending.
