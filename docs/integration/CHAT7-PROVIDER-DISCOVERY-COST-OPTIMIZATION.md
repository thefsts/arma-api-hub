# ARMA API HUB — CHAT 7 — P0
## Enterprise Provider Discovery and Cost Optimization

**Repository:** `thefsts/arma-api-hub`
**Git identity:** thefsts / amorebey@gmail.com
**Additional spending authorized:** $0
**Assignment type:** Read-only discovery, reconciliation and optimization planning
**Evidence cutoff:** repository state cloned for this chat (exact SHAs in §2 and §10)
**Branch:** `phase9/chat7-provider-cost-inventory` (docs-only; no new branch, no PR, no merge)

---

## 0. Executive summary

This is the second Chat 7 pass. The first pass inventoried **13** systems and **20** providers. This pass expands to the **14** systems named in the current directive — adding **ARMA API Hub** itself — reconciles the new portfolio names (**Safe Sports Network**, **ARMA Cannabis**, **Euphoric LS**, **SERVEXA**), and answers all **16** required development items.

**Access reality (verified, not assumed).** Of the 14 named systems, only **3** have accessible application source at the exact SHAs recorded here: **TAYA** (`thefsts/TAYA`), **FSTS AI Hub** (`thefsts/fsts-ai-hub`) and **ARMA API Hub** (`thefsts/arma-api-hub`, this repository). **1** is an unconfirmed candidate mapping (**Safe Sports Network** → `thefsts/young-elevated-sports`). **2** are marketing sites only (`operon-marketing`, `TAYA-Website`) and are not applications. **1** is a reference sandbox (`arma-partner-api-sandbox`) holding Law Shield and PATCHES partner code. **11 of 14** systems have **no accessible application source** — their provider footprint is recorded as `UNKNOWN`, never invented. Twelve repository names return genuine HTTP 404 from this token.

**The central structural finding is unchanged and now sharper.** Provider credentials and outbound calls live inside **product repositories**, not inside the API Hub. TAYA calls Square, Resend, OpenAI, OPERON CRM, Google Maps, Facebook Graph and Yelp directly from its own Convex deployment. young-elevated-sports calls Resend directly from Next.js route handlers. The API Hub contains the **tables, contracts and guardrails** to govern all of this — the 16 cost-guard tables (`apiVendors`, `vendorPriceVersions`, `connectorSubscriptions`, `apiUsageRecords`, `apiCostEvents`, `rateLimitWindows`, `quotaAllocations`, `usageBudgets`, `spendingLimits`, `costAnomalies`, `optimizationDecisions`, `cacheUsageRecords`, `batchUsageRecords`, `retryWasteRecords`, `vendorShutdownControls`, `costExportReceipts`) plus `costReconciliations` — but **no vendor pricing, subscription or usage rows are seeded in the repository**, so every financial value is **`UNKNOWN`, never zero**.

**Financial honesty.** No billing evidence, invoice, provider dashboard or usage export exists in any accessible repository. Therefore:
- **Verified current monthly spending:** `UNKNOWN` for all 14 systems.
- **Verified current annual spending:** `UNKNOWN` for all 14 systems.
- **Unknown spending:** **100% of the portfolio** (every provider, every system).
- **Estimated gross savings:** **not claimed in dollars**; expressed as ranked, evidence-backed optimization *candidates* with engineering effort.
- **Estimated net savings after Hub operating cost:** `UNKNOWN` — cannot be computed until gross savings and Hub operating cost are both evidenced.
- **Subscription commitments and seat-based costs:** `UNKNOWN` (no contracts, no seat counts in source).
- **Metered API and AI usage:** `UNKNOWN` (no usage exports; AI execution cost is owned by AI Hub, not API Hub).

