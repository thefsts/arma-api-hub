# ARMA API HUB — Chat 2 — Phase 1A Completion and Phase 1B Acceleration Report

**Repository:** `thefsts/arma-api-hub`
**PR:** #8 (`phase9/chat3-governed-product-implementation`)
**Reviewed:** 2026-12-27
**Baseline:** `origin/main` `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`; PR #10 head `62b8f5d78b6383fb6d54499459de7e7f675ec8f9` (merged into this lane at `18b7c91`)
**Authority:** ARMA API Hub (Hub side only — no authority over any counterpart system)

This report records the Phase 1A completion and Phase 1B acceleration work for
Chat 2. Every claim is derived from source in this repository or from a
counterpart repository that is readable from this lane. Where a counterpart is
not accessible, that is recorded honestly as a blocker rather than a claim.

---

## 1. Acceptance criteria

- **All priority contracts reconcile against actual counterpart source.** The
  Core contract reconciles against the vendored Core registry (byte-identical to
  Core main `71221103`); the AI Hub contract reconciles against verified AI Hub
  source at `ecec63b3`; the QUALIVANTA and REGIVANTA contracts are fail-closed
  with all counterpart-side values recorded as blockers.
- **No invented endpoints.** Core invocation declares `httpEndpointsDeclared:
  false`, `declaredHttpPaths: []`; AI Hub `routing.httpPath: null`,
  `operationNames.declared: []`; QUALIVANTA `transport.httpPath: null`; REGIVANTA
  `transport.httpPath: null`. No endpoint is invented anywhere.
- **No competing SDKs.** The governed product client is the only product egress;
  `packages/compliance-core-client/src/core-transport.ts` is the only Core
  transport. No connector, adapter or SDK was created for any counterpart.
- **No unauthorized cross-system database access.** All exchange is via versioned
  contracts; no system reads another system's database.
- **No unsupported live integration claims.** Every counterpart records
  `liveInteroperability: "NOT PROVEN"`.

---

## 2. Phase 1A — completion status

### Item 1 — Fetch the latest GitHub state (done)

`origin/main` = `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`; PR #10 head =
`62b8f5d78b6383fb6d54499459de7e7f675ec8f9`; PR #8 head =
`9f8c5cb3535cddcb198a3009ca50e61cb4b04e53`; AI Hub `main` =
`ecec63b3116ef7ee839d81adb2150fc9cdf4b953`.

### Item 2 — Verify all unique PR #8 work is preserved in PR #10 (done)

PR #10 (`62b8f5d`) is a strict superset of PR #8: all key PR #8 deliverables are
present in PR #10 (diff is +46 files, 0 deletions of PR #8 files); this lane's
prior commits appear in PR #10 as `933368e` and `4b08926`. This lane merged PR
#10 head into its branch (`18b7c91`) so subsequent work builds on the latest
convergence candidate.

### Item 3 — Reconcile the Compliance Core service-function contract against its latest source (done)

- **Source access:** `thefsts/FSTS-COMPLIANCE-CORE` is not accessible (404) from
  this lane. The newest Core authority remains Core main `71221103` (from PM
  issue #11); the vendored registry under `contracts/compliance-core/core-handoff`
  (`corePinnedRegistry` `c7ac04b2`) is byte-identical to that authority.
- **Reconciliation result:** `contracts/compliance-core/core-invocation-contract.json`
  now carries a `phase1aReconciliation` block recording the access limitation, the
  newest observable authority, and the reconciled surface: 26 operations / 19
  routable / 7 unroutable, 22 Core scopes, 8 Hub scopes, 11 governed actions, 6
  service-function entrypoints, contractVersion `1.0.0`, supportedApiVersions
  `["v1"]`, `wireToCoreVersion {1.0.0: v1, 1.1.0: v1}`, invocation surface
  `CONVEX_SERVICE_FUNCTION`, `httpEndpointsDeclared: false`.
- **Result:** `RECONCILED_AGAINST_VENDORED_AUTHORITY_NO_DRIFT`; no HTTP endpoint
  invented; live interoperability `NOT PROVEN`.

### Item 4 — Resolve the AI Hub `/v1/operations` vs `/v1/dispatch` discrepancy (done — evidenced, owner confirmation pending)

- **Verified AI Hub source (`ecec63b3`):**
  - `docs/integrations/API-HUB.md` §8 lists "A stable `/v1/operations` endpoint"
    as a dependency.
  - `connectors/api-hub/src/index.ts` (`ApiHubConnector.invoke`) calls
    `POST /v1/operations` with a short-lived `Authorization: Bearer` token and
    `ApiHubOperationRequestSchema` → `ApiHubOperationResponseSchema`.
  - `services/integration-gateway/src/index.ts` enforces credential-reference-only
    and fail-closed policy.
  - `/v1/service-requests` is absent (`VERIFIED_ABSENT`).
  - The Hub's `/v1/operations/*` routes are authenticated monitoring routes only;
    the Hub's governed ingress is `POST /v1/dispatch` (`{ envelope, body }` → 202
    + signed receipt).
