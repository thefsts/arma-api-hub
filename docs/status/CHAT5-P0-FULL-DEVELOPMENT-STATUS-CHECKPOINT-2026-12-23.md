# ARMA API HUB — CHAT 5 — P0 FULL DEVELOPMENT STATUS CHECKPOINT

**Date:** December 23, 2026
**Repository:** `thefsts/arma-api-hub`
**Lane:** Chat 5 — deployment, infrastructure and administrative access readiness
**Git identity:** `thefsts <amorebey@gmail.com>`
**Additional spending:** $0 (no paid upgrade, no new provider, no live billing)
**Status:** SAFE CHECKPOINT DELIVERED — **NO-GO for deployment / release**
**Evidence classes used throughout:** `LIVE` (observed over the network against the real deployment), `STATIC` (read from an exact git object or GitHub API response), `IN-PROCESS` (Vitest/convex-test in the sandbox or CI), `MOCKED` (synthetic fixtures), `UNVERIFIED` (not proven).

---

## 0. Checkpoint action taken (Assignment §1)

**No uncommitted or unpushed work existed in any worktree.** The four worktrees (`repo` @ `main 7b07b89`, `cand` @ `ee1f4e1`, `cand2` @ `b0920cb`, `cand3` @ `356822c`) were all clean (`git status --short` empty), and the new analysis worktree `cand4` @ `e9f5cc3` is clean.

**My lane's committed code work is already on GitHub.** Commit `356822c8b81d073ec01d30f400fddd20cea48dd9` — which carries the Chat 5 contributions (MFA assurance, governed admin authority, per-actor audit, regenerated Convex bindings, `convex:typecheck`, the deployment package and the administrative reconciliation) — is an ancestor of the current PR #10 head `e9f5cc3`. Nothing of mine needed re-pushing to the convergence branch, and I did **not** modify that branch.

**This status report was committed to my lane's existing branch** — `phase8/chat5-hub-convergence` (the branch of merged PR #5) — at `docs/status/CHAT5-P0-FULL-DEVELOPMENT-STATUS-CHECKPOINT-2026-12-23.md`, following the same pattern Chat 6 used for its checkpoint on its own existing branch.

