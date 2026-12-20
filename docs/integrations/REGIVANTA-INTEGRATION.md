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

Until items 1–9 are confirmed, API Hub holds these contracts as the
authoritative outbound shape and keeps outbound delivery disabled
(`API_HUB_OUTBOUND_DELIVERY_DISABLED`).

## Non-goals

- No REGIVANTA dashboard is rebuilt inside API Hub.
- No profitability, margin, or allocation computation in API Hub.
- No second authoritative vendor charge: AI Hub references an API Hub cost
  event (`aiExecutionCostReferenceSchema`) and REGIVANTA counts each
  `costEventId` once.