- **Resolution:** the discrepancy is fully evidenced; the AI Hub's documented
  `/v1/operations` dependency cannot be satisfied by the Hub as written. The Hub
  stays fail-closed (`routing.httpPath: null`, `operationNames.declared: []`)
  until the AI Hub PM confirms the authoritative surface and direction. Recorded
  in `contracts/ai-hub/ai-hub-connector-contract.json`
  (`phase1aReconciliation`, `contractDiscrepancy`) and
  `docs/integration/AI-HUB-RECONCILIATION.md`.

### Item 5 — Confirm tenant, service identity, product and environment identifier mappings (done — divergence recorded)

`docs/integration/IDENTIFIER-CONVENTIONS.md` now records the AI Hub
service-identity model (`ServiceIdentityRecord`) and the field-name divergence
(`connectedSystemId` / `environmentId` / `organizationId` vs the Hub's
`serviceIdentityId` / `environment` / product id). The mapping is **not assumed**
and remains an AI Hub PM confirmation item. All declared identities match their
manifests exactly (asserted by tests).

### Item 6 — Complete QUALIVANTA authorized development identity and evidence exchange (done — Hub side complete, counterpart blocked)

- **Identity:** `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json`
  (DEVELOPMENT-only, `productId: qualivanta-development`,
  `routingIdentity: svc-qualivanta-development`, `directCoreAccess: false`,
  `isReferenceAdapter: false`).
- **Evidence exchange:** `contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json`
  — references + digests only, closed evidence-class and result-status
  vocabularies, redaction, commit identity, DEVELOPMENT-only environment
  (`merry-mockingbird-631`), authority split, and the preserved
  QUALIVANTA-REGIVANTA bridge. A new `counterpartBoundaryReferences` block
  cross-references AI Hub `docs/integrations/QUALIVANTA.md` and the preserved
  `fts-assurance-bridge/v1`.
- **Counterpart blockers:** four QUALIVANTA-side blockers remain `BLOCKED`
  (`QUALIVANTA-28-EVIDENCE-EXCHANGE`, `QUALIVANTA-28-EXECUTION-REFERENCE`,
  `QUALIVANTA-28-RESULT-EXCHANGE`, `QUALIVANTA-28-INTEGRATION-HEALTH`).

### Item 7 — Coordinate REGIVANTA authentication and operational acknowledgement contracts (done — Hub side complete, counterpart blocked)

- **New contract:** `contracts/regivanta/regivanta-operational-ack-contract.json`
  records the Hub-side authentication (signed governed envelope, credential
  reference only, tenant/environment/scope binding, fail-closed) and the
  operational-acknowledgement contract (signed receipt, accepted-is-not-completed,
  event classes `observation.record` / `drift.record` / `evidence.record`,
  correlation + idempotency, cost/financial boundary, preserved
  `fts-assurance-bridge/v1`).
- **Fail-closed:** `transport.httpPath: null`, trusted issuer/key `UNCONFIRMED`.
- **Counterpart blockers:** four REGIVANTA-side blockers remain `BLOCKED`
  (`REGIVANTA-AUTH-CONFIRM`, `REGIVANTA-ACK-CONTRACT`,
  `REGIVANTA-BRIDGE-PRESERVATION`, `REGIVANTA-RECEIPT-KEY`).