**Duplicate integrations found (in accessible source):** Resend is integrated in **3** places (TAYA per-site + platform key, young-elevated-sports, and the API Hub shared Resend receiver at PR #10 head); OpenAI is integrated in **2** places (TAYA direct + AI Hub governed model gateway); Stripe JS is an installed-but-unused dependency in operon-marketing; Square is TAYA-only but with per-site credentials; OPERON CRM is consumed by TAYA with 30-minute polling.

**Readiness:** the Hub is **GO** for continued read-only discovery and **CONDITIONAL GO** for the low-risk optimization pilots in §9. It is **NO-GO** for any provider cancellation, paid request, account change, credential change or production migration in this assignment — all of which are explicitly prohibited.

---

## 1. Method and evidence standard

Each accessible repository was cloned shallowly at its default-branch HEAD and read for: package manifests and provider SDKs; HTTP call sites (`fetch`, SDK constructors); environment-variable names and sanitized `.env.example` templates; webhook receivers and signature verification; scheduled jobs and polling; caching, batching and retry logic; and cost/usage tracking. Every confirmed finding carries a **source file and repository**, and every repository carries an **exact commit SHA**.

Installed dependencies are separated from **verified live usage**: a dependency in `package.json` is recorded as `INSTALLED`; it is only recorded as `LIVE` when a call site that would execute at runtime was found. Where a repository or external account is inaccessible, the dependency is recorded `UNKNOWN` / `NOT_FOUND_404` and no provider, cost or capability is assumed. No raw keys, tokens, credentials or customer data appear here — only environment-variable *names* and credential *references*.

**Naming reconciliation (assignment name → registry name → repository):**

| Assignment name | Registry / design name | Repository | Status |
| --- | --- | --- | --- |
| OPERON CRM | Operon CRM | `thefsts/operon-crm` → **404**; only `operon-marketing` (marketing) accessible | NO APPLICATION SOURCE |
| ARMA System 360 | ARMA System 360 | `thefsts/arma-system-360` → **404** | NO APPLICATION SOURCE |
| ARMA Cannabis | ARMA Cannabis Security & Logistics | no repo found | NO APPLICATION SOURCE |
| Law Shield | ARMA LawShield | `thefsts/arma-lawshield` → **404**; reference code in `arma-partner-api-sandbox` | NO APPLICATION SOURCE (reference only) |
| PATCHES | PATCHES | `thefsts/patches` → **404**; reference code in `arma-partner-api-sandbox` | NO APPLICATION SOURCE (reference only) |
| Euphoric LS | Euphoric LS | no repo found | NO APPLICATION SOURCE |
| Safe Sports Network | SafePlay Network / "Sports Network" | no confirmed repo; `young-elevated-sports` is an **unconfirmed candidate** | UNCONFIRMED |
| TAYA | TAYA | `thefsts/TAYA` (+ `TAYA-Website` marketing) | FULL |
| SERVEXA | PortalServexa (registry id, not yet reconciled) | no repo found | NO APPLICATION SOURCE |
| QUALIVANTA | Qualivanta | `thefsts/qualivanta` → **404** | NO APPLICATION SOURCE |
| REGIVANTA | Regivanta | `thefsts/regivanta` → **404** | NO APPLICATION SOURCE |
| FSTS AI Hub | FSTS AI Hub | `thefsts/fsts-ai-hub` | FULL |
| FSTS Compliance Core | FSTS Compliance Core | `thefsts/fsts-compliance-core` → **404** (vendored handoff @ `c7ac04b2…`) | NO APPLICATION SOURCE (vendored contracts) |
| ARMA API Hub | ARMA API Hub | `thefsts/arma-api-hub` (this repo) | FULL |

> **Safe Sports Network is not assumed identical to SafePlay Network or "Sports Network".** The three names are recorded as distinct and the relationship is flagged for PM confirmation (§11, O-01). `young-elevated-sports` (Young & Elevated Sports Performance) is a sports site and is retained only as an **unconfirmed candidate**.

---

## 2. Access verification (required item 1)

Every portfolio name was probed with `gh api repos/thefsts/<name>`. Accessible repositories (8 total in the org, all PUBLIC):

| Repository | Commit SHA | Files | Access |
| --- | --- | --- | --- |
| `thefsts/arma-api-hub` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | 256 | AVAILABLE (this repo) |
| `thefsts/fsts-ai-hub` | `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` | 166 | AVAILABLE |
| `thefsts/TAYA` | `9f86e0168b2601ef631afbffc6205d63831e2ba8` | 958 | AVAILABLE |
| `thefsts/TAYA-Website` | `49525e807b5fedd132811c2896d0d15eaef08899` | 19 | AVAILABLE (marketing only) |
| `thefsts/young-elevated-sports` | `0601ac8d77d905581211a7693c38c26705bd357c` | 326 | AVAILABLE (candidate) |
| `thefsts/operon-marketing` | `34a2b969dab6f019ebcacaf4ae3ad9a876c025d0` | 83 | AVAILABLE (marketing only) |
| `thefsts/arma-partner-api-sandbox` | `75d98130ba26fa44497573eede0dbd3bf887be15` | 132 | AVAILABLE (reference sandbox) |
| `thefsts/thefsts.github.io` | `1b049f5ca80879f0d50fc8218abbfc0e6c160ea4` | 5 | AVAILABLE (org site) |

**NOT_FOUND_404 (genuine HTTP 404, not permission-denied):** `arma-system-360`, `arma-cannabis`, `lawshield`, `patches`, `euphoric-ls`, `safe-sports-network`, `servexa`, `qualivanta`, `regivanta`, `fsts-compliance-core`, `operon-crm`, `arma-lawshield`.

> **Convergence candidate note.** The API Hub's convergence candidate is PR #10 (`phase9/final-api-hub-convergence`) at head `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c`, MERGEABLE/CLEAN, draft, OPEN. `main` (`7b07b89`) carries **39** tables and no `convex/http.ts`; PR #10 head carries **49** tables including the shared Resend receiver (`convex/http.ts`, `convex/resendWebhooks.ts`, `convex/resendVerifier.ts`) and `jobQueue`. This report cites PR #10 head where the two differ, and says so.

---

## 3. Provider inventory (required items 2, 3, 4)

Twenty provider/integration entries are confirmed in accessible source. The full machine-readable registry is `chat7-provider-registry.csv`; the system × provider matrix is `chat7-provider-integration-matrix.csv`. Summary of the confirmed set with **installed vs live** classification and exact call paths:

| ID | Provider | Category | Systems (confirmed) | Verified live call path (file:line) | Installed vs Live |
| --- | --- | --- | --- | --- | --- |
| P01 | **Resend** | Email | TAYA, young-elevated-sports, ARMA API Hub (PR #10) | TAYA `convex/email.ts:76`, `convex/forms.ts:382` (`api.resend.com/emails`); YES `lib/email.ts:89,139,217` (`new Resend`); Hub `convex/http.ts` shared receiver (PR #10) | **LIVE** (all three) |
| P02 | **Square** | Payments | TAYA | `convex/square.ts:32` `squareFetch`; `convex/squareOrders.ts:533`; `convex/paymentConnectors.ts:397` (`/v2/locations`); webhook `convex/http.ts:619` | **LIVE** (TAYA only) |
| P03 | **Stripe** | Payments | operon-marketing (dep only); TAYA (stub) | operon-marketing `@stripe/stripe-js` **no call site found**; TAYA `lib/payment-connectors/src/index.ts:13` stub, `LIVE_PROVIDERS={square}` | **INSTALLED, NOT LIVE** |
| P04 | **Convex** | Backend/BaaS | TAYA, FSTS AI Hub, ARMA API Hub | `convex` dep + `*.convex.cloud` / `*.convex.site`; TAYA `uncommon-cobra-336`; AI Hub `standing-dotterel-776`; Hub `merry-mockingbird-631` (dev) | **LIVE** |
| P05 | **Clerk** | Identity | TAYA | `convex/auth.config.ts` (CLERK_JWT_ISSUER_DOMAIN); `convex/clerkInvitations.ts:26` (`api.clerk.com`); `vercel.json` clerk-proxy | **LIVE** |
| P06 | **Vercel** | Hosting | TAYA, TAYA-Website, young-elevated-sports | `vercel.json` per project; YES docs `vercel-deployment.md` | **LIVE** |
| P07 | **OpenAI** | AI model | TAYA (direct), FSTS AI Hub (gateway registry) | TAYA `convex/ai.ts:54` (`${baseUrl}/chat/completions`) — **bypasses AI Hub**; AI Hub `services/model-gateway/src/index.ts` provider-neutral registry | **LIVE** (TAYA direct; AI Hub governs) |
| P08 | **OPERON CRM API** | Internal CRM API | TAYA | `convex/lib/crmProviders.ts` (`api.operoncrm.com/v1`, `/v1/inbound`); `convex/crm.ts:434,508`; cron `crm-inbound-sync` every 30 min | **LIVE** |
| P09 | **Google Maps Places** | Reviews/location | TAYA | `convex/reviews.ts:757` (`maps.googleapis.com`); `REVIEWS_MOCK_DATA` guard | **LIVE (mock-gated)** |
| P10 | **Facebook Graph v19.0** | Reviews | TAYA | `convex/reviews.ts:797` (`graph.facebook.com/v19.0`); mock-gated | **LIVE (mock-gated)** |
| P11 | **Yelp Fusion** | Reviews | TAYA | `convex/reviews.ts:833` (`api.yelp.com/v3`); mock-gated | **LIVE (mock-gated)** |
| P12 | **Slack webhook** | Notifications | TAYA (scripts) | `scripts/src/sync-github.ts:30` | **LIVE (internal tooling)** |
| P13 | **GitHub API** | DevOps | TAYA (scripts) | `scripts/src/sync-github.ts:67` | **LIVE (internal tooling)** |
| P14 | **GA4** | Analytics | operon-marketing | `src/lib/analytics.ts:38` (`gtag`), consent-gated | **LIVE (marketing)** |
| P15 | **PostHog** | Analytics | operon-marketing | `src/lib/analytics.ts:42-47` (`posthog-js`), consent-gated | **LIVE (marketing)** |
| P16 | **Google Cloud Storage** | Storage (legacy) | TAYA | `convex/migrations/repairCorsairImages.ts` — dead `corsair-tactical` bucket (404) | **DECOMMISSION CANDIDATE** |
| P17 | **OpenTelemetry (OTLP)** | Observability | ARMA API Hub, FSTS AI Hub | `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT`; `OTEL_EXPORTER_OTLP_ENDPOINT` | **CONFIGURED** |
| P18 | **PostgreSQL + Redis** | Infra store/queue | ARMA API Hub | `DATABASE_URL`, `QUEUE_URL` (local placeholders in `.env.example`) | **CONFIGURED (local)** |
| P19 | **Law Shield (partner)** | Partner | arma-partner-api-sandbox, API Hub contracts | `law-shield/lawshield/arma-integration.js:62` (HMAC-signed envelope + processor token) | **REFERENCE (sandbox)** |
| P20 | **PATCHES (partner)** | Partner | arma-partner-api-sandbox, API Hub contracts | `PATCHES_PARTNER_API_BASE_URL` (default `localhost:4002/api/partner/v1`); kill switches | **REFERENCE (sandbox)** |

**Installed-but-not-live dependencies (required item 4):** `@stripe/stripe-js` (operon-marketing — no call site), `pg` + `drizzle-orm` + `drizzle-kit` (TAYA — schema/config only, `lib/db/src/schema/crm-connector.ts:37`; Convex is the live store), `sharp`/`jimp` (TAYA media derivatives — build-time), and the `stripe`/`paypal`/`authorize_net`/`clover`/`manual_invoice`/`bank_transfer` payment-provider stubs in TAYA (`LIVE_PROVIDERS = new Set(["square"])`).

---

## 4. Duplicate integrations and accounts (required item 5)

| Duplicate | Where | Nature | Disposition |
| --- | --- | --- | --- |
| **Resend** | TAYA (platform key + per-site `resendApiKey` override), young-elevated-sports (own `RESEND_API_KEY`), ARMA API Hub shared receiver (PR #10) | Three independent integration points; the Hub receiver exists to centralise webhook handling but is not yet the sending path | **CONSOLIDATION CANDIDATE** — route sends through a single governed Resend connector; preserve per-site sending domains |
| **OpenAI** | TAYA `convex/ai.ts` (direct) vs FSTS AI Hub model gateway | Direct provider call bypasses the governed gateway — a policy violation per AI Hub (`services/model-gateway/src/index.ts:15`) | **MIGRATION CANDIDATE** — route TAYA AI calls through AI Hub gateway (AI Hub owns AI cost) |
| **Stripe** | operon-marketing dep + TAYA stub | Overlaps Square for payments; neither is live server-side | **REVIEW** — remove unused dep or approve as future provider |
| **Reviews providers** | Google Maps, Facebook Graph, Yelp all in TAYA `convex/reviews.ts` | Three providers for one feature, all mock-gated | **CONSOLIDATION CANDIDATE** — one reviews connector |
| **Analytics** | GA4 + PostHog both in operon-marketing | Overlapping marketing analytics | **REVIEW** — keep one or justify both |
| **OPERON CRM polling** | TAYA `crm-inbound-sync` every 30 min | Polling cadence is a metered-request waste candidate | **OPTIMIZATION** — event-driven or longer interval |

---

## 5. Migration eligibility (required items 6, 7)

**Eligible for governed API Hub migration (direct → Hub connector):**

| Provider | Why eligible | Risk |
| --- | --- | --- |
| Resend | Shared connector already modelled in Hub (PR #10 receiver); per-site key isolation preserved | Low |
| OPERON CRM API | Internal FSTS API; shared connector candidate; polling waste removable | Low–Medium |
| Google Maps / Facebook Graph / Yelp | Read-only, mock-gated, single feature | Low |
| OpenAI (from TAYA) | AI Hub gateway already exists and is the correct owner | Medium (AI cost boundary) |
| Slack webhook / GitHub API | Internal tooling; could move to Hub notification connector | Low |

**Must remain direct (do not migrate in this phase):**

| Provider | Why it stays direct |
| --- | --- |
| Square | PCI/payment credential handling, per-site AES-256-GCM encrypted credentials, HMAC webhook verification, event_id idempotency — moving payment rails is high-risk and out of scope |
| Clerk | Identity provider tied to TAYA's JWT/Convex auth config; not an API-Hub transport concern |
| Convex / Vercel | Platform infrastructure, not a metered external API |
| Law Shield / PATCHES partner envelopes | Already contract-modelled with HMAC + replay guard + kill switches; they are governed partner integrations, not generic connectors |
| GA4 / PostHog | Marketing-site-only, consent-gated, low value to centralise |

---

## 6. AI provider discovery (required item 8) — coordinate with AI Hub PM

**Owner boundary:** AI Hub owns AI execution/model cost; API Hub owns external API/vendor cost. The two must not double-count.

Findings:
- **TAYA calls OpenAI directly** (`convex/ai.ts:54`) using `OPENAI_API_KEY` / `AI_INTEGRATIONS_OPENAI_*` — this **bypasses** the AI Hub model gateway and is flagged as a policy violation by the gateway itself (`services/model-gateway/src/index.ts:15`: "Direct provider bypass is a policy violation and is detected and reported").
- **FSTS AI Hub** exposes a **provider-neutral** model gateway with an approved-provider registry (`MODEL_GATEWAY_APPROVED_PROVIDERS`, default empty → fail-closed; example `openai, anthropic, google` in tests). It normalises errors across providers and enforces approved provider/model pairs. **No provider SDK is installed in AI Hub** — it is a governance/routing layer, not a live provider caller in accessible source.
- **No Anthropic / Google / Bedrock / Mistral / Cohere / Groq SDK is installed** in any accessible repo; provider names appear only in tests and config examples.
- AI Hub `convex/schema.ts` has `providerPriceVersions`, `aiUsageRecords`, `budgetPolicies` — **no seeded rows** → AI usage and cost are `UNKNOWN`.

**Recommendation (coordinate with AI Hub PM):** treat OpenAI as an AI-Hub-owned provider; migrate TAYA's direct call to the gateway; record AI execution cost in AI Hub, and only reference it from API Hub via the existing `aiExecutionCostReference` cost contract — never re-charge it in the API Hub.

---

## 7. Regulatory source discovery (required items 9, 10, 11, 12) — coordinate with Compliance Core

**Critical finding:** a full-text search of **all 8 accessible repositories** for `openstates`, `OPENSTATES_API_KEY`, `DATA_GOV`, `data.gov`, `NVD_API`, `nvd.nist`, `legiscan`, `eur-lex`/`eurlex`, `regulation.gov`, `federalregister`, `api.congress` returned **zero matches**. **No regulatory data-source integration exists in any accessible repository.**

- **FSTS Compliance Core** is the legal/regulatory authority (per `docs/architecture/PRODUCT-REGISTRATION-ISOLATION.md:85-86`), but its repository (`thefsts/fsts-compliance-core`) is **404**. Only a **vendored handoff** exists in the API Hub at `c7ac04b2d40624bef1742f819a9f7eee43e3d12c`, declaring a `legal-regulatory-change-transport` contract (`contracts/compliance-core/core-handoff/handoff-manifest.json:171-173`) and a `legal-regulatory-governance` concern (`packages/compliance-core-client/src/index.ts:52`). The **source adapters that would call Open States / NVD / DATA.GOV live in Compliance Core and are not visible to this token.**
- **Bundle 2 regulatory keys** (`DATA_GOV_API_KEY`, `NVD_API_KEY`, `OPENSTATES_API_KEY`) are therefore recorded as **UNVERIFIED — not present in any accessible repo**. Their configuration, rotation and ownership cannot be confirmed from here.
- **LegiScan and EUR-Lex** remain **DISABLED pending approval** — and there is no code enabling them in accessible source, so the disabled state is consistent with the directive.
- **Open States API v3** is the approved US-legislative source; **NVD** (NIST) is the approved vulnerability source; **DATA.GOV** is the approved federal open-data key. All three are **free authoritative sources**; the reconciliation below records their lawful-collection and licensing posture (required item 13).

**Regulatory source register (required items 10, 11, 12, 13):**

| Source | Status | Auth | Rate limit / quota | Licensing / commercial use | Lawful collection | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| **Open States API v3** | APPROVED (configured per directive; not found in accessible code) | API key (`OPENSTATES_API_KEY`) | Keyed tier; documented per-request limits | Open data; attribution + terms per Open States | REST GET, keyed, cache-friendly | Compliance Core |
| **NVD (NIST)** | APPROVED (configured per directive; not found in accessible code) | API key (`NVD_API_KEY`) — raises rate limit | Without key ~5 req/30s; with key higher | NIST public data; attribution | REST GET, keyed, batch by CVE | Compliance Core |
| **DATA.GOV** | APPROVED (configured per directive; not found in accessible code) | API key (`DATA_GOV_API_KEY`) | Keyed; per-endpoint limits | US Gov open data; public domain-ish with attribution | REST GET, keyed | Compliance Core |
| **LegiScan** | **DISABLED pending approval** | API key | Paid tiers | Commercial licence required for commercial use | — | Compliance Core |
| **EUR-Lex** | **DISABLED pending approval** | None / API | Fair-use; bulk download | EU reuse terms | — | Compliance Core |

**Recommendation (coordinate with Compliance Core):** Compliance Core owns the regulatory fetch adapters and the Bundle 2 keys. API Hub should only carry the *cost/usage* records for these calls (via `apiUsageRecords`/`apiCostEvents`) once Compliance Core emits them — not the keys themselves. Free tiers mean **$0 marginal cost is plausible but UNVERIFIED**; do not record $0 until Compliance Core confirms no paid tier is in use.

---

## 8. Financial baseline (required item 15) — separated as required

> **No billing evidence exists in any accessible repository.** Every monetary cell is `UNKNOWN`. `UNKNOWN` is never rendered as `0`.

| Category | Value | Basis |
| --- | --- | --- |
| **Verified current monthly spending** | `UNKNOWN` (all 14 systems) | No invoices / dashboards / usage exports in source |
| **Verified current annual spending** | `UNKNOWN` | Same |
| **Unknown spending** | **100% of portfolio** | Every provider, every system |
| **Estimated gross savings** | **Not claimed in dollars** — ranked candidates only (§9) | No baseline to subtract from |
| **Estimated net savings after Hub operating cost** | `UNKNOWN` | Needs gross savings + Hub operating cost |
| **Subscription commitments (annual/contract)** | `UNKNOWN` | No contracts in source |
| **Seat-based costs** | `UNKNOWN` | No seat counts in source |
| **Metered API usage** | `UNKNOWN` | No usage exports |
| **Metered AI usage** | `UNKNOWN` | AI Hub owns AI cost; no `aiUsageRecords` rows |
| **API Hub operating cost** | `UNKNOWN` | Convex/Vercel/Postgres/Redis plans not evidenced |

**Verified billing-evidence requirements for REGIVANTA (required item 15).** For REGIVANTA to own profitability/allocation/budgets, it needs, per provider per tenant: (1) provider invoice or billing export (monthly + annual); (2) usage export mapped to `apiUsageRecords` (quantity, unit, timestamp, tenant, correlation id); (3) price version (`vendorPriceVersions`) effective at usage time; (4) subscription/seat commitment terms; (5) reconciliation receipt (`costExportReceipts`, `costReconciliations`) tying Hub `apiCostEvents` to the provider invoice; (6) the `costAttributionProvided` / `costExported` REGIVANTA events already defined in `packages/contracts/src/regivanta.ts`. Until (1)–(6) exist, REGIVANTA cost references are `UNKNOWN` and no allocation is authoritative.

---

## 9. Prioritized consolidation and optimization plan (required items 14, 16)

Ranked, evidence-backed candidates. **No dollar figure is claimed** — each carries engineering effort and a risk rating. Low-risk pilots in §9.2 are suitable for **independent QUALIVANTA testing**.

### 9.1 Prioritized plan

| Rank | Opportunity | Evidence | Effort (h) | Risk | Lane |
| --- | --- | --- | --- | --- | --- |
| 1 | Seed `apiVendors` + `vendorPriceVersions` from owner billing data (enables all cost work) | `convex/costVendors.ts:119,164` (mutations exist, no rows) | 8–16 | Low | API Hub |
| 2 | Route TAYA OpenAI calls through AI Hub gateway (remove direct bypass) | `TAYA/convex/ai.ts:54`; gateway policy line 15 | 16–24 | Medium | AI Hub + TAYA |
| 3 | Consolidate Resend to one governed connector (preserve per-site domains) | TAYA `email.ts:76`, YES `lib/email.ts`, Hub PR #10 receiver | 24–40 | Low | API Hub |
| 4 | Replace TAYA 30-min CRM inbound polling with event-driven or longer interval | `crons.ts` `crm-inbound-sync` | 8–16 | Low | TAYA |
| 5 | Consolidate 3 reviews providers into one connector | `convex/reviews.ts:757,797,833` | 16–24 | Low | API Hub |
| 6 | Remove unused `@stripe/stripe-js` dep or approve Stripe | operon-marketing `package.json` (no call site) | 1–2 | Low | operon-marketing |
| 7 | Decommission dead `corsair-tactical` GCS bucket (verify no billing) | `repairCorsairImages.ts` | 2–4 | Low | TAYA |
| 8 | Resolve GA4 vs PostHog overlap in operon-marketing | `analytics.ts:38,42` | 2–4 | Low | operon-marketing |
| 9 | Confirm Bundle 2 regulatory keys + free-tier status with Compliance Core | zero matches in accessible repos | 4–8 | Low | Compliance Core |
| 10 | Add per-tenant cost attribution for shared connectors | `apiCostEvents` schema; REGIVANTA contract | 24–40 | Medium | API Hub + REGIVANTA |

**Total estimated effort (items 1–10): ~105–178 h.** Items 1, 3, 5, 6, 7 are the lowest-risk, highest-leverage starting points.

### 9.2 Low-risk pilots for independent QUALIVANTA testing (required item 16)

These pilots are read-only or reversible, touch no payment rails, and produce verifiable artifacts QUALIVANTA can independently check:

1. **Pilot A — Vendor price seed + reconciliation receipt.** Seed one vendor's price version from an owner-supplied invoice; emit `costExportReceipts`/`costReconciliations`; QUALIVANTA verifies the receipt ties to the invoice. (Depends on item 1.)
2. **Pilot B — Resend connector shadow mode.** Route a non-production Resend send through the Hub connector in shadow mode; QUALIVANTA verifies parity with the direct send and that per-site domains are preserved.
3. **Pilot C — CRM polling reduction.** Lengthen or event-drive `crm-inbound-sync` in dev; QUALIVANTA verifies no missed inbound events and measurable request reduction.
4. **Pilot D — Dead-bucket decommission proof.** Produce evidence the `corsair-tactical` bucket is unbilled/absent; QUALIVANTA verifies.
5. **Pilot E — Unused-dependency removal.** Remove `@stripe/stripe-js`; QUALIVANTA verifies build + no runtime reference.

---

## 10. Repository evidence (required item 3)

Machine-readable in `chat7-repo-evidence.csv`. All SHAs above (§2). Convergence candidate PR #10 head `e9f5cc3f9cc5544d0f8244d77996ee166c3ebd4c` (49 tables, shared Resend receiver, `jobQueue`); `main` `7b07b89` (39 tables). No code was changed by this assignment.

---

## 11. Owner requirements and open decisions

| ID | Owner requirement | Why |
| --- | --- | --- |
| O-01 | **Confirm Safe Sports Network ↔ SafePlay Network ↔ "Sports Network" ↔ `young-elevated-sports`** | Names are not assumed identical |
| O-02 | **Confirm SERVEXA ↔ PortalServexa** registry reconciliation | Registry id not yet reconciled to SERVEXA |
| O-03 | **Supply provider billing data** (invoices / usage exports) for all 14 systems | All financials are `UNKNOWN` without it |
| O-04 | **Confirm Bundle 2 regulatory keys** (`DATA_GOV_API_KEY`, `NVD_API_KEY`, `OPENSTATES_API_KEY`) ownership + rotation in Compliance Core | Not visible to this token |
| O-05 | **Approve LegiScan / EUR-Lex** or keep disabled | Commercial licence / reuse terms |
| O-06 | **Approve migration scope** (Resend, OPERON CRM, reviews, OpenAI) | Requires owner sign-off; no production migration authorized |
| O-07 | **Provide access to the 11 inaccessible repositories** (or confirm they are not FSTS-owned) | Discovery cannot complete without source |
| O-08 | **Confirm AI Hub owns OpenAI cost** and approve TAYA→gateway migration | Cost-ownership boundary |

---

## 12. Product readiness and recommendation

| Dimension | Rating | Note |
| --- | --- | --- |
| Discovery completeness | **PARTIAL** | 3 of 14 systems have full source; 11 have none; 100% of financials `UNKNOWN` |
| Provider inventory | **COMPLETE (for accessible source)** | 20 providers confirmed; inaccessible systems recorded `UNKNOWN` |
| Cost-optimization readiness | **CONDITIONAL GO** | Plan + pilots ready; blocked on owner billing data (O-03) |
| Migration readiness | **NOT READY** | No migration authorized; requires owner approval + Hub connector work |
| Regulatory reconciliation | **BLOCKED** | Compliance Core repo 404; Bundle 2 keys unverified |
| Financial reporting | **HONEST / UNKNOWN** | No value fabricated; `UNKNOWN` never rendered as zero |

**Recommendation: CONDITIONAL GO** for read-only discovery and the §9.2 low-risk pilots; **NO-GO** for any cancellation, paid request, account change, credential change or production migration in this assignment.

---

## 13. Compliance statement

No provider was cancelled. No paid request was made. No account, credential, pricing or contract was changed. No production migration was performed. No secrets, tokens, credential values or customer data are included. All financial values are `UNKNOWN` where unverified and are never rendered as zero. Unknown spending is reported as unknown, not as zero. This deliverable is docs-only on the existing `phase9/chat7-provider-cost-inventory` branch; no new branch, no PR, no merge.
