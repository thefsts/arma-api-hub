# FSTS Enterprise Portfolio — Governed Integration Readiness Inventory

**Document ID:** `FSTS-PORTFOLIO-INTEGRATION-INVENTORY`
**Record version:** `2.0.0` (supersedes `1.0.0` on the same branch)
**Lane:** Phase 9 — Chat 3 — P0 Product Integrations
**Owner:** FSTS Platform / Chat 3 (AI #3)
**Branch:** `phase9/chat3-portfolio-inventory` (PR #18, draft, do not merge)
**Base:** `main` @ `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Convergence candidate inspected:** PR #10 @ `b0920cb8c7ea5576a843d48f56611b82cdff13ef`
**Approved development environment:** Convex — ARMA / arma-api-hub / `merry-mockingbird-631`

---

## 0. What changed in this revision (and why)

Revision `1.0.0` of this inventory was **wrong on four points** and is corrected here:

| # | Defect in 1.0.0 | Correction in 2.0.0 |
| --- | --- | --- |
| 1 | TAYA was recorded as `EXCLUDED`, following `docs/design/phase9-integration-factory/06-FUTURE-PRODUCTS.md`. | **TAYA is an authorized portfolio product and is included** as row 6. The design document's exclusion is a design-time statement; the PM has since authorized TAYA into the portfolio inventory. TAYA is included with **no manifest, no product identifier, no service identity and no granted scope** — inclusion in the inventory is not onboarding. |
| 2 | The website administration portal was recorded as `PortalServexa`. | **SERVEXA is the official website administration portal name** and is the row label. `PortalServexa` is recorded only as the registry/design identifier that has not yet been reconciled to SERVEXA. |
| 3 | `PlayRaise` was carried as one of the thirteen rows. | **PlayRaise is removed from the thirteen.** It is a client-owned product (`NON_FSTS_OWNED_PRODUCTS`), not an authorized portfolio row, and must not be substituted for an authorized product. |
| 4 | `SafePlay Network` was carried as one of the thirteen rows. | **`Sports Network` is the PM-named row.** `SafePlay Network` and `Sports Network` are **not assumed identical**; the relationship is flagged for PM confirmation in §5.2. |

The thirteen rows below are exactly the thirteen systems named in the PM directive, in the PM's order.

---

## 1. Scope and honesty statement

This inventory answers, for each of the thirteen authorized systems: **verified repository, deployment, service identity, credential reference, authorized scopes, operations, contract version, owner, and integration readiness.**

Every value is grounded in a file read in this repository at the convergence candidate, or in the vendored handoff registry, or in a prior lane's recorded inspection. Where a value is **not** verifiable from this lane's token scope (which reaches only `thefsts/arma-api-hub`), the cell says so explicitly and the reason is recorded. **No repository, identity, scope, operation, contract version or owner has been invented.**

### 1.1 Readiness vocabulary

| Value | Meaning |
| --- | --- |
| `ADAPTER_READY` | A governed reference manifest exists in this repository (`contracts/governed-product/reference-adapters/*.manifest.json`) with a product identifier, routing identity, declared environments, required operations, required hub scopes, credential reference, kill switch and conformance block. Ready for governed onboarding review; **not** onboarded, **not** activated. |
| `PROJECTION` | A design projection exists (or the product is authorized but has no manifest). No manifest, no product identifier, no service identity, no granted scope. Onboarding has not started. |
| `UNCONFIRMED` | The row cannot be completed because a PM/product-owner decision is required before a repository or identity can be recorded. |
| `BLOCKED` | The integration is a platform authority whose contract is defined in this repository but whose live transport is fail-closed pending an external decision. |

### 1.2 Authority sources used

| Source | What it establishes |
| --- | --- |
| `contracts/governed-product/reference-adapters/*.manifest.json` | product identifier, routing identity, environments, operations, hub scopes, credential reference, owner, kill switch, contract versions |
| `packages/contracts/src/registry.ts` | `FSTS_OWNED_PRODUCTS` (17 names), `NON_FSTS_OWNED_PRODUCTS` (`PlayRaise`) |
| `contracts/governed-product/operation-hub-scope.json` | 26 declared operations, 19 routable, 7 unroutable; per-operation `requiredCoreScope` and `hubScopes` |
| `docs/design/phase9-integration-factory/03-REFERENCE-ADAPTERS.md` | reference-adapter identity/isolation table |
| `docs/design/phase9-integration-factory/06-FUTURE-PRODUCTS.md` | future-product projections (product type, ownership, likely operations/scopes, boundary) |
| `docs/design/phase9-cross-system-interop/CONTRACT-RECONCILIATION.md` | independent contract versions and inspected revisions per system |
| `docs/planning/REUSE-ASSESSMENT.md` | repository availability table (which repositories returned 404) |
| `docs/architecture/PHASE9-CORE-REBASELINE.md` | Compliance Core baseline revision |
| `docs/integration/AI-HUB-RECONCILIATION.md` | AI Hub boundary and the absence of an AI Hub `/v1/operations` connector |
| `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md` | the controlled E2E synthetic plan mapping |

---

## 2. Master matrix — thirteen authorized systems

Legend: `—` = not established (see the row's detail card in §4 for the reason).
`ops` = `requiredOperations`; `scopes` = `requiredHubScopes`.

| # | System | Verified repository | Deployment (declared environments) | Service identity | Credential reference | Authorized scopes | Operations | Contract version | Owner | Readiness |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | OPERON CRM | **Not verified** — `thefsts/operon-crm` returned 404 at assessment; `operon-marketing` is a marketing site, not the product | — | — | — | — | — | — | — | `PROJECTION` |
| 2 | ARMA System 360 | **Not verified** — `thefsts/arma-system-360` returned 404 | `PREVIEW`, `PRODUCTION` (manifest omits `DEVELOPMENT`) | `svc-arma-system-360` | `hub-keyid`, `ROTATE_ON_SCHEDULE`, `secretMaterial: false` | `evidence.metadata.write`, `verification.submit`, `compliance.read`, `telemetry.write`, `compliance.write` | `evidence.record`, `observation.record`, `verification.execution.submit`, `verification.result.record`, `readiness.snapshot.get` | manifest `1.0.0`; `apiHubContractVersion` `1.0.0`; `apiHubVersion` `1.0.0`; `coreVersion` `1.0.0`; `apiVersion` `1.0.0` | ARMA Platform (`arma-platform@fsts.invalid`, function `platform`) | `ADAPTER_READY` |
| 3 | ARMA Cannabis | **Not verified** — no repository recorded; registry name is `ARMA Cannabis Security & Logistics`, design name `ARMA Cannabis/ACSL` | — | — | — | — | — | — | — | `PROJECTION` |
| 4 | Sports Network | **Not verified** — no repository recorded; not present in `FSTS_OWNED_PRODUCTS` | — | — | — | — | — | — | — | `UNCONFIRMED` |
| 5 | Euphoric LS | **Not verified** — no repository recorded | — | — | — | — | — | — | — | `PROJECTION` |
| 6 | TAYA | `thefsts/TAYA` available at assessment (`TAYA-Website` is a marketing site); product repository **not inspected** for control-plane reuse | — | — | — | — | — | — | — | `PROJECTION` |
| 7 | SERVEXA | **Not verified** — no repository recorded; registry/design identifier `PortalServexa` not yet reconciled to SERVEXA | — | — | — | — | — | — | — | `PROJECTION` |
| 8 | PATCHES | **Not verified** — `thefsts/patches` not confirmed reachable | `PRODUCTION` (manifest omits `DEVELOPMENT`) | `svc-patches-compliance-signals` | `hub-keyid`, `ROTATE_ON_COMPROMISE`, `secretMaterial: false` | `evidence.metadata.write`, `telemetry.write`, `compliance.write` | `evidence.record`, `observation.record` | manifest `1.0.0`; `apiHubContractVersion` `1.0.0`; `apiHubVersion` `1.0.0`; `coreVersion` `1.0.0`; `apiVersion` `1.0.0` | PATCHES Compliance (`compliance-owner@patches.invalid`, function `product-compliance`) | `ADAPTER_READY` |
| 9 | Law Shield | **Not verified** — `thefsts/arma-lawshield` returned 404 | `PRODUCTION` (manifest omits `DEVELOPMENT`) | `svc-lawshield-compliance-assurance` | `hub-keyid`, `ROTATE_ON_SCHEDULE`, `secretMaterial: false` | `evidence.metadata.write`, `compliance.read`, `telemetry.write` | `evidence.record`, `evidence.get` | manifest `1.0.0`; `apiHubContractVersion` `1.0.0`; `apiHubVersion` `1.0.0`; `coreVersion` `1.0.0`; `apiVersion` `1.0.0` | Law Shield Assurance (`legal-assurance@lawshield.invalid`, function `legal-assurance`) | `ADAPTER_READY` |
| 10 | QUALIVANTA | `thefsts/qualivanta` **not reachable** from this lane's token (404); inspected by the interop lane at PR #32 @ `88174e11ce6faf7b50bbf7d9c40ebb652088db55` | `PREVIEW`, `PRODUCTION` (manifest omits `DEVELOPMENT`) | `svc-qualivanta-verification` | `hub-keyid`, `ROTATE_ON_SCHEDULE`, `secretMaterial: false` | `verification.submit`, `evidence.metadata.write`, `telemetry.write` | `verification.execution.submit`, `verification.result.record`, `evidence.record` | manifest `1.0.0`; `COMPLIANCE_CONTRACT_VERSION` `1.0.0` | QUALIVANTA Quality (`quality@qualivanta.invalid`, function `quality`) | `ADAPTER_READY` |
| 11 | REGIVANTA | `thefsts/regivanta` **not reachable** from this lane's token (404); inspected by the interop lane at PR #29 @ `3aaa8ccb7c5fec2dd686541f277f7cf5b3b7914e` | `PREVIEW`, `PRODUCTION` (manifest omits `DEVELOPMENT`) | `svc-regivanta-operations` | `hub-keyid`, `ROTATE_ON_SCHEDULE`, `secretMaterial: false` | `compliance.write`, `evidence.metadata.write` | `observation.record`, `drift.record`, `evidence.record` | manifest `1.0.0`; `regivanta.compliance-core-exchange.v1` (`PENDING_COMPLIANCE_CORE_PM_SPEC`, no wire binding) | REGIVANTA Operations (`operations@regivanta.invalid`, function `operations`) | `ADAPTER_READY` |
| 12 | FSTS AI Hub | `thefsts/fsts-ai-hub` available at assessment (README only, no reusable source); inspected at PR #6 @ `cc86fae5bcf90c311a4299bc72bf91d448ce3c90` | — | — | — | — | — | `COMPLIANCE_HUB_CONTRACT_VERSION` `v1`; `ApiHubDeliveryRequest` / signed receipt `v1` | AI Hub lane | `BLOCKED` |
| 13 | FSTS Compliance Core | `thefsts/FSTS-COMPLIANCE-CORE` (vendored handoff registry @ `c7ac04b2d40624bef1742f819a9f7eee43e3d12c`; rebaseline `main` @ `2c8574d00cb235547fa5ae0b5b50e5ab6ac80c40`) | — | — | — | — | 26 declared, 19 routable, 7 unroutable (`operation-hub-scope.json`) | `FSTS-COMPLIANCE-CORE-LIVE-SERVICE` `1.0.0` (apiVersion `v1`); `wireToCoreVersion` `{"1.0.0":"v1","1.1.0":"v1"}` | Compliance Core lane | `BLOCKED` |

### 2.1 Readiness summary

| Readiness | Count | Systems |
| --- | --- | --- |
| `ADAPTER_READY` | 5 | ARMA System 360, PATCHES, Law Shield, QUALIVANTA, REGIVANTA |
| `PROJECTION` | 5 | OPERON CRM, ARMA Cannabis, Euphoric LS, TAYA, SERVEXA |
| `UNCONFIRMED` | 1 | Sports Network |
| `BLOCKED` | 2 | FSTS AI Hub, FSTS Compliance Core |
| **Total** | **13** | |

---

## 3. Field-by-field confirmation notes

### 3.1 Repository

Repository availability was established in `docs/planning/REUSE-ASSESSMENT.md` and is **not** re-asserted here as current: `arma-system-360`, `arma-lawshield`, `operon-crm`, `fsts-compliance-core`, `qualivanta` and `regivanta` all returned **404** to the assessment token. Available repositories were `arma-api-hub`, `arma-partner-api-sandbox`, `fsts-ai-hub` (README only), `operon-marketing` (marketing site), `TAYA`, `TAYA-Website`, `thefsts.github.io`.

This lane's token reaches **only** `thefsts/arma-api-hub`. Therefore **no product repository is "verified" by this lane** in the sense of a live read. The repository column records the best available evidence and marks it `Not verified` where that is the honest answer.

### 3.2 Deployment / environment

- The **only** approved non-production environment is `DEVELOPMENT` on Convex `merry-mockingbird-631` (ARMA / arma-api-hub).
- **All five reference manifests omit `DEVELOPMENT`.** `arma-system-360`, `qualivanta` and `regivanta` declare `PREVIEW` + `PRODUCTION`; `patches` and `lawshield` declare `PRODUCTION` only.
- A synthetic non-production identity for QUALIVANTA was requested and is **outstanding on the Chat 2 lane**; it is not present in PR #10 at `b0920cb`. This lane does **not** create it (no unapproved interface).
- The controlled E2E runbook maps product `arma-system-360` with routing identity `arma-system-360` in `DEVELOPMENT`, which does **not** match the manifest routing identity `svc-arma-system-360` (§5.1).

### 3.3 Product identifier and service identity

- `productId` is the manifest's `productId` (`arma-system-360`, `patches`, `arma-law-shield`, `qualivanta`, `regivanta`).
- The **service identity** is `hubRoute.routingIdentity` in the manifest — these are the five values in the matrix. `productId` and routing identity are **different strings** for four of the five (`arma-law-shield` → `svc-lawshield-compliance-assurance`, `patches` → `svc-patches-compliance-signals`, `qualivanta` → `svc-qualivanta-verification`, `regivanta` → `svc-regivanta-operations`). They must not be conflated.
- No product identifier or service identity exists for any of the eight `PROJECTION`/`UNCONFIRMED` rows. **None was invented.**

### 3.4 Credential reference

All five manifests declare the identical credential-reference shape:

```json
{
  "required": true,
  "referenceScheme": "hub-keyid",
  "rotationExpectation": "ROTATE_ON_SCHEDULE",
  "secretMaterial": false
}
```

`patches` is the exception on rotation: `ROTATE_ON_COMPROMISE`. **No secret material is ever stored in a manifest**, and no credential value appears anywhere in this repository. The reference scheme is `hub-keyid` for every adapter-ready system; nothing else is asserted.

### 3.5 Authorized scopes and operations

- Operations come from `contracts/governed-product/operation-hub-scope.json`: **26 declared, 19 routable, 7 unroutable**.
- Every manifest operation is bound to a Core scope and a Hub scope set, e.g. `evidence.record` → Core `evidence:write` / Hub `['evidence.metadata.write']`; `observation.record` → Core `runtime:write` / Hub `['compliance.write']`; `drift.record` → Core `runtime:write` / Hub `['compliance.write']`; `readiness.snapshot.get` → Core `readiness:read` / Hub `['compliance.read']`.
- **`compliance.write` appears in the ARMA System 360 and PATCHES manifests** and is recorded as a declaration defect in `contracts/governed-product/AMENDMENTS.md` §0.3. It is reported here as declared, **not** as approved.
- No scope or operation is granted to any `PROJECTION`/`UNCONFIRMED` row. The projections in `06-FUTURE-PRODUCTS.md` are *likely* sets and are explicitly "not commitments".

### 3.6 Contract version

Versions move **independently** and are never inferred from one another (`CONTRACT-RECONCILIATION.md` §2). Each manifest declares four separate dimensions: `apiHubContractVersion`, `apiHubVersion`, `coreVersion`, `apiVersion`. All five manifests declare `1.0.0` on all four, plus `manifestVersion` `1.0.0` and `integrationVersion` `1.0.0`.

Platform authorities: Compliance Core `FSTS-COMPLIANCE-CORE-LIVE-SERVICE` `1.0.0` / apiVersion `v1`; AI Hub `COMPLIANCE_HUB_CONTRACT_VERSION` `v1` and `ApiHubDeliveryRequest` / signed receipt `v1`; QUALIVANTA `COMPLIANCE_CONTRACT_VERSION` `1.0.0`; REGIVANTA `regivanta.compliance-core-exchange.v1` (status `PENDING_COMPLIANCE_CORE_PM_SPEC` — **no wire binding**); QUALIVANTA ↔ REGIVANTA `fts-assurance-bridge/v1` (status DRAFT, owner `REGIVANTA_AI_2`, **not replaced** by governed integration).

### 3.7 Owner

The owner is the manifest `owner` block (team, contact reference, function). Contact references use the reserved `.invalid` domain and are **references, not live mailboxes**. No owner is recorded for any `PROJECTION`/`UNCONFIRMED` row; the platform authorities are owned by their respective lanes. Human ownership is `FSTS_OWNER` = Curtis Weems and `FSTS_SUPER_ADMIN` = Justin Thomas; that is a platform identity fact, not a per-product integration owner.

---

## 4. Per-system detail cards

Each card records only what is established, and names the gap.

### 4.1 OPERON CRM

`PROJECTION`. Registry: `Operon CRM` (FSTS-owned). Design projection: productType `CRM`, likely operations `evidence.record`, `observation.record`, `telemetry.write`; likely scopes `evidence.metadata.write`, `telemetry.write`. Boundary the factory must not absorb: CRM business records, customer data model, sales pipeline logic. Repository: not verified (`operon-crm` 404; `operon-marketing` is a marketing site). No manifest, no product identifier, no service identity, no credential reference, no contract version, no owner. **Resend consumer** (`operoncrm.com`, system `OPERON_CRM`) — see `docs/integrations/RESEND-PR15-HANDOFF.md` §6.

### 4.2 ARMA System 360

`ADAPTER_READY`. Manifest `contracts/governed-product/reference-adapters/arma-system-360.manifest.json`: productId `arma-system-360`, displayName `ARMA System 360`, productType `SECURITY_OPERATIONS`, ownership `FSTS_OWNED`, routing identity `svc-arma-system-360`, environments `PREVIEW` + `PRODUCTION`, 5 operations, 5 scopes (incl. the `compliance.write` declaration defect), credential reference `hub-keyid` / `ROTATE_ON_SCHEDULE`, kill switch `PRODUCT` scoped to `arma-system-360`, owner ARMA Platform. Repository not verified (404). **Legacy deployment-mapping flag** in §5.1.

### 4.3 ARMA Cannabis

`PROJECTION`. Registry name `ARMA Cannabis Security & Logistics`; design name `ARMA Cannabis/ACSL`. Projection: productType `CANNABIS_LOGISTICS`, likely operations `evidence.record`, `observation.record`, `readiness.snapshot.get`, `verification.execution.submit`; likely scopes `evidence.metadata.write`, `verification.submit`, `compliance.read`, `telemetry.write`; `maxClassification: REGULATED`, `referenceOnly: true`. Boundary: custody/traceability workflow, retail/delivery/transport operations. No manifest, no identity, no owner. **Legacy deployment-mapping flag** in §5.3.

### 4.4 Sports Network

`UNCONFIRMED`. The PM named `Sports Network` as one of the thirteen. **It does not appear in `FSTS_OWNED_PRODUCTS`, in `06-FUTURE-PRODUCTS.md`, or in any manifest.** `SafePlay Network` does appear in both the registry and the design projection (productType `EVENTS (safety)`, likely scopes `evidence.metadata.write`, `verification.submit`, `telemetry.write`). This inventory **does not merge the two**. Until the PM confirms whether Sports Network is SafePlay Network, a distinct product, or a rename, the row cannot be completed. See §5.2.

### 4.5 Euphoric LS

`PROJECTION`. Registry: `Euphoric LS` (FSTS-owned). Projection: productType `EVENTS`, likely operations `evidence.record`, `telemetry.write`; likely scopes `evidence.metadata.write`, `telemetry.write`. Boundary: social-events/membership logic, community data. No manifest, no identity, no owner.

### 4.6 TAYA

`PROJECTION` — **included, not excluded**. Registry: `TAYA` (FSTS-owned). Repository `thefsts/TAYA` was available at assessment and `TAYA-Website` is a marketing site; the product repository was **not inspected** for control-plane reuse. `06-FUTURE-PRODUCTS.md` states TAYA was "intentionally excluded" from that design document; that is a design-time statement and does **not** remove TAYA from the authorized portfolio. TAYA has **no manifest, no product identifier, no service identity, no credential reference, no scope, no operation, no contract version and no recorded owner**. Inclusion here grants nothing.

### 4.7 SERVEXA

`PROJECTION`. **SERVEXA is the official website administration portal name.** The registry and design projection use `PortalServexa` (FSTS-owned, productType `CLIENT_PORTAL`, likely operations `evidence.record`, `compliance.read` (client-scoped); likely scopes `evidence.metadata.write`, `compliance.read`). Boundary: customer tenants and customer data remain client-owned and tenant-isolated; the portal is bound to the tenants it serves and cannot act for an unbound tenant. The SERVEXA ↔ `PortalServexa` identity/repository reconciliation is flagged in §5.4. No manifest, no identity, no owner.

### 4.8 PATCHES

`ADAPTER_READY`. Manifest: productId `patches`, displayName `PATCHES Privacy Platform`, productType `PRIVACY`, routing identity `svc-patches-compliance-signals`, environments `PRODUCTION` only, operations `evidence.record`, `observation.record`, scopes `evidence.metadata.write`, `telemetry.write`, `compliance.write` (declaration defect), credential reference `hub-keyid` / `ROTATE_ON_COMPROMISE`, kill switch `PRODUCT` scoped to `patches`, owner PATCHES Compliance. Repository not verified.

### 4.9 Law Shield

`ADAPTER_READY`. Manifest: productId `arma-law-shield`, displayName `Law Shield Legal Assurance`, productType `LEGAL_ASSURANCE`, routing identity `svc-lawshield-compliance-assurance`, environments `PRODUCTION` only, operations `evidence.record`, `evidence.get`, scopes `evidence.metadata.write`, `compliance.read`, `telemetry.write`, credential reference `hub-keyid` / `ROTATE_ON_SCHEDULE`, kill switch `PRODUCT` scoped to `arma-law-shield`, owner Law Shield Assurance. Repository not verified (404).

### 4.10 QUALIVANTA

`ADAPTER_READY`. Manifest: productId `qualivanta`, displayName `QUALIVANTA Quality Assurance`, productType `QUALITY_ASSURANCE`, routing identity `svc-qualivanta-verification`, environments `PREVIEW` + `PRODUCTION`, operations `verification.execution.submit`, `verification.result.record`, `evidence.record`, scopes `verification.submit`, `evidence.metadata.write`, `telemetry.write`, credential reference `hub-keyid` / `ROTATE_ON_SCHEDULE`, kill switch `PRODUCT` scoped to `qualivanta`, owner QUALIVANTA Quality. Contract `COMPLIANCE_CONTRACT_VERSION` `1.0.0`. Authority: QA evidence and release assurance (`GOLD` is release assurance, never an external accreditation). **Resend consumer** (`qualivanta.tech`, system `QUALIVANTA`) — see `docs/integrations/RESEND-PR15-HANDOFF.md` §4. The direct QUALIVANTA ↔ REGIVANTA Assurance Bridge V1 (`fts-assurance-bridge/v1`) is preserved and is **not** replaced by this integration.

### 4.11 REGIVANTA

`ADAPTER_READY`. Manifest: productId `regivanta`, displayName `REGIVANTA Operational Assurance`, productType `OTHER_APPROVED`, routing identity `svc-regivanta-operations`, environments `PREVIEW` + `PRODUCTION`, operations `observation.record`, `drift.record`, `evidence.record`, scopes `compliance.write`, `evidence.metadata.write`, credential reference `hub-keyid` / `ROTATE_ON_SCHEDULE`, kill switch `PRODUCT` scoped to `regivanta`, owner REGIVANTA Operations. Authority: operational observations, incidents, drift, remediation tracking — **not** compliance. Core exchange `regivanta.compliance-core-exchange.v1` is `PENDING_COMPLIANCE_CORE_PM_SPEC` with **no wire binding**; dispatch is fail-closed via `assertRegivantaWireBindingConfirmed()`. **Resend consumer** (`regivanta.com`, system `REGIVANTA`) — see `docs/integrations/RESEND-PR15-HANDOFF.md` §5 and `docs/integrations/REGIVANTA-RECEIVING-CONTRACT.md`.

### 4.12 FSTS AI Hub

`BLOCKED`. Repository `thefsts/fsts-ai-hub` available at assessment but README-only; contract inspected at PR #6 @ `cc86fae5bcf90c311a4299bc72bf91d448ce3c90`. Contracts: `COMPLIANCE_HUB_CONTRACT_VERSION` `v1` (decision request/decision/receipt shapes, gate outcomes) and `ApiHubDeliveryRequest` / signed receipt `v1`. Authority: AI policy decision **enforcement** (it enforces a decision, it does not issue one) and AI execution cost. **No `/v1/operations` connector exists in the Hub** for AI Hub, and the Hub owns external vendor API cost while AI Hub owns AI execution cost; `aiExecutionCostReferenceSchema` carries no monetary amount. AI Hub issue #10 is not reachable from this lane's token. Blocked on that cross-system dependency; no manifest, no identity, no owner recorded here.

### 4.13 FSTS Compliance Core

`BLOCKED`. Repository `thefsts/FSTS-COMPLIANCE-CORE`; vendored handoff registry @ `c7ac04b2d40624bef1742f819a9f7eee43e3d12c`, rebaseline `main` @ `2c8574d00cb235547fa5ae0b5b50e5ab6ac80c40`. Contract `FSTS-COMPLIANCE-CORE-LIVE-SERVICE` `1.0.0` (apiVersion `v1`), wire mapping `{"1.0.0":"v1","1.1.0":"v1"}`, declared surface `CONVEX_SERVICE_FUNCTION` with `httpEndpointsDeclared: false` and 6 service functions. Operations: 26 declared / 19 routable / 7 unroutable. Authority: compliance state, decisions, evidence acceptance, readiness, lifecycle. Transport remains **fail-closed** until an authorized live contract is supplied; Core issue #46 is the tracking dependency and is not reachable from this lane's token.

---

## 5. Flags raised for product PMs (not resolved by this lane)

### 5.1 Legacy ARMA System 360 deployment mapping

Two different identities/environments are recorded for the same product:

| Source | Identity | Environment |
| --- | --- | --- |
| `contracts/governed-product/reference-adapters/arma-system-360.manifest.json` | `svc-arma-system-360` | `PREVIEW`, `PRODUCTION` |
| `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md` | `arma-system-360` | `DEVELOPMENT` |

Neither is wrong on its own; they do not describe the same identity. Combined with the fact that **all five manifests omit `DEVELOPMENT`** while the only approved non-production environment is `DEVELOPMENT` on `merry-mockingbird-631`, an approved synthetic non-production identity must be established **without relaxing the production manifests**. Decision required from the ARMA System 360 PM.

### 5.2 Sports Network ↔ SafePlay Network

The PM-named `Sports Network` is absent from the registry and from the design projection; `SafePlay Network` is present in both. This inventory does **not** assume they are identical. Confirmation required: is Sports Network (a) SafePlay Network under a new name, (b) a distinct product needing its own registry entry, or (c) a rename requiring the registry to be updated? Until confirmed, Sports Network stays `UNCONFIRMED` and no manifest, identity or scope is created.

### 5.3 Legacy ARMA Cannabis deployment mapping

Registry name `ARMA Cannabis Security & Logistics` vs design name `ARMA Cannabis/ACSL`. No manifest, no product identifier, no service identity, no credential reference, no contract version and no owner exist. Decision required from the ARMA Cannabis PM on the canonical name and the onboarding path.

### 5.4 SERVEXA ↔ PortalServexa

SERVEXA is the official website administration portal name. The registry (`FSTS_OWNED_PRODUCTS`) and the design projection use `PortalServexa`. Reconciliation required: should the registry entry be renamed to SERVEXA, is `PortalServexa` the repository name for the SERVEXA product, or are they different things? No registry change is made by this lane.

### 5.5 Registry gaps (consequence of 5.2 and 5.4)

`FSTS_OWNED_PRODUCTS` currently contains neither `SERVEXA` nor `Sports Network`. It contains `PortalServexa` and `SafePlay Network` instead. Registry edits are a shared-contract change and belong to Chat 1/Chat 2 coordination, not to this lane.

---

## 6. Reusable adapters for the systems without manifests

Identification only. **No interface is created, activated or approved** by this list.

| Reusable asset | What it provides | Applies to |
| --- | --- | --- |
| `@fsts/governed-product-client` | governed client SDK: signed envelope, credential reference handling, manifest loading (`src/manifest.ts`) | all `PROJECTION` rows |
| `@fsts/governed-product-adapters` | reference adapters, generated manifest index (`manifests.generated.ts`), interop contracts, QUALIVANTA/REGIVANTA/AI Hub integration projections | all `PROJECTION` rows |
| `@fsts/governed-product-conformance` | 23-area conformance kit a product must pass before the Hub routes its traffic | all `PROJECTION` rows |
| `@arma/compliance-core-client` | canonicalization, SHA-256, Core transport adapter (fail-closed) | all rows |
| `packages/contracts/src/cost.ts` | `costExportEnvelopeSchema`, cost attribution contracts | OPERON CRM, FSTS AI Hub boundary |
| `packages/observability` | health, telemetry, SLO, retention, outbox, trace, cost boundary | all rows |
| `convex/resendWebhooks.ts` + `packages/contracts/src/resend.ts` | shared Resend receiver, ownership registration, normalized event | QUALIVANTA, REGIVANTA, OPERON CRM |
| `docs/design/phase9-integration-factory/manifest.schema.json` | the manifest schema a new product must satisfy | all `PROJECTION` rows |
| `contracts/governed-product/operation-hub-scope.json` | operation → Core scope → Hub scope binding | all rows |

The factory models the *governed integration surface* — identity, tenant, environment, route, versions, scopes, operations, credential reference, evidence classification, health, retry, kill switch, conformance — and never the product's domain. That is why one adapter set serves every remaining product.

---

## 7. What this lane did NOT do

- Did **not** create, modify or activate any manifest, product identifier, service identity, scope, operation or interface.
- Did **not** edit `FSTS_OWNED_PRODUCTS` or any shared contract (Chat 1/Chat 2 coordination).
- Did **not** create a synthetic DEVELOPMENT manifest (Chat 2 lane; outstanding).
- Did **not** onboard, activate, deploy or merge anything.
- Did **not** contact, read or modify any product repository.
- Did **not** resolve any of the four PM flags in §5.
- Did **not** remove the direct QUALIVANTA ↔ REGIVANTA Assurance Bridge V1 or change existing email functionality.

---

## 8. Verification

- Source of every matrix cell: the authority sources in §1.2, read at PR #10 `b0920cb8c7ea5576a843d48f56611b82cdff13ef` and `main` `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`.
- Manifest fields were extracted programmatically from the five `*.manifest.json` files (not transcribed by hand).
- Repository availability was read from `docs/planning/REUSE-ASSESSMENT.md`, not re-probed.
- Docs-only change: `npx prettier --check` and `node scripts/secret-scan.mjs` must pass; CI on PR #18 is the exact-head evidence.
