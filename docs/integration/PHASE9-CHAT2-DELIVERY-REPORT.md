# Phase 9 · Chat 2 — Delivery Report

**Repository:** `thefsts/arma-api-hub`
**Branch / PR:** `phase9/chat3-governed-product-implementation` — PR #8
**Not merged to `main`; not deployed to production; no product activated; no
replacement infrastructure created; no spending introduced.**

---

## 1. Main SHA and PR #8 head SHA

- **Main SHA:** `0d4a9405b900f6370b4506b60e165c38324fd55e`
- **PR #8 head SHA (this lane's code commit):** `209a734` (this report commit
  sits directly on top; see the PR for the exact current head).

Commits added by this lane on PR #8 (prior segment + this segment):

- `759d412` — preserve PR #7 design documentation within PR #8
- `47cb114` — add compatible Core service-function transport adapter
- `297cf36` — add fail-closed HTTP Hub transport adapter
- `fa046c3` — integration deliverables (ecosystem matrix, reuse inventory, worker boundary contract, sandbox report, delivery report)
- `1bf2c57` — Phase 9 governed product implementation (exact-head CI green)
- `209a734` — harden governed transports, receipt verification, fixtures and integration docs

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

The two transport hops are explicitly separated (PM finding #10):
**product → Hub** (`HubTransport` / `createHttpHubTransport`) is distinct from
**Hub → Core** (`ComplianceCoreTransport` / `createCoreServiceTransport`).

## 3. Implemented contract mappings

See `docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md` for the full detail.

- **Core operations:** 26 declared → **19 routable**, **7 unroutable**
  (`exception.request`, `exception.decide`, `remediation.create`,
  `remediation.action.record`, `remediation.close`, `remediation.reopen`,
  `readiness.snapshot.record`). Reconciled exactly against the vendored Core
  registry; the 7 unroutable operations remain unroutable.
- **Denial mapping:** closed vocabulary — 42 Core + 17 Hub codes; unknown →
  `UPSTREAM_UNAVAILABLE` / `TERMINAL` (fail closed).
- **Core surface:** Convex service functions (not HTTP); 6 declared functions;
  `contractVersion 1.0.0` / `apiVersion v1`; environment, service identity, and
  credential-reference binding; injected `CoreServiceInvoker`; no Core DB access.
- **Signed receipts:** shared `verifySignedReceipt` / `buildSignedReceipt` /
  `computeReceiptHash`; acceptance ≠ completion.
- **Versioned fixtures:** `contracts/governed-product/fixtures/v1.0.0/**`.

## 4. Corrected defects (10 confirmed PM findings)

| # | Finding | Correction |
| --- | --- | --- |
| 1 | Environment binding on Core endpoint contract | `environment` required + validated; cross-env rejected before dispatch. |
| 2 | Preserve AMBIGUOUS and HELD outcomes | Disposition preserved in `ApiError.context.disposition`. |
| 3 | Never blindly retry uncertain execution | Timeout / invoker throw / 5xx → `AMBIGUOUS`, `retryable: false`. |
| 4 | Validate response and receipt identity | Every 2xx must be a signed receipt; issuer/key/request/correlation/body-hash checked. |
| 5 | Verify signature, binding, correlation, body hash | All four verified; failures rejected. |
| 6 | Distinguish acceptance from completion | `HubResponse` carries `accepted` / `receiptStatus`; `ACCEPTED` ≠ completed. |
| 7 | Reject malformed successful responses | Non-receipt / non-JSON 2xx rejected. |
| 8 | Validate health, readiness, version, kill-switch | Health/readiness parsed and validated; version mismatch / unparseable → unavailable. |
| 9 | Prevent unapproved endpoint redirects | `redirect: 'manual'`; 3xx / redirected / differing URL → `REDIRECT_DENIED`. |
| 10 | Correct worker interface documentation | `WORKER-BOUNDARY-ADAPTER-CONTRACT.md` rewritten: product→Hub ≠ Hub→Core. |

Full detail: `docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md` §2.

## 5. Files changed

- `packages/compliance-core-client/src/core-transport.ts` (rewritten)
- `packages/governed-product-client/src/http-transport.ts` (rewritten)
- `packages/governed-product-client/src/transport.ts` (`HubResponse` extended)
- `packages/governed-product-client/src/http-transport.test.ts` (rewritten, 28 tests)
- `tests/integration/compliance-core-transport-adapter.test.ts` (rewritten, 34 tests)
- `tests/integration/governed-product-fixtures.test.ts` (new, 5 tests)
- `contracts/governed-product/fixtures/v1.0.0/**` (new, 8 files)
- `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` (rewritten)
- `docs/integration/AI-HUB-RECONCILIATION.md` (new)
- `docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md` (new)
- `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` (this file)

No change to `apps/worker/**`, operational monitoring, Chat 4 certification, or
`packages/contracts` schemas.

## 6. Test results and exact-head CI

- **Full `pnpm validate` passes:** format:check, lint, typecheck,
  convex:guardrails, test, build (19 tasks), secret:scan (clean), deps:check
  (19 packages clean).
- **Tests:** **355 passed / 355**, **27 files**.
  - `compliance-core-transport-adapter.test.ts`: 34 tests (positive + hostile).
  - `http-transport.test.ts`: 28 tests (positive + hostile).
  - `governed-product-fixtures.test.ts`: 5 tests.
- **Hostile coverage:** cross-tenant, cross-environment, cross-version, invalid
  signature, untrusted issuer/key, request-binding / correlation / body-hash
  mismatch, malformed 2xx, redirect, timeout → AMBIGUOUS, nonce replay, scope
  escalation.
- **Exact-head CI:** verified on the pushed head (see PR #8 checks); the
  `1bf2c57` head was green, and the final head is re-verified after push.

## 7. Remaining cross-system dependencies

- **Compliance Core (`FSTS-COMPLIANCE-CORE` issue #46 — inaccessible):** live
  invocation contract confirmation for the Convex service functions (owner-
  confirmed endpoint contract or sanctioned invoker binding), service
  authentication mechanism, credential-reference resolution contract, version
  confirmation, and scope/operation registry reconciliation. Until confirmed the
  adapter **fails closed** (`CORE_ENDPOINT_UNCONFIRMED` /
  `createUnconfirmedCoreTransport`).
- **AI Hub (`fsts-ai-hub` issue #10 — inaccessible):** `/v1/operations`
  connector shape, service identity, receipt issuer/key material, and rotation
  procedure. See `docs/integration/AI-HUB-RECONCILIATION.md`. No competing
  connector introduced.
- **Issues #22 / #28:** inaccessible from this lane; documented as blocked.
- **Access constraint:** only `thefsts/arma-api-hub` is accessible; no cross-repo
  code was modified.

## 8. Handoff interfaces

- **Chat 1 (worker runtime):** consume `HubTransport` via
  `createHttpHubTransport` (owner-confirmed endpoint + `receiptVerification`).
  Honour the four-way disposition and retry schedule; preserve `AMBIGUOUS` for
  reconciliation; treat `ACCEPTED` as acceptance, not completion; never
  construct a `ComplianceCoreTransport` or access Core/Convex directly. Full
  contract: `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md`.
- **Chat 4 (certification/conformance):** consume the versioned fixtures under
  `contracts/governed-product/fixtures/v1.0.0/**` with `fixture-manifest.json`;
  verify receipts with `verifySignedReceipt`; honour the honesty invariants
  (`PASS != COMPLIANT`, `HEALTHY != COMPLIANT`, `READY != CERTIFIED`,
  `ACCEPTED != COMPLETED`, `APPROVED != ACTIVE`, `RECEIVED != APPLIED`). No
  certification code was modified.
- **Shared contracts with Chat 1:** additive only — `HubResponse` gained optional
  fields; disposition lives in `ApiError.context`; no schema change to
  `apiErrorSchema` or `signedReceiptSchema`.

## 9. Merge readiness

**Not merge-ready.** Blocked on the Core-side endpoint contract confirmation and
AI Hub confirmation, and on exact-head CI for the final commit. PR #8 remains
open; this lane did **not** merge to `main`, did **not** deploy to production,
and did **not** activate any product.
