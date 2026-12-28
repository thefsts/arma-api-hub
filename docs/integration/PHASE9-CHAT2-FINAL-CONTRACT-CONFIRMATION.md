# Phase 9 — Chat 2 — Final Contract Confirmation (P0 Interoperability Closeout)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK)
**Branch:** `phase9/chat3-governed-product-implementation` (PR #8)
**Report date:** 2026-12-22
**Status:** CONSOLIDATED CONTRACT-CONFIRMATION REPORT — **PARTIALLY CONFIRMED / FAIL-CLOSED**

This is the single consolidated contract-confirmation report requested by the P0
closeout directive. It resolves Compliance Core issue #46 against the newest
authoritative Core contract, coordinates AI Hub issue #10 around the documented
`POST /v1/dispatch` governed ingress, reconciles the older connector paths, and
confirms service identities, authentication, credentials, operation scopes,
receipt verification and version compatibility — with exact repository SHAs and
remaining blockers.

**No live integration is activated.** Every unconfirmed live integration remains
disabled and fail-closed. No merge, deployment, activation or additional spending
was performed.

---

## 1. Exact repository SHAs (baseline for this report)

| Repository | Ref | Exact SHA | Role |
| --- | --- | --- | --- |
| `thefsts/arma-api-hub` | `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` | Hub baseline |
| `thefsts/arma-api-hub` | PR #10 (convergence candidate) | `356822c8b81d073ec01d30f400fddd20cea48dd9` | Convergence head (contains all Chat 2 artifacts) |
| `thefsts/arma-api-hub` | PR #8 (this lane) | `5a214d51cf403a3f7e89be62b318c20e63572ee5` | This lane's prior head (parent of this report) |
| `thefsts/FSTS-COMPLIANCE-CORE` | `main` (newest authority) | `71221103e6005f6d6090ebec9efbcfd4cb9b1b3f` | Core authority for #46 |
| `thefsts/FSTS-COMPLIANCE-CORE` | pinned registry | `c7ac04b2d40624bef1742f819a9f7eee43e3d12c` | Vendored registry provenance |
| `thefsts/FSTS-COMPLIANCE-CORE` | Phase 8 re-baseline | `2c8574d00cb235547fa5ae0b5b50e5ab6ac80c40` | Prior re-baseline authority |
| `thefsts/fsts-ai-hub` | `main` | `3fe0944594533685d1bd1786d42f076ae86d67d3` | AI Hub authority for #10 |
| `thefsts/regivanta` | `main` | `e5d4fcc197d27f02ed7717674d90bdf54f5ab74d` | REGIVANTA (Assurance Bridge V1 preserved) |
| `thefsts/qualivanta` | `main` | `901825cd1208db5cca1e3bbdb95985bf67306f0a` | QUALIVANTA (independent release authority) |
| `thefsts/arma-api-hub` | QA branch `phase8/qa-certification` | `2faa7bd149bf9e6762a04d2474a9dbd21c07cb49` | Independent QA lane |

**Access constraint (recorded honestly).** Only `thefsts/arma-api-hub` is
accessible to this lane. `thefsts/FSTS-COMPLIANCE-CORE#46`,
`thefsts/fsts-ai-hub#10`, `thefsts/regivanta#22` and `thefsts/qualivanta#28`
could **not** be opened. The cross-repo facts in this report come from the
FSTS MASTER PM's issue #11 records and the vendored registry blobs already
committed in `arma-api-hub`; they are not claims about repositories this lane
could edit.

---

## 2. Evidence classification (explicit labels)

| Class | What it covers here |
| --- | --- |
| **Static** | Contract JSON projections, vendored registry blobs, git SHA comparisons, the `/v1/dispatch` source contract read from `apps/api/src/app.ts` in the convergence head, and this report. |
| **Mocked / in-process** | The governed SDK, Core transport, receipt verification and conformance suites run under Vitest against synthetic fixtures (synthetic issuer/key material, never an approved identity). |
| **Live** | **NONE.** No Hub ↔ Core or Hub ↔ AI Hub live interoperability has been proven. The approved development deployment `merry-mockingbird-631` (Convex, ARMA / arma-api-hub) was **not** written to. Local automated testing is permitted but is not live deployment evidence. |

Green CI is not production certification and not live interoperability.

---

## 3. Compliance Core issue #46 — resolved against the newest authority

### 3.1 Newest authoritative Core contract

Per FSTS MASTER PM issue #11, the newest authoritative Core main is
`71221103e6005f6d6090ebec9efbcfd4cb9b1b3f`. The PM finding is decisive for the
invocation surface:

> Core main `71221103` names `service.invokeComplianceService` and the governed
> service functions. It does **not** publish an approved HTTP URL for
> Hub → Core invocation.

Consequence: **any assumed HTTP endpoint for Core invocation is eliminated.**
The sanctioned mechanism remains the Convex **service-function** surface reached
through the injected `CoreServiceInvoker`. No HTTP path is declared or invented.

The 8 vendored registry blobs under `contracts/compliance-core/core-handoff`
match Core main (verified byte-identical in the Phase 9 Core re-baseline,
`docs/architecture/PHASE9-CORE-REBASELINE.md`, DRIFT-BLOCKERS: 0). The registry
counts are unchanged: **26** operations / **19** routable / **7** unroutable,
**22** Core scopes, **8** Hub scopes, **11** governed actions.

### 3.2 What is confirmed vs still blocked

**Confirmed (static):**

- Invocation surface = `CONVEX_SERVICE_FUNCTION`; `httpEndpointsDeclared: false`;
  `declaredHttpPaths: []`.
- Declared entrypoints: `service.invokeComplianceService`,
  `service.describeComplianceService`, `service.getComplianceServiceContract`,
  `service.complianceServiceHealth`, `service.complianceServiceReadiness`,
  `service.registerComplianceServiceContracts`.
- The 8 vendored registry blobs are byte-identical to Core main `71221103`.
- Hub wire, Core API and schema versions are three distinct axes (§8).

**Still blocked (receiving side, `CORE-46-*` in
`contracts/compliance-core/core-invocation-contract.json`):**

| Blocker | Owner | Status | Detail |
| --- | --- | --- | --- |
| `CORE-46-DEPLOYMENT` | Compliance Core PM (#46) | BLOCKED | Sanctioned Core deployment target and invocation mechanism for live interoperability. The canonical Core development deployment `dusty-kookabura-339` reports **Never deployed**; the only approved development environment is Convex ARMA / arma-api-hub / `merry-mockingbird-631`. |
| `CORE-46-AUTH-CONFIRM` | Compliance Core PM (#46) | BLOCKED | Core-side acceptance of the Hub principal + `originatingServiceIdentityId`/`tenantId` audit binding (`approvedOriginatingIdentities`). |
| `CORE-46-CREDENTIAL-RESOLUTION` | Compliance Core PM (#46) | BLOCKED | Credential-reference resolution mechanism (`credentialReferences` table + out-of-band secret) and rotation procedure. |
| `CORE-46-RECEIPT-KEY` | Compliance Core PM (#46) | BLOCKED | Live Core receipt issuer, key id and overlapping rotation (fixtures use synthetic material only). |

Until these clear, the Core transport **fails closed**
(`CORE_ENDPOINT_UNCONFIRMED` / `createUnconfirmedCoreTransport`).

---

## 4. AI Hub issue #10 — coordination around `/v1/dispatch`

### 4.1 The three surfaces (reconciled, not conflated)

| Surface | Side | Role | Confirmed |
| --- | --- | --- | --- |
| `POST /v1/dispatch` | **ARMA API HUB (server)** | Hub **governed ingress** — the documented endpoint the Hub exposes for signed governed requests | Requested; **not yet formally confirmed** |
| `POST /v1/operations` | **FSTS AI HUB (client connector)** | AI Hub's **existing connector** call (credential references + short-lived service token) per AI Hub main `3fe09445` | No |
| `/v1/service-requests` | proposed | Older proposed governed service-request delivery path | No |

### 4.2 The Hub's governed ingress — `POST /v1/dispatch`

Read from `apps/api/src/app.ts` in the convergence head `356822c8`:

- **Request shape:** `{ envelope: GovernedRequest, body: string }`.
- **Success:** **HTTP 202** with a strict `SignedReceipt` body
  (`subjectType: SERVICE_REQUEST`, `status: ACCEPTED | DUPLICATE`,
  `accepted: true`) and headers `x-arma-trace-id`, `x-arma-job-id`,
  `x-arma-receipt-status`.
- **Authentication:** signed governed envelope (HMAC-SHA256 over the canonical
  envelope); credential resolved by `serviceIdentityId` (never a caller-supplied
  key id); environment binding; clock-skew bound; **durable idempotency** on
  `requestId` (a replayed envelope is acknowledged as a signed `DUPLICATE`
  receipt and can never cause a second dispatch — the volatile nonce guard
  applies only on `/v1/validate`).
- **Authorization:** `deriveHubScope(action)` must resolve to exactly one
  least-privilege Hub scope, else `400 UNKNOWN_OPERATION`.
- **Fail-closed:** `503 INGRESS_NOT_CONFIGURED` / `503 RECEIPT_SIGNING_NOT_CONFIGURED`
  / `503 DEPENDENCY_UNAVAILABLE` — the Hub never accepts unacknowledgeable work
  and fails closed **before** the durable enqueue if it has no receipt signer.

### 4.3 The Hub's `/v1/operations/*` routes are monitoring, not invocation

The Hub also exposes `POST /v1/operations/events`, `GET /v1/operations/events`,
`GET /v1/operations/readiness`, and `GET /v1/operations/metrics` behind an
operator token. These are an **authenticated monitoring / operations surface**
and are **not** a governed invocation endpoint. They must not be conflated with
the AI Hub's existing `POST /v1/operations` connector path or with the Hub's
`POST /v1/dispatch` governed ingress.

### 4.4 Formal agreement requested

AI Hub issue #10 comment `7969683792` documents the actual `/v1/dispatch` signed
ingress (per PM closeout 2026-12-22T23:05:06Z), but **authority and client
alignment still need formal confirmation**. This lane formally requests the AI
Hub PM to:

1. Confirm in writing that `POST /v1/dispatch` (request `{ envelope, body }`;
   202 + signed receipt) is the authoritative governed ingress for
   AI Hub → API Hub delivery; and
2. Reconcile the AI Hub's existing `POST /v1/operations` connector to it — or,
   if the AI Hub intends to keep its own connector and have the Hub call it,
   state the exact contract of `/v1/operations`.

Items to confirm: authoritative surface and direction (who calls whom); base
URL, environment and apiVersion per side; service identities and the
credential-reference / short-lived-token mechanism vs the signed governed
envelope; signed-receipt issuer, key id and overlapping rotation; operation
names (the Hub declares none); and cost-event reference correlation
(`correlationId` / `causationId` / `idempotencyKey`).

**Status:** `REQUESTED_NOT_YET_CONFIRMED`. The Hub stays **fail-closed**
(`routing.httpPath: null`, `operationNames.declared: []`). No adapter sends a
request to any of `/v1/dispatch`, `/v1/operations` or `/v1/service-requests`
until the owner confirms the contract.

### 4.5 AI Hub blockers (`AIHUB-10-*`)

| Blocker | Owner | Status | Detail |
| --- | --- | --- | --- |
| `AIHUB-10-CONNECTOR-CONTRACT` | AI Hub PM (#10) | BLOCKED | Formal agreement that `/v1/dispatch` is the governed ingress and reconciliation of the existing `/v1/operations` connector; exact base URL, environment, apiVersion, shape not visible. |
| `AIHUB-10-ISSUER-KEY-ROTATION` | AI Hub PM (#10) | BLOCKED | AI Hub signed-receipt issuer id, key id and rotation procedure. |
| `AIHUB-10-SERVICE-IDENTITY` | AI Hub PM (#10) | BLOCKED | AI Hub service identity (`routing.destination`) and its envelope-verification method. |
| `AIHUB-10-OPERATION-NAMES` | AI Hub PM (#10) | BLOCKED | AI Hub operation names for governed delivery (Hub declares none). |

---

## 5. Service identities (confirmed)

- **Hub → Core principal:** the Hub always authenticates to Core as its own
  principal `CoreEndpointContract.serviceIdentityId`
  (`CoreInvocationBase.serviceIdentityId`).
- **Originating signed identity:** `GovernedRequest.serviceIdentityId` travels
  separately as `originatingServiceIdentityId` (+ `tenantId`) for audit and
  attribution — never as the Hub's own Core principal.
- **Approved binding:** `CoreServiceTransportConfig.approvedOriginatingIdentities`
  (`{ serviceIdentityId, tenantIds[] }[]`, trusted configuration, never caller
  assertions). Unapproved identity → `AUTHENTICATION_FAILED`; unapproved tenant
  → `TENANT_DENIED`; malformed binding → `CORE_ORIGINATING_BINDING_INVALID`.
- **Legacy single-identity mode:** when `approvedOriginatingIdentities` is
  omitted, the signed identity must equal `endpoint.serviceIdentityId`
  (fail closed).
- **Product identities:** the 5 reference manifests and the synthetic
  QUALIVANTA development identity (`qualivanta-development`, routing identity
  `svc-qualivanta-development`, `DEVELOPMENT` only, `secretMaterial: false`,
  `referenceScheme: hub-keyid`) are present. No production identity was created
  or activated.
- **Human roles preserved:** FSTS_OWNER (Curtis Weems) and FSTS_SUPER_ADMIN
  (Justin Thomas, full administrative and QA rights); verified identity, MFA,
  server-side authorization, per-actor audit and independent release
  verification preserved. No separate Clerk app or frontend for the headless Hub.

---

## 6. Authentication (confirmed)

- **Product → Hub:** signed governed envelope — HMAC-SHA256 over the canonical
  envelope, `keyId` is a reference only, no secret material in the envelope,
  freshness + nonce, `bodyHash` = SHA-256 of the exact raw body bytes, idempotency
  binding on mutating operations. Unknown fields rejected (`z.strictObject`).
- **Hub → Core:** Convex service-function invocation through the injected
  `CoreServiceInvoker`; the transport never opens a Convex client or DB
  connection. HTTP paths are only accepted for an explicitly confirmed
  `HTTP_GATEWAY` surface; none is invented.
- **Ingress hardening on `/v1/dispatch`:** environment binding, clock-skew bound
  (`MAX_CLOCK_SKEW_MS`), timing-safe signature compare, durable idempotency on
  `requestId`, least-privilege scope derivation.

---

## 7. Credentials (confirmed)

- **Stored:** `credentialReference` — an opaque **name only**. Secret material
  is rejected at validation (`CREDENTIAL_REFERENCE_PATTERN`).
- **Resolution:** out-of-band by the invoker owner (Core `credentialReferences`
  table + environment). The transport never resolves, stores or logs the secret;
  it passes only the reference.
- **Expiry / revocation:** `CREDENTIAL_EXPIRED` / `CREDENTIAL_REVOKED`
  (Core-side, TERMINAL) — these are canonical Core codes and are **not** aliased.
- **Secret material in git:** false. All fixtures use synthetic material.
- **On `/v1/dispatch`:** the credential is bound to the service identity
  (`resolveGovernedSecret(serviceIdentityId)`), never to a caller-supplied key
  id; unknown identity → `401 CREDENTIAL_UNKNOWN`.

---

## 8. Operation scopes (confirmed)

- **Registry:** 26 Core operations, **19 routable** (non-empty `hubScopes`),
  **7 unroutable** (empty `hubScopes`): `exception.request`, `exception.decide`,
  `remediation.create`, `remediation.action.record`, `remediation.close`,
  `remediation.reopen`, `readiness.snapshot.record`. The 7 unroutable operations
  were **not** made routable; no unmapped operation was activated.
- **Scopes:** 22 Core scopes, 8 Hub scopes, 11 governed actions.
- **Authorization on `/v1/dispatch`:** `deriveHubScope(action)` returns the
  single Hub scope whose `hubScopeToCoreScopes` contains all
  `binding.requiredCoreScopes`, else `null` → `400 UNKNOWN_OPERATION`.
- **Denial vocabulary (closed):** 42 Core codes + 17 Hub codes = 57 mapped
  entries; unknown code → `UPSTREAM_UNAVAILABLE` / TERMINAL (fail closed). The
  Hub's own admission codes are normalised through
  `contracts/governed-product/hub-api-error-alias.json` (30 aliases) →
  `normalizeHubErrorCode()`.

---

## 9. Receipt verification (confirmed)

- **Contract:** `signedReceiptSchema` + `verifySignedReceipt` /
  `buildSignedReceipt` / `computeReceiptHash`
  (`packages/compliance-core-client/src/core-transport.ts`).
- **Algorithm:** HMAC-SHA256; `receiptHash` = SHA-256 of the canonical receipt
  body; `signature` = HMAC-SHA256 over `receiptHash`.
- **Verification order:** well-formedness → `schemaVersion` → issuer trust →
  key trust → request-id binding → correlation binding → body-hash binding →
  receipt hash → signature → status consistency → freshness.
- **Constants:** `RECEIPT_SCHEMA_VERSION = 1.0.0`,
  `RECEIPT_DEFAULT_MAX_AGE_MS = 300000`, `RECEIPT_FUTURE_SKEW_MS = 30000`,
  `RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION = true`.
- **Statuses:** `ACCEPTED`, `DUPLICATE` (`accepted: true` — acceptance only) vs
  `REJECTED`, `DEAD_LETTERED` (`accepted: false` — terminal).
- **Failure reasons:** `RECEIPT_MALFORMED`, `RECEIPT_SCHEMA_VERSION_UNSUPPORTED`,
  `RECEIPT_ISSUER_UNTRUSTED`, `RECEIPT_KEY_UNTRUSTED`,
  `RECEIPT_REQUEST_BINDING_MISMATCH`, `RECEIPT_CORRELATION_MISMATCH`,
  `RECEIPT_BODY_HASH_MISMATCH`, `RECEIPT_HASH_MISMATCH`,
  `RECEIPT_SIGNATURE_INVALID`, `RECEIPT_STATUS_INCONSISTENT`, `RECEIPT_STALE`.
- **Trust:** trusted issuer and trusted key id required; overlapping rotation so
  an in-flight receipt is never orphaned. Live issuer/key for both Core and AI
  Hub are **unconfirmed** (`CORE-46-RECEIPT-KEY`, `AIHUB-10-ISSUER-KEY-ROTATION`).
- **Honesty invariant:** `ACCEPTED != COMPLETED`; `RECEIVED != APPLIED`.

---

## 10. Version compatibility (confirmed)

Three **distinct** axes, never conflated:

| Axis | Owner | Current |
| --- | --- | --- |
| Hub wire version | ARMA API HUB | `1.0.0` / `v1` |
| Core API version | Compliance Core | `v1` (from vendored registry) |
| Schema version | `packages/contracts` | `1.0.0` |

- `contractVersion` `1.0.0`, `supportedApiVersions` `["v1"]`,
  `wireToCoreVersion` `{ "1.0.0": "v1", "1.1.0": "v1" }`.
- Unsupported version fails closed (`UNSUPPORTED_VERSION`); contract-version
  mismatch `CORE_CONTRACT_VERSION_UNSUPPORTED`; API-version mismatch
  `CORE_API_VERSION_UNSUPPORTED`. No silent downgrade or implicit upgrade.
- A Hub wire version never implies a Core API version and vice-versa; each axis
  is checked against its own declared authority.

---

## 11. Remaining blockers (consolidated)

**Compliance Core #46 (receiving side, all BLOCKED):**
`CORE-46-DEPLOYMENT`, `CORE-46-AUTH-CONFIRM`, `CORE-46-CREDENTIAL-RESOLUTION`,
`CORE-46-RECEIPT-KEY`.

**AI Hub #10 (receiving side, all BLOCKED):**
`AIHUB-10-CONNECTOR-CONTRACT` (includes the `/v1/dispatch` formal-agreement
request), `AIHUB-10-ISSUER-KEY-ROTATION`, `AIHUB-10-SERVICE-IDENTITY`,
`AIHUB-10-OPERATION-NAMES`.

**Live interoperability:** NOT PROVEN. Both transports fail closed until the
receiving-side blockers clear.

**Other cross-system dependencies:**

- **REGIVANTA #22 / QUALIVANTA #28:** inaccessible from this lane; documented as
  blocked. The direct QUALIVANTA–REGIVANTA Assurance Bridge V1
  (`fts-assurance-bridge/v1`) is preserved and must not be rerouted through the
  Hub without approved architecture review.
- **Resend #14:** versioned contract coordinated with Chat 3; no duplicate
  implementation in this lane.
- **Cost-event references:** the Hub owns external API/connector/webhook cost;
  the AI Hub owns model/token/agent cost; REGIVANTA owns allocation/margin. The
  AI Hub references the Hub's authoritative cost event by `apiHubCostEventId`
  (no monetary amount, no re-pricing, no second authoritative charge).

---

## 12. Cross-chat dependencies

- **Chat 1 (convergence steward):** owns `apps/api/**`, `apps/worker/**`,
  `convex/**`; the `/v1/dispatch` ingress, durable queue and receipt signer are
  Chat 1's composition. This lane supplies the contract artifacts and the
  governed SDK; no worker/runtime edits were made here.
- **Chat 3:** product portfolio and Resend handoff; no overlap with this lane's
  contract artifacts.
- **Chat 4 (QA):** independent exact-head certification; this report claims
  neither compliance nor certification.
- **PM / peer PMs:** formal agreement on `/v1/dispatch` (AI Hub PM) and the four
  Core #46 confirmations (Compliance Core PM).

---

## 13. What this lane did NOT do (constraints honoured)

- Did **not** rebuild or port the already-incorporated contract artifacts (they
  are in convergence PR #10).
- Did **not** create a competing AI Hub connector, a parallel route, or a
  fallback/alias/dual-path transport.
- Did **not** invent an endpoint, scope, key, issuer, operation name or
  authority.
- Did **not** conflate the Hub's `/v1/operations/*` monitoring routes with a
  governed invocation endpoint.
- Did **not** merge, deploy, activate, force-push, delete a branch, or spend.
- Did **not** create a separate hosted sandbox, replacement database or paid
  infrastructure. The only approved development environment is Convex ARMA /
  arma-api-hub / `merry-mockingbird-631`; it was not written to.
- Did **not** modify `apps/worker/**`, `apps/api/**`, `convex/**`, operational
  monitoring, or Chat 4 certification.

---

## 14. Files changed by this report

- `contracts/compliance-core/core-invocation-contract.json` — newest Core
  authority `71221103`, `newestCoreAuthority` note (service functions, not an
  HTTP URL), `versionCompatibility.versionAxes` (three distinct axes),
  `reviewedAgainst` (Hub main, PR #10 head, Core main, pinned registry,
  re-baseline) and `confirmationStatus`.
- `contracts/ai-hub/ai-hub-connector-contract.json` — three-surface
  `contractDiscrepancy` (`/v1/dispatch` governed ingress, `/v1/operations`
  existing AI Hub connector, `/v1/service-requests` older proposal),
  `hubGovernedIngress`, `hubOperationsMonitoringRoutes` (monitoring, not
  invocation), `formalAgreementRequest`, updated `AIHUB-10-CONNECTOR-CONTRACT`
  blocker and `reviewedAgainst` (incl. AI Hub main `3fe09445`).
- `docs/integration/AI-HUB-RECONCILIATION.md` — `/v1/dispatch` governed ingress,
  the `/v1/operations/*` monitoring distinction, the AI Hub `/v1/operations`
  connector, and the formal-agreement item.
- `docs/integration/PHASE9-CHAT2-FINAL-CONTRACT-CONFIRMATION.md` — this report.
