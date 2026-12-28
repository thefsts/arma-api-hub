# Phase 9 Final Convergence — Chat 2 handoff (PR #8 → convergence PR #10)

**Lane:** Chat 2 — Cross-System Contracts, Governed SDK and Interoperability
**Returned through:** PR #8 (`phase9/chat3-governed-product-implementation`)
**Reviewed against:** convergence PR #10 (`phase9/final-api-hub-convergence`)

| Ref | SHA |
| --- | --- |
| PM-verified `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` |
| Convergence candidate (PR #10) | `b0920cb8c7ea5576a843d48f56611b82cdff13ef` |
| PR #8 head before this segment | `04f592b8c6726029647859529696158a3047fe63` |
| PR #8 head after this segment | see PR #8 checks (report commit on top of the code commit) |

Both PR #8 and PR #10 branch from `main` `7b07b89`. PR #10 already contains the
Chat 2 SDK work up to `04f592b`'s predecessor (`1beb6b6 chore(convergence):
reconcile remaining PR #8 tests and documentation`), plus the executable runtime,
the Resend receiver and the Chat 3 interop adapters. The inventory below is the
**exact** delta that PR #10 does not yet carry.

Evidence class for everything in this document: **STATIC** (git tree diff between
two committed refs). No deployment, no live call, no network.

---

## 1. Direction A — Chat 2 artifacts in PR #8 that PR #10 does NOT carry

These are the newly delivered Chat 2 artifacts. They must be ported into the
convergence candidate; they are additive and touch no runtime file.

### 1.1 New files (16)

```
contracts/ai-hub/ai-hub-connector-contract.json
contracts/compliance-core/core-invocation-contract.json
contracts/governed-product/fixtures/v1.0.0/aihub-cost-reference.json
contracts/governed-product/fixtures/v1.0.0/aihub-receipt.accepted.json
contracts/governed-product/fixtures/v1.0.0/aihub-receipt.duplicate.json
contracts/governed-product/fixtures/v1.0.0/aihub-receipt.rejected.json
contracts/governed-product/fixtures/v1.0.0/compatibility/unsupported-manifest-api-version.json
contracts/governed-product/fixtures/v1.0.0/compatibility/unsupported-manifest-contract-version.json
contracts/governed-product/fixtures/v1.0.0/compatibility/unsupported-manifest-core-version.json
contracts/governed-product/fixtures/v1.0.0/compatibility/unsupported-receipt-schema-version.json
contracts/governed-product/fixtures/v1.0.0/signed-receipt.duplicate.json
contracts/governed-product/synthetic-identities/README.md
contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json
packages/governed-product-adapters/src/synthetic-identities.test.ts
tests/integration/registry-preservation.test.ts
```

(`scripts/generate-sbom.mjs` is **not** a gap: PR #10 renamed it to
`scripts/sbom.mjs`. Do not port the old name back.)

### 1.2 PR #8 deltas to existing files that PR #10 does not carry (6)

| File | PR #8 delta | Why it matters |
| --- | --- | --- |
| `contracts/governed-product/fixtures/v1.0.0/fixture-manifest.json` | +72 lines: `aiHubVerification`, `aiHubBinding`, `compatibilityFixtures`, DUPLICATE receipt row, AI Hub rows | Chat 4 conformance consumes the manifest |
| `packages/compliance-core-client/src/core-transport.ts` | +7 lines: fail-closed receipt `schemaVersion` check (`RECEIPT_SCHEMA_VERSION_UNSUPPORTED`) | Version compatibility, acceptance criterion 5 |
| `tests/integration/governed-product-fixtures.test.ts` | 14 tests (was 7) | Fixture + compatibility coverage |
| `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` | this lane's report | Delivery evidence |
| `docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md` | reconciled invoker interface + fixture tables | Chat 1 contract |
| `docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md`, `docs/integration/AI-HUB-RECONCILIATION.md` | reconciled mappings | Contract record |

### 1.3 Apply instructions (fast-forward, no force-push, no merge)

From a checkout of `phase9/final-api-hub-convergence`, on a **new** branch off
`b0920cb` (or on the convergence branch if the convergence owner approves):

```bash
PR8=<pr8-head-sha>

# 1. new files
git checkout "$PR8" -- \
  contracts/ai-hub/ai-hub-connector-contract.json \
  contracts/compliance-core/core-invocation-contract.json \
  contracts/governed-product/fixtures/v1.0.0/aihub-cost-reference.json \
  contracts/governed-product/fixtures/v1.0.0/aihub-receipt.accepted.json \
  contracts/governed-product/fixtures/v1.0.0/aihub-receipt.duplicate.json \
  contracts/governed-product/fixtures/v1.0.0/aihub-receipt.rejected.json \
  contracts/governed-product/fixtures/v1.0.0/compatibility \
  contracts/governed-product/fixtures/v1.0.0/signed-receipt.duplicate.json \
  contracts/governed-product/synthetic-identities \
  packages/governed-product-adapters/src/synthetic-identities.test.ts \
  tests/integration/registry-preservation.test.ts \
  contracts/governed-product/hub-api-error-alias.json

# 2. PR #8 deltas on files PR #10 already has (review the diff first)
git checkout "$PR8" -- \
  contracts/governed-product/fixtures/v1.0.0/fixture-manifest.json \
  packages/compliance-core-client/src/core-transport.ts \
  tests/integration/governed-product-fixtures.test.ts \
  docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md \
  docs/integration/WORKER-BOUNDARY-ADAPTER-CONTRACT.md \
  docs/integration/PHASE9-CHAT2-CONTRACT-MAPPINGS.md \
  docs/integration/AI-HUB-RECONCILIATION.md \
  docs/integration/PHASE9-CONVERGENCE-HANDOFF-PR8-TO-PR10.md

# 3. SDK reconciliation (this segment) — denial-map + http-transport + index
git checkout "$PR8" -- \
  packages/governed-product-client/src/denial-map.ts \
  packages/governed-product-client/src/http-transport.ts \
  packages/governed-product-client/src/index.ts \
  tests/integration/hub-api-error-alias.test.ts

# 4. verify
export PATH=/opt/node24/bin:$PATH
pnpm install --frozen-lockfile
pnpm validate
```

`git checkout <ref> -- <paths>` overwrites the working tree; review with
`git diff --cached` before committing. No force-push, no branch deletion, no PR
merge is required.

---

## 2. Direction B — PR #10 artifacts that PR #8 does NOT carry (must be preserved)

PR #8 is **behind** PR #10 in the Chat 2 ownership area. These must **not** be
deleted or reverted when the two lanes converge; they belong to the convergence
candidate and the Chat 3 interop lane.

| PR #10 artifact | Note |
| --- | --- |
| `contracts/governed-product/reference-adapters/regivanta.manifest.json` | REGIVANTA reference manifest; PR #8 does not have it |
| `packages/governed-product-adapters/src/{ai-hub-integration,interop-contracts,qualivanta-integration,regivanta-integration}.ts` | Chat 3 interop adapters |
| `packages/governed-product-adapters/src/interop-acceptance.test.ts` | Chat 3 interop acceptance |
| `scripts/sbom.mjs` | renamed from `generate-sbom.mjs` in PR #10 |
| `tests/integration/core-invocation-contract.test.ts` and the other 20 convergence integration tests | Chat 1 executable-runtime coverage |

**Consequence:** the correct convergence direction is *port PR #8's additive
artifacts into PR #10*, not the reverse. PR #8 must not be merged over PR #10
without resolving those files.

---

## 3. What this segment adds (Chat 2, returned through PR #8)

| Task | Artifact |
| --- | --- |
| 1 — inventory | this document |
| 3 — Core #46 | `contracts/compliance-core/core-invocation-contract.json` (PM-confirmed approved development environment) |
| 5 — AI Hub #10 | `contracts/ai-hub/ai-hub-connector-contract.json` (`contractDiscrepancy`: `/v1/operations` vs `/v1/service-requests`) |
| 6 — Chat 6 reconciliation | `contracts/governed-product/hub-api-error-alias.json` + SDK `normalizeHubErrorCode` |
| 8 — cost-event references | `contracts/ai-hub/ai-hub-connector-contract.json` `costEventReferences` |

---

## 4. Integration handoff to Chat 1 (executable server and worker composition)

Chat 1 owns `apps/api/**`, `apps/worker/**`, `convex/**`. Chat 2 owns the SDK
packages, the Core client, the contract artifacts and the fixtures. The handoff:

1. **Product → Hub transport.** `createHttpHubTransport` requires an
   owner-confirmed `HubEndpointContract` (`confirmed: true`, absolute `baseUrl`,
   explicit `invokePath`, explicit `healthPath`, one `environment`, one
   `apiVersion`). No path is defaulted. The convergence runtime exposes
   `POST /v1/dispatch` accepting `{ envelope, body }` — that is the shape the
   transport sends (`packages/governed-product-client/src/http-transport.ts`).
2. **Hub → Core transport.** `createCoreServiceTransport` requires
   `declaredContract` (the vendored `contract.json`) and a `receiptVerification`
   block, and dispatches only through an injected `CoreServiceInvoker`. The Core
   surface is **Convex service functions**, not HTTP. Unconfirmed contracts fail
   closed (`CORE_ENDPOINT_UNCONFIRMED`).
3. **Originating identity.** `CoreInvocationBase.serviceIdentityId` is always
   the confirmed Hub principal; `originatingServiceIdentityId` / `tenantId` are
   audit fields gated by `approvedOriginatingIdentities`. Legacy single-identity
   mode stays fail-closed.
4. **Dispositions.** `CLEAN_RETRYABLE < TERMINAL < HELD < AMBIGUOUS`;
   `combineDisposition` takes the more conservative. `HELD` must be added to
   `FailureClass` in `apps/worker/src/retry.ts` (Chat 1).
5. **Error codes.** The Hub API may emit its own admission codes
   (`NONCE_REPLAYED`, `CREDENTIAL_SERVICE_MISMATCH`, `TENANT_REQUIRED`,
   `SIGNATURE_INVALID`, …). The SDK normalises them through
   `contracts/governed-product/hub-api-error-alias.json` →
   `normalizeHubErrorCode()` → the closed denial vocabulary. Unknown codes still
   fail closed to the status-derived code. Chat 1 does **not** need to change
   its emitted codes.
6. **Acceptance ≠ completion.** `ACCEPTED` / `DUPLICATE` receipts are
   acceptance only. No `completed`, `verdict` or `compliant` field is produced.

## 5. Remaining blockers

See `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md` §8 for the full list.
Summary: Compliance Core #46 (`CORE-46-DEPLOYMENT`, `CORE-46-AUTH-CONFIRM`,
`CORE-46-CREDENTIAL-RESOLUTION`, `CORE-46-RECEIPT-KEY`), AI Hub #10
(`AIHUB-10-CONNECTOR-CONTRACT`, `AIHUB-10-ISSUER-KEY-ROTATION`,
`AIHUB-10-SERVICE-IDENTITY`, `AIHUB-10-OPERATION-NAMES`), and the AI Hub
`/v1/operations` vs `/v1/service-requests` discrepancy owned by the AI Hub PM.
