# Durable Operational Delivery — API Hub Outbox (Phase 9, Chat 3)

## Purpose

API Hub emits operational signals to REGIVANTA (system health, dependency
health, operational incidents, service availability, alerts, cost attribution).
This document describes how those signals are delivered **durably** and why the
in-process operational buffer is not an authoritative record.

Ownership is unchanged: API Hub owns transport/connector observations, external
API cost events and the durable evidence that it emitted and delivered a
signal. REGIVANTA owns enterprise incident lifecycle, remediation, change
management, risk, drift, allocation, margin and budgets. The outbox is
transport state, not an incident record and not a financial record.

## Why the in-process buffer is not authoritative

`apps/api/src/operations.ts` holds a bounded ring buffer (max 500 events) used
as a read model for the authenticated `/v1/operations/*` surface. It is lost on
restart and cannot support replay, acknowledgement or reconciliation. It is
therefore labelled explicitly on every response:

| Field | Meaning |
| --- | --- |
| `durability` | `DURABLE` when a durable sink is configured; otherwise `IN_PROCESS_NON_AUTHORITATIVE` |
| `authoritative` | `true` only when the response came from the durable store |
| `warning` | `IN_PROCESS_BUFFER_IS_NOT_A_DURABLE_RECORD` on every non-durable response |

Event kinds that would represent an authoritative incident, reconciliation or
spending-limit decision (`INCIDENT_OPENED`, `INCIDENT_RESOLVED`,
`RECONCILIATION_REQUIRED`, `RECONCILIATION_RESOLVED`, `SPENDING_LIMIT_WARNING`,
`SPENDING_LIMIT_THROTTLED`, `SPENDING_LIMIT_BLOCKED`) **fail closed** with
`503 DURABLE_STORE_REQUIRED` when no durable sink is configured. They are never
accepted into the in-process buffer alone.

## Outbox lifecycle

```
ENQUEUE ──► PENDING ──claim──► IN_FLIGHT ──attempt──► DELIVERED ──ack──► ACKNOWLEDGED
                ▲                   │
                └──retryable/uncertain (backoff, attempts < maxAttempts)
                                    │
                                    └──terminal/attempts == maxAttempts──► FAILED / ABANDONED
```

| Status | Terminal | Notes |
| --- | --- | --- |
| `PENDING` | no | Due when `nextAttemptAt <= now` |
| `IN_FLIGHT` | no | Held by a `leaseOwner` until `leaseExpiresAt` |
| `DELIVERED` | no | Receiver accepted the request but has not acknowledged yet |
| `ACKNOWLEDGED` | yes | Receiver acknowledged with an `ackReference` |
| `FAILED` | yes | Terminal failure, or attempts exhausted |
| `ABANDONED` | yes | Operator/system abandoned delivery |

### Bounded retries and backoff

- `maxAttempts` is bounded to 1..20 (`DEFAULT_MAX_ATTEMPTS = 8`).
- Backoff is deterministic exponential: `BASE_BACKOFF_MS * 2^(attempt-1)`,
  capped at `MAX_BACKOFF_MS` (300 000 ms). `computeNextAttemptAt` is pure and
  takes `nowMs` so tests are deterministic.
- Attempt outcomes: `DELIVERED`, `RETRYABLE_FAILURE`, `TERMINAL_FAILURE`,
  `UNCERTAIN`. `UNCERTAIN` is treated as retryable: the delivery may or may not
  have arrived, so it is retried with the **same** `idempotencyKey` and
  `exportId` and the receiver deduplicates.

### Leases and restart recovery

- `claimDueOperationalExports` claims due `PENDING` entries and expired
  `IN_FLIGHT` entries under a bounded lease (`DEFAULT_LEASE_MS = 30 000`,
  max 300 000 ms).
- If the worker dies mid-delivery, the lease expires and another worker can
  claim the entry. The attempt count is preserved, so retries remain bounded.
- `recordOperationalDeliveryAttempt` requires the caller to hold the matching
  lease and to record `attemptNumber === attempts + 1`; otherwise it returns
  `CONFLICT`. It is idempotent on `attemptId`.

### Acknowledgements and replay protection

