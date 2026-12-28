# ARMA API HUB — CHAT 7 — P0
## Phase 1A — Priority Provider Verification · Phase 1B — Technology Reuse

**Repository:** `thefsts/arma-api-hub`
**Git identity:** thefsts / amorebey@gmail.com
**Additional spending authorized:** $0
**Assignment type:** Read-only verification and reuse discovery (narrowed to five foundational systems)
**Evidence cutoff:** repository state cloned for this chat (exact SHAs in §1)
**Branch:** `phase9/chat7-provider-cost-inventory` (docs-only; no new branch, no PR, no merge)

---

## 0. Scope and honesty statement

This pass **narrows immediate implementation to the five foundational systems** — **ARMA API Hub, FSTS AI Hub, FSTS Compliance Core, QUALIVANTA, REGIVANTA** — and preserves the completed 14-system enterprise inventory (`CHAT7-PROVIDER-DISCOVERY-COST-OPTIMIZATION.md`). It verifies the eight priority providers (**GitHub, Vercel, Convex, Clerk, Cloudflare, Resend, Sentry, UptimeRobot**) and identifies reusable technology from the other authorized FSTS repositories **as technology sources only** — no non-priority system (OPERON, TAYA, PATCHES, SafePlay, etc.) is made an operational dependency.

**Access reality (verified by `gh api`, not assumed).** Of the five foundational systems, only **two** have accessible application source at the exact SHAs recorded here: **ARMA API Hub** (`thefsts/arma-api-hub` @ `7b07b89`) and **FSTS AI Hub** (`thefsts/fsts-ai-hub` @ `ecec63b`). **FSTS Compliance Core**, **QUALIVANTA** and **REGIVANTA** return genuine HTTP 404 from this token; only a **vendored Compliance Core handoff** exists inside the API Hub (`c7ac04b2…`). Their provider footprint is recorded as `UNKNOWN`, never invented.