- **Indexed:** added to `contracts/integration/cross-system-integration-config.json`
  as the fourth counterpart contract.

### Item 8 — Complete credential-reference, revocation, rotation and signed-receipt verification (done)

Recorded in `docs/integration/CREDENTIAL-REVOCATION-RECEIPT-VERIFICATION.md`,
verified from source:

- Credential references only; no secret material stored or logged
  (`convex/credentials.ts`, `convex/receipts.ts`,
  `packages/compliance-core-client/src/core-transport.ts`).
- Lifecycle `PENDING → ACTIVE → RETIRED` with terminal `REVOKED` (SEC-04: a
  revoked version can never be re-activated or retired back to usable).
- Rotation via version increment with overlapping validity (a `RETIRED` version
  can still vouch for a receipt signed before rotation).
- Replay protection: bounded nonce window (`MAX_GATE_NONCE_WINDOW_MS = 300_000`)
  in `convex/routingGate.ts`; idempotency on `requestId` / `idempotencyKey`.
- Signed-receipt verification: `verifySignedReceipt` with the 11-code failure
  vocabulary, issuer/key pinning, request/correlation/body-hash binding, receipt
  hash, HMAC-SHA256 signature, status consistency and freshness
  (`maxAgeMs 300000`, `futureSkewMs 30000`).
- Metadata validation (`markMetadataValidated`) is explicitly NOT cryptographic
  verification and stamps `verificationKind: 'METADATA_ONLY'`.

### Item 9 — Execute contract compatibility and hostile authorization testing (done)

- **Executed 2026-12-27:** 13 test files, **261 passed, 3 skipped** (the 3
  skipped are the blocked live QUALIVANTA cases):
  - `tests/certification/expanded-security-certification.test.ts` (50)
  - `tests/certification/security-certification.test.ts` (51)
  - `tests/certification/cross-system-compatibility.test.ts` (28, 3 skipped)
  - `tests/security/*` (10 files)
- **Contract compatibility** is asserted by
  `tests/contract/cross-system-contract-validation.test.ts` and
  `tests/contract/cross-system-integration-config.test.ts` (now covering four
  counterpart contracts) and the new
  `tests/contract/phase1b-reconciliation.test.ts`.
- **Full gate:** `pnpm validate` (format:check, lint, typecheck,
  convex:typecheck, convex:guardrails, test, build, secret:scan, deps:check).

### Item 10 — Prepare all four counterpart integrations for authenticated verification (done — prepared, not live)

All four counterpart integrations are prepared and fail-closed, with every
counterpart-side value recorded as a blocker:

| Counterpart | Contract | Surface | Live |
| --- | --- | --- | --- |
| Compliance Core | `contracts/compliance-core/core-invocation-contract.json` | `CONVEX_SERVICE_FUNCTION` (6 entrypoints) | NOT PROVEN |
| FSTS AI Hub | `contracts/ai-hub/ai-hub-connector-contract.json` | Hub governed ingress `/v1/dispatch` (owner confirmation pending) | NOT PROVEN |
| QUALIVANTA | `contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json` | evidence exchange (DEVELOPMENT only) | NOT PROVEN |
| REGIVANTA | `contracts/regivanta/regivanta-operational-ack-contract.json` | Hub governed ingress `/v1/dispatch` + operational ack | NOT PROVEN |

---

## 3. Phase 1B — development acceleration

- **AI Hub reuse:** inspected `thefsts/fsts-ai-hub` at `ecec63b3`
  (`connectors/api-hub/src/index.ts`, `packages/contracts/src/connectors.ts`,
  `packages/contracts/src/service-auth.ts`,
  `packages/security/src/service-identity.ts`,
  `services/integration-gateway/src/index.ts`,
  `docs/integrations/API-HUB.md`, `docs/integrations/QUALIVANTA.md`) and reused
  compatible contract-validation, digest-only identity, credential-reference-only
  and fail-closed patterns without creating a competing SDK. Full record:
  `docs/integration/PHASE1B-AI-HUB-REUSE-RECORD.md`.
