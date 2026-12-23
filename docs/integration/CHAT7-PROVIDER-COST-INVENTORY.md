# FSTS MASTER PM — CHAT 7
## P0 — Enterprise API, Provider and Cost Inventory

**Repository:** `thefsts/arma-api-hub`
**Git identity:** thefsts / amorebey@gmail.com
**Additional spending authorized:** $0
**Assignment type:** Read-only discovery and inventory assessment
**Evidence cutoff:** repository state as cloned for this chat (see §10 for exact commits)

---

## 0. Executive summary

This assessment inventoried every external API, provider, subscription and integration that could be *verified in accessible source*. Seven of the `thefsts` repositories were reachable and were cloned and read at exact commit SHAs. Six repositories named in the API Hub's own reuse assessment (`arma-system-360`, `arma-lawshield`, `operon-crm`, `fsts-compliance-core`, `qualivanta`, `regivanta`) return 404 and remain inaccessible; they are recorded as dependencies, not guessed. Several of the thirteen systems therefore have **no accessible application source at all**, and their provider footprint is recorded as **UNKNOWN** rather than invented.

Twenty provider/integration entries were confirmed in code (see `provider-registry.csv`). The single most important structural finding is that **provider credentials and outbound calls currently live inside product repositories, not in the API Hub**. TAYA, for example, calls Square, Resend, OpenAI, OPERON CRM, Google Maps, Facebook Graph and Yelp directly from its own Convex deployment, and young-elevated-sports calls Resend directly from its Next.js route handlers. The API Hub already contains the tables, contracts and guardrails to govern these (`apiVendors`, `vendorPriceVersions`, `connectorSubscriptions`, `apiUsageRecords`, `apiCostEvents`, `spendLimits`, `killSwitches`, `productOnboardings`), but **no vendor pricing, subscription or usage rows are seeded in the repository**, so every financial value in this baseline is **UNKNOWN**, never zero.

Because no billing evidence, invoices, provider dashboards or usage exports were available in any repository, **no dollar savings are claimed**. The savings register in §7 is expressed as *ranked, evidence-backed optimization candidates with estimated engineering effort*, and every monetary column is `UNKNOWN` pending owner-supplied billing data.

---

## 1. Method and evidence standard

Discovery followed the API Hub's own reuse-assessment method. Each accessible repository was cloned shallowly at its default branch HEAD and read for: package manifests and provider SDKs; existing API clients and connector implementations; environment variable names and sanitized templates; webhook receivers and integration contracts; scheduled jobs and polling; caching, batching and retry logic; usage/cost-tracking implementations; and architecture decision records.

Every confirmed finding in this report carries a **source file, repository and exact commit**. Where a repository or external account was inaccessible, the dependency is recorded as `UNKNOWN` / `NOT_FOUND_404` and no provider, cost or capability is assumed. No raw keys, tokens, credentials or customer data appear in this report — only environment variable *names* and credential *references*.

**Access status of repositories (verified in this chat):**

| Repository | Commit SHA | Access |
| --- | --- | --- |
| `thefsts/arma-api-hub` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | AVAILABLE |
| `thefsts/fsts-ai-hub` | `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` | AVAILABLE |
| `thefsts/operon-marketing` | `34a2b969dab6f019ebcacaf4ae3ad9a876c025d0` | AVAILABLE |
| `thefsts/TAYA` | `9f86e0168b2601ef631afbffc6205d63831e2ba8` | AVAILABLE |
| `thefsts/TAYA-Website` | `49525e807b5fedd132811c2896d0d15eaef08899` | AVAILABLE |
| `thefsts/young-elevated-sports` | `0601ac8d77d905581211a7693c38c26705bd357c` | AVAILABLE |
| `thefsts/arma-partner-api-sandbox` | `75d98130ba26fa44497573eede0dbd3bf887be15` | AVAILABLE |
| `thefsts/thefsts.github.io` | UNKNOWN | NOT INSPECTED (org site) |
| `thefsts/arma-system-360` | UNKNOWN | NOT_FOUND_404 |
| `thefsts/arma-lawshield` | UNKNOWN | NOT_FOUND_404 |
| `thefsts/operon-crm` | UNKNOWN | NOT_FOUND_404 |
| `thefsts/fsts-compliance-core` | UNKNOWN | NOT_FOUND_404 |
| `thefsts/qualivanta` | UNKNOWN | NOT_FOUND_404 |
| `thefsts/regivanta` | UNKNOWN | NOT_FOUND_404 |

---

## 2. Deliverable 1 — Thirteen-system audit and coverage matrix

