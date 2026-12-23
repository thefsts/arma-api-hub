# ARMA API HUB — CHAT 5 — P0 INDEPENDENT ENGINEERING ASSESSMENT ADDENDUM

**Date:** December 23, 2026
**Repository:** `thefsts/arma-api-hub`
**Lane:** Chat 5 — deployment, infrastructure and administrative access readiness
**Assignment:** Independent engineering assessment of the entire ARMA API Hub and its responsibilities within the five FSTS infrastructure systems
**Baseline assessed:** PR #10 head `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` (worktree `/workspace/cand4`), `main` `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Additional spending:** $0 — no paid upgrade, no live billing, no new hosted sandbox, no deployment, no merge
**Relationship to the December 23 checkpoint:** this document **returns only new findings and missing requirements**. The checkpoint report `docs/status/CHAT5-P0-FULL-DEVELOPMENT-STATUS-CHECKPOINT-2026-12-23.md` (commit `0879dcc`, amended `b168e96`) already covers GitHub state, the 16-item development results, convergence reconciliation and the GO/NO-GO verdict. Nothing here repeats it.

**Evidence classes:** `STATIC` (read from an exact git object at `e9f5cc3`), `LIVE` (observed over the network), `GITHUB` (GitHub API response), `INFERRED` (stated as an inference, never as fact).

---

## 0. Method and scope boundary

The assessment was produced by reading the repository at `e9f5cc3` directly rather than by re-reading prior PM requirement documents. Every finding below carries a file and line reference that can be re-checked with `git show e9f5cc3:<path>`. Where a claim could not be proven from the code, it is labelled `INFERRED` or omitted.

Measured baseline of the codebase at `e9f5cc3`:

| Metric | Value | How measured |
| --- | --- | --- |
| Convex internal functions | **187** | `grep -rhoE "export const [a-zA-Z0-9_]+ = (internalQuery\|internalMutation\|internalAction)" convex/*.ts \| wc -l` |
| Convex public functions | **0** | `grep -rhoE "export const [a-zA-Z0-9_]+ = (query\|mutation\|action)\(" convex/*.ts \| wc -l` |
| Schema tables | **52** | `grep -cE "^  [a-zA-Z]+: defineTable" convex/schema.ts` |
| Schema indexes | **254** | `grep -cE "\.index\(" convex/schema.ts` |
| Convex source LOC | **14,180** | `cat convex/*.ts convex/lib/*.ts \| wc -l` |
| Non-test TypeScript LOC | **33,353** | `find convex apps packages -name "*.ts" -not -name "*.test.ts"` |
| Test LOC | **28,801** | `find tests packages -name "*.test.ts"` |
| Test files | **79** | `find . -name "*.test.ts"` |
| HTTP routes in `convex/http.ts` | **18** | `grep -nE "path: '" convex/http.ts` |
| API server routes in `apps/api` | **10** | `grep -nE "app\.(get\|post)\(" apps/api/src/app.ts` |
| Runbooks | **7** | `ls docs/runbooks/` |
| Documentation files | **70** | `find docs -name "*.md" \| wc -l` |
| Scheduled jobs (`crons.ts`) | **0** | `ls convex/crons.ts` → not found |
| `scheduler.runAt` / `runAfter` call sites | **0** | `grep -rn "scheduler.run" convex/*.ts` → no matches |

**Authoritative system boundaries preserved throughout this assessment.** API Hub = governed collection, transport, connector/webhook/vendor cost attribution, and durable evidence that a signal was emitted. Compliance Core = regulatory and compliance authority. AI Hub = governed advisory analysis and model execution. QUALIVANTA = independent verification. REGIVANTA = enterprise incident lifecycle, remediation, change management, allocation, margin, budgets and Cost Guard. Nothing below proposes that the API Hub adopt another system's authority.

---

## 1. Effective GitHub repository permissions (verified, not assumed)

The addendum asked for effective permissions to be verified rather than assumed. The following was tested directly.

| Probe | Command | Result | Class |
| --- | --- | --- | --- |
| Installation scope | `gh api installation/repositories --jq '.total_count, (.repositories[].full_name)'` | `total_count: 1` → **`thefsts/arma-api-hub` only** | GITHUB |
| Repo permission block | `gh api repos/thefsts/arma-api-hub --jq .permissions` | `admin:false, maintain:false, push:false, triage:false, pull:false` — an installation token does not populate this block; it is **not** evidence of read-only | GITHUB |
| Push | `git push https://x-access-token:$GITHUB_TOKEN@github.com/thefsts/arma-api-hub.git phase8/chat5-hub-convergence` | **succeeded** (`0879dcc..b168e96`) | LIVE |
| Issue read | `gh issue list --state all` | returns #14, #11 | GITHUB |
| Actions read | `gh run list` | returns runs; `gh run view --log` worked | GITHUB |
| Collaborator read | `gh api repos/.../collaborators` | returns `thefsts` (admin) | GITHUB |
| Branch protection read | `gh api repos/.../branches/main/protection` | **403 `Resource not accessible by integration`** | GITHUB |
| Rulesets read | `gh api repos/.../rulesets` | **`[]` — no rulesets configured** | GITHUB |
| Repo settings write | not attempted (out of scope) | — | — |
| Other repositories | `gh api installation/repositories` | not installed; private FSTS repos return 404 | GITHUB |

**Effective permission conclusion.** Within `thefsts/arma-api-hub` the integration can read code, issues, actions and collaborators, and can **push to existing branches** (proven twice this session). It cannot read branch protection, cannot administer the repository, and has **no access to any other repository**. Two operational consequences are recorded as findings:

- **F-01 (P1, security governance):** `main` has **no ruleset and no readable branch protection**. `gh api repos/thefsts/arma-api-hub/rulesets` returns `[]`. Any actor with push rights — including this integration — can push directly to `main`. The lane restriction "no main merge" is currently enforced by discipline only, not by the platform.
- **F-02 (P2, operational):** the integration cannot verify whether branch protection exists (403). An owner-side confirmation is required before any lane relies on protection as a control.

---

## 2. Repository state at assessment time (delta since the checkpoint)