- `acknowledgeOperationalExport` records one acknowledgement per `exportId` and
  moves the entry to `ACKNOWLEDGED`.
- Replay with the same `idempotencyKey`, `ackReference` and `acknowledgedBy`
  returns `ALREADY_ACKNOWLEDGED` (no second row).
- Replay with different content returns `CONFLICT`; an unknown export returns
  `NOT_FOUND`; an environment mismatch returns `CONFLICT`.
- `replayDigest` is a SHA-256 over the canonical acknowledgement content so a
  replay can be compared without trusting the caller.
- **Server-side signature verification.** The `/operations/outbox/ack` route
  verifies a detached `HMAC-SHA256` signature over the acknowledgement identity
  (the same seven fields that produce `replayDigest`) before recording the ack.
  The signed string is `operational-ack:v1:<replayDigest>`. Verification fails
  closed with distinct error codes: `ACK_NO_KEYRING`, `ACK_MALFORMED`,
  `ACK_UNSUPPORTED_ALGORITHM`, `ACK_UNKNOWN_KEY_ID`, `ACK_INVALID_SIGNATURE`
  (all `401`). A rejected ack leaves the entry `DELIVERED`.
- **Key rotation.** The server keyring holds a current key
  (`ARMA_OUTBOX_ACK_KEY_ID` / `ARMA_OUTBOX_ACK_SIGNING_KEY`) and an optional
  previous key (`ARMA_OUTBOX_ACK_PREVIOUS_KEY_ID` /
  `ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY`). During rotation the new key becomes
  current, the old key stays as previous until the worker is redeployed with the
  new key, then the previous key is cleared. The worker's
  `API_HUB_DEV_OUTBOX_ACK_KEY_ID` / `API_HUB_DEV_OUTBOX_ACK_SIGNING_KEY` must
  equal the server's current key.

## Storage (Convex)

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `operationalOutbox` | One row per export envelope | `by_outboxId`, `by_exportId`, `by_idempotencyKey`, `by_status_nextAttemptAt`, `by_environment_status`, `by_environment_createdAt`, `by_eventType_createdAt`, `by_correlationId`, `by_expiresAt` |
| `operationalOutboxAttempts` | One row per delivery attempt | `by_attemptId`, `by_outboxId_attemptNumber`, `by_outboxId_startedAt`, `by_environment_finishedAt` |
| `operationalExportAcks` | One row per acknowledgement | `by_ackId`, `by_exportId`, `by_outboxId`, `by_idempotencyKey`, `by_environment_acknowledgedAt` |

All functions are internal (`internalQuery` / `internalMutation`) with explicit
args and returns validators. No function returns `v.any()`, no query calls
`Date.now()`, and no query uses an unbounded `.collect()`.

### Functions

| Function | Kind | Notes |
| --- | --- | --- |
| `enqueueOperationalExport` | mutation | Idempotent on `idempotencyKey`, then `exportId`; returns `ENQUEUED` or `EXISTING` |
| `claimDueOperationalExports` | mutation | Leases due entries; bounded `limit` |
| `recordOperationalDeliveryAttempt` | mutation | Lease-checked, attempt-number-checked, idempotent on `attemptId` |
| `acknowledgeOperationalExport` | mutation | One ack per export; replay-safe |
| `getOperationalExport` | query | By `outboxId` or `exportId`, scoped to service/environment |
| `listOperationalOutbox` | query | Convex `.paginate()`; `numItems` 1..200 |
| `listOperationalOutboxAttempts` | query | Scoped to an outbox entry |
| `listOperationalExportAcks` | query | Scoped to an export |
| `purgeExpiredOperationalOutbox` | mutation | Purges only terminal entries past `expiresAt` (plus attempts and ack) |

## Integrity properties

- **Digest.** `payloadDigest` is the SHA-256 of the exact `payloadJson` string.
  Convex cannot compute SHA-256 synchronously, so the trusted Node producer
  computes it and stores both; the mutation validates the digest shape and the
  JSON, and never recomputes it.
- **Redaction.** Payloads are canonical JSON of a validated export envelope.
  `redactOperationalPayload` strips secret-shaped keys (`token`, `secret`,
  `password`, `authorization`, `apiKey`, `credential`, ...) and bounds depth,
  string length, array length and key count. No request body, credential or
  tenant payload is ever present.
