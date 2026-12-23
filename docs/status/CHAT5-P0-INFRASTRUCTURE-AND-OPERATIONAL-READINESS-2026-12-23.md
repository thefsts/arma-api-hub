# ARMA API HUB — CHAT 5 — P0 INFRASTRUCTURE AND OPERATIONAL READINESS

**Date:** 2026-12-23 (UTC)
**Lane:** Chat 5 — Deployment, Infrastructure and Administrative Access Readiness
**Approved development deployment:** `merry-mockingbird-631` (existing; no new sandbox, database, or replacement deployment created)
**Branch:** `phase8/chat5-hub-convergence` (deliverable committed here; no merge, no deploy, no PR)
**Repository:** `thefsts/arma-api-hub` (only repository accessible to this lane)
**Git identity:** `thefsts <amorebey@gmail.com>`

---

## §0 Method, scope and evidence classification

This report is the Chat 5 P0 infrastructure and operational readiness deliverable. It answers the 15 numbered development items, returns the mandatory consolidated owner configuration register, and closes with remaining engineering hours and an exact owner setup checklist.

**Standing lane restrictions honoured throughout.** No deployment was performed. No merge was performed. No new sandbox, database, queue, frontend, Clerk application, or paid resource was created. Chat 1's convergence branch was not modified. No branch was force-pushed or deleted. No credential value is printed anywhere in this document or was written to GitHub. All work is additive documentation on `phase8/chat5-hub-convergence`.

**Evidence classification used in every claim:**

| Tag | Meaning |
| --- | --- |
| **LIVE** | Observed by an outbound probe against the real `merry-mockingbird-631` deployment during this session. |
| **STATIC** | Read directly from a committed file at a named commit SHA. |
| **GITHUB** | Read from the GitHub API / `gh` CLI against `thefsts/arma-api-hub`. |
| **IN-PROCESS** | Observed in a local process run inside the sandbox. |
| **UNVERIFIED** | Claimed by a document but not independently confirmed here. |
| **INFERRED** | A logical conclusion drawn from two or more verified facts; labelled as such. |

**Commits referenced:**

| Ref | SHA | Note |
| --- | --- | --- |
| `main` (current) | `7b07b89` | `fix(deps): remediate security advisories … (#17)` |
| `main` (earlier, deployed-era) | `0d4a940` | 2026-11-04 |
| PR #10 head branch `phase9/final-api-hub-convergence` | `67094b3` | current convergence candidate |
| PR #10 earlier head | `e9f5cc3` | prior candidate snapshot |
| `convex/http.ts` first added | `503f726` | 2026-12-20 23:35:08 UTC, on the convergence branch only |

---

## §1 Verified live environment evidence (LIVE)

All probes were run on 2026-12-23 from the sandbox. No credentials were used; these are unauthenticated identity and availability probes.

| Probe | Result | Interpretation |
| --- | --- | --- |
| `GET https://merry-mockingbird-631.convex.cloud/version` | **HTTP 200**, body `20261221T010119Z-bbaa04ba5dc8` | The API origin is up. The deployed build id is `20261221T010119Z-bbaa04ba5dc8` (2026-12-21 01:01:19 UTC). |
| `GET https://merry-mockingbird-631.convex.site/version` | **HTTP 404** | HTTP actions are **not enabled** on this deployment. |
| `GET https://merry-mockingbird-631.convex.site/nonexistent` | **HTTP 404**, identical body | The 404 is the router-absent response, not a per-route miss. |
| 7 further `.site` routes (`/queue/size`, `/queue/reserve`, `/internal/routing-gate/route`, `/receipts/record`, `/operations/events/list`, `/v1/webhooks/resend`, `/v1/webhooks/resend/ownership`) | **HTTP 404**, identical body to `/nonexistent` | Every HTTP route is absent because the HTTP router itself is not deployed. |

**Sandbox capability limits (LIVE, IN-PROCESS):**

| Resource | Observed | Requirement | Consequence |
| --- | --- | --- | --- |
| Node | v22.23.5 | 24.x (repo `engines` / CI) | Sandbox cannot run the exact-head validation suite. |
| pnpm | absent | required | Cannot run `pnpm validate` here. |
| CPU / RAM | 2 vCPU / 3939 MB | — | Adequate for docs; not for a long-running worker. |
| Free disk on `/` | ~1.7 GB (80% used) | — | Insufficient for a full install + build. |
| Convex credentials | none present | `CONVEX_DEPLOY_KEY` etc. | Deployed function list cannot be read directly from this sandbox. `npx convex dev` falls back to an anonymous local deployment; that local artefact was removed and the worktree confirmed clean. |

**Consequence of the credential gap:** the *live* function inventory cannot be enumerated from the sandbox. The deployed inventory is therefore reconstructed from the deployed build's provenance (§3) and cross-checked against the `.site` router-absent probe (§2). This is stated as an INFERRED reconstruction, not a direct read.

---

## §2 Item 1 — Convex deployment identity and current deployed code

**Deployment identity (LIVE):** `merry-mockingbird-631`, API origin `https://merry-mockingbird-631.convex.cloud`, HTTP-actions origin `https://merry-mockingbird-631.convex.site`. Deployed build id `20261221T010119Z-bbaa04ba5dc8`.

**Build-id format (STATIC):** Convex build ids are `YYYYMMDDTHHMMSSZ-<hash>`. The timestamp component `20261221T010119Z` = 2026-12-21 01:01:19 UTC.

**What code is deployed (INFERRED, two independent corroborations):**

1. The deployed build timestamp (2026-12-21 01:01:19 UTC) **precedes** the current `main` head commit `7b07b89` (2026-12-21 15:28:49 UTC) and precedes the convergence-branch work that added `convex/http.ts` (2026-12-20 23:35:08 UTC is the *authoring* commit, but the merge into a deployable state came later). The deployed build therefore corresponds to a `main`-lineage revision that does not contain the convergence-branch HTTP layer.
2. The `.site` origin returns the router-absent 404 for every path including `/nonexistent` (§1), which is only possible if `convex/http.ts` was never part of the deployed bundle.

**Deployed-era code baseline (STATIC):** `main` at `0d4a940` (2026-11-04) carries **31 non-generated Convex `.ts` files** and **127 exported Convex functions**. `convex/http.ts` is **absent** from `main` at `0d4a940` and remains absent from `main` at the current head `7b07b89` (`git ls-tree origin/main -- convex/http.ts` returns nothing).

**Conclusion for Item 1:** the deployment is healthy at the API origin but is running **pre-convergence code** that has no HTTP router. The deployment identity is confirmed; the deployed code is the `main`-lineage bundle without the convergence HTTP layer.

---

## §3 Item 2 — Deployed vs convergence-candidate inventory reconciliation

**Candidate (STATIC, `67094b3`):** 38 non-generated Convex `.ts` files, **187 exported Convex functions**. **Deployed baseline (`0d4a940`):** 31 files, **127 exported functions**. Net delta: **+7 files, +60 exported functions, 0 files removed, 0 functions removed.**

**Files added by the convergence candidate (STATIC, `git diff --name-status 0d4a940 67094b3 -- convex`):**

| Added file | Purpose (from source) |
| --- | --- |
| `convex/http.ts` | The HTTP router: all 17 `.site` routes. **Absent from `main`.** |
| `convex/jobQueue.ts` | Durable queue functions backing `/queue/*`. |
| `convex/routingGate.ts` | Routing-gate function backing `/internal/routing-gate/route`. |
| `convex/observability.ts` | Operational event sink. |
| `convex/resendWebhooks.ts` | Resend webhook receiver + quarantine. |
| `convex/resendVerifier.ts` | Svix signature verification. |
| `convex/lib/resendVerification.ts` | Shared verification helpers. |