**The headline Phase 1A finding.** Of the eight priority providers, **four are confirmed live in the two accessible foundational systems** — **Convex** (both), **GitHub** (both, via Actions CI), **Resend** (API Hub, shared receiver at PR #10 head only), and **Vercel** (neither foundational system — it is a TAYA/marketing technology source). **Clerk is deliberately not used** by either foundational system: the API Hub uses service-identity + HMAC + durable `principalAuthorizations` (ADR-0005), and the AI Hub uses service-identity digests with "no human identity provider (Clerk) involved". **Cloudflare** is TAYA DNS only. **Sentry and UptimeRobot are not installed or configured anywhere** — they exist only as *recommendations* in TAYA documentation. So two of the eight priority providers are **net-new** and must not be requested until the owner decides.

**Financial honesty (unchanged).** No billing evidence exists in any accessible repository. Verified spending = `UNKNOWN`; unknown spending = **100% of the portfolio**; estimated gross savings = **not claimed in dollars**; estimated net savings after Hub operating cost = `UNKNOWN`. `UNKNOWN` is never rendered as `0`.

---

## 1. Evidence base (exact SHAs)

| Repository | Commit SHA | Files | Role in this pass |
| --- | --- | --- | --- |
| `thefsts/arma-api-hub` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | 256 | **Foundational (this repo)** — `main` (39 tables); convergence PR #10 head `e9f5cc3` (49 tables + shared Resend receiver) |
| `thefsts/fsts-ai-hub` | `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` | 166 | **Foundational** — provider-neutral model gateway, security isolation, cost-optimization |
| `thefsts/TAYA` | `9f86e0168b2601ef631afbffc6205d63831e2ba8` | 958 | Technology source only (payment/CRM adapter patterns, Cloudflare/Clerk evidence) |
| `thefsts/young-elevated-sports` | `0601ac8d77d905581211a7693c38c26705bd357c` | 326 | Technology source only (Resend adapter, rate limiter) |
| `thefsts/arma-partner-api-sandbox` | `75d98130ba26fa44497573eede0dbd3bf887be15` | 132 | Technology source only (HMAC envelope, retry policy, reconciliation, redaction) |
| `thefsts/operon-marketing` | `34a2b969dab6f019ebcacaf4ae3ad9a876c025d0` | 83 | Technology source only (Vercel config) |
| `thefsts/TAYA-Website` | `49525e807b5fedd132811c2896d0d15eaef08899` | 19 | Technology source only (Vercel config) |
| `thefsts/thefsts.github.io` | `1b049f5ca80879f0d50fc8218abbfc0e6c160ea4` | 5 | Org site; no control-plane source |
| `thefsts/fsts-compliance-core` | — | — | **NOT_FOUND_404** (vendored handoff @ `c7ac04b2d40624bef1742f819a9f7eee43e3d12c`) |
| `thefsts/qualivanta` | — | — | **NOT_FOUND_404** |
| `thefsts/regivanta` | — | — | **NOT_FOUND_404** |

---

## 2. Phase 1A — Foundational-system provider verification

### 2.1 Coverage of the five foundational systems

| System | Repository | Coverage | Confirmed priority providers | Unknowns |
| --- | --- | --- | --- | --- |
| **ARMA API Hub** | `thefsts/arma-api-hub` | **FULL** | Convex (dev `merry-mockingbird-631`), GitHub (Actions CI), Resend (PR #10 receiver), OpenTelemetry, PostgreSQL+Redis | Billing, account ownership, plan tiers |
| **FSTS AI Hub** | `thefsts/fsts-ai-hub` | **FULL** | Convex (`standing-dotterel-776`), GitHub (Actions CI), OpenTelemetry; provider-neutral model gateway | Billing, account ownership, plan tiers |
| **FSTS Compliance Core** | `thefsts/fsts-compliance-core` | **CONTRACTS ONLY** (vendored handoff) | None verifiable — `legal-regulatory-change-transport` contract only | All providers, account ownership |
| **QUALIVANTA** | `thefsts/qualivanta` | **NONE** (404) | None verifiable — manifest `svc-qualivanta-verification` only | All providers |
| **REGIVANTA** | `thefsts/regivanta` | **NONE** (404) | None verifiable — manifest `svc-regivanta-operations` only | All providers |

### 2.2 Priority-provider verification matrix

Legend: `LIVE` = functioning integration with a call path; `CONFIGURED` = declared config, no runtime call path found; `NOT_USED` = deliberately absent; `NOT_CONFIGURED` = absent; `UNKNOWN` = no accessible source.

| Provider | API Hub | AI Hub | Compliance Core | QUALIVANTA | REGIVANTA | Installed vs functioning |
| --- | --- | --- | --- | --- | --- | --- |
| **GitHub** | LIVE (Actions CI) | LIVE (Actions CI) | UNKNOWN | UNKNOWN | UNKNOWN | No package; workflow config. `actions/checkout@v4`, `setup-node@v4`, `pnpm/action-setup@v4` |
| **Vercel** | NOT_CONFIGURED | NOT_CONFIGURED | UNKNOWN | UNKNOWN | UNKNOWN | No `vercel.json` in either foundational repo; Convex-hosted control plane. TAYA/marketing only (tech source) |
| **Convex** | LIVE (`merry-mockingbird-631`) | LIVE (`standing-dotterel-776`) | UNKNOWN | UNKNOWN | UNKNOWN | `convex` package **installed + functioning** in both |
| **Clerk** | NOT_USED (ADR-0005) | NOT_USED (service-identity) | UNKNOWN | UNKNOWN | UNKNOWN | `@clerk/react` installed in TAYA only; **not** a foundational dependency |
| **Cloudflare** | NOT_CONFIGURED | NOT_CONFIGURED | UNKNOWN | UNKNOWN | UNKNOWN | DNS-only (TAYA `fstsclientsystem.com`); no code |
| **Resend** | LIVE (PR #10 receiver) | NOT_USED | UNKNOWN | UNKNOWN | UNKNOWN | API Hub uses HTTP receiver (no `resend` package); `resend` package installed in young-elevated-sports only |
| **Sentry** | NOT_CONFIGURED | NOT_CONFIGURED | UNKNOWN | UNKNOWN | UNKNOWN | **Not installed anywhere** (no dep, no code) |
| **UptimeRobot** | NOT_CONFIGURED | NOT_CONFIGURED | UNKNOWN | UNKNOWN | UNKNOWN | **Not configured anywhere** (SaaS; only recommended in TAYA docs) |

### 2.3 Actual call paths, account ownership and environment boundaries

| Provider | Verified call path (file:line) | Account ownership | Environment boundary |
| --- | --- | --- | --- |
| **GitHub** | `arma-api-hub/.github/workflows/ci.yml` (Actions); `fsts-ai-hub/.github/workflows/ci.yml`; `.github/CODEOWNERS` (`* @thefsts`) | `thefsts` org (repo-scoped token) | CI only; no runtime GitHub API call in either foundational repo |
| **Convex** | API Hub `CONVEX_URL`/`CONVEX_SITE_URL`/`CONVEX_DEPLOYMENT` (`.env.example`); AI Hub same + `CONVEX_DEPLOY_KEY` | UNKNOWN (per-deployment) | API Hub dev `merry-mockingbird-631`; AI Hub `standing-dotterel-776`; **separate deployments** |
| **Resend** | API Hub `convex/http.ts` shared receiver (PR #10 head); `RESEND_SYSTEMS = ['QUALIVANTA','REGIVANTA','OPERON_CRM']` | UNKNOWN | Receiver only at PR #10 head — **not on `main`** |
| **Vercel** | none in foundational repos | UNKNOWN | TAYA/marketing projects only (tech source) |
| **Clerk** | none in foundational repos; TAYA `convex/auth.config.ts`, `convex/clerkInvitations.ts:26` | UNKNOWN | TAYA only (tech source) |
| **Cloudflare** | none in code; TAYA `docs/client-access-audit.md:214-231` (proxied CNAME broke Clerk TLS) | UNKNOWN | TAYA DNS (tech source) |
| **Sentry** | none | — | — |
| **UptimeRobot** | none | — | — |

### 2.4 Provider-neutral authorization and credential-reference requirements (item 5)

Both foundational systems are already **provider-neutral** by design — a provider is referenced by a **credential reference / key id**, never by an embedded secret:

- **API Hub** (`convex/schema.ts`): `credentialVersions` (`keyId`, `serviceId`, `state`, `version`), `capabilityGrants` (`serviceId`, `capability`, `scope`), `principalAuthorizations` (durable; authorization is **never** derived from caller-supplied claims), `connectionPolicies` (destination allow-list + classification ceiling). Schema comment at line 761: *"`credentialReference` is a key reference only (a P0-5 `keyId`)"*; field at line 773.
- **AI Hub** (`packages/contracts/src/{connectors,ai-identity,models,tools}.ts`): `credentialRef` (string, 1–256) on connector, AI-identity, model and tool contracts; `API_HUB_CREDENTIAL_REF` and `COMPLIANCE_HUB_CREDENTIAL_REF` config; `packages/security/src/service-identity.ts` — service identity by digest, *"No human identity provider (Clerk) is involved"*.
- **Requirement for any new provider (Sentry, UptimeRobot, etc.):** the provider must be registered as an `apiVendor` with a `vendorPriceVersion`, called only through a connector that resolves a `credentialReference` (key id), authorized server-side from `principalAuthorizations`, and constrained by a `connectionPolicy` destination allow-list. **No provider secret may be embedded in code or a client bundle.** This is the standard the existing four live providers already meet.

---

## 3. Phase 1A — Coordination items (6, 7, 8)

### 3.1 AI usage — coordinate with the AI Hub PM (item 6)

- **AI Hub owns AI execution/model cost; API Hub owns external API/vendor cost.** No double-count: API Hub references AI cost only via the existing `aiExecutionCostReference` cost contract.
- AI Hub's `services/model-gateway/src/index.ts` is a **provider-neutral** gateway with an **approved-provider registry** (`MODEL_GATEWAY_APPROVED_PROVIDERS`, default empty → fail-closed). It normalises errors (`normalizeProviderError`) and **detects direct provider bypass** (line 15: *"Direct provider bypass is a policy violation and is detected and reported"*).
- **No AI provider SDK is installed in AI Hub** — it is a governance/routing layer, not a live provider caller in accessible source. AI usage/cost is `UNKNOWN` (no `aiUsageRecords` rows).
- **Finding carried forward:** TAYA calls OpenAI directly (`convex/ai.ts:54`) — a bypass. TAYA is a technology source, not a foundational dependency; the fix belongs to the AI Hub + TAYA lanes, not to Phase 1A implementation.

### 3.2 Authoritative regulatory sources — coordinate with Compliance Core (item 7)

- Full-text search of all 8 accessible repos for `openstates`, `OPENSTATES_API_KEY`, `DATA_GOV`, `NVD_API`, `nvd.nist`, `legiscan`, `eur-lex` returned **zero matches**. **No regulatory-source code exists in any accessible repository.**
- **Compliance Core is 404.** Only the vendored handoff (`c7ac04b2…`) declares `legal-regulatory-change-transport` (`contracts/compliance-core/core-handoff/handoff-manifest.json:171-173`) and `legal-regulatory-governance` (`packages/compliance-core-client/src/index.ts:52`). The fetch adapters and Bundle 2 keys (`DATA_GOV_API_KEY`, `NVD_API_KEY`, `OPENSTATES_API_KEY`) live in Compliance Core and are **not visible to this token** → recorded `UNVERIFIED`.
- **LegiScan and EUR-Lex remain DISABLED pending approval** (consistent — no enabling code in accessible source).
- **Recommendation:** Compliance Core owns the regulatory fetch adapters and keys; API Hub carries only the *cost/usage* records (`apiUsageRecords`/`apiCostEvents`) once Compliance Core emits them. Do **not** record $0 for these free-tier sources until Compliance Core confirms no paid tier is in use.

### 3.3 Cost reconciliation — coordinate with REGIVANTA (item 8)

- REGIVANTA owns profitability/allocation/budgets. The API Hub already defines the exchange: 7 REGIVANTA export event types (`packages/contracts/src/regivanta.ts`) including `costExported` and `costAttributionProvided`, plus `costExportReceipts` and `costReconciliations` tables.
- **All financial values remain `UNKNOWN`** — no invoices, usage exports or price versions exist in any accessible repo (`convex/costVendors.ts` has the `apiVendors`/`vendorPriceVersions` insert mutations at lines 119/164 but **no seeded rows**).
- **REGIVANTA billing-evidence requirements** (per provider per tenant): invoice/billing export; usage → `apiUsageRecords`; effective `vendorPriceVersions`; subscription/seat terms; reconciliation receipt tying `apiCostEvents` to the invoice. Until these exist, no allocation is authoritative.

---

## 4. Phase 1A — Reconcile existing accounts before requesting new (item 9)

**Existing configured accounts (do not request new before reconciling these):**

| Provider | Existing footprint (verified) | Reconcile first |
| --- | --- | --- |
| **Convex** | API Hub `merry-mockingbird-631`; AI Hub `standing-dotterel-776`; TAYA `uncommon-cobra-336` + `clean-marlin-94` | Confirm which are production vs dev; confirm plan/seat; confirm no orphaned deployment |
| **Vercel** | TAYA, TAYA-Website, operon-marketing projects | Confirm plan/seat; confirm whether any foundational system should adopt it |
| **Resend** | TAYA (platform + per-site), young-elevated-sports, API Hub receiver (PR #10) | Confirm sending domains; confirm one account vs several |
| **GitHub** | `thefsts` org, Actions minutes | Confirm Actions minute usage/plan |
| **Cloudflare** | TAYA DNS (`fstsclientsystem.com`) | Confirm zone ownership |
| **Clerk** | TAYA only | Confirm whether any foundational system needs it (currently: no) |
| **Sentry** | **none** | Net-new — **do not request** until owner decides (§6) |
| **UptimeRobot** | **none** | Net-new — **do not request**; Vercel alerts may cover (§6) |

---

## 5. Phase 1B — Technology reuse (technology sources only)

Reusable building blocks already exist inside the authorized repositories. **None of the non-priority systems becomes an operational dependency** — the code is read as a pattern/library source and re-implemented or imported into the foundational systems.

### 5.1 Reusable provider adapters

| Pattern | Source path | SHA | Reuse |
| --- | --- | --- | --- |
| Payment-provider adapter registry | `TAYA/lib/payment-connectors/src/index.ts` (`CRM_PAYMENT_PROVIDERS`, `LIVE_PROVIDERS`, typed result interfaces) | `9f86e01` | Adapter-registry shape for a Hub provider connector |
| CRM provider registry | `TAYA/convex/lib/crmProviders.ts` (`CRM_PROVIDERS`, `getProvider`) | `9f86e01` | Declarative provider registry (base URLs, endpoint map) |
| Square bounded client | `TAYA/convex/square.ts` (`squareFetch`, idempotency) | `9f86e01` | Bounded HTTP + idempotency pattern |
| Resend adapter | `young-elevated-sports/lib/email.ts` (`new Resend`) | `0601ac8` | Email connector reference |
| Partner HMAC envelope | `arma-partner-api-sandbox/law-shield/arma/envelope.js`, `signer.js`, `receiptVerifier.js`; `lawshield/arma-integration.js:62` | `75d9813` | Signed-envelope + receipt verification |
| AI-Hub connector to API Hub | `fsts-ai-hub/connectors/api-hub/src/index.ts` (`ApiHubConnector`, `ApiHubTransport`, `ApiHubConnectorError`) | `ecec63b` | **Foundational** connector pattern |
| AI-Hub connector to Compliance Hub | `fsts-ai-hub/connectors/compliance-hub/src/index.ts` | `ecec63b` | **Foundational** connector pattern |

### 5.2 Reusable authentication patterns

| Pattern | Source path | SHA | Reuse |
| --- | --- | --- | --- |
| Canonical-request HMAC signing | `arma-api-hub/packages/crypto/src/index.ts` (`signCanonicalRequest`, `verifyCanonicalRequestSignature`, `computeHmacSha256`, `timingSafeEqualHex`, `MAX_CLOCK_SKEW_MS`, `NONCE_VALIDITY_WINDOW_MS`) | `7b07b89` | **Foundational** — the signing primitive for any provider webhook |
| Credential store + revocation | `arma-api-hub/packages/auth/src/index.ts` (`CredentialStore`, `checkCredential`, `revokeCredential`, `CredentialState`) | `7b07b89` | **Foundational** — credential lifecycle |
| Signed service request builder | `arma-api-hub/packages/sdk/src/index.ts` (`buildSignedServiceRequest`) | `7b07b89` | **Foundational** — outbound signed calls |
| Policy evaluation | `arma-api-hub/packages/policy/src/index.ts` (`evaluatePolicy`, `classificationRank`, `InMemoryPolicyRegistry`) | `7b07b89` | **Foundational** — allow-list + classification |
| Tenant/system/environment isolation | `fsts-ai-hub/packages/security/src/index.ts` (`verifyTenant/System/Environment`, `enforceTenant/System/EnvironmentIsolation`, `enforceAllowlist`, `enforceDataClassification`, `enforceOwnershipBoundary`, `preventSelfElevation`, `combineDecisions`) | `ecec63b` | **Foundational** — isolation primitives |
| Service-identity (no IdP) | `fsts-ai-hub/packages/security/src/service-identity.ts`, `packages/contracts/src/service-auth.ts` | `ecec63b` | **Foundational** — provider-neutral service auth |

### 5.3 Reusable quota controls

| Pattern | Source path | SHA | Reuse |
| --- | --- | --- | --- |
| Rate limit / quota / budget / spending limit / shutdown | `arma-api-hub/convex/costControls.ts` (`consumeRateLimit`, `allocateQuota`, `consumeQuota`, `evaluateSpendingLimit`, `activateShutdown`, `isVendorShutdown`) | `7b07b89` | **Foundational** — the quota/guard primitive set |
| Retry-waste accounting | `arma-api-hub/convex/costOptimization.ts` (`retryWasteRecords` insert at 322) | `7b07b89` | **Foundational** |
| Pricing versioning + cost compute | `fsts-ai-hub/services/cost-optimization/src/pricing.ts` (`selectPriceVersion`, `computeCost`, `canAddPriceVersion`, `detectBillingMismatch`) | `ecec63b` | **Foundational** — price-version model |
| Budget / cache / routing guards | `fsts-ai-hub/services/cost-optimization/src/{budget,cache,routing,guards,attribution,estimate}.ts` | `ecec63b` | **Foundational** |
| ⚠ In-memory fixed-window limiter | `young-elevated-sports/lib/rate-limit.ts` | `0601ac8` | **Do NOT reuse** — non-distributed; use `costControls.ts` instead |

### 5.4 Reusable bounded HTTP adapters

| Pattern | Source path | SHA | Reuse |
| --- | --- | --- | --- |
| Bounded HTTP with timeout/abort | `TAYA/convex/square.ts` (`squareFetch`), `arma-partner-api-sandbox/law-shield/lawshield/arma-integration.js:62` (`AbortSignal.timeout`) | `9f86e01` / `75d9813` | Timeout + abort + typed error |
| Retry policy (CLEAN-retryable only) | `arma-partner-api-sandbox/law-shield/arma/retryPolicy.js` (`RETRY_SCHEDULE_MS`, `MAX_RETRY_ATTEMPTS`, `computeBackoff`, `canAutoRetry`, `scheduleRetry`) | `75d9813` | **Key rule:** only CLEAN-retryable failures retry; AMBIGUOUS → reconciliation, never blind re-send |
| Reconciliation on ambiguity | `arma-partner-api-sandbox/law-shield/arma/reconciliation.js` (`openReconciliation`, `resolveReconciliation`) | `75d9813` | Ambiguous-outcome handling |
| Redaction (minimum-necessary) | `arma-partner-api-sandbox/law-shield/arma/redaction.js` (`MINIMUM_NECESSARY_POLICY`, `ALWAYS_REDACTED`, `redactPayload`) | `75d9813` | Provider payload redaction |
| API Hub HTTP surface | `arma-api-hub/apps/api/src/app.ts` (Fastify routes `/v1/health`, `/v1/validate`, `/v1/dispatch`, `/v1/operations/*`) | `7b07b89` | **Foundational** HTTP ingress |

### 5.5 Reusable integration tests

| Pattern | Source path | SHA | Reuse |
| --- | --- | --- | --- |
| Security test suite (20 files) | `arma-api-hub/tests/security/{signature,idempotency,policy,redaction,role-claims,service-binding,cost-isolation}.test.ts` | `7b07b89` | **Foundational** — reusable test harness |
| Cost tests | `arma-api-hub/tests/cost/{primitives,contracts,backend}.test.ts` | `7b07b89` | **Foundational** |
| Contract/envelope tests | `arma-api-hub/tests/contract/{envelope,catalog,registry}.test.ts` | `7b07b89` | **Foundational** |
| Synthetic fixtures + fixed clock | `arma-api-hub/packages/testing/src/index.ts` (`syntheticActiveService`, `syntheticRevokedService`, `fixedClock`) | `7b07b89` | **Foundational** — deterministic test fixtures |
| Model-gateway tests | `fsts-ai-hub/services/model-gateway/src/model-gateway.test.ts` | `ecec63b` | **Foundational** — provider-neutral gateway tests |
| Isolation tests | `fsts-ai-hub/convex/isolation.test.ts` | `ecec63b` | **Foundational** — tenant isolation |
| Connector tests | `fsts-ai-hub/connectors/api-hub/src/api-hub.test.ts`, `connectors/compliance-hub/src/compliance-hub.test.ts` | `ecec63b` | **Foundational** |

---

## 6. Security review

| ID | Finding | Evidence | Severity | Recommendation |
| --- | --- | --- | --- | --- |
| S1 | In-memory replay guard is the **default** on `/v1/validate` | `arma-api-hub/apps/api/src/app.ts:247` | High | Use a durable replay guard for any multi-instance deployment |
| S2 | Single shared operator token for `/v1/operations/*` | `app.ts:249` (`ARMA_OPERATOR_TOKEN`) | Medium | Per-operator scoped tokens |
| S3 | TAYA calls OpenAI directly, bypassing the AI Hub gateway | `TAYA/convex/ai.ts:54`; gateway policy line 15 | Medium | Route via AI Hub gateway (AI Hub + TAYA lane) |
| S4 | Non-distributed in-memory rate limiter | `young-elevated-sports/lib/rate-limit.ts` | Medium | Use `costControls.ts` quota primitives |
| S5 | Cloudflare-proxied CNAME broke Clerk TLS | `TAYA/docs/client-access-audit.md:214-231` | Medium (TAYA) | DNS-only (grey cloud) for Clerk CNAME |
| S6 | **No error tracking (Sentry)** | no dep/code anywhere | Medium | Owner decision — net-new (§7) |
| S7 | **No uptime monitoring (UptimeRobot)** | only recommended in TAYA docs | Medium | Use Vercel alerts or owner decision (§7) |
| S8 | Resend shared receiver exists only at PR #10 head, **not on `main`** | `main` has no `convex/http.ts` | Medium | Merge decision belongs to PR #10 owner |
| S9 | Credential references are key-ids only (good) | `schema.ts:761,773`; `.env.example` placeholders only | — | Maintain; never embed secrets |
| S10 | Convex dev deployment `merry-mockingbird-631` | `docs/planning/PHASE-0-CORRECTION-REPORT.md` | Low | Confirm it is dev, not production |

---

## 7. Optimization opportunities and low-risk pilots

| # | Opportunity | Effort (h) | Risk | Pilot |
| --- | --- | --- | --- | --- |
| 1 | Reconcile Convex deployments (which are prod vs dev; plan/seat) | 2–4 | Low | Account reconciliation |
| 2 | Adopt Vercel alerts for uptime instead of new UptimeRobot subscription | 2–4 | Low | Monitoring pilot |
| 3 | Credential-reference audit: verify every provider call resolves a key-id, never a secret | 4–8 | Low | Verification pilot |
| 4 | Resend connector shadow mode (PR #10 receiver) — verify parity, preserve per-site domains | 8–16 | Low | QUALIVANTA-testable |
| 5 | Durable replay guard on `/v1/validate` (S1) | 8–16 | Medium | Security pilot |
| 6 | Per-operator scoped tokens (S2) | 8–16 | Medium | Security pilot |
| 7 | Sentry adoption decision (net-new subscription) | 2–4 (decision) | Low | **Owner decision — do not request** |
| 8 | Seed `apiVendors`/`vendorPriceVersions` from owner billing data | 8–16 | Low | Enables all cost work |

**Total remaining effort (Phase 1A + 1B): ~44–92 h.**

**Do-not-request list (net-new, owner decision required):** Sentry, UptimeRobot. Reconcile existing Convex/Vercel/Resend/GitHub/Cloudflare accounts first (§4).

---

## 8. Financial reporting (separated as required)

| Category | Value | Basis |
| --- | --- | --- |
| **Verified current monthly spending** | `UNKNOWN` (all 5 foundational systems) | No invoices/dashboards/usage exports |
| **Verified current annual spending** | `UNKNOWN` | Same |
| **Unknown spending** | **100% of portfolio** | Every provider, every system |
| **Estimated gross savings** | **Not claimed in dollars** — ranked candidates only (§7) | No baseline to subtract |
| **Estimated net savings after Hub operating cost** | `UNKNOWN` | Needs gross savings + Hub operating cost |
| Subscription commitments / seat costs | `UNKNOWN` | No contracts/seat counts |
| Metered API usage | `UNKNOWN` | No usage exports |
| Metered AI usage | `UNKNOWN` | AI Hub owns AI cost; no `aiUsageRecords` rows |
| API Hub operating cost | `UNKNOWN` | Convex/Vercel/Postgres/Redis plans not evidenced |

---

## 9. Compliance statement

No provider was cancelled. No paid request was made. No new subscription was created. No account, credential, pricing or contract was changed. No production migration was performed. No non-priority system was made an operational dependency (TAYA, young-elevated-sports, arma-partner-api-sandbox, operon-marketing, TAYA-Website were read as **technology sources only**). No secrets, tokens, credential values or customer data are included. All financial values are `UNKNOWN` where unverified and never rendered as zero. This deliverable is docs-only on the existing `phase9/chat7-provider-cost-inventory` branch; no new branch, no PR, no merge.
