# Cross-System Integration Configuration & Handoff — Phase 9 · Chat 2

**Document ID:** `FSTS-ARMA-API-HUB-CROSS-SYSTEM-INTEGRATION-HANDOFF`
**Record version:** `1.0.0`
**Repository:** `thefsts/arma-api-hub`
**Branch:** `phase9/chat3-governed-product-implementation` (PR #8)
**Reference date:** `2026-12-23`

---

## 0. Purpose and honesty statement

This document is the **handoff index** for the Hub's cross-system integration
configuration. It ties together the three counterpart contracts, the identifier
conventions, the environment/identity bindings, and the consolidated
receiving-side blocker and owner table into one place so that a receiving-side
PM (Compliance Core, AI Hub, QUALIVANTA, REGIVANTA) or an independent verifier
(Chat 4) can find every relevant artifact without reading the whole repository.

The machine-readable companion is
`contracts/integration/cross-system-integration-config.json`.

This document **adds no endpoint, scope, identity or authority**. Every
statement below is a reference to an artifact that already exists in this
repository. Where a counterpart's contract is unconfirmed or not yet published,
this document says so and does not invent the missing piece.

### 0.1 What this handoff does NOT do

- It does **not** invent any endpoint, path, scope, identity or authority.
- It does **not** modify any counterpart repository.
- It does **not** merge to `main` or deploy to production.
- It does **not** claim live interoperability, compliance or certification.
- It does **not** create a competing SDK or a second Core transport.
- It does **not** open a direct cross-system database connection.

---

## 1. The one architectural rule

```
PRODUCT  →  GOVERNED PRODUCT CLIENT (SDK)  →  ARMA API HUB  →  COMPLIANCE CORE
```

- **Compliance Core** decides. It owns compliance state, controls, policy,
  evidence acceptance, readiness and lifecycle.
- **ARMA API Hub** transports and governs. It owns service authentication,
  routing, scope enforcement, retries, receipts and connectors.
- **Products** consume. A product reaches the Hub only, through the governed
  SDK, with a signed envelope and a credential *reference*.
- **QUALIVANTA** is the QA-evidence authority.
- **REGIVANTA** is the operational authority (observations, incidents, drift,
  remediation tracking). It is **not** the Compliance Core.
- **FSTS AI Hub** is the AI-governance authority and a **consumer** of
  compliance decisions.

---

## 2. Counterpart contract index

| System | Contract id | Version | Artifact | Invocation surface | Live interop |
| --- | --- | --- | --- | --- | --- |
| FSTS Compliance Core | `FSTS-ARMA-API-HUB-CORE-INVOCATION` | `1.0.0` | `contracts/compliance-core/core-invocation-contract.json` | `CONVEX_SERVICE_FUNCTION` (no HTTP path) | **NOT PROVEN** |
| FSTS AI Hub | `FSTS-ARMA-API-HUB-AI-HUB-CONNECTOR` | `1.0.0` | `contracts/ai-hub/ai-hub-connector-contract.json` | Hub governed ingress `POST /v1/dispatch` | **NOT PROVEN** |
| QUALIVANTA | `FSTS-ARMA-API-HUB-QUALIVANTA-DEVELOPMENT-EVIDENCE-EXCHANGE` | `1.0.0` | `contracts/governed-product/synthetic-identities/qualivanta-development.evidence-exchange.json` | evidence exchange (references + digests only) | **NOT PROVEN** |

Each counterpart keeps its **own** contract identifier and version. The Hub
does not unify them into one version.

### 2.1 Supporting documents

| Document | Purpose |
| --- | --- |
| `docs/integration/IDENTIFIER-CONVENTIONS.md` | Tenant / service / product / environment identifier conventions across the five systems. |
| `docs/integration/AI-HUB-RECONCILIATION.md` | Verified evidence for the `/v1/operations` vs `/v1/service-requests` vs `/v1/dispatch` discrepancy. |
| `docs/integration/ECOSYSTEM-INTEGRATION-MATRIX.md` | Integration readiness by system. |
| `docs/design/phase9-cross-system-interop/CONTRACT-RECONCILIATION.md` | Five-system contract reconciliation record. |
| `docs/integration/PHASE9-CONVERGENCE-HANDOFF-PR8-TO-PR10.md` | PR #8 → PR #10 convergence handoff. |
| `docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md` | QUALIVANTA evidence-exchange requirements. |

---

## 3. Identifier conventions (summary)

Full detail in `docs/integration/IDENTIFIER-CONVENTIONS.md`.

| Identifier | Schema | Pattern / enum | Binding |
| --- | --- | --- | --- |
| `tenantId` | `opaqueIdSchema` | `^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$` | Opaque; never derived from a product or service id. |
| `serviceIdentityId` | `serviceIdSchema` | `^[a-z0-9][a-z0-9-]{2,63}$` | Equals `manifest.hubRoute.routingIdentity`. |
| `productId` | `productId` | `^[a-z0-9][a-z0-9-]{2,63}$` | Equals `manifest.productId`; globally unique. |
| `environment` | `environmentSchema` | `DEVELOPMENT \| PREVIEW \| PRODUCTION` | Must equal the environment of the Hub endpoint. |

Supporting identifiers: `correlationId` (`^[A-Za-z0-9_.:-]{8,128}$`),
`idempotencyKey` (`^[A-Za-z0-9_-]{8,128}$`), `nonce`
(`^[A-Za-z0-9_-]{20,128}$`), `timestamp` (`^\d{1,16}$`), `sha256Hex`
(`^[0-9a-f]{64}$`).

### 3.1 Declared identities

| `productId` | `serviceIdentityId` | Environments | Manifest |
| --- | --- | --- | --- |
| `arma-system-360` | `svc-arma-system-360` | PREVIEW, PRODUCTION | `contracts/governed-product/reference-adapters/arma-system-360.manifest.json` |
| `arma-law-shield` | `svc-lawshield-compliance-assurance` | PRODUCTION | `contracts/governed-product/reference-adapters/lawshield.manifest.json` |
| `patches` | `svc-patches-compliance-signals` | PRODUCTION | `contracts/governed-product/reference-adapters/patches.manifest.json` |
| `qualivanta` | `svc-qualivanta-verification` | PREVIEW, PRODUCTION | `contracts/governed-product/reference-adapters/qualivanta.manifest.json` |
| `regivanta` | `svc-regivanta-operations` | PREVIEW, PRODUCTION | `contracts/governed-product/reference-adapters/regivanta.manifest.json` |
| `qualivanta-development` | `svc-qualivanta-development` | DEVELOPMENT | `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json` |

### 3.2 Known cross-system field-name divergence

The AI Hub connector carries `environmentId` and `connectedSystemId` where the
Hub envelope carries `environment` and `serviceIdentityId`, and it carries an
extra `organizationId` that the Hub envelope does not. This divergence is
**recorded, not silently mapped** — see
`docs/integration/IDENTIFIER-CONVENTIONS.md` §3.1 and the
`contractDiscrepancy.aiHubVerifiedEvidence.schemaIncompatibility` block in the
AI Hub contract.

---

## 4. Environment bindings

| Environment | Convex deployment | Team / project | Production-deployed | Sanctioned for live interop |
| --- | --- | --- | --- | --- |
| `DEVELOPMENT` | `merry-mockingbird-631` | ARMA / arma-api-hub | `false` | `false` |
| `PREVIEW` | — | — | — | `false` |
| `PRODUCTION` | — | — | — | `false` |

No environment is sanctioned for live cross-system interoperability until the
receiving-side blockers in §5 are confirmed by their owners.

---

## 5. Consolidated receiving-side blockers and owners

All blockers are `BLOCKED`. Each is owned by the receiving-side PM, not by this
lane. The Hub fails closed on every unconfirmed requirement.

### 5.1 Compliance Core (owner: Compliance Core PM)

| Blocker id | Requirement |
| --- | --- |
| `CORE-46-DEPLOYMENT` | Confirm the sanctioned Core deployment target and the sanctioned service-function invocation mechanism for live interoperability. |
| `CORE-46-AUTH-CONFIRM` | Confirm Core-side acceptance of the Hub principal + `originatingServiceIdentityId`/`tenantId` audit fields and the `approvedOriginatingIdentities` binding. |
| `CORE-46-CREDENTIAL-RESOLUTION` | Confirm the credential-reference resolution mechanism (`credentialReferences` table + out-of-band secret) and rotation procedure. |
| `CORE-46-RECEIPT-KEY` | Confirm the live Core receipt issuer, key id and overlapping rotation procedure (fixtures use synthetic material only). |

### 5.2 FSTS AI Hub (owner: FSTS AI Hub owner)

| Blocker id | Requirement |
| --- | --- |
| `AIHUB-10-CONNECTOR-CONTRACT` | Formal agreement that `POST /v1/dispatch` is the authoritative governed ingress, and reconciliation of the existing AI Hub `/v1/operations` client connector to it. |
| `AIHUB-10-ISSUER-KEY-ROTATION` | Supply the AI Hub signed-receipt issuer id, key id and rotation procedure. |
| `AIHUB-10-SERVICE-IDENTITY` | Confirm the AI Hub service identity (`routing.destination`) and its envelope-verification method for the Hub's service identity. |
| `AIHUB-10-OPERATION-NAMES` | Confirm AI Hub operation names for governed delivery (the Hub declares none). |

### 5.3 QUALIVANTA (owner: QUALIVANTA PM)

| Blocker id | Requirement |
| --- | --- |
| `QUALIVANTA-28-EVIDENCE-EXCHANGE` | Publish an evidence-ingestion contract that verifies the evidence sha256 and accepts references + digests only (no raw evidence payloads). |
| `QUALIVANTA-28-EXECUTION-REFERENCE` | Supply an execution-reference schema that accepts repository + commit + run identity and returns a stable execution ID. |
| `QUALIVANTA-28-RESULT-EXCHANGE` | Supply a verified-result endpoint/schema and confirm that QUALIVANTA — not the API Hub — records the authoritative result. |
| `QUALIVANTA-28-INTEGRATION-HEALTH` | Supply an integration-health endpoint/contract for the API Hub ↔ QUALIVANTA integration (operational signal, not a compliance claim). |

### 5.4 REGIVANTA and other systems

`thefsts/regivanta` is **not accessible** from this lane. No REGIVANTA-side
blocker id is fabricated here. The Hub's REGIVANTA reference manifest
(`contracts/governed-product/reference-adapters/regivanta.manifest.json`)
remains an unactivated reference adapter.

---

## 6. Honesty invariants

1. **ACCEPTED is not COMPLETED.** A signed receipt with status `ACCEPTED`
   records that the Hub accepted a request for governed delivery, never that the
   operation completed.
2. **No invented endpoints.** Every declared transport path is either present in
   Hub code or explicitly `null` with a fail-closed rule.
3. **No competing SDKs.** The governed product client is the only supported
   product egress; the Hub owns the only Core transport.
4. **No direct cross-system database access.** No system reads another system's
   database; all exchange is via versioned contracts.
5. **Unsupported operations fail closed.** Unconfirmed routes, issuers, keys and
   paths fail closed rather than guessing.
6. **Live interoperability is NOT PROVEN** for any counterpart until its
   receiving-side blockers are confirmed by its owner.

---

## 7. Handoff checklist for receiving-side PMs

For each counterpart, the PM confirms the items in §5 and returns:

1. The confirmed invocation surface and (if any) the confirmed path/schema.
2. The confirmed service identity and envelope-verification method.
3. The confirmed receipt issuer, key id and overlapping rotation procedure.
4. The confirmed credential-reference resolution and rotation procedure.
5. A statement of whether live interoperability may be attempted.

Until all items are confirmed, the Hub transport for that counterpart remains
fail-closed and no live interoperability is claimed.