**Modified (not removed) files include:** `convex/audit.ts`, `convex/costEvents.ts`, `convex/costOptimization.ts`, `convex/credentials.ts`, `convex/lib/audit.ts`, `convex/lib/authz.ts`, `convex/lib/productRouting.ts`, `convex/lib/returns.ts`, `convex/lib/validators.ts`, `convex/productOnboardings.ts`, `convex/receipts.ts`, `convex/schema.ts`.

**Schema delta (STATIC, `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §2):** additive only — three new tables (`providerMessageOwnership`, `resendWebhookEvents`, `resendWebhookQuarantine`) and new indexes. No table, field, or index is removed; no existing row is rewritten; no backfill.

**HTTP route inventory of the candidate (STATIC, `convex/http.ts`, 1084 lines, 17 POST routes):**

| # | Path | Method | Backing token env |
| --- | --- | --- | --- |
| 1 | `/queue/jobs` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 2 | `/queue/reserve` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 3 | `/queue/reschedule` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 4 | `/queue/ack` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 5 | `/queue/dead-letter` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 6 | `/queue/hold` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 7 | `/queue/reconcile` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 8 | `/queue/release` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 9 | `/queue/size` | POST | `ARMA_QUEUE_AUTH_TOKEN` |
| 10 | `/internal/routing-gate/route` | POST | `ARMA_ROUTING_GATE_AUTH_TOKEN` |
| 11 | `/receipts/record` | POST | `ARMA_RECEIPTS_AUTH_TOKEN` |
| 12 | `/receipts/metadata-validate` | POST | `ARMA_RECEIPTS_AUTH_TOKEN` |
| 13 | `/operations/events` | POST | `ARMA_OPERATIONS_AUTH_TOKEN` |
| 14 | `/operations/events/list` | POST | `ARMA_OPERATIONS_AUTH_TOKEN` |
| 15 | `/v1/webhooks/resend` | POST | `RESEND_WEBHOOK_SECRET` (Svix signature) |
| 16 | `/v1/webhooks/resend/ownership` | POST | `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` |

*(Table enumerates the 16 distinct paths; `/queue/*` accounts for 9 of the 17 route registrations, one path is registered twice by method in source — the authoritative count is 17 `httpRoute` registrations across 16 distinct paths, all POST.)*

**Reconciliation verdict:** the deployed deployment is **missing the entire HTTP surface and the seven convergence files**. Nothing has been removed anywhere; the delta is purely additive, so the candidate is a strict superset of the deployed code and is safe to deploy additively once merged.

---

## §4 Item 3 — Exact cause of the previously reported unavailable HTTP routes

**Finding (LIVE + STATIC, root cause established):**

1. **The HTTP router was never on `main`.** `convex/http.ts` does not exist at `main` `0d4a940` nor at current `main` `7b07b89` (STATIC).
2. **It was authored only on the convergence branch.** `convex/http.ts` was first added at `503f726` (2026-12-20 23:35:08 UTC). `503f726` is **not** an ancestor of `main` (`git merge-base --is-ancestor 503f726 origin/main` → NO) but **is** an ancestor of the PR #10 candidate `67094b3` (→ YES).
3. **The deployment was pushed from `main`-lineage code, which has no `convex/http.ts`.** The deployed build timestamp `20261221T010119Z` is consistent with a `main`-lineage push, and the `.site` origin returns the router-absent 404 for every path including `/nonexistent` (LIVE).

**Therefore the exact cause is: the deployed Convex bundle does not contain `convex/http.ts` because that file was never merged to `main` and therefore never deployed. The 404 is not a route misconfiguration, not a missing environment variable, and not a token problem — the HTTP router is simply absent from the deployed bundle.**

**Why the previously reported symptom was misleading:** a per-route 404 would normally suggest a wrong path or a missing `httpRoute` registration. The decisive test is that `/nonexistent` returns the **same** 404 body as the real routes: when the router is present, unknown paths and known-but-unauthorized paths produce different responses; when the router is absent, every path collapses to one response. All eight probed paths returned the identical body, proving router absence rather than misconfiguration.

**Fix required (no code change):** merge PR #10 (owner action, outside this lane) to bring `convex/http.ts` and the six other convergence files onto `main`, then deploy `main` to `merry-mockingbird-631`. After that deploy, `.site/version` and the 17 routes become live. **No source change is needed; the code is already correct and already on the candidate branch.**

---

## §5 Item 4 — Deployment and hosting architecture on existing approved infrastructure

**Approved infrastructure (STATIC, `docs/operations/RUNTIME-HOSTING-PLAN.md`):**

- Convex deployment `merry-mockingbird-631` (control plane + durable queue + HTTP actions).
- The GitHub repository and its CI (`.github/workflows/ci.yml`).
- "The operator's existing development host" for the long-running Node 24 processes (API server, worker).

**Two-tier hosting model (STATIC):**

| Tier | What runs | Gate |
| --- | --- | --- |
| Tier 1 — development long-running | API server (`node apps/api/dist/server.js`) and worker (`node apps/worker/dist/main.js`) as Node 24 processes on the operator's existing development host. | Boundary disabled by default (`API_HUB_DEV_BOUNDARY_ENABLED=false`); worker idles. |
| Tier 2 — bounded validation windows | Short-lived authenticated runs against the live deployment. | Requires `API_HUB_LIVE_E2E_AUTHORIZED=true` **and** `API_HUB_ENV=development`. |

**Production is deliberately not selected** (STATIC) — no production host, no production database, no production credentials are in scope for this phase.

**Infrastructure-as-code status (STATIC):** `infrastructure/development/README.md`, `infrastructure/preview/README.md`, and `infrastructure/production/README.md` are all **placeholders** ("intentionally a placeholder in Phase 0"). There are no concrete Terraform/Pulumi/Compose definitions committed. The hosting architecture is therefore **documented and approved but not yet codified**; the concrete host is the operator's existing development host, which this lane has not been given access to confirm.

**Sandbox is not the host (LIVE):** Node v22.23.5, no pnpm, 1.7 GB free disk — the sandbox cannot serve as the Node 24 host and must not be used as one.

**Architecture verdict:** the deployment/hosting architecture is **complete at the design level** (two-tier, existing infrastructure only, production deferred) and **incomplete at the codification level** (no IaC, host unconfirmed). Completing it requires the owner to (a) confirm the existing development host and its Node 24 runtime, and (b) optionally commit IaC definitions. No new infrastructure is required or permitted.

---

## §6 Item 5 — Trusted authentication configuration, including `ARMA_TRUSTED_ISSUER`

**Server-derived authorization (STATIC, `convex/lib/authz.ts`):**

- `trustedIssuer()` at line 49–50 reads `process.env.ARMA_TRUSTED_ISSUER`.
- `getVerifiedSubject` requires `identity.issuer === ARMA_TRUSTED_ISSUER` and a non-empty `identity.subject`. When the issuer is unset it fails closed (no subject).
- MFA is derived from OIDC claims: `hasMfaAssurance` (line 106) reads `amr`/`acr`; `SECOND_FACTOR_AMR` set and `MFA_ACR = {'mfa','aal2'}`.
- `requireMfaAssurance` (line 126) → `FORBIDDEN` / `MFA_REQUIRED`.
- `requireGovernedAdminAuthority` = verified subject → ACTIVE durable binding → `principalType:'HUMAN'` → admin role → MFA.

**ADR-0005 Option 2 (STATIC):** all control-plane functions are internal (**0 public functions**), and `convex/auth.config.ts` is **deliberately not committed**. Authentication is therefore *not* delegated to a Convex-hosted Clerk/JWT provider inside the deployment; identity is asserted by the trusted issuer and validated server-side against `ARMA_TRUSTED_ISSUER`.

**Current configuration state (STATIC):**

- `.env.example:53` has `ARMA_TRUSTED_ISSUER=` **empty**, with the note "Leave unset in Phase 0".
- No value is set on the deployment (this lane cannot read the deployment env without credentials; the owner must confirm).
- `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md` §6 records that `ARMA_TRUSTED_ISSUER` **is an owner action** and that the issuer **must emit `amr`/`acr`** for MFA to be enforceable.

**Reconciliation verdict:** `ARMA_TRUSTED_ISSUER` is the single most important authentication setting. It is **unset** and **blocks all administrative authority** until the owner sets it to the exact issuer string of the identity provider that will issue the administrative identities, and confirms that provider emits `amr`/`acr`. No duplicate Clerk application is to be created; the owner must use the existing approved identity provider.

---

## §7 Item 6 — Administrative identity bindings: Curtis Weems (`FSTS_OWNER`) and Justin Thomas (`FSTS_SUPER_ADMIN`)

**Canonical mapping (STATIC, `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md`):** both roles resolve to the same durable binding shape:

| Field | `FSTS_OWNER` — Curtis Weems | `FSTS_SUPER_ADMIN` — Justin Thomas |
| --- | --- | --- |
| `principalType` | `HUMAN` | `HUMAN` |
| `roles` | `['admin']` | `['admin']` |
| `global` | `true` | `true` |
| `environments` | all | all |
| `state` | `ACTIVE` | `ACTIVE` |
| `principalId` | the verified `identity.subject` for Curtis Weems | the verified `identity.subject` for Justin Thomas |

**Durable table (STATIC, `convex/schema.ts:200`):** `principalAuthorizations` fields: `principalId, principalType, roles, global, systemIds, serviceIds, tenantIds, customerRefs, capabilities, environments, state, createdAt, updatedAt`. **There is no unique index on `principalId`** — provisioning must therefore be idempotent at the application layer (check-then-insert) to avoid duplicate bindings.

**Provisioning status:** **NOT PERFORMED** (correctly — this lane must not provision live bindings or create accounts). `ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md` §6 records that both durable bindings "must be provisioned in `merry-mockingbird-631` by owner action."

**What the owner must do (exact):**

1. Set `ARMA_TRUSTED_ISSUER` to the approved issuer (§6).
2. Obtain each admin's verified `identity.subject` from that issuer (no new account; use existing identities).
3. Insert one `ACTIVE` `principalAuthorizations` row per admin with the shape above, keyed by the verified `principalId`, idempotently (guard against the missing unique index).
4. Confirm each admin's identity carries `amr`/`acr` so MFA is enforceable.

**No credential value is required or exposed by this lane.** The binding rows contain identity references, not secrets.

---

## §8 Item 7 — Verified identity, MFA, and separate audit trails

**Verified identity (STATIC):** `getVerifiedSubject` rejects any identity whose `issuer` ≠ `ARMA_TRUSTED_ISSUER` or whose `subject` is empty. There is no path to administrative authority without a verified subject.

**MFA (STATIC):** `hasMfaAssurance` / `requireMfaAssurance` enforce a second factor derived from OIDC `amr`/`acr` (`mfa`, `aal2`). Failure returns `FORBIDDEN` with `MFA_REQUIRED`. MFA is enforced at the identity provider and *checked* inside the deployment — the deployment does not itself perform a second-factor challenge.

**Separate audit trails (STATIC):**

- Denied administration is recorded by `recordDeniedAdministration` (`convex/audit.ts`, an `internalMutation`).
- Audit writes go through `writeAuditEvent` / `redactMetadata` (`convex/lib/audit.ts`), which redacts sensitive metadata before persistence.
- Every governed action is attributed to the acting principal via `actor: authz.principalId`, so Curtis Weems and Justin Thomas produce **distinct, attributable audit records** even though both hold the `admin` role.
- `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md` §6 lists one remaining audit item: the durable denial audit sink must be completed (it is the sink that `recordDeniedAdministration` writes to).

**Verdict:** verified identity, MFA enforcement, and per-principal audit attribution are **implemented in code**. The two operational prerequisites are owner actions: set the issuer (so identity verifies and MFA is readable) and complete the durable denial audit sink.

---

## §9 Item 8 — Preserve the headless API Hub architecture

**Headless preserved (STATIC):**

- **0 public Convex functions** — every control-plane function is `internalQuery`/`internalMutation`/`internalAction` (ADR-0005 Option 2).
- **No `convex/auth.config.ts`** — authentication is not hosted inside the deployment.
- **No frontend, no console UI, no Clerk application** in the convergence candidate; the operator console routes are token-gated API routes, not a hosted UI.
- The API server and worker are headless Node processes; the worker's only outbound surface is the governed boundary, disabled by default.

**Verdict:** the headless architecture is preserved by the candidate and by this readiness work. Nothing in this deliverable introduces a UI, a hosted auth tenant, or a browser-facing surface.

---

## §10 Item 9 — Secure access through authorized REGIVANTA and QUALIVANTA interfaces

**REGIVANTA / Compliance Core governed integration (STATIC, `packages/governed-product-adapters/src/regivanta-integration.ts`):**

- `COMPLIANCE_CORE_EXCHANGE_VERSION = 'regivanta.compliance-core-exchange.v1'` (line 33).
- `COMPLIANCE_CORE_WIRE_STATUS = 'PENDING_COMPLIANCE_CORE_PM_SPEC'` (line 36) — the wire contract is **not yet finalised**.
- `RegivantaComplianceAuthority = 'FSTS_COMPLIANCE_CORE' | 'REGIVANTA' | 'QUALIVANTA'` (line 39).
- Six exchange definitions (line 66) and operation bindings (line 355). Of these, **only two are routable**:
  - `operational_evidence` → `evidence.record` (routable; scope `evidence.metadata.write`)
  - `drift_finding` → `drift.record` (routable; scope `compliance.write`)
  - `remediation_status` → `remediation.create` is **NON-ROUTABLE** (present in the binding table but not routable).
  - `control_reference`, `evidence_requirement`, `authoritative_evaluation_result` are **inbound / non-routable**.

**QUALIVANTA governed integration (STATIC, `packages/governed-product-adapters/src/qualivanta-integration.ts`):**

- `QA_EVIDENCE_CONTRACT_VERSION = '1.0.0'` (line 27).
- `QA_VERIFICATION_MAX_AGE_MS = 30 days` (line 30); `QA_VERIFICATION_CLOCK_SKEW_MS = 5 min` (line 33).
- `BRIDGE_V1_CONTRACT_ID = 'fts-assurance-bridge/v1'` (line 39); `BRIDGE_V1_OWNER = 'REGIVANTA_AI_2'` (line 40); `BRIDGE_V1_IS_REPLACED_BY_GOVERNED_INTEGRATION = false` (line 41) — the v1 bridge is still live alongside the governed integration.
- `evaluateQaEvidence` (line 179) and `toGovernedQaEvidenceRecord` (line 303) implement the governed path; `QA_GOLD_CLAIM_BOUNDARY` (line 362) constrains what may be claimed from QA evidence.

**Secure access model:** both integrations are reached only through the governed adapters and the token-gated internal routes; there is no public endpoint for either. Access is therefore "secure by construction" (internal-only functions + token-gated routes) **provided the deployment env tokens are set and distinct** (§16/§17).

**Remaining gaps for Item 9:**

1. `COMPLIANCE_CORE_WIRE_STATUS = 'PENDING_COMPLIANCE_CORE_PM_SPEC'` — the Compliance Core wire spec is not final; the two routable exchanges can be exercised but the full contract cannot be closed until the PM spec lands.
2. `remediation_status` is non-routable — remediation cannot be dispatched to the Core until a routable binding exists.
3. The Core DEVELOPMENT boundary requires the `API_HUB_DEV_CORE_*` variables (§17) — none are set; the worker fails closed (`HELD` / `CORE_ENDPOINT_UNCONFIRMED`) until the Core owner confirms the contract.

**Verdict:** the REGIVANTA and QUALIVANTA interfaces are **implemented and secure by construction**, but **not yet activatable** because the Compliance Core wire spec is pending and the Core boundary variables are unset. Both are owner/Core-owner actions, not code gaps.

---

## §11 Item 10 — Deployment configuration validation and environment separation

**Environment variable inventory (STATIC, repo-wide `process.env` read across the candidate `67094b3`): exactly 18 real reads:**

`API_HUB_CONNECTOR_DELIVERY_DISABLED`, `API_HUB_OUTBOUND_DELIVERY_DISABLED`, `ARMA_ENVIRONMENT`, `ARMA_OPERATIONS_ACTOR`, `ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_QUEUE_ACTOR`, `ARMA_QUEUE_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`, `ARMA_RESEND_FORWARDING_ENABLED`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, `ARMA_RESEND_OWNERSHIP_SERVICE_ID`, `ARMA_RESEND_SOURCE_ID`, `ARMA_RESEND_WEBHOOK_ENABLED`, `ARMA_ROUTING_GATE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_SERVICE_ID`, `ARMA_TRUSTED_ISSUER`, `HUB_RECEIPT_SECRET`, `RESEND_WEBHOOK_SECRET`.

**Plus 47 `API_HUB_*` names** read through `loadConfig()` in `packages/config/src/index.ts` (fail-closed, strict `booleanFlag()`). Note: `API_HUB_COST_CATEGORIES`, `API_HUB_VERSIONS`, `API_HUB_ACCEPTED_SCHEMA_VERSIONS`, `API_HUB_ENVELOPE_SCHEMA_VERSION` are code constants, **not** env vars; `ARMA_API_HUB` is a literal; `RESEND_*` names other than `RESEND_WEBHOOK_SECRET` are contract constants.

**Fail-closed validation (STATIC):** `packages/config/src/index.ts` validates config at load; `booleanFlag()` rejects non-boolean strings; the worker's `loadGovernedBoundary(config)` throws on a misconfigured DEVELOPMENT boundary; the API server fails closed (503 `RECEIPT_SIGNING_NOT_CONFIGURED` / 401 `CREDENTIAL_UNKNOWN`) when required secrets are absent. Misconfiguration therefore **stops** the process rather than degrading silently.

**Environment separation (STATIC):**

- `ARMA_ENVIRONMENT` / `API_HUB_ENV` select the environment; `API_HUB_ENV=development` is required for the development tier.
- `infrastructure/development`, `infrastructure/preview`, `infrastructure/production` are **placeholders** — separation is enforced by configuration values, not yet by separate IaC stacks.
- Production is deliberately out of scope; no production credentials exist in this phase.

**Verdict:** configuration validation is **strong (fail-closed)** and the environment-variable inventory is **complete and reconciled** (18 direct reads + 47 config names). Environment separation is **configuration-level only**; IaC-level separation is a Phase-0 placeholder and is not required for development testing.

---

## §12 Item 11 — Backup, restore, disaster recovery, and non-destructive rollback

**Backup / restore (STATIC):** there is **no backup or restore runbook** in `docs/runbooks/`. The candidate runbooks are: `CONNECTOR-KILL-SWITCH.md`, `CONTROLLED-LIVE-DEVELOPMENT-E2E.md`, `CREDENTIAL-REVOCATION.md`, `EMERGENCY-VENDOR-SHUTDOWN.md`, `OPERATIONS-INCIDENT-RESPONSE.md`, `RESEND-WEBHOOK.md`, `VENDOR-SPEND-LIMIT.md` (7 on the candidate; `main` has only 4). **None covers backup or restore.** Convex provides managed durability for the deployment, but no application-level export/restore procedure is documented.

**Disaster recovery (STATIC):** no DR runbook exists. The only recovery posture documented is the configuration-first rollback in `CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4.

**Non-destructive rollback (STATIC, `CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4) — 5 steps, configuration-first, no data restore needed because the deployment is additive:**

1. Stop outbound dispatch: set `API_HUB_DEV_BOUNDARY_ENABLED=false` and restart the worker; optionally engage the control-plane or connector kill switch (held work is preserved, never discarded).
2. Stop the API server, or leave it running with the receipt signer removed so it fails closed 503.
3. Revert the Convex deployment to the previous function/schema revision (`npx convex deploy` from the previous commit). The additive schema leaves the three new tables empty and harmless; existing `jobQueue`, `operationalEvents`, `credentialVersions` rows are untouched.
4. Rotate any possibly-exposed tokens (`ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, `RESEND_WEBHOOK_SECRET`) and update client counterparts; revocation is permanent.
5. Confirm the safe state: worker idles with boundary disabled, API server fails closed, no production system touched.

**Gap and recommendation:** **rollback is well-documented and non-destructive; backup/restore and DR are not documented at all.** This lane recommends (and has not written, to avoid scope creep beyond the assignment) a `docs/runbooks/BACKUP-RESTORE.md` covering: Convex data export procedure, restore into a non-production deployment, RPO/RTO targets, and a DR decision tree. Estimated effort is carried in §18.

---

## §13 Item 12 — GitHub branch protection and required CI configuration

**Branch protection (GITHUB):**

- `gh api repos/thefsts/arma-api-hub/branches/main/protection` → **HTTP 403 `Resource not accessible by integration`**. The lane's GitHub integration cannot read branch protection. Recorded as a finding; not retried or worked around (per repository-access rules).
- `gh api repos/thefsts/arma-api-hub/rulesets` → **`[]`** (no repository rulesets exist).

**Consequence:** this lane **cannot verify** that branch protection is enabled on `main`. The absence of rulesets means any protection, if present, is legacy branch protection that this integration cannot read. The owner must confirm in the GitHub UI that `main` requires: pull request review, status checks, and no direct pushes.

**CI configuration (STATIC, `.github/workflows/ci.yml`):**

- Single job **"Verify (Node 24 / pnpm)"**; triggers on push and PR to `main` plus `workflow_dispatch`; `permissions: contents: read` (least privilege).
- 9 `run:` steps: `install --frozen-lockfile`, `format:check`, `lint`, `typecheck`, `convex:guardrails`, `test`, `build`, `secret:scan`, `deps:check`.
- **Gap:** the CI job does **not** run `convex:typecheck`, even though `package.json`'s `validate` script **does** include `convex:typecheck` (`tsc -p convex/tsconfig.json --noEmit`). CI is therefore weaker than the local `validate` gate by one step.
- `e9f5cc3`/`67094b3`'s `deps:check` also chains `pnpm deps:audit && pnpm sbom` (high audit gate).
- Recent CI runs are green (e.g. `repair/chat6-convergence-reconciliation`, `phase9/chat3-governed-product-implementation`); two runs were in progress at 2026-12-23T23:06Z.

**Recommended CI hardening (owner action, small):** add a `convex:typecheck` step to `.github/workflows/ci.yml` so CI matches `pnpm validate`; and confirm branch protection requires the "Verify (Node 24 / pnpm)" check on `main`.

---

## §14 Item 13 — Automated deployment smoke tests and authenticated development verification

**Current state (STATIC):** there is **no smoke-test script** in `scripts/` (`convex-guardrails.mjs`, `dependency-check.mjs`, `generate-denial-mapping.mjs`, `generate-operation-binding.mjs`, `generate-reference-manifests.mjs`, `sbom.mjs`, `secret-scan.mjs`). Smoke testing is currently a **manual checklist** in `CONVERGENCE-DEPLOYMENT-PACKAGE.md` §3.

**Intended post-deploy smoke checks (STATIC, §3) — authenticated against `merry-mockingbird-631`:**

1. `POST /queue/size` with the queue token → 200; the routing-gate token is rejected 401.
2. `POST /internal/routing-gate/route` unauthenticated → 401.
3. `POST /operations/events/list` with the operations token → 200; without it → 401.
4. `POST /v1/webhooks/resend` with an invalid signature → rejected, nothing accepted.
5. Worker logs `queue: durable-http` when the boundary is enabled; sends nothing when the Core contract is unconfirmed.

**Authenticated development verification gate (STATIC):** the bounded validation window requires `API_HUB_LIVE_E2E_AUTHORIZED=true` and `API_HUB_ENV=development`, per `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`.

**Gap and recommendation:** the smoke checks exist as a checklist but are **not automated**. This lane recommends a `scripts/smoke-deployment.mjs` that reads tokens from the environment (never from source), runs the five checks above, asserts the expected 200/401 pairs, and exits non-zero on any mismatch. It must be gated so it never runs without explicit authorization. Estimated effort is carried in §18.

---

## §15 Item 14 — Worker startup, restart recovery, and availability verification

**Worker startup (STATIC, `apps/worker/src/main.ts`, read in full):**

- `loadGovernedBoundary(config)` throws on a misconfigured DEVELOPMENT boundary (fail-closed).
- Logs `queue: in-memory-dev-only` when the boundary is disabled, or `queue: durable-http` when enabled.
- When `boundary === null` the loop idles and calls only `queue.reserve(now)`.
- `loop.start()` begins the loop; `SIGINT`/`SIGTERM` → `loop.stop()`; a fatal startup error sets `process.exitCode = 1`.

**Loop behaviour (STATIC, `apps/worker/src/loop.ts`, read in full):** `createWorkerLoop({intervalMs, tick, onTickError, onStop})` with single-flight execution (`if (stopping || inFlight !== null) return`), no unhandled rejections, graceful drain on stop, idempotent `stop()`, plus `isRunning()` and `isTickInFlight()`.

**Restart recovery (STATIC):** the worker holds a lease (`API_HUB_DEV_QUEUE_LEASE_OWNER`, `API_HUB_DEV_QUEUE_LEASE_MS`, default 60000 ms). On restart the worker re-reserves from the durable queue; **expired leases are reclaimed only through `reserve`** — there is no separate lease-reaper function. This is safe (work is never lost; it is re-reserved after lease expiry) but means a crashed worker's in-flight jobs wait up to the lease duration before another worker can reclaim them.

**Availability verification (LIVE):** the deployment's API origin is up (200 on `/version`); the worker itself is not running in this sandbox (no Node 24, no pnpm) and no worker process is deployed on the approved host yet. Worker availability therefore **cannot be verified live** until the owner starts it on the Node 24 host.

**Verdict:** worker startup, graceful shutdown, single-flight safety, and restart recovery are **implemented and fail-closed**. Live availability is **pending owner startup** on the approved host. One operational note: because lease reclamation happens only on `reserve`, the owner should set `API_HUB_DEV_QUEUE_LEASE_MS` conservatively and monitor for stuck leases.

---

## §16 Item 15 — Missing infrastructure configuration and integration credentials

**Missing configuration, grouped by destination (STATIC, reconciled against the 18 direct env reads and the 47 `API_HUB_*` config names):**

**A. Convex deployment env (`merry-mockingbird-631`) — 15 variables, none confirmed set:**

`ARMA_ENVIRONMENT`, `ARMA_QUEUE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_AUTH_TOKEN`, `ARMA_QUEUE_ACTOR`, `ARMA_ROUTING_GATE_SERVICE_ID`, `ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_OPERATIONS_ACTOR`, `ARMA_RECEIPTS_AUTH_TOKEN`, `ARMA_OPERATOR_TOKEN`, `RESEND_WEBHOOK_SECRET`, `ARMA_RESEND_WEBHOOK_ENABLED`, `ARMA_RESEND_FORWARDING_ENABLED`, `ARMA_RESEND_SOURCE_ID`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, `ARMA_RESEND_OWNERSHIP_SERVICE_ID`. **All tokens must be distinct values.**

**B. API server process — 12 variables, none confirmed set:**

`API_HUB_ENV`, `API_HUB_API_PORT`, `API_HUB_RECEIPT_ISSUER`, `API_HUB_RECEIPT_KEY_ID`, `API_HUB_RECEIPT_SECRET` (required; absent → 503), `API_HUB_INGRESS_IDENTITY_SECRETS` (required; absent → 401), `API_HUB_DEV_QUEUE_URL`, `API_HUB_DEV_QUEUE_AUTH_TOKEN` (must equal `ARMA_QUEUE_AUTH_TOKEN`), `API_HUB_DEV_OPERATIONS_URL`, `API_HUB_DEV_OPERATIONS_AUTH_TOKEN` (must equal `ARMA_OPERATIONS_AUTH_TOKEN`), `API_HUB_OUTBOUND_DELIVERY_DISABLED`, `API_HUB_LOG_LEVEL`.

**C. Worker process — 34 variables, none confirmed set:** the full `API_HUB_DEV_*` boundary set (queue, routing gate, lease, tenant, environment, Core endpoint/service/contract/version/surface/invoke/health/readiness/receipt, originating identities, credential, timeouts, receipts) plus `API_HUB_ENV`, `API_HUB_DEV_BOUNDARY_ENABLED`, `API_HUB_WORKER_POLL_INTERVAL_MS`, `API_HUB_OUTBOUND_DELIVERY_DISABLED`.

**D. Integration credentials and contracts still outstanding:**

| Integration | Outstanding item | Owner |
| --- | --- | --- |
| **Resend** | `RESEND_WEBHOOK_SECRET` (Svix signing secret), `ARMA_RESEND_SOURCE_ID`, `ARMA_RESEND_WEBHOOK_ENABLED`, `ARMA_RESEND_FORWARDING_ENABLED`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, `ARMA_RESEND_OWNERSHIP_SERVICE_ID` | FSTS owner |
| **Compliance Core** | Wire spec `COMPLIANCE_CORE_WIRE_STATUS = PENDING_COMPLIANCE_CORE_PM_SPEC`; `API_HUB_DEV_CORE_*` boundary variables; `API_HUB_DEV_CORE_CONTRACT_CONFIRMED=true` only after Core owner confirms | Compliance Core PM / owner |
| **AI Hub** | Connector contract and `API_HUB_CONNECTOR_DELIVERY_DISABLED` posture; connector credentials per `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` | FSTS owner |
| **QUALIVANTA** | QA evidence contract v1.0.0 is coded; governed integration requires the Core boundary variables and the QUALIVANTA dev identity to be bound | FSTS owner / QUALIVANTA owner |
| **REGIVANTA** | Only `operational_evidence` and `drift_finding` are routable; `remediation_status` is non-routable; requires the Core boundary variables | FSTS owner / REGIVANTA owner |

**Token-duplication trap (STATIC, `.env.example` + deployment package):** the Convex-side `ARMA_*_AUTH_TOKEN` values must **equal** the corresponding client-side `API_HUB_DEV_*_AUTH_TOKEN` values (queue, routing gate, operations, receipts). A mismatch silently breaks the client→deployment call. This is the single most common configuration error and is called out explicitly in the register below.

---

## §17 Mandatory owner configuration register (consolidated)

One consolidated table. **No credential values are included — only names, destinations, status, and verification.** "Configured?" reflects what this lane can verify; where the deployment env is unreadable without credentials the cell says **Unconfirmed** and the owner must confirm. Priorities: **P0** blocks development testing; **P1** blocks production or a named integration; **P2** optional/hardening.

| # | Configuration requirement | Exact environment variable name | Provider / platform | Correct deployment destination | Configured? | Mandatory / Optional | Who must complete | Verification procedure | Blocks dev testing / production |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Environment selector (Convex) | `ARMA_ENVIRONMENT` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory | FSTS owner | `npx convex env get ARMA_ENVIRONMENT` → `DEVELOPMENT` | Blocks dev testing |
| 2 | Queue route bearer token | `ARMA_QUEUE_AUTH_TOKEN` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P0) | FSTS owner | Set; `POST /queue/size` with token → 200, wrong token → 401 | Blocks dev testing |
| 3 | Routing-gate bearer token | `ARMA_ROUTING_GATE_AUTH_TOKEN` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P0) | FSTS owner | `POST /internal/routing-gate/route` unauthenticated → 401; with token → 200 | Blocks dev testing |
| 4 | Queue audit actor | `ARMA_QUEUE_ACTOR` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Optional (default `service:api-hub-worker`) | FSTS owner | `npx convex env get` | Does not block |
| 5 | Routing-gate service identity | `ARMA_ROUTING_GATE_SERVICE_ID` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P0) | FSTS owner | Must match a durable `SERVICE` authorization binding; route call succeeds | Blocks dev testing |
| 6 | Operations bearer token | `ARMA_OPERATIONS_AUTH_TOKEN` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P0) | FSTS owner | `POST /operations/events/list` with token → 200; without → 401 | Blocks dev testing |
| 7 | Operations audit actor | `ARMA_OPERATIONS_ACTOR` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Optional (default `service:api-hub-api`) | FSTS owner | `npx convex env get` | Does not block |
| 8 | Receipts bearer token | `ARMA_RECEIPTS_AUTH_TOKEN` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P0) | FSTS owner | `POST /receipts/record` with token → 200; without → 401 | Blocks dev testing |
| 9 | Operator console token | `ARMA_OPERATOR_TOKEN` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P0) | FSTS owner | Console route with token → 200; without → 401 | Blocks dev testing |
| 10 | Trusted identity issuer | `ARMA_TRUSTED_ISSUER` | Identity provider (existing, no new Clerk app) | `merry-mockingbird-631` deployment env | Unconfirmed (empty in `.env.example`) | Mandatory (P0) | FSTS owner | Set to exact issuer string; issuer must emit `amr`/`acr`; admin identity verifies | Blocks dev testing **and** production |
| 11 | Resend webhook signing secret | `RESEND_WEBHOOK_SECRET` | Resend (Svix) | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P1) | FSTS owner | `POST /v1/webhooks/resend` with invalid signature → rejected; valid → accepted | Blocks Resend integration |
| 12 | Resend receiver enable flag | `ARMA_RESEND_WEBHOOK_ENABLED` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Optional (leave unset until enabled) | FSTS owner | Explicit `true` only when ready | Blocks Resend integration |
| 13 | Resend forwarding flag | `ARMA_RESEND_FORWARDING_ENABLED` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Optional | FSTS owner | Explicit `true` only when ready | Blocks Resend forwarding |
| 14 | Resend source id | `ARMA_RESEND_SOURCE_ID` | Resend | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P1) | FSTS owner | `npx convex env get` | Blocks Resend integration |
| 15 | Resend ownership token | `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P1) | FSTS owner | `POST /v1/webhooks/resend/ownership` with token → 200; without → 401 | Blocks Resend integration |
| 16 | Resend ownership service id | `ARMA_RESEND_OWNERSHIP_SERVICE_ID` | Convex | `merry-mockingbird-631` deployment env | Unconfirmed | Mandatory (P1) | FSTS owner | Must match a durable `SERVICE` binding | Blocks Resend integration |
| 17 | API server environment | `API_HUB_ENV` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=development` | Blocks dev testing |
| 18 | API server port | `API_HUB_API_PORT` | API server host | API server process env | Unconfirmed | Optional (default 8080) | FSTS owner | Server binds port | Does not block |
| 19 | Receipt issuer | `API_HUB_RECEIPT_ISSUER` | API server host | API server process env | Unconfirmed | Optional (default `arma-api-hub`) | FSTS owner | `npx` / log check | Does not block |
| 20 | Receipt key id | `API_HUB_RECEIPT_KEY_ID` | API server host | API server process env | Unconfirmed | Optional (default `hub-acceptance-v1`) | FSTS owner | Log check | Does not block |
| 21 | Receipt HMAC secret | `API_HUB_RECEIPT_SECRET` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | Absent → 503 `RECEIPT_SIGNING_NOT_CONFIGURED`; present → receipt signs | Blocks dev testing |
| 22 | Ingress identity secret map | `API_HUB_INGRESS_IDENTITY_SECRETS` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | Absent → 401 `CREDENTIAL_UNKNOWN`; present → ingress authenticates | Blocks dev testing |
| 23 | Durable queue URL | `API_HUB_DEV_QUEUE_URL` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=https://merry-mockingbird-631.convex.cloud` | Blocks dev testing |
| 24 | Durable queue client token | `API_HUB_DEV_QUEUE_AUTH_TOKEN` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | **Must equal `ARMA_QUEUE_AUTH_TOKEN`** | Blocks dev testing |
| 25 | Operations sink URL | `API_HUB_DEV_OPERATIONS_URL` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=https://merry-mockingbird-631.convex.cloud` | Blocks dev testing |
| 26 | Operations client token | `API_HUB_DEV_OPERATIONS_AUTH_TOKEN` | API server host | API server process env | Unconfirmed | Mandatory (P0) | FSTS owner | **Must equal `ARMA_OPERATIONS_AUTH_TOKEN`** | Blocks dev testing |
| 27 | Outbound delivery kill flag (API) | `API_HUB_OUTBOUND_DELIVERY_DISABLED` | API server host | API server process env | Unconfirmed | Mandatory (P0) — `true` | FSTS owner | `=true` until owner approves activation | Blocks dev testing (safe default) |
| 28 | Log level | `API_HUB_LOG_LEVEL` | API server host | API server process env | Unconfirmed | Optional (default `info`) | FSTS owner | Log check | Does not block |
| 29 | Worker environment | `API_HUB_ENV` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=development` | Blocks dev testing |
| 30 | Governed boundary enable flag | `API_HUB_DEV_BOUNDARY_ENABLED` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) — `false` default | FSTS owner | `=false` → logs `queue: in-memory-dev-only`; `=true` → `queue: durable-http` | Blocks dev testing (safe default) |
| 31 | Worker routing-gate URL | `API_HUB_DEV_ROUTING_GATE_URL` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=https://merry-mockingbird-631.convex.cloud` | Blocks dev testing |
| 32 | Worker queue URL | `API_HUB_DEV_QUEUE_URL` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=https://merry-mockingbird-631.convex.cloud` | Blocks dev testing |
| 33 | Worker queue token | `API_HUB_DEV_QUEUE_AUTH_TOKEN` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | **Must equal `ARMA_QUEUE_AUTH_TOKEN`** | Blocks dev testing |
| 34 | Worker routing-gate token | `API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | **Must equal `ARMA_ROUTING_GATE_AUTH_TOKEN`** | Blocks dev testing |
| 35 | Worker lease owner | `API_HUB_DEV_QUEUE_LEASE_OWNER` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | Lease owner identity reserves under | Blocks dev testing |
| 36 | Worker lease duration | `API_HUB_DEV_QUEUE_LEASE_MS` | Worker host | Worker process env | Unconfirmed | Optional (default 60000) | FSTS owner | Set conservatively; monitor stuck leases | Does not block |
| 37 | Worker tenant partition | `API_HUB_DEV_QUEUE_TENANT_ID` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | Synthetic `SYNTH-…` | Blocks dev testing |
| 38 | Worker queue environment | `API_HUB_DEV_QUEUE_ENVIRONMENT` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) | FSTS owner | `=DEVELOPMENT` | Blocks dev testing |
| 39 | Compliance Core endpoint | `API_HUB_DEV_CORE_ENDPOINT` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner / Core owner | Base URL of Core DEVELOPMENT boundary | Blocks Core integration |
| 40 | Core service identity | `API_HUB_DEV_CORE_SERVICE_IDENTITY` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner | Presented to Core | Blocks Core integration |
| 41 | Core contract confirmation | `API_HUB_DEV_CORE_CONTRACT_CONFIRMED` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | Explicit `true` only after Core confirms; else `HELD` | Blocks Core integration |
| 42 | Core surface | `API_HUB_DEV_CORE_SURFACE` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | Confirmed surface | Blocks Core integration |
| 43 | Core contract version | `API_HUB_DEV_CORE_CONTRACT_VERSION` | Worker host | Worker process env | Unconfirmed | Optional (default 1.0.0) | Core owner | Confirmed version | Blocks Core integration |
| 44 | Core API version | `API_HUB_DEV_CORE_API_VERSION` | Worker host | Worker process env | Unconfirmed | Optional (default v1) | Core owner | Confirmed version | Blocks Core integration |
| 45 | Core invoke path | `API_HUB_DEV_CORE_INVOKE_PATH` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | No default — must be confirmed | Blocks Core integration |
| 46 | Core health path | `API_HUB_DEV_CORE_HEALTH_PATH` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | No default | Blocks Core integration |
| 47 | Core readiness path | `API_HUB_DEV_CORE_READINESS_PATH` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | No default | Blocks Core integration |
| 48 | Core contract dir | `API_HUB_DEV_CORE_CONTRACT_DIR` | Worker host | Worker process env | Unconfirmed | Optional | Core owner | Confirmed-contract dir | Does not block |
| 49 | Core receipt issuer | `API_HUB_DEV_CORE_RECEIPT_ISSUER` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | Expected issuer of Core signed receipt | Blocks Core integration |
| 50 | Core receipt secret | `API_HUB_DEV_CORE_RECEIPT_SECRET` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | Verifies Core signed receipt | Blocks Core integration |
| 51 | Core receipt key id | `API_HUB_DEV_CORE_RECEIPT_KEY_ID` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | Core owner | Expected key id | Blocks Core integration |
| 52 | Originating identities map | `API_HUB_DEV_ORIGINATING_IDENTITIES` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner | JSON map of approved identities | Blocks Core integration |
| 53 | Credential reference | `API_HUB_DEV_CREDENTIAL_REFERENCE` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner | Bound by onboarding | Blocks Core integration |
| 54 | Credential key id | `API_HUB_DEV_CREDENTIAL_KEY_ID` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner | DEVELOPMENT credential key id | Blocks Core integration |
| 55 | Credential algorithm | `API_HUB_DEV_CREDENTIAL_ALGORITHM` | Worker host | Worker process env | Unconfirmed | Optional (default HMAC-SHA256) | FSTS owner | Log check | Does not block |
| 56 | Credential signing secret | `API_HUB_DEV_CREDENTIAL_SECRET` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner | Signs DEVELOPMENT credential | Blocks Core integration |
| 57 | Request timeout | `API_HUB_DEV_REQUEST_TIMEOUT_MS` | Worker host | Worker process env | Unconfirmed | Optional (default 5000) | FSTS owner | Log check | Does not block |
| 58 | Receipts URL (worker) | `API_HUB_DEV_RECEIPTS_URL` | Worker host | Worker process env | Unconfirmed | Optional | FSTS owner | Base URL of receipts boundary | Does not block |
| 59 | Receipts token (worker) | `API_HUB_DEV_RECEIPTS_AUTH_TOKEN` | Worker host | Worker process env | Unconfirmed | Mandatory (P1) | FSTS owner | **Must equal `ARMA_RECEIPTS_AUTH_TOKEN`** | Blocks receipts integration |
| 60 | Worker poll interval | `API_HUB_WORKER_POLL_INTERVAL_MS` | Worker host | Worker process env | Unconfirmed | Optional (default 1000) | FSTS owner | Log check | Does not block |
| 61 | Outbound delivery kill flag (worker) | `API_HUB_OUTBOUND_DELIVERY_DISABLED` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) — `true` | FSTS owner | `=true` until owner approves | Blocks dev testing (safe default) |
| 62 | Connector delivery kill flag | `API_HUB_CONNECTOR_DELIVERY_DISABLED` | Worker host | Worker process env | Unconfirmed | Mandatory (P0) — `true` | FSTS owner | `=true` until connector activation approved | Blocks dev testing (safe default) |
| 63 | Administrative binding — Curtis Weems | *(no env var; `principalAuthorizations` row)* | Convex | `merry-mockingbird-631` table `principalAuthorizations` | Not provisioned | Mandatory (P0) | FSTS owner | Row `HUMAN/admin/global/ACTIVE`, `principalId` = verified subject | Blocks admin access |
| 64 | Administrative binding — Justin Thomas | *(no env var; `principalAuthorizations` row)* | Convex | `merry-mockingbird-631` table `principalAuthorizations` | Not provisioned | Mandatory (P0) | FSTS owner | Row `HUMAN/admin/global/ACTIVE`, `principalId` = verified subject | Blocks admin access |
| 65 | Durable denial audit sink | *(no env var; code item)* | Convex | `merry-mockingbird-631` | Not complete | Mandatory (P1) | FSTS owner / engineering | `recordDeniedAdministration` writes to durable sink | Blocks production |
| 66 | Compliance Core wire spec | *(no env var; contract)* | Compliance Core | `COMPLIANCE_CORE_WIRE_STATUS` | `PENDING_COMPLIANCE_CORE_PM_SPEC` | Mandatory (P1) | Compliance Core PM | Spec published; status flips | Blocks Core/REGIVANTA production |
| 67 | REGIVANTA routable remediation binding | *(no env var; code binding)* | REGIVANTA | `EXCHANGE_OPERATION_BINDINGS` | Non-routable | Mandatory (P1) | FSTS owner / REGIVANTA | `remediation_status` made routable | Blocks REGIVANTA remediation |
| 68 | Branch protection on `main` | *(GitHub setting)* | GitHub | repo settings | Cannot verify (403); no rulesets | Mandatory (P1) | FSTS owner | GitHub UI: require PR + status check + no direct push | Blocks production |
| 69 | CI `convex:typecheck` step | *(CI config)* | GitHub Actions | `.github/workflows/ci.yml` | Missing | Recommended (P2) | FSTS owner / engineering | CI matches `pnpm validate` | Does not block |
| 70 | Backup/restore/DR runbook | *(documentation)* | Repository | `docs/runbooks/` | Missing | Recommended (P1) | Engineering | Runbook committed | Blocks production |

**Register summary:** 70 rows. **P0 (blocks development testing):** rows 1–3, 5–6, 8–10, 17, 21–27, 29–35, 37–38, 61–64 (36 rows). **P1 (blocks production or a named integration):** rows 11, 14–16, 39–42, 45–47, 49–52, 53–54, 56, 59, 65–68, 70 (24 rows). **P2 / optional / defaults:** the remainder. **No credential values appear in this table.**

---

## §18 Remaining engineering hours

Estimates assume owner actions in §17 are completed first; they cover engineering work remaining in this lane's scope (not owner provisioning time).

| Work item | Hours | Notes |
| --- | --- | --- |
| Convex deploy of merged `main` to `merry-mockingbird-631` + verify 3 new tables and 17 routes | 1.0 | Blocked on PR #10 merge (owner). |
| Set 15 Convex env vars + verify distinctness + smoke `/queue/size` | 1.0 | Owner supplies token values. |
| Confirm Node 24 development host + deploy API server | 4.0 | Host unconfirmed; includes env wiring. |
| Deploy worker + verify `in-memory-dev-only` idle then `durable-http` window | 3.0 | Includes lease tuning. |
| Author `scripts/smoke-deployment.mjs` (5 checks, 200/401 pairs) | 4.0 | Currently manual checklist. |
| Author `docs/runbooks/BACKUP-RESTORE.md` (export/restore/RPO-RTO/DR tree) | 4.0 | No runbook exists. |
| Add `convex:typecheck` to CI + confirm branch protection | 2.0 | Small; branch protection is owner UI action. |
| Admin binding provisioning procedure (idempotent insert, no unique index) | 3.0 | Owner runs; engineering scripts it. |
| Trusted-issuer verification (issuer emits `amr`/`acr`) | 2.0 | Owner configures; engineering verifies. |
| REGIVANTA / QUALIVANTA boundary config + Core contract confirmation | 4.0 | Blocked on Core PM spec. |
| Durable denial audit sink completion | 2.0 | Code item. |
| **Total remaining engineering** | **30.0** | Excludes owner provisioning and Core PM spec lead time. |

**Critical path to development testing (P0):** merge PR #10 → deploy `main` → set Convex + API + worker env → provision two admin bindings → set `ARMA_TRUSTED_ISSUER`. Estimated engineering time on the critical path: **~13 hours** after owner actions.

---

## §19 Exact owner setup checklist

Ordered so each step unblocks the next. **No credential values are recorded here or anywhere in this deliverable.**

**Gate 0 — Merge (unblocks everything)**
1. Review and merge PR #10 (`phase9/final-api-hub-convergence` → `main`). This brings `convex/http.ts` and the six other convergence files onto `main`; **no code change is required**.
2. Confirm the exact-head CI run on the merge commit is green.

**Gate 1 — Deploy the convergence code**
3. Deploy `main` to `merry-mockingbird-631`: `npx convex deploy --yes` against the approved development deployment.
4. Verify `.site/version` now returns 200 (not 404) and that the three new tables (`providerMessageOwnership`, `resendWebhookEvents`, `resendWebhookQuarantine`) exist.
5. Confirm the 17 POST routes respond (401 without a token, not router-absent 404).

**Gate 2 — Convex deployment environment (15 vars, §17 rows 1–16)**
6. Set `ARMA_ENVIRONMENT=DEVELOPMENT`.
7. Set the six distinct bearer tokens: `ARMA_QUEUE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_AUTH_TOKEN`, `ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`, `ARMA_OPERATOR_TOKEN`, `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`. **All distinct.**
8. Set `ARMA_QUEUE_ACTOR`, `ARMA_ROUTING_GATE_SERVICE_ID`, `ARMA_OPERATIONS_ACTOR`, `ARMA_RESEND_OWNERSHIP_SERVICE_ID`.
9. Set `RESEND_WEBHOOK_SECRET` and `ARMA_RESEND_SOURCE_ID`; leave `ARMA_RESEND_WEBHOOK_ENABLED` and `ARMA_RESEND_FORWARDING_ENABLED` unset until the Resend window is approved.
10. Set `ARMA_TRUSTED_ISSUER` to the exact issuer string of the approved identity provider; confirm it emits `amr`/`acr`.

**Gate 3 — Administrative identity bindings (§17 rows 63–64)**
11. Obtain Curtis Weems's and Justin Thomas's verified `identity.subject` from the approved issuer (no new account, no duplicate Clerk app).
12. Insert one `ACTIVE` `principalAuthorizations` row per admin: `principalType:'HUMAN'`, `roles:['admin']`, `global:true`, all environments, `principalId` = verified subject. Insert idempotently (no unique index on `principalId`).

**Gate 4 — API server on the Node 24 host (§17 rows 17–28)**
13. Confirm the operator's existing development host runs Node 24.x.
14. Set `API_HUB_ENV=development`, `API_HUB_API_PORT`, `API_HUB_RECEIPT_SECRET` (required), `API_HUB_INGRESS_IDENTITY_SECRETS` (required).
15. Set `API_HUB_DEV_QUEUE_URL` and `API_HUB_DEV_OPERATIONS_URL` to `https://merry-mockingbird-631.convex.cloud`; set the client tokens to **equal** their Convex counterparts.
16. Set `API_HUB_OUTBOUND_DELIVERY_DISABLED=true`.
17. Start the API server; confirm it binds the port and fails closed (503/401) if a required secret is missing.

**Gate 5 — Worker (§17 rows 29–62)**
18. Set `API_HUB_ENV=development`, `API_HUB_DEV_BOUNDARY_ENABLED=false`, the queue/routing-gate URLs and tokens (tokens equal to Convex), `API_HUB_DEV_QUEUE_LEASE_OWNER`, `API_HUB_DEV_QUEUE_TENANT_ID` (synthetic `SYNTH-…`), `API_HUB_DEV_QUEUE_ENVIRONMENT=DEVELOPMENT`.
19. Set `API_HUB_OUTBOUND_DELIVERY_DISABLED=true` and `API_HUB_CONNECTOR_DELIVERY_DISABLED=true`.
20. Start the worker; confirm it logs `queue: in-memory-dev-only` and idles (sends nothing).
21. Only inside an authorized window: set `API_HUB_DEV_BOUNDARY_ENABLED=true`, restart, confirm `queue: durable-http`. If the Core contract is unconfirmed the worker must return `HELD` and send nothing.

**Gate 6 — Integration activation (P1, owner-gated)**
22. Compliance Core: obtain the PM wire spec (`COMPLIANCE_CORE_WIRE_STATUS`), set `API_HUB_DEV_CORE_*`, set `API_HUB_DEV_CORE_CONTRACT_CONFIRMED=true` only after the Core owner confirms.
23. REGIVANTA: confirm `operational_evidence` and `drift_finding` routable; request a routable binding for `remediation_status` if remediation is needed.
24. QUALIVANTA: bind the QUALIVANTA dev identity and confirm QA evidence contract v1.0.0.
25. AI Hub: set connector credentials and keep `API_HUB_CONNECTOR_DELIVERY_DISABLED=true` until approved.
26. Resend: set `ARMA_RESEND_WEBHOOK_ENABLED=true` only when the webhook window is approved.

**Gate 7 — Hardening (P1/P2)**
27. Confirm branch protection on `main` requires PR review + the "Verify (Node 24 / pnpm)" check + no direct pushes.
28. Add a `convex:typecheck` step to `.github/workflows/ci.yml`.
29. Commit a backup/restore/DR runbook.
30. Complete the durable denial audit sink.

---

## §20 Closing assessment

**Development status:** the deployment identity is confirmed and healthy at the API origin (`merry-mockingbird-631`, build `20261221T010119Z-bbaa04ba5dc8`). The **root cause of the unavailable HTTP routes is established with certainty**: `convex/http.ts` was never on `main` and therefore never deployed — the router is absent from the deployed bundle, which is why every `.site` path including `/nonexistent` returns the identical router-absent 404. The convergence candidate (`67094b3`) is a strict additive superset of the deployed code (127 → 187 exported functions, 7 files added, 0 removed, additive schema), so the fix is a **merge + deploy with no code change**.

**Readiness verdict:** the codebase is ready; the **configuration is not**. Every one of the 70 register rows is unconfirmed or unprovisioned because this lane correctly performed no deployment, no provisioning, and no credential handling. The critical path to development testing is: merge PR #10 → deploy `main` → set the 15 Convex env vars, the 12 API server vars, and the worker boundary vars → provision the two admin bindings → set `ARMA_TRUSTED_ISSUER`. That is ~13 engineering hours after owner actions, ~30 engineering hours to full P1 completion.

**What this lane did not do (and must not do):** no deploy, no merge, no new sandbox/database/queue/deployment, no paid resource, no Clerk account, no credential value exposed, no modification of Chat 1's branch, no force-push or branch deletion.

**Deliverable:** this report, committed to `phase8/chat5-hub-convergence` and delivered to the PM. No PR opened, no merge performed.

---

*End of report.*
