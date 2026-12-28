# ARMA API HUB — CHAT 5 — P0 PHASE 1A OPERATIONAL READINESS AND PHASE 1B INFRASTRUCTURE REUSE

**Date:** 2026-12-28 (UTC)
**Lane:** Chat 5 — Deployment, Infrastructure and Administrative Access Readiness
**Approved development deployment:** `merry-mockingbird-631` (existing; no new sandbox, database, or replacement deployment created)
**Branch:** `phase8/chat5-hub-convergence` (deliverable committed here; no merge, no deploy, no PR)
**Repository:** `thefsts/arma-api-hub` (only repository writable by this lane)
**Git identity:** `thefsts <amorebey@gmail.com>`

---

## §0 Method, scope and evidence classification

This report refreshes the 2026-12-23 infrastructure assessment, answers the 12 Phase 1A items, reviews reusable patterns from existing FSTS systems for Phase 1B, and returns one concise list of verified owner requirements. Owner action is requested **only** where an actual operation failed, with the exact failure evidence.

**Standing restrictions honoured.** No deployment, no merge, no new hosted infrastructure, no paid resource, no credential value exposed, no force-push or branch deletion, no modification of Chat 1's convergence branch. All work is additive documentation on `phase8/chat5-hub-convergence`.

**Evidence tags:**

| Tag | Meaning |
| --- | --- |
| **LIVE** | Observed by an outbound probe against the real deployment during this session (2026-12-28). |
| **STATIC** | Read from a committed file at a named commit SHA. |
| **GITHUB** | Read from the GitHub API / `gh` CLI. |
| **IN-PROCESS** | Observed in a local command run inside the sandbox. |
| **UNVERIFIED** | Cannot be confirmed with the access available to this lane; the exact blocking failure is recorded. |
| **INFERRED** | Logical conclusion from two or more verified facts. |

**Commits referenced:**

