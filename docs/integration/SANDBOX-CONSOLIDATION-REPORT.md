# Sandbox / Environment Consolidation Report — Chat 2 Scope

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (integration clients, SDKs, cross-system contracts)
**Directive:** No separate sandbox / environment consolidation. Redirect
dev/integration testing to the existing approved development environment
(Convex deployment `merry-mockingbird-631`). Remove sandbox dependencies from
Chat 2-owned integration clients, SDKs, and cross-system contracts. Do not
create replacement infrastructure. Do not delete infrastructure without PM review
and owner authorization.

---

## 1. Sandbox resources discovered (whole repository)

A full-repository scan (`sandbox`, `merry-mockingbird`, `convex.cloud`,
`convex.site`, `CONVEX_DEPLOYMENT`, `CONVEX_URL`) found **no sandbox-specific
code, config, env var, endpoint, database, credential, script, or workflow**.

| Location | Content | Classification |
| --- | --- | --- |
| `infrastructure/development/README.md` line 6 | Prose: "shared non-production sandbox" | Documentation wording only — no resource |
| `docs/planning/REUSE-ASSESSMENT.md` (many lines) | Historical reuse notes referencing the external `arma-partner-api-sandbox` reference implementation | Historical evidence — not an active dependency |
| `docs/planning/PHASE-0-CORRECTION-REPORT.md` lines 20–22 | Approved development deployment `merry-mockingbird-631` (URL + dashboard) | **Approved development environment** — keep |
| `.env.example` lines 60–61 | `CONVEX_URL=https://placeholder-deployment.convex.cloud` | Sanitized placeholder — keep |

No sandbox resource was created by this lane, and no active dependency on a
sandbox environment exists.

---

## 2. Active dependencies

- **None** on any sandbox environment.
- The only real Convex deployment reference in the repository is the **approved
  development deployment** `merry-mockingbird-631`
  (`https://merry-mockingbird-631.convex.cloud`), documented in
  `docs/planning/PHASE-0-CORRECTION-REPORT.md`. This is the target for
  dev/integration testing per the directive and is retained.

---

## 3. Files / configs affected (Chat 2-owned packages)

| Package / contract | Sandbox references | Action |
| --- | --- | --- |
| `packages/governed-product-client/**` | 0 | None required |
| `packages/governed-product-adapters/**` | 0 | None required |
| `packages/governed-product-conformance/**` | 0 | None required |
| `packages/compliance-core-client/**` | 0 | None required |
| `contracts/governed-product/**` | 0 | None required |
| `contracts/compliance-core/**` | 0 | None required |

Verification command (returns zero matches in Chat 2 scope):

```
grep -rniE "sandbox|merry-mockingbird|convex\.cloud|convex\.site|CONVEX_DEPLOYMENT" \
  packages/governed-product-client packages/governed-product-adapters \
  packages/governed-product-conformance packages/compliance-core-client \
  contracts/governed-product contracts/compliance-core
```

---

## 4. Local automated testing preserved

- Mocked transports and fixtures are retained: `createFakeHubTransport`
  (deterministic in-memory double), the conformance harness, and synthetic test
  data (`TEST_SECRET = 'test-only-conformance-signing-material'`, deterministic
  nonces/ids, `FIXED_NOW`).
- No dev test is redirected to production.
- No replacement infrastructure was created.

---

## 5. Unnecessary recurring costs

**None identified** in Chat 2 scope. No sandbox deployment, database, or
credential is provisioned or referenced by the integration clients, SDKs, or
cross-system contracts.

---

## 6. Safe removal plan

- **No removal required** in Chat 2-owned code — there are no sandbox-specific
  artifacts to remove.
- The two prose references (`infrastructure/development/README.md`,
  `docs/planning/REUSE-ASSESSMENT.md`) are historical/documentation and are
  **left intact** as evidence; they are not active dependencies and are outside
  Chat 2's code-removal mandate.
- **No infrastructure, deployment, database, credential, or historical evidence
  was deleted.** Any deletion of the approved development deployment or any
  other resource requires PM review and owner authorization.

---

## 7. Confirmation: development and production remain isolated

- Development (`merry-mockingbird-631`) and production remain separate
  environments with separate configuration, credentials, and data stores.
- The SDK enforces environment binding: an envelope whose environment does not
  match the configured environment is rejected locally (`ENVIRONMENT_DENIED`)
  before any network call.
- No dev or integration test targets production.
- No production deployment was touched.
