# FSTS Ecosystem Integration Matrix — Phase 9 · Chat 2

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK / Compliance Core)
**Branch:** `phase9/chat3-governed-product-implementation` (PR #8)
**Status:** Reference integration matrix. Documentation only — no product is
activated, no Core repo is modified, no production deployment is touched.

> **Access constraint (recorded honestly).** Only `thefsts/arma-api-hub` is
> accessible to this lane. `FSTS-COMPLIANCE-CORE`, `fsts-ai-hub`, `qualivanta`,
> `regivanta`, `thefsts-arma-system-360-platform`, `PATCHES`, `lawshield`,
> `operon-crm`, and `TAYA` are **out of scope** and could not be inspected. Every
> statement below about those systems is derived from artifacts already vendored
> or documented **inside `arma-api-hub`** (the Core handoff contract, the Phase 7
> integration doc, the cost-ownership boundary doc, and the reference manifests).
> Nothing below invents an endpoint, a scope, or an authority that is not already
> present in this repository.

---

## 1. The one architectural rule

```
PRODUCT  →  GOVERNED PRODUCT CLIENT (SDK)  →  ARMA API HUB  →  COMPLIANCE CORE
```

- **Compliance Core** owns compliance authority and compliance state.
- **ARMA API Hub** owns transport, routing, delivery, retries, connectors.
- **Governed Product Client** is the only supported egress for a product. It
  produces a signed governed envelope and hands it to the Hub. It never opens a
  Core connection and never holds a Core credential.

---

## 2. Integration readiness by system

| System | Role in the ecosystem | Integration surface in this repo | Status | Notes |
| --- | --- | --- | --- | --- |
| **Compliance Core** | Compliance authority / state | Vendored handoff `contracts/compliance-core/core-handoff`, client `@arma/compliance-core-client`, transport adapter `core-transport.ts` | **Blocked on Core-side confirmation** (see §3) | Actual Core surface is Convex service functions, not HTTP. Hub adapter fails closed until an owner-confirmed endpoint contract is supplied. |
| **ARMA System 360** | Primary pilot product | Reference manifest `contracts/governed-product/reference-adapters/arma-system-360.manifest.json` | **Adapter ready; not activated** | 5 operations: evidence.record, observation.record, verification.execution.submit, verification.result.record, readiness.snapshot.get. |
| **PATCHES** | Compliance-signal producer | Reference manifest `.../patches.manifest.json` | **Adapter ready; not activated** | 2 operations: evidence.record, observation.record. |
| **Law Shield** | Compliance assurance product | Reference manifest `.../lawshield.manifest.json` | **Adapter ready; not activated** | 2 operations: evidence.record, evidence.get. |
| **QUALIVANTA** | Verification product | Reference manifest `.../qualivanta.manifest.json` | **Adapter ready; not activated** | 3 operations: verification.execution.submit, verification.result.record, evidence.record. |
| **AI Hub** | AI model/provider/token/agent cost authority | None (no reference manifest) | **Not integrated — out of scope** | Per `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`, the AI Hub owns AI cost; the Hub must not duplicate AI routing. No AI Hub manifest is created here. |
| **REGIVANTA** | Profitability / margin / budget analysis | None (no reference manifest) | **Not integrated — out of scope** | Per cost-ownership boundaries, REGIVANTA receives normalized cost records; it does not re-measure vendor usage. Observability coordination with Chat 3 is out of this lane's scope. |
| **OPERON CRM** | Future product | None | **Not integrated — out of scope** | Listed in `06-FUTURE-PRODUCTS.md`; no manifest created. |
| **TAYA** | External partner | None | **Not integrated — intentionally excluded** | `06-FUTURE-PRODUCTS.md` records TAYA as intentionally excluded; patterns may be inspected only, never activated. |

---

## 3. Compliance Core — the actual interface (resolved blocker)

The previous Phase 8 assumption (`POST /v1/governed` + `GET /health`) was **not**
supported by the vendored Core contract. `detectCoreSurfaceDeclaration()` on
`contracts/compliance-core/core-handoff` returns:

```json
{ "invocationSurface": "CONVEX_SERVICE_FUNCTION", "httpEndpointsDeclared": false, "declaredHttpPaths": [] }
```

The Core declares **Convex service functions**, not HTTP paths:

| Function | Purpose |
| --- | --- |
| `service.invokeComplianceService` | Governed invocation of a compliance operation |
| `service.describeComplianceService` | Describe a registered service |
| `service.getComplianceServiceContract` | Fetch the service contract |
| `service.complianceServiceHealth` | Health probe |
| `service.complianceServiceReadiness` | Readiness probe |
| `service.registerComplianceServiceContracts` | Register service contracts |

### Transport compatibility decision

- `packages/compliance-core-client/src/core-transport.ts` models the **actual**
  Convex service-function surface and **fails closed** (`CORE_ENDPOINT_UNCONFIRMED`)
  when no owner-confirmed endpoint contract is supplied. It never assumes
  `/v1/governed`.
- The Hub never opens a Convex DB connection. A `CoreServiceInvoker` seam is
  injected by whoever owns the confirmed transport.
- When no confirmed surface exists, `createUnconfirmedCoreTransport(reason)`
  returns `DEPENDENCY_UNAVAILABLE` and `health()` reports
  `{ available: false, killSwitchEngaged: true }`.

### Core-side dependencies still required from PM / Core owner

1. **Owner-confirmed endpoint contract** for the Convex service functions —
   either a confirmed HTTP gateway contract (explicit `invokePath`, `healthPath`,
   `readinessPath`, `environment`, `apiVersion`) or a sanctioned invoker binding.
2. **Service authentication mechanism** for the Hub → Core call (how the Hub
   proves its identity to the Core service functions).
3. **Credential reference resolution contract** — the Hub stores only a
   reference; the Core/secret store must define how that reference is resolved.
4. **Contract version + API version confirmation** — the adapter currently
   supports `contractVersion 1.0.0` and `apiVersion v1`; confirm these remain
   authoritative.
5. **Scope registry / operation registry reconciliation** — confirm the Hub's
   `operation-hub-scope.json` mapping to Core scopes is complete for the 26
   declared operations.

These are reported to PM; the Core repository is **not** modified.

---

## 4. Reference adapter pattern (products)

Each product adapter is built by `@fsts/governed-product-adapters` from a
validated manifest:

```
manifest (validated, secret-free)
  → createGovernedProductClient({ manifest, environment, tenantId,
      credentialReference, transport, resolveCredential, ... })
  → exposes ONLY the manifest's routable operations
  → compileOnboardingManifest() projects the declaration for Core onboarding
```

Invariants enforced for every product:

- No direct Core access (`directCoreAccess: false`; no Convex dependency).
- Tenant, product, environment, and identity binding in every envelope.
- Scope declaration required for every routable operation.
- Credential references only (never secret material).
- Signed envelope over 14 fields; freshness; nonce replay defence; idempotency.
- Bounded failure codes only (closed denial mapping: 42 Core + 17 Hub codes).
- Health/readiness is observational — never a compliance verdict.

---

## 5. What this lane did NOT do

- Did **not** create a second SDK — extended the existing `@fsts/governed-product-client`.
- Did **not** invent a Core endpoint or modify the Compliance Core repo.
- Did **not** duplicate AI routing or AI cost authority.
- Did **not** activate any product or deploy to production.
- Did **not** merge PR #8 to `main`.
