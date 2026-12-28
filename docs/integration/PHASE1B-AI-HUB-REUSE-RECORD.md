# Phase 1B — Authorized Integration Technology Reuse Record (Chat 2)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK)
**Reviewed:** 2026-12-27
**Purpose:** Record the existing authorized integration technology inspected and
reused from the counterpart systems, with exact source repositories, SHAs, paths,
compatibility requirements and security findings. This lane reuses compatible
contract-validation, adapter and testing patterns **without creating a competing
SDK**.

---

## 1. Repository access status (verified 2026-12-27)

| Repository | Access from this lane | Latest observable SHA | Note |
| --- | --- | --- | --- |
| `thefsts/arma-api-hub` | read/write (this lane) | `origin/main` `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`; PR #10 head `62b8f5d78b6383fb6d54499459de7e7f675ec8f9` | Own repository. |
| `thefsts/fsts-ai-hub` | **readable** (GitHub API) | `main` `ecec63b3116ef7ee839d81adb2150fc9cdf4b953` (2026-12-21) | Inspected directly. |
| `thefsts/FSTS-COMPLIANCE-CORE` | **not accessible** (404) | `71221103e6005f6d6090ebec9efbcfd4cb9b1b3f` (from PM issue #11; not re-readable) | Rely on vendored registry + PM record. |
| `thefsts/qualivanta` | **not accessible** (404) | unknown (null) | Cannot inspect PR #37. |
| `thefsts/regivanta` | **not accessible** (404) | `e5d4fcc1` (from PM issue #11; not re-readable) | Cannot re-verify; recorded as requirement. |

No repository outside `thefsts/arma-api-hub` was modified. No retry was made
against a 404 (per access policy).

---

## 2. AI Hub technology inspected and reused (exact SHAs and paths)

All paths below are from `thefsts/fsts-ai-hub` at `main`
`ecec63b3116ef7ee839d81adb2150fc9cdf4b953`. Files were read via the GitHub API;
their content was used only to reconcile contracts and to reuse compatible
patterns — no code was copied into a competing SDK.

| Path | What it contains | Reused how |
| --- | --- | --- |
| `connectors/api-hub/src/index.ts` | `ApiHubConnector.invoke()` — validates `ApiHubOperationRequestSchema`, obtains a short-lived service token, `POST /v1/operations` with `Authorization: Bearer <token>` and `x-correlation-id`, validates `ApiHubOperationResponseSchema`, fails closed on contract violation. | Verified evidence for the `/v1/operations` vs `/v1/dispatch` discrepancy. **Not** reimplemented (would be a competing connector). |
| `packages/contracts/src/connectors.ts` | `ApiHubOperationRequestSchema` / `ApiHubOperationResponseSchema`, `ProductAdapterRequestSchema` / `ProductAdapterResponseSchema`, `ComplianceHubPolicyReferenceSchema`, `CONNECTORS_CONTRACT_VERSION = "v1"`. | Field-name mapping (identifier conventions) and schema-incompatibility record. |
| `packages/contracts/src/service-auth.ts` | `ServiceRequestHeadersSchema` (`keyId`, `timestamp`, `nonce`, `signature`), `canonicalizeServiceRequest({ method, pathname, timestamp, nonce, bodyDigest })`. | Compared to the Hub's signed governed envelope; confirms the same canonicalization concept (method + path + timestamp + nonce + body digest joined by newline). |
| `packages/security/src/service-identity.ts` | `ServiceIdentityRecord` (`keyId`, `secretDigest` hex-64, `scopes`, `status active|suspended|disabled`, `expiresAt`, `allowedTenantIds`, `allowedConnectedSystemIds`, `allowedEnvironments`, timestamps); `verifyServiceIdentityAccess`, `registerServiceIdentity`, `rotateServiceIdentity`, `revokeServiceIdentity`, `markServiceIdentityUsed`, `isSecretDigest`. | Compatible service-identity lifecycle model recorded; confirms digest-only storage and fail-closed verification. |
| `services/integration-gateway/src/index.ts` | `invokeExternalOperation(request, apiHub, complianceHub)` (fails closed if policy resolution throws); `assertCredentialReferenceOnly({ credentialRef, rawCredential })`. | Confirms credential-reference-only and fail-closed policy pattern; recorded as compatible. |
| `packages/contracts/src/execution-authorization.ts` | Execution authorization contract. | Reviewed for boundary alignment. |
| `packages/auth/src/index.ts` | Auth surface. | Reviewed for boundary alignment. |
| `docs/integrations/API-HUB.md` | Boundary doc; §8 "Dependencies on the API Hub" lists "A stable `/v1/operations` endpoint". | Recorded as the AI Hub's written dependency that the Hub cannot satisfy as written. |
| `docs/integrations/QUALIVANTA.md` | QUALIVANTA boundary doc; certification decision requirements; QUALIVANTA connector documented as NOT IMPLEMENTED / NOT CONNECTED. | Cross-referenced in the QUALIVANTA evidence-exchange contract. |

### 2.1 Reusable patterns adopted (without a competing SDK)

1. **Digest-only service identity** — the AI Hub stores `secretDigest` (hex-64)
   and never plaintext; the Hub already stores only key references and lifecycle
   state (`convex/credentials.ts`) and never key material. Both reject plaintext
   secrets. The Hub's existing credential lifecycle is reused as-is; no new
   identity store was created.
2. **Credential-reference-only** — the AI Hub's
   `assertCredentialReferenceOnly` matches the Hub's `credentialReference`
   (opaque name only). The Hub's existing reference model is reused.
3. **Fail-closed policy resolution** — the AI Hub's
   `invokeExternalOperation` fails closed when policy resolution throws; the Hub
   already fails closed at `/v1/dispatch` (`503 INGRESS_NOT_CONFIGURED` /
   `RECEIPT_SIGNING_NOT_CONFIGURED` / `DEPENDENCY_UNAVAILABLE`). Reused pattern,
   no new gateway.
4. **Contract validation + fail-closed schema parsing** — the AI Hub validates
   request and response against strict schemas and throws on violation; the Hub's
   `serviceRequestEnvelopeSchema` / `signedReceiptSchema` already do the same
   (`z.strictObject`). Reused pattern.
5. **Canonical request signing** — the AI Hub's `canonicalizeServiceRequest`
   concept matches the Hub's signed governed envelope; the Hub's existing
   envelope signing is reused and no second signing scheme was introduced.

### 2.2 Compatibility requirements (must be owner-confirmed before live use)

- **Authentication model divergence.** The AI Hub connector authenticates with a
  short-lived Bearer service token; the Hub's governed ingress authenticates a
  signed governed envelope (HMAC-SHA256 over 14 fields, credential resolved by
  `serviceIdentityId`). These are incompatible and require an AI Hub PM decision
  (`AIHUB-10-CONNECTOR-CONTRACT`).
- **Identifier field names.** AI Hub `connectedSystemId` / `environmentId` /
  `organizationId` vs Hub `serviceIdentityId` / `environment` / (no product id).
  Mapping is **not assumed**; recorded as unconfirmed in
  `docs/integration/IDENTIFIER-CONVENTIONS.md`.
- **Surface divergence.** AI Hub expects `POST /v1/operations`; the Hub's
  governed ingress is `POST /v1/dispatch` and the Hub's `/v1/operations/*` routes
  are monitoring only. Recorded in `contracts/ai-hub/ai-hub-connector-contract.json`.
- **Receipt issuer/key.** AI Hub receipt issuer id, key id and rotation procedure
  are unknown; the Hub fails closed on untrusted issuer/key.

### 2.3 Security findings from the AI Hub source

- Service identities are digest-only (`isSecretDigest` requires hex-64);
  `registerServiceIdentity` rejects plaintext and empty scopes;
  `rotateServiceIdentity` rejects plaintext; `revokeServiceIdentity` sets status
  `disabled` (terminal until re-registration).
- `verifyServiceIdentityAccess` denies unknown identity, key mismatch, invalid
  digest, non-active status, expiry, and any tenant / connected-system /
  environment / scope mismatch — a fail-closed authorization check.
- The connector fails closed on request or response schema violation
  (`invalid_request` / `invalid_response`).
- **Gap:** the AI Hub's written dependency on a stable `/v1/operations` endpoint
  cannot be satisfied by the Hub as written, because the Hub has no governed
  `/v1/operations` invocation route. This is a reconciliation blocker, not a
  security defect in either system.

---

## 3. Compliance Core technology reuse

- **Access:** `thefsts/FSTS-COMPLIANCE-CORE` is not accessible (404) from this
  lane. The newest Core authority remains Core main `71221103` (from PM issue
  #11); the vendored registry under `contracts/compliance-core/core-handoff`
  (`corePinnedRegistry` `c7ac04b2`) is byte-identical to that authority and is
  re-verified by `tests/contract/cross-system-contract-validation.test.ts`.
- **Reused:** the vendored Core operation/scope registry, the six service-function
  entrypoints, the version-negotiation contract, and the receipt-trust
  vocabulary. The Hub's `packages/compliance-core-client/src/core-transport.ts`
  is the single Core transport (no competing transport or SDK).
- **No HTTP endpoint invented.** Core invocation is `CONVEX_SERVICE_FUNCTION`
  via an injected `CoreServiceInvoker`; `httpEndpointsDeclared: false`,
  `declaredHttpPaths: []`.

---

## 4. QUALIVANTA technology evaluation (including PR #37)

- **Access:** `thefsts/qualivanta` is not accessible (404) from this lane.
- **PR #37 (provider authorization and HTTP adapter):** **cannot be inspected**
  from this lane. This is recorded honestly as `INACCESSIBLE_404`; no claim is
  made about its contents, and no code was copied or mirrored from it. The Hub's
  own provider-authorization and HTTP-adapter needs are met by the existing
  governed product client and the single Core transport; no competing SDK or
  adapter was created in an attempt to replicate PR #37.
- **Reused (from Hub-side artifacts only):** the QUALIVANTA DEVELOPMENT test
  identity (`contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json`)
  and the evidence-exchange contract
  (`contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json`),
  which project the Hub's existing evidence-manifest and redaction machinery
  (`tests/certification/live/manifest.ts`). QUALIVANTA remains the owner of test
  results, evidence verification, release assurance and GOLD certification.
- **Boundary cross-reference:** AI Hub `docs/integrations/QUALIVANTA.md`
  (`ecec63b3`) documents the same authority split and the required certification
  decision fields; it is referenced from the QUALIVANTA evidence-exchange
  contract as a requirement, not a claim.

---

## 5. REGIVANTA technology evaluation

- **Access:** `thefsts/regivanta` is not accessible (404) from this lane.
- **Reused (from PM record + Hub-side artifacts only):** the REGIVANTA
  reference manifest
  (`contracts/governed-product/reference-adapters/regivanta.manifest.json`), the
  cost-ownership boundaries
  (`docs/architecture/COST-OWNERSHIP-BOUNDARIES.md`), and the shared governed
  envelope + signed-receipt contracts.
- **Preserved bridge:** per PM issue #11, REGIVANTA main `e5d4fcc1` preserves the
  direct QUALIVANTA-REGIVANTA Assurance Bridge V1
  (`docs/FSTS-ASSURANCE-BRIDGE-V1.md`, `lib/system/assurance-bridge-v1.ts`,
  `fts-assurance-bridge/v1`). The Hub does not sit between QUALIVANTA and
  REGIVANTA and does not intercept, proxy or re-route that bridge. This is
  recorded as a requirement to confirm (repo inaccessible), not a re-verified
  claim.
- **New contract:** `contracts/regivanta/regivanta-operational-ack-contract.json`
  records the Hub-side authentication and operational-acknowledgement contract,
  fail-closed with four receiving-side blockers.

---

## 6. What this lane did not do

- Did not create a competing SDK, connector, Core transport or adapter.
- Did not copy code from any counterpart repository.
- Did not claim to have inspected QUALIVANTA PR #37 (it is inaccessible).
- Did not invent an endpoint, scope, key, issuer or operation name.
- Did not read or write any counterpart database.
- Did not activate any product, deploy or spend.
