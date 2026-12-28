# ARMA API Hub — Independent Engineering Assessment Addendum (2026-12-23)

**Author:** Chat 4 (Independent QA / Security / Release Certification)
**Repository:** `thefsts/arma-api-hub`
**Branch:** `phase8/qa-final-verification-356822c`
**Head at time of writing:** `a62fea71f6624bfa39c850e4455f8265430f8b66`
**Candidate under assessment:** PR #10 head `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c`
**Main reference:** `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Companion document (already delivered):** `docs/qa/CHECKPOINT-2026-12-23-STATUS.md`

---

## 0. Scope, method and honesty statement

This addendum is a **new** independent engineering assessment of the entire ARMA API
Hub and its responsibilities inside the five FSTS infrastructure systems (ARMA API
Hub, FSTS Compliance Core, QUALIVANTA, REGIVANTA, FSTS AI Hub). It does not repeat
the December 23 development status checkpoint. Where an item was already recorded
there, it is listed once under **§1.3 Carried-forward (not new)** and is not
re-derived.

Every finding below is grounded in a file read in this repository at the candidate
SHA, or in an actual API call made from this lane. No endpoint, field, authority,
permission or behaviour is invented. Where a claim cannot be verified from this
lane, the cell says so explicitly.

The assessment is **advisory only**. Chat 4 does not author candidate code, does not
expand implementation scope, and does not approve its own work. No code was changed
by this addendum. No merge, deployment, live operation, spending, billing or
security testing was performed.

### 0.1 Effective GitHub repository permissions (tested, not assumed)

The addendum directive required verifying effective Ninja GitHub repository
permissions rather than assuming access. Each call was made with the lane's
configured token via `gh api repos/<owner>/<repo>`:

| Repository | Result | HTTP | Consequence for this assessment |
| --- | --- | --- | --- |
| `thefsts/arma-api-hub` | `thefsts/arma-api-hub` | 200 | Full read of the candidate. |
| `thefsts/fsts-ai-hub` | `thefsts/fsts-ai-hub` | 200 | AI Hub contract and issues #10/#11/#16 readable; used as real evidence. |
| `thefsts/arma-partner-api-sandbox` | `thefsts/arma-partner-api-sandbox` | 200 | Readable; not used in this addendum. |
| `thefsts/qualivanta` | `Not Found` | 404 | QUALIVANTA-side code cannot be inspected; statements are requirements only. |
| `thefsts/regivanta` | `Not Found` | 404 | REGIVANTA-side code cannot be inspected; receiving contract is `PARTIAL`. |
| `thefsts/FSTS-COMPLIANCE-CORE` | `Not Found` | 404 | Core-side code cannot be inspected; only the vendored handoff contract is authoritative here. |

`gh api user` returns `403 Resource not accessible by integration` and
`gh api orgs/thefsts/repos` returns `404`; the token is repository-scoped, not
org-scoped. The three 404s are therefore **access limits of this lane**, not
evidence that the repositories do not exist. Where a recommendation depends on one
of those repositories it is marked externally dependent.

### 0.2 Priority vocabulary

| Priority | Meaning |
| --- | --- |
| **P0** | Blocks the end-to-end FSTS operational workflow or internal production; must be closed before January operational readiness. |
| **P1** | Required before internal production or commercial release, or a material security/monitoring gap. |
| **P2** | Important engineering quality, reuse or automation improvement; can follow January. |
| **FUTURE** | Explicitly deferrable; not required for January. |

---

## 1. How the API Hub supports the full FSTS operational workflow

The directive asks how the Hub supports the complete FSTS operational workflow:

> Detection → durable incident or defect → investigation → notification → repair
> recommendation → authorized repair PR → independent QA → authorized release →
> monitoring → verified closure or reopening.

The Hub is a **transport and governance** system. It must not absorb the authority
of the other four systems (`docs/architecture/BOUNDARIES.md`). The table below maps
each stage to the authoritative owner and to what the Hub actually implements at
`e9f5cc3`.

| # | Workflow stage | Authoritative owner | What the Hub implements today | Gap (new finding) |
| --- | --- | --- | --- | --- |
| 1 | Detection | Hub (transport/connector/dependency/cost) | `transportObservations`, `dependencyHealthSnapshots`, `connectorHealth`, `componentHealthSnapshots`, `operationalMetricsWindows`, `sloWindows`, `costAnomalies`; `/v1/health`, `/readyz`, `/v1/metrics`, `/v1/operations/readiness` | No scheduler computes SLO windows or evaluates breaches; no internal detector emits operational events — detection is push-only from callers (R-01, R-03). |
| 2 | Durable incident or defect | REGIVANTA owns enterprise incident lifecycle; Hub owns transport-scoped incident reference | `connectorIncidents` (minimal), `operationalEvents` with `incidentRef`, `operationalOutbox` (unwired) | Outbox producer/driver unwired; incident record too thin for workflow linkage (R-02, R-05). Defect tracking is a development-lane concern, not a Hub authority. |
| 3 | Investigation | Hub provides redacted telemetry; AI Hub may advise | `getTraceByCorrelation`, `listFailuresByWindow`, `listOperationalOutboxAttempts`, `auditEvents`, `transportObservations` | No cross-system correlation propagation; no governed AI-assisted investigation context export (R-19, R-15). |
| 4 | Notification | REGIVANTA owns enterprise notification; Hub owns delivery | `operationalAlertExportSchema`, outbox ack state machine | No outbound notification dispatch; no delivery driver; operators poll `/v1/operations/events` (R-02, R-04). |
| 5 | Repair recommendation | Development lane / AI Hub advisory / REGIVANTA remediation tracking | Correlation IDs only | No linkage from transport incident to repair recommendation (R-05, R-15). Hub must not author remediation authority. |
| 6 | Authorized repair PR | GitHub / development lane | Not a Hub responsibility | None for Hub. |
| 7 | Independent QA | QUALIVANTA | Evidence manifest builder `buildEvidenceManifest` (`tests/certification/live/manifest.ts`) | QUALIVANTA ingestion blocked (`thefsts/qualivanta#28`); manifest builder not wired into CI (R-10). |
| 8 | Authorized release | Owner approval + QA | Deployment package (`docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md`), fail-closed defaults | Live DEVELOPMENT E2E not executed (owner authorization) (R-10). |
| 9 | Monitoring | Hub | `/v1/metrics`, `/v1/operations/*`, SLO docs, runbooks | No scheduler, no alert dispatch, console is a static shell (R-01, R-04, R-17). |
| 10 | Verified closure or reopening | REGIVANTA owns closure; Hub verifies transport recovery | `setIncidentStatus` → `RESOLVED`; `/v1/operations/readiness` returns `READY` | No automated verified-closure signal, no reopen tracking, no closure→REGIVANTA export (R-05, R-02). |