| Ref | SHA | Change since checkpoint |
| --- | --- | --- |
| `main` | `7b07b89` | unchanged |
| PR #10 head (`phase9/final-api-hub-convergence`) | `e9f5cc3` | unchanged; `MERGEABLE` / `CLEAN` / `OPEN` |
| `phase8/chat5-hub-convergence` (this lane) | `b168e96` | my checkpoint commit |
| `phase9/chat3-governed-product-implementation` (PR #8) | `2552abf` | **advanced** — Chat 2 checkpoint added |
| `repair/chat6-convergence-reconciliation` (PR #20) | `76431ca` | **advanced** — Chat 6 checkpoint added |
| `phase9/chat7-provider-cost-inventory` | `fbab655` | **new branch** — Chat 7 provider/cost inventory (4 docs) |

The new Chat 7 inventory is directly relevant to §11 (duplication) and §12 (reuse): it confirms that **provider credentials and outbound calls currently live inside product repositories, not in the API Hub**, and that **no vendor pricing, subscription or usage rows are seeded in the repository** — every financial value is `UNKNOWN`, never zero. That is consistent with what I found independently in `convex/schema.ts` (`apiVendors`, `vendorPriceVersions`, `connectorSubscriptions`, `apiUsageRecords`, `apiCostEvents` exist but are unseeded).

---

## 3. How the API Hub supports the ten-stage FSTS operational workflow

The addendum asked for an assessment against the complete workflow. The table is the honest state at `e9f5cc3`.

| # | Stage | What exists in the Hub | What is missing | Verdict |
| --- | --- | --- | --- | --- |
| 1 | **Detection** | `convex/observability.ts` event kinds, `recordOperationalEvent` (:501), `recordServiceOperationalEvent` (:554), `recordComponentHealth` (:685), `recordDependencyHealth` (:343), `computeSloWindow` (:371), `detectAnomaly` (`convex/costOptimization.ts:100`), `/v1/operations/events` POST (`apps/api/src/app.ts:813`) | **No internal emitter anywhere.** The only caller of `recordServiceOperationalEvent` in the whole repository is the HTTP ingress at `convex/http.ts:765`. `CREDENTIAL_EXPIRING`, `INCIDENT_OPENED`, `INCIDENT_RESOLVED`, `KILL_SWITCH_ENGAGED`, `VENDOR_SHUTDOWN_ACTIVATED`, `SPENDING_LIMIT_*`, `RECONCILIATION_REQUIRED` are **declared but never emitted** (`grep -rn "CREDENTIAL_EXPIRING" convex/*.ts` → only `observability.ts` and `validators.ts`). No scheduler, so no periodic probe. | **PARTIAL — push-only, no self-detection** |
| 2 | **Durable incident or defect** | `incidentOpenedExportSchema` / `incidentResolvedExportSchema` in `packages/contracts/src/regivanta.ts`; `operationalOutbox` table; `enqueueOperationalExport` (`observability.ts:1100`) | Nothing enqueues an incident export; nothing emits the event that would. No defect entity in the Hub — **correct by boundary** (REGIVANTA owns incident lifecycle) — but there is no wired handoff to REGIVANTA. | **CONTRACT ONLY** |
| 3 | **Investigation** | `getTraceByCorrelation` (:151), `listFailuresByWindow` (:198), `getDependencyHealth` (:230), `getServiceHealth` (:258), `getSloWindows` (:395), `listOperationalEvents` (:637), `listOperationalOutbox` (:1486), `listOperationalOutboxAttempts` (:1528) | All are `internalQuery` with **no operator surface**. `apps/console` is a 64-line static shell (`apps/console/src/shell.ts`) with seven placeholder cards and no backend. No correlation across systems, no evidence bundle export. | **PRIMITIVES ONLY** |
| 4 | **Notification** | `operationalOutbox` + `claimDueOperationalExports` (:1191) + `recordOperationalDeliveryAttempt` (:1265) + `acknowledgeOperationalExport` (:1370) | **No dispatcher.** `grep -rn "claimDueOperationalExports" apps/ packages/ convex/` returns only its definition. No sender, no email/Slack/pager transport, no escalation, no on-call routing. | **NOT IMPLEMENTED END-TO-END** |
| 5 | **Repair recommendation** | `packages/governed-product-adapters/src/ai-hub-integration.ts` (gate denial mapping, decision surface `UNCONFIRMED` at :97) | Adapter is exported from `packages/governed-product-adapters/src/index.ts` and **never invoked** by `convex/` or `apps/`. No operation contract for "request advisory analysis". | **NOT WIRED** |
| 6 | **Authorized repair PR** | Nothing in the Hub | No GitHub client in the Hub. TAYA carries a product-local `GITHUB_PERSONAL_ACCESS_TOKEN` path (Chat 7 P13). No governed operation exists for "open a PR against an allow-listed repository". | **OUT OF HUB SCOPE — no governed path** |
| 7 | **Independent QA** | `packages/governed-product-adapters/src/qualivanta-integration.ts` — `evaluateQaEvidence` (:179), `toGovernedQaEvidenceRecord` (:303), `QA_VERIFICATION_MAX_AGE_MS` (:30), `BRIDGE_V1_CONTRACT_ID = 'fts-assurance-bridge/v1'` (:39) | Not invoked by runtime code. QUALIVANTA repository is inaccessible (404), so the counterparty contract cannot be verified. | **LIBRARY ONLY** |
| 8 | **Authorized release** | `.github/workflows/ci.yml` — verify only | **No deploy step**, no environment protection, no ruleset, no approval gate (rulesets `[]`). Release is entirely manual. | **MANUAL** |
| 9 | **Monitoring** | `packages/observability/src/{slo,telemetry,trace,health,retention,outbox}.ts`; `/v1/metrics` Prometheus text (`apps/api/src/app.ts:387`); `/v1/operations/readiness` (:921) | `/v1/metrics` is **in-process counters only**, unauthenticated, lost on restart. **No OpenTelemetry anywhere** (`grep -rn "OTEL"` → zero matches in the whole repository, including `packages/config`). No alert rules, no scrape config, no dashboards, no log shipping. `computeSloWindow` and `recordDependencyHealth` must be called by hand. | **PARTIAL — no exporter, no alerting** |
| 10 | **Verified closure or reopening** | `incidentResolvedExportSchema`; `acknowledgeOperationalExport` (ack is per-export, idempotent, conflict-safe) | No closure state machine, no reopening path, no verification record tying a closure to QA evidence. `INCIDENT_RESOLVED` is never emitted. | **CONTRACT ONLY** |

**Workflow verdict.** The Hub supports **stage 3 and stage 9 as primitives**, **stage 1 only as an inbound push**, and **stages 2, 4, 5, 7, 10 as unwired contracts**. Stages 6 and 8 are correctly outside the Hub but have no governed path at all. The end-to-end workflow **cannot run today** — not because the design is wrong, but because four small pieces of glue (an internal emitter, a cron, an outbox dispatcher, an operator read surface) are absent. That is the single most important conclusion of this assessment, and it is also the cheapest to fix.

---

## 4. Recommendation register — format

Each recommendation carries the nine attributes the addendum requires: **Priority**, **Evidence and exact implementation references**, **Existing reusable code**, **Proposed technical solution**, **Responsible system and development lane**, **Estimated remaining engineering hours**, **Security implications**, **Dependencies**, **Impact on January readiness**. Priorities are assigned on engineering risk, not on PM instruction.

Hours are engineering hours for one competent TypeScript/Convex engineer, excluding review latency and excluding owner-side configuration time. They are estimates, labelled as such.

---

## 5. Item 1 — Important functionality we are missing

### REC-01 — No internal detection: the Hub cannot raise its own operational events
- **Priority:** P0
- **Evidence:** `convex/observability.ts:501` `recordOperationalEvent` and `:554` `recordServiceOperationalEvent` are called from exactly one place in the repository — `convex/http.ts:765`. `grep -rn "CREDENTIAL_EXPIRING" convex/*.ts` returns only the enum declaration (`convex/lib/validators.ts:427`, `convex/observability.ts:461`) and a severity map (`:478`); **no emitter**. The same is true for `KILL_SWITCH_ENGAGED`, `VENDOR_SHUTDOWN_ACTIVATED`, `SPENDING_LIMIT_WARNING|THROTTLED|BLOCKED`, `RECONCILIATION_REQUIRED`, `INCIDENT_OPENED`, `INCIDENT_RESOLVED`. `convex/killSwitches.ts:81` `engage` writes only to `killSwitches` — no audit row and no operational event.
- **Reusable:** the event vocabulary and severity map already exist (`convex/observability.ts:455-500`); `writeAuditEvent` (`convex/lib/audit.ts:55`) is already imported by five modules; the outbox enqueue (`observability.ts:1100`) already accepts these event kinds.
- **Solution:** add an internal `emitOperationalSignal` helper that writes the audit row and enqueues the outbox export in the **same transaction**, then call it from the four places that already change safety-relevant state: `killSwitches.engage`/`release`, `costControls.activateShutdown`/`releaseShutdown` (`convex/costControls.ts:509`, `:548`), `credentials.revoke`/`retire` (`convex/credentials.ts:101`, `:125`), `serviceIdentities.revoke` (`convex/serviceIdentities.ts:92`), and `evaluateSpendingLimit` (`costControls.ts:365`). No new tables.
- **Owner:** API Hub, Chat 5 (infrastructure) with Chat 6 (control-plane) review.
- **Hours:** 10–14 h including tests.
- **Security:** positive. Today a kill-switch engagement leaves **no audit trail**; this closes that gap. The helper must never accept a caller-supplied actor — the actor must be derived server-side, as `productOnboardings.ts:379` already does.
- **Depends:** nothing. Can start immediately.
- **January impact:** **HIGH.** Without it, stage 1 of the workflow is entirely dependent on an external system pushing events, and a kill switch can be engaged with no record.

### REC-02 — No scheduler: every maintenance, probe and dispatch path is manual
- **Priority:** P0
- **Evidence:** `ls convex/crons.ts` → **file does not exist**. `grep -rn "scheduler.runAt\|scheduler.runAfter" convex/*.ts` → **zero matches**. The functions that need a clock all exist and are all unscheduled: `purgeExpiredObservations` (`observability.ts:426`), `purgeExpiredOperationalEvents` (:957), `purgeExpiredOperationalOutbox` (:1588), `computeSloWindow` (:371), `recordDependencyHealth` (:343), `idempotency.purgeExpired` (`convex/idempotency.ts:104`), `nonces.purgeExpired` (`convex/nonces.ts:76`), `resendWebhooks.purgeExpiredResendWebhooks` (`convex/resendWebhooks.ts:948`), `jobQueue` lease reclamation.
- **Reusable:** `thefsts/TAYA` `convex/crons.ts` is a working FSTS precedent for exactly this pattern (`cronJobs()`, `crons.interval`, `crons.daily`, calling `internal.*` functions) — the same Convex version family, so the pattern transfers directly.
- **Solution:** add `convex/crons.ts` with five jobs: (a) every 1 min — reap expired leases and dispatch due outbox rows; (b) every 5 min — `recordDependencyHealth` for each registered dependency; (c) every 15 min — `computeSloWindow` for the current window; (d) daily 02:00 UTC — all purge functions with a bounded batch size; (e) hourly — a readiness snapshot. Every job must be idempotent and bounded (`take(200)` style), because Convex cron invocations are not exactly-once.
- **Owner:** API Hub, Chat 5.
- **Hours:** 8–12 h.
- **Security:** neutral-to-positive. Purge jobs reduce the blast radius of a data-exfiltration event. The cron must call only `internal.*` functions — never introduce a public function to make a cron reachable.
- **Depends:** REC-01 for the dispatch job to have anything to send; REC-03 for the dispatcher itself.
- **January impact:** **HIGH.** This is the single highest-leverage missing file in the repository.

### REC-03 — The operational outbox has no dispatcher
- **Priority:** P0
- **Evidence:** `convex/observability.ts:1191` `claimDueOperationalExports`, `:1265` `recordOperationalDeliveryAttempt`, `:1370` `acknowledgeOperationalExport` are fully implemented, lease-fenced and idempotent. `grep -rn "claimDueOperationalExports\|recordOperationalDeliveryAttempt\|acknowledgeOperationalExport" --include=*.ts apps/ packages/ convex/` returns **only their definitions in `convex/observability.ts`**. No worker, no HTTP route, no cron calls them. `docs/operations/DURABLE-OPERATIONAL-DELIVERY.md` documents the lifecycle that nothing drives.
- **Reusable:** the outbox state machine, lease fencing, backoff (`OUTBOX_MAX_BACKOFF_MS = 300_000`, `:999`), attempt cap (`OUTBOX_MAX_ATTEMPTS = 20`, `:1001`) and the acknowledgement contract (`packages/contracts/src/regivanta.ts:282` `operationalExportAckSchema`) are all done. `apps/worker/src/loop.ts` `createWorkerLoop` is a single-flight, graceful-drain poll loop that can host the dispatcher without modification.
- **Solution:** add a `dispatchOperationalOutbox` internal mutation (claim a bounded batch → return rows) plus a worker tick in `apps/worker` that posts each row to a REGIVANTA-configured endpoint with a bearer credential, then records the attempt and honours the ack. Fail closed when the endpoint or credential is unset, exactly as `apps/worker/src/main.ts` already does for the governed boundary (`boundary === null` → idle).
- **Owner:** API Hub, Chat 5 (runtime) with Chat 3 (contracts) for the ack wire format.
- **Hours:** 16–24 h including a contract test against `operationalExportAckSchema`.
- **Security:** the dispatcher holds an outbound credential. It must be a **separate** credential from `ARMA_QUEUE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN` and `ARMA_OPERATIONS_AUTH_TOKEN`, following the least-privilege separation already documented at `convex/http.ts:15-21`. Payloads are already digest-only / metadata-only by contract (`packages/contracts/src/regivanta.ts`), so no customer content leaves the Hub.
- **Depends:** REC-02 (cron) or an always-on worker; REGIVANTA endpoint and credential (owner action).
- **January impact:** **HIGH.** Stage 4 of the workflow does not exist without it.

### REC-04 — No operator read surface: the console is a static shell
- **Priority:** P1
- **Evidence:** `apps/console/src/shell.ts` is 64 lines; `CONSOLE_SECTIONS` lists seven intended surfaces (Service Registry, Connections, Contracts, Webhooks, Connector Health, Kill Switches, Audit) as **static HTML cards** rendered by `renderConsoleShell()`. There is no console backend, no data binding, no authentication. Every operational read today requires calling an `internalQuery` through the Convex dashboard or an authenticated HTTP route with a bearer token.
- **Reusable:** `packages/ui` (design tokens), the ten `apps/api` routes, and the seven `internalQuery` read functions in `convex/observability.ts` already return exactly the shapes the console needs.
- **Solution:** do **not** build a rich console. Add a single read-only, operator-token-authenticated HTML view served by `apps/api` (one route, `/v1/operations/overview`) that renders the seven sections from the existing queries, with the same `operatorTokenMatches` guard used at `apps/api/src/app.ts:814`. No privileged credential in the browser, consistent with the shell's own stated rule.
- **Owner:** API Hub, Chat 5.
- **Hours:** 12–16 h.
- **Security:** read-only, metadata-only, operator-token gated. Must never render secret values; the existing `redactMetadata` (`packages/observability/src/index.ts:101`) and `convex/lib/redaction.ts` should be applied server-side before rendering, not in the browser.
- **Depends:** REC-01/REC-02 for the data to be meaningful.
- **January impact:** **MEDIUM.** Operators can work through the Convex dashboard for a short window; this is a quality-of-life and error-reduction item, not a blocker.

### REC-05 — No credential expiry, and no rotation automation
- **Priority:** P1
- **Evidence:** `convex/credentials.ts` exports `listByService` (:19), `getByKeyId` (:33), `createVersion` (:49), `activate` (:75), `retire` (:101), `revoke` (:125), `listByState` (:148). `grep -n "expiresAt" convex/credentials.ts convex/serviceIdentities.ts` → **no matches**: there is no expiry field and no expiry check anywhere. `CREDENTIAL_EXPIRING` exists as an event kind (`convex/lib/validators.ts:427`) and is never emitted. The runbook `docs/runbooks/CREDENTIAL-REVOCATION.md` describes revocation, not expiry.
- **Reusable:** versioning, activation, retirement and revocation already exist — the hard part of rotation is done. `writeAuditEvent` is available for the audit trail.
- **Solution:** add an optional `expiresAt` to `credentialVersions` and `serviceIdentities` with an index, a daily cron sweep that emits `CREDENTIAL_EXPIRING` at a configurable lead time, and a **fail-closed** verification path that rejects an expired credential with `CREDENTIAL_REVOKED`/`TERMINAL` (the error code already exists at `convex/lib/errors.ts:19`). Rotation itself stays a human action.
- **Owner:** API Hub, Chat 5 with Chat 6 (authz).
- **Hours:** 10–14 h.
- **Security:** positive and material. An unrotated credential currently has no automatic expiry signal.
- **Depends:** REC-01, REC-02.
- **January impact:** **MEDIUM.** Not required for a single-operator internal pilot; required before any credential is shared with a second party.

---

## 6. Item 2 — Functionality required before internal production

### REC-06 — The HTTP surface is not live: no HTTP actions are deployed
- **Priority:** P0
- **Evidence:** `LIVE` probe of the approved development deployment: `GET https://merry-mockingbird-631.convex.site/version` → **404** `This Convex deployment does not have HTTP actions enabled.` The same 404 is returned for `/queue/jobs`, `/healthz` and the site root. `GET https://merry-mockingbird-631.convex.cloud/version` → **200** `20261221T010119Z-bbaa04ba5dc8`. `convex/http.ts` defines **18 routes**; none of them is reachable in the deployed environment.
- **Reusable:** `convex/http.ts` is complete and guarded; `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` records the deployment procedure.
- **Solution:** the deployment must be re-pushed from a commit that includes `convex/http.ts` with the required bearer secrets set (`ARMA_QUEUE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`, `ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`). Every route fails closed when its token is unset (`convex/http.ts:74-81`), so setting the tokens is a prerequisite, not an afterthought.
- **Owner:** **Owner action** (deployment is outside this lane's authorization) + Chat 5 to verify.
- **Hours:** 2–4 h of engineering verification after the owner deploys; the deployment itself is owner-gated.
- **Security:** enabling HTTP actions exposes 18 bearer-authenticated routes. Each already fails closed. The two Resend routes are signature-verified (`convex/resendVerifier.ts`) and the kill switches default to disabled.
- **Depends:** owner deployment authorization; five bearer secrets.
- **January impact:** **CRITICAL.** Without HTTP actions the durable queue, receipts, operations and Resend webhook surfaces are all unreachable. This alone blocks any internal production claim.

### REC-07 — No identity provider: ADR-0005 Option 2 leaves the control plane with no human authentication
- **Priority:** P0
- **Evidence:** `convex/lib/authz.ts` `getVerifiedSubject` requires `ctx.auth.getUserIdentity()` with `issuer === ARMA_TRUSTED_ISSUER`; no `convex/auth.config.ts` is committed. All 187 Convex functions are internal, so the control plane is reachable only from inside Convex or from the bearer-token HTTP routes. `hasMfaAssurance` (`authz.ts:106`) and `requireMfaAssurance` (`:126`) are implemented and tested but cannot be exercised without an issuer.
- **Reusable:** the entire authorization model — `principalAuthorizations`, roles `admin|operator|service|viewer`, the `global` grant, the SERVICE-cannot-be-global rule (`authz.ts:88`), MFA assurance from `amr`/`acr`, `requireGovernedAdminAuthority` (`:260`), and the durable denial audit (`convex/audit.ts:71`) — is implemented and waiting.
- **Solution:** owner selects and configures an OIDC issuer, commits `convex/auth.config.ts` (or sets the equivalent deployment configuration), and creates the two durable principal authorizations (Curtis Weems `FSTS_OWNER`, Justin Thomas `FSTS_SUPER_ADMIN`) with MFA-assured grants. No code change is required if the issuer emits `amr` or `acr`; a small mapping is required otherwise.
- **Owner:** **Owner action**; Chat 5 verifies.
- **Hours:** 4–8 h of engineering verification; issuer configuration is owner time.
- **Security:** this is the control that makes every other authorization decision meaningful. Until it exists, "authorized" means "holds a bearer token".
- **Depends:** owner decision on the IdP; MFA enrolment for both principals.
- **January impact:** **CRITICAL.**

### REC-08 — No deployment automation and no environment separation
- **Priority:** P0
- **Evidence:** `.github/workflows/ci.yml` has one job, `Verify (Node 24 / pnpm)`, with eleven steps and **no deploy step**. `infrastructure/development|preview|production/README.md` are placeholders; only one non-production environment exists (`merry-mockingbird-631`). `grep -rniE "vercel|fly|render|netlify|dockerfile|terraform|wrangler|railway|procfile"` → no infrastructure-as-code of any kind.
- **Reusable:** the CI job is already a complete gate (`format:check`, `lint`, `typecheck`, `convex:guardrails`, `test`, `build`, `secret:scan`, `deps:check`); it can be reused verbatim as a pre-deploy gate.
- **Solution:** a `workflow_dispatch`-only deploy workflow with an environment-scoped secret and a manual approval, gated on the verify job. No automatic deploy on merge. This preserves the "no unauthorized deployment" restriction while making an authorized deployment repeatable instead of manual.
- **Owner:** API Hub, Chat 5, **owner approval required to add the workflow**.
- **Hours:** 8–12 h.
- **Security:** a deploy workflow is a privileged path. It must use a `workflow_dispatch` trigger, an environment with required reviewers, and a scoped `CONVEX_DEPLOY_KEY` stored as an environment secret — never a repository-level secret readable by pull requests.
- **Depends:** owner decision on the deployment host; REC-06.
- **January impact:** **HIGH.** Manual deployment is the largest source of avoidable error in the remaining window.

### REC-09 — CI does not run `convex:typecheck`, and has no coverage gate
- **Priority:** P1
- **Evidence:** `package.json:27` `validate` includes `pnpm convex:typecheck`. `.github/workflows/ci.yml` runs the individual steps and **omits `convex:typecheck`** — `grep -n "convex:typecheck" .github/workflows/ci.yml` → no match. `vitest.config.ts:42` configures a `coverage` block with **no `thresholds`**, and CI never runs `--coverage`.
- **Reusable:** the script already exists; the guardrails script (`scripts/convex-guardrails.mjs`) is already a CI step and already enforces "0 public functions".
- **Solution:** add one step to `ci.yml` (`run: pnpm convex:typecheck`), and add a coverage threshold that reflects the current measured floor rather than an aspirational target (ratchet, do not leap). Also add `pull_request` for all branches, not only `main`, so long-lived lane branches get feedback before a PR exists.
- **Owner:** API Hub, Chat 5.
- **Hours:** 2–3 h.
- **Security:** neutral. Positive in that generated-binding drift is caught before merge.
- **Depends:** none.
- **January impact:** **MEDIUM.** Cheap, immediate, zero risk.

### REC-10 — No branch protection on `main`
- **Priority:** P1
- **Evidence:** `gh api repos/thefsts/arma-api-hub/rulesets` → **`[]`**. `gh api repos/thefsts/arma-api-hub/branches/main/protection` → **403 `Resource not accessible by integration`** (cannot confirm protection exists). `allow_merge_commit`, `allow_squash_merge`, `allow_rebase_merge` are all `true`.
- **Reusable:** the CI job already provides the required status check.
- **Solution:** an owner-configured ruleset on `main` requiring: pull request, one approval, the `Verify (Node 24 / pnpm)` check, linear history, and blocked force-push and deletion. This makes the lane restriction "no main merge, no force-push" a platform control rather than a promise.
- **Owner:** **Owner action** (repository administration is outside this integration's scope).
- **Hours:** 0 engineering hours; owner configuration.
- **Security:** high value. Today any push-capable actor can write to `main`.
- **Depends:** owner action.
- **January impact:** **MEDIUM-HIGH.** Directly protects the convergence candidate from accidental history damage during the January window.

---

## 7. Item 3 — Functionality required before commercial release

### REC-11 — No subscription entitlement model
- **Priority:** P1 (commercial), FUTURE (internal)
- **Evidence:** `convex/schema.ts` has `connectorSubscriptions` (:496), `quotaAllocations` (:600), `usageBudgets` (:622), `spendingLimits` (:640) and `rateLimitWindows` (:584). There is **no** table or function that answers "is customer X entitled to operation Y on plan Z". `grep -rn "entitle" convex/*.ts` → no matches.
- **Reusable:** `quotaAllocations` and `usageBudgets` already carry tenant scoping and integer minor-unit money; `apiUsageRecords` (:515) already carries `tenantId`, `customerRef`, `billingPeriod`, `correlationId`, `idempotencyKey`.
- **Solution:** one `entitlements` table keyed by `(tenantId, productId, operationId)` with a plan reference and an effective window, plus a single `assertEntitlement` check at the same point where `consumeQuota` is already called (`convex/costControls.ts:155`). Keep it a **gate**, not a billing engine — no price, no invoice, no charge.
- **Owner:** API Hub, Chat 5 with REGIVANTA for plan definition.
- **Hours:** 24–32 h.
- **Security:** an entitlement check is an authorization decision and must fail closed. It must never be satisfiable by a caller-supplied plan field.
- **Depends:** REGIVANTA plan catalogue (does not exist); owner decision on plan shape.
- **January impact:** **LOW** for internal production; **HIGH** for commercial release.

### REC-12 — No tenant-scoped credential isolation proof
- **Priority:** P1
- **Evidence:** `convex/credentials.ts` stores credential versions keyed by service (`listByService`, `:19`). Tenant scoping exists on usage and cost records (`schema.ts` `apiUsageRecords`, `apiCostEvents` carry optional `tenantId`/`customerRef`), but credential records are **service-scoped, not tenant-scoped**. The AI Hub connector contract explicitly carries a `credentialRef` per request (`/workspace/aihub/packages/contracts/src/connectors.ts:26`), so the reference is tenant-supplied at the boundary.
- **Reusable:** `convex/lib/authz.ts` `requireTenantScope` and `requireEnvironment` already exist; `convex/credentials.ts` versioning already supports per-credential lifecycle.
- **Solution:** bind each credential version to a `tenantId` (nullable for platform-owned credentials) and enforce that a request's `credentialRef` resolves to a credential whose tenant matches the request's authenticated tenant. Reject mismatches with the existing `FORBIDDEN` code so the denial audit captures them.
- **Owner:** API Hub, Chat 5 with Chat 6.
- **Hours:** 12–18 h.
- **Security:** **material.** Today the isolation between two customers' provider credentials is not enforced at the credential lookup.
- **Depends:** REC-07 (a real authenticated subject to compare against).
- **January impact:** **LOW** for a single-tenant pilot; **BLOCKING** for a second customer.

### REC-13 — No pricing version history surface
- **Priority:** P2
- **Evidence:** `vendorPriceVersions` exists (`convex/schema.ts:479`) and `apiCostEvents` preserves the price version that applied (comment at `schema.ts:466`). There is no query that returns "which price applied to this usage record, and what changed when". `grep -nE "export const" convex/costVendors.ts` shows vendor lifecycle management but no price-history read.
- **Reusable:** the table and the immutability rule already exist; `docs/architecture/API-COST-AND-USAGE-GUARD.md` fixes the integer-minor-unit rule.
- **Solution:** one `internalQuery` `listPriceHistory(vendorId)` plus a per-usage-record price-version join in the existing cost export path. No new table.
- **Owner:** API Hub, Chat 5.
- **Hours:** 6–8 h.
- **Security:** read-only, metadata-only.
- **Depends:** vendor price rows must actually be seeded (currently **zero** — Chat 7 confirms every financial value is `UNKNOWN`).
- **January impact:** **NONE.**

### REC-14 — No durable customer-facing receipt
- **Priority:** P2
- **Evidence:** `costExportReceipts` (`schema.ts:775`) records that an export happened; `apiCostEvents` carries `auditRef` (`convex/costEvents.ts:217`). There is no customer-addressable, signed, idempotent receipt for "your request was metered at this price". The Hub's signed receipts are for **acceptance** (`API_HUB_RECEIPT_SECRET`, fail-closed 503 `RECEIPT_SIGNING_NOT_CONFIGURED`) and for **Core receipt verification**, not for billing.
- **Reusable:** the signing infrastructure, key-id handling and `verifySignedReceipt` in `@arma/compliance-core-client` are reusable; `costExportReceipts` is the natural anchor.
- **Solution:** defer. When REGIVANTA defines the billing handoff, the receipt should be issued by REGIVANTA, not by the Hub — the Hub owns the cost event, not the charge. This recommendation is recorded to **prevent** the Hub from growing a receipt type it should not own.
- **Owner:** REGIVANTA (owner of financial reporting); API Hub supplies the event.
- **Hours:** 0 h in the Hub.
- **Security:** boundary preservation. Emitting a customer-facing financial receipt from the Hub would blur the cost-ownership boundary locked in `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`.
- **Depends:** REGIVANTA contract.
- **January impact:** **NONE.**

### REC-15 — Live billing must stay disabled, and there is no kill switch for it
- **Priority:** P1 (as a guard)
- **Evidence:** no billing code exists in the Hub — consistent with the boundary. `API_HUB_OUTBOUND_DELIVERY_DISABLED` and `API_HUB_CONNECTOR_DELIVERY_DISABLED` default to `false`-safe and are read at `convex/resendWebhooks.ts:169-172`. There is no equivalent flag that would prevent a future billing integration from being switched on accidentally.
- **Reusable:** the `killSwitches` table and `costControls.activateShutdown` (:509) already provide the mechanism.
- **Solution:** when (and only when) a billing handoff is designed, gate it behind a `booleanFlag()` in `packages/config` that defaults to disabled, following the strict `booleanFlag()` helper at `packages/config/src/index.ts:18-27`, and add a guardrail assertion that no billing module is imported while the flag is false.
- **Owner:** API Hub, Chat 5.
- **Hours:** 2 h at the time the billing work is scheduled; 0 h now.
- **Security:** prevents an accidental financial side effect.
- **Depends:** none.
- **January impact:** **NONE.**

---

## 8. Item 4 — Architectural weaknesses

### REC-16 — Two independent queue implementations
- **Priority:** P1
- **Evidence:** `convex/jobQueue.ts` implements a lease-fenced durable job queue (`enqueue` :352, `reschedule` :476, `reserve` :608, `ack` :717, `deadLetter` :759, `hold` :801, `holdForReconciliation` :848, `release` :888) with `MAX_SWEEP = 200` (:51) and `MAX_PAYLOAD_BYTES = 65_536` (:49). `convex/webhooks.ts` implements a **second** delivery queue (`enqueueDelivery` :156, `recordAttempt` :192, `deadLetter` :232, `listDueDeliveries` :252) over a different table with no lease generation, no fencing and no reconciliation disposition.
- **Reusable:** `jobQueue.ts` is the stronger implementation; `webhooks.ts` predates it.
- **Solution:** collapse `webhooks.ts` delivery onto `jobQueue` as a job kind, keeping the webhook-specific endpoint and attempt tables as read models. Do **not** delete the webhook tables — they are referenced by tests and by the delivery audit trail.
- **Owner:** API Hub, Chat 6 (control plane) with Chat 5 review.
- **Hours:** 16–24 h including migration of existing tests.
- **Security:** one queue means one fencing model and one place to audit. Two queues means two chances to double-deliver.
- **Depends:** none, but it is a refactor — schedule it outside the January window.
- **January impact:** **NEGATIVE if attempted in January.** Defer.

### REC-17 — Lease reclamation depends on inbound traffic
- **Priority:** P1
- **Evidence:** `reclaimExpiredLeases` is defined at `convex/jobQueue.ts:527` and called **only** from `reserve` at `:643`. `grep -rn "reclaimExpiredLeases" convex/` returns those two sites. If no worker reserves a job, an expired lease is never reclaimed; the job sits in `RESERVED` with a dead lease owner until traffic resumes.
- **Reusable:** the reclamation function is correct and bounded; the unscoped operator sweep already exists (`:525` comment, `:639-643`).
- **Solution:** call `reclaimExpiredLeases` from the REC-02 cron (every minute, unscoped operator sweep, bounded), and keep the in-reserve call as a fast path.
- **Owner:** API Hub, Chat 5.
- **Hours:** 2–3 h.
- **Security:** neutral. The existing partition rule ("a scoped sweep must never reclaim another partition's lease", `:523`) must be preserved — the cron sweep must be the unscoped operator form.
- **Depends:** REC-02.
- **January impact:** **HIGH.** A crashed worker currently strands its job until new work arrives.

### REC-18 — No dead-letter replay path
- **Priority:** P1
- **Evidence:** `convex/jobQueue.ts` exports `deadLetter` (:759) but **no** replay or requeue function. `grep -rniE "replay.*dead|requeue|re-?enqueue" convex/ apps/` returns only comments about the worker's own retry re-enqueue (`apps/worker/src/processor.ts:100-106`). A job that reaches `DEAD_LETTERED` is terminal and can only be re-driven by enqueueing a new job with a new idempotency key.
- **Reusable:** `enqueue` already supports idempotency keys; `release` (:888) already returns a held job to the ready set.
- **Solution:** add a `replayDeadLettered` internal mutation that requires an explicit operator actor, a reason, and a **new** idempotency key derived from the original plus a replay counter — never reusing the original key, because the original key may already be recorded as consumed. Emit an audit row.
- **Owner:** API Hub, Chat 5.
- **Hours:** 6–8 h.
- **Security:** replay is a privileged action and must be audited and rate-limited. A naive replay that reuses the idempotency key would silently no-op; one that bypasses idempotency would double-execute.
- **Depends:** REC-01 (audit emission).
- **January impact:** **MEDIUM-HIGH.** Without it, any dead letter during January requires direct database intervention.

### REC-19 — Quarantined provider messages can never be resolved
- **Priority:** P1
- **Evidence:** `convex/resendWebhooks.ts:238` inserts into `resendWebhookQuarantine`; `:929` and `:937` list it; `:948` purges it. `grep -n "resendWebhookQuarantine" convex/resendWebhooks.ts` shows **no mutation that transitions `status`** — the schema has `status`, `resolvedEventId`, `resolvedAt` (`convex/schema.ts:1291-1316`) but nothing ever writes them. A quarantined message is permanently stuck until it expires.
- **Reusable:** the quarantine record already carries `reason`, `payloadHash`, `providerEventId` and the resolution fields; `acceptVerifiedResendEvent` (:805) is the natural promotion target.
- **Solution:** add `resolveQuarantinedEvent(quarantineId, resolution, actor, reason)` that re-runs the acceptance checks and either promotes to an accepted event or marks the row `REJECTED`, writing an audit row. Fail closed on any re-verification failure.
- **Owner:** API Hub, Chat 5 with Chat 3 (Resend contract).
- **Hours:** 6–10 h.
- **Security:** promotion must re-verify the signature and the ownership binding — never trust the quarantine row's stored verdict.
- **Depends:** none.
- **January impact:** **MEDIUM.** Resend is the only live webhook; a quarantine during January would need manual DB work.

---

## 9. Item 5 — Security and authorization weaknesses

### REC-20 — `audit.write` has zero callers; audit coverage is narrower than the runbook claims
- **Priority:** P1
- **Evidence:** `convex/audit.ts:15` `write` (an `internalMutation`) has **no callers** — `grep -rn "audit.write\|internal.audit.write" convex/` returns nothing. The shared helper `writeAuditEvent` (`convex/lib/audit.ts:55`) **is** used, in exactly five modules: `costControls.ts`, `costOptimization.ts`, `productOnboardings.ts`, `jobQueue.ts`, `resendWebhooks.ts`. `convex/killSwitches.ts`, `convex/credentials.ts` and `convex/serviceIdentities.ts` write **no audit rows at all**. `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md` claims "Audit events — `writeAuditEvent` on cost controls and exports", which is accurate for cost controls but does not disclose the three unaudited safety-critical modules.
- **Reusable:** `writeAuditEvent` is a one-line call; `redactMetadata` is applied inside it.
- **Solution:** add `writeAuditEvent` to `killSwitches.engage`/`release`, `credentials.createVersion`/`activate`/`retire`/`revoke`, `serviceIdentities.create`/`setState`/`revoke`, and `productOnboardings` lifecycle transitions that are not already covered. Either delete the unused `audit.write` export or wire it — a dead privileged mutation is a liability.
- **Owner:** API Hub, Chat 5 with Chat 6.
- **Hours:** 6–10 h.
- **Security:** **material.** Engaging a kill switch, revoking a credential or revoking a service identity currently leaves no durable record of who did it.
- **Depends:** REC-01.
- **January impact:** **HIGH.** An incident review in January would find no record of the containment action.

### REC-21 — `/v1/metrics` is unauthenticated and in-process only
- **Priority:** P2
- **Evidence:** `apps/api/src/app.ts:387` `app.get('/v1/metrics', ...)` has no `authorizeOperator` call, unlike `/v1/operations/events` (`:814`), `/v1/operations/readiness` (`:922`) and `/v1/operations/metrics` (`:933`). The counters are an in-process `Map` (`counters`) that is lost on restart.
- **Reusable:** `authorizeOperator` (`apps/api/src/app.ts:263`) and `operatorTokenMatches` (`apps/api/src/operations.ts:106`) already exist.
- **Solution:** either gate `/v1/metrics` behind the operator token or bind it to a private interface. In the same change, note in `docs/operations/OBSERVABILITY.md` that the metrics endpoint is a liveness aid, not a durable record.
- **Owner:** API Hub, Chat 5.
- **Hours:** 2 h.
- **Security:** low-severity information disclosure (route names, state enum, counters). Cheap to close.
- **Depends:** none.
- **January impact:** **LOW.**

### REC-22 — No rate limit on the HTTP ingress itself
- **Priority:** P2
- **Evidence:** `consumeRateLimit` exists at `convex/costControls.ts:54` and is used for **vendor** rate limiting. `convex/http.ts` has body-size (`MAX_BODY_BYTES = 131_072`, `:38`), clock-skew (`MAX_CLOCK_SKEW_MS = 60_000`, `:39`) and field-length (`MAX_FIELD_LENGTH = 512`, `:41`) guards, but no per-caller request-rate limit on the 18 routes. A bearer-token holder can drive unbounded Convex mutations.
- **Reusable:** `consumeRateLimit` and `rateLimitWindows` are already the right primitive.
- **Solution:** apply `consumeRateLimit` at the ingress for the queue, receipts and operations routes, keyed by the authenticated boundary identity (not by IP), returning 429 with `retryable: true`.
- **Owner:** API Hub, Chat 5.
- **Hours:** 6–8 h.
- **Security:** protects against a compromised bearer token being used for a write flood. Note that this is defensive engineering, not active security testing.
- **Depends:** none.
- **January impact:** **LOW-MEDIUM.**

### REC-23 — Documentation drift creates false assurance
- **Priority:** P2
- **Evidence:** `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md` states "Rate limiting | `convex/rateLimits.ts`, `rateLimitWindows`". `ls convex/rateLimits.ts` → **file does not exist**; the rate-limit functions live in `convex/costControls.ts:39-155`. The same runbook lists `CREDENTIAL_EXPIRING` as a detection signal, but nothing emits it (REC-01). Separately, the Chat 7 inventory records `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT` as an API Hub configuration name; `grep -rn "OTEL"` across this repository returns **zero matches**, including `packages/config` (which contains 47 `API_HUB_*` names, none of them OTEL).
- **Reusable:** n/a.
- **Solution:** correct the two runbook references and either add the OTEL variable to `packages/config` when the exporter is built (REC-25) or correct the Chat 7 record. Add a documentation-reference check to `scripts/convex-guardrails.mjs` that fails when a doc cites a `convex/*.ts` path that does not exist.
- **Owner:** API Hub, Chat 5.
- **Hours:** 3–4 h.
- **Security:** low direct risk, but a runbook that names a non-existent file erodes trust in the whole runbook set during an incident.
- **Depends:** none.
- **January impact:** **MEDIUM.** During an incident an operator follows the runbook; a wrong file reference costs minutes that matter.

### REC-24 — No security scanning beyond a secret grep
- **Priority:** P2
- **Evidence:** `.github/workflows/ci.yml` runs `pnpm secret:scan` (`scripts/secret-scan.mjs`) and `pnpm deps:check` (`scripts/dependency-check.mjs`, which wraps `pnpm audit`). There is **no** CodeQL or other SAST, no `dependency-review-action` on pull requests, no container scan (there are no containers), no licence check, and no scheduled re-scan — the workflow triggers only on `push`/`pull_request` to `main` and `workflow_dispatch`.
- **Reusable:** the existing `secret-scan.mjs` and `dependency-check.mjs` are already wired; GitHub's CodeQL and dependency review are free for public repositories.
- **Solution:** add `github/codeql-action` for `javascript-typescript` and `dependency-review-action` on `pull_request`, plus a weekly `schedule` trigger so a new advisory is caught without a push.
- **Owner:** API Hub, Chat 5.
- **Hours:** 3–4 h.
- **Security:** positive, zero cost. Note that the repository is **public** (`"private": false` from `gh api repos/...`), which raises the value of dependency review.
- **Depends:** none.
- **January impact:** **LOW-MEDIUM.**

---

## 10. Item 6 — Performance and scalability risks

### REC-25 — No telemetry exporter: observability stops at the process boundary
- **Priority:** P1
- **Evidence:** `packages/observability/src/` contains `telemetry.ts`, `trace.ts`, `slo.ts`, `health.ts`, `retention.ts`, `outbox.ts` — all in-process. `grep -rn "OTEL\|otlp\|NodeSDK\|BatchSpanProcessor" --include=*.ts apps/ packages/` → **zero matches**. `packages/config/src/index.ts` contains no OTEL variable. `/v1/metrics` renders in-process counters only. There is no log shipping: `SafeLogger` (`packages/observability/src/index.ts:162`) writes to stdout.
- **Reusable:** the trace and span model already exists (`packages/observability/src/trace.ts`), and `convex/observability.ts` already persists `transportObservations` with correlation ids.
- **Solution:** add an OTLP exporter behind a config flag defaulting to disabled, exporting only the closed-enum metrics already defined and the redacted span metadata — never raw payloads. The `redactMetadata` allow/deny lists (`packages/observability/src/index.ts:24`, `:59`) must be applied before export.
- **Owner:** API Hub, Chat 5.
- **Hours:** 12–18 h.
- **Security:** an exporter is an outbound data path. It must be off by default, must carry no payload content, and must fail open (a telemetry outage must never fail a request).
- **Depends:** owner decision on a collector endpoint (cost implication — currently $0).
- **January impact:** **MEDIUM.** Without it, January monitoring is "read the database".

### REC-26 — Worker concurrency is a single in-process loop
- **Priority:** P2
- **Evidence:** `apps/worker/src/loop.ts` `createWorkerLoop` is explicitly **single-flight** — "a tick that has not settled blocks the next scheduled tick". `API_HUB_WORKER_CONCURRENCY` and `API_HUB_WORKER_POLL_INTERVAL_MS` exist in `packages/config` but the loop has no concurrency parameter. Throughput is therefore one job per tick, per worker process.
- **Reusable:** the lease-generation fencing in `jobQueue.ts` (`assertLeaseFence`, `:170`) already makes concurrent workers safe — the design anticipates horizontal scale.
- **Solution:** run N worker processes (the fencing already supports it) rather than adding in-process concurrency. Document the scaling rule in `docs/operations/RUNTIME-HOSTING-PLAN.md`. Only add in-process concurrency if a single-process ceiling is actually measured — it is not, today.
- **Owner:** API Hub, Chat 5.
- **Hours:** 4–6 h (documentation + a multi-worker test).
- **Security:** more workers means more concurrent credential use; the per-credential rate limit (REC-22) should land first.
- **Depends:** REC-22.
- **January impact:** **LOW.** Volume in January will be negligible.

### REC-27 — Unbounded-growth tables have purge functions but no purge schedule
- **Priority:** P1
- **Evidence:** `transportObservations`, `operationalEvents`, `operationalOutbox`, `idempotencyKeys`, `nonces`, `resendWebhookEvents`, `resendWebhookQuarantine`, `jobQueue` all grow append-only. Every one has a purge function (`observability.ts:426`, `:957`, `:1588`; `idempotency.ts:104`; `nonces.ts:76`; `resendWebhooks.ts:948`) and **none is scheduled** (REC-02). `packages/observability/src/retention.ts` implements a proper policy resolver (`MAX_RETENTION_DAYS = 365`, `MIN_RETENTION_DAYS = 7`, `CONSERVATIVE_FALLBACK_DAYS = 14`, `resolveRetention` :62) that nothing calls on a clock.
- **Reusable:** the retention resolver is complete and is the correct policy engine; the purge functions are bounded.
- **Solution:** the daily purge job in REC-02, calling each purge with a bounded batch and the retention resolver's cutoff (`retentionCutoff`, `:110`). Emit a purge audit row per the design note at `retention.ts:9`.
- **Owner:** API Hub, Chat 5.
- **Hours:** included in REC-02 (add 2 h).
- **Security:** a purge is destructive. It must be bounded, must respect the retention floor, and must be audited.
- **Depends:** REC-02.
- **January impact:** **MEDIUM.** At January volumes growth is negligible; the risk is that the habit of not scheduling is carried forward.

---

## 11. Item 7 — Automated recovery capabilities

### REC-28 — Restart recovery is designed but not exercised
- **Priority:** P1
- **Evidence:** `convex/observability.ts:1586` states the outbox "sweeps so restart recovery can still deliver it"; `convex/jobQueue.ts:14` states "a crashed worker's lease expires and the job is [reclaimed]". Both claims depend on a clock (REC-02) and a dispatcher (REC-03). Neither exists, so **restart recovery is currently a comment, not a behaviour**. There is no test that kills a worker mid-job and asserts reclamation.
- **Reusable:** the lease-generation fence (`jobQueue.ts:170`) and the outbox lease (`OUTBOX_MAX_LEASE_MS = 300_000`, `:1002`) already make recovery safe when driven.
- **Solution:** add a `tests/convex/restart-recovery.test.ts` that reserves a job, advances the clock past `leaseExpiresAt`, runs the reclamation sweep, and asserts the job returns to ready and that a stale worker's `reschedule` is rejected by the fence. Then the behaviour is proven rather than asserted.
- **Owner:** API Hub, Chat 5.
- **Hours:** 6–8 h.
- **Security:** the test proves that a compromised or stale worker cannot mutate a job it no longer owns — a real security property, not just a liveness one.
- **Depends:** REC-02, REC-17.
- **January impact:** **MEDIUM-HIGH.**

### REC-29 — No backup or restore procedure for the Convex deployment
- **Priority:** P1
- **Evidence:** no backup script, no export routine, no documented restore procedure in `docs/operations/` (the eight files are convergence deployment package, dependency reconciliation, durable operational delivery, health states, observability, runtime hosting plan, sandbox consolidation, SLO targets). `thefsts/TAYA` has a working precedent: `convex/crons.ts` schedules a daily 03:00 UTC snapshot into a `backups` table. Convex provides its own backup/export, but no procedure is recorded here.
- **Reusable:** TAYA's daily-snapshot cron pattern; the `costExportReceipts` idempotency pattern for making a snapshot idempotent.
- **Solution:** document the Convex-native export/restore procedure in a new `docs/runbooks/BACKUP-AND-RESTORE.md` with an explicit RPO/RTO statement, and add a weekly restore drill to the operational calendar. Do **not** build a bespoke backup table — that duplicates a platform capability.
- **Owner:** API Hub, Chat 5, **owner action for the platform-level backup setting**.
- **Hours:** 4–6 h of documentation and one drill.
- **Security:** a restore drill is the only way to know a backup is usable. It must be performed against a non-production target.
- **Depends:** owner confirmation of the Convex plan's backup retention.
- **January impact:** **HIGH.** An unrecoverable data loss in January with no documented procedure is the worst-case outcome.

### REC-30 — No circuit breaker between the Hub and Compliance Core
- **Priority:** P2
- **Evidence:** `CIRCUIT_BREAKER` exists as a failure-class literal (`convex/lib/validators.ts:193`) and `circuit_open` maps to `DEPENDENCY_UNAVAILABLE` / `CLEAN_RETRYABLE` in the AI Hub adapter (`packages/governed-product-adapters/src/ai-hub-integration.ts:374`). There is **no** breaker implementation: `grep -rniE "circuit|breaker|half.?open" convex/ apps/` finds only those vocabulary entries and an unrelated comment in `convex/resendVerifier.ts:109`.
- **Reusable:** the failure taxonomy and the retry schedule (`apps/worker/src/retry.ts:8`, `RETRY_SCHEDULE_MS = [1_000, 5_000, 30_000, 120_000, 600_000]`, `MAX_RETRY_ATTEMPTS = 5`) already exist.
- **Solution:** a breaker keyed by dependency that opens after N consecutive `CLEAN_RETRYABLE` failures, half-opens after a cooldown, and is **persisted** in Convex so all workers share the state. It must never convert an `AMBIGUOUS` outcome into a retry — the disposition rules at `apps/worker/src/retry.ts:47-64` are correct and must be preserved.
- **Owner:** API Hub, Chat 5.
- **Hours:** 14–20 h.
- **Security:** a breaker is a availability control; it must not be able to suppress an authorization denial or a compliance verdict. It applies only to transport.
- **Depends:** REC-02 (to persist state transitions on a clock).
- **January impact:** **LOW** at January volume; **MEDIUM** once Core is live.

---

## 12. Item 8 — Operational monitoring gaps

### REC-31 — No alert rules, no thresholds, no escalation
- **Priority:** P1
- **Evidence:** `computeSloWindow` (`observability.ts:371`) derives availability and error-budget figures; `docs/operations/SLO-INTERNAL-TARGETS.md` defines the concept. There is **no** code that compares a window to a threshold, no alert rule, and no escalation path. `grep -rniE "notif|alert|pagerduty|oncall" --include=*.ts convex/ apps/` returns exactly one hit: the event-kind literal `apiHub.operationalAlertRaised` (`convex/lib/validators.ts:565`). Nothing emits it.
- **Reusable:** `packages/observability/src/slo.ts` and `computeSloWindow` produce the numbers; the outbox can carry the alert (`operationalAlertExportSchema`, `packages/contracts/src/regivanta.ts:113`).
- **Solution:** the cron computes the window and, when availability falls below the documented target or the error budget is exhausted, enqueues an `apiHub.operationalAlertRaised` export. Thresholds come from `SLO-INTERNAL-TARGETS.md` and must be configuration, not constants.
- **Owner:** API Hub, Chat 5 (detection) with REGIVANTA (escalation and on-call).
- **Hours:** 8–12 h.
- **Security:** an alert carries metadata only. It must not carry payload content or a credential reference.
- **Depends:** REC-02, REC-03.
- **January impact:** **HIGH.** Without alerting, January operations is reactive polling.

### REC-32 — Health states are computed but never persisted on a clock
- **Priority:** P2
- **Evidence:** `recordComponentHealth` (`observability.ts:685`), `getComponentHealth` (:752), `getServiceReadiness` (:819), `recordDependencyHealth` (:343), `getDependencyHealth` (:230) all exist. `docs/operations/HEALTH-STATES.md` defines four states with a freshness window. Nothing calls the recorders on a schedule, so a "stale probe" is the normal state rather than an exception — which means `UNKNOWN` (correctly never treated as healthy) becomes the default.
- **Reusable:** the state machine and freshness logic are implemented.
- **Solution:** the 5-minute dependency-health cron from REC-02. Once it runs, `UNKNOWN` becomes meaningful again.
- **Owner:** API Hub, Chat 5.
- **Hours:** included in REC-02.
- **Security:** neutral.
- **Depends:** REC-02.
- **January impact:** **MEDIUM.**

### REC-33 — No operational digest and no daily reconciliation report
- **Priority:** P2
- **Evidence:** `costReconciliations` (`convex/costEvents.ts:310`, `:347`, `:389`, `:406`) and `costExportReceipts` (`convex/costOptimization.ts:348`) exist and are written by internal mutations. Nothing summarises them per day, and nothing sends the summary anywhere (REC-03, REC-31).
- **Reusable:** the reconciliation records are the source; the outbox is the transport.
- **Solution:** a daily cron that aggregates the previous day's reconciliations, unresolved anomalies (`costAnomalies`, `schema.ts:659`) and dead letters into one `apiHub.operationalDigest` export. One message a day, not one per event — this is the difference between an alert stream that is read and one that is muted.
- **Owner:** API Hub, Chat 5.
- **Hours:** 6–8 h.
- **Security:** metadata only.
- **Depends:** REC-02, REC-03.
- **January impact:** **MEDIUM.**

---

## 13. Item 9 — Governed AI-assisted investigation and remediation

### REC-34 — No governed path for the Hub to request advisory analysis
- **Priority:** P1
- **Evidence:** `packages/governed-product-adapters/src/ai-hub-integration.ts` is a complete adapter: `AI_HUB_COMPLIANCE_CONTRACT_VERSION = 'v1'` (:33), `AI_HUB_DECISION_SURFACE_STATUS = 'UNCONFIRMED'` (:97), `assertAiHubDecisionSurfaceConfirmed` (:105) which **throws by design**, `checkPolicyVersionCompatibility` (:139), `projectAiHubDeliveryRequest` (:243), `mapGateDenial` (:382), `mapDeliveryError` (:390), `AI_HUB_AUTHORITY_BOUNDARY` (:455). It is exported from `packages/governed-product-adapters/src/index.ts:13` and **never imported by `convex/` or `apps/`**.
- **Reusable:** the entire adapter, plus AI Hub's own `approval-engine` (`transitionApproval`, `validateApprovalForExecution`, `requiresHumanApproval`, `APPROVAL_REQUIRED_CATEGORIES` at `/workspace/aihub/services/approval-engine/src/index.ts:42,73,114,128`) and `agent-runtime` (`authorizeAgentAction`, `isSelfElevationAttempt` at `/workspace/aihub/services/agent-runtime/src/index.ts:47,93`).
- **Solution:** do **not** build an agent in the API Hub. Add one governed operation, `aihub.advisory.investigate`, that packages a **metadata-only** evidence bundle (correlation id, failure class, SLO window, dependency health — never payloads) and submits it through the existing adapter once the decision surface is confirmed. The response is an advisory record stored as metadata; it is never a compliance verdict and never an automatic repair.
- **Owner:** API Hub, Chat 5 (transport) with AI Hub (analysis) and Chat 3 (contract).
- **Hours:** 16–24 h, of which most is contract confirmation rather than code.
- **Security:** **the highest-risk item in this assessment.** The adapter's `assertAiHubDecisionSurfaceConfirmed` throws on purpose; that is correct and must not be relaxed. An advisory record must be labelled advisory in the schema, must not be writable by a caller, and must never be read by a path that decides a compliance outcome.
- **Depends:** AI Hub `AIHUB-10-CONNECTOR-CONTRACT`, `SERVICE-IDENTITY`, `OPERATION-NAMES` (all open); the `/v1/operations` mismatch (REC-35).
- **January impact:** **LOW for January.** This is the correct thing to defer; it is not needed to operate the transport.

### REC-35 — The AI Hub connector calls a route the API Hub does not expose
- **Priority:** P0 (for integration), and it is a **one-line class of defect**
- **Evidence:** `/workspace/aihub/connectors/api-hub/src/index.ts:61` posts to `"/v1/operations"` with a flat `ApiHubOperationRequest` body (`/workspace/aihub/packages/contracts/src/connectors.ts:26`: `contractVersion`, `operationId`, `tenantId`, `organizationId`, `environmentId`, `connectedSystemId`, `credentialRef`, `parameters`, `dataClassification`, `correlationId`, `idempotencyKey`, `timeoutMs`, `requestedAt`). The API Hub exposes **no `/v1/operations` route**: `convex/http.ts` has 18 routes (none is `/v1/operations`) and `apps/api/src/app.ts` has `/v1/dispatch` (`:542`), which requires `{ body: string, envelope: GovernedRequest }` — a **signed envelope**, not a flat operation request.
- **Reusable:** `apps/api/src/app.ts` `/v1/validate` (`:399`) already validates a signed service request envelope; `packages/governed-product-client/src/http-transport.ts` is the Hub-side governed HTTP transport.
- **Solution:** pick one wire format and one path, in a contract change agreed by both lanes. Two options: (a) AI Hub adopts the signed `GovernedRequest` envelope and calls `/v1/dispatch`; (b) the API Hub adds `/v1/operations` that accepts the flat request and internally mints the envelope. Option (a) is architecturally correct because the Hub's authorization model is envelope-based; option (b) is faster but creates a second ingress with a weaker signature model. **Recommendation: (a).**
- **Owner:** Chat 3 (contract) with Chat 5 (ingress) and AI Hub.
- **Hours:** 8–12 h in the Hub once the contract is agreed.
- **Security:** option (b) would weaken the envelope signature requirement at the boundary. This is the reason to prefer (a) even though it is slower.
- **Depends:** cross-lane contract agreement; AI Hub change.
- **January impact:** **HIGH for integration readiness**, **NONE for internal production** (no live consumer today).

---

## 14. Item 10 — Notification and acknowledgement delivery

The Hub has the **shape** of a notification system and none of the **motion**. `convex/observability.ts` contains a complete transactional outbox: `enqueueOperationalExport` (:1100), `claimDueOperationalExports` (:1191), `recordOperationalDeliveryAttempt` (:1265), `acknowledgeOperationalExport` (:1370), `getOperationalExport` (:1447), `listOperationalOutbox` (:1486), `listOperationalOutboxAttempts` (:1528), `listOperationalExportAcks` (:1551), `purgeExpiredOperationalOutbox` (:1588). It has bounded backoff (`OUTBOX_MAX_BACKOFF_MS = 300_000` :999), a bounded attempt ceiling (`OUTBOX_MAX_ATTEMPTS = 20` :1001) and lease fencing (`OUTBOX_MAX_LEASE_MS = 300_000` :1002). The wire contract exists in `packages/contracts/src/regivanta.ts` — `operationalAlertExportSchema` (:113), `regivantaExportSchema` (:174), `operationalExportAckSchema` (:282), `operationalExportAckResultSchema` (:298). The documentation exists: `docs/operations/DURABLE-OPERATIONAL-DELIVERY.md`. **Nothing calls any of it.** A repository-wide search finds no dispatcher, no cron, no scheduler call and no consumer that invokes `claimDueOperationalExports`. An alert enqueued today would sit in the outbox forever, and no acknowledgement could ever be recorded.

### REC-36 — Operational outbox has no dispatcher and no acknowledgement path
- **Priority:** P0
- **Evidence:** `convex/observability.ts:1191` `claimDueOperationalExports` has **zero callers**; `:1265` `recordOperationalDeliveryAttempt` has zero callers; `:1370` `acknowledgeOperationalExport` has zero callers and no HTTP route reaches it (`convex/http.ts` has 18 routes, none for export delivery or acknowledgement). `convex/schema.ts` defines the outbox tables, and `packages/contracts/src/regivanta.ts:282` defines the ack schema, so the contract and the store are both ready while the transport is absent.
- **Reusable:** the entire outbox state machine in `convex/observability.ts` (enqueue, claim, attempt, ack, purge), the ack schemas in `packages/contracts/src/regivanta.ts`, and the lease-fencing helper `assertLeaseFence` at `convex/jobQueue.ts:170` which is the same fencing pattern the outbox needs.
- **Solution:** add an internal action `dispatchOperationalExports` that claims a bounded batch (`MAX_SWEEP = 200` precedent at `convex/jobQueue.ts:51`), signs each export with the service identity, POSTs to the configured Regivanta endpoint, and records the attempt. Add a second internal action `reconcileOperationalExportAcks` that polls for acknowledgements and calls `acknowledgeOperationalExport`. Both are invoked from `convex/crons.ts` (REC-02). Expose **no** new public route: delivery is outbound, acknowledgement is inbound-pull, so the Hub never opens an unauthenticated ingress.
- **Owner:** API Hub, Chat 5 (outbox) with Regivanta (receiving endpoint and ack contract).
- **Hours:** 14–20 h.
- **Security:** outbound-only delivery means no new attack surface. The export payload must be metadata-only; `packages/observability/src/index.ts` `redactMetadata` (:101) and the `FORBIDDEN_METADATA_KEYS` set (:59) must be applied at enqueue time, not at delivery time, so that a redaction bug cannot leak a payload that was already durably stored.
- **Depends:** REC-02 (cron), REC-01 (emitter to enqueue), Regivanta endpoint availability.
- **January impact:** **HIGH.** Without this, "notification" in the ten-stage workflow does not exist, and an operator would have to poll the database by hand.

### REC-37 — Acknowledgement is not an authority event, so closure cannot be verified
- **Priority:** P1
- **Evidence:** `apps/api/src/operations.ts:141` `DURABLE_AUTHORITY_EVENT_KINDS` and `:152` `requiresDurableStore` distinguish authority events from advisory ones, and `:173` `NON_AUTHORITATIVE_WARNING` labels the in-memory buffer. `OperationalEventBuffer` (:58) is capped at `MAX_OPERATIONAL_EVENTS = 500` (:52). There is no event kind for "notification acknowledged", so the ten-stage workflow's final "verified closure" step has no durable record to verify against.
- **Reusable:** the `DURABLE_AUTHORITY_EVENT_KINDS` set, `recordOperationalEvent` (`convex/observability.ts:501`), `recordServiceOperationalEvent` (:554), and the `auditEvents` table (`convex/schema.ts:434`) with its `by_correlationId` index.
- **Solution:** add `NOTIFICATION_ACKNOWLEDGED` and `NOTIFICATION_DELIVERY_FAILED` to the durable authority event kinds, and write one `auditEvents` row per acknowledgement keyed by `correlationId` so that a closure claim can be traced back to the original detection. A closure that has no acknowledgement row must be treated as unverified rather than as success.
- **Owner:** API Hub, Chat 5.
- **Hours:** 6–10 h.
- **Security:** an acknowledgement must be attributable. The audit row must carry the acknowledging principal from `getVerifiedSubject` (`convex/lib/authz.ts`) rather than a caller-supplied actor string.
- **Depends:** REC-36.
- **January impact:** **MEDIUM.** Needed for a defensible closure claim; not needed for delivery to work.

### REC-38 — No escalation path when delivery exhausts its attempts
- **Priority:** P1
- **Evidence:** `OUTBOX_MAX_ATTEMPTS = 20` (`convex/observability.ts:1001`) and `OUTBOX_MAX_BACKOFF_MS = 300_000` (:999) bound retries, but there is no terminal disposition and no dead-letter equivalent for the outbox. The job queue has one — `deadLetter` at `convex/jobQueue.ts:759` and the `/queue/dead-letter` route — and `convex/webhooks.ts:232` has a second `deadLetter` for webhook deliveries. The outbox has neither.
- **Reusable:** `convex/jobQueue.ts:759` `deadLetter` and the `DEAD_LETTER` status pattern; `convex/webhooks.ts:232` as a second precedent.
- **Solution:** add a terminal `DEAD_LETTERED` status to the outbox, transition on attempt exhaustion, and emit a durable authority event. Do not auto-retry past the ceiling; a human or an authorised lane must replay it, matching the existing queue semantics.
- **Owner:** API Hub, Chat 5.
- **Hours:** 4–6 h.
- **Security:** replay must be an authorised action, not a side effect of listing. Guard the replay mutation with `requireGovernedAdminAuthority` (`convex/lib/authz.ts:260`).
- **Depends:** REC-36.
- **January impact:** **MEDIUM.** Without it, a silently undeliverable alert looks identical to a delivered one.

---

## 15. Item 11 — Duplicated infrastructure and development

### REC-39 — Two independent durable queue implementations inside one repository
- **Priority:** P2
- **Evidence:** `convex/jobQueue.ts` implements a fenced durable queue: `enqueue` (:352), `reschedule` (:476), `reserve` (:608), `ack` (:717), `deadLetter` (:759), `hold` (:801), `holdForReconciliation` (:848), `release` (:888), `size` (:955), `getByJobId` (:1003), `listByStatus` (:1012), with `assertLeaseFence` (:170), `reclaimExpiredLeases` (:527) and `MAX_SCHEDULE_HORIZON_MS = 3_600_000` (:228). `convex/webhooks.ts` implements a **second** queue for outbound webhook deliveries: `registerEndpoint` (:115), `setEndpointActive` (:140), `enqueueDelivery` (:156), `recordAttempt` (:192), `deadLetter` (:232), `listDueDeliveries` (:252). The two share no code, no fencing helper and no status vocabulary.
- **Reusable:** `convex/jobQueue.ts` is the stronger implementation — it has lease generation fencing, reconciliation holds and a size query, none of which `convex/webhooks.ts` has.
- **Solution:** do **not** merge them now. Document the divergence in `docs/architecture/` and require any new durable work to use `jobQueue.ts`. Migrating webhook deliveries onto `jobQueue.ts` is a FUTURE refactor with real regression risk and no January benefit.
- **Owner:** API Hub, Chat 5.
- **Hours:** 2–3 h to document; 16–24 h if a migration is ever attempted.
- **Security:** the weaker implementation is the one without lease fencing. If webhook delivery is ever made authoritative, it must move to the fenced queue first.
- **Depends:** none for the documentation.
- **January impact:** **LOW.** A maintenance hazard, not a blocker.

### REC-40 — Duplicate generated artifacts across open branches
- **Priority:** P2
- **Evidence:** `scripts/generate-sbom.mjs` appears independently on PR #8 (`2552abf`) and PR #13, and `docs/qa/FINAL-CANDIDATE-VERIFICATION-356822c.md` plus `tests/certification/independent-final-review.test.ts` appear independently on the QA branch. These are parallel implementations of the same artifact on branches that will conflict at merge time.
- **Reusable:** whichever copy lands first becomes canonical; the other should be rebased onto it rather than merged.
- **Solution:** flag the duplication to the PM so that one lane owns each artifact before any merge. This is a coordination finding, not a code change.
- **Owner:** PM, with the lanes that own PR #8, PR #13 and the QA branch.
- **Hours:** 1–2 h of coordination.
- **Security:** none.
- **Depends:** PM decision.
- **January impact:** **LOW** directly, **MEDIUM** if it causes a merge conflict during a freeze.

### REC-41 — Three integration adapters with three different confirmation states
- **Priority:** P2
- **Evidence:** `packages/governed-product-adapters/src/ai-hub-integration.ts:97` sets `AI_HUB_DECISION_SURFACE_STATUS = 'UNCONFIRMED'` and `:105` `assertAiHubDecisionSurfaceConfirmed` throws by design. `qualivanta-integration.ts:30` sets `QA_VERIFICATION_MAX_AGE_MS` and `:39` `BRIDGE_V1_CONTRACT_ID = 'fts-assurance-bridge/v1'` with `:40` `BRIDGE_V1_OWNER = 'REGIVANTA_AI_2'`, and `evaluateQaEvidence` (:179) is implemented. `regivanta-integration.ts:36` sets `COMPLIANCE_CORE_WIRE_STATUS = 'PENDING_COMPLIANCE_CORE_PM_SPEC'`. Three adapters, three maturity levels, no single table telling an operator which integration is live.
- **Reusable:** all three adapters are already written and exported from `packages/governed-product-adapters/src/index.ts`.
- **Solution:** add one machine-readable integration status manifest (a single TypeScript constant, not prose) that states for each of the three systems: contract version, confirmation state, owner, and whether the adapter may be called. Then a test asserts the manifest matches the constants in the adapters, so the manifest cannot drift.
- **Owner:** API Hub, Chat 5 with Chat 3 (contract).
- **Hours:** 4–6 h.
- **Security:** a manifest that says "may be called" for an unconfirmed surface would be dangerous. The test must assert that `AI_HUB_DECISION_SURFACE_STATUS !== 'CONFIRMED'` implies the call flag is false.
- **Depends:** none.
- **January impact:** **LOW.** It reduces operator confusion, which matters more after January than during it.

---

## 16. Item 12 — Reusable implementations across FSTS repositories

### REC-42 — TAYA already has the cron pattern the Hub is missing
- **Priority:** P0 (as the enabler for REC-02)
- **Evidence:** `/tmp/taya/convex/crons.ts` is a working FSTS precedent: `cronJobs()`, `crons.interval("lifecycleClock", { minutes: 5 }, internal.lifecycle.tick)`, `crons.daily("daily-lifecycle-archive", { hourUTC: 1, minuteUTC: 0 }, ...)`, a daily 03:00 UTC `daily-site-backups` job, and an hourly health check. The API Hub has **no `convex/crons.ts`** and **zero `scheduler.run*` calls** in the entire repository.
- **Reusable:** the TAYA file structure, the naming convention, the UTC scheduling discipline, and the fact that TAYA's pattern already proved the Convex cron API works in this FSTS toolchain version.
- **Solution:** create `convex/crons.ts` in the API Hub following the TAYA shape exactly, registering the maintenance jobs this assessment recommends (outbox dispatch, lease reclamation, purge sweeps, credential expiry sweep, digest). Copy the pattern, not the code — the job bodies are Hub-specific.
- **Owner:** API Hub, Chat 5.
- **Hours:** 3–5 h for the file plus the first two jobs.
- **Security:** every job body must be an `internalAction`/`internalMutation`. A cron that calls a public function would create an unauthenticated entry point on a timer.
- **Depends:** none.
- **January impact:** **CRITICAL.** This single file is the precondition for REC-01, REC-03, REC-28 and REC-30.

### REC-43 — AI Hub's approval engine is the governed-repair gate the Hub needs
- **Priority:** P1
- **Evidence:** `/workspace/aihub/services/approval-engine/src/index.ts` implements `transitionApproval` (:42), `validateApprovalForExecution` (:73), `APPROVAL_REQUIRED_CATEGORIES` (:114) and `requiresHumanApproval` (:128). `/workspace/aihub/services/agent-runtime/src/index.ts` implements `authorizeAgentAction` (:47) and `isSelfElevationAttempt` (:93). The API Hub's "authorized repair PR" stage (stage 6 of the ten-stage workflow) has no approval gate at all.
- **Reusable:** `requiresHumanApproval` and `APPROVAL_REQUIRED_CATEGORIES` are directly applicable: a repair recommendation that would change a compliance-relevant configuration should require human approval, and an agent that proposes its own elevation should be refused (`isSelfElevationAttempt`).
- **Solution:** do **not** port the approval engine into the API Hub. Call AI Hub's approval service as a governed dependency, and record the approval reference on the repair recommendation row. The Hub stores the reference; AI Hub owns the approval state machine.
- **Owner:** AI Hub (approval engine) with API Hub, Chat 5 (reference storage).
- **Hours:** 10–16 h, mostly contract work.
- **Security:** `isSelfElevationAttempt` is the important control — an automated remediation must never be able to approve itself. The Hub must refuse a repair whose approval reference was minted by the same principal that requested the repair.
- **Depends:** REC-34, REC-35 (the connector contract).
- **January impact:** **LOW for January**, **HIGH for commercial release** — an unaudited automated repair is not sellable.

### REC-44 — The conformance harness and compliance-core client are reusable and underused
- **Priority:** P1
- **Evidence:** `docs/integration/REUSE-INVENTORY.md` documents the vendored Core handoff at `c7ac04b2d40624bef1742f819a9f7eee43e3d12c`, the PR #7 design documents and the SDK extension. `@arma/compliance-core-client` provides `verifySignedReceipt`, which is exactly what the Hub needs to verify a receipt it did not mint. `governed-product-conformance` provides the harness that the three adapters should be tested against.
- **Reusable:** `verifySignedReceipt` for receipt verification; the conformance harness for adapter contract tests.
- **Solution:** wire the conformance harness into the API Hub's `pnpm validate` chain so that adapter drift fails CI, and use `verifySignedReceipt` at the receipt boundary instead of trusting a receipt's own claims.
- **Owner:** API Hub, Chat 5 with Chat 3.
- **Hours:** 6–10 h.
- **Security:** verifying a signature is the difference between "a receipt exists" and "a receipt is authentic". This is a security improvement, not a convenience.
- **Depends:** none.
- **January impact:** **MEDIUM.** It hardens the boundary that already exists.

---

## 17. Item 13 — Functionality that can safely be deferred

### REC-45 — Explicit deferral list, with reasons
- **Priority:** FUTURE
- **Evidence:** the assessment above produces a natural split. Deferrable without January risk: the AI Hub advisory path (REC-34), the approval-engine integration (REC-43), the webhook-queue unification (REC-39), the integration status manifest (REC-41), the console shell (`apps/console/src/shell.ts`, 64 lines of static HTML with 7 placeholder cards in `CONSOLE_SECTIONS`), and the AI Hub wire-format decision's implementation half (REC-35) once the contract is agreed.
- **Reusable:** not applicable — this is a scoping recommendation.
- **Solution:** publish the deferral list so that no lane spends January hours on it. The console shell in particular should not be built out: it is a static shell with no authentication and no data binding, and building a UI before the read surface exists (REC-17) would produce a UI over nothing.
- **Owner:** PM, informed by this assessment.
- **Hours:** 0 — this is a decision, not work.
- **Security:** building the console before the read surface exists risks someone binding it to an unauthenticated query. Deferring it is the safer choice.
- **Depends:** none.
- **January impact:** **POSITIVE** — it frees January hours for the P0 items.

---

## 18. Item 14 — Anything that could prevent January operational readiness

Five findings are hard blockers. Each is stated with the exact evidence and the minimum action that clears it.

### REC-46 — HTTP actions are not enabled on the live deployment
- **Priority:** P0 — **hard blocker**
- **Evidence:** a live probe of `GET https://merry-mockingbird-631.convex.site/version` returns **404** with the body "This Convex deployment does not have HTTP actions enabled." A probe of `https://merry-mockingbird-631.convex.cloud/version` returns **200** with `20261221T010119Z-bbaa04ba5dc8`, which proves the deployment is live and the `.site` origin is the problem, not the deployment. `convex/http.ts` defines 18 routes; **none of them is reachable** in the current deployment configuration.
- **Reusable:** `convex/http.ts` itself — the routes are written, tested and guarded (`timingSafeEqual` at :57, `bearerToken` :66, fail-closed at :74–81, `MAX_BODY_BYTES = 131_072` :38, `MAX_CLOCK_SKEW_MS = 60_000` :39, `MAX_FIELD_LENGTH = 512` :41).
- **Solution:** enable HTTP actions on the deployment (a deployment-configuration action, not a code change). Then re-probe all 18 routes for the expected fail-closed response on a missing bearer token — a 401, never a 200 and never a 500.
- **Owner:** **owner/admin action** — this is an infrastructure configuration change, outside the development lanes.
- **Hours:** 1–2 h of owner time, plus 1 h to re-probe.
- **Security:** enabling HTTP actions exposes 18 routes. They are all bearer-token guarded and fail closed, but the re-probe must confirm that every one of them rejects an absent token before the deployment is used.
- **Depends:** owner access to the Convex deployment.
- **January impact:** **CRITICAL.** With HTTP actions disabled, the queue API, the receipt API, the operations API and both webhook receivers are all unreachable. Nothing in the ten-stage workflow can cross a process boundary.

### REC-47 — No approved identity provider, so no human can authenticate
- **Priority:** P0 — **hard blocker**
- **Evidence:** ADR-0005 Option 2 makes all control-plane functions internal and deliberately does not commit `auth.config.ts` because no identity provider has been approved. `convex/lib/authz.ts` `getVerifiedSubject` requires `ctx.auth.getUserIdentity()` with `issuer === ARMA_TRUSTED_ISSUER`; `hasMfaAssurance` (:106) and `requireMfaAssurance` (:126, error `MFA_REQUIRED`) are implemented and correct. But with no `auth.config.ts`, `getUserIdentity()` can never return an identity, so **every human path fails closed by construction**. That is the right failure mode and it is still a blocker.
- **Reusable:** the whole of `convex/lib/authz.ts`, including `requireGovernedAdminAuthority` (:260) and the rule that SERVICE principals can never be global (:88).
- **Solution:** the owner must select and configure an identity provider and commit `auth.config.ts`. No development lane can do this. Until it is done, the only usable principals are service identities, which means no human can approve, release or close anything.
- **Owner:** **owner/admin action**.
- **Hours:** 4–8 h of owner time plus 4 h of lane time to verify the issuer claim and the MFA assurance path end to end.
- **Security:** this is the single most security-sensitive configuration in the system. The trusted issuer must be pinned exactly, the MFA assurance requirement must not be relaxed to unblock a deadline, and a SERVICE principal must remain unable to hold global authority.
- **Depends:** owner IdP selection.
- **January impact:** **CRITICAL.** Without an IdP, "authorized repair PR" and "authorized release" have no authorised human.

### REC-48 — No deployment automation and no protected main branch
- **Priority:** P0 — **hard blocker for safe release**
- **Evidence:** `.github/workflows/ci.yml` has a single job "Verify (Node 24 / pnpm)" with 11 steps and **no deploy step**; triggers are push and PR to main plus `workflow_dispatch`; permissions are `contents: read`. `package.json:27` defines `validate` as `pnpm format:check && pnpm lint && pnpm typecheck && pnpm convex:typecheck && pnpm convex:guardrails && pnpm test && pnpm build && pnpm secret:scan && pnpm deps:check` — note that `convex:typecheck` and the guardrails are in `validate` but **not** in the CI workflow. A probe of `branches/main/protection` returns **403 `Resource not accessible by integration`**, so branch protection state cannot be read by this installation; the installation also reports no rulesets (finding F-01).
- **Reusable:** the `validate` script is complete and correct; CI simply does not run all of it.
- **Solution:** three separate actions. (a) Add `pnpm convex:typecheck` and the guardrail step to `ci.yml` so CI matches `validate`. (b) Add a deploy workflow that runs only on a tagged release and only after `validate` passes. (c) The owner enables branch protection on `main` requiring the CI check and at least one review. (c) cannot be done by this installation — it returned 403.
- **Owner:** API Hub, Chat 5 for (a) and (b); **owner/admin** for (c).
- **Hours:** 4–6 h for (a) and (b); 1 h of owner time for (c).
- **Security:** an unprotected main branch with a deploy workflow is a direct path to shipping unreviewed code. (c) must land before (b) is enabled, or the deploy workflow becomes a bypass.
- **Depends:** owner action for branch protection.
- **January impact:** **CRITICAL.** "Authorized release" (stage 8) has no mechanism today.

### REC-49 — No backup or restore procedure for the Convex deployment
- **Priority:** P0 — **hard blocker for recovery**
- **Evidence:** `docs/runbooks/` contains 7 runbooks and none covers backup or restore. There is no `convex` export job, no snapshot schedule, no documented restore drill. TAYA has a daily 03:00 UTC `daily-site-backups` cron (`/tmp/taya/convex/crons.ts`), which is the precedent the Hub lacks.
- **Reusable:** the TAYA backup cron pattern; `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md` as the place to document the restore procedure.
- **Solution:** document a backup schedule and a restore drill in a new runbook, and add the scheduled export to `convex/crons.ts` (REC-02). Run the restore drill once, into a non-production target, and record the result. **Do not create a new hosted sandbox or deployment to do this** — use the existing approved infrastructure only, per the standing restrictions.
- **Owner:** **owner/admin** for the schedule and the drill; API Hub, Chat 5 for the runbook.
- **Hours:** 6–10 h.
- **Security:** a restore drill that runs against production would be destructive. The drill must target a non-production environment that already exists and is approved.
- **Depends:** REC-02.
- **January impact:** **CRITICAL.** Without a restore procedure, any data loss is permanent, and item 7 of the assessment (automated recovery) has no foundation.

### REC-50 — Runbook references a file that does not exist
- **Priority:** P1 — **operational readiness defect**
- **Evidence:** `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md` cites `convex/rateLimits.ts`, which **does not exist** in the repository, and lists `CREDENTIAL_EXPIRING` as a detection signal that is **never emitted** anywhere in the codebase. An operator following this runbook during an incident would look for a module and an alert that are not there.
- **Reusable:** `convex/costControls.ts` contains the actual rate-limit implementation — `getRateLimitWindow` (:39), `consumeRateLimit` (:54), `getQuota` (:97), `allocateQuota` (:110), `consumeQuota` (:155) — and `convex/credentials.ts` has `listByService` (:19), `getByKeyId` (:33), `createVersion` (:49), `activate` (:75), `retire` (:101), `revoke` (:125), `listByState` (:148) with **no `expiresAt` field anywhere**.
- **Solution:** correct the runbook to point at `convex/costControls.ts`, and either implement the credential expiry sweep (REC-30) or remove `CREDENTIAL_EXPIRING` from the runbook. Add a documentation-reference guardrail to CI so that a runbook citing a non-existent path fails the build.
- **Owner:** API Hub, Chat 5.
- **Hours:** 3–5 h including the guardrail.
- **Security:** a runbook that points at the wrong module during an incident is a security risk, because the operator may improvise. Correct references matter.
- **Depends:** none.
- **January impact:** **MEDIUM.** It will not stop the system, but it will slow an incident response at the worst moment.

---

## 19. Item 15 — The fastest clean and safe implementation sequence

The ordering below is driven by dependency, not by effort. Each step unblocks the next.

**Step 1 — REC-02 plus REC-42 (`convex/crons.ts`), 8–12 h.** Nothing else in the maintenance layer can run without it. This is the single highest-leverage change in the assessment, and TAYA already provides the exact pattern to copy (`/tmp/taya/convex/crons.ts`).

**Step 2 — REC-01 (internal detection), 10–14 h.** The ten-stage workflow needs a way for a detection to become a durable record. Today there is no emitter: `convex/audit.ts:15` `write` (internalMutation) has **zero callers**, and `convex/lib/audit.ts:55` `writeAuditEvent` is called only from `costControls.ts`, `costOptimization.ts`, `costEvents.ts` and `productOnboardings.ts` — never from the queue or the webhook path. A kill switch can be engaged today with no audit row and no operational event.

**Step 3 — REC-03 and REC-36 (outbox dispatcher and acknowledgement), 16–24 h.** With a cron and an emitter, notification becomes real. This closes the largest gap in the ten-stage workflow: `claimDueOperationalExports` (`convex/observability.ts:1191`), `recordOperationalDeliveryAttempt` (:1265) and `acknowledgeOperationalExport` (:1370) all have zero callers today.

**Step 4 — REC-04 (operator read surface), 12–16 h.** An operator must be able to see the queue, the outbox and the failures. `apps/api/src/app.ts` already has `/v1/operations/readiness` (:921), `/v1/operations/metrics` (:932) and `/v1/operations/events` GET (:873), all guarded by `authorizeOperator` (:263) — but they read the in-memory `OperationalEventBuffer` (`apps/api/src/operations.ts:58`), capped at `MAX_OPERATIONAL_EVENTS = 500` (:52), not the durable store. The read surface must read durable state.

**Step 5 — REC-17 (lease reclamation), 2–3 h.** `reclaimExpiredLeases` (`convex/jobQueue.ts:527`) is called only from `reserve` (:643), so a stalled lease is reclaimed only when new work arrives. Moving it onto the cron in Step 1 removes that coupling for almost no effort — it is the cheapest high-value fix in the register.

**Step 6 — REC-20 (audit coverage), 6–10 h.** Wire `writeAuditEvent` into the kill switch (`convex/killSwitches.ts:81` engage, :118 release) and the queue administration paths, and give `audit.write` a caller or delete it.

**Step 7 — REC-29 and REC-28 (backup/restore and restart recovery), 10–14 h.** Document the restore procedure, run one drill against an existing approved non-production target, and exercise the restart-recovery path that is designed but never tested.

**Step 8 — REC-31 (alert rules and escalation), 8–12 h.** Thresholds and escalation on top of the SLO windows (`computeSloWindow` at `convex/observability.ts:371`, `getSloWindows` :395). Without it, January operations is reactive polling.

**Step 9 — REC-27 (purge schedule), 2 h incremental.** Five purge functions exist and none is scheduled: `purgeExpiredObservations` (:426), `purgeExpiredOperationalEvents` (:957), `purgeExpiredOperationalOutbox` (:1588), `purgeExpiredResendWebhooks` (`convex/resendWebhooks.ts:948`), `purgeExpired` (`convex/idempotency.ts:104`) and `purgeExpired` (`convex/nonces.ts:76`). Add them to the cron from Step 1.

**Step 10 — REC-09, REC-23, REC-50 (CI parity and documentation correctness), 6–9 h.** Add `convex:typecheck` and the guardrails to `.github/workflows/ci.yml` so CI matches `pnpm validate` (`package.json:27`); correct the runbook that cites the non-existent `convex/rateLimits.ts` and the never-emitted `CREDENTIAL_EXPIRING` signal; add a documentation-reference guardrail so this class of drift fails the build.

**Step 11 — Owner actions, in parallel from day one.** REC-06 (enable HTTP actions — the live `.site` probe returns 404 "This Convex deployment does not have HTTP actions enabled"), REC-07 (approve an identity provider and commit `auth.config.ts`), REC-10 (branch protection on `main` — this installation gets 403 reading it), REC-08 (deployment automation, after REC-10 lands so the workflow is not a bypass). These have the longest lead time and the shortest work time. **Start them immediately, in parallel with Step 1.**

Everything else in the register is P1, P2 or FUTURE and should not compete for January hours. The sequence above totals roughly **80–120 engineering hours** plus owner time, and it makes the ten-stage workflow executable end to end for the first time.

---

## 20. Item 16 — Additional automation that would reduce FSTS manual operations

### REC-51 — No automated verification that deployed configuration matches the fail-closed config module
- **Priority:** P1
- **Evidence:** `packages/config/src/index.ts` enumerates 47 `API_HUB_*` names and parses them with a strict `booleanFlag()` at lines 18–27 that fails closed. Nothing verifies that the live deployment's environment actually sets the flags the code expects. A missing flag fails closed at boot, which is correct, but a flag that is present with an unexpected value is silently accepted and there is no report of what the deployment is actually running with.
- **Reusable:** the config module itself; `apps/api/src/app.ts` `/readyz` (:358) and `/v1/health` (:374) as the place to surface a non-secret configuration fingerprint.
- **Solution:** add a startup check that emits one operational event listing the 47 flag **names** and whether each is set, unset or defaulted — never the values. Then a scheduled comparison against the committed `.env.example` catches drift between what the code expects and what the deployment has.
- **Owner:** API Hub, Chat 5.
- **Hours:** 4–6 h.
- **Security:** names and set/unset state only. A configuration dump that includes values would be a secret leak; the event must go through `redactMetadata` (`packages/observability/src/index.ts:101`).
- **Depends:** REC-01, REC-02.
- **January impact:** **MEDIUM.** It turns "the deployment fails closed" into "the deployment fails closed for a known reason".

### REC-52 — No automated dependency update path
- **Priority:** P2
- **Evidence:** `package.json:27` includes `pnpm deps:check` in `validate`, but there is no update automation and no scheduled dependency review. `.github/workflows/ci.yml` has a single job with 11 steps and no dependency workflow. `convex` is pinned at 1.52.0 and Vitest at 4.1.12; a security advisory in either would require a manual sweep.
- **Reusable:** the existing `deps:check` script and the pnpm workspace lockfile.
- **Solution:** enable Dependabot or Renovate for the pnpm workspace, grouped by ecosystem and limited to patch and minor updates with a weekly schedule. Security advisories bypass the schedule. Do **not** enable auto-merge — `main` should require the CI check (REC-10) first.
- **Owner:** API Hub, Chat 5.
- **Hours:** 2–4 h.
- **Security:** a direct improvement; the only risk is auto-merge, which is why it is explicitly excluded.
- **Depends:** REC-10 for safe merge gating.
- **January impact:** **LOW.**

### REC-53 — No scheduled capacity and backlog report
- **Priority:** P2
- **Evidence:** `convex/jobQueue.ts:955` `size` and `convex/observability.ts:1486` `listOperationalOutbox` exist, and `MAX_SWEEP = 200` (`convex/jobQueue.ts:51`) bounds every sweep. Nothing reports queue depth, outbox backlog, dead-letter count or quarantine count over time, so a slow accumulation is invisible until a sweep starts timing out.
- **Reusable:** `size` (:955), `listOperationalOutbox` (:1486), `listOperationalOutboxAttempts` (:1528), `listResendWebhookQuarantine` (`convex/resendWebhooks.ts:929`), `listByStatus` (`convex/jobQueue.ts:1012`).
- **Solution:** one scheduled report that records six counts as an operational metric. It is deliberately not an alert (REC-31 owns alerting); it is a trend line that makes a capacity problem visible before it becomes an incident.
- **Owner:** API Hub, Chat 5.
- **Hours:** 4–6 h.
- **Security:** counts only.
- **Depends:** REC-02, REC-31.
- **January impact:** **LOW.**

### REC-54 — No automated detection of duplicated artifacts across lanes
- **Priority:** P2
- **Evidence:** `scripts/generate-sbom.mjs` appears independently on PR #8 (`2552abf`) and PR #13; `docs/qa/FINAL-CANDIDATE-VERIFICATION-356822c.md` and `tests/certification/independent-final-review.test.ts` appear independently on the QA branch. This was found by manual inspection during this assessment, which means it will be found again by manual inspection next time — or not at all.
- **Reusable:** the git history is the source of truth; no new tooling is needed.
- **Solution:** a scheduled or PR-triggered script that lists files added on more than one open branch with different content hashes, and posts the list as a PR comment. This is a coordination aid for the PM, not a gate.
- **Owner:** PM, with API Hub, Chat 5 for the script.
- **Hours:** 3–5 h.
- **Security:** none.
- **Depends:** none.
- **January impact:** **LOW** directly, **MEDIUM** if it prevents a freeze-time merge conflict.

### REC-55 — No post-deploy smoke verification of the 18 HTTP routes
- **Priority:** P1
- **Evidence:** `convex/http.ts` defines 18 routes, each with a separate bearer token and a fail-closed guard (`timingSafeEqual` :57, `bearerToken` :66, fail-closed at :74–81). The live `.site` probe returns 404 because HTTP actions are not enabled (REC-06). There is no script that, after a deploy, confirms each route returns the expected fail-closed status on a missing token — which is the only safe unauthenticated probe.
- **Reusable:** the route list in `convex/http.ts`, and the `MAX_BODY_BYTES = 131_072` (:38) / `MAX_CLOCK_SKEW_MS = 60_000` (:39) / `MAX_FIELD_LENGTH = 512` (:41) bounds that a probe should also verify.
- **Solution:** a smoke script that, for each of the 18 routes, sends a request with no bearer token and asserts a 401 — never a 200, never a 500, never a 404. Run it after every deploy and on a schedule. A 404 means HTTP actions are disabled (REC-06); a 200 means a route is unguarded, which is a P0 security regression.
- **Owner:** API Hub, Chat 5.
- **Hours:** 4–6 h.
- **Security:** this is a security test, and it is safe because it only asserts that access is **denied**. It must never send a valid token in the probe.
- **Depends:** REC-06 (HTTP actions enabled) for the script to pass rather than report 404.
- **January impact:** **HIGH** — it is the verification step that proves REC-06 was fixed correctly and stays fixed.

---

## 21. Consolidated recommendation register

| ID | Finding | Priority | Hours | Lane | January impact |
|---|---|---|---|---|---|
| REC-01 | No internal detection: the Hub cannot raise its own operational events | P0 | 10–14 | Chat 5 | HIGH |
| REC-02 | No scheduler: every maintenance, probe and dispatch path is manual | P0 | 8–12 | Chat 5 | HIGH |
| REC-03 | The operational outbox has no dispatcher | P0 | 16–24 | Chat 5 | HIGH |
| REC-04 | No operator read surface: the console is a static shell | P1 | 12–16 | Chat 5 | MEDIUM |
| REC-05 | No credential expiry, and no rotation automation | P1 | 10–14 | Chat 5 | MEDIUM |
| REC-06 | The HTTP surface is not live: no HTTP actions are deployed | P0 | 2–4 (+ owner) | Owner | CRITICAL |
| REC-07 | No identity provider: ADR-0005 Option 2 leaves the control plane with no human authentication | P0 | 4–8 (+ owner) | Owner | CRITICAL |
| REC-08 | No deployment automation and no environment separation | P0 | 8–12 | Chat 5 | HIGH |
| REC-09 | CI does not run `convex:typecheck`, and has no coverage gate | P1 | 2–3 | Chat 5 | MEDIUM |
| REC-10 | No branch protection on `main` | P1 | 0 (owner) | Owner | MEDIUM-HIGH |
| REC-11 | No subscription entitlement model | P1 / FUTURE | 24–32 | Chat 3/5 | LOW (HIGH commercial) |
| REC-12 | No tenant-scoped credential isolation proof | P1 | 12–18 | Chat 5 | LOW (BLOCKING for 2nd customer) |
| REC-13 | No pricing version history surface | P2 | 6–8 | Chat 5 | NONE |
| REC-14 | No durable customer-facing receipt | P2 | 0 | Chat 3 | NONE |
| REC-15 | Live billing must stay disabled, and there is no kill switch for it | P1 (guard) | 2 | Chat 5 | NONE |
| REC-16 | Two independent queue implementations | P1 | 16–24 | Chat 5 | NEGATIVE if attempted in January |
| REC-17 | Lease reclamation depends on inbound traffic | P1 | 2–3 | Chat 5 | HIGH |
| REC-18 | No dead-letter replay path | P1 | 6–8 | Chat 5 | MEDIUM-HIGH |
| REC-19 | Quarantined provider messages can never be resolved | P1 | 6–10 | Chat 5 | MEDIUM |
| REC-20 | `audit.write` has zero callers; audit coverage narrower than the runbook claims | P1 | 6–10 | Chat 5 | HIGH |
| REC-21 | `/v1/metrics` is unauthenticated and in-process only | P2 | 2 | Chat 5 | LOW |
| REC-22 | No rate limit on the HTTP ingress itself | P2 | 6–8 | Chat 5 | LOW-MEDIUM |
| REC-23 | Documentation drift creates false assurance | P2 | 3–4 | Chat 5 | MEDIUM |
| REC-24 | No security scanning beyond a secret grep | P2 | 3–4 | Chat 5 | LOW-MEDIUM |
| REC-25 | No telemetry exporter: observability stops at the process boundary | P1 | 12–18 | Chat 5 | MEDIUM |
| REC-26 | Worker concurrency is a single in-process loop | P2 | 4–6 | Chat 5 | LOW |
| REC-27 | Unbounded-growth tables have purge functions but no purge schedule | P1 | 2 (in REC-02) | Chat 5 | MEDIUM |
| REC-28 | Restart recovery is designed but not exercised | P1 | 6–8 | Chat 5 | MEDIUM-HIGH |
| REC-29 | No backup or restore procedure for the Convex deployment | P1 | 4–6 | Owner/5 | HIGH |
| REC-30 | No circuit breaker between the Hub and Compliance Core | P2 | 14–20 | Chat 5 | LOW |
| REC-31 | No alert rules, no thresholds, no escalation | P1 | 8–12 | Chat 5 | HIGH |
| REC-32 | Health states are computed but never persisted on a clock | P2 | in REC-02 | Chat 5 | MEDIUM |
| REC-33 | No operational digest and no daily reconciliation report | P2 | 6–8 | Chat 5 | MEDIUM |
| REC-34 | No governed path for the Hub to request advisory analysis | P1 | 16–24 | Chat 3/5 | LOW |
| REC-35 | The AI Hub connector calls a route the API Hub does not expose | P0 | 8–12 | Chat 3/5 | HIGH (integration) |
| REC-36 | Operational outbox has no dispatcher and no acknowledgement path | P0 | 14–20 | Chat 5 | HIGH |
| REC-37 | Acknowledgement is not an authority event, so closure cannot be verified | P1 | 6–10 | Chat 5 | MEDIUM |
| REC-38 | No escalation path when delivery exhausts its attempts | P1 | 4–6 | Chat 5 | MEDIUM |
| REC-39 | Two independent durable queue implementations inside one repository | P2 | 2–3 | Chat 5 | LOW |
| REC-40 | Duplicate generated artifacts across open branches | P2 | 1–2 | PM | LOW |
| REC-41 | Three integration adapters with three different confirmation states | P2 | 4–6 | Chat 3/5 | LOW |
| REC-42 | TAYA already has the cron pattern the Hub is missing | P0 | 3–5 | Chat 5 | CRITICAL |
| REC-43 | AI Hub's approval engine is the governed-repair gate the Hub needs | P1 | 10–16 | AI Hub/5 | LOW (HIGH commercial) |
| REC-44 | The conformance harness and compliance-core client are reusable and underused | P1 | 6–10 | Chat 3/5 | MEDIUM |
| REC-45 | Explicit deferral list, with reasons | FUTURE | 0 | PM | POSITIVE |
| REC-46 | HTTP actions are not enabled on the live deployment | P0 | 1–2 | Owner | CRITICAL |
| REC-47 | No approved identity provider, so no human can authenticate | P0 | 4–8 | Owner | CRITICAL |
| REC-48 | No deployment automation and no protected main branch | P0 | 5–7 | Chat 5/Owner | CRITICAL |
| REC-49 | No backup or restore procedure for the Convex deployment | P0 | 6–10 | Owner/5 | CRITICAL |
| REC-50 | Runbook references a file that does not exist | P1 | 3–5 | Chat 5 | MEDIUM |
| REC-51 | No automated verification that deployed config matches the fail-closed config module | P1 | 4–6 | Chat 5 | MEDIUM |
| REC-52 | No automated dependency update path | P2 | 2–4 | Chat 5 | LOW |
| REC-53 | No scheduled capacity and backlog report | P2 | 4–6 | Chat 5 | LOW |
| REC-54 | No automated detection of duplicated artifacts across lanes | P2 | 3–5 | PM/5 | LOW |
| REC-55 | No post-deploy smoke verification of the 18 HTTP routes | P1 | 4–6 | Chat 5 | HIGH |

**Counts by priority (55 recommendations):** 13 P0 (REC-01, 02, 03, 06, 07, 08, 35, 36, 42, 46, 47, 48, 49), 25 P1, 16 P2, 1 FUTURE. REC-11 is counted once as P1 with a FUTURE internal half; REC-15 is counted once as P1. Where a finding appears twice (REC-29/REC-49 and REC-46/REC-06 both describe the same blocker from two evaluation angles), the duplicate is intentional: section 18 restates the January blockers with the minimum clearing action, and the register lists both so that neither evaluation area is left unanswered.

**Effort:** the P0 set alone is roughly **90–130 hours**, of which **10–20 hours are owner/admin actions** no development lane can perform. The full register is **250–350 hours**. That is why the deferral list (REC-45) matters: the January window can absorb the P0 set and the first five P1 items, and nothing more.

---

## 22. Closing assessment

The ARMA API Hub is, in engineering terms, a well-built set of primitives with no nervous system. The authorization model is server-derived and correct: `getVerifiedSubject` requires a verified identity from a pinned issuer, `requireMfaAssurance` fails closed with `MFA_REQUIRED`, `requireGovernedAdminAuthority` guards administration, and a SERVICE principal can never hold global authority (`convex/lib/authz.ts:88`). The durable queue has lease generation fencing (`convex/jobQueue.ts:170`), bounded payloads (`MAX_PAYLOAD_BYTES = 65_536` :49) and a bounded scheduling horizon (`MAX_SCHEDULE_HORIZON_MS = 3_600_000` :228). The HTTP boundary fails closed and compares bearer tokens in constant time (`convex/http.ts:57,66,74–81`). The outbox has bounded backoff, a bounded attempt ceiling and lease fencing. The audit trail has five indexes and a redaction layer.

None of that is in doubt, and none of it is enough, because **the pieces are not connected**. There is no `convex/crons.ts`. There are zero `scheduler.run*` calls in the repository. `audit.write` has zero callers. `claimDueOperationalExports` has zero callers. `recordOperationalDeliveryAttempt` has zero callers. `acknowledgeOperationalExport` has zero callers. `reclaimExpiredLeases` is called only from `reserve`. Five purge functions are unscheduled. The kill switch writes no audit row and no operational event. Credentials cannot expire because there is no `expiresAt` field. Quarantined webhooks cannot be resolved because three schema fields (`status`, `resolvedEventId`, `resolvedAt` at `convex/schema.ts:1291`) are never written. And on the live deployment, HTTP actions are not enabled, so the 18 routes in `convex/http.ts` are unreachable.

The consequence is precise and worth stating plainly: **the ten-stage operational workflow — detection, durable incident, investigation, notification, repair recommendation, authorized repair PR, independent QA, authorized release, monitoring, verified closure or reopening — cannot execute today.** Stages 3 (investigation) and 9 (monitoring) exist as primitives. Stage 1 exists only as an inbound push. Stages 2, 4, 5, 7 and 10 exist as unwired contracts. Stages 6 and 8 are outside the Hub entirely and have no governed path in.

That is not a criticism of the code that exists. It is the finding that the Hub is roughly **one maintenance layer and four owner actions** away from being operable, and that the maintenance layer is the same three files in every case: a cron file, an emitter, and a dispatcher. TAYA already has the cron file. The outbox already has the dispatcher's state machine. The audit layer already has the emitter's redaction. The work is connection, not construction, and the sequence in section 19 is ordered so that each connection makes the next one possible.

The five hard blockers for January are REC-06/REC-46 (HTTP actions disabled), REC-07/REC-47 (no identity provider), REC-08/REC-48 (no deploy automation and no branch protection), REC-29/REC-49 (no backup or restore procedure) and the absence of the maintenance layer itself (REC-01, REC-02, REC-03, REC-36, REC-42). Four of those five require an owner or admin action that no development lane can take. That is the single most important thing for the PM to act on: **the critical path to January runs through owner configuration, not through engineering hours.** A lane can write a cron file in an afternoon; only the owner can enable HTTP actions, approve an identity provider, protect `main` and schedule a backup.

Nothing in this addendum authorises a deployment, a merge, a new sandbox, a database, spending, or any change to Chat 1's convergence branch. Every recommendation above is scoped to the existing repository, the existing approved infrastructure, and the existing lane boundaries. Where a recommendation names an owner action, it is named because no lane can perform it — not because this lane proposes to.

*End of addendum.*
