# Phase 9 · Chat 2 — Delivery Report

**Repository:** `thefsts/arma-api-hub`
**Branch / PR:** `phase9/chat3-governed-product-implementation` — PR #8
**Issue:** #11 (Chat 2 lane)
**Not merged to `main`; not deployed to production; no product activated; no
replacement infrastructure created; no spending introduced.**

---

## 1. Main SHA and PR #8 head SHA

- **Main SHA (rebased onto):** `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
  (PR #17 dependency security remediation). The lane was rebased onto this
  main; `package.json` / `pnpm-lock.yaml` were reconciled to keep main's
  `vitest 4.1.12` alongside this lane's `ajv 8.20.0` (`5ed0489`).
- **Pre-rebase main SHA (recorded for history):** `0d4a9405b900f6370b4506b60e165c38324fd55e`
- **PR #8 head SHA:** recorded in PR #8 checks after the final push of this
  segment; the delivery report commit sits directly on top of the code commits.
  See PR #8 checks for the exact current head and CI evidence.

Commits added by this lane on PR #8 (pre-rebase history preserved via backup
branch `backup/pre-rebase-a062874`):

- `759d412` — preserve PR #7 design documentation within PR #8
- `47cb114` — add compatible Core service-function transport adapter
- `297cf36` — add fail-closed HTTP Hub transport adapter
- `fa046c3` — integration deliverables (ecosystem matrix, reuse inventory, worker boundary contract, sandbox report, delivery report)
- `1bf2c57` — Phase 9 governed product implementation
- `209a734` — harden governed transports, receipt verification, fixtures and integration docs
- `45c9451` — final Phase 9 Chat 2 delivery report (8-item)
- `0406361` — **PM HOLD corrections**: trusted configuration binding, explicit
  disposition preservation, response/receipt validation, health freshness,
  worker boundary rewrite, new fixtures and tests
- `e8a5f05` — **PM verification checkpoint follow-up:** preserve
  `accepted` / `receiptStatus` on `GovernedResult` and separate the originating
  signed service identity from the Hub-to-Core authenticated principal.
- `5ed0489` — **rebase onto main `7b07b89`**: reconcile lockfile with main's
  dependency security remediation (`vitest 4.1.12` + `ajv 8.20.0`).
- `63f53ce` — **Core #46 + AI Hub #10 + QUALIVANTA dev identity + Chat 4
  fixtures + doc reconciliation** (this segment): Core invocation contract, AI
  Hub connector contract, synthetic QUALIVANTA DEVELOPMENT identity, DUPLICATE
  / AI Hub / compatibility fixtures, registry-preservation and compatibility
  tests, fail-closed receipt `schemaVersion` check, stale-doc reconciliation.
  Exact PR head SHA and CI are recorded in PR #8 checks after push.

## 2. Architecture alignment assessment

The work continues the existing unified FSTS architecture and does **not**
duplicate any system's authority:

```
PRODUCT → GOVERNED PRODUCT CLIENT (SDK) → ARMA API HUB → COMPLIANCE CORE
```

- **ARMA API Hub** owns governed integration, service authentication, transport,
  external connectors, and external API costs. This lane extended the existing
  SDK/transport; it did not rebuild the SDK.
- **Compliance Core** owns compliance frameworks, controls, policies, and
  compliance decisions. The Hub never accesses the Core database and never
  manufactures a compliance verdict.
- **FSTS AI Hub** owns AI governance, models, tokens, agents, and AI execution
  costs. The Hub references AI Hub cost and does not duplicate AI routing; the
  AI Hub references the Hub's authoritative external cost event.
- **QUALIVANTA** owns verified QA evidence, testing, release assurance, GOLD
  certification; **REGIVANTA** owns operational oversight, incidents, risk,
  drift, financial governance. Neither is duplicated here.

The two transport hops are explicitly separated (PM finding #10 and PM HOLD
#4):

- **product → Hub**: `HubTransport` / `createHttpHubTransport`
  (`packages/governed-product-client/src/http-transport.ts`)
- **Hub worker → Core**: `ComplianceCoreTransport` /
  `createCoreServiceTransport` (`packages/compliance-core-client/src/core-transport.ts`),
  invoked through an injected `CoreServiceInvoker` after the worker's trusted
  gate.

**Hard rule:** Core-bound worker jobs are **never** sent back into Hub ingress.
See `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` §0.

## 3. PM HOLD corrections (this segment)

The PM review of 2026-12-20 (HOLD) confirmed five corrections; all are
implemented in `0406361`.

### PM #1 — Trusted configuration binding (no guessed routes)

- `CoreServiceTransportConfig` now requires `declaredContract` (the vendored
  `contract.json`), validated at construction: contract version equality
  (`CORE_CONTRACT_VERSION_UNSUPPORTED`), `apiVersion` membership in
  `supportedApiVersions` (`CORE_API_VERSION_UNSUPPORTED`), supported
  `defaultApiVersion`, permitted invoker entrypoints
  (`assertCoreEntrypointsPermitted` → `CORE_ENTRYPOINT_NOT_PERMITTED`),
  presence of `receiptVerification` (`CORE_RECEIPT_VERIFICATION_MISSING`),
  timeout bounds 100–60000 ms (`CORE_TIMEOUT_INVALID`), and positive finite
  `healthMaxAgeMs` (`CORE_HEALTH_MAX_AGE_INVALID`).
- Wire/Core version mapping is resolved from `contract.json` `wireToCoreVersion`
  (`1.0.0 → v1`, `1.1.0 → v1`); an unmapped wire version fails closed
  (`UNSUPPORTED_VERSION` / `TERMINAL`).
- Both transports enforce approved TLS destination (non-DEVELOPMENT requires
  `https`, `HUB_ENDPOINT_TLS_REQUIRED`), reject redirects (`redirect: 'manual'`
  → `REDIRECT_DENIED`), and enforce timeout bounds.
- Confirmation lives in trusted configuration, never in caller assertions.

### PM #2 — Explicit AMBIGUOUS / HELD disposition preservation

- Shared `TransportResult` (`packages/compliance-core-client/src/index.ts`)
  now carries an explicit `disposition: DeliveryDisposition`
  (`CLEAN_RETRYABLE | AMBIGUOUS | TERMINAL | HELD`) and `correlationId` on both
  success and failure variants.
- Core transport classification: `INTEGRATION_INACTIVE` → `HELD`;
  `429` → `CLEAN_RETRYABLE`; other `4xx` → `TERMINAL`; timeout / invoker throw /
  `5xx` / unknown → `AMBIGUOUS`. Unknown failure codes map to bounded
  `INTERNAL_FAILURE` (never untrusted text).
- Client (`client.ts`) combines transport disposition with the denial table via
  a conservative rank (`AMBIGUOUS > HELD > TERMINAL > CLEAN_RETRYABLE`) so a
  transport `TERMINAL` can never weaken a `HELD` denial, and an `AMBIGUOUS`
  result is never downgraded to `CLEAN_RETRYABLE`.
- Only demonstrably pre-acceptance failures retry. Accepted-then-timeout /
  reset / 5xx are quarantined as `AMBIGUOUS` with no duplicate dispatch;
  correlation and idempotency key are preserved.

### PM #3 — Response/receipt validation and health freshness

- `http-transport.ts` validates the actual response/receipt and correlation
  binding (does not synthesize them from the request); distinguishes `ACCEPTED`
  from completed; a malformed 2xx, body-read failure, or stale/wrong receipt
  cannot claim acceptance:
  - 2xx body-read failure → `INTEGRITY_FAILED` / `BODY_READ_FAILED` /
    `AMBIGUOUS`.
  - Receipt verification failure → `AMBIGUOUS`; `REJECTED` / `DEAD_LETTERED`
    → `TERMINAL`.
  - Error-code extraction is restricted to the closed denial vocabulary; unknown
    codes are ignored and mapped by status.
- `health()` validates `checkedAt` presence and freshness (stale / future-dated
  → unavailable), `ready === false` → unavailable, unknown statuses stay
  unknown, kill-switch engaged → unavailable, version mismatch → unavailable.
- Aligns with AI Hub PR #6 `cb7e7bc3` receipt verification (shared
  `verifySignedReceipt`), not a competing contract.

### PM #4 — Worker boundary documentation

- `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` rewritten: two
  transports, the hard "never re-enter Hub ingress" rule, precise
  `CoreInvocationRequest` / `CoreInvocationOutcome` / `CoreServiceInvoker`
  interface, and pairs of fixtures for Chat 1. **No worker files were changed
  in this lane.**

### PM #5 — Cross-PM dependencies

- Shared result-type change (`TransportResult` + `DeliveryDisposition`) is
  documented for Chat 1; Chat 1 must add `HELD` to `FailureClass` in
  `apps/worker/src/retry.ts` (not edited here).
- Remaining blockers: Core #46 and AI Hub #10 (see §8).

## 3A. PM verification checkpoint follow-up

The PM verification checkpoint of 2026-12-21 accepted head `db69f84` as an SDK
source candidate for convergence (not merge/live approval) and asked for one
narrow follow-up. Both items are implemented and tested here without claiming
completion, merging, deploying, or editing `apps/worker`.

### Follow-up #1 — Preserve acceptance / duplicate state on `GovernedResult`

`client.ts` previously discarded `HubResponse.accepted` / `HubResponse.receiptStatus`
when building a successful `GovernedResult`. It now preserves them on a
backwards-compatible typed result:

- `transport.ts` exports `HubReceiptStatus = 'ACCEPTED' | 'DUPLICATE'`.
- `GovernedSuccess<T>` (`errors.ts`) gains optional `accepted?: boolean` and
  `receiptStatus?: HubReceiptStatus`; existing callers that ignore these fields
  are unaffected.
- `client.ts` copies `accepted` / `receiptStatus` onto the frozen success object
  only when the transport supplied them, alongside `correlationId` /
  `requestId`.
- **Honesty invariant preserved:** `accepted: true` / `receiptStatus: 'ACCEPTED'`
  is acceptance, **not** completion — no `completed`, `verdict`, or `compliant`
  field is ever added. A `DUPLICATE` receipt is preserved distinctly.
- Tested in `tests/integration/governed-product-client-dispositions.test.ts`
  (4 new tests): ACCEPTED preserved, DUPLICATE preserved, backwards-compatible
  `undefined` when the transport omits them, and correlation/request binding
  preserved alongside acceptance state.

### Follow-up #2 — Originating signed identity vs Hub-to-Core principal

The PM asked to confirm with Core PM #46 the distinction between the
**originating signed service identity** (the product identity in the governed
envelope) and the **Hub-to-Core authenticated principal** (the identity the Hub
presents to Core). `core-transport.ts` previously required equality with
`endpoint.serviceIdentityId` and passed that same identity to the invoker.

Implemented approved binding without weakening authentication or inventing an
endpoint or authority:

- `CoreInvocationBase` gains optional `originatingServiceIdentityId` and
  `tenantId` (audit metadata); the invoker's `serviceIdentityId` is always the
  confirmed Hub principal `endpoint.serviceIdentityId`.
- `CoreServiceTransportConfig` gains optional
  `approvedOriginatingIdentities?: readonly CoreOriginatingBinding[]`, where
  `CoreOriginatingBinding = { serviceIdentityId: string; tenantIds: readonly string[] }`.
- `resolveOriginatingIdentity(signed, config)`:
  - **No bindings configured** → legacy single-identity mode, fail-closed:
    the signed identity must still equal `endpoint.serviceIdentityId`, else
    `AUTHENTICATION_FAILED`.
  - **Bindings configured** → the signed identity must match an approved
    binding (`AUTHENTICATION_FAILED` otherwise) and its `tenantId` must be in
    that binding's `tenantIds` (`TENANT_DENIED` otherwise). Both are `TERMINAL`
    and returned **before** any invoker dispatch.
  - Malformed bindings (empty list, blank identity, empty tenant list, blank
    tenant) fail closed at construction with `CORE_ORIGINATING_BINDING_INVALID`.
- Multiple approved originating products/tenants can therefore relay through
  one confirmed Hub principal while Core still authenticates a single Hub
  identity and receives the originating identity/tenant for audit.
- Tested in `tests/integration/compliance-core-transport-adapter.test.ts`
  (5 new tests): multi-product/tenant relay with Hub principal + audit fields,
  unapproved identity → `AUTHENTICATION_FAILED` (no dispatch), approved
  identity + unapproved tenant → `TENANT_DENIED` (no dispatch), malformed
  bindings → `CORE_ORIGINATING_BINDING_INVALID`, and legacy single-identity
  fail-closed mode.
- **Still pending Core PM #46 confirmation:** the live Core-side acceptance of
  the originating-identity/tenant audit fields and the Hub principal binding.
  Until confirmed, this is a typed, fail-closed contract only — no invented
  endpoint and no new authority.

### Constraints honoured

- `apps/worker/**` not edited; no operational monitoring or Chat 4 certification
  touched.
- No merge, no deploy, no product activation, no replacement infrastructure, no
  spending.
- Resend #14 remains a versioned contract coordinated with Chat 3; no duplicate
  implementation was introduced.

## 3B. Core #46 + AI Hub #10 + QUALIVANTA dev identity + Chat 4 fixtures (this segment)

This segment addressed the P0 delivery items without rebuilding the verified
SDK, inventing HTTP endpoints, accessing the Core database, duplicating the
SDK, merging, deploying, activating, or spending.

### Item 1 — Compliance Core #46 (canonical development environment)

- `contracts/compliance-core/core-invocation-contract.json` records the
  reconciled Core invocation surface: **Convex service functions, not HTTP**
  (`httpEndpointsDeclared: false`, `declaredHttpPaths: []`, 6 entrypoints).
- The canonical development environment `dusty-kookabura-339` is recorded as
  `reportedStatus: NEVER_DEPLOYED` with `liveInteroperabilityProven: false`.
  The Hub development deployment `merry-mockingbird-631` (Convex 1.46.0,
  `productionDeployed: false`) is recorded for context.
- The approved deployment and sanctioned service-function invocation mechanism
  remain a **receiving-side blocker** to be coordinated with the Core PM; the
  adapter continues to fail closed (`CORE_ENDPOINT_UNCONFIRMED`). No endpoint
  was invented.

### Item 2 — Authentication, credentials, identity binding, isolation, receipts, versions

The invocation contract records service authentication, credential resolution,
tenant/environment isolation, receipt signing and version compatibility. The
transport enforces them fail-closed, including a **new receipt
`schemaVersion` compatibility check** in `verifySignedReceipt`
(`RECEIPT_SCHEMA_VERSION_UNSUPPORTED`, no silent downgrade). Verification order:
well-formedness → schemaVersion compatibility → issuer trust → key trust →
request-id → correlation → body-hash → receipt hash → signature → status
consistency → freshness. Originating signed identity vs Hub-to-Core principal
binding (`approvedOriginatingIdentities`, `originatingServiceIdentityId`,
`tenantId`) remains a typed fail-closed contract pending Core PM confirmation.

### Item 3 — Preserve the 26-operation / 22-scope registry

`tests/integration/registry-preservation.test.ts` (8 tests) pins the
authoritative registry: **26 operations** (19 routable, 7 unroutable),
**22 coreScopes**, 8 hubScopes, contractVersion `1.0.0`, `supportedApiVersions
['v1']`, `wireToCoreVersion {'1.0.0':'v1','1.1.0':'v1'}`, 6 entrypoints, and
the pinned Core SHA `c7ac04b2d40624bef1742f819a9f7eee43e3d12c`. It asserts exact
set equality between registry ids and generated bindings (no unmapped operation
activated) and that the 7 unroutable operations stay unroutable.

### Item 4 — AI Hub #10

`contracts/ai-hub/ai-hub-connector-contract.json` records the canonical
connector request format (envelope schema, required/optional fields, HMAC
signature, `httpPath: null` — no invented path), signed receipt trust
(`verifySignedReceipt`, order incl. schemaVersion, freshness 300000/30000),
accepted-versus-completed semantics (`RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION`;
`ACCEPTED`/`DUPLICATE` vs `REJECTED`/`DEAD_LETTERED`), and cost-event
references (`aiExecutionCostReferenceSchema`, direction, no monetary amount).
All AI Hub-side values (issuer/key/rotation, service identity, operation names)
are unknown and recorded as `receivingSideBlockers` rather than invented.

### Item 5 — Scoped QUALIVANTA development testing identity

`contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json`
adds a synthetic, non-production DEVELOPMENT-only identity
(`supportedEnvironments: ['DEVELOPMENT']`, `killSwitch` scope ENVIRONMENT /
DEVELOPMENT, `directCoreAccess: false`, INTERNAL evidence max). Production
reference manifests deliberately omit DEVELOPMENT and are **not** relaxed;
`packages/governed-product-adapters/src/synthetic-identities.test.ts` (10
tests) enforces both directions.

### Item 6 — Versioned fixtures and compatibility tests for Chat 4

Added to `contracts/governed-product/fixtures/v1.0.0/**` and
`fixture-manifest.json`: `signed-receipt.duplicate.json`, the AI Hub synthetic
receipt triple (`accepted`/`duplicate`/`rejected`) + `aihub-cost-reference.json`
(no monetary keys), and `compatibility/` fixtures (unsupported receipt
`schemaVersion 2.0.0`, unsupported manifest contract/api/core versions). The
compatibility tests assert fail-closed rejection with the expected reason/error.

### Item 7 — Reconcile stale transport documentation

`docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` now matches the actual
approved invoker interface (`CoreInvocationBase` with
`originatingServiceIdentityId` / `tenantId`, `CoreInvokeRequest` /
`CoreProbeRequest`, `CoreOriginatingBinding`, `approvedOriginatingIdentities`)
and documents the DUPLICATE, AI Hub and compatibility fixtures. Contract
mappings and the AI Hub reconciliation doc were updated to match.

## 4. Implemented contract mappings

See `docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md` for full detail.

- **Core operations:** 26 declared → **19 routable**, **7 unroutable**
  (`exception.request`, `exception.decide`, `remediation.create`,
  `remediation.action.record`, `remediation.close`, `remediation.reopen`,
  `readiness.snapshot.record`). Reconciled exactly against the vendored Core
  registry; the 7 unroutable operations remain unroutable.
- **Denial mapping:** closed vocabulary — 42 Core + 17 Hub codes; unknown fails
  closed.
- **Core surface:** Convex service functions (not HTTP); 6 declared functions;
  `contractVersion 1.0.0` / `apiVersion v1`; environment, service identity, and
  credential-reference binding; injected `CoreServiceInvoker`; no Core DB access.
- **Signed receipts:** shared `verifySignedReceipt` / `buildSignedReceipt` /
  `computeReceiptHash`; acceptance ≠ completion.
- **Versioned fixtures:** `contracts/governed-product/fixtures/v1.0.0/**`.

### Fixture mappings (`fixture-manifest.json`)

| Fixture | Purpose | Binding |
| --- | --- | --- |
| `hub-health.available.json` / `hub-health.degraded.json` | Hub health probes | `checkedAt` freshness; status/kill-switch |
| `core-health.available.json` | Core health probe | `checkedAt` freshness |
| `core-readiness.ready.json` / `core-readiness.not-ready.json` | Core readiness | `checkedAt` freshness; `ready` flag |
| `core-receipt.accepted.json` | Core signed receipt (ACCEPTED) | `coreVerification` (issuer `arma-compliance-core`, keyId `core-fixture-key-0001`), `coreBinding` (subjectId `req-core-fixture-000001`, correlationId `corr-core-fixture-0001`, receivedBodyHash) |
| `core-receipt.rejected.json` | Core signed receipt (REJECTED, `POLICY_DENIED`) | same `coreVerification` / `coreBinding` |

The manifest carries `coreVerification` (signature algorithm, key material for
the synthetic fixture) and `coreBinding` (subject/correlation/body-hash) so Chat
4 conformance can verify the Core receipt pair independently. Cross-key
verification (Hub key material against a Core receipt) is rejected by test.

## 5. Files changed

### Core #46 + AI Hub #10 + QUALIVANTA dev identity + Chat 4 fixtures (`63f53ce`)

- `contracts/compliance-core/core-invocation-contract.json` (new)
- `contracts/ai-hub/ai-hub-connector-contract.json` (new)
- `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json` (new)
- `contracts/governed-product/synthetic-identities/README.md` (new)
- `contracts/governed-product/fixtures/v1.0.0/{signed-receipt.duplicate.json, aihub-receipt.accepted.json, aihub-receipt.duplicate.json, aihub-receipt.rejected.json, aihub-cost-reference.json}` (new)
- `contracts/governed-product/fixtures/v1.0.0/compatibility/{unsupported-receipt-schema-version.json, unsupported-manifest-contract-version.json, unsupported-manifest-api-version.json, unsupported-manifest-core-version.json}` (new)
- `contracts/governed-product/fixtures/v1.0.0/fixture-manifest.json` (AI Hub + compatibility blocks)
- `packages/compliance-core-client/src/core-transport.ts` — fail-closed receipt `schemaVersion` check
- `packages/governed-product-adapters/src/synthetic-identities.test.ts` (new, 10 tests)
- `tests/integration/registry-preservation.test.ts` (new, 8 tests)
- `tests/integration/governed-product-fixtures.test.ts` (14 tests)
- `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` (reconciled invoker interface + fixtures)
- `docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md`
- `docs/integration/AI-HUB-RECONCILIATION.md`
- `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` (this file)

### PM verification checkpoint follow-up (`e8a5f05`)

- `packages/governed-product-client/src/transport.ts` — `HubReceiptStatus`
- `packages/governed-product-client/src/errors.ts` — optional `accepted` /
  `receiptStatus` on `GovernedSuccess`
- `packages/governed-product-client/src/client.ts` — preserve acceptance state
- `packages/compliance-core-client/src/core-transport.ts` —
  `CoreOriginatingBinding`, `approvedOriginatingIdentities`,
  `assertOriginatingBindings`, `resolveOriginatingIdentity`, invoker
  `originatingServiceIdentityId` / `tenantId`
- `tests/integration/compliance-core-transport-adapter.test.ts` (59 tests, +5)
- `tests/integration/governed-product-client-dispositions.test.ts` (11 tests, +4)
- `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` (this file)
- `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` (invoker/binding note)

### PM HOLD corrections (`0406361`)

- `packages/compliance-core-client/src/index.ts` — `DeliveryDisposition`,
  explicit fields on `TransportResult`
- `packages/compliance-core-client/src/core-transport.ts` — trusted config
  binding, disposition classification, health freshness, version mapping
- `packages/governed-product-client/src/transport.ts` — `HubResponse` disposition
  / accepted / receiptStatus
- `packages/governed-product-client/src/http-transport.ts` — TLS, timeout bounds,
  disposition, body-read/receipt handling, health freshness
- `packages/governed-product-client/src/client.ts` — `combineDisposition` rank
- `packages/governed-product-client/src/http-transport.test.ts` (37 tests)
- `tests/integration/compliance-core-transport-adapter.test.ts` (54 tests)
- `tests/integration/governed-product-client-dispositions.test.ts` (new, 7 tests)
- `tests/integration/governed-product-fixtures.test.ts` (7 tests)
- `contracts/governed-product/fixtures/v1.0.0/**` — `checkedAt` added to
  health/readiness; new `core-receipt.accepted.json` /
  `core-receipt.rejected.json`; manifest `coreVerification` / `coreBinding`
- `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` (rewritten)
- `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` (this file)

No change to `apps/worker/**`, operational monitoring, Chat 4 certification, or
`packages/contracts` schemas.

## 6. Test results and exact-head CI

- **Full `pnpm validate` passes (EXIT=0):** format:check, lint, typecheck,
  convex:guardrails, test, build (19 tasks), secret:scan (clean, 349 tracked
  files), deps:check (19 packages clean).
- **Tests:** **427 passed / 427**, **30 files** (this segment; was 402 / 28).
  - `compliance-core-transport-adapter.test.ts`: 59 tests (positive + hostile +
    PM #1/#2/#3 blocks + 5 originating-identity binding tests).
  - `http-transport.test.ts`: 37 tests.
  - `governed-product-client-dispositions.test.ts`: 11 tests.
  - `governed-product-fixtures.test.ts`: 14 tests (+7: DUPLICATE receipt, AI Hub
    triple, cross-key rejection, cost-reference no-monetary-keys, compatibility
    fixtures fail-closed).
  - `registry-preservation.test.ts`: 8 tests (new — 26 ops / 22 scopes / 19
    routable / 7 unroutable / pinned Core SHA / no unmapped activation).
  - `synthetic-identities.test.ts`: 10 tests (new — QUALIVANTA dev identity +
    production manifests keep omitting DEVELOPMENT).
- **Hostile coverage:** cross-tenant, cross-environment, cross-version, invalid
  signature, untrusted issuer/key, request-binding / correlation / body-hash
  mismatch, malformed 2xx, body-read failure, redirect, timeout → AMBIGUOUS,
  accepted-then-timeout/reset/5xx quarantine (single dispatch, no duplicate
  charge), nonce replay, scope escalation, stale/future/missing health
  timestamps, unknown status, unknown error code, HELD preservation, unsupported
  receipt schemaVersion, unsupported manifest versions.
- **Exact-head CI:** verified on the pushed head after this report commit (see
  PR #8 checks). The prior `5ed0489` head was green; this head is re-verified
  after push.

## 7. Handoff interfaces

- **Chat 1 (worker runtime):** consume `HubTransport` via
  `createHttpHubTransport` (owner-confirmed endpoint + `receiptVerification`);
  use `ComplianceCoreTransport` / `createCoreServiceTransport` with an injected
  `CoreServiceInvoker` after the trusted gate. Honour the four-way disposition
  and retry schedule; preserve `AMBIGUOUS` for reconciliation; treat `ACCEPTED`
  as acceptance, not completion; **never send Core-bound worker jobs back into
  Hub ingress**; never access Core/Convex directly. Full contract:
  `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md`.
- **Chat 4 (certification/conformance):** consume the versioned fixtures under
  `contracts/governed-product/fixtures/v1.0.0/**` with `fixture-manifest.json`;
  verify receipts with `verifySignedReceipt`; honour the honesty invariants
  (`PASS != COMPLIANT`, `HEALTHY != COMPLIANT`, `READY != CERTIFIED`,
  `ACCEPTED != COMPLETED`, `APPROVED != ACTIVE`, `RECEIVED != APPLIED`). No
  certification code was modified.
- **Shared contracts with Chat 1:** `TransportResult` gained explicit
  `disposition` + `correlationId`; `HubResponse` gained optional `disposition` /
  `accepted` / `receiptStatus`; `GovernedSuccess` gained optional `accepted` /
  `receiptStatus`; `CoreInvocationBase` gained optional
  `originatingServiceIdentityId` / `tenantId` and
  `CoreServiceTransportConfig` gained optional `approvedOriginatingIdentities`;
  Chat 1 must add `HELD` to `FailureClass` in `apps/worker/src/retry.ts`. No
  schema change to `apiErrorSchema` or `signedReceiptSchema`.

## 8. Remaining cross-system dependencies / blockers

### Receiving-side blockers (recorded in the contract artifacts)

**Compliance Core #46** (`contracts/compliance-core/core-invocation-contract.json`
`receivingSideBlockers`):

- `CORE-46-DEPLOYMENT` — canonical development environment
  `dusty-kookabura-339` reports **Never deployed**; approved existing deployment
  and sanctioned service-function invocation mechanism to be coordinated with
  the Core PM.
- `CORE-46-AUTH-CONFIRM` — live Core-side service authentication mechanism and
  originating-identity/tenant audit-field acceptance.
- `CORE-46-CREDENTIAL-RESOLUTION` — credential-reference resolution contract.
- `CORE-46-RECEIPT-KEY` — canonical Core receipt issuer/key/rotation procedure.

**AI Hub #10** (`contracts/ai-hub/ai-hub-connector-contract.json`
`receivingSideBlockers`):

- `AIHUB-10-CONNECTOR-CONTRACT` — `/v1/operations` connector shape agreement.
- `AIHUB-10-ISSUER-KEY-ROTATION` — canonical receipt issuer / key / rotation.
- `AIHUB-10-SERVICE-IDENTITY` — service identity confirmation.
- `AIHUB-10-OPERATION-NAMES` — declared operation names.

### Other cross-system dependencies

- **Resend #14 (versioned contract, coordinate with Chat 3):** remains a
  versioned contract coordinated with Chat 3; no duplicate implementation was
  introduced in this lane.
- **AI Hub PR #6 `cb7e7bc3` receipt verification alignment (cross-repo,
  blocked):** this lane aligns to the shared `verifySignedReceipt` contract; the
  AI Hub side cannot be edited from this repository.
- **AI Hub `/v1/operations` vs draft `/v1/service-requests` (PM reconciliation
  required):** these are distinct consumer contracts; reconciling them is a PM
  decision, not made unilaterally here.
- **Issues #22 / #28:** inaccessible from this lane; documented as blocked.
- **Access constraint:** only `thefsts/arma-api-hub` is accessible; no cross-repo
  code was modified.

Until the Core-side blockers clear, the adapter **fails closed**
(`CORE_ENDPOINT_UNCONFIRMED` / `createUnconfirmedCoreTransport`).

## 9. Merge readiness

**Not merge-ready.** Blocked on the Core-side deployment/endpoint/auth/credential/
receipt-key confirmations (#46), AI Hub confirmations (#10), AI Hub
`/v1/operations` vs `/v1/service-requests` PM reconciliation, and QA independent
verification. PR #8 remains open; this lane did **not** merge to `main`, did
**not** deploy to production, and did **not** activate any product.

---

## 10. P0 FINAL CONVERGENCE — Chat 2 (this segment)

**PM-verified main:** `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Convergence candidate (PR #10):** `b0920cb8c7ea5576a843d48f56611b82cdff13ef`
**Final convergence PR:** #10
**Base of this segment:** PR #8 head `04f592b8c6726029647859529696158a3047fe63`
**Approved development environment:** Convex — ARMA / arma-api-hub /
merry-mockingbird-631 (the ONLY approved development environment).

### 10.1 PR #8 ↔ PR #10 missing-artifact inventory

`docs/integration/PHASE9-CONVERGENCE-HANDOFF-PR8-TO-PR10.md` records the exact
delta between PR #8 and convergence PR #10 at the two SHAs above:

- **Direction A (PR #8 artifacts PR #10 does not carry):** 16 new files
  (Core invocation contract, AI Hub connector contract, AI Hub + compatibility
  fixtures, `signed-receipt.duplicate.json`, synthetic QUALIVANTA DEVELOPMENT
  manifest + README, synthetic-identity test, registry-preservation test) plus
  six additive deltas on shared files (`fixture-manifest.json` +72,
  `core-transport.ts` +7 schemaVersion check, `governed-product-fixtures.test.ts`,
  delivery report, worker-boundary contract, contract-mappings, AI-Hub
  reconciliation). `scripts/generate-sbom.mjs` is NOT a gap — PR #10 renamed it
  to `scripts/sbom.mjs`.
- **Direction B (PR #10 artifacts PR #8 lacks):** `regivanta.manifest.json`,
  the four interop adapter files, `interop-acceptance.test.ts`,
  `core-invocation-contract.test.ts` + 20 convergence integration tests,
  `scripts/sbom.mjs`.
- **Convergence direction:** port PR #8's additive artifacts INTO PR #10. PR #8
  must not be merged over PR #10 without resolving the shared files (PR #10 is
  ahead in `packages/governed-product-adapters/src/index.ts`,
  `manifests.generated.ts`, `packages/compliance-core-client/src/index.ts`,
  `scripts/convex-guardrails.mjs`, `scripts/generate-reference-manifests.mjs`).
  Apply instructions use `git checkout <PR8> -- <paths>` — no force-push, no
  branch deletion, no merge.

### 10.2 Contract artifacts (this segment)

- `contracts/compliance-core/core-invocation-contract.json` — records the
  PM-confirmed approved development environment
  (`tenantEnvironmentIsolation.approvedDevelopmentEnvironment`: Convex / ARMA /
  arma-api-hub / merry-mockingbird-631, `productionDeployed: false`); marks
  `canonicalDevelopmentDeployment.approved = false` and
  `hubDevelopmentDeployment.approved = true`; adds `lastReviewed` and
  `reviewedAgainst` (main + convergence candidate).
- `contracts/ai-hub/ai-hub-connector-contract.json` — adds
  `contractDiscrepancy` (`AIHUB-10-OPERATIONS-VS-SERVICE-REQUESTS`, status
  `OPEN`, owner AI Hub PM) recording the `/v1/operations` vs
  `/v1/service-requests` ambiguity without selecting or inventing a protocol;
  the Hub stays fail-closed (`routing.httpPath = null`,
  `operationNames.declared = []`). Adds
  `costEventReferences.correlationAndIdempotency` (correlationId / causationId /
  idempotencyKey; ARMA API Hub owns the authoritative `apiHubCostEventId`; the
  AI Hub reference is non-monetary and deduplicated on `idempotencyKey`).
- `contracts/governed-product/hub-api-error-alias.json` (NEW) — normalises the
  Hub-runtime and Chat 6 admission/policy/auth error codes (30 aliases) onto the
  closed SDK denial vocabulary without expanding it. Every alias target is a
  canonical code with an existing mapping; unknown codes still fail closed to
  `UPSTREAM_UNAVAILABLE` / `TERMINAL`.

### 10.3 SDK reconciliation (Chat 6)

`packages/governed-product-client/src/denial-map.ts` gains
`HUB_API_ERROR_ALIASES` and `normalizeHubErrorCode()`.
`packages/governed-product-client/src/http-transport.ts` `extractErrorCode()`
now accepts a canonical code directly or normalises a Hub-runtime / Chat 6 code
through the alias map; an unrecognised code is still ignored and the transport
falls back to the status-derived bounded code.

Reconciled Chat 6 codes (credential-service binding, tenant-required validation,
signature key binding, replay denial):

| Hub / Chat 6 code | normalised code | bounded failure | disposition |
| --- | --- | --- | --- |
| `CREDENTIAL_SERVICE_MISMATCH` | `AUTHENTICATION_FAILED` | `AUTHENTICATION_FAILED` | TERMINAL |
| `SIGNATURE_KEY_MISMATCH` | `AUTHENTICATION_FAILED` | `AUTHENTICATION_FAILED` | TERMINAL |
| `TENANT_REQUIRED` | `TENANT_DENIED` | `TENANT_DENIED` | TERMINAL |
| `TENANT_MISMATCH` | `TENANT_DENIED` | `TENANT_DENIED` | TERMINAL |
| `NONCE_REPLAYED` | `REPLAY_DENIED` | `REPLAY_DENIED` | TERMINAL |
| `KILL_SWITCH_ENGAGED` | `ROLLOUT_BLOCKED` | `INTEGRATION_INACTIVE` | HELD |
| `SERVICE_NOT_ACTIVE` | `ROLLOUT_BLOCKED` | `INTEGRATION_INACTIVE` | HELD |
| `SERVICE_NOT_APPROVED` | `ROLLOUT_BLOCKED` | `INTEGRATION_INACTIVE` | HELD |
| `INGRESS_NOT_CONFIGURED` | `DEPENDENCY_UNAVAILABLE` | `DEPENDENCY_UNAVAILABLE` | CLEAN_RETRYABLE |

HELD, AMBIGUOUS, TERMINAL and CLEAN_RETRYABLE remain distinct. `CREDENTIAL_EXPIRED`
and `CREDENTIAL_REVOKED` are already canonical Core codes and are NOT aliased.

### 10.4 Tests (this segment)

`tests/integration/hub-api-error-alias.test.ts` (30 tests):

- JSON artifact ↔ SDK alias table equality and count drift guard;
- every alias target is canonical and mapped; no alias shadows a canonical code;
- `normalizeHubErrorCode` identity for canonical codes, alias resolution, and
  fail-closed `null` for unknown codes;
- every Hub-runtime (PR #10) and Chat 6 admission/policy/auth code normalises
  to a non-null canonical code;
- Chat 6 disposition matrix (TERMINAL vs HELD vs CLEAN_RETRYABLE) preserved;
- transport-level normalisation of `NONCE_REPLAYED`, `TENANT_REQUIRED`,
  `CREDENTIAL_SERVICE_MISMATCH` from the response body; unknown-code fallback;
  and a 2xx accepted receipt still meaning acceptance, not completion.

### 10.5 Evidence classification

- **Static:** contract artifacts, alias table, typecheck, lint, format.
- **In-process / mocked:** all unit and integration tests above (mock
  `FetchLike`, synthetic receipts, in-process alias normalisation).
- **Live:** NONE. No deployment, no production call, no hosted sandbox, no
  replacement database, no spending. The Convex ARMA / arma-api-hub /
  merry-mockingbird-631 environment is the approved development target but was
  not exercised live from this lane.

### 10.6 Remaining blockers and cross-chat dependencies

- **Core #46** (inaccessible): deployment/endpoint, auth, credential-resolution
  and receipt-key confirmations (`CORE-46-*`).
- **AI Hub #10** (inaccessible): `/v1/operations` vs `/v1/service-requests`
  owner confirmation, issuer/key rotation, service identity, operation names
  (`AIHUB-10-*`).
- **Chat 6 (PR #19):** `CREDENTIAL_SERVICE_MISMATCH` and `SIGNATURE_KEY_MISMATCH`
  are not yet on this branch's `packages/policy/src/admission.ts`; the alias map
  already recognises them so the SDK stays correct once PR #19 lands.
- **Chat 1:** executable server/worker composition; must add `HELD` to
  `FailureClass` in `apps/worker/src/retry.ts`; consume `normalizeHubErrorCode`.
- **Chat 4:** independent verification.
- **Issues #22 / #28:** inaccessible; documented as blocked.
