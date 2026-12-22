# AI Hub Integration — Reconciliation (Chat 2)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK)
**Coordinate against:** `thefsts/fsts-ai-hub` issue #10 (proposed service-request
delivery interface)

> **Access constraint (recorded honestly).** Only `thefsts/arma-api-hub` is
> accessible to this lane. `thefsts/fsts-ai-hub` — including issue #10 and the
> existing `/v1/operations` connector — **could not be inspected**. Every
> statement below about the AI Hub side is therefore a *requirement or a
> question*, not a claim about what the AI Hub repository currently contains.
> Nothing here invents an endpoint, a scope, a key, or an authority that is not
> already present in `arma-api-hub`. The reconciliation is **blocked on
> AI-Hub-side confirmation** and is documented as such.

---

## 1. Architectural boundary (authoritative — do not duplicate)

The unified FSTS architecture assigns cost and governance authority as follows:

| System | Owns |
| --- | --- |
| **ARMA API Hub** | Governed integration, service authentication, transport, external connectors, **external API costs**. |
| **FSTS AI Hub** | AI governance, models, tokens, agents, **AI execution costs**. |
| **Compliance Core** | Compliance frameworks, controls, policies, compliance decisions. |
| **QUALIVANTA** | Verified QA evidence, testing, release assurance, GOLD certification. |
| **REGIVANTA** | Operational oversight, incidents, risk, drift, financial governance. |

The API Hub **must not** recreate AI model/provider routing, token accounting, or
AI cost authority. The AI Hub **must not** recreate API billing, connector
quota, webhook cost, or external vendor charge. When an AI execution calls an
external API through the Hub, the AI Hub **references** the API Hub's
authoritative cost event; it never emits a second authoritative vendor charge.

This boundary is already encoded inside `arma-api-hub`:

- `packages/contracts/src/cost.ts` — `aiExecutionCostReferenceSchema`
  (`sourceHub: 'FSTS_AI_HUB'`, carries **no monetary amount**).
- `docs/architecture/COST-OWNERSHIP-BOUNDARIES.md` — single ordered flow; the
  AI Hub associates, the API Hub owns the charge.
- `docs/architecture/API-COST-AND-USAGE-GUARD.md` — the AI Hub handoff contract.
- `docs/decisions/0004-cost-ownership-and-normalized-events.md` — the ADR.
- `contracts/cost/apiHub.aiExecutionCostReference.example.json` — sanitized
  fixture.

---

## 2. What exists in `arma-api-hub` today (verified)

| Artifact | Role | Status |
| --- | --- | --- |
| `aiExecutionCostReferenceSchema` (`packages/contracts/src/cost.ts`) | Versioned AI Hub → API Hub cost reference; references an API Hub cost event, no monetary field. | **Present, tested.** |
| `contracts/cost/apiHub.aiExecutionCostReference.example.json` | Sanitized fixture for the reference contract. | **Present.** |
| `contracts/events/apiHub.connector.health.json` | Connector health event shape (`connectorId`, `status`, `checkedAt`, `killSwitchEngaged`, `dependencyCount`). | **Present.** |
| `contracts/api/apiHub.receipt.verify.json` | Receipt verification request shape (`receiptId`, `subjectId`, `subjectType`, `receiptHash`, `issuer`). | **Present.** |
| `contracts/receipts/signed-receipt.example.json` | Signed acceptance receipt shape. | **Present.** |
| `packages/compliance-core-client/src/core-transport.ts` | Shared signed-receipt verification primitives (`verifySignedReceipt`, `buildSignedReceipt`, `computeReceiptHash`). | **Present, tested.** |
| `contracts/governed-product/fixtures/v1.0.0/**` | Versioned fixtures (signed receipts, health, readiness) for consumer systems. | **Present, tested.** |
| `contracts/ai-hub/ai-hub-connector-contract.json` | Reconciled record of the API Hub side of the connector: canonical request format, receipt trust, accepted-vs-completed, cost references, receiving-side blockers. | **Present (derived).** |
| `contracts/governed-product/fixtures/v1.0.0/aihub-receipt.{accepted,duplicate,rejected}.json` | SYNTHETIC AI Hub boundary receipts. | **Present, tested.** |
| `contracts/governed-product/fixtures/v1.0.0/aihub-cost-reference.json` | AI Hub cost-event reference fixture (no monetary amount). | **Present, tested.** |