- **QUALIVANTA PR #37:** **cannot be inspected** — `thefsts/qualivanta` is 404
  from this lane. Recorded honestly as `INACCESSIBLE_404`; no claim is made and
  no code was mirrored.
- **Compliance Core:** reused the vendored registry + single Core transport; no
  competing transport.
- **REGIVANTA:** reused the reference manifest + cost-ownership boundaries;
  preserved `fts-assurance-bridge/v1`; new operational-ack contract added.

---

## 4. Verified owner blockers (all `BLOCKED`)

| Blocker | Owner | Requirement |
| --- | --- | --- |
| `CORE-46-DEPLOYMENT` | Compliance Core PM | Sanctioned Core deployment + service-function invocation mechanism. |
| `CORE-46-AUTH-CONFIRM` | Compliance Core PM | Core-side acceptance of Hub principal + originatingServiceIdentityId/tenantId audit binding. |
| `CORE-46-CREDENTIAL-RESOLUTION` | Compliance Core PM | Credential-reference resolution + rotation procedure. |
| `CORE-46-RECEIPT-KEY` | Compliance Core PM | Live Core receipt issuer, key id, overlapping rotation. |
| `AIHUB-10-CONNECTOR-CONTRACT` | FSTS AI Hub PM | Confirm `/v1/dispatch` as authoritative governed ingress and reconcile `/v1/operations`. |
| `AIHUB-10-ISSUER-KEY-ROTATION` | FSTS AI Hub PM | AI Hub receipt issuer id, key id, rotation. |
| `AIHUB-10-SERVICE-IDENTITY` | FSTS AI Hub PM | AI Hub service identity + envelope verification. |
| `AIHUB-10-OPERATION-NAMES` | FSTS AI Hub PM | AI Hub operation names. |
| `QUALIVANTA-28-EVIDENCE-EXCHANGE` | QUALIVANTA PM | Evidence-ingestion contract (sha256, references + digests only). |
| `QUALIVANTA-28-EXECUTION-REFERENCE` | QUALIVANTA PM | Execution-reference schema. |
| `QUALIVANTA-28-RESULT-EXCHANGE` | QUALIVANTA PM | Verified-result endpoint/schema; QUALIVANTA owns the result. |
| `QUALIVANTA-28-INTEGRATION-HEALTH` | QUALIVANTA PM | Integration-health endpoint/contract. |
| `REGIVANTA-AUTH-CONFIRM` | REGIVANTA PM | Acceptance of Hub principal + signed envelope + approvedOriginatingIdentities. |
| `REGIVANTA-ACK-CONTRACT` | REGIVANTA PM | Operational-acknowledgement endpoint/schema; REGIVANTA owns the outcome. |
| `REGIVANTA-BRIDGE-PRESERVATION` | REGIVANTA PM | Confirm `fts-assurance-bridge/v1` preserved unchanged. |
| `REGIVANTA-RECEIPT-KEY` | REGIVANTA PM | Acknowledgement receipt issuer id, key id, rotation. |

---

## 5. Engineering hours (estimate)

| Area | Hours |
| --- | --- |
| Phase 1A items 1–2 (fetch, merge, superset verification) | 1.0 |
| Phase 1A items 3–5 (Core reconcile, AI Hub discrepancy, identifiers) | 2.5 |
| Phase 1A items 6–7 (QUALIVANTA + REGIVANTA contracts) | 2.0 |
| Phase 1A items 8–10 (credential/receipt evidence, testing, readiness) | 2.0 |
| Phase 1B (AI Hub reuse record, PR #37 evaluation, patterns) | 1.5 |
| Validation, CI, report, PR update | 1.0 |
| **Total** | **10.0** |

---

## 6. Remaining work

1. Counterpart PMs confirm the 16 receiving-side blockers above.
2. AI Hub PM decides the authoritative surface (`/v1/dispatch` vs `/v1/operations`)
   and the authentication model (signed envelope vs Bearer token).
3. Live interoperability remains `NOT PROVEN` for all four counterparts until
   blockers clear; no live claim is made.
