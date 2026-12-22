# Phase 9 · Chat 2 — Delivery Report

**Repository:** `thefsts/arma-api-hub`
**Branch / PR:** `phase9/chat3-governed-product-implementation` — PR #8
**Issue:** #11 (Chat 2 lane)
**Not merged to `main`; not deployed to production; no product activated; no
replacement infrastructure created; no spending introduced.**

---

## 1. Main SHA and PR #8 head SHA

- **Main SHA:** `0d4a9405b900f6370b4506b60e165c38324fd55e`
- **PM HOLD correction code commit (this segment):**
  `0406361a919f6b9e4f4354a7cd80aa8d5b0b82a6` (`0406361`). This report commit
  sits directly on top; the PR head is the report commit — see PR #8 checks for
  the exact current head and CI.

Commits added by this lane on PR #8:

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
- **PM verification checkpoint follow-up (this commit):** preserve
  `accepted` / `receiptStatus` on `GovernedResult` and separate the originating
  signed service identity from the Hub-to-Core authenticated principal. Exact
  PR head SHA and CI are recorded in PR #8 checks after push.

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

### PM verification checkpoint follow-up (this commit)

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
  convex:guardrails, test, build (19 tasks), secret:scan (clean, 331 tracked
  files), deps:check (19 packages clean).
- **Tests:** **402 passed / 402**, **28 files** (after the PM follow-up).
  - `compliance-core-transport-adapter.test.ts`: 59 tests (positive + hostile +
    PM #1/#2/#3 blocks + 5 originating-identity binding tests).
  - `http-transport.test.ts`: 37 tests.
  - `governed-product-client-dispositions.test.ts`: 11 tests (7 + 4 acceptance
    state tests).
  - `governed-product-fixtures.test.ts`: 7 tests.
- **Hostile coverage:** cross-tenant, cross-environment, cross-version, invalid
  signature, untrusted issuer/key, request-binding / correlation / body-hash
  mismatch, malformed 2xx, body-read failure, redirect, timeout → AMBIGUOUS,
  accepted-then-timeout/reset/5xx quarantine (single dispatch, no duplicate
  charge), nonce replay, scope escalation, stale/future/missing health
  timestamps, unknown status, unknown error code, HELD preservation.
- **Exact-head CI:** verified on the pushed head after this report commit (see
  PR #8 checks). The prior `1bf2c57` head was green; this head is re-verified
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

- **Compliance Core (`FSTS-COMPLIANCE-CORE` issue #46 — inaccessible):** live
  invocation contract confirmation for the Convex service functions
  (owner-confirmed endpoint contract or sanctioned invoker binding), service
  authentication mechanism, credential-reference resolution contract, version
  confirmation, and scope/operation registry reconciliation. **Also pending:**
  confirmation of the originating signed service identity vs Hub-to-Core
  authenticated principal binding (the `originatingServiceIdentityId` /
  `tenantId` audit fields and `approvedOriginatingIdentities` config) —
  implemented as a typed, fail-closed contract only. Until confirmed the adapter
  **fails closed** (`CORE_ENDPOINT_UNCONFIRMED` /
  `createUnconfirmedCoreTransport`).
- **AI Hub (`fsts-ai-hub` issue #10 — inaccessible):** `/v1/operations`
  connector shape, service identity, **canonical receipt issuer / key / rotation
  procedure**, and connector agreement. See
  `docs/integration/AI-HUB-RECONCILIATION.md`. No competing connector
  introduced.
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

## 9. Merge readiness

**Not merge-ready.** Blocked on the Core-side endpoint contract confirmation
(#46), AI Hub confirmation (#10), AI Hub `/v1/operations` vs
`/v1/service-requests` PM reconciliation, and QA independent verification. PR #8
remains open; this lane did **not** merge to `main`, did **not** deploy to
production, and did **not** activate any product.
