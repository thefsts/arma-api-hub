# REGIVANTA Operational Observation & Acknowledgement Contract (API Hub Side)

Status: API Hub side implemented and tested; REGIVANTA side not yet produced.
This document is the governed contract between the two systems for
**operational observation** (API Hub → REGIVANTA) and **acknowledgement**
(REGIVANTA → API Hub). It is additive to
`REGIVANTA-INTEGRATION.md` and `REGIVANTA-RECEIVING-CONTRACT.md` and does not
change the authority boundary.

## Authority boundary (re-asserted)

- **API Hub owns** transport, delivery, connector observations, retries and
  delivery evidence.
- **REGIVANTA owns** incident lifecycle, operational escalation policy,
  remediation and financial governance.
- API Hub **never** asserts compliance, certification, security, approval,
  release or verification. Every stored row carries
  `complianceClaim: 'NONE'` and `certificationClaim: 'NONE'`.
- Operational states are `AVAILABLE`, `DEGRADED`, `UNAVAILABLE`, `UNKNOWN`.
  Forbidden claim words (`COMPLIANT`, `CERTIFIED`, `SECURE`, `APPROVED`,
  `RELEASED`, `VERIFIED`, `HEALTHY`) are rejected by `assertOutboxHonesty`.

## 1. Operational observation (API Hub → REGIVANTA)

An observation is a validated export envelope delivered through the durable
outbox. Six export types are defined in `REGIVANTA_EXPORT_SCHEMAS`
(`packages/contracts/src/regivanta.ts`):

| `eventType` | Meaning |
| --- | --- |
| `apiHub.systemHealthReported` | Overall API Hub system health |
| `apiHub.dependencyHealthReported` | Health of one dependency |
| `apiHub.operationalIncidentReported` | An operational condition observed by API Hub |
| `apiHub.serviceAvailabilityReported` | Availability of one service |
| `apiHub.operationalAlertRaised` | An operational alert, discriminated by `alertKind` |
| `apiHub.costAttributionProvided` | Cost attribution referencing existing `costEventId`s |

### 1.1 Event kinds (21, closed set; 16 exported as alerts)

`CREDENTIAL_EXPIRING`, `CREDENTIAL_EXPIRED`, `CREDENTIAL_REVOKED`,
`KILL_SWITCH_ENGAGED`, `KILL_SWITCH_RELEASED`, `VENDOR_SHUTDOWN_ACTIVATED`,
`VENDOR_SHUTDOWN_RELEASED`, `SPENDING_LIMIT_WARNING`,
`SPENDING_LIMIT_THROTTLED`, `SPENDING_LIMIT_BLOCKED`, `COST_CONTROL_DENIED`,
`INCIDENT_OPENED`, `INCIDENT_RESOLVED`, `RECONCILIATION_REQUIRED`,
`RECONCILIATION_RESOLVED`, `CONNECTOR_FAILURE`, `DEPENDENCY_OUTAGE`,
`DELIVERY_FAILURE`, `DEAD_LETTER`, `AUTHORIZATION_FAILURE`,
`SERVICE_DEGRADED`.

`KILL_SWITCH_RELEASED`, `VENDOR_SHUTDOWN_RELEASED`, `INCIDENT_OPENED`,
`INCIDENT_RESOLVED` and `RECONCILIATION_RESOLVED` are recorded but are not in
the `alertKind` enum, so they are not exported as alerts. All six export types
now have server-side producers wired into their detection points:

| Export type | Producer |
| --- | --- |
| `apiHub.operationalAlertRaised` | `enqueueAlertExport` (operational event emission) |
| `apiHub.systemHealthReported` | `recordComponentHealth` (component aggregate state change) |
| `apiHub.dependencyHealthReported` | `recordDependencyHealth` (dependency snapshot) |
| `apiHub.operationalIncidentReported` | `openIncident` / `setIncidentStatus` (connector incident lifecycle) |
| `apiHub.serviceAvailabilityReported` | `computeSloWindow` (SLO window, single-environment scope) |
| `apiHub.costAttributionProvided` | `enqueueCostAttributionExport` (per billing period, content-derived dedupe) |

Each producer builds a strict-schema-valid payload, canonical-JSON digests it,
stamps `complianceClaim: 'NONE'` / `certificationClaim: 'NONE'`, and dedupes on
a deterministic `idempotencyKey`.

