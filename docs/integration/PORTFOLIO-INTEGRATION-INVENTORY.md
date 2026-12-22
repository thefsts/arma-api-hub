# FSTS Portfolio — Governed Integration Inventory & Revised Readiness Matrix

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 3 (portfolio mapping and Resend integration handoff)
**PM tracker:** Issue #11
**Status:** Inventory and readiness matrix for PM review. **No product is
activated, no manifest is created, no interface is approved, and no deployment
is made.**

This document is the **revised readiness matrix** and the **product-by-product
governed integration inventory** for the 13 systems in the master directive. It
supersedes the 9-row matrix in
`docs/integration/ECOSYSTEM-INTEGRATION-MATRIX.md` (Chat 2, PR #8) for portfolio
scope only; the Chat 2 file is left intact. Every field below is either
**confirmed** from an artifact already in this repository or explicitly marked
**unconfirmed** / **projection only**. Nothing is invented.

---

## 1. Scope and how the 13 systems were derived

The master directive names **13 systems**. That set is the union of the
authoritative artifacts already in this repository:

- the **5 reference adapters** (`contracts/governed-product/reference-adapters/`):
  ARMA System 360, PATCHES, Law Shield, QUALIVANTA, REGIVANTA;
- the **6 future-product projections** (`docs/design/phase9-integration-factory/06-FUTURE-PRODUCTS.md`):
  Operon CRM, SafePlay Network, PortalServexa, PlayRaise, ARMA Cannabis/ACSL,
  Euphoric LS;
- the **2 platform authorities**: FSTS Compliance Core, FSTS AI Hub.

`5 + 6 + 2 = 13`. **TAYA is intentionally excluded** — `06-FUTURE-PRODUCTS.md`
records TAYA as intentionally excluded and it must not be introduced unless the
PM changes scope.

> **Access constraint (recorded honestly).** Only `thefsts/arma-api-hub` is
> reachable with the delivery token. `FSTS-COMPLIANCE-CORE`, `fsts-ai-hub`,
> `qualivanta`, `regivanta`, `thefsts-arma-system-360-platform`, `PATCHES`,
> `lawshield`, `operon-crm` and `TAYA` are out of scope and could not be
> inspected. Statements about them are derived only from artifacts already
> vendored or documented inside `arma-api-hub`.

---

## 2. Revised readiness matrix (13 systems)

Legend — **Readiness**: `ADAPTER_READY` (validated manifest + adapter exists,
not activated) · `BLOCKED` (external confirmation required) · `PROJECTION`
(design projection only, no manifest) · `EXCLUDED` (intentionally out of
scope). **Env**: what the manifest declares vs the one approved non-production
environment (`DEVELOPMENT`, Convex deployment `merry-mockingbird-631`).

| # | System | Repository (source) | Environment (declared) | Product identifier | Service principal | Scope | Operation | Credential reference | Owner | Readiness |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | FSTS Compliance Core | `thefsts/FSTS-COMPLIANCE-CORE` (out of scope; vendored `contracts/compliance-core/core-handoff`) | Not confirmed (adapter: contract `1.0.0` / api `v1`) | `FSTS Compliance Core` (authority; no product manifest) | Convex service functions (6), no confirmed HTTP URL | `compliance.read`, `compliance.write`, `verification.submit`, `evidence.metadata.write`, `telemetry.write` | 26 declared (19 routable / 7 unroutable) | Required; resolution contract unconfirmed | Core owner — **unconfirmed** | **BLOCKED** |
| 2 | FSTS AI Hub | `thefsts/fsts-ai-hub` (out of scope; main `3fe0944`) | Not confirmed | `FSTS AI Hub` (no manifest) | None (existing AI Hub connector `POST /v1/operations`) | None confirmed (cost reference only) | None confirmed | None | AI Hub PM — **unconfirmed** | **BLOCKED** |
| 3 | ARMA System 360 | `thefsts-arma-system-360-platform` (out of scope) | `PREVIEW`, `PRODUCTION` (**DEVELOPMENT omitted**) | `arma-system-360` | `svc-arma-system-360` | `evidence.metadata.write`, `verification.submit`, `compliance.read`, `telemetry.write`, `compliance.write` | `evidence.record`, `observation.record`, `verification.execution.submit`, `verification.result.record`, `readiness.snapshot.get` | `hub-keyid`, required, `secretMaterial: false`, `ROTATE_ON_SCHEDULE` | `ARMA Platform` / `arma-platform@fsts.invalid` / `platform` | **ADAPTER_READY** |
| 4 | PATCHES | `thefsts/PATCHES` (out of scope) | `PRODUCTION` (**DEVELOPMENT omitted**) | `patches` | `svc-patches-compliance-signals` | `evidence.metadata.write`, `telemetry.write`, `compliance.write` | `evidence.record`, `observation.record` | `hub-keyid`, required, `secretMaterial: false`, `ROTATE_ON_COMPROMISE` | `PATCHES Compliance` / `compliance-owner@patches.invalid` / `product-compliance` | **ADAPTER_READY** |
| 5 | Law Shield (ARMA LawShield) | `thefsts/lawshield` (out of scope) | `PRODUCTION` (**DEVELOPMENT omitted**) | `arma-law-shield` | `svc-lawshield-compliance-assurance` | `evidence.metadata.write`, `compliance.read`, `telemetry.write` | `evidence.record`, `evidence.get` | `hub-keyid`, required, `secretMaterial: false`, `ROTATE_ON_SCHEDULE` | `Law Shield Assurance` / `legal-assurance@lawshield.invalid` / `legal-assurance` | **ADAPTER_READY** |
| 6 | QUALIVANTA | `thefsts/qualivanta` (out of scope; main `901825c`) | `PREVIEW`, `PRODUCTION` (**DEVELOPMENT omitted**) | `qualivanta` | `svc-qualivanta-verification` | `verification.submit`, `evidence.metadata.write`, `telemetry.write` | `verification.execution.submit`, `verification.result.record`, `evidence.record` | `hub-keyid`, required, `secretMaterial: false`, `ROTATE_ON_SCHEDULE` | `QUALIVANTA Quality` / `quality@qualivanta.invalid` / `quality` | **ADAPTER_READY** |
| 7 | REGIVANTA | `thefsts/regivanta` (out of scope; main `e5d4fcc`; issue #22) | `PREVIEW`, `PRODUCTION` (**DEVELOPMENT omitted**) | `regivanta` | `svc-regivanta-operations` | `compliance.write`, `evidence.metadata.write` | `observation.record`, `drift.record`, `evidence.record` | `hub-keyid`, required, `secretMaterial: false`, `ROTATE_ON_SCHEDULE` | `REGIVANTA Operations` / `operations@regivanta.invalid` / `operations` | **ADAPTER_READY** (ack contract pending #22) |
| 8 | OPERON CRM | `thefsts/operon-crm` (out of scope; 404 in Phase 0) | None (no manifest) | `Operon CRM` (no productId) | None | Projected: `evidence.metadata.write`, `telemetry.write` | Projected: `evidence.record`, `observation.record`, `audit` via `telemetry.write` | None | OPERON CRM PM — **unconfirmed** | **PROJECTION** |
| 9 | SafePlay Network | Not identified in this repo | None (no manifest) | `SafePlay Network` (no productId) | None | Projected: `evidence.metadata.write`, `verification.submit`, `telemetry.write` | Projected: `evidence.record`, `observation.record`, `verification.execution.submit` | None | SafePlay PM — **unconfirmed** | **PROJECTION** |
| 10 | PortalServexa / SERVEXA (website administration portal) | Not identified; **identity reconciliation required** | None (no manifest) | `PortalServexa` (PM calls it `SERVEXA`) | None | Projected: `evidence.metadata.write`, `compliance.read` (client-scoped) | Projected: `evidence.record`, `compliance.read` (client-scoped) | None | PM — **unconfirmed** | **PROJECTION** (identity flag) |
| 11 | PlayRaise | Not identified in this repo | None (no manifest) | `PlayRaise` (**CLIENT_OWNED**, never FSTS_OWNED) | None | Projected: `evidence.metadata.write`, `telemetry.write` | Projected: `evidence.record`, `telemetry.write` | None | Client/partner PM — **unconfirmed** | **PROJECTION** |
| 12 | ARMA Cannabis / ACSL | Not identified in this repo | None (no manifest) | `ARMA Cannabis Security & Logistics` (design: `ARMA Cannabis/ACSL`) | None | Projected: `evidence.metadata.write`, `verification.submit`, `compliance.read`, `telemetry.write` | Projected: `evidence.record`, `observation.record`, `readiness.snapshot.get`, `verification.execution.submit` | None | ARMA Cannabis PM — **unconfirmed** | **PROJECTION** (deployment flag) |
| 13 | Euphoric LS | Not identified in this repo | None (no manifest) | `Euphoric LS` (no productId) | None | Projected: `evidence.metadata.write`, `telemetry.write` | Projected: `evidence.record`, `telemetry.write` | None | Euphoric LS PM — **unconfirmed** | **PROJECTION** |
| — | TAYA | `thefsts/TAYA` (out of scope) | — | — | — | — | — | — | — | **EXCLUDED** (intentionally) |

**Summary:** 5 adapter-ready (ARMA System 360, PATCHES, Law Shield, QUALIVANTA,
REGIVANTA) · 2 blocked on external confirmation (Compliance Core, AI Hub) ·
6 projection-only (Operon CRM, SafePlay Network, PortalServexa/SERVEXA,
PlayRaise, ARMA Cannabis/ACSL, Euphoric LS) · 1 excluded (TAYA). No product is
activated.

---

## 3. Field-by-field confirmation notes

### 3.1 Repository

- **Confirmed in-repo artifacts:** the 5 manifests, the vendored Core handoff,
  and the design projections. The **product repositories** for the 5
  adapter-ready products are named in `03-REFERENCE-ADAPTERS.md` and
  `docs/integration/REUSE-INVENTORY.md` but are **out of token scope** — their
  current heads are recorded only where the PM tracker (issue #11) supplies
  them.
- **Unconfirmed:** repositories for SafePlay Network, PortalServexa/SERVEXA,
  PlayRaise, ARMA Cannabis/ACSL, Euphoric LS, and Operon CRM (the last returned
  404 in the Phase 0 reuse assessment).

### 3.2 Environment

- The **only approved non-production environment** is `DEVELOPMENT`, served by
  the existing Convex development deployment `merry-mockingbird-631`
  (`docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`). No separate sandbox is
  used or maintained.
- **Gap (confirmed):** every named reference manifest omits `DEVELOPMENT`
  (`arma-system-360`: `PREVIEW, PRODUCTION`; `qualivanta` and `regivanta`:
  `PREVIEW, PRODUCTION`; `patches` and `lawshield`: `PRODUCTION` only). Per the
  PM checkpoint, **establish approved synthetic non-production identities without
  relaxing the production manifests** — this inventory does **not** edit any
  manifest.
- **Unconfirmed:** environment declarations for the 8 products without manifests.

### 3.3 Product identifier

- **Confirmed** for the 5 manifest products (`productId` above).
- **Registry display names only** for the 8 without manifests; no `productId`
  slug is created here. `PlayRaise` is explicitly `CLIENT_OWNED`
  (`NON_FSTS_OWNED_PRODUCTS`); it must never be classified as FSTS-owned.

### 3.4 Service principal

- **Confirmed** for the 5 manifest products (`hubRoute.routingIdentity`).
- **None** for the 8 without manifests. The Compliance Core principal is the set
  of 6 Convex service functions, **not** an HTTP URL; the Hub adapter fails
  closed (`CORE_ENDPOINT_UNCONFIRMED`) until an owner-confirmed endpoint contract
  exists.

### 3.5 Scope and operation

- **Confirmed** for the 5 manifest products from the manifests and
  `contracts/governed-product/operation-hub-scope.json` (26 Core operations, 19
  routable, 7 unroutable).
- **Projection only** for the 6 future products from
  `06-FUTURE-PRODUCTS.md`; the actual sets are decided at onboarding review and
  must be minimal.
- **Blocked** for Compliance Core (26 declared operations; scope/operation
  registry reconciliation is a Core-side dependency) and AI Hub (no scope/operation
  confirmed; only the cost reference contract).

### 3.6 Credential reference

- **Confirmed** for the 5 manifest products: `referenceScheme: hub-keyid`,
  `required: true`, `secretMaterial: false`. No secret material is stored in the
  Hub.
- **None** for the 8 without manifests. The Compliance Core credential
  **resolution contract** is unconfirmed (reported to PM; Core repo not modified).

### 3.7 Owner

- **Confirmed** for the 5 manifest products from the manifest `owner` block
  (team / contactRef / function).
- **Unconfirmed** for the 8 without manifests — each is flagged for its product
  PM to confirm.

---

## 4. Flags for product PMs

### 4.1 Legacy ARMA System 360 deployment mapping — **flag to ARMA Platform PM**

- The manifest declares `productId: arma-system-360`, routing identity
  `svc-arma-system-360`, and environments `PREVIEW, PRODUCTION` (no
  `DEVELOPMENT`).
- The controlled live DEVELOPMENT E2E runbook
  (`docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`) maps the **same product**
  to a **different Hub routing identity** (`arma-system-360`, not
  `svc-arma-system-360`) and to the `DEVELOPMENT` environment.
- This is a **legacy deployment mapping divergence** (routing identity and
  environment). It is flagged, not changed: the ARMA Platform PM must confirm
  the canonical routing identity and the approved DEVELOPMENT identity before any
  onboarding. No manifest is edited.

### 4.2 Legacy ARMA Cannabis deployment mapping — **flag to ARMA Cannabis PM**

- The product is named `ARMA Cannabis Security & Logistics` in the canonical
  registry (`packages/contracts/src/registry.ts`) and `ARMA Cannabis/ACSL` in
  the design projection (`06-FUTURE-PRODUCTS.md`).
- There is **no manifest, no `productId`, no routing identity, no environment,
  no credential reference and no owner** in this repository. The legacy
  deployment mapping (name, repository, environment, identity) must be confirmed
  by the ARMA Cannabis PM before any onboarding. No manifest is created.

### 4.3 Website administration portal identity — **reconcile with PM**

- The PM checkpoint states: **"SERVEXA is the website administration product."**
- The repository's registry and design documents use **`PortalServexa`**
  (`FSTS_OWNED_PRODUCTS`, `06-FUTURE-PRODUCTS.md` as a `CLIENT_PORTAL`).
- These two names are **not reconciled** in this repository. The identity
  (`SERVEXA` vs `PortalServexa`), the owning repository, the product identifier
  and the owner are **flagged for reconciliation with the PM**. No rename, no
  manifest and no interface is created.

---

## 5. Reusable integration adapters for products without manifests

**Identification only — no manifest is created, no interface is activated, no
product is onboarded.** The reusable building blocks already exist in this
repository and can carry the 8 products without manifests once each is approved:

| Reusable adapter / package | Location | What it provides | Applies to (no manifest yet) |
| --- | --- | --- | --- |
| `@fsts/governed-product-client` | `packages/governed-product-client` | Governed client, signed 14-field envelope, denial map, retry, health, manifest compiler, fail-closed `http-transport` | Operon CRM, SafePlay Network, PortalServexa/SERVEXA, PlayRaise, ARMA Cannabis/ACSL, Euphoric LS |
| `@fsts/governed-product-adapters` | `packages/governed-product-adapters` | `createReferenceAdapter` pattern + generated manifests (5 existing) | All 6 future products (pattern reuse only) |
| `@fsts/governed-product-conformance` | `packages/governed-product-conformance` | 23-area conformance harness and report | All 6 future products |
| `@arma/compliance-core-client` | `packages/compliance-core-client` | `core-transport` (Convex service functions), signed receipt verification | Compliance Core (blocked on endpoint contract) |
| `packages/contracts/src/cost.ts` | `packages/contracts` | `aiExecutionCostReferenceSchema` (no monetary amount) | AI Hub (cost reference only) |
| `packages/observability` | `packages/observability` | Durable outbox state machine (for REGIVANTA exports) | REGIVANTA |
| `convex/resendWebhooks.ts` + `packages/contracts/src/resend.ts` | `convex/`, `packages/contracts` | Shared Resend receiver, ownership, dedup, normalized event | QUALIVANTA, REGIVANTA, OPERON CRM |
| `docs/design/phase9-integration-factory/manifest.schema.json` | `docs/design/...` | Deterministic, secret-free manifest schema | All future products |

**Not done:** no manifest was created for any product without one; no operation
or scope was granted; no product repository was touched; no interface was
activated.

---

## 6. Preservation

- **Direct Assurance Bridge V1** (`fts-assurance-bridge/v1`,
  `docs/FSTS-ASSURANCE-BRIDGE-V1.md` / `lib/system/assurance-bridge-v1.ts` between
  QUALIVANTA and REGIVANTA) is preserved and is **not** routed through the Hub.
- **Existing email functionality** is preserved; the Resend receiver is additive
  and never sends, resends or blocks email.
- **No new sandbox, database, paid service, live webhook activation, production
  deployment or merge.**

---

## 7. What this lane did NOT do

- Did not rebuild PR #9 (durable operational delivery), PR #13 (cross-system
  interoperability) or PR #15 (Resend implementation).
- Did not create a manifest, productId, routing identity, credential reference
  or owner for any product without one.
- Did not edit any reference manifest (the missing `DEVELOPMENT` environment is
  flagged, not changed).
- Did not activate any product, register any live webhook, deploy to production
  or merge any PR.
- Did not invent a REGIVANTA endpoint or comment on issue #22 (the
  `thefsts/regivanta` repository is not reachable with this token).

---

## 8. Verification

- Documentation-only change; no runtime code, schema, contract or lockfile
  modified.
- `pnpm format:check`, `pnpm lint` and `pnpm secret:scan` run on the new docs.
- Test evidence for the Resend handoff is in
  `docs/integrations/RESEND-PR15-HANDOFF.md` §10 (26 + 29 + 17 tests; full
  `pnpm validate` exit 0; exact-head CI run `50741849604`).