**The Hub's governed ingress is `POST /v1/dispatch`.** The convergence head
(`apps/api/src/app.ts`) exposes the following HTTP surface: `GET /healthz`,
`GET /readyz`, `GET /v1/health`, `GET /v1/metrics`, `POST /v1/validate`, and
`POST /v1/dispatch`. `/v1/dispatch` accepts `{ envelope: GovernedRequest, body: string }`
and, on success, returns **HTTP 202** with a strict `SignedReceipt` body
(`subjectType: SERVICE_REQUEST`, `status: ACCEPTED | DUPLICATE`, `accepted: true`)
and headers `x-arma-trace-id`, `x-arma-job-id`, `x-arma-receipt-status`. It
authenticates the signed governed envelope, resolves the credential by
`serviceIdentityId` (never a caller-supplied key id), enforces environment
binding and clock skew, authorizes via `deriveHubScope(action)`, and fails
closed with `503 INGRESS_NOT_CONFIGURED` / `503 RECEIPT_SIGNING_NOT_CONFIGURED`
/ `503 DEPENDENCY_UNAVAILABLE` when it cannot durably enqueue or sign a receipt.

**The Hub's `/v1/operations/*` routes are monitoring, not invocation.** The Hub
also exposes `POST /v1/operations/events`, `GET /v1/operations/events`,
`GET /v1/operations/readiness`, and `GET /v1/operations/metrics` behind an
operator token. These are an authenticated **monitoring / operations** surface
and are **not** a governed invocation endpoint. They must not be conflated with
the AI Hub's existing `POST /v1/operations` connector path or with the Hub's
`POST /v1/dispatch` governed ingress.

**The AI Hub's existing connector is `POST /v1/operations`.** Per AI Hub main
`3fe0944594533685d1bd1786d42f076ae86d67d3`, the AI Hub's existing connector
calls `POST /v1/operations` with credential references and a short-lived service
token. That is a client-side connector path in the AI Hub repository and is not
hosted by the Hub. This lane did **not** create a competing connector.

---

## 3. Reconciliation items (against AI Hub issue #10)

Each item states the requirement the API Hub can satisfy and the question that
must be answered on the AI Hub side before any live integration.

### 3.0 Formal agreement on `/v1/dispatch` as the governed ingress

- **API Hub position:** `POST /v1/dispatch` is the Hub's documented governed
  ingress (request `{ envelope, body }`; 202 + signed receipt). AI Hub issue #10
  comment `7969683792` documents this signed ingress. Authority and client
  alignment still require **formal confirmation** from the AI Hub PM.
- **Formal agreement requested:** the AI Hub PM is asked to confirm in writing
  that `POST /v1/dispatch` is the authoritative governed ingress for
  AI Hub \u2192 API Hub delivery, and to reconcile the AI Hub's existing
  `POST /v1/operations` connector to it (or, if the AI Hub intends to keep its
  own connector and have the Hub call it, to state the exact contract of
  `/v1/operations`).
- **Status:** `REQUESTED_NOT_YET_CONFIRMED`. The Hub stays fail-closed
  (`routing.httpPath: null`, `operationNames.declared: []`) until confirmed.

### 3.1 Existing `/v1/operations` connector

- **API Hub position:** the Hub will not introduce a second, competing connector
  or an unapproved breaking contract. The existing `/v1/operations` connector is
  the AI Hub's surface; the API Hub is a *consumer/peer*, not a replacement.
- **Blocked question:** the exact request/response shape, authentication, and
  version of `/v1/operations` are not visible from this repo. Confirm them from
  `fsts-ai-hub` issue #10 before any code is written against them.

### 3.2 Proposed service-request delivery interface

- **API Hub position:** any Hub → AI Hub delivery must reuse the existing
  governed envelope and the shared signed-receipt contract — not a new bespoke
  protocol. The API Hub's own `ComplianceCoreTransport` /
  `HttpHubTransport` are the reference implementations of the delivery +
  receipt pattern.
- **Requirement:** the AI Hub must publish an owner-confirmed endpoint contract
  (base URL, explicit paths, environment, apiVersion) before the Hub will call
  it. No default path is assumed.

### 3.3 Service authentication and signed envelopes

- **API Hub position:** the Hub authenticates to the AI Hub with a service
  identity and a signed governed envelope (14 signed fields, HMAC-SHA256,
  canonicalized payload, payload hash, nonce, freshness, idempotency).
- **Requirement:** the AI Hub must define how it verifies the Hub's service
  identity and the envelope signature.

### 3.4 Signed acceptance receipts

- **API Hub position:** the AI Hub must return a **signed acceptance receipt**
  (`signedReceiptSchema`) for every accepted delivery. The API Hub verifies it
  with `verifySignedReceipt` — issuer trust, key trust, request binding,
  correlation, body hash, receipt hash, signature, status consistency, and
  freshness.