The set is closed: an unknown kind is rejected (`409` at `/operations/events`).
An observation is a **transport record**, not an incident. `INCIDENT_OPENED`
and `INCIDENT_RESOLVED` are observations that API Hub *emitted*; the incident
lifecycle itself lives in REGIVANTA.

### 1.2 Envelope identity (deterministic)

Every export has deterministic identifiers derived from its content:

- `exportId` — `deriveExportId(...)`, stable for the same observation.
- `idempotencyKey` — `deriveIdempotencyKey(...)`, stable for the same
  observation; used for receiver-side deduplication.
- `outboxId` — `deriveOutboxId(...)`, the durable transport row id.
- `payloadDigest` — SHA-256 of the exact `payloadJson` string, computed by the
  trusted Node producer.

A different observation produces different ids. A duplicate enqueue on the same
`idempotencyKey` returns `EXISTING` and does not create a second row.

### 1.3 Delivery semantics the receiver must honour

- **At-least-once with idempotency.** Delivery is retried on
  `RETRYABLE_FAILURE` and `UNCERTAIN` with the **same** `idempotencyKey` and
  `exportId`. The receiver must deduplicate on `idempotencyKey` so a retry
  never creates a second effect.
- **Ambiguity is never terminal.** A timeout, connection reset or 5xx is
  classified `UNCERTAIN` and retried, never abandoned and never blindly
  re-applied.
- **Bounded retries.** `maxAttempts` is 1..20 (default 8), backoff is
  deterministic exponential, capped at 300 000 ms.
- **Cost attribution never creates a charge.** `apiHub.costAttributionProvided`
  references existing `costEventId`s; the receiver counts each `costEventId`
  once. Duplicate `costEventId` within one export is rejected; mixed currency,
  negative or non-integer amounts are rejected.

### 1.4 What API Hub does NOT send

- No request body, credential, tenant payload or secret. Payloads are
  canonical JSON of a validated envelope, and `redactOperationalPayload` strips
  secret-shaped keys and bounds depth, string length, array length and key
  count.
- No compliance, certification, security, approval, release or verification
  claim.
- No remediation instruction, no incident decision, no budget decision.

## 2. Acknowledgement (REGIVANTA → API Hub)

An acknowledgement is REGIVANTA's confirmation that it accepted an export. It
is **signed** and **verified** by API Hub before it is recorded.

### 2.1 Acknowledgement content

The ack identity is the set of fields in `AckReplayDigestInput`:

| Field | Notes |
| --- | --- |
| `exportId` | The export being acknowledged |
| `idempotencyKey` | The export's idempotency key |
| `acknowledgedBy` | Identity of the acknowledging system/actor (1..120 chars) |
| `ackReference` | Receiver-side reference (1..120 chars) |
| `acknowledgedAt` | Epoch ms on the receiver's trusted clock |
| `environment` | `DEVELOPMENT` / `PREVIEW` / `PRODUCTION` |
| `correlationId` | Correlation id (8..128 chars) |

The durable ack row (`operationalExportAckSchema`) additionally carries
`ackId`, `outboxId`, `replayDigest`, `complianceClaim: 'NONE'` and
`certificationClaim: 'NONE'`.

### 2.2 Replay digest

`computeAckReplayDigest(input)` is a SHA-256 over the canonical JSON of the
seven identity fields. Two acks of the same export with the same content
produce the same digest; any change to a field changes the digest. This lets
API Hub distinguish a **replay** from a **conflicting** acknowledgement without
trusting the caller.

### 2.3 Signature

- Algorithm: `HMAC-SHA256` (`ACK_SIGNATURE_ALGORITHM`).
- The signed string is `operational-ack:v1:<replayDigest>`
  (`canonicalAckSigningString`).
- The signature is **detached**: `{ algorithm, keyId, value }` where `value` is
  lowercase hex.
- `signOperationalAck(input, signingKey, keyId)` returns
  `{ replayDigest, signature }`.
- `verifyOperationalAckSignature(input, signedAck, signingKey)` verifies the
  signature against the exact export identity. It rejects a tampered field, a
  wrong key, a non-HMAC algorithm and malformed hex.

### 2.4 Verification and recording (API Hub side)

The outbox driver verifies the signature **before** recording the ack:

1. Receiver returns a delivery receipt with `acknowledgement`
   (`ackReference`, `acknowledgedBy`, `acknowledgedAt`, `signedAck`).
