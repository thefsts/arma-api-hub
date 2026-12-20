# REGIVANTA Integration — API Hub Side (Phase 9, Chat 3)

## Status

**API Hub-side contracts: implemented and unit-verified.**
**REGIVANTA-side interface: NOT VERIFIED — external dependency.**

The `thefsts/regivanta` repository is not reachable with the API Hub delivery
token (`gh api repos/thefsts/regivanta` returns HTTP 404; the token is scoped to
`thefsts/arma-api-hub` only). Per the Phase 9 mission, REGIVANTA was **not**
modified and no interface was invented as if it were an existing contract.

This document records (a) the minimum API Hub-side integration that is now in
place, and (b) the exact dependency task raised to the PM to confirm the
REGIVANTA-side transport.

## Ownership boundary (locked)

| System | Owns |
| --- | --- |
| ARMA API Hub | External vendor API cost events; transport, connector, webhook, messaging and storage cost; operational health, dependency health, availability, incidents, alerts. |
| FSTS AI Hub | AI execution; model / token / agent cost attribution. |
| REGIVANTA | Operational and financial **oversight**: profitability, margin, financial allocation, executive reporting. |

API Hub does **not** rebuild REGIVANTA's dashboard, does **not** compute
allocation/margin/profitability, and does **not** emit a compliance or
certification claim. Every export carries `complianceClaim: 'NONE'` and
`certificationClaim: 'NONE'`.

## API Hub-side contracts (implemented)

Defined in `packages/contracts/src/regivanta.ts` and exported from
`@arma/contracts` as `REGIVANTA_EXPORT_SCHEMAS`. All are strict Zod objects.

| Mission interface | Event type | Schema |
| --- | --- | --- |
| System health | `apiHub.systemHealthReported` | `systemHealthExportSchema` |
| Dependency monitoring | `apiHub.dependencyHealthReported` | `dependencyHealthExportSchema` |
| Operational incidents | `apiHub.operationalIncidentReported` | `operationalIncidentExportSchema` |
| External vendor costs | `apiHub.costExported` (existing) | `costExportEnvelopeSchema` in `packages/contracts/src/cost.ts` |
| Service availability | `apiHub.serviceAvailabilityReported` | `serviceAvailabilityExportSchema` |
| Alerts | `apiHub.operationalAlertRaised` | `operationalAlertExportSchema` |
| Financial allocation | `apiHub.costAttributionProvided` | `costAttributionExportSchema` (attribution only; REGIVANTA allocates) |

Every envelope carries: `exportId`, `sourceHub: 'ARMA_API_HUB'`,
`target: 'REGIVANTA'`, `schemaVersion`, `environment`, `correlationId`,
`idempotencyKey`, `generatedAt`, `complianceClaim: 'NONE'`,
`certificationClaim: 'NONE'`.

Cost export records additionally carry `costEventId`, `vendorId`,
`connectorId`, `systemId`, `serviceId`, optional `tenantId` / `customerRef`,
`amountMinor` (integer minor units), `currency`, `pricingVersionId`,
`costStatus`, `billingPeriod`, `effectiveDate`, `auditRef`. They never carry
`margin`, `profit`, `allocation`, `markup`, or any token/model field.

## Durable operational delivery (outbox)

Handing an envelope to an in-process buffer is **not** delivery. The outbox in
`convex/observability.ts` is the durable transport record for outbound
REGIVANTA exports; the pure state machine lives in
`packages/observability/src/outbox.ts`. See
`docs/operations/DURABLE-OPERATIONAL-DELIVERY.md` for the full lifecycle.

| Concern | Implementation |
| --- | --- |
| Durable storage | `operationalOutbox`, `operationalOutboxAttempts`, `operationalExportAcks` (Convex) |
| Enqueue (idempotent) | `observability.enqueueOperationalExport` — dedupes on `idempotencyKey`, then `exportId` |
| Claim under lease | `observability.claimDueOperationalExports` — bounded lease, expired leases are reclaimable after restart |
| Record attempt | `observability.recordOperationalDeliveryAttempt` — bounded `maxAttempts` (1..20), deterministic exponential backoff |
| Acknowledge | `observability.acknowledgeOperationalExport` — one ack per `exportId`; replay with same key/reference is `ALREADY_ACKNOWLEDGED`, different content is `CONFLICT` |
| Read / paginate | `observability.getOperationalExport`, `listOperationalOutbox` (Convex `.paginate()`), `listOperationalOutboxAttempts`, `listOperationalExportAcks` |
| Retention | `observability.purgeExpiredOperationalOutbox` — purges only terminal entries past `expiresAt` |
| Contracts | `operationalOutboxEntrySchema`, `operationalDeliveryAttemptSchema`, `operationalExportAckSchema`, `regivantaExportSchema` (discriminated union of the six exports) |