- **Honesty.** `assertOutboxHonesty` rejects any payload containing a forbidden
  claim word (`COMPLIANT`, `CERTIFIED`, `SECURE`, `APPROVED`, `RELEASED`,
  `VERIFIED`, `HEALTHY`). A transport observation never asserts compliance or
  certification.
- **Scope.** Every function requires a service scope, environment scope and,
  where a tenant is present, a tenant scope. Cross-service access is
  `FORBIDDEN`.
- **Retention.** Entries may carry `expiresAt`; only terminal entries are
  purged, so a pending or in-flight export is never silently dropped.

## Cost integrity

The canonical `apiCostEvents` table remains the sole authority for external
vendor API costs. The outbox delivers `apiHub.costAttributionProvided`
envelopes that reference an existing `costEventId`; it never creates a charge.
An uncertain delivery is retried with the same `idempotencyKey`, so REGIVANTA
counts each `costEventId` once. Pricing versions are immutable, amounts are
integer minor units, and reconciliation of ambiguous deliveries remains in
`convex/costEvents.ts` (`recordAmbiguousDelivery`, `resolveAmbiguousDelivery`).

## Executable runtime paths (implemented)

The outbox tables and pure transition rules are now driven by real code. The
runtime path is:

```
worker tick
  └─ outboxDriver.tick()
       ├─ boundary.claimDue()            -> durable lease (IN_FLIGHT)
       ├─ target.deliver(entry)          -> POST to receiving system
       ├─ boundary.recordAttempt(...)    -> bounded attempt row
       └─ verifyOperationalAckSignature  -> boundary.acknowledge(...)
```

| Module | Role | Default |
| --- | --- | --- |
| `apps/worker/src/outboxDriver.ts` | Claims, delivers, records the attempt, verifies and records the acknowledgement | Disabled (`API_HUB_DEV_OUTBOX_ENABLED=false`) |
| `apps/worker/src/outboxBoundary.ts` | HTTP client for the five `/operations/outbox/*` routes | Constructed only when enabled |
| `apps/worker/src/regivantaTarget.ts` | Transport-only POST to the receiving-system ingestion endpoint | No default endpoint; required to deliver |
| `apps/worker/src/notificationTransport.ts` | Outbound notification send + delivery-state mapping | Disabled (`API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED=false`) |
| `packages/observability/src/producer.ts` | Deterministic export envelopes (`buildOperationalExport`, `buildCostAttributionExport`) | Pure, always available |
| `packages/observability/src/acknowledgement.ts` | `computeAckReplayDigest`, `signOperationalAck`, `verifyOperationalAckSignature` | Pure, always available |
| `packages/observability/src/notification.ts` | `notificationStateForResendEvent`, `notificationOutcome` | Pure, always available |

### Driver guarantees

- **No in-memory delivery state.** Every transition is a durable server call,
  so a crash at any point leaves a state the next worker resumes safely.
- **Crash between delivery and attempt recording** re-delivers with the same
  `idempotencyKey` and reuses the same deterministic `attemptId`
  (`derivedId('att', ...)`), so the attempt row is idempotent.
- **Ambiguous outcomes are `UNCERTAIN`**, never terminal. A thrown transport
  error is recorded as `UNCERTAIN` with `DELIVERY_TRANSPORT_ERROR`.
- **UNCERTAIN retries are gated on receiver idempotency.** Retrying an UNCERTAIN
  delivery is only safe if the receiver deduplicates on `idempotencyKey`. The
  driver fails closed: unless
  `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED=true`, an UNCERTAIN outcome
  is recorded with `retryBlocked: true` and the entry moves to `FAILED`
  (terminal), never retried. The attempt row keeps `outcome: UNCERTAIN` so the
  operational outcome stays accurate.
- **Signed acknowledgement is verified before it is recorded.** A forged,
  tampered, wrong-key or malformed-signature ack is rejected and the entry
  stays `DELIVERED` (delivered-but-unacknowledged); it is never falsely marked
  `ACKNOWLEDGED`.