The matrix below maps each of the thirteen named systems to its **actual** repository/deployment boundary where one could be confirmed, and records coverage honestly. "Marketing site ≠ application" is enforced: `operon-marketing` is a Vite+React marketing site and is *not* the OPERON CRM application; `TAYA-Website` is the public marketing site and is *not* the TAYA system dashboard (which is `thefsts/TAYA`).

| # | System | Actual repo / boundary (verified) | Coverage | Confirmed providers in accessible source | Key unknowns |
| --- | --- | --- | --- | --- | --- |
| 1 | OPERON CRM | Application repo `operon-crm` = 404. Only `operon-marketing` (marketing site) accessible. OPERON API consumed by TAYA at `api.operoncrm.com/v1`. | PARTIAL (marketing + consumer API only) | Marketing: GA4, PostHog, Stripe JS dep, Resend (listing). Consumer: OPERON CRM API. | Application providers, costs, ownership |
| 2 | ARMA System 360 | Repo `arma-system-360` = 404. Onboarded as first product in API Hub (`productId: arma-system-360`). | GOVERNANCE ONLY | API Hub governed path PRODUCT → API HUB → COMPLIANCE CORE | All external providers |
| 3 | ARMA Cannabis | No repo found. API Hub contracts reference cannabis events (`cannabis.custodyStatusChanged`, `cannabis.regulatedActionRequested`). | CONTRACT ONLY | None confirmed | All providers, repo, ownership |
| 4 | Sports Network | No repo named "sports-network". `young-elevated-sports` (Young & Elevated Sports Performance) is a sports site — candidate mapping **UNCONFIRMED**. | UNCONFIRMED | Candidate: Resend, Vercel, Next.js | Confirm whether this is "Sports Network"; all costs |
| 5 | Euphoric LS | No repo found. | NONE | None confirmed | Everything |
| 6 | TAYA | `thefsts/TAYA` (system, app.fstsclientsystem.com) + `thefsts/TAYA-Website` (marketing). | FULL | Convex, Clerk, Square, Resend, OpenAI, OPERON CRM API, Google Maps Places, Facebook Graph, Yelp, Slack webhook, GitHub API, Vercel, GCS (legacy dead), AES-256-GCM local encryption | Subscription costs, usage, plan tiers |
| 7 | SERVEXA | No repo found. | NONE | None confirmed | Everything |
| 8 | PATCHES | No standalone repo. Partner API in `arma-partner-api-sandbox/patches/`; API Hub contract `patches.compliance-signals.register.json`. | PARTIAL (partner contract) | PATCHES partner API (client id/secret), kill switches | Account ownership, costs, production endpoint |
| 9 | Law Shield | No standalone repo. Partner code in `arma-partner-api-sandbox/law-shield/`; API Hub contract `lawshield.compliance-assurance.register.json`. | PARTIAL (partner contract) | Law Shield gateway (HMAC signed envelopes, processor token, replay guard) | Account ownership, costs, production endpoint |
| 10 | QUALIVANTA | Repo `qualivanta` = 404. Owns independent verification per cost-boundary doc. | NONE | None confirmed | Everything |
| 11 | REGIVANTA | Repo `regivanta` = 404. Owns Cost Guard financial reporting per cost-boundary doc. | NONE | None confirmed | Everything |
| 12 | FSTS AI Hub | `thefsts/fsts-ai-hub` (Convex backend, model gateway, 9 services). | FULL | Convex, OpenAI/Anthropic/Google (provider registry), OTEL, API Hub connector, Compliance Hub connector | Approved-provider list value, costs |
| 13 | FSTS Compliance Core | Repo `fsts-compliance-core` = 404. Vendored conformance fixture pinned to Core main `@ c7ac04b2d40624bef1742f819a9f7eee43e3d12c` in API Hub tests. | CONTRACT ONLY | None (authority reached via API Hub transport) | Everything |
| — | ARMA API Hub (own cost) | `thefsts/arma-api-hub`, dev deployment `merry-mockingbird-631`. | FULL | Convex, PostgreSQL, Redis, OTEL, Compliance Core client | Hosting provider, plan, costs |

**Coverage summary:** 3 systems fully covered (TAYA, AI Hub, API Hub); 3 partially covered (OPERON CRM, PATCHES, Law Shield); 2 contract-only (ARMA Cannabis, Compliance Core); 1 governance-only (ARMA System 360); 1 unconfirmed mapping (Sports Network); 3 with no accessible source (Euphoric LS, SERVEXA, QUALIVANTA, REGIVANTA — four actually, plus the inaccessible application repos). **Seven of thirteen systems have no accessible application source**, which is the single largest evidence gap and is recorded as an owner-action in §9.

