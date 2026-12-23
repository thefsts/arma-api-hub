# Phase 9 · Chat 2 — Contract Mappings & Corrected Defects

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK)
**Branch:** `phase9/chat3-governed-product-implementation` (PR #8)

This document records (a) the implemented contract mappings, (b) the corrected
PM defects, and (c) the handoff interfaces for Chat 1 and Chat 4.

---

## 1. Implemented contract mappings

### 1.1 Compliance Core operations (26 declared → 19 routable / 7 unroutable)

Source of truth: `contracts/governed-product/operation-hub-scope.json` (a derived
projection of the vendored Core registry, never an authority). Reconciled
exactly against `contracts/compliance-core/core-handoff/registry/service/operation-registry.json`
and `scope-registry.json`.

- **26** declared Core operations.
- **19** routable — each has a non-empty `hubScopes` array authorizing it.
- **7** unroutable — empty `hubScopes`, so the governed product client fails
  closed for them:
  - `exception.request`
  - `exception.decide`
  - `remediation.create`
  - `remediation.action.record`
  - `remediation.close`
  - `remediation.reopen`
  - `readiness.snapshot.record`

The 7 unroutable operations were **not** made routable to simplify the SDK.

### 1.2 Denial mapping (closed vocabulary)

Source: `contracts/governed-product/denial-mapping.json`.

- **42** Core denial codes.
- **17** Hub denial codes.
- **57** total mapped entries.
- **Fail-closed default:** any unknown denial code collapses to
  `UPSTREAM_UNAVAILABLE` / `TERMINAL` — never a guessed code.

### 1.3 Compliance Core transport (Hub → Core)

`packages/compliance-core-client/src/core-transport.ts`.

- **Actual surface:** Convex service functions, not HTTP. `detectCoreSurfaceDeclaration()`
  → `{ invocationSurface: 'CONVEX_SERVICE_FUNCTION', httpEndpointsDeclared: false, declaredHttpPaths: [] }`.
- **Declared service functions:** `service.invokeComplianceService`,
  `service.describeComplianceService`, `service.getComplianceServiceContract`,
  `service.complianceServiceHealth`, `service.complianceServiceReadiness`,
  `service.registerComplianceServiceContracts`.
- **Supported versions:** `contractVersion 1.0.0`, `apiVersion v1`.
- **Binding:** tenant, system, service identity (`serviceIdentityId`),
  environment (`environment`), and a credential **reference** (never secret
  material) are all bound on `CoreEndpointContract` and validated fail-closed.
- **Two distinct identities (reconciled 2026-12-22):** the Hub always
  authenticates to Core as its own principal `endpoint.serviceIdentityId`
  (`CoreInvocationBase.serviceIdentityId`). The originating signed identity
  (`GovernedRequest.serviceIdentityId`) travels separately as
  `originatingServiceIdentityId` (+ `tenantId`) for audit/attribution.
  `CoreServiceTransportConfig.approvedOriginatingIdentities`
  (`{ serviceIdentityId, tenantIds }[]`, trusted configuration) bounds which
  originating identities/tenants may relay: unapproved identity →
  `AUTHENTICATION_FAILED`, unapproved tenant → `TENANT_DENIED`, malformed
  binding → `CORE_ORIGINATING_BINDING_INVALID`. Omitted → legacy single-identity
  mode (signed identity must equal `endpoint.serviceIdentityId`).
- **Credential resolution:** the transport passes only the opaque
  `credentialReference` to the invoker; the secret is resolved out-of-band by
  the invoker owner and never stored, logged or committed.
- **No Core DB access:** the Hub never opens a Convex DB connection; a
  `CoreServiceInvoker` is injected by whoever owns the confirmed transport.
- **Reconciled record:** `contracts/compliance-core/core-invocation-contract.json`
  is the authoritative projection of this contract (surface, authentication,
  credential resolution, tenant/environment isolation, receipt signing, version
  compatibility, registry counts, receiving-side blockers).
- **No invented HTTP endpoints:** HTTP paths are only accepted for an explicitly
  confirmed `HTTP_GATEWAY` surface.
- **Compliance decisions preserved:** the transport never manufactures a
  compliance verdict; Core owns compliance decisions.

### 1.4 Signed receipt contract (shared)

`signedReceiptSchema` (`packages/contracts/src/envelopes.ts`) +
`verifySignedReceipt` / `buildSignedReceipt` / `computeReceiptHash`
(`packages/compliance-core-client/src/core-transport.ts`).

Verification checks, in order: receipt well-formedness → **schemaVersion
compatibility** → issuer trust → key trust → request-id binding → correlation
binding → body-hash binding → receipt hash → signature → status consistency
→ freshness. Failure reasons: `RECEIPT_MALFORMED`,
`RECEIPT_SCHEMA_VERSION_UNSUPPORTED`, `RECEIPT_ISSUER_UNTRUSTED`,
`RECEIPT_KEY_UNTRUSTED`, `RECEIPT_REQUEST_BINDING_MISMATCH`,
`RECEIPT_CORRELATION_MISMATCH`, `RECEIPT_BODY_HASH_MISMATCH`,
`RECEIPT_HASH_MISMATCH`, `RECEIPT_SIGNATURE_INVALID`,
`RECEIPT_STATUS_INCONSISTENT`, `RECEIPT_STALE`.

**Version compatibility (added 2026-12-22):** `verifySignedReceipt` enforces
`receipt.schemaVersion === '1.0.0'`. A correctly signed receipt declaring an
unsupported schemaVersion fails closed with `RECEIPT_SCHEMA_VERSION_UNSUPPORTED`
(no silent downgrade). Fixture:
`fixtures/v1.0.0/compatibility/unsupported-receipt-schema-version.json`.

`RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION = true`: `ACCEPTED` is acceptance for
processing, never completed execution and never a compliance verdict.

### 1.5 Versioned fixtures for consumer systems

`contracts/governed-product/fixtures/v1.0.0/**` — genuinely verifiable fixtures
generated from the built package, with `fixture-manifest.json` carrying the
verification material and request binding. Covered by
`tests/integration/governed-product-fixtures.test.ts`.

Fixture groups: Product→Hub (`signed-receipt.accepted|rejected|duplicate`),
Hub→Core (`core-receipt.accepted|rejected`), Hub→AI Hub
(`aihub-receipt.accepted|duplicate|rejected`, SYNTHETIC issuer),
`aihub-cost-reference.json`, health/readiness, and
`compatibility/**` (must-reject version fixtures).

### 1.6 AI Hub cost reference (no duplicate authoritative cost)

`aiExecutionCostReferenceSchema` (`packages/contracts/src/cost.ts`) — AI Hub →
API Hub reference with **no monetary amount**. The AI Hub references the API
Hub's authoritative cost event; it never emits a second vendor charge. See
`docs/integration/AI-HUB-RECONCILIATION.md`.

---

## 2. Corrected defects (the 10 confirmed PM findings)

| # | Finding | Correction | Where |
| --- | --- | --- | --- |
| 1 | Explicit environment binding on the Core endpoint contract | `environment: CoreEnvironment` is REQUIRED on `CoreEndpointContract`; validated (`CORE_ENVIRONMENT_INVALID`); a mismatched envelope is rejected (`ENVIRONMENT_DENIED`) before dispatch. | `core-transport.ts` |
| 2 | Preserve AMBIGUOUS and HELD delivery outcomes | `DeliveryDisposition` (`CLEAN_RETRYABLE` / `AMBIGUOUS` / `TERMINAL` / `HELD`) preserved in `ApiError.context.disposition` via `boundedFailure` (strict `apiErrorSchema` untouched). | `core-transport.ts` |
| 3 | Never blindly retry uncertain downstream execution | Timeout, invoker throw, and 5xx are classified `AMBIGUOUS` with `retryable: false`; the retry engine never blindly retries them. | `core-transport.ts` |
| 4 | Validate actual response and receipt identity | Every 2xx must be a signed receipt; `verifySignedReceipt` checks issuer, key, request id, correlation, body hash. | `core-transport.ts`, `http-transport.ts` |
| 5 | Verify signature, request binding, correlation and body hash | All four verified; failures are rejected (`INTEGRITY_FAILED` / `VALIDATION_FAILED`). | `core-transport.ts`, `http-transport.ts` |
| 6 | Distinguish acceptance from completed execution | `HubResponse` carries `accepted` and `receiptStatus`; `ACCEPTED` / `DUPLICATE` ≠ completed execution. `REJECTED` / `DEAD_LETTERED` → bounded failure. | `transport.ts`, `http-transport.ts`, `core-transport.ts` |
| 7 | Reject malformed successful HTTP responses | A non-receipt / non-JSON 2xx body is rejected, never treated as success. | `http-transport.ts`, `core-transport.ts` |
| 8 | Validate health, readiness, version and kill-switch state | Health/readiness bodies are parsed for `status`, `killSwitchEngaged`, `contractVersion`; version mismatch or unparseable body → unavailable; kill-switch propagated. | `http-transport.ts`, `core-transport.ts` |
| 9 | Prevent unapproved endpoint redirects | Requests sent with `redirect: 'manual'`; 3xx, `response.redirected`, or a differing response URL → `INTEGRITY_FAILED` / `REDIRECT_DENIED`, non-retryable. | `http-transport.ts` |
| 10 | Correct worker interface documentation (product→Hub ≠ Hub→Core) | `WORKER-BOUNDARY-ADAPTER-CONTRACT.md` rewritten: §0 explicitly separates the two transports; §6 tells Chat 1 to construct only a `HubTransport`, never a `ComplianceCoreTransport`. | `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` |

---

## 3. Handoff interfaces

### 3.1 To Chat 1 (worker runtime)

- **Seam:** `HubTransport` (`packages/governed-product-client/src/transport.ts`).
- **Production impl:** `createHttpHubTransport(config)` — requires an
  owner-confirmed `HubEndpointContract` **and** `receiptVerification`.
- **Response:** `HubResponse` now carries `accepted` / `receiptStatus` on
  success and `reason` on failure.
- **Obligations:** honour the four-way disposition and retry schedule; preserve
  `AMBIGUOUS` for reconciliation; treat `ACCEPTED` as acceptance, not completion;
  never construct a `ComplianceCoreTransport` or access Core/Convex directly.
- **Full contract:** `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md`.

### 3.2 To Chat 4 (certification / conformance)

- **Fixtures:** `contracts/governed-product/fixtures/v1.0.0/**` with
  `fixture-manifest.json` (verification material + request binding). Verify
  receipts with `verifySignedReceipt`; the accepted fixture verifies, the
  rejected fixture verifies as `REJECTED` (`POLICY_DENIED`), the duplicate
  fixture verifies as `DUPLICATE` with `accepted: true`, a tampered receipt
  yields `RECEIPT_BODY_HASH_MISMATCH`.
- **Compatibility fixtures (must reject):** `fixtures/v1.0.0/compatibility/**`
  listed under `compatibilityFixtures` in the manifest — an unsupported receipt
  `schemaVersion` (`RECEIPT_SCHEMA_VERSION_UNSUPPORTED`) and three manifests
  with unsupported `apiHubContractVersion` / `apiVersion` / `coreVersion`
  (`CONFIG_INVALID`).
- **Registry preservation:** `tests/integration/registry-preservation.test.ts`
  pins 26 operations / 22 Core scopes / 8 Hub scopes / 11 governed actions,
  19 routable / 7 unroutable, and asserts no unmapped operation is activated.
- **Synthetic development identity:**
  `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json`
  (DEVELOPMENT-only); the four production reference manifests still omit
  `DEVELOPMENT` (asserted by test).
- **Honesty invariants:** `PASS != COMPLIANT`, `HEALTHY != COMPLIANT`,
  `READY != CERTIFIED`, `ACCEPTED != COMPLETED`, `APPROVED != ACTIVE`,
  `RECEIVED != APPLIED`.
- **Conformance:** 23 areas C1..C23; 16 consumed failure codes + 5 local denial
  codes + `UPSTREAM_UNAVAILABLE`.
- **No certification code modified:** this lane did not touch Chat 4's
  certification implementation.

### 3.3 Shared contract coordination with Chat 1

- No change to `packages/contracts` schemas (`apiErrorSchema`,
  `signedReceiptSchema` consumed as-is). Disposition is carried in
  `ApiError.context`, not a schema change.
- `HubResponse` shape extended additively (optional fields) — no breaking change
  to existing consumers.