- **Fail closed.** When the driver is disabled it claims nothing and delivers
  nothing (`createDisabledOutboxDriver()` is the default wiring in `main.ts`).

### Configuration (all disabled by default)

| Variable | Purpose |
| --- | --- |
| `API_HUB_DEV_OUTBOX_ENABLED` | Master switch for the delivery driver |
| `API_HUB_DEV_OUTBOX_SERVICE_ID` | Service scope for claimed entries |
| `API_HUB_DEV_OUTBOX_ENVIRONMENT` | Environment partition (`DEVELOPMENT`/`PREVIEW`/`PRODUCTION`) |
| `API_HUB_DEV_OUTBOX_LEASE_OWNER` | Worker identity presented as lease owner |
| `API_HUB_DEV_OUTBOX_LEASE_MS` | Lease duration (bounded server-side) |
| `API_HUB_DEV_OUTBOX_BATCH_LIMIT` | Max entries claimed per tick |
| `API_HUB_DEV_OUTBOX_ACK_KEY_ID` | Key id of the acknowledgement HMAC key |
| `API_HUB_DEV_OUTBOX_ACK_SIGNING_KEY` | Shared HMAC key (secret) |
| `API_HUB_DEV_OUTBOX_DELIVERY_ENDPOINT` | Receiving-system ingestion endpoint (no default) |
| `API_HUB_DEV_OUTBOX_DELIVERY_AUTH_TOKEN` | Bearer token for the receiving endpoint (secret) |
| `API_HUB_DEV_OUTBOX_TARGET_SYSTEM` | Stable receiver identity (default `REGIVANTA`) |
| `API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED` | Fail-closed gate: when `false` (default) an UNCERTAIN delivery is not retried |
| `ARMA_OUTBOX_ACK_KEY_ID` | Server-side current ack verification key id (default `hub-outbox-ack-v1`) |
| `ARMA_OUTBOX_ACK_SIGNING_KEY` | Server-side current ack verification HMAC key (secret) |
| `ARMA_OUTBOX_ACK_PREVIOUS_KEY_ID` | Server-side previous ack key id (rotation window only) |
| `ARMA_OUTBOX_ACK_PREVIOUS_SIGNING_KEY` | Server-side previous ack HMAC key (secret, rotation only) |
| `API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED` | Master switch for notification send |
| `API_HUB_DEV_NOTIFICATION_ENDPOINT` | Provider send endpoint (no default) |
| `API_HUB_DEV_NOTIFICATION_AUTH_TOKEN` | Provider credential (secret) |

### Operational event kinds (21, closed set)

`CREDENTIAL_EXPIRING`, `CREDENTIAL_EXPIRED`, `CREDENTIAL_REVOKED`,
`KILL_SWITCH_ENGAGED`, `KILL_SWITCH_RELEASED`, `VENDOR_SHUTDOWN_ACTIVATED`,
`VENDOR_SHUTDOWN_RELEASED`, `SPENDING_LIMIT_WARNING`,
`SPENDING_LIMIT_THROTTLED`, `SPENDING_LIMIT_BLOCKED`, `COST_CONTROL_DENIED`,
`INCIDENT_OPENED`, `INCIDENT_RESOLVED`, `RECONCILIATION_REQUIRED`,
`RECONCILIATION_RESOLVED`, `CONNECTOR_FAILURE`, `DEPENDENCY_OUTAGE`,
`DELIVERY_FAILURE`, `DEAD_LETTER`, `AUTHORIZATION_FAILURE`,
`SERVICE_DEGRADED`.

### Emission status (what actually fires)

`convex/lib/operationalEmit.ts` records the event and enqueues its alert export
in the same transaction as the detected condition.

| Condition | Hook | Runtime caller today |
| --- | --- | --- |
| Dead letter (job queue) | `jobQueue` dead-letter, retry exhaustion, lease recovery exhaustion, quarantine abandon | Yes, `/queue/*` |
| Delivery failure (outbox) | terminal delivery attempt | Yes, `/operations/outbox/attempt` |
| Any alert kind reported by a service | `recordServiceOperationalEvent` | Yes, `/operations/events` |
| Authorization failure | `audit.recordDeniedAdministration` | Only governed product-onboarding denials; HTTP 401s are not emitted |
| Cost-control denial | `costControls.evaluateSpendingLimit` | **No caller** |
| Dependency outage | `recordDependencyHealth` | **No caller** |
| Connector failure / degradation | `recordComponentHealth` | **No caller** |
| Webhook delivery failure / dead letter | `webhooks.recordDeliveryAttempt`, `webhooks.deadLetter` | **No caller** |
| Credential expiry | none | **No detector.** Only a service-posted event is exported |