---

## 3. Deliverable 2 — Master external provider inventory

Twenty provider/integration entries were confirmed. The full field-by-field registry (all Task 002 fields) is in `provider-registry.csv`. Summary below; **all monetary fields are UNKNOWN** because no billing evidence exists in any repository.

| ID | Provider | Category | Systems | Auth | Credential ref names | Centralization |
| --- | --- | --- | --- | --- | --- | --- |
| P01 | Resend | Email/notifications | TAYA, YES, OPERON (listing) | API key | `RESEND_API_KEY`, per-site `resendApiKey` | Shared connector, separate accounts |
| P02 | Square | Payments | TAYA, OPERON (listing) | Bearer + HMAC webhook | `SQUARE_ACCESS_TOKEN`, `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_LOCATION_ID`, sandbox vars | Shared connector, separate accounts |
| P03 | Stripe | Payments | OPERON (dep/listing), TAYA (stub) | Publishable key | none found | Consolidation review (overlap w/ Square) |
| P04 | Convex | Backend/DB/storage | TAYA, AI Hub, API Hub | Deploy key | `CONVEX_DEPLOY_KEY`, `CONVEX_URL`, `CONVEX_SITE_URL`, `CONVEX_DEPLOYMENT` | Shared approved platform |
| P05 | Clerk | Identity/auth | TAYA | Secret + JWT issuer | `CLERK_SECRET_KEY`, `CLERK_JWT_ISSUER_DOMAIN`, `VITE_CLERK_PUBLISHABLE_KEY` | Shared approved platform |
| P06 | Vercel | Hosting | TAYA, TAYA-Website, YES | Deploy token | `VERCEL_TOKEN` (SAML-locked) | Shared approved platform |
| P07 | OpenAI | AI/model | TAYA, AI Hub | API key | `OPENAI_API_KEY`, `AI_INTEGRATIONS_OPENAI_*`, `MODEL_GATEWAY_APPROVED_PROVIDERS` | Coordinate with AI Hub PM |
| P08 | OPERON CRM API | Internal CRM API | TAYA | API key | `CRM_ENCRYPTION_KEY`, crmConnections | Ready for governed onboarding |
| P09 | Google Maps Places | Mapping/reviews | TAYA | API key (query) | `reviewSources.apiKey` | Shared connector, separate accounts |
| P10 | Facebook Graph | Reviews/social | TAYA | Token | `reviewSources` config | Shared connector, separate accounts |
| P11 | Yelp Fusion | Reviews/data | TAYA | Bearer | `reviewSources.apiKey` | Shared connector, separate accounts |
| P12 | Slack webhook | Notifications/tooling | TAYA scripts | Webhook URL | `SLACK_WEBHOOK_URL` | Remain product-local |
| P13 | GitHub API | DevOps | TAYA scripts | PAT | `GITHUB_PERSONAL_ACCESS_TOKEN` | Remain product-local |
| P14 | Google Analytics (GA4) | Analytics | OPERON marketing | Measurement ID | `VITE_GA_MEASUREMENT_ID` | Remain product-local |
| P15 | PostHog | Analytics | OPERON marketing | Project key | `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Remain product-local; review GA overlap |
| P16 | Google Cloud Storage | Cloud storage | TAYA (legacy) | UNKNOWN | UNKNOWN | Decommission candidate |
| P17 | OpenTelemetry (OTLP) | Observability | API Hub, AI Hub | OTLP exporter | `API_HUB_OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT` | Shared connector |
| P18 | PostgreSQL + Redis | DB/queue | API Hub | Connection string | `DATABASE_URL`, `QUEUE_URL` | Shared approved platform |
| P19 | Law Shield (partner) | Partner integration | Sandbox, API Hub contracts | HMAC + token | `ARMA_TO_LAW_SHIELD_HMAC_SECRET`, `LAW_SHIELD_*` | Ready for governed onboarding |
| P20 | PATCHES (partner) | Partner integration | Sandbox, API Hub contracts | Client id/secret | `PATCHES_PARTNER_CLIENT_ID`, `PATCHES_PARTNER_SECRET` | Ready for governed onboarding |

**Notes on non-integrations.** `young-elevated-sports` references Output Sports, Valor, VertiMax and Vertec in `lib/content/technology.ts` — these are *content references to athlete technology*, not API integrations, and are excluded. `sharp`, `jimp`, `opentype.js` are local build/image libraries, not external providers.

---

## 4. Deliverable 3 — Provider-to-product integration matrix

Rows are providers; columns are the thirteen systems plus API Hub. `●` = confirmed in code, `○` = marketing listing / stub / candidate only, blank = not evidenced.

| Provider | OPERON CRM | ARMA 360 | Cannabis | Sports Net | Euphoric | TAYA | SERVEXA | PATCHES | Law Shield | QUALIVANTA | REGIVANTA | AI Hub | Compliance Core | API Hub |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Resend | ○ | | | ●* | | ● | | | | | | | | |
| Square | ○ | | | | | ● | | | | | | | | |
| Stripe | ○ | | | | | ○ | | | | | | | | |
| Convex | | | | | | ● | | | | | | ● | | ● |
| Clerk | | | | | | ● | | | | | | | | |
| Vercel | | | | ●* | | ● | | | | | | | | |
| OpenAI | | | | | | ● | | | | | | ● | | |
| OPERON CRM API | | | | | | ● | | | | | | | | |
| Google Maps Places | | | | | | ● | | | | | | | | |
| Facebook Graph | | | | | | ● | | | | | | | | |
| Yelp Fusion | | | | | | ● | | | | | | | | |
| Slack webhook | | | | | | ● | | | | | | | | |
| GitHub API | | | | | | ● | | | | | | | | |
| Google Analytics | ○ | | | | | | | | | | | | | |
| PostHog | ○ | | | | | | | | | | | | | |
| Google Cloud Storage | | | | | | ● (dead) | | | | | | | | |
| OTEL (OTLP) | | | | | | | | | | | | ● | | ● |
| PostgreSQL + Redis | | | | | | | | | | | | | | ● |
| Law Shield | | | | | | | | | ● | | | | | ● |
| PATCHES | | | | | | | | ● | | | | | | ● |

`*` = candidate mapping to `young-elevated-sports` is UNCONFIRMED.

---

## 5. Deliverable 4 — Subscription and billing inventory

**No subscription, invoice, plan tier, renewal date or usage export is present in any accessible repository.** The API Hub's `connectorSubscriptions`, `apiVendors`, `vendorPriceVersions` and `apiUsageRecords` tables exist but are **empty of seed data** in the repository (they are populated only at runtime in the Convex deployment, which is not readable from source). The AI Hub's `providerPriceVersions` table likewise has no seeded prices in the repo (only test fixtures).

| Provider | Subscription owner | Plan/tier | Renewal date | Contractual restriction | Billing evidence |
| --- | --- | --- | --- | --- | --- |
| Resend | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Square | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Stripe | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Convex | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Clerk | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Vercel | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| OpenAI | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Google Maps / Facebook / Yelp | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| GCS (legacy) | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |

**Action required from owners:** supply current provider invoices / billing exports / plan screenshots so the baseline can move from UNKNOWN to verified. This is the gating dependency for any quantified savings.

---

## 6. Deliverable 5 — Monthly and annual spending baseline

Because no financial evidence exists in source, the baseline is expressed strictly as categories, with every amount `UNKNOWN`. Per the standing rule, unknown financial values are recorded as **UNKNOWN, never zero**.

| Category | Verified current spend | Confirmed avoidable spend | Estimated savings | Unverified opportunity | One-time implementation cost |
| --- | --- | --- | --- | --- | --- |
| Email (Resend) | UNKNOWN | UNKNOWN | UNKNOWN | Shared connector + per-tenant accounts; dedupe platform fallback | UNKNOWN |
| Payments (Square/Stripe) | UNKNOWN | UNKNOWN | UNKNOWN | Resolve Stripe/Square overlap | UNKNOWN |
| Backend/DB/storage (Convex) | UNKNOWN | UNKNOWN | UNKNOWN | Legacy GCS decommission; storage lifecycle | UNKNOWN |
| Identity (Clerk) | UNKNOWN | UNKNOWN | UNKNOWN | Single IdP evaluation | UNKNOWN |
| Hosting (Vercel) | UNKNOWN | UNKNOWN | UNKNOWN | Project consolidation review | UNKNOWN |
| AI (OpenAI via AI Hub) | UNKNOWN | UNKNOWN | UNKNOWN | Route TAYA direct calls through AI Hub gateway | UNKNOWN |
| CRM API (OPERON) | UNKNOWN | UNKNOWN | UNKNOWN | Reduce 30-min polling | UNKNOWN |
| Reviews (Google/Facebook/Yelp) | UNKNOWN | UNKNOWN | UNKNOWN | Mock-by-default already limits calls | UNKNOWN |
| Observability (OTEL) | UNKNOWN | UNKNOWN | UNKNOWN | Single backend | UNKNOWN |
| **Total** | **UNKNOWN** | **UNKNOWN** | **UNKNOWN** | — | **UNKNOWN** |

**Net savings after Hub operating costs and migration expenses:** cannot be computed until (a) owner billing data is supplied and (b) API Hub operating cost is supplied. No savings are claimed as realized.

---

## 7. Deliverable 6 — Duplicate-provider and waste register

Waste findings are **code-evidenced** (the pattern exists in source) but their **dollar impact is UNKNOWN** because usage/billing data is absent. Each finding names the exact file.

| ID | Finding | Type | Evidence (repo / file) | Measurable evidence | Priority |
| --- | --- | --- | --- | --- | --- |
| W01 | TAYA calls OpenAI directly (`convex/ai.ts`) instead of through the AI Hub model gateway, bypassing approved-provider routing and cost attribution. | Duplicate/unmanaged AI spend | `TAYA/convex/ai.ts` (`getAIConfig`, `OPENAI_BASE_URL`) | Direct `fetch` to configured OpenAI base URL | HIGH |
| W02 | TAYA polls OPERON CRM inbound every 30 minutes (`crm-inbound-sync` cron) across all sites; no batching/backoff evidence. | Excessive polling | `TAYA/convex/crons.ts` (minutes: 30), `TAYA/convex/crm.ts` (`pollAllSitesInbound`) | Cron cadence + per-site loop | HIGH |
| W03 | TAYA lifecycle clock runs every 5 minutes plus a redundant daily archive run; tick is idempotent but still executes. | Duplicate scheduled work | `TAYA/convex/crons.ts` (`lifecycleClock` 5 min + `daily-lifecycle-archive`) | Two crons driving `lifecycle.tick` | MEDIUM |
| W04 | TAYA hourly health checks + daily health scans both issue outbound HTTP `fetch`/`HEAD` per active site. | Duplicate outbound requests | `TAYA/convex/health.ts`, `TAYA/convex/healthScans.ts`, `crons.ts` | Two independent probes | MEDIUM |
| W05 | TAYA payment-email retry sweep every 10 minutes up to 5 attempts; retries are billable email sends. | Billable retries | `TAYA/convex/crons.ts` (`payment-email-retry`), `squareOrders.retryFailedPaymentEmails` | Retry cap 5, 10-min interval | MEDIUM |
| W06 | TAYA Square catalog sync creates categories/objects with timestamp+random idempotency keys (non-deterministic), risking duplicate catalog objects on retry. | Missing idempotency | `TAYA/convex/square.ts` (`fsts-cat-${Date.now()}-${Math.random()}`) | Non-deterministic idempotency key | MEDIUM |
| W07 | Legacy Google Cloud Storage bucket `corsair-tactical` is documented offline/404 but still referenced in seed/migrations. | Unused subscription/asset | `TAYA/convex/migrations/repairCorsairImages.ts`, `TAYA/docs/TAYA_CLIENT_CMS_FINAL_CERTIFICATION.md` | 18 dead URLs documented | MEDIUM (verify billing) |
| W08 | TAYA review providers (Google/Facebook/Yelp) are mock-by-default unless `REVIEWS_MOCK_DATA=false`; production behaviour and quota usage unconfirmed. | Unused/uncertain integration | `TAYA/convex/reviews.ts` | Guard flag in all three fetchers | LOW |
| W09 | OPERON marketing loads both GA4 and PostHog for the same events (dual analytics). | Duplicate analytics | `operon-marketing/src/lib/analytics.ts` (`track` fires both) | Single `track()` fans out to two vendors | LOW |
| W10 | young-elevated-sports rate limiter is in-memory per serverless instance (no distributed limiter); abuse protection relies on Vercel WAF. | Abuse/waste risk | `young-elevated-sports/lib/rate-limit.ts` | Documented non-distributed | LOW |
| W11 | API Hub cost tables (`apiVendors`, `apiUsageRecords`, `apiCostEvents`, `connectorSubscriptions`) exist but no seeded vendor pricing/usage in repo — cost tracking is not yet populated. | Missing cost tracking | `arma-api-hub/convex/schema.ts`, `costVendors.ts` | Tables present, no seed | HIGH (enables all savings measurement) |
| W12 | TAYA has no evidence of response caching for review/CRM reads; repeated identical fetches possible. | Safe caching opportunity | `TAYA/convex/reviews.ts`, `crm.ts` | No cache layer in fetchers | MEDIUM |

**Safe caching/batching opportunities (not implemented):** cache review-provider responses (low change frequency); batch CRM inbound pulls with per-org cursor and conditional requests; deduplicate health probes into one scheduler; deterministic idempotency keys for Square catalog sync. **Do not implement during this inventory phase.**

---

## 8. Deliverable 7 — Ranked savings opportunities (monthly/annual)

Ranking is by *verified evidence strength × reuse breadth × migration risk*, since dollar amounts are UNKNOWN. No annualized figures are claimed.

| Rank | Opportunity | Systems | Verified evidence | Est. effort | Risk | Monthly savings | Annual savings |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Route TAYA OpenAI calls through AI Hub model gateway (single approved-provider cost attribution) | TAYA, AI Hub | `TAYA/convex/ai.ts` bypass | 16–24 h | Medium | UNKNOWN | UNKNOWN |
| 2 | Populate API Hub vendor/price/usage tables so savings become measurable | All | empty cost tables | 12–20 h | Low | UNKNOWN (enabler) | UNKNOWN |
| 3 | Reduce TAYA OPERON CRM polling (30 min → event/webhook or longer interval + batching) | TAYA, OPERON | `crons.ts`, `crm.ts` | 12–20 h | Medium | UNKNOWN | UNKNOWN |
| 4 | Consolidate Resend to shared connector with per-tenant accounts (no limit circumvention) | TAYA, YES, OPERON | `email.ts` both repos | 10–16 h | Low | UNKNOWN | UNKNOWN |
| 5 | Deterministic Square idempotency keys + dedupe retries | TAYA | `square.ts` | 4–8 h | Low | UNKNOWN | UNKNOWN |
| 6 | Decommission legacy GCS bucket after confirming zero active billing | TAYA | `repairCorsairImages.ts` | 2–4 h | Low | UNKNOWN | UNKNOWN |
| 7 | Deduplicate health probes; collapse lifecycle crons | TAYA | `crons.ts`, `health*.ts` | 4–8 h | Low | UNKNOWN | UNKNOWN |
| 8 | Resolve Stripe vs Square payments overlap | OPERON, TAYA | `package.json`, `index.ts` | 4–8 h | Low | UNKNOWN | UNKNOWN |
| 9 | Review GA4 + PostHog dual analytics | OPERON marketing | `analytics.ts` | 2–4 h | Low | UNKNOWN | UNKNOWN |
| 10 | Single observability backend (OTEL) across API Hub + AI Hub | API Hub, AI Hub | `.env.example` | 4–8 h | Low | UNKNOWN | UNKNOWN |

---

## 9. Deliverable 8 — API Hub onboarding roadmap

Classification per Task 006. The API Hub already models systems, services, external integrations, vendors, price versions, subscriptions, usage/cost events, budgets, kill switches and product onboarding; nothing here requires rebuilding the Hub.

| Integration | Classification | Rationale | Evidence |
| --- | --- | --- | --- |
| ARMA System 360 → Compliance Core | **Already governed by API Hub** | Onboarded ACTIVE; governed path PRODUCT → API HUB → CORE | `arma-api-hub/tests/integration/arma-product-onboarding.test.ts`, `convex/productOnboardings.ts` |
| Law Shield partner | **Ready for governed onboarding** | Contract + HMAC + replay guard already modeled | `contracts/products/lawshield.compliance-assurance.register.json`, sandbox `law-shield/` |
| PATCHES partner | **Ready for governed onboarding** | Contract + client credentials + kill switches modeled | `contracts/products/patches.compliance-signals.register.json`, sandbox `patches/` |
| OPERON CRM API (TAYA consumer) | **Ready for governed onboarding** | Internal API, encrypted creds, clear endpoints | `TAYA/convex/lib/crmProviders.ts` |
| Resend (TAYA, YES) | **Requires adapter or contract alignment** | Per-tenant accounts must be preserved; needs shared connector contract | `TAYA/convex/email.ts`, `young-elevated-sports/lib/email.ts` |
| Square (TAYA) | **Requires adapter or contract alignment** | Per-site credentials + webhook HMAC + idempotency to align | `TAYA/lib/payment-connectors/src/square.ts` |
| OpenAI (TAYA) | **Requires provider or owner approval** | Must coordinate with AI Hub PM; AI cost is AI Hub authority | `TAYA/convex/ai.ts`, `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md` |
| Google Maps / Facebook / Yelp (TAYA) | **Requires adapter or contract alignment** | Review fetchers; caching opportunity | `TAYA/convex/reviews.ts` |
| GA4 / PostHog (OPERON marketing) | **Should remain product-local** | Marketing analytics, not control-plane integration | `operon-marketing/src/lib/analytics.ts` |
| Slack webhook / GitHub API (TAYA scripts) | **Should remain product-local** | Internal tooling | `TAYA/scripts/src/sync-github.ts` |
| ARMA Cannabis, Compliance Core direct, QUALIVANTA, REGIVANTA, Euphoric LS, SERVEXA | **Blocked or unconfirmed** | No accessible repository | REUSE-ASSESSMENT 404 list |

**Prioritization:** (1) measure first — populate API Hub vendor/usage tables; (2) onboard the two partner integrations and OPERON CRM API (lowest risk, already contract-modeled); (3) align Resend and Square adapters preserving per-tenant accounts; (4) coordinate OpenAI with AI Hub PM; (5) leave marketing analytics and internal tooling product-local. Preserve existing approved APIs/bridges; do not route internal operations through the Hub unnecessarily.

---

## 10. Deliverable 9 — Missing configuration and owner-action register

| ID | Missing item | Owner | Blocking what | Action |
| --- | --- | --- | --- | --- |
| A01 | Six repos 404 (`arma-system-360`, `arma-lawshield`, `operon-crm`, `fsts-compliance-core`, `qualivanta`, `regivanta`) | FSTS PM / repo owners | Coverage of 7 systems | Grant read access or provide source |
| A02 | Provider billing/invoices/usage exports for every provider | System owners | Entire financial baseline | Supply billing exports |
| A03 | API Hub operating cost (Convex plan, Postgres/Redis host, hosting) | API Hub PM | Net savings calculation | Supply cost data |
| A04 | Confirm whether `young-elevated-sports` = "Sports Network" | PM | System mapping | Confirm or correct |
| A05 | Approved-provider list value (`MODEL_GATEWAY_APPROVED_PROVIDERS`) | AI Hub PM | AI provider scope | Supply approved list |
| A06 | Stripe server-side integration status | OPERON PM | Payments overlap | Confirm live vs dependency-only |
| A07 | GCS legacy bucket billing status | TAYA owner | Decommission decision | Confirm zero active billing |
| A08 | Production endpoints for Law Shield / PATCHES partners | Partner owners | Onboarding | Supply endpoints + ownership |
| A09 | Renewal dates / contractual restrictions for all providers | Owners | Consolidation decisions | Supply contract metadata |
| A10 | Seed API Hub `apiVendors`/`vendorPriceVersions`/`connectorSubscriptions` | API Hub PM | Measurable cost guard | Approve scoped phase |

---

## 11. Deliverable 10 — Repository references and exact commit evidence

| Repository | Commit | Key files cited |
| --- | --- | --- |
| `thefsts/arma-api-hub` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | `convex/schema.ts`, `convex/costVendors.ts`, `convex/connectors.ts`, `convex/productOnboardings.ts`, `convex/systems.ts`, `convex/externalIntegrations.ts`, `.env.example`, `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`, `docs/planning/REUSE-ASSESSMENT.md`, `docs/planning/PHASE-0-CORRECTION-REPORT.md`, `tests/integration/arma-product-onboarding.test.ts`, `contracts/products/*.json` |
| `thefsts/fsts-ai-hub` | `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` | `services/model-gateway/src/index.ts`, `packages/config/src/index.ts`, `convex/schema.ts`, `.env.example` |
| `thefsts/operon-marketing` | `34a2b969dab6f019ebcacaf4ae3ad9a876c025d0` | `src/lib/analytics.ts`, `src/main.tsx`, `src/pages/IntegrationsPage.tsx`, `package.json`, `.env.example` |
| `thefsts/TAYA` | `9f86e0168b2601ef631afbffc6205d63831e2ba8` | `convex/email.ts`, `convex/ai.ts`, `convex/square.ts`, `convex/squareOrders.ts`, `convex/paymentConnectors.ts`, `convex/crons.ts`, `convex/crm.ts`, `convex/lib/crmProviders.ts`, `convex/reviews.ts`, `convex/auth.config.ts`, `lib/payment-connectors/src/square.ts`, `lib/payment-connectors/src/index.ts`, `scripts/src/sync-github.ts`, `vercel.json`, `docs/PAYMENT_FLOW_AUDIT.md`, `.agents/memory/MEMORY.md` |
| `thefsts/TAYA-Website` | `49525e807b5fedd132811c2896d0d15eaef08899` | `vercel.json`, `README.md` |
| `thefsts/young-elevated-sports` | `0601ac8d77d905581211a7693c38c26705bd357c` | `lib/email.ts`, `lib/rate-limit.ts`, `package.json`, `.env.example`, `docs/resend-setup.md`, `docs/vercel-deployment.md`, `docs/architecture.md`, `docs/cookie-inventory.md` |
| `thefsts/arma-partner-api-sandbox` | `75d98130ba26fa44497573eede0dbd3bf887be15` | `.env.example`, `law-shield/`, `patches/`, `docs/STOP-POINT-*.md` |

Supporting machine-readable artifacts: `repo-evidence.csv`, `provider-registry.csv`, `provider-integration-matrix.csv`.

---

## 12. Deliverable 11 — Recommended next implementation tasks (scoped, awaiting PM approval)

1. **T-001 Cost-guard seeding** — Populate API Hub `apiVendors`, `vendorPriceVersions`, `connectorSubscriptions` from owner-supplied billing data. (Enables every downstream measurement.)
2. **T-002 Onboard partner integrations** — Register Law Shield and PATCHES as governed external integrations using existing contracts.
3. **T-003 Onboard OPERON CRM API** — Register TAYA's OPERON CRM consumer as a governed connector with encrypted credential reference.
4. **T-004 Resend shared connector** — Design shared connector preserving per-tenant/per-site accounts (no limit circumvention).
5. **T-005 Square adapter alignment** — Align TAYA Square webhook/idempotency with Hub contract; fix non-deterministic idempotency keys.
6. **T-006 OpenAI via AI Hub** — Coordinate with AI Hub PM to route TAYA AI calls through the model gateway.
7. **T-007 Polling reduction** — Reduce TAYA CRM polling and dedupe health/lifecycle crons.
8. **T-008 Legacy GCS decommission** — Confirm zero billing, then remove dead references.
9. **T-009 REGIVANTA handoff** — Export normalized cost records (API Hub + AI Hub) with shared identifiers; no duplicate authoritative charges.

---

## 13. Deliverable 12 — Estimated engineering hours

| Task | Estimate (hours) | Notes |
| --- | --- | --- |
| T-001 Cost-guard seeding | 12–20 | Depends on owner billing data |
| T-002 Partner onboarding | 8–16 | Contracts already exist |
| T-003 OPERON CRM connector | 10–16 | Internal API |
| T-004 Resend shared connector | 10–16 | Preserve tenant accounts |
| T-005 Square adapter alignment | 8–14 | Includes idempotency fix |
| T-006 OpenAI via AI Hub | 16–24 | Cross-PM coordination |
| T-007 Polling/cron reduction | 12–20 | CRM + health + lifecycle |
| T-008 GCS decommission | 2–4 | After billing confirmation |
| T-009 REGIVANTA handoff | 8–16 | Uses existing cost contracts |
| **Total (indicative)** | **86–146 h** | Excludes work in inaccessible repos |

---

## 14. REGIVANTA Cost Guard coordination (Task 007)

The authoritative boundary is preserved exactly as documented in `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`:

- **API Hub** owns external API, connector, webhook, retry and vendor cost events (`apiCostEvents`, `apiUsageRecords`, `vendorPriceVersions`).
- **AI Hub** owns AI execution and model cost (`aiUsageRecords`, `providerPriceVersions`).
- **REGIVANTA** owns financial reporting, allocation, budgets and profitability — it aggregates referenced cost and must not re-price a vendor call.
- **QUALIVANTA** owns independent verification.
- **Compliance Core** owns compliance decisions.

This inventory creates **no duplicate authoritative charges and no competing finance system**. It prepares the provider inventory and cost baseline for REGIVANTA by supplying provider identity, categories, systems and credential references — with all monetary values explicitly `UNKNOWN` until owner billing evidence is supplied. The shared-identifier seam (correlation id, causation id, idempotency key, cost-event id, source system, tenant, contract version) remains the join key, and REGIVANTA counts a charge once per cost-event id.

---

## 15. Standing restrictions — compliance statement

This assignment was executed as **read-only discovery**. No raw API keys, tokens, credentials or customer data were written to reports (only env var names and credential references). No live provider activation or unauthorized API requests were made. No account cancellation, migration or subscription changes occurred. No direct database access to another system was performed. No new hosted sandbox, database or deployment was created. Convergence PR #10 was not modified. No branch was created, merged or deleted; no production deployment occurred. **$0 additional spending was incurred.** No deployment was required; the existing development deployment `merry-mockingbird-631` was referenced only as documented evidence.

**Stop condition:** This complete inventory and recommendations are returned to the API Hub PM. No provider migration or implementation has begun. Implementation awaits PM review of the evidence and approval of a scoped next phase.