Properties pinned by tests:

- **Scoped auth.** Every outbox function requires a service scope, tenant scope
  (when a tenant is present) and environment scope; a producer or reader for
  another service is rejected with `FORBIDDEN`.
- **Restart recovery.** An `IN_FLIGHT` entry whose lease expired is claimable
  again; the attempt count is preserved, so retries stay bounded.
- **Uncertain delivery.** An `UNCERTAIN` attempt outcome is retried with the
  **same** `idempotencyKey` and `exportId`, so the receiver can deduplicate; it
  never produces a second logical export or a second charge.
- **Replay protection.** A duplicate acknowledgement is idempotent only when
  key, reference and acknowledger match; otherwise it is a `CONFLICT`.
- **Digest integrity.** `payloadDigest` is the SHA-256 of the exact
  `payloadJson` string, computed by the trusted Node producer; Convex stores
  both and never recomputes the digest.
- **Honesty.** `payloadJson` is rejected if it contains any forbidden claim
  word (`COMPLIANT`, `CERTIFIED`, `SECURE`, `APPROVED`, `RELEASED`, `VERIFIED`,
  `HEALTHY`) or any secret-shaped key; payloads are size-bounded (8192 bytes).

The in-process operational buffer in `apps/api/src/operations.ts` remains a
bounded **read model only**. Every `/v1/operations/events` response labels its
`durability` (`DURABLE` or `IN_PROCESS_NON_AUTHORITATIVE`) and `authoritative`
flag; incident, reconciliation and spending-limit event kinds are refused with
`503 DURABLE_STORE_REQUIRED` when no durable sink is configured. The buffer is
never an authoritative incident or financial record.

## Dependency task for the PM (REGIVANTA side)

The following must be confirmed by the REGIVANTA owner before any live export
is enabled. Until then, exports remain **disabled** (no outbound delivery).

1. **Ingress endpoint(s)** — exact base URL per environment (development and
   production; no separate sandbox), and whether one endpoint accepts all six
   event types or one per type.
2. **Authentication** — required scheme (mTLS, signed request, service token),
   key/credential reference (never key material), and rotation policy.
3. **Request envelope** — whether REGIVANTA accepts the `idempotencyKey` and
   `exportId` as the deduplication keys, and the expected acknowledgement body
   (e.g. `{ accepted: true, receiptId }`).
4. **Idempotency semantics** — confirm REGIVANTA deduplicates on
   `idempotencyKey` and `costEventId` so a retried export is counted once.
5. **Rate limits and batching** — maximum records per export batch, maximum
   requests per minute, and retry/backoff expectations.
6. **Data classification** — confirm REGIVANTA's required classification for
   operational and cost exports (API Hub currently emits `INTERNAL`).
7. **Schema version negotiation** — whether REGIVANTA requires a version
   handshake or accepts `schemaVersion` per envelope.
8. **Financial allocation ownership** — confirm REGIVANTA computes allocation
   from `apiHub.costAttributionProvided` and expects no allocation field from
   API Hub.
9. **Environment isolation** — confirm development exports go only to the
   approved development REGIVANTA environment and never to production.
10. **Acknowledgement contract** — confirm the receiving-side acknowledgement
    shape and semantics: the `ackReference` REGIVANTA returns, that one
    acknowledgement is emitted per `exportId`, and that a replayed
    acknowledgement with the same `idempotencyKey` and `ackReference` is
    idempotent. API Hub's `operationalExportAckSchema` and
    `acknowledgeOperationalExport` are the API Hub-side half of this contract;
    the REGIVANTA-side producer of acknowledgements does not exist yet.

**Tracking:** the mission asked to reconcile against
`https://github.com/thefsts/regivanta/issues/22`. That issue is **not
reachable** with the API Hub delivery token (`gh issue view 22 --repo
thefsts/regivanta` returns "Could not resolve to a Repository with the name
'thefsts/regivanta'"). The receiving-side contract therefore remains
unconfirmed; this is a **receiving-side blocker**, not something API Hub can
resolve alone. No endpoint was invented and no live export is enabled.

Until items 1–10 are confirmed, API Hub holds these contracts as the
authoritative outbound shape and keeps outbound delivery disabled
(`API_HUB_OUTBOUND_DELIVERY_DISABLED`).

## Non-goals

- No REGIVANTA dashboard is rebuilt inside API Hub.
- No profitability, margin, or allocation computation in API Hub.
- No second authoritative vendor charge: AI Hub references an API Hub cost
  event (`aiExecutionCostReferenceSchema`) and REGIVANTA counts each
  `costEventId` once.
