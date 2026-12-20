# Reuse Inventory — Phase 9 · Chat 2

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2
**Branch:** `phase9/chat3-governed-product-implementation` (PR #8)

This inventory records every piece of pre-existing material this lane reused or
adapted, with source repo, commit, file, destination, adaptations, security
implications, and licensing.

> **Access constraint.** Only `thefsts/arma-api-hub` was accessible. No code was
> copied from any other FSTS repository (`FSTS-COMPLIANCE-CORE`, `fsts-ai-hub`,
> `qualivanta`, `regivanta`, `thefsts-arma-system-360-platform`, `PATCHES`,
> `lawshield`, `operon-crm`, `TAYA`). The Compliance Core material used here is
> the **vendored** handoff already committed inside this repository.

---

## 1. Vendored Compliance Core handoff (consumed verbatim, not modified)

| Field | Value |
| --- | --- |
| Source repo | `thefsts/FSTS-COMPLIANCE-CORE` (vendored into this repo) |
| Source commit | `c7ac04b2d40624bef1742f819a9f7eee43e3d12c` (main; recorded as `COMPLIANCE_CORE_MAIN_SHA`) |
| Source files | `contracts/compliance-core/core-handoff/registry/service/contract.json`, `registry/*.json` (scope, operation, failure taxonomy, version negotiation, idempotency, health/readiness) |
| Destination | Consumed by `packages/compliance-core-client/src/core-transport.ts` and `packages/compliance-core-client/src/index.ts` |
| Adaptations | None to the vendored data. The new adapter **reads** the vendored contract to detect the declared invocation surface (`CONVEX_SERVICE_FUNCTION`, `httpEndpointsDeclared: false`) and fails closed when no confirmed endpoint contract is supplied. |
| Security implications | Fail-closed: no invented endpoint, no default path, no direct Convex DB connection. The adapter requires an owner-confirmed `CoreEndpointContract` and rejects unsupported contract/api versions. |
| Licensing | Internal FSTS repository material; no third-party license introduced. |

---

## 2. PR #7 design documentation (preserved byte-identical)

| Field | Value |
| --- | --- |
| Source repo | `thefsts/arma-api-hub` |
| Source ref | PR #7 (`refs/pull/7/head` = `4ac26e0477c55924ccb9203b373a312d73358135`) |
| Source files | 12 design files under `docs/design/phase9-integration-factory/` (README, 01–06, `manifest.schema.json`, 4 reference adapter manifests) |
| Destination | `docs/design/phase9-integration-factory/` in PR #8 |
| Adaptations | Restored **byte-identical**; added one `RECONCILIATION-NOTE.md` mapping design → implementation and recording two deliberate divergences (kill-switch scope vocabulary; three version dimensions). |
| Security implications | Documentation only; no runtime code. Contains no secrets (secret-scan clean). |
| Licensing | Internal FSTS repository material; no third-party license introduced. |

---

## 3. Existing governed-product SDK (extended, not duplicated)

| Field | Value |
| --- | --- |
| Source repo | `thefsts/arma-api-hub` (existing Phase 9 packages) |
| Source commit | PR #8 head `4e4b05b7790b6e64061d2ee580036527e344fd8a` (verified baseline) |
| Source files | `packages/governed-product-client/src/{client,transport,envelope,denial-map,errors,manifest,constants,retry,health,compiler}.ts`, `packages/governed-product-conformance/src/{areas,harness,report}.ts`, `packages/governed-product-adapters/src/{adapters,manifests.generated}.ts` |
| Destination | Same packages (in-place extension) |
| Adaptations | Added `http-transport.ts` (fail-closed HTTP `HubTransport`) and exported it from `index.ts`. No existing module rewritten. |
| Security implications | The HTTP adapter requires a confirmed endpoint contract, rejects cross-environment and cross-version envelopes locally before any network call, maps bounded HTTP statuses to governed failure codes, and treats timeouts as ambiguous (non-retryable) failures. |
| Licensing | Internal FSTS repository material; no third-party license introduced. |

---

## 4. No new third-party dependencies

No dependency was added to any `package.json`; `pnpm-lock.yaml` is unchanged.
`deps:check` reports 19 workspace packages clean.
