# REGIVANTA Receiving-Side Contract Reconciliation (API Hub → REGIVANTA)

**Document ID:** `FSTS-REGIVANTA-RECEIVING-CONTRACT`
**Record version:** `2.0.0`
**Lane:** Phase 9 — Chat 3 — P0 Product Integrations / REGIVANTA Delivery
**Owner:** FSTS Platform / Chat 3 (AI #3)
**Branch:** `phase9/chat3-portfolio-inventory` (PR #18, draft, do not merge)
**Base:** `main` @ `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Convergence candidate inspected:** PR #10 @ `b0920cb8c7ea5576a843d48f56611b82cdff13ef`
**Approved development environment:** Convex — ARMA / arma-api-hub / `merry-mockingbird-631`

---

## 0. Purpose and honesty statement

This record reconciles the **seven categories of data the ARMA API Hub emits toward
REGIVANTA** against **REGIVANTA's newest receiving-side contract that this lane can
actually verify**. The seven categories named by the PM directive are:

1. operational observations,
2. connector health,
3. usage telemetry,
4. delivery failures,
5. retries,
6. authoritative external cost events,
7. export acknowledgements.

The directive asked this lane to coordinate **REGIVANTA issue #22**. That issue is
**not reachable** from this lane. The API Hub delivery token is scoped to
`thefsts/arma-api-hub` only; `gh issue view 22 --repo thefsts/regivanta` and
`gh api repos/thefsts/regivanta` both fail with "Could not resolve to a Repository
with the name 'thefsts/regivanta'" (HTTP 404). The PM's issue #11 comment of
2026-12-22 additionally records REGIVANTA PR #29 at
`7a670841780c322cbf79a35b8ec9a21533c9f3dd` (open, non-mergeable) with integration
commit `b8773e9cc39e1f13cc2c76be7fd005cb1db2b1cf` and a cross-PM finding at
regivanta PR #29 `issuecomment-7967601212`. **None of those revisions can be read
by this lane.** The earlier cross-system reconciliation
(`docs/design/phase9-cross-system-interop/CONTRACT-RECONCILIATION.md`) inspected
REGIVANTA PR #29 at `3aaa8ccb7c5fec2dd686541f277f7cf5b3b7914e`.

Consequently this record states, per category, what the API Hub side **is** (a
verified contract in this repository), what REGIVANTA's receiving side **is
recorded as** (a verbatim mirror or a prior recorded inspection), and what is
**unconfirmed**. No endpoint, authentication scheme, acknowledgement body or
receiving-side field has been invented. Where the receiving contract is unknown,
the cell says `UNCONFIRMED` and the gap is attributed to the receiving side.

### 0.1 What this record does NOT do

- It does **not** invent a REGIVANTA ingress endpoint, auth scheme or ack body.
- It does **not** enable outbound delivery. `API_HUB_OUTBOUND_DELIVERY_DISABLED`
  stays set; no live HTTP export to REGIVANTA exists.
- It does **not** rebuild REGIVANTA's dashboard, incident lifecycle, WorkOps,
  Aegis, risk, drift or financial governance.
- It does **not** compute allocation, margin or profitability.
- It does **not** emit a compliance or certification claim. Every envelope carries
  `complianceClaim: 'NONE'` and `certificationClaim: 'NONE'`.
- It does **not** replace the direct QUALIVANTA ↔ REGIVANTA Assurance Bridge V1
  (`fts-assurance-bridge/v1`, owner `REGIVANTA_AI_2`,
  `BRIDGE_V1_IS_REPLACED_BY_GOVERNED_INTEGRATION = false`).

---

## 1. The authority boundary (locked, re-asserted)

| System | Owns | Does NOT own |
| --- | --- | --- |
| ARMA API Hub | Transport, connector, webhook, messaging and storage cost; external vendor API cost events; operational health, dependency health, availability, incidents, alerts; the durable outbox and its transport evidence. | Compliance state, incident lifecycle, remediation tracking, financial allocation, margin, profitability. |
| FSTS AI Hub | AI execution; model / token / agent cost attribution. | External vendor API cost; compliance decisions. |
| REGIVANTA | Operational and financial **oversight**: incident lifecycle, WorkOps, Aegis, risk, drift detection, remediation tracking, profitability, margin, financial allocation, executive reporting. | Compliance state (Compliance Core), QA evidence (QUALIVANTA), transport integrity (API Hub). |

The API Hub emits **signals and transport evidence**. REGIVANTA decides what an
incident is, how it moves through WorkOps and Aegis, what the risk and drift
posture is, and how money is allocated. The API Hub never converts a transport
outcome into a compliance verdict and never turns an operational signal into a
financial allocation. `PASS != COMPLIANT`; `HEALTHY != COMPLIANT`; `ACCEPTED`
means accepted for processing, never a verdict.

REGIVANTA's own authority boundary is mirrored verbatim in
`packages/governed-product-adapters/src/regivanta-integration.ts`
(`REGIVANTA_AUTHORITY_BOUNDARY`): REGIVANTA is authoritative for operational
observations, incidents, drift, remediation tracking and operational evidence
digests; it is **not** authoritative for compliance state, evidence acceptance or
audit readiness — those remain with FSTS Compliance Core.

---

## 2. What the API Hub side actually is (verified contracts)

All API Hub-side schemas are strict Zod objects in `packages/contracts/src/` at
the convergence candidate and are exported from `@arma/contracts`.

### 2.1 Export envelopes (REGIVANTA-bound)

`packages/contracts/src/regivanta.ts` defines the envelope every export carries:
`exportId`, `sourceHub: 'ARMA_API_HUB'`, `target: 'REGIVANTA'`, `schemaVersion`,
`environment`, `correlationId`, `idempotencyKey`, `generatedAt`,
`complianceClaim: 'NONE'`, `certificationClaim: 'NONE'`. `regivantaExportSchema`
is the discriminated union of the six export event types.

| Mission interface | Event type | Schema |
| --- | --- | --- |
| System health | `apiHub.systemHealthReported` | `systemHealthExportSchema` |
| Dependency / connector health | `apiHub.dependencyHealthReported` | `dependencyHealthExportSchema` |
| Operational incidents | `apiHub.operationalIncidentReported` | `operationalIncidentExportSchema` |
| External vendor costs | `apiHub.costExported` (existing) | `costExportEnvelopeSchema` in `cost.ts` |
| Service availability | `apiHub.serviceAvailabilityReported` | `serviceAvailabilityExportSchema` |
| Alerts | `apiHub.operationalAlertRaised` | `operationalAlertExportSchema` |
| Financial allocation input | `apiHub.costAttributionProvided` | `costAttributionExportSchema` (attribution only; REGIVANTA allocates) |

### 2.2 Durable outbox (the transport record)

Handing an envelope to an in-process buffer is **not** delivery. The outbox in
`convex/observability.ts` is the durable transport record; the pure state machine
is `packages/observability/src/outbox.ts`. Tables: `operationalOutbox`,
`operationalOutboxAttempts`, `operationalExportAcks`. Functions:
`observability.enqueueOperationalExport` (idempotent on `idempotencyKey`, then
`exportId`), `claimDueOperationalExports` (bounded lease), `recordOperationalDeliveryAttempt`
(bounded `maxAttempts` 1..20, deterministic exponential backoff),
`acknowledgeOperationalExport`, `getOperationalExport`, `listOperationalOutbox`,
`listOperationalOutboxAttempts`, `listOperationalExportAcks`,
`purgeExpiredOperationalOutbox`.

### 2.3 The in-process buffer is not authoritative

`apps/api/src/operations.ts` is a bounded **read model only**. Every
`/v1/operations/events` response labels its `durability`
(`DURABLE` or `IN_PROCESS_NON_AUTHORITATIVE`) and its `authoritative` flag;
incident, reconciliation and spending-limit event kinds are refused with
`503 DURABLE_STORE_REQUIRED` when no durable sink is configured.

---

## 3. REGIVANTA's published contract, as far as it can be verified

Two different REGIVANTA contracts exist and must not be conflated:

1. **The Compliance Core exchange contract** (`regivanta.compliance-core-exchange.v1`),
   mirrored verbatim into `packages/governed-product-adapters/src/regivanta-integration.ts`
   from `lib/system/compliance-core-exchange-v1.ts` at PR #29
   `3aaa8ccb7c5fec2dd686541f277f7cf5b3b7914e`. This governs REGIVANTA ↔ Compliance
   Core, **not** API Hub → REGIVANTA.
2. **The API Hub → REGIVANTA operational/cost receiving contract.** This is the
   ingress contract the seven categories below must satisfy. It is **UNCONFIRMED**:
   no endpoint, auth scheme, envelope acceptance rule or ack body has been supplied.

### 3.1 The Compliance Core exchange contract (mirrored, offline only)

- `COMPLIANCE_CORE_EXCHANGE_VERSION = 'regivanta.compliance-core-exchange.v1'`
- `COMPLIANCE_CORE_WIRE_STATUS = 'PENDING_COMPLIANCE_CORE_PM_SPEC'`
- Six exchange types: `control_reference`, `evidence_requirement`,
  `operational_evidence`, `drift_finding`, `remediation_status`,
  `authoritative_evaluation_result`.
- `exchangeIdempotencyKey(exchange) = sha256Hex(canonicalize([exchangeType,
  tenantExternalRef, systemExternalRef, sourceEventId]))` — derived from exchange
  identity, never from payload body or a volatile timestamp.
- `assessComplianceCoreReadiness()` returns `wireBindingAvailable: false`,
  `readyCount: 6`, `blockedCount: 6`.
- `assertRegivantaWireBindingConfirmed()` **always throws**
  `REGIVANTA_WIRE_BINDING_UNCONFIRMED`. No dispatch is possible.

### 3.2 The receiving-side contract cannot be re-verified at the newest revision

The newest REGIVANTA revision recorded by the PM (PR #29
`7a670841780c322cbf79a35b8ec9a21533c9f3dd`, integration
`b8773e9cc39e1f13cc2c76be7fd005cb1db2b1cf`) is unreachable from this lane. This
record therefore **cannot assert** that the mirror at `3aaa8ccb...` still matches
the newest REGIVANTA head. That delta is a receiving-side verification item for the
PM / REGIVANTA owner, not something API Hub can close alone.

---

## 4. Reconciliation by category (the seven the PM named)

Legend for **Status**: `MATCHED` — API Hub emits a verified shape and the receiving
shape is recorded; `PARTIAL` — API Hub shape verified, receiving side recorded but
one or more fields/operations unconfirmed; `UNCONFIRMED` — receiving side not
readable.

| # | Category | API Hub authoritative contract | Export event type | REGIVANTA receiving side | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Operational observations | `transportObservationSchema`, `operationalEventSchema` (`observability.ts`) | `apiHub.operationalIncidentReported`, `apiHub.operationalAlertRaised` | `observation.record` / `observation.get` (routable); exchange `operational_evidence` → `evidence.record` | PARTIAL |
| 2 | Connector health | `dependencyHealthSnapshotSchema` | `apiHub.dependencyHealthReported` | `dependencyType` enum includes `CONNECTOR`; health derivation owned by Core | PARTIAL |
| 3 | Usage telemetry | `operationalMetricsWindowSchema`, `transportObservationSchema` | `apiHub.serviceAvailabilityReported` | `INTERNAL_OPERATIONAL_TARGET` only; no per-tenant billing usage | PARTIAL |
| 4 | Delivery failures | `operationalOutboxEntrySchema`, `operationalDeliveryAttemptSchema`, `deliveryOutcomeClassSchema` | `apiHub.operationalAlertRaised` | outbox attempt/outcome shape; receiving mapping unconfirmed | PARTIAL |
| 5 | Retries | `packages/observability/src/outbox.ts` state machine + manifest `retryExpectations` | carried in outbox attempts; surfaced via alerts | receiving retry/backoff expectation unconfirmed | PARTIAL |
| 6 | Authoritative external cost events | `costExportEnvelopeSchema`, `apiCostEvents` table, `costAttributionExportSchema` | `apiHub.costExported`, `apiHub.costAttributionProvided` | REGIVANTA counts each `costEventId` once; allocation stays REGIVANTA's | PARTIAL |
| 7 | Export acknowledgements | `operationalExportAckSchema`, `operationalExportAckResultSchema` | n/a (inbound ack) | REGIVANTA-side ack producer does not exist yet | UNCONFIRMED |

### 4.1 Operational observations

The API Hub's canonical observation is `transportObservationSchema`: `observationId`
(`obs_` + 32 hex), `observedAt`, `kind`, `traceId` (`trc_` + 32 hex),
`callerCorrelationRef`, `causationId`, `productId`, `tenantId`, `environment`,
`serviceId`, `hubRoutingIdentity`, `operation`, `scope`, `contractVersion`,
`apiVersion`, `direction`, `hop` (`PRODUCT_TO_HUB | HUB_TO_CORE | CORE_TO_HUB |
HUB_TO_PRODUCT`), `outcome` (`ALLOWED | DENIED | DELIVERED | FAILED | TIMEOUT |
UNKNOWN`), `errorCode`, `failureClass`, `httpStatus`, `latencyMs`, `attempt`,
`maxAttempts`, `retryable`, `killSwitchEngaged`, `replayed`,
`idempotencyMatched`, `nonceFresh`, `dependencyId`, `dependencyType`,
`operationalState`, and the two honesty literals. `projectObservation` in
`packages/observability/src/telemetry.ts` enforces `SAFE_OBSERVATION_FIELDS` and
rejects `FORBIDDEN_OBSERVATION_FIELDS` and the forbidden claim words.

Exported toward REGIVANTA as `operationalIncidentExportSchema`
(`incidentRef`, `status` `OPEN | ACKNOWLEDGED | RESOLVED`, `severity`
`INFO | WARNING | CRITICAL`, `summary` ≤ 240, `openedAt`, optional `resolvedAt`)
and `operationalAlertExportSchema` (`alertId`, `alertKind`, `severity`,
optional `subjectRef`, optional `incidentRef`). REGIVANTA's `observation.record`
(`compliance.write`) and `observation.get` (`compliance.read`) are routable
through the Hub per `CONTRACT-RECONCILIATION.md` §4.4. **Receiving gap:** the
ingress envelope, auth and acknowledgement for these exports are unconfirmed.

### 4.2 Connector health

`dependencyHealthSnapshotSchema` carries `snapshotId`, `dependencyId`,
`dependencyType` (`CORE | PRODUCT | CONNECTOR | WEBHOOK`), `environment`, `state`
(`AVAILABLE | DEGRADED | UNAVAILABLE | UNKNOWN`), `observedAt`, optional
`latencyMs`, optional `reason`. `deriveOperationalState` and
`aggregateDependencyStates` in `packages/observability/src/health.ts` compute the
state; `assertOperationalStateVocabulary` rejects the forbidden claim words
(`COMPLIANT`, `CERTIFIED`, `SECURE`, `APPROVED`, `RELEASED`, `VERIFIED`,
`HEALTHY`). Exported as `dependencyHealthExportSchema`
(`apiHub.dependencyHealthReported`, `dependencies[]`). The REGIVANTA manifest
declares `healthExpectations`: `healthOperation: 'health.read'`,
`readinessContractId: 'compliance-core.health.readiness.v1'`,
`maxStalenessMs: 300000`. **Authority note (AMENDMENT 3):** the Compliance Core
owns health derivation; the SDK and the Hub are observational only. **Receiving
gap:** whether REGIVANTA consumes `dependencyType: CONNECTOR` as connector health
or maps it to its own connector model is unconfirmed.

### 4.3 Usage telemetry

`operationalMetricsWindowSchema` carries `windowId`, `windowStart`, `windowEnd`,
`environment`, `throughputRequests`, `throughputSuccesses`, `throughputFailures`,
`throughputPerSecond`, `retries`, `retryRate`, `heldJobs`, `heldJobRate`,
`deadLettered`, `deadLetterRate`, `reconciliationRequired`,
`reconciliationResolved`, `reconciliationOpen`, `reconciliationResolutionRatio`,
`latencyP50Ms`, `latencyP95Ms`, `latencyP99Ms`, `targetClass:
'INTERNAL_OPERATIONAL_TARGET'`, `breaches[]`, and the honesty literals. This is
**operational** telemetry, explicitly labelled an internal operational target —
it is **not** billing usage and carries no per-tenant metering. `transportCostRecordSchema`
is the separate cost record. **Receiving gap:** whether REGIVANTA requires any
usage-telemetry export at all, and in what shape, is unconfirmed; no
usage-telemetry export event type is defined today, and this lane did not invent
one.

### 4.4 Delivery failures

`operationalOutboxEntrySchema` carries `outboxId`, `exportId`, `eventType`,
`schemaVersion`, `environment`, `correlationId`, optional `causationId`,
`idempotencyKey`, `payloadJson` (≤ 8192 bytes), `payloadDigest` (SHA-256 of the
exact `payloadJson`), `status` (`PENDING | IN_FLIGHT | DELIVERED | ACKNOWLEDGED |
FAILED | ABANDONED`), `attempts`, `maxAttempts` (1..20), optional `nextAttemptAt`,
`lastAttemptAt`, `lastErrorCode`, `leaseOwner`, `leaseExpiresAt`, `ackReference`,
`acknowledgedBy`, `acknowledgedAt`, `createdAt`, `updatedAt`, `expiresAt`, and the
honesty literals. `operationalDeliveryAttemptSchema` records each attempt with
`outcome` (`DELIVERED | RETRYABLE_FAILURE | TERMINAL_FAILURE | UNCERTAIN`).
`deliveryOutcomeClassSchema` is `CLEAN | RETRYABLE | TERMINAL | UNCERTAIN`.
`failureClassSchema` is `CLEAN_RETRYABLE | AMBIGUOUS | TERMINAL`. Payloads are
redacted (`redactOperationalPayload` strips secret-shaped keys) and honesty-checked
(`assertOutboxHonesty`). **Receiving gap:** how REGIVANTA records a failed export
attempt is unconfirmed; the API Hub does not push failure records into REGIVANTA's
incident lifecycle — REGIVANTA owns that lifecycle.

### 4.5 Retries

The outbox state machine (`packages/observability/src/outbox.ts`) pins
`DEFAULT_MAX_ATTEMPTS = 8`, `MIN_MAX_ATTEMPTS = 1`, `MAX_MAX_ATTEMPTS = 20`,
`BASE_BACKOFF_MS = 1000`, `MAX_BACKOFF_MS = 300000`, `DEFAULT_LEASE_MS = 30000`,
`MAX_LEASE_MS = 300000`, `MAX_OUTBOX_PAYLOAD_BYTES = 8192`. `computeNextAttemptAt`
is deterministic exponential backoff. `nextOutboxState` transitions on attempt
outcome; `isLeaseExpired` allows an `IN_FLIGHT` entry whose lease expired to be
reclaimed after a restart with its attempt count preserved. An `UNCERTAIN`
outcome is retried with the **same** `idempotencyKey` and `exportId`, so the
receiver can deduplicate and a retried export never produces a second logical
export or a second charge.

The REGIVANTA reference manifest declares `retryExpectations`:
`scheduleMs: [1000, 5000, 30000, 120000, 600000]`, `maxAttempts: 5`,
`ambiguousPolicy: 'RECONCILE'`, `heldPolicy: 'PRESERVE'`. The Hub failure taxonomy
has 18 codes and retry dispositions `CLEAN_RETRYABLE | AMBIGUOUS | TERMINAL |
HELD` with `MAX_RETRY_ATTEMPTS = 5`. **Receiving gap:** REGIVANTA's own
retry/backoff expectation for inbound exports is unconfirmed (dependency item 5).

### 4.6 Authoritative external cost events

The canonical `apiCostEvents` table is the **sole authority** for external vendor
API costs. `costExportEnvelopeSchema` (`packages/contracts/src/cost.ts`) carries
`costEventId`, `vendorId`, `connectorId`, `systemId`, `serviceId`, optional
`tenantId` / `customerRef`, `amountMinor` (integer minor units), `currency`,
`pricingVersionId`, `costStatus`, `billingPeriod`, `effectiveDate`, `auditRef`.
It never carries `margin`, `profit`, `allocation`, `markup`, or any token/model
field. Pricing versions are immutable. `costAttributionExportSchema`
(`apiHub.costAttributionProvided`) carries `billingPeriod` (`YYYY-MM`), `records[]`,
`totalMinor` and `currency` — **attribution only**; REGIVANTA allocates.
Ambiguous deliveries are reconciled in `convex/costEvents.ts`
(`recordAmbiguousDelivery`, `resolveAmbiguousDelivery`). FSTS AI Hub references an
API Hub cost event (`aiExecutionCostReferenceSchema`) and REGIVANTA counts each
`costEventId` once — no second authoritative charge. **Receiving gap:** REGIVANTA's
idempotency on `costEventId` and its expected cost envelope are unconfirmed
(dependency items 3, 4, 8).

### 4.7 Export acknowledgements

The API Hub-side half is `operationalExportAckSchema`: `ackId`, `exportId`,
`outboxId`, `idempotencyKey`, `acknowledgedBy`, `ackReference`, `acknowledgedAt`,
`environment`, `correlationId`, `replayDigest` (SHA-256), and the honesty literals.
`operationalExportAckResultSchema` is `ACKNOWLEDGED | ALREADY_ACKNOWLEDGED |
NOT_FOUND | CONFLICT`. `acknowledgeOperationalExport` accepts **one ack per
`exportId`**; `classifyAckReplay` returns `NEW | IDEMPOTENT_REPLAY | CONFLICT` — a
replay is idempotent only when key, reference and acknowledger match, otherwise
`CONFLICT`. `operationalExportEnqueueResultSchema` is `ENQUEUED | EXISTING`.

**The REGIVANTA-side acknowledgement producer does not exist yet.** This is the
single most important receiving-side blocker: the API Hub can record an ack, but
nothing on the REGIVANTA side emits one. The ack body shape, the `ackReference`
REGIVANTA returns, and whether REGIVANTA emits one ack per `exportId` are all
unconfirmed (dependency item 10).

---

## 5. Coordination of REGIVANTA issue #22

| Attempt | Result |
| --- | --- |
| `gh issue view 22 --repo thefsts/regivanta` | "Could not resolve to a Repository with the name 'thefsts/regivanta'" (404) |
| `gh api repos/thefsts/regivanta` | HTTP 404 — token scoped to `thefsts/arma-api-hub` only |
| `gh pr view 29 --repo thefsts/regivanta` | 404 — same token scope limit |
| PM issue #11 comment (2026-12-22) | Records REGIVANTA PR #29 @ `7a670841780c322cbf79a35b8ec9a21533c9f3dd`, integration `b8773e9cc39e1f13cc2c76be7fd005cb1db2b1cf`, cross-PM finding at regivanta PR #29 `issuecomment-7967601212` — **not readable by this lane** |

**Conclusion:** issue #22 could not be read or commented on. This lane did **not**
invent an endpoint, an auth scheme, an acknowledgement body or a receiving-side
field. The reconciliation above is the most that can be verified from inside
`thefsts/arma-api-hub`. The receiving-side contract remains a **receiving-side
blocker** that requires either (a) read access to `thefsts/regivanta` for this
lane, or (b) the PM/REGIVANTA owner supplying the confirmed receiving contract.

### 5.1 The ten dependency items still open (from `REGIVANTA-INTEGRATION.md`)

Ingress endpoint(s) per environment; authentication scheme and credential
reference; request envelope and ack body; idempotency semantics on `idempotencyKey`
and `costEventId`; rate limits and batching; data classification; schema version
negotiation; confirmation that REGIVANTA computes allocation and expects no
allocation field from the Hub; environment isolation (development never to
production); acknowledgement contract. Until these are confirmed, outbound
delivery stays disabled (`API_HUB_OUTBOUND_DELIVERY_DISABLED`) and no live export
is enabled.

### 5.2 The one receiving-side constraint already known

REGIVANTA's `remediation_status` exchange maps to `remediation.create`, which is
**non-routable** through the Hub: the Compliance Core remediation write operations
(`remediation.create`, `remediation.action.record`, `remediation.close`,
`remediation.reopen`) have no Hub scope mapping. The SDK fails closed with
`UNKNOWN_OPERATION` and does not widen the scope vocabulary. This is one of the
seven non-routable Core operations (`exception.request`, `exception.decide`,
`remediation.create`, `remediation.action.record`, `remediation.close`,
`remediation.reopen`, `readiness.snapshot.record`). REGIVANTA's operational
observations and incidents map to `observation.record` (`compliance.write`) and
`observation.get` (`compliance.read`) — both routable — and its `operational_evidence`
and `drift_finding` exchanges map to `evidence.record` and `drift.record` — both
routable. The remediation gap is reported to the PM and is **not** worked around.

---

## 6. Ownership preserved (explicit non-goals)

The API Hub does **not** own, compute or store any of the following — they remain
REGIVANTA's:

- incident lifecycle (opening, acknowledgement, escalation, resolution),
- WorkOps,
- Aegis,
- risk scoring and risk posture,
- drift detection and drift findings (the Hub records an operational signal; it
  does not decide drift),
- financial governance: allocation, margin, profitability, budgeting, executive
  reporting.

The API Hub does not rebuild REGIVANTA's dashboard, does not compute
allocation/margin/profitability, and does not emit a compliance or certification
claim. Every export carries `complianceClaim: 'NONE'` and
`certificationClaim: 'NONE'`; `OUTBOX_FORBIDDEN_CLAIM_WORDS` rejects any payload
containing a forbidden claim word.

---

## 7. What this lane did NOT do

- Did not read or comment on REGIVANTA issue #22 (404 — token scope).
- Did not modify `thefsts/regivanta` or any REGIVANTA file.
- Did not invent a receiving endpoint, auth scheme, ack body or receiving field.
- Did not enable outbound delivery or send any live export.
- Did not create a new export event type for usage telemetry.
- Did not rebuild REGIVANTA's incident lifecycle, WorkOps, Aegis, risk, drift or
  financial governance.
- Did not replace the direct QUALIVANTA ↔ REGIVANTA Assurance Bridge V1.
- Did not merge, deploy, force-push or delete any branch.

---

## 8. Evidence classification

| Evidence | Class | Where |
| --- | --- | --- |
| Export envelope + outbox + ack Zod schemas | static (contract) | `packages/contracts/src/regivanta.ts`, `packages/contracts/src/observability.ts` |
| Outbox state machine, backoff, lease, ack replay | static + in-process unit tests | `packages/observability/src/outbox.ts`; `tests/contract/regivanta-outbox.test.ts`, `tests/contract/regivanta-exports.test.ts` |
| Durable outbox persistence, claim, ack, purge | in-process (Convex test harness) | `convex/observability.ts`; `tests/convex/operational-outbox.test.ts`, `tests/convex/observability-operations.test.ts` |
| Restart recovery, uncertain-delivery retry, replay | in-process | `tests/integration/durable-queue-service.test.ts`, `tests/integration/durable-replay-restart.test.ts`, `tests/certification/durable-queue-certification.test.ts` |
| REGIVANTA exchange mirror, wire-binding fail-closed | static + in-process unit tests | `packages/governed-product-adapters/src/regivanta-integration.ts`; `packages/governed-product-adapters/src/interop-acceptance.test.ts` |
| REGIVANTA receiving-side contract at newest revision | **NOT VERIFIED** (404) | — |
| Live export to REGIVANTA | **NOT DONE** (disabled) | `API_HUB_OUTBOUND_DELIVERY_DISABLED` |
| CI on convergence candidate | CI | PR #10 @ `b0920cb8c7ea5576a843d48f56611b82cdff13ef`, run `51164067726` |

---

## 9. Cross-chat dependencies

| Dependency | Owner | Status |
| --- | --- | --- |
| Confirm the API Hub → REGIVANTA ingress contract (10 items, §5.1) | PM / REGIVANTA owner | **Open** — receiving-side blocker |
| Grant this lane read access to `thefsts/regivanta` (or supply issue #22 content) | PM | **Open** |
| Confirm REGIVANTA PR #29 newest revision still matches the mirrored exchange contract | REGIVANTA owner / PM | **Open** |
| Compliance Core wire specification for `regivanta.compliance-core-exchange.v1` | Compliance Core PM | **Open** (`PENDING_COMPLIANCE_CORE_PM_SPEC`) |
| Hub scope mapping for `remediation.*` write operations | Compliance Core PM / Chat 1 | **Open** — 7 non-routable Core operations |
| Shared router/schema changes for any new export event type | Chat 1 | **Coordinate** — none requested in this lane |