- **Invariant:** `ACCEPTED` is acceptance for processing, **never** completed
  execution and never a compliance verdict (`RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION`).
  `REJECTED` / `DEAD_LETTERED` receipts are terminal failures.

### 3.5 Trusted issuers, keys, and credential rotation

- **API Hub position:** receipt verification requires a trusted issuer, a
  trusted key id, and a secret resolved out-of-band. The shared
  `ReceiptVerificationConfig` supports `expectedIssuer`, `expectedKeyId`, and
  `secret`.
- **Requirement:** the AI Hub must publish its trusted issuer id, key id, and a
  rotation procedure. The API Hub will not accept an untrusted issuer or key
  (`RECEIPT_ISSUER_UNTRUSTED` / `RECEIPT_KEY_UNTRUSTED`). Rotation must overlap
  so an in-flight receipt is never orphaned.

### 3.6 Correlation, causation, and idempotency identifiers

- **API Hub position:** every delivery carries `correlationId` and `causationId`
  (optional) and an `idempotencyKey`. The signed receipt must echo the
  `correlationId` and bind the `requestId` and body hash.
- **Requirement:** the AI Hub must honour idempotency on the `idempotencyKey`
  and return `DUPLICATE` for a replay, not a second side effect.

### 3.7 API Hub authoritative external cost-event references

- **API Hub position:** the API Hub is the authoritative source for external API
  cost. The AI Hub references the API Hub cost event via
  `aiExecutionCostReferenceSchema` — **no monetary amount**, no re-pricing, no
  second authoritative charge. This prevents duplicate authoritative cost events.
- **Requirement:** the AI Hub must accept a reference by `apiHubCostEventId`
  and must never emit a competing vendor charge for the same call.

---

## 4. What this lane did NOT do

- Did **not** create a competing AI Hub connector.
- Did **not** introduce an unapproved breaking contract.
- Did **not** invent an AI Hub endpoint, key, issuer, or scope.
- Did **not** duplicate AI routing or AI cost authority.
- Did **not** activate any product or deploy to production.

---

## 5. Reconciled connector contract (API Hub side complete)

`contracts/ai-hub/ai-hub-connector-contract.json` records, as a projection of
contracts that already exist in this repo:

- **Canonical connector request format** = the existing `serviceRequestEnvelopeSchema`
  (signed governed envelope, 14 signed fields, HMAC-SHA256, body hash,
  idempotency binding). No bespoke protocol and no second envelope shape.
- **Signed receipt trust** = `signedReceiptSchema` + `verifySignedReceipt`
  (issuer trust, key pinning, request/correlation/body-hash binding, receipt
  hash, signature, status consistency, freshness, and `schemaVersion`
  compatibility).
- **Accepted-versus-completed semantics** = `RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION`;
  `ACCEPTED` / `DUPLICATE` are acceptance for processing only (`accepted: true`),
  `REJECTED` / `DEAD_LETTERED` are terminal (`accepted: false`). Completion is a
  separate AI Hub signal and is never inferred from a receipt.
- **Cost-event references** = `aiExecutionCostReferenceSchema` (no monetary
  amount, `sourceHub: FSTS_AI_HUB`), referencing the API Hub's authoritative
  cost event.

Versioned fixtures for all of the above are committed under
`contracts/governed-product/fixtures/v1.0.0/` (AI Hub receipts use a clearly
labelled SYNTHETIC issuer/key, never an approved AI Hub identity).

## 6. Blocked dependency

**AI Hub issue #10 (`thefsts/fsts-ai-hub/issues/10`) is inaccessible from this
lane.** The `/v1/operations` connector shape, the AI Hub service identity, its
receipt issuer/key material, its operation names, and its rotation procedure
must be supplied by the AI Hub owner before live integration can be implemented.
Formal agreement that `POST /v1/dispatch` is the authoritative governed ingress
\u2014 and reconciliation of the existing `POST /v1/operations` connector to it \u2014 is
requested from the AI Hub PM and is **not yet confirmed** (see
`contractDiscrepancy.formalAgreementRequest` in
`contracts/ai-hub/ai-hub-connector-contract.json`). These are recorded as
`receivingSideBlockers` (`AIHUB-10-CONNECTOR-CONTRACT`,
`AIHUB-10-ISSUER-KEY-ROTATION`, `AIHUB-10-SERVICE-IDENTITY`,
`AIHUB-10-OPERATION-NAMES`). Until then the API Hub side is complete and tested
against the shared contracts, and fails closed on any unconfirmed AI Hub
endpoint or untrusted receipt.