| Item | Value |
| --- | --- |
| Branch used | `phase8/chat5-hub-convergence` (existing; merged to `main` as PR #5) |
| Path on branch | `docs/status/CHAT5-P0-FULL-DEVELOPMENT-STATUS-CHECKPOINT-2026-12-23.md` |
| Checkpoint commit | `0879dcc8aa4956d8f0748e947f64a12ef246310b` (fast-forward `a486604..0879dcc`) |
| Remote head after push | `0879dcc8aa4956d8f0748e947f64a12ef246310b` (verified with `git ls-remote`) |
| Files changed by the checkpoint commit | 1 file, +641 lines (documentation only) |
| New branch created | **No** |
| New pull request created | **No** |
| Merge performed | **No** |
| Force-push / history rewrite | **No** |
| Branch deleted | **No** |
| Deployment performed | **No** |
| Uncommitted work remaining | **None** |

---

## 1. Cross-repository access verification (Assignment §2)

The owner confirmed that Ninja AI is authorized to access all FSTS GitHub repositories through its GitHub API integration. I tested the actual connection rather than assuming.

### 1.1 What the connection actually is

| Probe | Command | Result |
| --- | --- | --- |
| Identity | `gh auth status` | Logged in as **`superninja-app[bot]`** using a GitHub App installation token (`ghs_…`) |
| Installation scope | `gh api installation/repositories --jq '.total_count, (.repositories[].full_name)'` | **`total_count: 1` → `thefsts/arma-api-hub` only** |
| Account type | `gh api users/thefsts --jq '{login,type,public_repos}'` | `type: "User"`, `public_repos: 8` (not an organization) |
| Org endpoint | `gh api orgs/thefsts/repos` | **HTTP 404 Not Found** — `thefsts` is a user account, not an org |
| User identity endpoint | `gh api user` | **HTTP 403 Forbidden** — an installation token has no user identity |

### 1.2 Repositories reachable (public read)

`gh repo list thefsts --limit 100` and `gh api users/thefsts/repos --paginate` both returned the same **8 public repositories**:

| Repository | Visibility | Default branch | Last push (UTC) |
| --- | --- | --- | --- |
| `thefsts/arma-api-hub` | public | `main` | 2026-12-23T17:37:58Z |
| `thefsts/arma-partner-api-sandbox` | public | `main` | 2026-09-09T19:54:23Z |
| `thefsts/fsts-ai-hub` | public | `main` | 2026-12-22T22:56:05Z |
| `thefsts/operon-marketing` | public | `main` | 2026-09-22T00:54:43Z |
| `thefsts/TAYA` | public | `main` | 2026-09-29T06:13:33Z |
| `thefsts/TAYA-Website` | public | `main` | 2026-09-09T21:21:36Z |
| `thefsts/thefsts.github.io` | public | `main` | 2026-09-08T13:47:05Z |
| `thefsts/young-elevated-sports` | public | `feature/batch-001-foundation` | 2026-11-17T21:03:03Z |

### 1.3 Cross-repository verification actually performed

**`thefsts/fsts-ai-hub` — SUCCESS.** Cloned at `main` = `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` (committed 2026-12-21T15:28:43Z). Read and verified directly:

- `docs/integrations/API-HUB.md` — the AI Hub's API Hub boundary: the AI Hub is a **governed client** of the API Hub; it holds credential *references*, never values; it expects a stable **`/v1/operations`** endpoint.
- `docs/integrations/QUALIVANTA.md` — QUALIVANTA is the pre-release assurance authority; contract and design only, **not connected**.
- `docs/integrations/COMPLIANCE-HUB.md` — Compliance Hub supplies policy/control references; the AI Hub enforces them; connector implemented and tested but **not live-integrated**.
- `packages/contracts/src/connectors.ts:26` — `ApiHubOperationRequestSchema` (fields: `contractVersion`, `operationId`, `tenantId`, `organizationId`, `environmentId`, `connectedSystemId`, `credentialRef`, `parameters`, `dataClassification`, `correlationId`, `idempotencyKey`, `timeoutMs`, `requestedAt`) and `ApiHubOperationResponseSchema` (`outcome: success|error|timeout|rate_limited`, `statusCode`, `payload`, `errorCode`, `retryable`).
- `connectors/api-hub/src/index.ts` — the connector validates the request/response with those schemas; transport is injected (tests use a mock transport).
- `packages/contracts/src/connectors.ts:19` — `CONNECTORS_CONTRACT_VERSION = "v1"`.

**Cross-repo facts about the three private FSTS systems could NOT be independently verified.** They were taken from the vendored registry and the Chat 2 confirmation report already committed in `arma-api-hub` (see §5).

### 1.4 Repositories that could NOT be reached — exact errors

| Repository | Operation | Exact error |
| --- | --- | --- |
| `thefsts/FSTS-COMPLIANCE-CORE` | `gh api repos/thefsts/FSTS-COMPLIANCE-CORE` | `{"message":"Not Found","status":"404"}` — `gh: Not Found (HTTP 404)` |
| `thefsts/FSTS-COMPLIANCE-CORE` | `git ls-remote https://github.com/thefsts/FSTS-COMPLIANCE-CORE.git HEAD` | `remote: Repository not found.` / `fatal: repository 'https://github.com/thefsts/FSTS-COMPLIANCE-CORE.git/' not found` |
| `thefsts/qualivanta` | `gh api repos/thefsts/qualivanta` | `{"message":"Not Found","status":"404"}` — `gh: Not Found (HTTP 404)` |
| `thefsts/qualivanta` | `git ls-remote https://github.com/thefsts/qualivanta.git HEAD` | `remote: Repository not found.` / `fatal: repository '…/qualivanta.git/' not found` |
| `thefsts/regivanta` | `gh api repos/thefsts/regivanta` | `{"message":"Not Found","status":"404"}` — `gh: Not Found (HTTP 404)` |
| `thefsts/regivanta` | `git ls-remote https://github.com/thefsts/regivanta.git HEAD` | `remote: Repository not found.` / `fatal: repository '…/regivanta.git/' not found` |

Also probed and not found (404): `fsts-compliance-core`, `compliance-core`, `arma-compliance-core`, `fsts-qualivanta`, `fsts-regivanta`. GitHub repository search for `qualivanta` returned only unrelated third-party repositories; `regivanta` and `fsts compliance` returned nothing.

### 1.5 Conclusion and required owner action

**Cross-repository access is PARTIALLY CONFIRMED.** Public read works for all 8 public repositories, and `fsts-ai-hub` was verified directly. The three private FSTS repositories that the interoperability record depends on are **not reachable** because the GitHub App installation is scoped to `thefsts/arma-api-hub` only (`installation/repositories` → `total_count: 1`).

**Owner action required:** add `thefsts/FSTS-COMPLIANCE-CORE`, `thefsts/qualivanta` and `thefsts/regivanta` to the GitHub App installation with read-only `Contents: read` (and `Metadata: read`) permission. No credential, token or secret was requested, printed or exposed during this testing.

---

## 2. Latest GitHub state (Assignment §3)

| Item | Value | Evidence |
| --- | --- | --- |
| Current `main` SHA | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | STATIC (`git rev-parse origin/main` after `git fetch --prune`) |
| Current integration candidate (PR #10 head) | `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` | STATIC (`gh pr view 10`) |
| Development branch | `phase9/final-api-hub-convergence` | STATIC |
| My lane's branch | `phase8/chat5-hub-convergence` @ `a486604adce6e2fd1105af3017e63806568bd3ec` (merged to main as PR #5) | STATIC |
| Local HEAD (`repo`) | `7b07b89` on `main`, clean | STATIC |
| Local worktrees | `cand` `ee1f4e1` (pr10), `cand2` `b0920cb` (pr10b), `cand3` `356822c` (detached), `cand4` `e9f5cc3` (detached) — all clean | STATIC |
| Associated pull request | **PR #10** — "Phase 9 Final API Hub Convergence (DRAFT — DO NOT MERGE)", OPEN, draft, `mergeable: MERGEABLE`, `mergeStateStatus: CLEAN`, updated 2026-12-22T23:18:48Z | STATIC (`gh pr view 10`) |
| Ahead / behind / diverged | PR #10 head is **30 commits ahead of `main`, 0 behind**; `main` is a strict ancestor → not diverged | STATIC (`git rev-list --count`) |
| Merge conflicts | **None** — `gh pr view 10` reports `MERGEABLE`/`CLEAN`, and `git merge-tree --write-tree main e9f5cc3` exits clean | STATIC |
| Exact-head CI result | **SUCCESS** — run `51196075696` ("Verify (Node 24 / pnpm)", job `158127040709`, 1m6s), head SHA `e9f5cc3` | STATIC (`gh run list --commit e9f5cc3…`, `gh pr checks 10`) |
| Prior exact-head CI | `356822c` → run `51180183813` SUCCESS; `b0920cb` → run `51164067726` SUCCESS; `main 7b07b89` → run `50834317936` SUCCESS | STATIC |
| Uncommitted / unpushed work | **None** (all worktrees clean; no local commits ahead of any remote) | STATIC |
| Is my implementation incorporated into PR #10? | **Yes** — `356822c` is an ancestor of `e9f5cc3` (1 commit behind: the closeout commit `e9f5cc3` built directly on it) | STATIC (`git rev-list --count 356822c..e9f5cc3` = 1) |

**Newer work preserved.** `e9f5cc3` ("feat(closeout): P0 release candidate closeout — durable denial audit, genuine Convex bindings, Chat 5/6 reconciliation") was authored after my last checkpoint and adds durable denied-administration audit (`convex/audit.ts`, `convex/lib/audit.ts`, `convex/productOnboardings.ts`), regenerated Convex bindings, `convex:typecheck`, the Chat 6 final cleanup register and the Chat 5 reconciliation section. I preserved all of it untouched and verified it on the exact head.

---

## 3. Complete development results — 16 items (Assignment §4)

### 3.1 Original assignment

Chat 5 was assigned as the **deployment, infrastructure and administrative-access readiness** lane for `thefsts/arma-api-hub`. Across four authorized assignments:

1. **P0 Deployment, Infrastructure and Administrative Access Readiness** — verify PM-verified SHAs, verify the existing Convex development deployment `merry-mockingbird-631`, determine API server/worker hosting, coordinate cross-hub readiness, confirm owner authorization (Curtis Weems `FSTS_OWNER`, Justin Thomas `FSTS_SUPER_ADMIN`), cover the 9-product portfolio, 13-section report.
2. **FSTS MASTER PM — P0 Final Convergence** — refresh readiness, verify Convex deployment identity/inventory, coordinate codegen with Chat 1, confirm API/worker hosting, prove $0 hosting feasibility, produce ONE consolidated env-var register, verify admin access, backup/rollback readiness, exact-SHA development-only deployment procedure.
3. **P0 Infrastructure and Owner Configuration Closeout** — confirm the deployed function/schema/HTTP-route inventory, confirm an approved Node 24 host, produce the final consolidated env-var register, reconcile Curtis/Justin identity-MFA-provisioning, confirm backup/rollback, verify the Convex CLI version and codegen safety, produce the exact-candidate deployment checklist.
4. **P0 Full Development Status Checkpoint** (this report) — preserve current development, test cross-repository access, fetch latest GitHub state, return the 16-item development results, reconcile against the newest PR #10 head, report cross-system interoperability, review commercial infrastructure preparation, report Bundle 2 regulatory intelligence, confirm approved infrastructure only, report owner/admin requirements, and give the final GO/NO-GO.

Lane boundaries preserved throughout: Chat 1 (convergence), Chat 2 (Core/AI Hub contracts), Chat 3 (product integrations & Resend), Chat 4 (independent QA), Chat 5 (deployment/infrastructure), Chat 6 (build recovery/repairs). No merge, no deployment, no spending, no branch deletion, no force-push.

### 3.2 Completed tasks

| # | Task | Evidence class | Status |
| --- | --- | --- | --- |
| 1 | Verified PM-verified SHAs (`main 7b07b89`, convergence `ee1f4e1` → `b0920cb` → `356822c` → `e9f5cc3`) | STATIC | Complete |
| 2 | Verified the existing Convex development deployment `merry-mockingbird-631` (Team ARMA / project `arma-api-hub`) | LIVE + STATIC | Complete |
| 3 | Probed the deployment's actual surface: `/version` 200, all HTTP action routes 404 | LIVE | Complete |
| 4 | Determined API server / worker hosting: two runtime units, development tier, $0, production deliberately not selected | STATIC | Complete |
| 5 | Cross-hub readiness coordination (QUALIVANTA, REGIVANTA, AI Hub, Compliance Core) | STATIC | Complete |
| 6 | Owner authorization reconciliation (Curtis Weems `FSTS_OWNER`, Justin Thomas `FSTS_SUPER_ADMIN`) | STATIC | Complete |
| 7 | 9-product portfolio coverage | STATIC | Complete |
| 8 | Produced ONE consolidated env-var register (17 Convex vars, 47 `API_HUB_*` config names, tooling) | STATIC | Complete |
| 9 | Identified and documented the token-duplication trap (`ARMA_*_AUTH_TOKEN` vs `API_HUB_DEV_*_AUTH_TOKEN`) | STATIC | Complete |
| 10 | Backup / non-destructive rollback readiness | STATIC | Complete |
| 11 | Verified the Convex CLI version (1.52.0) and codegen safety (`--dry-run`, no deployment mutation) | LIVE + STATIC | Complete |
| 12 | Closed two blockers in code: stale generated bindings; missing MFA assurance (commit `356822c`) | STATIC + IN-PROCESS | Complete |
| 13 | Produced the exact-candidate deployment checklist | STATIC | Complete |
| 14 | Tested cross-repository access against the real GitHub connection | STATIC (GitHub API) | Complete |
| 15 | Fetched and verified the latest GitHub state, CI and mergeability | STATIC | Complete |
| 16 | Reconciled against the newest PR #10 head `e9f5cc3` and the other lane heads | STATIC | Complete |
| 17 | Reviewed commercial infrastructure preparation (12 capability areas) | STATIC | Complete |
| 18 | Reviewed Bundle 2 regulatory intelligence and reconciled the three owner-reported config names | STATIC | Complete |
| 19 | Confirmed approved-infrastructure-only posture | LIVE + STATIC | Complete |
| 20 | Reported owner/admin provisioning, authentication and MFA separately from authorization approval | STATIC | Complete |

### 3.3 Partially completed tasks

| Task | What is done | What is missing | Why |
| --- | --- | --- | --- |
| Confirm the deployed function / schema / HTTP-route inventory | Live probe proves the deployment answers `/version` and has **no HTTP actions** | Cannot read the live schema table list, function list or env values | No Convex credentials in this lane (`CONVEX_DEPLOY_KEY`, `~/.convex`, `CONVEX_DEPLOYMENT` all absent) |
| Confirm an approved Node 24 host for the API server and worker | Hosting plan documented (`docs/operations/RUNTIME-HOSTING-PLAN.md`) | No Node 24 host confirmed in the sandbox (Node v22.23.5, no pnpm, 2 vCPU, 3.9 GB RAM, 2.1 GB free disk, port 8080 occupied) | No approved Node 24 runtime host was provided |
| Verify the live deployment matches the candidate | Deployment version string read live | No deploy performed (correctly — STOP condition) | Deployment is an owner gate |
| Cross-repo verification of Compliance Core, QUALIVANTA, REGIVANTA | Facts taken from the vendored registry and the Chat 2 confirmation report | Direct read of those three repositories | GitHub App installation scoped to `arma-api-hub` only (§1.4) |

### 3.4 Outstanding tasks (owner-gated, not code-gated)

1. Provision Convex credentials for the deployment lane (or have the owner run the deployment).
2. Provision the 17 Convex environment variables and the API/worker secrets.
3. Configure `ARMA_TRUSTED_ISSUER` to an approved issuer that emits `amr`/`acr` MFA claims.
4. Insert the two durable `principalAuthorizations` rows (Curtis, Justin) — **no code path inserts them**.
5. Confirm an approved Node 24 host for the API server and worker.
6. Confirm the Compliance Core invocation contract (`CORE-46-*`) and the AI Hub connector contract (`AIHUB-10-*`).
7. Add the three private FSTS repositories to the GitHub App installation (read-only) so cross-repo verification can be completed.
8. Approve Bundle 2 regulatory data sources (Open States API v3; LegiScan and EUR-Lex remain disabled).

### 3.5 Files created / changed by this lane

**Committed code (commit `356822c`, now inside PR #10):**

| File | Change |
| --- | --- |
| `convex/lib/authz.ts` | +85 lines: `hasMfaAssurance` (line 106), `requireMfaAssurance` (line 126, `MFA_REQUIRED`), `requireGovernedAdminAuthority` (line 260) — fail-closed on OIDC `amr`/`acr` |
| `convex/productOnboardings.ts` | +53 lines: `register`, `advanceState`, `setLifecycleState` now require MFA and write same-transaction audit events |
| `tests/security/admin-authorization-mfa-audit.test.ts` | +271 lines, 12 tests (IN-PROCESS) |
| `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md` | +177 lines — authorization architecture, MFA assurance, audit attribution, boundary guarantees, remaining items |
| `convex/_generated/api.d.ts` | +6 lines — regenerated bindings (`http`, `observability`, `lib/productRouting`) |
| `convex/schema.ts` | +5 lines — `receipts.verifiedAt` retained as deprecated optional alias |
| `docs/operations/RUNTIME-HOSTING-PLAN.md` | 110 lines — two runtime units, development tier, $0 |
| `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` | 218 lines — env configuration, non-destructive deployment plan, verification, rollback |
| `package.json` | `convex:typecheck` script added and wired into `validate` |

**Reports produced in this lane (workspace, not repo artifacts):**

- `outputs/CHAT5-P0-DEPLOYMENT-INFRA-READINESS.md` (assignment 1, 13 sections)
- `outputs/CHAT5-P0-FINAL-CONVERGENCE-READINESS.md` (assignment 2, 464 lines, 13 sections)
- `outputs/CHAT5-P0-INFRASTRUCTURE-OWNER-CONFIG-CLOSEOUT.md` (assignment 3, 392 lines, 8 sections)
- `outputs/CHAT5-P0-FULL-DEVELOPMENT-STATUS-CHECKPOINT-2026-12-23.md` (this report)

**Files changed on the newest head by other lanes (verified, not mine):** `convex/audit.ts`, `convex/lib/audit.ts`, `convex/productOnboardings.ts` (governed action wrappers), `tests/security/durable-denial-audit.test.ts`, `docs/quality/CHAT6-FINAL-CLEANUP-REGISTER.md`, `docs/integration/PORTFOLIO-INTEGRATION-INVENTORY.md`, `docs/integrations/RESEND-PR15-HANDOFF.md`.

### 3.6 Bugs discovered

| ID | Severity | Where | Discovery |
| --- | --- | --- | --- |
| BUG-C5-01 | High | `convex/_generated/api.d.ts` was stale — missing `observability` and `lib/productRouting` | Assignment 3; invisible to CI because `convex/` is not in the root `tsconfig.json` project references |
| BUG-C5-02 | High | No MFA / second-factor assurance anywhere in the control plane (zero matches for mfa/totp/webauthn at `b0920cb`) | Assignment 3 |
| BUG-C5-03 | Medium | `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` listed `ARMA_OPERATOR_TOKEN` under the Convex env table when only `apps/api` reads it | Assignment 3 (self-caught) |
| BUG-C5-04 | Medium | Deployment package omitted `ARMA_TRUSTED_ISSUER` and the two `API_HUB_*_DELIVERY_DISABLED` kill switches from the Convex env list | Assignment 3 |
| BUG-C5-05 | High | No code path inserts `principalAuthorizations` — only the schema definition and read sites (`convex/lib/authz.ts:145`) | Assignment 3 |
| BUG-C5-06 | Medium | Token-duplication trap: Convex reads `ARMA_*_AUTH_TOKEN`, API/worker read `API_HUB_DEV_*_AUTH_TOKEN`; the same secret must be set under both names | Assignment 2 |
| BUG-C5-07 | Medium | `z.coerce.boolean()` treated the string `"false"` as truthy | Earlier session; replaced by strict `booleanFlag()` in `packages/config/src/index.ts:18-27` |

### 3.7 Bugs repaired

| Bug | Repair | Where | Verified |
| --- | --- | --- | --- |
| BUG-C5-01 | Regenerated `convex/_generated/*` with genuine Convex codegen 1.52.0 (credential-free `--system-udfs` path, `--dry-run` first) and added `convex:typecheck` to `validate` | `356822c` / `e9f5cc3` | STATIC + IN-PROCESS (`convex:typecheck` in CI) |
| BUG-C5-02 | Added `hasMfaAssurance` / `requireMfaAssurance` / `requireGovernedAdminAuthority`; wired into the three privileged onboarding mutations; 12 tests | `356822c` | IN-PROCESS (CI: `admin-authorization-mfa-audit.test.ts` 12 tests) |
| BUG-C5-03 | Moved `ARMA_OPERATOR_TOKEN` to the API server table (15 → 16 vars) and noted the deployment-package error | Assignment 3 report | STATIC |
| BUG-C5-04 | Documented the three missing Convex vars in the register | Assignment 3 report | STATIC |
| BUG-C5-07 | `booleanFlag()` strict parser | Earlier session | IN-PROCESS |
| BUG-C5-05 | **Still open** — requires an owner insert | — | — |

### 3.8 Outstanding P0 / P1 / P2 defects

**Repository defect registers (all closed on `e9f5cc3`):**

- `docs/qa/DEFECT-REGISTER.md`: `DQ-01`…`DQ-07`, `SEC-01`…`SEC-04` — **all FIXED**, each with a normal passing `it()` regression test.
- `docs/quality/DEFECT-REGISTER.md`: `DEF-001`…`DEF-011` (Chat 6) — **all Repaired**; `tests/regression/chat6-repairs.test.ts` 26/26 pass.

**Outstanding lane-level defects (not code defects — environment/configuration gaps):**

| ID | Priority | Description | Owner |
| --- | --- | --- | --- |
| C5-P0-01 | P0 | Deployment `merry-mockingbird-631` has **no HTTP actions** — live probe returns 404 "This Convex deployment does not have HTTP actions enabled." | Owner / deployment lane |
| C5-P0-02 | P0 | No Convex credentials in the lane — live schema/function/env inventory cannot be read | Owner |
| C5-P0-03 | P0 | No approved Node 24 host confirmed for the API server and worker | Owner |
| C5-P0-04 | P0 | No secrets provisioned (17 Convex vars + API/worker secrets) | Owner |
| C5-P0-05 | P0 | No approved IdP / `convex/auth.config.ts` / `ARMA_TRUSTED_ISSUER` — administrative actions fail closed | Owner |
| C5-P0-06 | P0 | No `principalAuthorizations` rows and no code path to insert them | Owner |
| C5-P0-07 | P0 | Compliance Core invocation contract unconfirmed (`CORE-46-*`) | Compliance Core PM |
| C5-P0-08 | P0 | AI Hub connector contract unconfirmed (`AIHUB-10-*`) | AI Hub PM |
| C5-P1-01 | P1 | Resend webhook URL `https://merry-mockingbird-631.convex.site/v1/webhooks/resend` is invalid until HTTP actions are deployed | Owner |
| C5-P1-02 | P1 | Cross-repo read access to the three private FSTS repositories not granted | Owner |
| C5-P2-01 | P2 | Deployment package documentation drift (fixed in the report, not yet in the repo doc) | Chat 5 |

### 3.9 Test results and exact commands

**Authoritative exact-head CI (run `51196075696`, head `e9f5cc3`, Node v24.24.0, pnpm 10.34.5):**

```
gh run list --commit e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c --json databaseId,name,status,conclusion
gh run view 51196075696 --log
gh pr checks 10
```

| Gate | Result |
| --- | --- |
| Frozen-lockfile install | clean |
| `format:check` (prettier) | clean |
| `lint` (eslint) | clean |
| `typecheck` (turbo) | **30 successful, 30 total** |
| `convex:typecheck` (`tsc -p convex/tsconfig.json --noEmit`) | clean |
| `convex:guardrails` | **187 functions analysed, 187 args, 187 returns, 0 public, 187 internal, `auth.config.ts present: false` — all guardrails satisfied** |
| `test` (vitest) | **78 files passed, 1 skipped (79); 1466 tests passed, 4 skipped (1470)**; duration 9.25s |
| `build` (turbo) | **19 successful, 19 total** |
| `secret:scan` | **clean (477 tracked files scanned)** |
| `deps:check` | clean |
| `pnpm audit --audit-level high` | **No known vulnerabilities found** |
| `sbom` (CycloneDX 1.5) | **320 components — 301 third-party, 19 workspace** |

**Local sandbox capability (honest limit):** Node **v22.23.5**, **no pnpm**, no `node_modules` in any worktree, 2.1 GB free disk. I did **not** install Node 24 or a dependency tree, so I did **not** re-run `pnpm validate` locally. The test/typecheck/build/audit numbers above are the **exact-head CI** results, not local execution. Local test execution would not be live-deployment verification in any case.

**Live probes (LIVE evidence):**

```
curl -s -o /tmp/ver.txt -w "HTTP %{http_code}\n" https://merry-mockingbird-631.convex.cloud/version
→ HTTP 200, body: 20261221T010119Z-bbaa04ba5dc8

curl -s -o /tmp/act.txt -w "HTTP %{http_code}\n" -X POST \
  https://merry-mockingbird-631.convex.site/queue/jobs \
  -H 'content-type: application/json' -d '{}'
→ HTTP 404, body: "This Convex deployment does not have HTTP actions enabled."
```

### 3.10 Security scan results

| Scan | Result | Evidence |
| --- | --- | --- |
| Repository secret scan (`node scripts/secret-scan.mjs`) | **clean — 477 tracked files** | STATIC (CI log) |
| Convex guardrails (8 rules over `convex/**`) | **all satisfied; 0 public functions; no `auth.config.ts`** | STATIC (CI log) |
| `git ls-remote` / GitHub API probes | no credential values printed; token redacted from all output | LIVE |
| Secret material in this report | **none** — no key, token, secret or credential value appears | — |

### 3.11 Dependency audit results

| Check | Result |
| --- | --- |
| `node scripts/dependency-check.mjs` | clean |
| `pnpm audit --audit-level high` | **No known vulnerabilities found** |
| SBOM | CycloneDX 1.5, 320 components (301 third-party + 19 workspace) |
| Convex CLI version | **1.52.0** (verified empirically: `convex --version` → `1.52.0`) |
| `convex` dependency in `package.json` | `1.52.0` |
| Known accepted residual | 3 moderate, dev-only `vitest`/`@vitest/mocker` advisories (documented in `docs/security/DEPENDENCY-AUDIT.md`) |

### 3.12 Build / typecheck results

- TypeScript project references: **30/30 typecheck tasks successful**.
- `convex:typecheck` (`tsc -p convex/tsconfig.json --noEmit`): clean.
- Build: **19/19 packages successful**.
- Root `tsconfig.json` references only `packages/*` and `apps/*` — `convex/` is deliberately excluded from the root typecheck, which is why `convex:typecheck` was added as a separate gate.

### 3.13 Exact commit SHAs

| Commit | Meaning |
| --- | --- |
| `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | `main` (PM-verified baseline) |
| `ee1f4e19b5592ccad51f1d9aff910a40c54bb673` | earlier convergence candidate (assignment 1) |
| `b0920cb8c7ea5576a843d48f56611b82cdff13ef` | convergence candidate (assignment 2) |
| `356822c8b81d073ec01d30f400fddd20cea48dd9` | **Chat 5 lane commit** (MFA assurance, admin authority, audit, regenerated bindings, deployment package) |
| `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` | **current PR #10 head** (closeout on top of `356822c`) |
| `a486604adce6e2fd1105af3017e63806568bd3ec` | my lane's existing branch `phase8/chat5-hub-convergence` (merged as PR #5) |

### 3.14 Live vs mocked verification

| Claim | Class | Basis |
| --- | --- | --- |
| `merry-mockingbird-631` is reachable and reports a version | **LIVE** | `GET /version` → 200, `20261221T010119Z-bbaa04ba5dc8` |
| The deployment has **no HTTP actions** | **LIVE** | `POST /queue/jobs` → 404 "does not have HTTP actions enabled" |
| The deployment does **not** contain the candidate | **LIVE + STATIC** | Deployment version string predates the candidate; `main` has no `convex/http.ts` (`git cat-file -e main:convex/http.ts` → fatal: does not exist) |
| Cross-repo read of `fsts-ai-hub` | **LIVE (GitHub API)** | clone at `ecec63b` succeeded; files read |
| Cross-repo read of the three private FSTS repos | **LIVE (failure)** | 404 / "Repository not found." |
| Exact-head CI gates | **STATIC** (CI log on the exact SHA) | run `51196075696` |
| Tests, guardrails, MFA, audit behaviour | **IN-PROCESS / MOCKED** | Vitest + convex-test with synthetic identities and synthetic key material |
| Hub ↔ Core or Hub ↔ AI Hub live interoperability | **UNVERIFIED** | No live integration exists; both transports fail closed |
| Compliance Core / QUALIVANTA / REGIVANTA current SHAs | **REPORTED (not independently verified)** | Vendored registry + Chat 2 confirmation report |
| Customer metering, entitlements, margin | **UNVERIFIED** | No live billing; no profitability claim made |

### 3.15 Remaining engineering hours (estimates, clearly labelled)

| Workstream | Estimate | Notes |
| --- | --- | --- |
| Owner-gated configuration (secrets, issuer, principal rows, Node 24 host) | **6–12 h** | Mostly owner action; engineering support to validate |
| Exact-SHA development deployment of the candidate to `merry-mockingbird-631` + post-deploy verification | **4–8 h** | Requires credentials and owner approval |
| Resend webhook live verification (after HTTP actions exist) | **2–4 h** | Signature verification is already IN-PROCESS tested |
| Compliance Core contract confirmation integration (`CORE-46-*`) | **8–16 h** | Blocked on the Compliance Core PM |
| AI Hub connector reconciliation (`AIHUB-10-*`) | **6–12 h** | Blocked on the AI Hub PM |
| Commercial infrastructure preparation (gaps in §6) | **40–80 h** | Entitlements, allowances, concurrency, tenant attribution, reconciliation UI/ops |
| Bundle 2 regulatory intelligence (new connectors + governance) | **24–48 h** | No code exists today (§7) |
| **Total remaining engineering (excluding external blockers)** | **≈ 90–180 h** | Estimate only; not a commitment |

### 3.16 Estimated completion percentage with supporting evidence

| Dimension | Estimate | Supporting evidence |
| --- | --- | --- |
| **Code / repository development** | **≈ 90 %** | 1466 tests pass, 0 public functions, 187/187 guardrails, 30/30 typecheck, 19/19 build, audit clean, 0 open defects in either register |
| **Internal production readiness** | **≈ 35 %** | Code is strong; but no HTTP actions deployed, no secrets, no IdP, no admin rows, no Node 24 host, no live verification |
| **Commercial readiness** | **≈ 30 %** | Cost/metering primitives and tables exist; customer entitlements, allowances, concurrency and tenant-level commercial attribution do not |
| **Actual live integration readiness** | **≈ 10 %** | Zero live integrations; both Core and AI Hub transports fail closed |
| **Deployment readiness (exact-SHA dev)** | **≈ 60 %** | Checklist, env register, rollback and hosting plan exist; credentials, host and secrets do not |

These percentages are **estimates** derived from the gate results above; they are not certifications.

---

## 4. Final convergence reconciliation against the newest PR #10 head `e9f5cc3` (Assignment §5)

### 4.1 Unique work not yet incorporated into `e9f5cc3`

Content comparison (`git diff --diff-filter=A --name-only e9f5cc3 origin/<branch>`) across every lane branch:

| Branch (PR) | Files present there but NOT in `e9f5cc3` | Disposition |
| --- | --- | --- |
| `phase9/chat3-governed-product-implementation` (PR #8) | `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md`; `scripts/generate-sbom.mjs` | **Unique and valuable**: the Chat 2 final contract confirmation (Core #46, AI Hub #10). `generate-sbom.mjs` is a superseded duplicate of `scripts/sbom.mjs` |
| `phase8/qa-final-verification-356822c` (no PR) | `docs/qa/FINAL-CANDIDATE-VERIFICATION-356822c.md`, `docs/qa/evidence/evidence-356822c.jsonl`, `manifest-356822c.json`, `manifest-356822c.digest.txt`, `tests/certification/independent-final-review.test.ts` | **Unique QA evidence** for `356822c`; not in PR #10 |
| `repair/chat6-convergence-reconciliation` (PR #20) | `docs/quality/CHAT6-DEVELOPMENT-STATUS-CHECKPOINT-2026-12-23.md`, `docs/quality/CHAT6-FINAL-REPOSITORY-CLOSEOUT-REPORT.md` | **Unique Chat 6 checkpoint/closeout docs**; the DEF-001..011 repairs themselves are already in `e9f5cc3` |
| `phase8/api-hub-integration-review` (PR #6) | none | Fully incorporated |
| `phase9/chat3-integration-factory-design` (PR #7) | none | Fully incorporated (design preserved under `docs/design/phase9-integration-factory/`) |
| `phase9/api-hub-production-operations` (PR #9) | none | Fully incorporated |
| `phase9/chat3-cross-system-interop` (PR #13) | `scripts/generate-sbom.mjs` only | Content incorporated; duplicate script intentionally dropped |
| `phase9/chat3-resend-webhook` (PR #15) | none | Fully incorporated |
| `phase9/chat3-portfolio-inventory` (PR #18) | none | Fully incorporated |
| `repair/chat6-build-recovery` (PR #19) | none | Fully incorporated |
| `phase8/qa-certification` (PR #12) | none | Fully incorporated |
| `phase8/chat5-hub-convergence` (PR #5, merged) | none | Fully incorporated (my lane) |

### 4.2 Duplicate / superseded implementation

- `scripts/generate-sbom.mjs` — superseded by `scripts/sbom.mjs`; deliberately not carried into the convergence branch.
- No duplicate billing, cost, queue, receipt or connector implementation found; `transportCostRecords` was removed earlier so `apiCostEvents` remains the single cost authority.
- No competing AI Hub connector or parallel Core transport exists.

### 4.3 Shared-file conflicts

| PR | Branch | Mergeability | Note |
| --- | --- | --- | --- |
| #10 | `phase9/final-api-hub-convergence` | **MERGEABLE / CLEAN** | The integration candidate |
| #9 | `phase9/api-hub-production-operations` | **CONFLICTING** | Content already incorporated in #10 |
| #15 | `phase9/chat3-resend-webhook` | **CONFLICTING** | Content already incorporated in #10 |
| #20 | `repair/chat6-convergence-reconciliation` | **CONFLICTING** | Repairs already incorporated; only 2 docs unique |
| #6, #7, #8, #12, #13, #18, #19 | various | MERGEABLE | Content already incorporated in #10 |

`git merge-tree --write-tree main e9f5cc3` is clean; PR #10 has no conflict with `main`.

### 4.4 Contract incompatibilities

1. **AI Hub connector vs Hub ingress.** The AI Hub's committed connector (`packages/contracts/src/connectors.ts`, `connectors/api-hub/src/index.ts`) expects a **`POST /v1/operations`** endpoint with `ApiHubOperationRequestSchema` (`operationId`, `credentialRef`, `parameters`, `idempotencyKey`, `timeoutMs`, …). The Hub's actual governed ingress is **`POST /v1/dispatch`** with `{ envelope, body }` returning HTTP 202 + a signed receipt. These are **not the same contract**; formal agreement is requested (`AIHUB-10-CONNECTOR-CONTRACT`). The Hub's `/v1/operations/*` routes are an operator-token **monitoring** surface, not an invocation endpoint.
2. **Compliance Core surface.** Core publishes Convex **service functions** (`service.invokeComplianceService`, …) and **no HTTP URL**; `httpEndpointsDeclared: false`. Any assumed HTTP path is eliminated; the transport fails closed (`CORE_ENDPOINT_UNCONFIRMED`).
3. **Three version axes are distinct** and must not be conflated: Hub wire `1.0.0`/`v1`, Core API `v1`, schema `1.0.0`. The AI Hub connector carries its own `CONNECTORS_CONTRACT_VERSION = "v1"` and `contractVersion` field.

### 4.5 Missing regression tests

None identified in `e9f5cc3` for the defects fixed in this lane: `tests/security/admin-authorization-mfa-audit.test.ts` (12), `tests/security/durable-denial-audit.test.ts` (13), `tests/regression/chat6-repairs.test.ts` (26), `tests/integration/arma-product-onboarding.test.ts` (28), `tests/integration/product-registration-isolation.test.ts` (12) all pass in CI. The QA lane's `tests/certification/independent-final-review.test.ts` exists only on `phase8/qa-final-verification-356822c` (not in #10) — that is QA-lane evidence, not a gap in the product code.

### 4.6 Documentation differences

- `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` still lists `ARMA_OPERATOR_TOKEN` under Convex and omits `ARMA_TRUSTED_ISSUER` and the two kill switches (documented in my assignment-3 report; the repo doc itself is unchanged).
- `docs/qa/FINAL-CANDIDATE-VERIFICATION.md` in `e9f5cc3` is the `b0920cb` verification (NO-GO); the `356822c` verification lives on the QA branch.
- `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md` §8 now records the Chat 5 reconciliation (added by `e9f5cc3`).
- `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` (PR #8) is the newest cross-system contract record and is not in `e9f5cc3`.

### 4.7 Branches / PRs eligible for future cleanup (PM authorization required — nothing deleted or closed)

| PR | Branch | Recommendation |
| --- | --- | --- |
| #6 | `phase8/api-hub-integration-review` | Close as superseded by #10 |
| #7 | `phase9/chat3-integration-factory-design` | Close as superseded by #10 (design preserved) |
| #8 | `phase9/chat3-governed-product-implementation` | Close after cherry-picking `PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` |
| #9 | `phase9/api-hub-production-operations` | Close as superseded (CONFLICTING) |
| #12 | `phase8/qa-certification` | Close after the QA evidence is folded into #10 |
| #13 | `phase9/chat3-cross-system-interop` | Close as superseded |
| #15 | `phase9/chat3-resend-webhook` | Close as superseded (CONFLICTING) |
| #18 | `phase9/chat3-portfolio-inventory` | Close as superseded |
| #19 | `repair/chat6-build-recovery` | Close as superseded |
| #20 | `repair/chat6-convergence-reconciliation` | Close after cherry-picking the two Chat 6 docs |
| — | `phase8/qa-final-verification-356822c` (no PR) | Retain or fold QA evidence into #10 |
| #5 | `phase8/chat5-hub-convergence` (merged) | Retain (my lane's existing branch) |
| #16 | closed temp CI trigger | Already closed |

---

## 5. Cross-system interoperability (Assignment §6)

| System | Repository | Authority | Contract identifier | Version | Implementation status | Verification status | Blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **FSTS Compliance Core** | `thefsts/FSTS-COMPLIANCE-CORE` | Compliance state, decisions, evidence acceptance | `FSTS-COMPLIANCE-CORE-LIVE-SERVICE`; `wireToCoreVersion` | `1.0.0`, apiVersion `v1` | Hub→Core transport implemented (`packages/compliance-core-client/src/core-transport.ts`), fail-closed | **UNVERIFIED live** — static + in-process only | `CORE-46-DEPLOYMENT`, `CORE-46-AUTH-CONFIRM`, `CORE-46-CREDENTIAL-RESOLUTION`, `CORE-46-RECEIPT-KEY` |
| **QUALIVANTA** | `thefsts/qualivanta` | QA evidence, release assurance (`GOLD` ≠ accreditation) | `COMPLIANCE_CONTRACT_VERSION`; `fts-assurance-bridge/v1` | `1.0.0`; bridge `v1` **DRAFT** | Synthetic DEVELOPMENT identity committed (`qualivanta-development`, `svc-qualivanta-development`, `DEVELOPMENT` only, `secretMaterial: false`) | **UNVERIFIED** — repository not accessible from this lane (404) | QUALIVANTA owner sign-off on the bridge; repo access |
| **REGIVANTA** | `thefsts/regivanta` | Operational observations, incidents, drift, remediation tracking; **Cost Guard** for margin/profitability | `regivanta.compliance-core-exchange.v1` | `v1` — `PENDING_COMPLIANCE_CORE_PM_SPEC` | Receiving contract documented (`docs/integrations/REGIVANTA-RECEIVING-CONTRACT.md`), durable operational outbox implemented | **UNVERIFIED** — repository not accessible (404) | Core PM spec; repo access |
| **FSTS AI Hub** | `thefsts/fsts-ai-hub` | AI policy enforcement, AI execution cost | `COMPLIANCE_HUB_CONTRACT_VERSION`; `ApiHubOperationRequestSchema`; `CONNECTORS_CONTRACT_VERSION` | `v1` | Connector implemented and tested in AI Hub; transport injected (mock) | **VERIFIED STATIC** (cloned at `ecec63b`) — **not live-integrated** | `AIHUB-10-CONNECTOR-CONTRACT`, `AIHUB-10-ISSUER-KEY-ROTATION`, `AIHUB-10-SERVICE-IDENTITY`, `AIHUB-10-OPERATION-NAMES` |

**Authoritative architecture (unchanged):** `PRODUCT → GOVERNED SDK → ARMA API HUB → FSTS COMPLIANCE CORE`. Compliance Core decides; API Hub transports and governs; QUALIVANTA is independent verification; REGIVANTA is operational monitoring and financial governance; the AI Hub enforces policy and owns AI execution cost.

**QUALIVANTA–REGIVANTA Assurance Bridge V1 (`fts-assurance-bridge/v1`) is preserved.** It remains a direct QUALIVANTA ↔ REGIVANTA path and is **not** rerouted through the API Hub. Its status is DRAFT pending QUALIVANTA owner sign-off.

**Service identities confirmed:**
- Hub → Core principal: `CoreEndpointContract.serviceIdentityId` (the Hub's own principal).
- Originating signed identity: `GovernedRequest.serviceIdentityId` → `originatingServiceIdentityId` (+ `tenantId`), never the Hub's own Core principal.
- Approved binding: `CoreServiceTransportConfig.approvedOriginatingIdentities` — trusted configuration, never caller assertions. Unapproved identity → `AUTHENTICATION_FAILED`; unapproved tenant → `TENANT_DENIED`.
- Product identities: 5 reference manifests + synthetic `qualivanta-development`. No production identity created or activated.

**Registry facts (vendored, static):** 26 Core operations (19 routable, 7 unroutable), 22 Core scopes, 8 Hub scopes, 11 governed actions; 57-entry closed denial map (42 Core + 17 Hub codes), 30 Hub error aliases.

**Remaining integration blockers:** the 8 receiving-side blockers above plus the three inaccessible repositories.

---

## 6. Commercial infrastructure preparation (Assignment §7)

Reviewed against the owner-approved commercial infrastructure directive. **The API Hub must not become a separate billing engine.** Live billing remains disabled. No profitability or capacity claim is made.

| Capability | Existing in repo | Gap | Evidence |
| --- | --- | --- | --- |
| Customer-specific API metering | `apiUsageRecords` (usageId, requestId, vendorId, connectorId, systemId, serviceId, `tenantId?`, `customerRef?`, quantity, unitType, billingPeriod, idempotencyKey) | No customer-facing meter/aggregation surface; no metering API for a customer subscription | `convex/schema.ts:515` |
| Subscription entitlements | `connectorSubscriptions` (connector→vendor plan, lifecycle, monthlyBaseMinor) — **vendor-side**, not customer entitlements | No customer entitlement model (plan → allowed operations/quotas) | `convex/schema.ts:496` |
| Product and tenant attribution | `systemId`, `serviceId`, `tenantId?`, `customerRef?`, `correlationId`, `causationId` on usage and cost records; `productOnboardings` routing registry | `tenantId`/`customerRef` are optional; no mandatory attribution enforcement on the commercial path | `convex/schema.ts:515-583` |
| Request allowances | `quotaAllocations` (scope, scopeId, tenantId?, customerRef?, connectorId?, billingPeriod, limitQuantity, consumedQuantity, thresholdStatus) | Allowance enforcement is per quota row; no plan-derived allowance provisioning | `convex/schema.ts:600` |
| Quotas and concurrency | `quotaAllocations`, `usageBudgets`, `spendingLimits` (WARN/THROTTLE/BLOCK) | **No concurrency control** (no in-flight/per-tenant concurrency limit) | `convex/schema.ts:600-658` |
| Rate limits | `rateLimitWindows` (vendorId, connectorId, windowStart/End, limit, consumed) | Vendor-side rate limits only; no customer-facing rate-limit tier | `convex/schema.ts:584` |
| Credential isolation | `credentialVersions`, `serviceIdentities`, `capabilityGrants`, `credentialReference` is a name only; secret material rejected at validation; per-service credential binding on `/v1/dispatch` | No per-customer credential isolation model (credentials are per service identity, not per customer) | `convex/schema.ts:136-174`; `docs/architecture/...` |
| Pricing version history | `vendorPriceVersions` (pricingVersionId, vendorId, unitType, unitPriceMinor, currency, pricingSource, effectiveFrom/To) + `pricingVersionId` on every cost event | Vendor cost pricing only; no customer-facing sell-price version history | `convex/schema.ts:479` |
| Duplicate usage and charge prevention | `idempotencyRecords`, `nonceRecords`, durable idempotency on `/v1/dispatch`, one authoritative charge per `costEventId` (`apiCostEvents` unique by `costEventId`/`idempotencyKey`) | Strong at the transport level; no cross-period duplicate-usage reconciliation job | `convex/schema.ts:315-340, 544` |
| Durable receipts | `receiptRecords` (metadata only, `verificationKind: 'METADATA_ONLY'`), `costExportReceipts`, signed acceptance receipts on `/v1/dispatch` | Receipt signing requires `API_HUB_RECEIPT_SECRET` (fail-closed 503 today) | `convex/schema.ts:361, 775` |
| Financial reconciliation | `costReconciliations` (ambiguous cost events, status, resolution, resolvedBy/At), `costAnomalies`, `optimizationDecisions` | No invoice-to-usage reconciliation; REGIVANTA owns financial reconciliation | `convex/schema.ts:799, 659` |
| REGIVANTA Cost Guard | **Not in this repository** — owned by REGIVANTA (company/customer profitability, allocated infrastructure cost, contribution margin, budgets, forecasts, executive reporting) | Integration contract `regivanta.compliance-core-exchange.v1` is `PENDING_COMPLIANCE_CORE_PM_SPEC`; no live feed | `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md` |

**Boundary confirmed in code and docs:** the API Hub owns external API/connector/webhook/vendor cost; the AI Hub owns AI execution cost; REGIVANTA Cost Guard owns profitability, allocation and margin. The API Hub must not emit net profit, gross margin, contribution margin, MRR, ARR or company-wide operating cost. Money is integer minor units; floating-point monetary values are rejected.

**80 % gross margin planning target:** recorded as a **planning target only**. No verified profitability or capacity claim is made, and no live billing is enabled.

---

## 7. Bundle 2 regulatory intelligence (Assignment §8)

### 7.1 Existing regulatory integration capability

**None exists in the repository today.** Evidence (STATIC, `cand4` @ `e9f5cc3`):

| Keyword search | Files matched |
| --- | --- |
| `legiscan` | 0 |
| `openstates` | 0 |
| `data.gov` / `datagov` | 0 |
| `nvd` / `cve` | 0 |
| `eur-lex` / `eurlex` | 0 |
| `regulatory` | 18 files — all references to the **Compliance Core's regulatory authority**, not to a regulatory data connector |

The 18 `regulatory` matches are in `packages/compliance-core-client/src/index.ts`, `packages/observability/src/slo.ts`, `docs/architecture/COMPLIANCE-CORE-INTEGRATION.md`, `docs/security/DATA-CLASSIFICATION.md`, the connector kill-switch/emergency-shutdown runbooks, and the vendored Core handoff fixtures. They describe *who owns regulatory applicability* (Compliance Core), not an implemented data ingestion path.

### 7.2 Owner-reported config entries — reconciliation

| Config name | Present in repo code or config schema? | Status |
| --- | --- | --- |
| `DATA_GOV_API_KEY` | **No** — 0 matches in any `.ts`, `.md`, `.json`, `.example` file | Owner-reported only; **not wired** |
| `NVD_API_KEY` | **No** — 0 matches | Owner-reported only; **not wired** |
| `OPENSTATES_API_KEY` | **No** — 0 matches | Owner-reported only; **not wired** |

The consolidated env-var register on `e9f5cc3` contains **17 Convex env vars** and **47 `API_HUB_*` config names**; none of the three regulatory names is among them. No credential value was read, printed or reported.

### 7.3 Outstanding requirements for Bundle 2

1. **Open States must use API v3.** No v3 client exists; any future implementation must target API v3 explicitly (no v1/v2 fallback).
2. **LegiScan and EUR-Lex remain disabled pending approval.** No code, no config, no credential for either.
3. **Governed collection and transport only.** The API Hub's role is governed collection and transport; the Compliance Core remains the regulatory authority; the AI Hub provides governed advisory analysis; QUALIVANTA provides independent verification; REGIVANTA provides monitoring and financial governance.
4. **No new provider, no new database, no spending.** Any Bundle 2 connector must run on the approved infrastructure (`merry-mockingbird-631`) with the existing connector/kill-switch model and outbound delivery disabled by default.
5. **Credential handling.** Any key must live in the deployment's secret store, be referenced only by name (`credentialReference`), and never appear in git or chat.
6. **Data classification.** Regulatory source data must be classified under `docs/security/DATA-CLASSIFICATION.md` before ingestion.

**Bundle 2 status: NOT STARTED (0 % implemented).** All three config names are owner-reported and unwired.

---

## 8. Approved infrastructure only (Assignment §9)

| Check | Result | Evidence |
| --- | --- | --- |
| Approved chain | Convex → ARMA → `arma-api-hub` → `merry-mockingbird-631` | STATIC (`docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`, `docs/integration/PORTFOLIO-INTEGRATION-INVENTORY.md`, `infrastructure/development/README.md`) |
| Deployment reachable | `GET https://merry-mockingbird-631.convex.cloud/version` → **200**, `20261221T010119Z-bbaa04ba5dc8` | LIVE |
| No separate hosted sandbox | Confirmed — `docs/integration/SANDBOX-CONSOLIDATION-REPORT.md` records no sandbox-specific dependency; only one approved non-production environment | STATIC |
| No replacement database | Confirmed — the only database is the Convex deployment; no other DB config in the repo | STATIC |
| No unauthorized infrastructure | Confirmed — no `vercel.json`, `fly.toml`, `render.yaml`, `netlify.toml`, `Dockerfile`, `docker-compose`, `*.tf`, `wrangler.toml`, `railway.json` or `Procfile`; `infrastructure/*` are README placeholders only | STATIC |
| No deploy step in CI | Confirmed — `.github/workflows/ci.yml` is the only workflow; it runs `convex:guardrails` but has no `convex deploy` and no deploy step | STATIC |
| No unnecessary recurring costs | Confirmed — development tier only, $0 additional spend; production deliberately not selected | STATIC |
| Development / production isolation | Confirmed — `infrastructure/development|preview|production/README.md`; production is a placeholder and fail-closed; outbound delivery disabled by default | STATIC |
| Live billing | **Disabled** | STATIC |
| Local test execution vs live deployment | Local execution is permitted but is **not** live deployment verification. I did not run local tests (no Node 24/pnpm here); the exact-head CI run is the verification. | — |

---

## 9. Owner and administrative requirements (Assignment §10)

### 9.1 Authorization (approved)

| Person | FSTS role | Hub authorization model |
| --- | --- | --- |
| **Curtis Weems** | `FSTS_OWNER` | `principalAuthorizations` row: `principalType: 'HUMAN'`, `roles: ['admin']`, `global: true`, all environments |
| **Justin Thomas** | `FSTS_SUPER_ADMIN` | same shape (full administrative and QA rights) |

`FSTS_OWNER` and `FSTS_SUPER_ADMIN` are **not** role strings in code; both map to `HUMAN` + `roles: ['admin']` + `global: true`. A `SERVICE` principal can never be global (`convex/lib/authz.ts:88`).

### 9.2 Actual provisioning, authentication and MFA verification — reported separately from approval

| Item | Status | Evidence |
| --- | --- | --- |
| Authorization approval (owner decision) | **Approved** (owner directive) | Assignment record |
| Durable `principalAuthorizations` rows in `merry-mockingbird-631` | **NOT PROVISIONED** — no code path inserts them; only schema (`convex/schema.ts:200`) and read sites (`convex/lib/authz.ts:145`) | STATIC |
| Authentication (trusted issuer) | **NOT CONFIGURED** — `ARMA_TRUSTED_ISSUER` unset; `convex/auth.config.ts` intentionally absent (ADR-0005); guardrails report `auth.config.ts present: false` | STATIC |
| MFA enforcement in code | **IMPLEMENTED** — `hasMfaAssurance` (authz.ts:106), `requireMfaAssurance` (:126, `MFA_REQUIRED`), `requireGovernedAdminAuthority` (:260); reads OIDC `amr` (otp/totp/sms/mfa/hwk/swk/webauthn/passkey/u2f/phone) or `acr` (`mfa`/`aal2`) | STATIC |
| MFA verification (live, for either administrator) | **NOT VERIFIED** — no IdP, no live identity, no MFA claim observed | UNVERIFIED |
| Per-actor audit | **IMPLEMENTED** — same-transaction audit on `register`/`advanceState`/`setLifecycleState`; durable denied-administration audit (`convex/audit.ts:71`, `recordDeniedAdministration`) | STATIC + IN-PROCESS (25 tests) |
| Admin tests | **PASS** — `admin-authorization-mfa-audit.test.ts` 12 tests; `durable-denial-audit.test.ts` 13 tests | IN-PROCESS (CI) |

### 9.3 Required owner actions

1. Set `ARMA_TRUSTED_ISSUER` to the approved issuer that emits `amr`/`acr` MFA claims (and commit `convex/auth.config.ts` only when an approved IdP exists).
2. Insert the two `principalAuthorizations` rows (Curtis Weems, Justin Thomas) in `merry-mockingbird-631` with the exact shape above — this is the **only** way to create the first admin binding.
3. Provision the 17 Convex environment variables and the API/worker secrets (names in the assignment-3 register; the same secret must be set under both `ARMA_*_AUTH_TOKEN` and `API_HUB_DEV_*_AUTH_TOKEN` for queue, routing gate, receipts and operations).
4. Confirm an approved Node 24 host for the API server and worker.
5. Provide Convex deployment credentials (or run the deployment) for the exact-SHA development deploy.
6. Add `thefsts/FSTS-COMPLIANCE-CORE`, `thefsts/qualivanta`, `thefsts/regivanta` to the GitHub App installation (read-only).
7. Approve Bundle 2 data sources (Open States API v3; LegiScan and EUR-Lex remain disabled).

### 9.4 Remaining external dependencies

- Compliance Core PM: `CORE-46-DEPLOYMENT`, `CORE-46-AUTH-CONFIRM`, `CORE-46-CREDENTIAL-RESOLUTION`, `CORE-46-RECEIPT-KEY`.
- AI Hub PM: `AIHUB-10-CONNECTOR-CONTRACT`, `AIHUB-10-ISSUER-KEY-ROTATION`, `AIHUB-10-SERVICE-IDENTITY`, `AIHUB-10-OPERATION-NAMES`.
- QUALIVANTA owner: sign-off on `fts-assurance-bridge/v1`.
- REGIVANTA / Compliance Core PM: `regivanta.compliance-core-exchange.v1` spec.

---

## 10. Required final report (Assignment §11)

| Question | Answer | Basis |
| --- | --- | --- |
| **Development completion** | **≈ 90 %** | 1466 tests pass, 0 public functions, 187/187 guardrails, 30/30 typecheck, 19/19 build, 0 open defects, audit clean |
| **Internal production readiness** | **≈ 35 %** | Code is strong; deployment, secrets, IdP, admin rows, Node 24 host and live verification are all missing |
| **Commercial readiness** | **≈ 30 %** | Cost/metering primitives exist; entitlements, allowances, concurrency and customer attribution do not; live billing disabled |
| **Actual live integration readiness** | **≈ 10 %** | Zero live integrations; both Core and AI Hub transports fail closed |
| **Remaining blockers** | 8 P0 blockers (C5-P0-01…08) + 2 P1 + 1 P2 | §3.8 |
| **Remaining engineering hours** | **≈ 90–180 h** (estimate, excluding external blockers) | §3.15 |
| **Owner configuration requirements** | 7 owner actions | §9.3 |
| **Recommended next assignment** | **Owner-gated deployment enablement, not new development**: (1) grant the three repos read access; (2) provision credentials, secrets, issuer and the two admin rows; (3) confirm a Node 24 host; (4) deploy the exact candidate to `merry-mockingbird-631` under the documented non-destructive procedure and verify HTTP actions; (5) obtain the Core #46 and AI Hub #10 confirmations. No new feature development until these clear. | — |
| **GO / NO-GO recommendation** | **NO-GO for deployment, release or live integration.** The code candidate `e9f5cc3` is green and mergeable, but the approved development deployment has no HTTP actions, no credentials/secrets, no IdP, no admin bindings and no Node 24 host, and both external contracts are unconfirmed. | — |

### 10.1 Evidence classification summary

| Class | What it covers |
| --- | --- |
| **Independently verified (LIVE)** | `merry-mockingbird-631` `/version` 200 and HTTP-actions 404; `fsts-ai-hub` clone at `ecec63b` and its contract files; GitHub API repo listing and the three 404 failures; Convex CLI 1.52.0 |
| **Code-level / STATIC** | Exact SHAs, branch heads, mergeability, ahead/behind, CI results, guardrails, env-var register, schema tables, defect registers, contract JSON files, docs |
| **Mocked / IN-PROCESS** | All Vitest/convex-test suites (synthetic identities, synthetic keys, injected transports) |
| **Reported (not independently verified)** | Compliance Core, QUALIVANTA and REGIVANTA current SHAs and contract facts (from vendored registry and the Chat 2 confirmation report) |
| **Estimated** | Completion percentages, remaining engineering hours, readiness scores |
| **Unverified** | Live interoperability, live MFA for Curtis/Justin, customer metering, profitability/margin, Bundle 2 regulatory capability |

---

## 11. Standing restrictions — compliance (Assignment §12)

| Restriction | Status |
| --- | --- |
| No additional spending | **Honoured** — $0 spent |
| No paid upgrades | **Honoured** |
| No live billing | **Honoured** — billing disabled |
| No unauthorized deployment | **Honoured** — no deploy, no `convex deploy`, no `convex dev` |
| No `main` merge | **Honoured** — `main` unchanged at `7b07b89` |
| No force-push or history rewrite | **Honoured** |
| No branch deletion | **Honoured** |
| No competing billing platform | **Honoured** — API Hub is not a billing engine |
| No duplicate implementation | **Honoured** — no duplicate connector, transport, cost store or SBOM generator |
| No secret exposure | **Honoured** — no secret value read, printed or committed; token redacted |
| No fabricated verification or certification | **Honoured** — every claim carries an evidence class; no GOLD or compliance claim made |
| No new branch / PR | **Honoured** — report committed to my existing branch only |
| Did not modify Chat 1's convergence branch | **Honoured** |

---

## 12. STOP condition

All authorized work for this assignment is complete and safely checkpointed. This report is committed to my existing branch `phase8/chat5-hub-convergence`. No new development assignment has been started. **Paused at the owner gate**, awaiting the PM's direction and the owner actions listed in §9.3.