2. Driver recomputes the replay digest from the export identity and verifies
   the signature.
3. On success, the driver calls the outbox boundary to record the ack, which
   moves the entry to `ACKNOWLEDGED`.
4. On failure (forged, tampered, wrong key, malformed), the ack is **rejected**
   and the entry stays `DELIVERED` — delivered but unacknowledged. It is never
   falsely marked `ACKNOWLEDGED`.

The server route `/operations/outbox/ack` independently verifies the same
signature before recording the ack, so a caller cannot bypass the worker check.
It reads a rotating keyring: current (`ARMA_OUTBOX_ACK_KEY_ID` /
`ARMA_OUTBOX_ACK_SIGNING_KEY`) plus optional previous
(`ARMA_OUTBOX_ACK_PREVIOUS_KEY_ID` / `ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY`).
A missing keyring, malformed signature, unsupported algorithm, unknown key id or
invalid signature is rejected with `401` and distinct error codes
(`ACK_NO_KEYRING`, `ACK_MALFORMED`, `ACK_UNSUPPORTED_ALGORITHM`,
`ACK_UNKNOWN_KEY_ID`, `ACK_INVALID_SIGNATURE`).

### 2.5 Replay handling

- Same `idempotencyKey` + `ackReference` + `acknowledgedBy` → replay-safe; the
  mutation returns `ALREADY_ACKNOWLEDGED` and does not create a second row.
- Different content for the same `exportId` → `CONFLICT`.
- Unknown export → `NOT_FOUND`.
- Environment mismatch → `CONFLICT`.
- One acknowledgement per `exportId`.

## 3. What REGIVANTA must provide (remaining dependency)

1. **An ingestion endpoint** for the six export types, with a bearer credential
   issued to API Hub. No endpoint is confirmed today; outbound delivery stays
   disabled.
2. **Deduplication on `idempotencyKey`** so retries and `UNCERTAIN` re-deliveries
   do not create a second effect. API Hub gates UNCERTAIN retries on this:
   until it is verified, `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED`
   stays `false` and an UNCERTAIN delivery fails closed instead of retrying.
3. **A signed acknowledgement producer** using the `HMAC-SHA256` scheme above
   and a shared key distributed out-of-band. API Hub verifies; REGIVANTA signs.
4. **Key rotation agreement** — `keyId` is carried in the signature so a
   rotation can be staged. The worker signs with
   `API_HUB_DEV_OUTBOX_ACK_KEY_ID` / `API_HUB_DEV_OUTBOX_ACK_SIGNING_KEY`; the
   server verifies against a current+previous keyring
   (`ARMA_OUTBOX_ACK_KEY_ID` / `ARMA_OUTBOX_ACK_SIGNING_KEY` and
   `ARMA_OUTBOX_ACK_PREVIOUS_KEY_ID` / `ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY`).
   Rotation: publish the new key as current on the server, redeploy the worker
   with the new key, then clear the previous key.
5. **Cost-event deduplication** keyed on `costEventId` so a retried
   `apiHub.costAttributionProvided` never double-counts.

## 4. Evidence classification

| Item | Classification |
| --- | --- |
| Export envelope schemas (6 types) | Verified — implemented in contracts, tested |
| 21 operational event kinds | Verified — closed set, tested at `/operations/events` |
| Deterministic ids / idempotency | Verified — unit tested |
| Ack replay digest + HMAC sign/verify | Verified — unit tested (tamper, wrong key, bad algorithm, bad hex) |
| Driver verify-before-record | Verified — unit tested (forged ack rejected, entry stays DELIVERED) |
| Durable ack replay safety | Verified — Convex tested (`ALREADY_ACKNOWLEDGED`, `CONFLICT`) |
| REGIVANTA ingestion endpoint | **Not verified — does not exist yet** |
| REGIVANTA ack producer | **Not verified — does not exist yet** |
| Server-side signature verification + keyring | Verified — Convex tested (current key, previous key, unknown key id, tampered field, unsigned, no keyring) |
| Shared ack signing key distribution | **Not done — requires owner authorization** |

## 5. Non-goals

- API Hub does not implement incident lifecycle, escalation policy, remediation
  or financial governance.
- This contract does not assert that REGIVANTA has accepted these terms.
- Outbound activation remains a separate, explicit authorization.
