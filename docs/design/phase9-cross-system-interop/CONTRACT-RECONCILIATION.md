# P0 Cross-System Contract Interoperability — Shared Contract Reconciliation

**Document ID:** `FSTS-CROSS-SYSTEM-CONTRACT-RECONCILIATION`
**Record version:** `1.0.0`
**Lane:** Phase 9 — Chat 3 — P0 Cross-System Contract Interoperability
**Owner:** FSTS Platform / Chat 3 (AI #3)
**Branch:** `phase9/chat3-cross-system-interop`
**Base:** `origin/phase9/final-api-hub-convergence` @ `fbe31313e09c3f0ba68edb541ea6bdb769b9205e`

---

## 0. Purpose and honesty statement

This record reconciles the **existing** governed-product SDK
(`@fsts/governed-product-client`, `@fsts/governed-product-adapters`,
`@fsts/governed-product-conformance`) against the **current, independently
versioned** contracts of five systems:

| # | System | Repository | Inspected at |
| --- | --- | --- | --- |
| 1 | FSTS Compliance Core | `thefsts/FSTS-COMPLIANCE-CORE` | `c7ac04b2d40624bef1742f819a9f7eee43e3d12c` (vendored handoff registry) |
| 2 | ARMA API Hub | `thefsts/arma-api-hub` | `fbe31313e09c3f0ba68edb541ea6bdb769b9205e` |
| 3 | QUALIVANTA | `thefsts/qualivanta` | PR #32 @ `88174e11ce6faf7b50bbf7d9c40ebb652088db55` |
| 4 | REGIVANTA | `thefsts/regivanta` | PR #29 @ `3aaa8ccb7c5fec2dd686541f277f7cf5b3b7914e` |
| 5 | FSTS AI Hub | `thefsts/fsts-ai-hub` | PR #6 @ `cc86fae5bcf90c311a4299bc72bf91d448ce3c90` |

Every statement below is grounded in a file that was read in that repository at
that revision. Where a system's contract is **unconfirmed**, **pending**, or
**not yet published**, this record says so and does **not** invent the missing
piece. No external repository was modified.

### 0.1 What this record does NOT do

- It does **not** unify the five contract versions into one. Each system keeps
  its own version identifier and its own authority.
- It does **not** grant the SDK, the API Hub, or any product a new authority.
- It does **not** claim any system is compliant or certified.
- It does **not** replace the direct QUALIVANTA ↔ REGIVANTA Assurance Bridge.

---

## 1. The one architectural rule (unchanged, re-asserted)

```
PRODUCT  →  GOVERNED SDK  →  ARMA API HUB  →  FSTS COMPLIANCE CORE
```

- **Compliance Core** decides. It owns compliance state, controls, policy,
  evidence acceptance, readiness and lifecycle.
- **ARMA API Hub** transports and governs. It owns service authentication,
  routing, scope enforcement, retries, receipts, connectors.
- **Products** consume. A product reaches the Hub only, through the governed
  SDK, with a signed envelope and a credential *reference*.
- **QUALIVANTA** is the QA-evidence authority. It produces verified QA evidence
  and release assurance (`GOLD` is *release assurance*, never an external
  accreditation).
- **REGIVANTA** is the **operational** authority. It owns operational
  observations, incidents, drift detection and remediation *tracking*. It is
  **not** the Compliance Core and does **not** decide compliance.
- **FSTS AI Hub** is the AI-governance authority and the **consumer** of
  compliance decisions. It enforces a decision; it does **not** issue one.

---

## 2. Independent contract versions (preserved, not merged)

| System | Contract identifier | Version | Status | Authority over |
| --- | --- | --- | --- | --- |
| Compliance Core | `FSTS-COMPLIANCE-CORE-LIVE-SERVICE` | `1.0.0` (apiVersion `v1`) | **LIVE SERVICE** (Convex service functions) | compliance state, decisions, evidence acceptance |
| Compliance Core (wire) | `wireToCoreVersion` | `{"1.0.0":"v1","1.1.0":"v1"}` | published | wire ↔ core version mapping |
| ARMA API Hub (governed product) | `FSTS-GOVERNED-PRODUCT-MANIFEST` | `1.0.0` | frozen, amended (AMENDMENTS 1–4) | declaration of intent + constraints |
| ARMA API Hub (envelope) | 14 signed fields, HMAC-SHA256 | `apiVersion 1.0.0 \| 1.1.0` | frozen | request integrity, freshness, replay |
| ARMA API Hub (operation binding) | `FSTS-GOVERNED-PRODUCT-OPERATION-HUB-SCOPE-BINDING` | `1.0.0` | generated from Core registry | which Hub scope authorizes which Core operation |
| QUALIVANTA (compliance) | `COMPLIANCE_CONTRACT_VERSION` | `1.0.0` | published in PR #32 | QA evidence metadata, control coverage, release package |
| QUALIVANTA ↔ REGIVANTA | `fts-assurance-bridge/v1` | `v1` | **DRAFT** — awaiting QUALIVANTA owner sign-off | GOLD baseline, retest request, retest result |
| REGIVANTA (Core exchange) | `regivanta.compliance-core-exchange.v1` | `v1` | **`PENDING_COMPLIANCE_CORE_PM_SPEC`** | internal canonical projection only — **no wire binding** |
| FSTS AI Hub (compliance) | `COMPLIANCE_HUB_CONTRACT_VERSION` | `v1` | published in PR #6 | decision request/decision/receipt shapes, gate outcomes |
| FSTS AI Hub (API Hub delivery) | `ApiHubDeliveryRequest` / signed receipt | `v1` | published in PR #6 | delivery envelope, receipt verification |

**Rule:** these versions move **independently**. A governed manifest declares
all three Hub dimensions (`apiHubContractVersion`, `apiHubVersion`,
`coreVersion`) plus `apiVersion` separately (AMENDMENT 2) and fails closed if
any dimension is unsupported. No dimension is inferred from another.

---

## 3. Authority boundary matrix (who may assert what)

| Fact | Sole authority | May the SDK assert it? | May the Hub assert it? | May a product assert it? |
| --- | --- | --- | --- | --- |
| Compliance state of a subject | Compliance Core | **No** | **No** | **No** |
| Compliance decision (allow/deny/…) | Compliance Core | **No** | **No** | **No** |
| Evidence acceptance | Compliance Core | **No** | **No** | **No** |
| Integration health state | Compliance Core (AMENDMENT 3) | **No** — observational only | **No** | **No** |
| QA evidence byte-verification | QUALIVANTA | **No** | **No** | **No** |
| Release assurance `GOLD` | QUALIVANTA | **No** | **No** | **No** |
| Operational incident / drift | REGIVANTA | **No** | **No** | **No** |
| Remediation tracking status | REGIVANTA (operational) | **No** | **No** | **No** |
| AI policy decision enforcement | FSTS AI Hub | **No** | **No** | **No** |
| Request integrity / freshness / replay | ARMA API Hub | **No** (enforces locally, Hub decides) | **Yes** | **No** |
| External vendor API cost | ARMA API Hub | **No** | **Yes** | **No** |
| AI execution cost | FSTS AI Hub | **No** | **No** | **No** |

**Consequence:** `PASS != COMPLIANT`. A conformance `PASS` is an
integration-contract fact. `HEALTHY != COMPLIANT`. `ACCEPTED` (a receipt) means
accepted for processing — never completed execution, never a verdict.

---

## 4. Reconciliation by system

### 4.1 FSTS Compliance Core

**Surface:** a governed **LIVE SERVICE**, not a REST decision endpoint.

- Handoff id `FSTS-COMPLIANCE-CORE-LIVE-SERVICE`, contractVersion `1.0.0`,
  `supportedApiVersions: ["v1"]`, `defaultApiVersion: "v1"`.
- Entrypoints are Convex service functions:
  `service.invokeComplianceService`, `service.describeComplianceService`,
  `service.getComplianceServiceContract`, `service.complianceServiceHealth`,
  `service.complianceServiceReadiness`,
  `service.registerComplianceServiceContracts`.
- Single governed pipeline `runGovernedPipeline` (`convex/lib/apiPipeline.ts`,
  wired in `convex/apiService.ts`) — both in the **Compliance Core** repository.
- **26 operations**, **22 core scopes**, **11 governed actions**, **18 failure
  codes**, **42 `API_ERROR_CODES`** (the authoritative denial set).
- Freshness `300000 ms`; future skew `30000 ms`; `UNSUPPORTED_VERSION` is HTTP
  400 with **no silent downgrade**; replay returns `replayed=true`; same
  idempotency key + different request ⇒ `IDEMPOTENCY_CONFLICT` 409; reused nonce
  ⇒ `REPLAY_DENIED`; stale ⇒ `STALE_REQUEST`; hash mismatch ⇒ `INTEGRITY_FAILED`.

**Reconciliation status: MATCHED.** The SDK's 14 signed fields, 42-code denial
mapping, 300000/30000 freshness pair, and operation projection are all derived
from this contract and verified complete.

**Known, accepted gap (not a defect):** 9 of 22 core scopes have no Hub scope
mapping (`exception:approve`, `exception:write`, `lifecycle:approve`,
`lifecycle:hold`, `lifecycle:read`, `lifecycle:release`, `lifecycle:write`,
`readiness:write`, `remediation:write`). Therefore **7 of 26 operations are
non-routable** through the Hub scope vocabulary:

| Non-routable operation | Required core scope |
| --- | --- |
| `exception.request` | `exception:write` |
| `exception.decide` | `exception:approve` |
| `remediation.create` | `remediation:write` |
| `remediation.action.record` | `remediation:write` |
| `remediation.close` | `remediation:write` |
| `remediation.reopen` | `remediation:write` |
| `readiness.snapshot.record` | `readiness:write` |

**Routable: 19 of 26.** The SDK fails closed (`UNKNOWN_OPERATION`) for the 7 and
never widens the scope vocabulary to make them reachable. This gap is the
single most important interoperability constraint for REGIVANTA (see §4.4).

---

### 4.2 ARMA API Hub

**Reconciliation status: MATCHED (self).** The governed-product manifest
contract is `1.0.0` with AMENDMENTS 1–4 applied:

| Amendment | Correction | Verified against |
| --- | --- | --- |
| 1 | kill-switch scopes = `GLOBAL \| PRODUCT \| TENANT \| ENVIRONMENT`; `SERVICE` removed; non-GLOBAL requires `scopeRef` | Core `rolloutControls.ts` |
| 2 | `hubRoute` carries distinct `apiHubVersion` + `coreVersion` alongside `apiHubContractVersion` + `apiVersion` | Core `versionCompatibility.ts` |
| 3 | Core owns health derivation; SDK is observational only | Core `integrationHealth.ts` |
| 4 | one closed deterministic denial mapping (42 Core + 17 Hub = 59 codes → 57 unique entries) | Core `apiErrors.ts` |

Hub routing gate denial codes (`decideRouting`): `PRODUCT_DENIED`,
`TENANT_DENIED`, `ENVIRONMENT_DENIED`, `INTEGRATION_INACTIVE`,
`AUTHENTICATION_FAILED`, `UNSUPPORTED_VERSION`, `UNKNOWN_OPERATION`,
`SCOPE_DENIED`.

Hub failure taxonomy: 18 codes. Hub retry dispositions:
`CLEAN_RETRYABLE | AMBIGUOUS | TERMINAL | HELD`; schedule
`[1000, 5000, 30000, 120000, 600000]` (order preserved, never canonical-sorted);
`MAX_RETRY_ATTEMPTS = 5`.

---

### 4.3 QUALIVANTA (PR #32)

**What QUALIVANTA publishes that the governed SDK must consume:**

| Artifact | Contract | Use in governed integration |
| --- | --- | --- |
| `QaEvidenceMetadata` (`apps/platform/lib/compliance/contracts.ts`) | `COMPLIANCE_CONTRACT_VERSION = "1.0.0"` | the **only** QA evidence shape a governed `evidence.record` payload may carry |
| `EvidenceVerificationAttestation` (`apps/platform/lib/assurance/evidence-integrity.ts`) | `METADATA_ONLY \| BYTE_VERIFIED` | the verification proof; **only `BYTE_VERIFIED` + `status: VERIFIED`** is admissible |
| `EvidenceProvenanceRecord` (`apps/platform/lib/assurance/types.ts`) | provenance fields | carried as provenance metadata, never as raw artifact |
| `goldClaimBoundary()` | `{state:"GOLD", disclaimer, externalAccreditation:false}` | consumed as a **disclaimer**, never re-asserted as certification |
| `COMPLIANCE_HUB_ACCESS` | `{status:"REFERENCE_ONLY", liveRegistryConnected:false}` | QUALIVANTA consumes Core references read-only; it never copies the registry |

**QUALIVANTA's own false-claim guard** (`gold.ts`):
`EXTERNAL_ACCREDITATION_PATTERN` rejects `soc 2`, `iso 27001`, `fedramp`,
`hipaa`, `certification`, `certified`, `attestation`, `authorization`,
`accredited` unless backed by `EXTERNAL_ACCREDITATION_EVIDENCE_REQUIRED`. This is
the same boundary the SDK enforces with `FALSE_COMPLIANCE_CLAIM`.

**Evidence-manifest hash (Bridge V1 §4):**
`manifestHash = sha256(join("", sorted(unique(lowercase(evidenceHashes)))))` — no
separator; the receiver always recomputes; mismatch ⇒ `MANIFEST_HASH_MISMATCH`.

**Reconciliation status: MATCHED for the governed evidence path.**
The governed SDK consumes `QaEvidenceMetadata` + a `BYTE_VERIFIED` attestation
and emits a metadata-only, reference-only `evidence.record` payload. The direct
QUALIVANTA ↔ REGIVANTA bridge is **not** touched (see §5).

**Blocking items (QUALIVANTA side, recorded honestly):**
- Bridge V1 conformance table: REGIVANTA **pass**, QUALIVANTA **not run**.
- Bridge V1 status is **DRAFT**, awaiting QUALIVANTA owner sign-off; owner
  REGIVANTA AI #2.

---

### 4.4 REGIVANTA (PR #29, PR #30)

**What REGIVANTA publishes:**

`lib/system/compliance-core-exchange-v1.ts` declares:

```
COMPLIANCE_CORE_EXCHANGE_VERSION = "regivanta.compliance-core-exchange.v1"
COMPLIANCE_CORE_WIRE_STATUS      = "PENDING_COMPLIANCE_CORE_PM_SPEC"
```

REGIVANTA **deliberately refuses to invent a wire contract**. It defines only
six exchange *types*, an internal canonical projection, and deterministic
idempotency keys:

| Exchange type | Direction | Authority | Producer/consumer |
| --- | --- | --- | --- |
| `control_reference` | INBOUND | `FSTS_COMPLIANCE_CORE` | consumer |
| `evidence_requirement` | INBOUND | `FSTS_COMPLIANCE_CORE` | consumer |
| `operational_evidence` | OUTBOUND | `REGIVANTA` | producer |
| `drift_finding` | OUTBOUND | `REGIVANTA` | producer |
| `remediation_status` | OUTBOUND | `REGIVANTA` | producer |
| `authoritative_evaluation_result` | INBOUND | `FSTS_COMPLIANCE_CORE` | consumer |

`exchangeIdempotencyKey(exchange) = sha256Hex(canonicalize([exchangeType,
tenantExternalRef, systemExternalRef, sourceEventId]))`.

`assessComplianceCoreReadiness()` returns
`{ wireStatus: "PENDING_COMPLIANCE_CORE_PM_SPEC", wireBindingAvailable: false,
supportedVersions: [...], readyCount: 6, blockedCount: 6 }`.

**Reconciliation status: PARTIAL — blocked on a Core/PM wire specification.**
The governed SDK may map REGIVANTA's **outbound** exchanges onto *existing
routable* Core operations, but must fail closed on the wire binding:

| REGIVANTA outbound exchange | Governed Core operation | Routable? | Hub scope |
| --- | --- | --- | --- |
| `operational_evidence` | `evidence.record` | **Yes** | `evidence.metadata.write` |
| `drift_finding` | `drift.record` | **Yes** | `compliance.write` |
| `remediation_status` | `remediation.create` / `.action.record` / `.close` / `.reopen` | **No — non-routable** | none |

**Consequence (recorded, not worked around):** REGIVANTA's
`remediation_status` cannot be transported through the Hub today because the
Core remediation write operations have **no Hub scope mapping**. The SDK does
**not** invent a Hub scope to make it reachable. It fails closed with
`UNKNOWN_OPERATION` and the gap is reported to the PM.

REGIVANTA's operational observations and incidents map to
`observation.record` (`compliance.write`) and `observation.get`
(`compliance.read`) — both routable.

**REGIVANTA remains the operational authority.** The governed integration
records REGIVANTA's operational facts; it never converts them into a compliance
verdict. `drift_finding.severity` is an operational severity, not a compliance
finding.

---

### 4.5 FSTS AI Hub (PR #6) — the material mismatch

**This is the single largest P0 interoperability gap.**

AI Hub's `packages/contracts/src/compliance-hub.ts` defines:

```
COMPLIANCE_HUB_CONTRACT_VERSION = "v1"
ComplianceDecisionRequestSchema   → contractVersion "v1", decisionRequestId,
                                    tenantId, organizationId, environmentId,
                                    connectedSystemId, aiIdentityId,
                                    agentVersionId, action{actionId,
                                    actionFingerprint, operationId},
                                    dataClassification, policyVersionId,
                                    correlationId, idempotencyKey, requestedAt
ComplianceDecisionSchema          → contractVersion "v1", decisionId,
                                    decisionRequestId, decision
                                    (allow|deny|require_approval|
                                    allow_with_redaction), reasonCode,
                                    policyId, policyVersionId, policyVersion,
                                    scope, correlationId, decidedAt, expiresAt,
                                    obligations[], evidenceRequirements[],
                                    signature{algorithm, keyId, value}
ComplianceDecisionReceiptSchema   → receiptId, decisionId, decisionRequestId,
                                    decision, reasonCode, policyId,
                                    policyVersionId, policyVersion, scope,
                                    correlationId, decidedAt, expiresAt,
                                    decisionHash, receivedAt, issuer
```

The AI Hub connector assumes `POST /v1/decisions` and
`GET /v1/policies/applicable`.

**The Compliance Core publishes neither.** Core's surface is the governed LIVE
SERVICE (26 operations, none named `decision`), and it declares **no HTTP
endpoints**. The AI Hub's own
`docs/integrations/COMPLIANCE-CORE-CONTRACT-COMPARISON.md` records this as a
**Mismatch** and lists the required reconciliation.

#### 4.5.1 The five required reconciliation steps (from the AI Hub comparison doc §6)

| # | Step | Owner | Status in this lane |
| --- | --- | --- | --- |
| 1 | Grant read access to Core and re-verify `main` | PM / AI Hub | **Not ours** — recorded |
| 2 | Decide the integration surface: AI Hub calls governed LIVE SERVICE operations **or** Core publishes an explicit decision operation. Do **not** invent `/v1/decisions` | PM / Core | **Addressed** — see §4.5.2 |
| 3 | Add a producer failure-code → AI Hub denial-code mapping table | Chat 3 (this lane) | **Implemented** — `ai-hub-integration.ts` |
| 4 | Add the signed-field envelope (nonce, timestamp, payloadHash) + freshness/skew enforcement | Chat 3 (this lane) | **Implemented** — `ai-hub-integration.ts` |
| 5 | Keep outbound delivery disabled (`API_HUB_OUTBOUND_DELIVERY_ENABLED=false`) and the compliance gate fail-closed until 1–4 complete | Both | **Held** — no activation |

#### 4.5.2 This lane's decision on step 2 (no competing authority)

The SDK **does not** invent a `/v1/decisions` endpoint, a decision operation, a
decision-signing key, or a second compliance authority. Instead:

- The AI Hub decision surface is recorded as **`UNCONFIRMED`**.
- `assertAiHubDecisionSurfaceConfirmed()` **throws**
  `AI_HUB_DECISION_SURFACE_UNCONFIRMED` for any attempt to bind a live decision
  request.
- The reconciliation module provides **pure projections** (request → governed
  envelope fields; governed result → AI Hub gate denial) that are usable the
  moment the PM confirms a surface, and are inert until then.

#### 4.5.3 AI Hub gate denial codes (13) — authoritative, verbatim

`invalid_request`, `denied`, `require_approval`, `timeout`, `unavailable`,
`malformed_response`, `invalid_signature`, `scope_mismatch`, `stale_decision`,
`policy_version_mismatch`, `missing_policy`, `ambiguous_decision`.

#### 4.5.4 AI Hub delivery error codes (17) — authoritative, verbatim

`outbound_disabled`, `invalid_request`, `missing_signer`,
`missing_service_token`, `unsupported_transport`, `invalid_response`,
`schema_version_unsupported`, `idempotency_conflict`, `rejected`,
`upstream_error`, `timeout`, `circuit_open`, `untrusted_receipt_key`,
`untrusted_receipt_issuer`, `invalid_receipt_signature`,
`receipt_binding_mismatch`, `receipt_missing`.

#### 4.5.5 Policy version compatibility

AI Hub's `checkPolicyVersionCompatibility(actual, expectation)` is fail-closed:
exact match, or an explicitly accepted version; **major drift is never
compatible**; newer minor/patch only if allowed; unparseable ⇒ incompatible. The
SDK does **not** re-implement this — it consumes the AI Hub rule as an
authority and only *reports* the compatibility outcome.

#### 4.5.6 Freshness and skew

| Dimension | Core / Hub | AI Hub |
| --- | --- | --- |
| Freshness window | `300000 ms` (`FRESHNESS_WINDOW_MS`) | `expiresAt` on the decision |
| Future skew | `30000 ms` (`FUTURE_SKEW_MS`) | `requestedAt` / `decidedAt` |
| Nonce | `NONCE_PATTERN = /^[A-Za-z0-9._:-]{16,128}$/` | **absent from the contract** |
| Payload hash | `payloadHash` (14th signed field) | **absent from the contract** |

**Gap:** the AI Hub decision request carries `requestedAt` and
`idempotencyKey` but **no nonce and no payload hash**. Those two signed fields
must be supplied by the governed envelope layer (derived from the trusted clock
and `canonicalize(payload)`), never by the AI Hub caller. This lane's projection
does exactly that and refuses a caller-supplied nonce or hash.

---

## 5. The direct QUALIVANTA ↔ REGIVANTA bridge is NOT replaced

`fts-assurance-bridge/v1` is a **separate, self-contained** contract between
QUALIVANTA and REGIVANTA:

- Envelope `{version, keyId, algorithm:"HMAC-SHA256", issuedAt, nonce, payload,
  signature}`.
- Paths `/bridge/v1/gold-baseline`, `/bridge/v1/retest-result`,
  `/bridge/v1/health`.
- Keys `QUALIVANTA_BRIDGE_KEY_ID`, `QUALIVANTA_BRIDGE_INBOUND_SECRET`,
  `QUALIVANTA_BRIDGE_OUTBOUND_SECRET`, `QUALIVANTA_BRIDGE_ENDPOINT`, plus the
  previous-key rotation pair and expiry.
- `issuedAt` within ±5 min; nonce ≥16 chars retained 24 h; replay rejected with
  `BRIDGE_REPLAY_REJECTED` 409.

**The governed Core integration does not touch this bridge.** It consumes
QUALIVANTA's *evidence metadata* (`QaEvidenceMetadata`) and *verification
attestation* (`BYTE_VERIFIED`) — not the bridge payloads. The bridge remains the
sole QUALIVANTA ↔ REGIVANTA assurance path, owned by REGIVANTA AI #2.

---

## 6. Reconciliation outcome summary

| Area | Status | Evidence |
| --- | --- | --- |
| Core ↔ SDK envelope (14 signed fields) | **MATCHED** | `@arma/compliance-core-client` shared primitives |
| Core ↔ SDK denial mapping (42 + 17 = 59) | **MATCHED** | `denial-map.ts`, `denial-mapping.json` |
| Core ↔ SDK version triple | **MATCHED** | AMENDMENT 2, `compiler.ts` |
| Core ↔ SDK health authority | **MATCHED** | AMENDMENT 3, `health.ts` |
| Core ↔ SDK operation projection (26/19/7) | **MATCHED** | `operation-hub-scope.json` |
| QUALIVANTA QA evidence → governed evidence | **MATCHED** | `qualivanta-integration.ts` |
| QUALIVANTA ↔ REGIVANTA Bridge V1 | **PRESERVED, untouched** | `BRIDGE_V1_CONTRACT` reference only |
| REGIVANTA exchange types → governed operations | **PARTIAL** — remediation writes non-routable | `regivanta-integration.ts` |
| REGIVANTA wire binding | **BLOCKED** — `PENDING_COMPLIANCE_CORE_PM_SPEC` | fail-closed guard |
| AI Hub decision surface | **BLOCKED** — no Core decision operation | fail-closed guard |
| AI Hub failure-code mapping | **IMPLEMENTED** | `ai-hub-integration.ts` |
| AI Hub signed-field envelope | **IMPLEMENTED** (projection) | `ai-hub-integration.ts` |
| AI Hub outbound delivery | **DISABLED** | no activation |

---

## 7. Open items escalated to the PM

1. **AI Hub decision surface** — confirm whether the AI Hub calls governed LIVE
   SERVICE operations or the Core publishes an explicit decision operation.
   Until then the decision surface is `UNCONFIRMED` and fail-closed.
2. **REGIVANTA wire binding** — Core/PM must publish the wire specification that
   resolves `PENDING_COMPLIANCE_CORE_PM_SPEC`.
3. **Remediation write routability** — the four `remediation.*` write operations
   have no Hub scope. If REGIVANTA remediation status must traverse the Hub, the
   PM must authorize a Hub scope mapping; this lane does **not** invent one.
4. **QUALIVANTA Bridge V1 sign-off** — status DRAFT; QUALIVANTA conformance
   vectors `not run`.
5. **AI Hub nonce + payloadHash** — the AI Hub decision request contract has no
   nonce or payload hash; the governed envelope layer supplies them.

---

**Record status:** COMPLETE — SHARED CONTRACT RECONCILIATION
**Authority boundaries:** UNCHANGED
**Contract versions:** INDEPENDENT, PRESERVED