| Ref | SHA | Note |
| --- | --- | --- |
| `main` | `7b07b89` | 2026-12-21 15:28:49 UTC |
| `phase9/final-api-hub-convergence` (PR #10 head) | `62b8f5d` | current convergence candidate, OPEN |
| `phase9/chat3-operational-delivery` (PR #22 head) | `3256457` | OPEN, CI green 2026-12-28T13:59:01Z |
| `foundation/platform-runtime` | `ab20dc8` | new branch since 2026-12-23 |
| `repair/chat6-convergence-reconciliation` | `d598c87` | PR #20 merged into the convergence branch, not `main` |
| `thefsts/fsts-ai-hub` local clone | `ecec63b` | Phase 1B reference system (read-only) |

---

## §1 Refreshed assessment — what changed and what did not

| Signal | 2026-12-23 | 2026-12-28 | Verdict |
| --- | --- | --- | --- |
| `GET .convex.cloud/version` | `20261221T010119Z-bbaa04ba5dc8` | **identical** | No new code deployment. |
| `GET .convex.site/version` | 404 "HTTP actions not enabled" | **identical** | HTTP actions still unavailable. |
| `main` head | `7b07b89` | **identical** | `main` unchanged. |
| PR #10 | OPEN, head `67094b3` | OPEN, head `62b8f5d` | Candidate advanced; still unmerged. |
| PR #20 | — | **MERGED** into `phase9/final-api-hub-convergence` (`3b7440e`) | Merged into the convergence branch, **not `main`**. |
| PR #22 | — | OPEN, head `3256457`, CI success | New operational-delivery work (health, observability, SLO, scheduler). |
| `foundation/platform-runtime` | — | `ab20dc8` | New branch. |

**Important nuance.** Convex deployment environment variables are **not** observable over HTTP. An owner who set environment variables on `merry-mockingbird-631` would not change the build id. So this report does **not** claim the owner did nothing: it states that (a) **no new code deployment** occurred (build id unchanged), and (b) **environment configuration cannot be confirmed** from outside because reading it requires a Convex access token (R2 in §4).

---

## §2 Phase 1A — item-by-item operational readiness status

### Item 1 — Refresh previous infrastructure assessment

**Verdict: COMPLETE.** The 2026-12-23 assessment is refreshed in §1. The material change is the new operational-delivery work on PR #22 (health states, transport observability, SLO windows, scheduler requirements) and the merge of PR #20 into the convergence branch. The deployment itself is unchanged.

### Item 2 — Verify actual Convex project and deployment identities

**Verdict: deployment identity CONFIRMED; project identity UNVERIFIED.**

| Fact | Evidence |
| --- | --- |
| Deployment name | `merry-mockingbird-631` (LIVE) |
| API origin | `https://merry-mockingbird-631.convex.cloud` → HTTP 200 (LIVE) |
| HTTP-actions origin | `https://merry-mockingbird-631.convex.site` → HTTP 404 (LIVE) |
| Deployed build id | `20261221T010119Z-bbaa04ba5dc8` (LIVE) |
| Other deployments referenced | none real — only `placeholder-deployment` / `some-other-deployment` in examples (STATIC) |
| Project slug / team | **UNVERIFIED** — `npx convex@1.52.0 env get … --deployment merry-mockingbird-631` → `401 Unauthorized: MissingAccessToken` (IN-PROCESS) |

Cross-check from the Chat 7 provider inventory (STATIC, `docs/integration/CHAT7-PROVIDER-DISCOVERY-COST-OPTIMIZATION.md`): Convex P04 is **LIVE**; the Hub development deployment is `merry-mockingbird-631`; the AI Hub deployment is `standing-dotterel-776`. There is exactly one real Hub deployment.

### Item 3 — Inspect existing development and production environment separation

**Verdict: separation is by configuration and a single deployment; no production deployment exists (by design).**

- `docs/operations/RUNTIME-HOSTING-PLAN.md`: exactly one approved non-production environment — `merry-mockingbird-631`; **"Production is deliberately not selected."** (STATIC)
- `infrastructure/development/README.md`, `infrastructure/preview/README.md`, `infrastructure/production/README.md` are **placeholders** on `main`, on the convergence branch, and on the operational-delivery branch. No concrete IaC definitions exist. (STATIC)
- GitHub Actions environments: `total_count: 0` — no `development`/`preview`/`production` environments are configured. (GITHUB)
- Configuration-level separation exists and fails closed: `environmentSchema = z.enum(['development','preview','production'])`, `API_HUB_ENV` defaults to `development`, and the DEVELOPMENT boundary returns false in any other environment (`packages/config/src/index.ts` lines 9, 30, 261–267). (STATIC)
- `ARMA_ENVIRONMENT` selects the Convex-side environment; `API_HUB_DEV_*` variables are DEVELOPMENT-only. (STATIC)

**Assessment:** this is consistent with the Phase 0 design, not a defect. There is no production deployment, so there is no production separation to verify yet.

### Item 4 — Verify current deployed code against GitHub

**Verdict: deployed code is pre-convergence `main`-lineage; it is NOT the current `main` head and NOT the convergence candidate.**

| Fact | Evidence |
| --- | --- |
| Deployed build timestamp | 2026-12-21 01:01:19 UTC (LIVE, from build id) |
| `main` head commit time | 2026-12-21 15:28:49 UTC (`7b07b89`) — **~14.5 h after the deployed build** (STATIC) |
| `convex/http.ts` on `main` | **absent** — `git ls-tree origin/main -- convex/http.ts` is empty (STATIC) |
| `convex/http.ts` on candidate | present (`62b8f5d`) (STATIC) |
| HTTP router reachable | **no** — `.site` 404 for every path (LIVE) |
| `main` baseline | 31 convex files, 127 exported functions, 38 tables (STATIC) |
| Convergence candidate | 38 convex files, 187 exported functions, 52 tables (STATIC) |
| Exact deployed function inventory | **UNVERIFIED** — `npx convex@1.52.0 function-spec --deployment merry-mockingbird-631` → 401 MissingAccessToken (IN-PROCESS) |

**Conclusion:** the deployed bundle cannot contain `convex/http.ts` because that file is not on `main`; the router-absent 404 confirms it. The deployed revision is an earlier `main`-lineage revision than `7b07b89`. The exact deployed function list needs a credential (R2).

### Item 5 — Verify actual HTTP action availability

**Verdict: HTTP actions are NOT available. 0 of 16 routes are reachable.**

- `GET https://merry-mockingbird-631.convex.site/version` → **404**, body `This Convex deployment does not have HTTP actions enabled.` (LIVE)
- `POST` probes on 7 candidate routes — `/queue/size`, `/queue/jobs`, `/internal/routing-gate/route`, `/receipts/record`, `/operations/events/list`, `/v1/webhooks/resend`, `/v1/webhooks/resend/ownership` — all **404** (LIVE)
- `GET /nonexistent` → **404**, same body (LIVE) → router absent, not route misconfiguration.

The convergence candidate declares **16 POST routes** across 16 distinct paths (`convex/http.ts`, 16 `http.route({` registrations, all `method: 'POST'`). None is live because the router is not deployed.

### Item 6 — Confirm trusted authentication issuer configuration

**Verdict: UNVERIFIED (blocked on credential).**

- The code reads `ARMA_TRUSTED_ISSUER` at `convex/lib/authz.ts:50` and fails closed when it is unset (`getVerifiedSubject` requires `identity.issuer === issuer`). (STATIC)
- `.env.example:53` has `ARMA_TRUSTED_ISSUER=` empty. (STATIC)
- Deployment env is not exposed over HTTP; the read failed:

  ```
  $ npx convex@1.52.0 env get ARMA_TRUSTED_ISSUER --deployment merry-mockingbird-631
  ✖ Error fetching GET https://api.convex.dev/api/deployment/merry-mockingbird-631/team_and_project
    401 Unauthorized: MissingAccessToken: An access token is required for this command.
  ```

- The identity provider must emit `amr`/`acr` for MFA to be enforceable (`docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md` §6). (STATIC)

### Item 7 — Verify Curtis Weems (`FSTS_OWNER`) and Justin Thomas (`FSTS_SUPER_ADMIN`) authorization with MFA

**Verdict: UNVERIFIED (blocked on credential). Code path is present and fail-closed.**

- Authorization chain: `requireGovernedAdminAuthority` = verified subject → ACTIVE durable binding → `principalType:'HUMAN'` → admin role → MFA (`hasMfaAssurance` reads `amr`/`acr`; `requireMfaAssurance` → `FORBIDDEN`/`MFA_REQUIRED`). (STATIC, `convex/lib/authz.ts`)
- Canonical binding shape for both admins: `principalType:'HUMAN'`, `roles:['admin']`, `global:true`, all environments, `state:'ACTIVE'`, `principalId` = verified `identity.subject`. (STATIC, `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md`)
- Table `principalAuthorizations` has **no unique index on `principalId`** — provisioning must be idempotent. (STATIC, `convex/schema.ts:201`)
- Reading the rows requires a Convex credential; `npx convex@1.52.0 data --deployment merry-mockingbird-631 principalAuthorizations` would fail with the same 401. (IN-PROCESS, same failure as Item 6)

### Item 8 — Verify credentials, references, environment bindings and provider configuration (no secret values)

**Verdict: name-level inventory complete; value-level verification blocked (R2). No secret value was read or printed.**

**Environment variable names read by code (STATIC):**

- **18 direct `process.env` reads** across the repo: `API_HUB_CONNECTOR_DELIVERY_DISABLED`, `API_HUB_OUTBOUND_DELIVERY_DISABLED`, `ARMA_ENVIRONMENT`, `ARMA_OPERATIONS_ACTOR`, `ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_QUEUE_ACTOR`, `ARMA_QUEUE_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`, `ARMA_RESEND_FORWARDING_ENABLED`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, `ARMA_RESEND_OWNERSHIP_SERVICE_ID`, `ARMA_RESEND_SOURCE_ID`, `ARMA_RESEND_WEBHOOK_ENABLED`, `ARMA_ROUTING_GATE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_SERVICE_ID`, `ARMA_TRUSTED_ISSUER`, `HUB_RECEIPT_SECRET`, `RESEND_WEBHOOK_SECRET`.
- **`API_HUB_*` config names** read through `loadConfig()`: **47** on the convergence candidate, **61** on the operational-delivery branch (up from 47 — PR #22 adds outbox/notification config).

**Credential model (STATIC):** `credentialVersions` stores **metadata only** — `serviceId`, `keyId`, `version`, `state`, `algorithm`, timestamps — **no secret material**. Secrets are supplied from the runtime environment and never persisted.

**Provider configuration (STATIC, Chat 7 provider inventory):**

| Provider | Status | Note |
| --- | --- | --- |
| Convex | **LIVE** | `merry-mockingbird-631` (dev) |
| OpenTelemetry (OTLP) | **CONFIGURED** | Shared backend candidate across API Hub and AI Hub (`API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT`) |
| PostgreSQL + Redis | **CONFIGURED (local)** | `DATABASE_URL`, `QUEUE_URL` are local placeholders in `.env.example` |
| Clerk | LIVE (TAYA only) | **Not** a Hub dependency — the Hub is headless, 0 public functions, no `auth.config.ts` |
| Resend | Consolidation candidate | Shared receiver on PR #10; not the sending path |

**Gap noted (Phase 1B):** `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT` appears in `.env.example` but is **not read by any code and not in the config schema** (STATIC). The endpoint is declared but not wired.

### Item 9 — Complete API and worker hosting and runtime verification

**Verdict: runtime NOT VERIFIED LIVE — blocked on the Node 24 host and build (R4).**

**What failed (IN-PROCESS):**

| Attempt | Result |
| --- | --- |
| `node --version` | `v22.23.5` (repo requires Node 24.x) |
| `pnpm --version` | `bash: pnpm: command not found` |
| `ls apps/api/dist/server.js` | `No such file or directory` (no build) |
| `ls apps/worker/dist/main.js` | `No such file or directory` (no build) |
| `ls node_modules` | absent |
| `df -h /` | 1.7 GB free (80% used) |

**Code-level verification (STATIC):**

- `apps/worker/src/main.ts`: `loadGovernedBoundary(config)` throws on a misconfigured DEVELOPMENT boundary; logs `queue: in-memory-dev-only` (disabled) or `queue: durable-http` (enabled); when the boundary is null the loop idles and calls only `queue.reserve(now)`; `SIGINT`/`SIGTERM` → `loop.stop()`; fatal startup → `process.exitCode = 1`.
- `apps/worker/src/loop.ts`: single-flight (`if (stopping || inFlight !== null) return`), no unhandled rejections, graceful drain, idempotent `stop()`, `isRunning()`, `isTickInFlight()`.
- Health endpoints implemented on the operational-delivery branch (`apps/api/src/app.ts`): `GET /healthz` → `{status:'ok'}`, `GET /readyz` (503 when a mandatory dependency is UNAVAILABLE), `GET /v1/health` (four-state vocabulary `AVAILABLE`/`DEGRADED`/`UNAVAILABLE`/`UNKNOWN`). **Not deployed** — not on `main`.

**Host:** the approved host is "the operator's existing development host" (`RUNTIME-HOSTING-PLAN.md`); it is not accessible from this sandbox and has not been confirmed to run Node 24.

### Item 10 — Prepare secure deployment, rollback, backup and restore procedures

**Verdict: procedures complete on paper; restore drill NOT executed.**

| Procedure | Status | Location |
| --- | --- | --- |
| Deployment (additive, 7 ordered steps) | Documented | `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §2 |
| Rollback (configuration-first, 5 steps) | Documented | `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4 |
| Backup / restore / DR | **Prepared in this assignment** | `docs/runbooks/BACKUP-RESTORE.md` |
| Restore drill | **NOT EXECUTED** | §7 of the new runbook |

**New in this assignment:** `docs/runbooks/BACKUP-RESTORE.md` — covers the 52-table data inventory, the verified Convex CLI export/import commands (`convex export --deployment … --path …`, `convex import --deployment … --format zip …`), backup record fields, cadence/retention proposal, pre-restore gates, post-restore verification, rollback-vs-restore decision table, RPO/RTO proposal (24 h / 4 h), disaster scenarios, backup security, and the restore-drill procedure with acceptance criteria. It states plainly that the drill is not executed and why (401 MissingAccessToken + no authorised non-production target).

### Item 11 — Verify branch protection and CI enforcement

**Verdict: CI runs and is green; branch protection is UNVERIFIABLE; CI has one gap.**

**Failed reads (GITHUB):**

```
$ gh api repos/thefsts/arma-api-hub/branches/main/protection
{"message":"Resource not accessible by integration", … "status":"403"}
$ gh api repos/thefsts/arma-api-hub/rulesets
[]
$ gh secret list
failed to get secrets: HTTP 403: Resource not accessible by integration
$ gh variable list
failed to get variables: HTTP 403: Resource not accessible by integration
$ gh api repos/thefsts/arma-api-hub/environments
{"total_count":0,"environments":[]}
```

**CI (STATIC, `.github/workflows/ci.yml`):** one job "Verify (Node 24 / pnpm)", `permissions: contents: read`, 9 steps — install, format:check, lint, typecheck, convex:guardrails, test, build, secret:scan, deps:check. **No `convex:typecheck` step**, although `pnpm validate` includes it. Recent runs are green: PR #22 (`2026-12-28T13:59:01Z`, success) and PR #10 (`2026-12-23T23:24:16Z`, success).

**Enforcement:** cannot be confirmed from the API. The owner must confirm in the GitHub UI that `main` requires a pull request, the "Verify (Node 24 / pnpm)" check, and no direct pushes (R3).

### Item 12 — Coordinate authenticated application-level testing with Chat 4

**Verdict: coordinated; the live run is blocked by the same root cause (router absent).**

Chat 4 owns the live harness (`docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md`):

- Location: `tests/certification/live/`; entry `tests/certification/live-development-e2e.test.ts`; `describe.skipIf(!AUTHORIZED)`.
- Authorization gate: **both** `API_HUB_LIVE_E2E_AUTHORIZED=true` and `API_HUB_ENV=development`.
- Preflight network probes against the DEVELOPMENT boundary: `POST /queue/size` with the queue token → 200; queue rejects the gate token → 401; gate rejects no-auth → 401; gate rejects the queue token → 401; gate admits a signed synthetic request; `GET /health` on the Core reports kill switch not engaged and contract version `1.0.0`.
- Status in the harness doc: "harness prepared, live run NOT EXECUTED."

**Coordination finding:** every preflight network probe targets a `.site` route that currently returns 404. A live run today would stop **BLOCKED at preflight** before enqueuing anything. The Chat 4 live run therefore has a hard dependency on **R1** (merge PR #10 + deploy) and **R4** (Node 24 host) in §4. Chat 5 will not run the Chat 4 harness; the handoff is the dependency list and the verified preflight state.

---

## §3 Phase 1B — reusable patterns from existing FSTS systems

Reviewed the local read-only clone of `thefsts/fsts-ai-hub` (`ecec63b`) — an existing FSTS system — plus the in-repo operational-delivery work. No other FSTS repository is accessible from this chat. No new hosted infrastructure, account, or project is proposed; every adaptation reuses an existing approved platform.

| Pattern | FSTS AI Hub implementation | ARMA API Hub current state | Adaptation (no new infrastructure) |
| --- | --- | --- | --- |
| **Multi-job CI with a dedicated Convex validation job** | 3 jobs: *Verify*; *Convex backend validation* (`typecheck:convex`, `test:convex`, codegen only when `vars.CONVEX_DEPLOYMENT` is set); *Dependency audit* (`pnpm audit --audit-level=high`) | 1 job, 9 steps, **no `convex:typecheck`** | Add a `convex:typecheck` step (or a second job) so CI matches `pnpm validate`; add a conditional codegen step gated on a repo variable, mirroring AI Hub's "skip when not configured" pattern. ~1.5 h. |
| **Fail-closed zod config validator** | `ServiceConfigSchema` + `loadConfig()` throwing `ConfigError` | `packages/config` zod `loadConfig()` with 47/61 `API_HUB_*` names, fail-closed | Already aligned. Adopt AI Hub's `ConfigError` naming for consistency across systems. No new dependency. |
| **Single shared OTEL observability backend** | `OTEL_EXPORTER_OTLP_ENDPOINT` + `OTEL_SERVICE_NAME`; provider P17 **CONFIGURED** | `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT` in `.env.example` but **not read by code and not in the config schema** | Wire an OTLP exporter that reads `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT`, add `OTEL_SERVICE_NAME`, and point at the **existing** AI Hub OTEL backend. The Hub's own `transportObservations` table remains the source of truth; OTEL is an export, not a second authority. ~3 h. |
| **Incident response vocabulary** | 5 categories (security, safety, compliance, cost, availability), SEV-1…SEV-4, 6 phases (detection → triage → containment → eradication → recovery → review) | `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md` + kill-switch runbooks | Align the API Hub runbook to the SEV-1…SEV-4 scale and the 5 categories so one severity vocabulary covers both systems. ~1 h. |
| **Emergency shutdown control model** | Global stop + per-scope suspension (identity, agent version, tool, provider, model, connected system); suspension cannot self-reinstate; audited | `CONTROL_PLANE`/global and connector kill switches; held work preserved | Already aligned. Optionally adopt the "suspended scope cannot reinstate itself" wording. No code change required. |
| **Secret scanning** | `scripts/scan-secrets.mjs` | `scripts/secret-scan.mjs` | Same pattern. No change. |
| **Convex push/deploy workflow** | `convex:push` = `convex dev --once`; codegen conditional | `npx convex deploy --yes` in the deployment package (more complete: ordered, additive, rollback) | Keep the API Hub deployment package; adopt only the conditional-codegen idea for CI. |

**Reuse conclusion:** the highest-value, lowest-risk adaptations are (1) the CI Convex validation job with `convex:typecheck` and conditional codegen, (2) wiring the already-declared OTEL endpoint to the existing shared AI Hub backend, and (3) aligning the incident severity vocabulary. None creates hosted infrastructure, an account, or a paid resource.

---

## §4 Verified owner requirements (one concise list)

Each requirement is tied to an **actual failed operation** observed in this session. No requirement is raised on assumption.

| # | Failed operation (exact evidence) | Required correction | Existing platform | Responsible party |
| --- | --- | --- | --- | --- |
| **R1** | `POST https://merry-mockingbird-631.convex.site/queue/size` → **404** `This Convex deployment does not have HTTP actions enabled.` (identical for all 16 routes and `/nonexistent`). Cause: `convex/http.ts` is absent from `main` (`git ls-tree origin/main -- convex/http.ts` empty); present only on `phase9/final-api-hub-convergence` (`62b8f5d`). | Merge PR #10 (or an approved equivalent convergence candidate) to `main`. | GitHub + Convex | FSTS owner (merge authority). Chat 5 is prohibited from merging. |
| **R2** | `npx convex@1.52.0 env get ARMA_TRUSTED_ISSUER --deployment merry-mockingbird-631` → **401 Unauthorized: MissingAccessToken**. Same for `function-spec` and `export`. | Either (a) run and return the results (names/status only, **no values**): `npx convex env list --deployment merry-mockingbird-631` (confirm the 15 env names are set), `npx convex function-spec --deployment merry-mockingbird-631` (confirm 187 functions + HTTP routes), and a query confirming two `ACTIVE` `principalAuthorizations` rows for Curtis Weems and Justin Thomas; or (b) provide a scoped read-only Convex token to this lane. | Convex | FSTS owner |
| **R3** | `gh api repos/thefsts/arma-api-hub/branches/main/protection` → **403 Resource not accessible by integration**; `rulesets` → `[]`; `gh secret list` / `gh variable list` → **403**. | Confirm in the GitHub UI that `main` requires a pull request, the "Verify (Node 24 / pnpm)" status check, and no direct pushes; or grant the integration `admin:read`. | GitHub | FSTS owner |
| **R4** | `pnpm --version` → **command not found**; `node --version` → **v22.23.5**; `apps/api/dist/server.js` and `apps/worker/dist/main.js` → **No such file**; 1.7 GB free disk. | Provide access to the approved Node 24 development host, or run the build + start there and return the worker log line (`queue: in-memory-dev-only` when the boundary is disabled). | Operator's existing development host (`RUNTIME-HOSTING-PLAN.md`) | FSTS owner |
| **R5** | `npx convex@1.52.0 export --deployment merry-mockingbird-631 --path /tmp/hub-backup.zip` → **401 Unauthorized: MissingAccessToken**. | Authorise a restore drill into a non-production deployment the owner already owns (Chat 5 may not create one), or accept the backup/restore procedure as documented-only. | Convex | FSTS owner |

**Recommended engineering changes (not owner blockers — no failed operation):**

- Add `convex:typecheck` to `.github/workflows/ci.yml` (CI is weaker than `pnpm validate` by one step).
- Wire `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT` to the existing shared OTEL backend and add `OTEL_SERVICE_NAME`.
- Align `OPERATIONS-INCIDENT-RESPONSE.md` to the SEV-1…SEV-4 vocabulary.

---

## §5 Remaining engineering hours

| Work item | Hours | Blocked on |
| --- | --- | --- |
| Merge + deploy convergence candidate to `merry-mockingbird-631`, verify 52 tables and 16 routes | 1.0 | R1 |
| Verify deployment env (15 names) + `ARMA_TRUSTED_ISSUER` + `function-spec` | 0.5 | R2 |
| Verify the two admin bindings + MFA claim emission | 0.5 | R2 |
| CI: add `convex:typecheck` + conditional codegen | 1.5 | — |
| API + worker runtime verification on the Node 24 host | 3.0 | R4 |
| OTEL exporter wiring to the shared AI Hub backend | 3.0 | — |
| Incident severity vocabulary alignment | 1.0 | — |
| Restore drill execution and record | 3.0 | R5 |
| Chat 4 live E2E window coordination | 2.0 | R1 + R4 |
| **Total** | **15.5** | |

**Critical path to a verified operational state:** R1 (merge) → deploy → R2 (env + function-spec + admin bindings) → R4 (host runtime). R3 (branch protection) and R5 (restore drill) are hardening, not on the critical path.

---

## §6 Deliverables

| File | Purpose |
| --- | --- |
| `docs/status/CHAT5-P0-PHASE1A-OPERATIONAL-READINESS-AND-PHASE1B-INFRASTRUCTURE-REUSE-2026-12-28.md` | This report. |
| `docs/runbooks/BACKUP-RESTORE.md` | New backup, restore, DR and restore-drill runbook (Item 10). |

Both committed to `phase8/chat5-hub-convergence`. No merge, no deploy, no new infrastructure, no credential value exposed.

---

*End of report.*