A failed alert export records `DELIVERY_FAILURE` but does not enqueue another
alert. Alerts are scoped to `ARMA_OUTBOX_SERVICE_ID` (default
`svc-arma-api-hub`); the worker's `API_HUB_DEV_OUTBOX_SERVICE_ID` must match.
An unbound `ARMA_ENVIRONMENT` records nothing for conditions that carry no
environment of their own.

Only the alert export type has a server-side producer. System health,
dependency health, incident, availability and cost-attribution exports have
contracts (and, for cost, a builder) but no runtime producer.

## Quarantine reconciliation (safe recovery)

A quarantined queue job is **never blindly replayed**. `jobQueue.resolveQuarantined`
requires an explicit resolution decision:

| Resolution | Effect |
| --- | --- |
| `CONFIRMED_DELIVERED` | Job moves to `ACKED`; the ambiguous side effect is confirmed, not re-applied |
| `CONFIRMED_NOT_DELIVERED` | Job returns to `READY` and the attempt advances, so it is retried |
| `ABANDONED` | Job moves to `DEAD_LETTERED` |

- Reconciliation is **idempotent**: replaying the same decision returns
  `EXISTING`; a different decision for the same job returns `CONFLICT`.
- Reconciliation is **optimistic-concurrency checked** on `expectedAttempt`; a
  stale attempt returns `STALE_QUARANTINE`/`CONFLICT`.
- A non-quarantined job returns `CONFLICT`; an unknown resolution is rejected
  at the boundary (`400`).
- Budget exhaustion on a `CONFIRMED_NOT_DELIVERED` retry dead-letters the job
  with reason `quarantine:retry_budget_exhausted`.
- Every resolution writes an audit record (`jobQueue.resolve_quarantine`) and
  stores `quarantineResolution`, `quarantineEvidence`, `quarantineResolvedBy`
  and `quarantineResolvedAt` on the job. Re-quarantining clears the prior
  resolution and evidence.
- `listQuarantined` is partitioned by tenant and environment.

## What is not implemented

- **No recovery for delivered-but-unacknowledged entries.** Claims cover only
  `PENDING` and expired `IN_FLIGHT` rows.
- **No live outbound HTTP delivery is active.** The driver is tested against a
  fake boundary and the outbox routes against the Convex test store; the two
  have not been run together against a live deployment. No receiving endpoint is
  confirmed and `thefsts/regivanta` issue #22 is unreachable with the API Hub
  delivery token. `API_HUB_DEV_OUTBOX_ENABLED` stays `false` until an endpoint
  and credential are authorized.
- **No notification is originated by any Hub runtime path.** The outbound
  transport and its single call site `dispatchNotification` are complete and
  fail-closed (disabled by default; a disabled transport performs no network
  call) and unit tested (`tests/unit/notification-transport.test.ts`). The Hub
  does not originate notifications — products do — so nothing in the worker
  tick calls it yet. The Resend webhook receiver (ownership registration,
  orphan-event reconciliation, duplicate handling) is separately verified.
- **No REGIVANTA-side acknowledgement producer exists yet.** API Hub verifies
  and records a signed ack; producing that ack is REGIVANTA's half of the
  contract (see `docs/integrations/REGIVANTA-OBSERVATION-ACK-CONTRACT.md`).
- **No enterprise incident lifecycle, remediation, allocation, margin or budget
  logic** — those remain REGIVANTA's. The outbox is transport state, not an
  incident record and not a financial record.
- **No scheduler ownership.** The driver is invoked from the worker tick; the
  cadence and lease ownership requirements are recorded in
  `docs/operations/SCHEDULER-REQUIREMENTS.md` for Chat 1 to own.