**Assessment.** The Hub implements the *primitives* for stages 1, 3, 4, 9 and 10,
but the automation that connects them is not wired: there is no scheduler, the
durable outbox has no producer and no delivery driver, and operational events are
only recorded when an external caller posts them. The workflow is therefore
**manually driven today**. The recommendations in §2 close that wiring without
expanding the Hub's authority.

### 1.3 Carried-forward items (already in the December 23 checkpoint — not new)

These are recorded for completeness only and are **not** new findings:

- MFA enforced only on the three `convex/productOnboardings.ts` mutations
  (checkpoint §8 `MFA-SCOPE`).
- AI Hub expects `POST /v1/operations`; Hub has no governed invocation endpoint
  (checkpoint §8 `AIHUB-CONNECTOR`, AI Hub issue #10).
- QUALIVANTA evidence ingestion blocked (`thefsts/qualivanta#28`).
- Live DEVELOPMENT E2E not executed (no owner authorization).
- REGIVANTA / Compliance Core wire bindings fail-closed (external spec pending).
- Commercial metering tables exist; live billing disabled; no live reconciliation.
- Bundle 2 regulatory keys absent from this repo.

---

## 2. Recommendations (new findings)

Each recommendation carries the metadata the directive requires: priority, evidence
and exact implementation references, existing reusable code, proposed technical
solution, responsible system and development lane, estimated remaining engineering
hours, security implications, dependencies, and impact on January readiness.

### R-01 — Wire a Convex scheduler for maintenance and derived work — **P0**

| Field | Value |
| --- | --- |
| Priority | **P0** |
| Areas | 1, 2, 7, 8, 14 |
| Evidence | There is no `convex/crons.ts`. The following internal mutations/queries have **no caller outside tests** (verified by repo-wide grep): `capabilities.expireGrants` (`convex/capabilities.ts:116`), `observability.purgeExpiredObservations` (`convex/observability.ts:426`), `purgeExpiredOperationalEvents` (`:957`), `purgeExpiredOperationalOutbox` (`:1588`), `computeSloWindow` (`:371`), `claimDueOperationalExports` (`:1191`), idempotency purge (`convex/idempotency.ts:111`), nonce purge (`convex/nonces.ts:83`). |
| Reusable code | All the mutations above already exist and are tested; `packages/observability/src/slo.ts` (`computeSloWindow`) is pure and deterministic. |
| Proposed solution | Add `convex/crons.ts` registering scheduled internal mutations: every 1 min `claimDueOperationalExports` and `expireGrants`; every 5 min `computeSloWindow` for active scopes; hourly the `purge*` functions. Pass server time from the scheduler wrapper (never caller time). No new infrastructure. |
| Responsible system / lane | ARMA API Hub backend — Chat 1 (core platform). |
| Est. hours | 6–10 h (incl. tests + `convex:guardrails`). |
| Security implications | Positive: restores capability-grant expiry (R-08) and bounded retention. Scheduler must pass server-derived time only; guardrails must confirm the scheduled functions stay internal-only. |
| Dependencies | None (Convex native scheduler). |
| January readiness impact | **HIGH** — without it, SLO windows are never computed, retention never purges, grants never expire, and the outbox is never claimed. |

### R-02 — Wire the durable operational outbox producer and delivery driver — **P0**

| Field | Value |
| --- | --- |
| Priority | **P0** |
| Areas | 1, 2, 7, 10, 14 |
| Evidence | `enqueueOperationalExport` (`convex/observability.ts:1100`), `claimDueOperationalExports` (`:1191`), `recordOperationalDeliveryAttempt` (`:1265`) and `acknowledgeOperationalExport` (`:1370`) have **zero callers outside tests**. No worker tick, loop or HTTP route drives them. The Hub's own control mutations do not enqueue exports or emit events: `killSwitches.engage`/`release` (`convex/killSwitches.ts:81,118`), `credentials.revoke` (`convex/credentials.ts:125`), `connectors.openIncident` (`convex/connectors.ts:116`) contain no `operationalOutbox`/`operationalEvents` write. |
| Reusable code | `packages/observability/src/outbox.ts` state machine (PENDING→IN_FLIGHT→DELIVERED→ACKNOWLEDGED, deterministic backoff); `operationalOutbox`, `operationalOutboxAttempts`, `operationalExportAcks` tables (`convex/schema.ts:1067+`); worker loop (`apps/worker/src/loop.ts`). |
| Proposed solution | (a) **Producer:** emit `operationalEvents` and call `enqueueOperationalExport` from the control mutations that change state. (b) **Driver:** a worker tick (or scheduler) claims due exports, POSTs to the REGIVANTA receiver, records the attempt, and awaits acknowledgement. (c) **Ack:** wire `acknowledgeOperationalExport` to the REGIVANTA acknowledgement path. |
| Responsible system / lane | ARMA API Hub backend — Chat 1; REGIVANTA receiver contract — REGIVANTA lane. |
| Est. hours | 10–16 h (producer + driver + tests); receiver side externally dependent. |
| Security implications | Payloads stay redacted (`payloadDigest`, no secrets); delivery idempotent via `idempotencyKey`; ack replay/conflict handling already implemented (`convex/observability.ts:1364+`). |
| Dependencies | R-01; REGIVANTA receiving contract confirmation (`docs/integrations/REGIVANTA-RECEIVING-CONTRACT.md`, currently `PARTIAL`). |
| January readiness impact | **HIGH** — the Detection→Notification→REGIVANTA handoff is non-functional today. |

### R-03 — Emit operational events automatically from Hub control actions — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 1, 8, 10, 14, 16 |
| Evidence | Event kinds are defined (`packages/observability/src/operations.ts:35-44`: `CREDENTIAL_EXPIRING`, `KILL_SWITCH_ENGAGED`, `SPENDING_LIMIT_BLOCKED`, `INCIDENT_OPENED`, …). The **only** producer is the HTTP route `POST /operations/events` (`convex/http.ts:711`, `recordServiceOperationalEvent` at `:765`) — push-only from callers. No internal detector emits these kinds. |
| Reusable code | `packages/observability/src/operations.ts`; `recordOperationalEvent` (`convex/observability.ts:501`); `recordServiceOperationalEvent` (`:554`). |
| Proposed solution | Emit `operationalEvents` inside the control mutations that already change state (kill switch engage/release, vendor shutdown, spend-limit block, credential revoke, incident open/resolve, reconciliation open/resolve). Add a scheduled credential-expiry scan (with R-01) that emits `CREDENTIAL_EXPIRING` before expiry. |
| Responsible system / lane | ARMA API Hub backend — Chat 1. |
| Est. hours | 6–10 h. |
| Security implications | Category/severity remain server-derived; no caller assertion; metadata redacted. |
| Dependencies | R-01 for the scheduled credential-expiry scan. |
| January readiness impact | **MEDIUM-HIGH** — detection currently depends on an external caller remembering to POST an event. |

### R-04 — Outbound notification and acknowledgement dispatch — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 1, 8, 10, 14, 16 |
| Evidence | The Resend integration is **inbound webhook verification only** (`convex/http.ts:837` `/v1/webhooks/resend`, `:998` `/v1/webhooks/resend/ownership`). No outbound email/Slack/PagerDuty/opsgenie dispatch exists. `operationalAlertExportSchema` exists (`packages/contracts/src/regivanta.ts:111`) but has no dispatcher. Operators poll `GET /v1/operations/events` (`apps/api/src/app.ts:873`). |
| Reusable code | Outbox state machine; `operationalAlertExportSchema`; `operationalExportAcks` table. |
| Proposed solution | Keep the Hub as transport: route alerts through the outbox to REGIVANTA (owner of enterprise incident lifecycle and notification) and/or a thin notification adapter behind an approved provider. Do **not** build a notification product inside the Hub. Track acknowledgement via `operationalExportAcks`. |
| Responsible system / lane | ARMA API Hub (Chat 1) + REGIVANTA (notification owner). |
| Est. hours | 8–16 h (largely dependent on the REGIVANTA receiving contract). |
| Security implications | Alert payloads redacted, no secrets; ack replay protected. No new spending without owner approval. |
| Dependencies | R-02; REGIVANTA receiver; approved provider. |
| January readiness impact | **MEDIUM-HIGH** — the Notification stage is manual. |

### R-05 — Extend the transport incident record with workflow references (without duplicating REGIVANTA) — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 1, 2, 14 |
| Evidence | `connectorIncidents` (`convex/schema.ts:404`) has only `incidentId`, `connectorId`, `severity`, `status` (`OPEN`/`ACKNOWLEDGED`/`RESOLVED`), `summary`, `openedAt`, `closedAt`. `openIncident`/`setIncidentStatus` (`convex/connectors.ts:116,137`). No `correlationId`, owner, `acknowledgedAt`, `externalIncidentRef`, `reopenCount`, `verifiedClosureAt`. |
| Reusable code | Existing `connectorIncidents` table; `operationalEvents.incidentRef`; `auditEvents`. |
| Proposed solution | Add optional `correlationId`, `acknowledgedAt`, `ownerRef`, `externalIncidentRef` (REGIVANTA), `reopenCount`, `verifiedClosureAt`. Keep enterprise incident lifecycle in REGIVANTA (`docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`); the Hub records a transport-scoped reference and verified transport recovery (`/v1/operations/readiness` = `READY`). |
| Responsible system / lane | ARMA API Hub backend — Chat 1. |
| Est. hours | 4–8 h. |
| Security implications | Audit every status change; keep `complianceClaim: 'NONE'` / `certificationClaim: 'NONE'`. |
| Dependencies | R-02 for export; REGIVANTA incident contract. |
| January readiness impact | **MEDIUM** — workflow traceability. |

### R-06 — Per-operator identity, MFA and audit on the operator surface — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 2, 5, 14 |
| Evidence | The operator surface is protected by a **single shared bearer token** checked by `operatorTokenMatches` (`apps/api/src/operations.ts:106`, constant-time) via `authorizeOperator` (`apps/api/src/app.ts:263`). `app.ts:778` states "Every route below requires an explicit operator token". There is no per-operator identity, no MFA, no role separation, and no human attribution in the audit actor. |
| Reusable code | `convex/lib/authz.ts` (verified issuer, `principalAuthorizations`, `requireGovernedAdminAuthority`, `hasMfaAssurance`/`requireMfaAssurance`). |
| Proposed solution | Bind operator routes to the same verified-issuer + `principalAuthorizations` + MFA path used by admin mutations; keep the token only as a service-to-service fallback; attribute the audit actor to the verified human subject. |
| Responsible system / lane | ARMA API Hub backend — Chat 1 / Chat 6 (security). |
| Est. hours | 8–12 h. |
| Security implications | **HIGH** — a shared token is a single point of compromise and operator actions carry no MFA or human attribution. |
| Dependencies | `ARMA_TRUSTED_ISSUER` configured by owner. |
| January readiness impact | **MEDIUM-HIGH** — internal production security gate. |

### R-07 — Extend durable denial audit and MFA scope to all privileged mutations — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 2, 5, 14 |
| Evidence | `recordDeniedAdministration` (`convex/audit.ts:71`) is called only from the three governed wrappers in `convex/productOnboardings.ts`. Other privileged mutations (`killSwitches`, `credentials`, `costControls`, `costVendors`, `serviceIdentities`, `policies`, `systems`, `services`, `connectors`, `webhooks`, `externalIntegrations`, `receipts`, `audit`) use `requireGlobal`/`requireRole` without durable denial audit. MFA is applied only via `requireGovernedAdminAuthority` (`convex/productOnboardings.ts:160,251,307`). |
| Reusable code | `recordDeniedAdministration`; `convex/lib/audit.ts` (`AUTHORIZATION_DENIAL_CODES`, `isAuthorizationDenial`); `requireGovernedAdminAuthority`; `requireMfaAssurance`. |
| Proposed solution | Wrap the remaining privileged mutations in governed wrappers that catch `AUTHORIZATION_DENIAL_CODES` and write a durable denial audit; apply `requireMfaAssurance` to all admin-role mutations. |
| Responsible system / lane | ARMA API Hub backend — Chat 1 / Chat 6. |
| Est. hours | 6–12 h. |
| Security implications | **HIGH** — closes an audit blind spot and the residual MFA gap. |
| Dependencies | None. |
| January readiness impact | **MEDIUM-HIGH**. |

### R-08 — Capability-grant expiry enforcement — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 2, 5 |
| Evidence | `capabilities.hasCapability` (`convex/capabilities.ts:37`) checks `grant.status === 'ACTIVE'` only; `expireGrants` (`:116`) is the only expiry evaluator and has no caller (see R-01). The enforcement path `convex/lib/authz.ts:209` uses `principalAuthorizations.capabilities` (no expiry), and `capabilityGrants` is not referenced outside `convex/capabilities.ts` — so the gap is **latent** today but becomes a live security defect the moment `capabilityGrants` is adopted as an enforcement source. |
| Reusable code | `expireGrants`; `hasCapability`. |
| Proposed solution | Wire `expireGrants` via the scheduler (R-01). If `capabilityGrants` becomes an enforcement source, evaluate expiry when building the authorization context. |
| Responsible system / lane | ARMA API Hub backend — Chat 1. |
| Est. hours | 2–4 h (after R-01). |
| Security implications | **MEDIUM** — expired grants could remain `ACTIVE` if the table is adopted. |
| Dependencies | R-01. |
| January readiness impact | **LOW-MEDIUM** (latent). |

### R-09 — Execute the bounded performance and capacity baseline — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 3, 6, 14 |
| Evidence | `docs/qa/PERFORMANCE-TEST-PLAN.md` is explicitly **NOT EXECUTED**; no throughput/latency numbers exist. Bounded patterns do exist in code (`.take(limit)`, `MAX_OPERATIONAL_EVENTS = 500` at `apps/api/src/operations.ts:48`). |
| Reusable code | The plan's dimensions; synthetic harness (`tests/support/harness.ts`); in-process tests. |
| Proposed solution | Execute the bounded plan against the approved DEVELOPMENT deployment `merry-mockingbird-631` under owner authorization; record p50/p95/p99 and error rate; no production load, synthetic data only. |
| Responsible system / lane | Chat 4 (QA) execution; Chat 1 / Chat 5 for the environment. |
| Est. hours | 8–16 h (execution + evidence). |
| Security implications | Bounded, synthetic, no real vendor charges. |
| Dependencies | Owner authorization for the DEVELOPMENT deployment; live E2E. |
| January readiness impact | **MEDIUM-HIGH** — no capacity claim can be made without it. |

### R-10 — Live DEVELOPMENT E2E and CI evidence-manifest automation — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 2, 3, 14, 16 |
| Evidence | `tests/certification/live-development-e2e.test.ts` is skipped unless `AUTHORIZED`; the evidence manifest builder `buildEvidenceManifest`/`manifestDigest` (`tests/certification/live/manifest.ts`) is invoked by ad-hoc scripts, not by a package script or CI step. |
| Reusable code | `buildEvidenceManifest`, `manifestDigest`, `sha256File`; the existing CI workflow. |
| Proposed solution | Run the live E2E under owner authorization; add a CI/package script that produces the evidence manifest + digest for each candidate SHA and attaches it for QUALIVANTA ingestion. |
| Responsible system / lane | Chat 4 (QA) + Chat 1 (CI). |
| Est. hours | 4–8 h (E2E) + 2–4 h (CI manifest). |
| Security implications | No secrets in evidence; redaction secret count recorded in the manifest. |
| Dependencies | Owner authorization; QUALIVANTA `#28` for ingestion. |
| January readiness impact | **MEDIUM-HIGH**. |

### R-11 — Reconcile the AI Hub `/v1/operations` contract — **P1**

| Field | Value |
| --- | --- |
| Priority | **P1** |
| Areas | 3, 14 |
| Evidence | The AI Hub connector expects `POST /v1/operations` (AI Hub issue #10 open, verified via `gh api`; `ApiHubOperationRequestSchema` in AI Hub `packages/contracts/src/connectors.ts`). The Hub's routes are `/v1/validate` (`apps/api/src/app.ts:399`), `/v1/dispatch` (`:542`), `/v1/operations/events` (`:813`), `/v1/operations/readiness` (`:921`), `/v1/operations/metrics` (`:932`). See `docs/integration/AI-HUB-RECONCILIATION.md`. |
| Reusable code | `packages/governed-product-client` HTTP transport; AI Hub `ApiHubOperationRequestSchema`. |
| Proposed solution | Reconcile the contract: either add a governed `/v1/operations` invocation route that maps to the governed envelope, or have the AI Hub adopt the governed-product SDK. Do not invent endpoints; fail-closed until confirmed. |
| Responsible system / lane | ARMA API Hub (Chat 1) + AI Hub lane. |
| Est. hours | 8–16 h. |
| Security implications | Governed envelope, signed request, idempotency, replay protection. |
| Dependencies | AI Hub issue #10; cross-PM decision. |
| January readiness impact | **HIGH** for AI Hub interoperability (blocked). |

### R-12 — Unify retry/backoff policy across job queue and outbox — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 4, 11 |
| Evidence | Two divergent backoff implementations: `apps/worker/src/retry.ts:9` (`RETRY_SCHEDULE_MS = [1s, 5s, 30s, 120s, 600s]`) and `packages/observability/src/outbox.ts:35-36,68` (`BASE_BACKOFF_MS = 1000`, exponential, capped at `MAX_BACKOFF_MS = 300000`). |
| Reusable code | Both modules; `packages/observability/src/outbox.ts` backoff is deterministic and pure. |
| Proposed solution | Extract one shared backoff module (e.g. in `packages/observability`) and consume it from both; if the schedules are intentionally different, document why. |
| Responsible system / lane | ARMA API Hub backend — Chat 1. |
| Est. hours | 2–4 h. |
| Security implications | None material; determinism preserved. |
| Dependencies | None. |
| January readiness impact | **LOW**. |

### R-13 — Consolidate and document the dual ingress surfaces — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 4, 11 |
| Evidence | Two ingress surfaces with distinct bearer tokens: Convex HTTP routes (`convex/http.ts`: `/queue/*`, `/receipts/*`, `/operations/*`, `/internal/routing-gate/route`, `/v1/webhooks/resend`) and the API server (`apps/api/src/app.ts`: `/v1/validate`, `/v1/dispatch`, `/v1/operations/*`, `/healthz`, `/readyz`, `/v1/health`, `/v1/metrics`). |
| Reusable code | Existing token auth; `apps/api/src/operations.ts`. |
| Proposed solution | Document the ingress map and token ownership in one place; consider a single gateway/reverse-proxy configuration; ensure no route duplication. |
| Responsible system / lane | ARMA API Hub — Chat 1. |
| Est. hours | 2–4 h (docs) / 8–12 h (gateway). |
| Security implications | Reduces config drift and attack surface. |
| Dependencies | None. |
| January readiness impact | **LOW-MEDIUM**. |

### R-14 — Promote reusable FSTS packages and the evidence-manifest builder — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 12, 16 |
| Evidence | Reusable workspace packages already exist: `packages/observability` (SafeLogger, redaction, outbox, SLO), `packages/contracts` (regivanta, cost, envelopes, idempotency), `packages/governed-product-client`/`-conformance`/`-adapters`, `packages/compliance-core-client` (signed receipt primitives). The evidence-manifest builder lives under `tests/certification/live/manifest.ts`. |
| Reusable code | All of the above. |
| Proposed solution | Publish these as internal packages consumed by REGIVANTA/QUALIVANTA/AI Hub to avoid reimplementation; move the manifest builder into a package for QUALIVANTA ingestion. |
| Responsible system / lane | ARMA API Hub — Chat 1 (packaging) + consuming systems. |
| Est. hours | 4–8 h. |
| Security implications | Shared redaction/observability reduces per-repo drift; ensure no secrets in packages. |
| Dependencies | Cross-repo access (currently 404 for REGIVANTA/QUALIVANTA/Core). |
| January readiness impact | **LOW-MEDIUM**. |

### R-15 — Governed AI-assisted investigation (advisory only) — **P2 / FUTURE**

| Field | Value |
| --- | --- |
| Priority | **P2 / FUTURE** |
| Areas | 9 |
| Evidence | No AI code exists in the Hub. `docs/architecture/BOUNDARIES.md` states the Hub does not own "AI model governance or autonomous high-impact decisions"; `docs/integration/AI-HUB-RECONCILIATION.md` assigns AI governance to the AI Hub. The AI Hub connector is blocked (#10). |
| Reusable code | Redacted read models: `transportObservations`, `auditEvents`, `operationalEvents`, outbox attempts. |
| Proposed solution | Expose read-only, redacted investigation context via governed contracts; the AI Hub performs analysis and returns advisory findings; any remediation executes only through existing governed admin mutations with human approval and audit. Use the existing `assertNoComplianceStateAuthority` pattern (`packages/compliance-core-client/src/index.ts:597`) so AI output is never an instruction. No autonomous remediation in the Hub. |
| Responsible system / lane | AI Hub (analysis) + ARMA API Hub (context export) + REGIVANTA (remediation tracking). |
| Est. hours | 16–32 h (blocked; deferrable). |
| Security implications | Must not leak secrets; AI output advisory only; human approval required. |
| Dependencies | AI Hub #10; AI governance approval. |
| January readiness impact | **LOW** (deferrable). |

### R-16 — Automated dead-letter replay and reconciliation sweep — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 7, 16 |
| Evidence | Dead-letter path: `apps/worker/src/boundary.ts:917`, `apps/worker/src/processor.ts:114`. No replay route exists in `convex/http.ts`. `AMBIGUOUS` outcomes route to reconciliation (`apps/worker/src/retry.ts` `requiresReconciliation`) with manual resolution. |
| Reusable code | `jobQueue` reschedule/release; outbox retry state machine. |
| Proposed solution | Add a scheduled reconciliation sweep (with R-01) listing `AMBIGUOUS`/`HELD`/reconciliation-open items and emitting alerts; add an operator-gated, audited, bounded replay mutation for dead-lettered jobs. |
| Responsible system / lane | ARMA API Hub — Chat 1. |
| Est. hours | 6–10 h. |
| Security implications | Replay must be audited and bounded; never blind-retry `AMBIGUOUS`. |
| Dependencies | R-01. |
| January readiness impact | **MEDIUM**. |

### R-17 — Console read-model backend — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 1, 8 |
| Evidence | `apps/console/src/shell.ts` is a static Phase 0 HTML shell with no data binding. |
| Reusable code | `/v1/operations/*` endpoints; `/v1/metrics`. |
| Proposed solution | Build a server-side console backend that reads the durable operational read models (not the in-process buffer) with scoped identity; or defer and rely on CLI/API. |
| Responsible system / lane | ARMA API Hub — Chat 1. |
| Est. hours | 16–32 h (deferrable). |
| Security implications | No privileged credentials in the browser (`shell.ts` footer); server-side scoped identity. |
| Dependencies | R-02, R-03. |
| January readiness impact | **LOW** (deferrable). |

### R-18 — Schedule retention/purge jobs — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 1, 8 |
| Evidence | `purgeExpiredObservations` (`convex/observability.ts:426`), `purgeExpiredOperationalEvents` (`:957`), `purgeExpiredOperationalOutbox` (`:1588`), idempotency purge (`convex/idempotency.ts:111`), nonce purge (`convex/nonces.ts:83`) have no callers. |
| Reusable code | These mutations. |
| Proposed solution | Schedule them via R-01. |
| Responsible system / lane | ARMA API Hub — Chat 1. |
| Est. hours | 2–4 h (part of R-01). |
| Security implications | Bounded retention prevents unbounded growth; authoritative records are not purged. |
| Dependencies | R-01. |
| January readiness impact | **LOW-MEDIUM**. |

### R-19 — Cross-system correlation and trace propagation — **P2**

| Field | Value |
| --- | --- |
| Priority | **P2** |
| Areas | 8, 12 |
| Evidence | The Hub mints trace/correlation IDs (`docs/operations/OBSERVABILITY.md`); `operationalOutbox` carries `correlationId`/`causationId` (`convex/schema.ts:1078-1079`). No documented propagation to REGIVANTA/QUALIVANTA. |
| Reusable code | `correlationId` in `operationalOutbox` and `transportObservations`. |
| Proposed solution | Include `correlationId` in all cross-system exports and document the trace handoff. |
| Responsible system / lane | ARMA API Hub + REGIVANTA/QUALIVANTA. |
| Est. hours | 4–8 h. |
| Security implications | Correlation IDs are opaque, non-secret. |
| Dependencies | R-02; receiving contracts. |
| January readiness impact | **LOW-MEDIUM**. |

### R-20 — Bundle 2 regulatory connectors — **FUTURE (defer; out of Hub scope)**

| Field | Value |
| --- | --- |
| Priority | **FUTURE** |
| Areas | 13 |
| Evidence | `DATA_GOV_API_KEY`, `NVD_API_KEY`, `OPENSTATES_API_KEY` are absent from `arma-api-hub` (repo grep + GitHub code search returning 0 in `org:thefsts`). Open States must use API v3; LegiScan/EUR-Lex remain disabled. |
| Reusable code | None in this repo. |
| Proposed solution | Keep regulatory collection in the external collector (Compliance Core / AI Hub). The Hub provides governed transport only if a confirmed contract exists. |
| Responsible system / lane | Compliance Core / AI Hub. |
| Est. hours | 0 (out of scope). |
| Security implications | None for the Hub. |
| Dependencies | External regulatory collector. |
| January readiness impact | **None** for the Hub. |

---

## 3. Safely deferrable functionality (area 13)

The following can be deferred past January without blocking the operational workflow:
live billing/metering activation (commercial, owner-gated), the full console UI
(R-17), governed AI-assisted remediation (R-15), Bundle 2 regulatory connectors
(R-20), multi-region/HA topology, and customer-facing portals. None of these is a
prerequisite for the Hub's transport-and-governance role in the workflow.

---

## 4. Fastest clean and safe implementation sequence (area 15)

Ordered by dependency and January impact. Each step is additive, fail-closed, and
does not expand the Hub's authority.

| Step | Recommendation | Est. hours | Unblocks |
| --- | --- | --- | --- |
| 1 | R-01 scheduler | 6–10 h | SLO computation, retention, grant expiry, outbox claiming |
| 2 | R-02 outbox producer + driver | 10–16 h | Durable delivery to REGIVANTA |
| 3 | R-03 automatic operational events | 6–10 h | Real detection signals |
| 4 | R-04 notification/ack dispatch | 8–16 h | Notification stage (REGIVANTA-dependent) |
| 5 | R-05 incident workflow references | 4–8 h | Traceability across the workflow |
| 6 | R-07 denial-audit + MFA scope | 6–12 h | Internal production security gate |
| 7 | R-06 per-operator identity/MFA | 8–12 h | Operator-surface security |
| 8 | R-11 AI Hub contract | 8–16 h | AI Hub interoperability (blocked) |
| 9 | R-09 + R-10 performance + live E2E | 12–24 h | Capacity + live evidence (owner-gated) |
| 10 | R-12, R-13, R-16, R-18, R-19, R-14 | 18–38 h | Quality, reuse, automation |

**Critical path to January:** R-01 → R-02 → R-03 → R-04 (≈30–52 h of Hub work,
with R-04 partially externally dependent). Everything else can run in parallel or
follow.

---

## 5. Additional automation that reduces FSTS manual operations (area 16)

| Automation | Recommendation | Manual step it removes |
| --- | --- | --- |
| Scheduled SLO window computation + breach evaluation | R-01, R-03 | Operator manually calling `computeSloWindow` and reading metrics |
| Automatic outbox enqueue on control actions | R-02, R-03 | Operator manually posting `/operations/events` |
| Automatic outbox delivery + acknowledgement | R-02 | Manual REGIVANTA handoff |
| Scheduled credential-expiry scan emitting `CREDENTIAL_EXPIRING` | R-01, R-03 | Manual credential expiry monitoring |
| Scheduled reconciliation sweep + dead-letter replay | R-16 | Manual reconciliation of `AMBIGUOUS`/dead-letter jobs |
| CI evidence-manifest generation per candidate SHA | R-10 | Ad-hoc evidence scripts |
| Per-operator MFA-bound operator actions | R-06 | Shared-token manual operations |
| Cross-system correlation propagation | R-19 | Manual trace stitching across systems |

---

## 6. Consolidated January-readiness risk (area 14)

| Risk | Recommendation | Priority | Blocking? |
| --- | --- | --- | --- |
| No scheduler → no automatic SLO, retention, expiry, outbox claim | R-01 | P0 | **Yes** |
| Outbox pipeline unwired → no durable REGIVANTA delivery | R-02 | P0 | **Yes** |
| Operational events push-only → detection depends on callers | R-03 | P1 | Yes (workflow) |
| No outbound notification/ack | R-04 | P1 | Yes (workflow, REGIVANTA-dependent) |
| Incident record too thin for workflow linkage | R-05 | P1 | No (traceability) |
| Shared operator token, no MFA | R-06 | P1 | Yes (security gate) |
| Denial audit / MFA scope residual | R-07 | P1 | Yes (security gate) |
| Capability expiry latent | R-08 | P1 | No (latent) |
| No performance baseline | R-09 | P1 | Yes (capacity claim) |
| Live E2E not executed | R-10 | P1 | Yes (live readiness) |
| AI Hub `/v1/operations` mismatch | R-11 | P1 | Yes (AI Hub interop) |
| QUALIVANTA `#28` blocked | carried forward | P1 | Yes (QA ingestion) |
| REGIVANTA / Core wire bindings fail-closed | carried forward | P2 | External |

**Bottom line.** The candidate is code-complete and passes all quality gates, but
the *automation* that connects its primitives into the FSTS operational workflow is
not wired. The two P0 items (R-01, R-02) are small, additive, fail-closed changes
that do not expand the Hub's authority and should be the first work after owner
authorization.

---

## 7. Boundaries preserved

This addendum does not propose that the Hub absorb any other system's authority:

- Enterprise incident lifecycle, remediation tracking, financial allocation and
  notification remain **REGIVANTA**.
- Compliance authority and compliance state remain **FSTS Compliance Core**.
- Verified QA evidence, testing and release assurance remain **QUALIVANTA**.
- AI governance, models, tokens and AI execution cost remain **FSTS AI Hub**.
- The Hub remains transport, routing, delivery, retries, connectors, external API
  cost and durable transport evidence.

---

*No code was changed by this addendum. No merge, deployment, live operation,
spending, billing, force-push or branch deletion was performed. Chat 4 does not
approve its own work. Every finding is grounded in a file read at `e9f5cc3` or in an
actual API call made from this lane.*
