# Phase 9 · Chat 2 — Delivery Report

**Repository:** `thefsts/arma-api-hub`
**Branch / PR:** `phase9/chat3-governed-product-implementation` — PR #8
**Not merged to `main`; not deployed to production; no product activated.**

---

## 1. Main SHA

`0d4a9405b900f6370b4506b60e165c38324fd55e`

## 2. PR #8 head SHA

`fa046c3` (this lane's latest commit; see the PR for the exact current head).

Commits added by this lane on PR #8:

- `759d412` — preserve PR #7 design documentation within PR #8
- `47cb114` — add compatible Core service-function transport adapter
- `297cf36` — add fail-closed HTTP Hub transport adapter
- `fa046c3` — integration deliverables (ecosystem matrix, reuse inventory, worker boundary contract, sandbox report, delivery report)

## 3. Actual Compliance Core interface

The vendored Core contract declares **Convex service functions**, not HTTP
paths (`detectCoreSurfaceDeclaration` → `invocationSurface: "CONVEX_SERVICE_FUNCTION"`,
`httpEndpointsDeclared: false`):

- `service.invokeComplianceService`
- `service.describeComplianceService`
- `service.getComplianceServiceContract`
- `service.complianceServiceHealth`
- `service.complianceServiceReadiness`
- `service.registerComplianceServiceContracts`

Contract version `1.0.0`, supported API `v1`, handoff
`FSTS-COMPLIANCE-CORE-LIVE-SERVICE`.

## 4. Resolved transport compatibility

- The assumed `POST /v1/governed` + `GET /health` surface is **not** supported
  by the Core contract and was not carried forward as an assumption.
- `packages/compliance-core-client/src/core-transport.ts` models the real
  Convex service-function surface, requires an owner-confirmed endpoint contract,
  uses an injected `CoreServiceInvoker` seam (no Convex DB connection from the
  Hub), and **fails closed** (`CORE_ENDPOINT_UNCONFIRMED`) when no confirmed
  surface exists. `createUnconfirmedCoreTransport` returns
  `DEPENDENCY_UNAVAILABLE` and health `{ available: false, killSwitchEngaged: true }`.
- 14 adapter tests pass.

## 5. Remaining Core-side dependencies (reported to PM; Core repo NOT modified)

1. Owner-confirmed endpoint contract for the Convex service functions (explicit
   paths or a sanctioned invoker binding).
2. Service authentication mechanism for Hub → Core.
3. Credential reference resolution contract.
4. Confirmation that `contractVersion 1.0.0` / `apiVersion v1` remain authoritative.
5. Scope/operation registry reconciliation for the 26 declared operations.

## 6. SDK completion status

Extended (not duplicated) `@fsts/governed-product-client`:

- **Added** `http-transport.ts` — fail-closed HTTP `HubTransport` (confirmed
  endpoint required, local env/version rejection, bounded status mapping,
  timeout → ambiguous, health probe). 10 tests pass.
- **Verified present** and covered by the 23 conformance areas: product
  integration manifests, manifest validation, governed SDK client, service
  identity binding, signed request envelopes (14 fields), denial mapping (closed
  table: 42 Core + 17 Hub codes), retry semantics (four-way disposition +
  schedule), idempotency, correlation, credential reference handling,
  environment isolation, tenant isolation, version compatibility (api/hub/core).

## 7. Product integration matrix

See `docs/integration/ECOSYSTEM-INTEGRATION-MATRIX.md`. Reference adapters ready
(not activated): ARMA System 360 (pilot), PATCHES, Law Shield, QUALIVANTA.
Compliance Core: blocked on Core-side confirmation. AI Hub, REGIVANTA, OPERON
CRM, TAYA: not integrated / out of scope (only `arma-api-hub` accessible).

## 8. Reused code inventory

See `docs/integration/REUSE-INVENTORY.md`. Vendored Core handoff consumed
verbatim (commit `c7ac04b2…`); PR #7 design docs preserved byte-identical; no
third-party code or new dependencies introduced.

## 9. PR #7 documentation preservation

12 design files restored byte-identical into
`docs/design/phase9-integration-factory/` with a `RECONCILIATION-NOTE.md`
recording the design→implementation mapping and two deliberate divergences
(kill-switch scope vocabulary; three version dimensions).

## 10. Shared contracts produced / consumed

- **Consumed:** `contracts/compliance-core/core-handoff/**` (vendored, read-only),
  `contracts/governed-product/**` (existing), `packages/contracts` `apiErrorSchema`.
- **Produced:** `docs/integration/**` (this lane's integration docs); no change
  to shared contracts, `convex/schema.ts`, queue persistence, or Chat 3
  observability.

## 11. Files changed

- `packages/compliance-core-client/src/core-transport.ts` (new)
- `packages/compliance-core-client/src/index.ts` (export)
- `tests/integration/compliance-core-transport-adapter.test.ts` (new, 14 tests)
- `packages/governed-product-client/src/http-transport.ts` (new)
- `packages/governed-product-client/src/http-transport.test.ts` (new, 10 tests)
- `packages/governed-product-client/src/index.ts` (export)
- `docs/design/phase9-integration-factory/**` (PR #7 docs preserved)
- `docs/integration/{ECOSYSTEM-INTEGRATION-MATRIX,REUSE-INVENTORY,WORKER-BOUNDARY-ADAPTER-CONTRACT,SANDBOX-CONSOLIDATION-REPORT,PHASE9-CHAT2-DELIVERY-REPORT}.md`

## 12. Test / CI results

- Full `pnpm validate` passes: format:check, lint, typecheck, convex:guardrails,
  test (312 tests / 26 files), build (19 tasks), secret:scan (clean), deps:check
  (19 packages clean).
- Hostile cases covered by conformance areas: cross-tenant (C3), environment
  (C5), scope escalation (C6), unauthorized operation (C7), invalid signature
  (C9), nonce replay (C11), version mismatch (C13).
- Exact-head GitHub CI: **success** on head `fa046c3` (run `50563636637`,
  "Verify (Node 24 / pnpm)") and on the code-identical `2342e25`.

## 13. Remaining blockers

- Compliance Core endpoint contract confirmation (Core-side, §5).
- Other FSTS repositories inaccessible from this lane (out of scope).

## 14. Merge readiness

**Not merge-ready.** Blocked on the Core-side endpoint contract confirmation and
exact-head CI. PR #8 remains open; this lane did not merge to `main`, did not
deploy to production, and did not activate any product.
