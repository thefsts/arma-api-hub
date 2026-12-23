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

## What is not implemented

- No live outbound HTTP delivery to REGIVANTA: no receiving endpoint is
  confirmed and `thefsts/regivanta` issue #22 is unreachable with the API Hub
  delivery token. Outbound delivery stays disabled.
- No REGIVANTA-side acknowledgement producer exists yet; API Hub's
  `operationalExportAckSchema` is the API Hub-side half of that contract.
- No enterprise incident lifecycle, remediation, allocation, margin or budget
  logic — those remain REGIVANTA's.
