# Operational Integration Readiness by Product

Scope: operational delivery and email events. Based only on this repository;
no product repository is accessible to this lane, so every product-side item is
unverified. No product is activated. See also
`ECOSYSTEM-INTEGRATION-MATRIX.md` and `PORTFOLIO-INTEGRATION-INVENTORY.md`.

| Product | Routing identity (manifest) | Manifest environments | Resend consumer | Hub-side state | Needed from product or owner |
| --- | --- | --- | --- | --- | --- |
| REGIVANTA | `svc-regivanta-operations` | PREVIEW, PRODUCTION | Yes | Outbox, driver, ack verification built; disabled | Ingestion endpoint, ack producer, shared key, issue #22 |
| QUALIVANTA | `svc-qualivanta-verification` | PREVIEW, PRODUCTION | Yes | Receiver and ownership route built | Ownership registration call, event consumer |
| OPERON CRM | none (no manifest) | none | Yes | Receiver accepts the system id | Service identity, org mapping, consumer |
| ARMA System 360 | `svc-arma-system-360` | PREVIEW, PRODUCTION | No | Reference adapter only | DEVELOPMENT identity decision |
| PATCHES | `svc-patches-compliance-signals` | PRODUCTION | No | Reference adapter only | Non-production identity; `compliance.write` scope defect |
| Law Shield | `svc-lawshield-compliance-assurance` | PRODUCTION | No | Reference adapter only | Non-production identity |
| FSTS AI Hub | none | none | No | Cost boundary documented | Confirmed cost and delivery contract |
| Compliance Core | not a product | n/a | No | Transport fails closed | Owner-confirmed endpoint and auth |

No manifest declares DEVELOPMENT, the only approved non-production environment,
so no product can be exercised end to end there under its manifest identity.
