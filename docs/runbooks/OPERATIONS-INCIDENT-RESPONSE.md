# Operations — Incident Response Runbook (Phase 9, Chat 3)

## Purpose

This runbook covers the operational-security surface of the ARMA API Hub
control plane: how an operator detects, contains, and resolves an operational
incident without ever turning a transport outcome into a compliance verdict.
It complements the specific runbooks:

- `docs/runbooks/CONNECTOR-KILL-SWITCH.md`
- `docs/runbooks/CREDENTIAL-REVOCATION.md`
- `docs/runbooks/EMERGENCY-VENDOR-SHUTDOWN.md`
- `docs/runbooks/VENDOR-SPEND-LIMIT.md`

## Operational security properties (implemented)

| Property | Where it lives | Verification |
| --- | --- | --- |
| Service authentication | `convex/lib/authz.ts` server-derived authorization; `requireAuthorizationContext` / `requireRole` / `requireServiceScope` / `requireTenantScope` / `requireEnvironment` | `tests/convex/*`, `tests/unit/*` |
| Operator HTTP authorization | `apps/api/src/operations.ts` `operatorTokenMatches` (constant-time, fails closed) | `tests/e2e/operations-api.test.ts` |
| Telemetry redaction | `packages/observability` allow-list + deny-list + secret-value detection | `tests/unit/observability-*.test.ts` |
| Secret redaction | `convex/lib/redaction.ts`, `scripts/secret-scan.mjs` | `pnpm secret:scan` |
| Tenant isolation | tenant scope enforced on every cost/observability read | `tests/cost/backend.test.ts` (SCENARIO 13/14) |
| Environment isolation | environment bound on every event; cross-environment writes rejected (403) | `tests/e2e/operations-api.test.ts` |
| Least-privilege access | internal-only Convex functions (0 public) | `pnpm convex:guardrails` |
| Rate limiting | `convex/costControls.ts` (`rateLimitWindows` table) | `tests/cost/backend.test.ts` |
| Bounded telemetry ingestion | `MAX_OPERATIONAL_EVENTS` ring buffer; bounded Convex `.take()` | `tests/e2e/operations-api.test.ts`, guardrails |
| Replay protection | nonce + timestamp + signature; idempotency keys | `tests/*` |
| Audit events | `writeAuditEvent` on cost controls and exports | `tests/cost/backend.test.ts` (SCENARIO 20) |
| Dependency vulnerability checks | `pnpm deps:audit` (`pnpm audit --audit-level high`) | `pnpm deps:check` |
| SBOM generation | `scripts/sbom.mjs` → CycloneDX 1.5 | `pnpm sbom` |
| Incident response runbooks | this file + the four vendor/credential runbooks | docs review |

## Detection

1. **Operational events** — `GET /v1/operations/events` (operator token
   required). Look for `CREDENTIAL_EXPIRING`, `CREDENTIAL_REVOKED`,
   `KILL_SWITCH_ENGAGED`, `VENDOR_SHUTDOWN_ACTIVATED`, `SPENDING_LIMIT_*`,
   `RECONCILIATION_REQUIRED`, `INCIDENT_OPENED`.
2. **Readiness** — `GET /v1/operations/readiness`. `NOT_READY` with a
   `blockingComponents` entry means a mandatory component is `UNAVAILABLE` or
   `UNKNOWN`. `UNKNOWN` never becomes `READY`.
3. **Metrics** — `GET /v1/operations/metrics`. Breaches are explicit:
   `DEAD_LETTER_RATE_ABOVE_INTERNAL_TARGET`, `RETRY_RATE_ABOVE_INTERNAL_TARGET`,
   `RECONCILIATION_OPEN`, `HELD_JOBS_PRESENT`.
4. **Cost reconciliation** — `listReconciliationsByStatus({ status: 'OPEN' })`.

## Containment

1. **Kill switch** — engage the connector kill switch for the affected
   connector (`docs/runbooks/CONNECTOR-KILL-SWITCH.md`). Record a
   `KILL_SWITCH_ENGAGED` operational event.
2. **Vendor shutdown** — for a vendor-wide failure, activate the emergency
   vendor shutdown (`docs/runbooks/EMERGENCY-VENDOR-SHUTDOWN.md`). Record
   `VENDOR_SHUTDOWN_ACTIVATED`.
3. **Credential revocation** — if a credential is compromised, revoke it
   (`docs/runbooks/CREDENTIAL-REVOCATION.md`). Record `CREDENTIAL_REVOKED`.
4. **Spend control** — if a vendor is overspending, apply the vendor spend
   limit (`docs/runbooks/VENDOR-SPEND-LIMIT.md`). Record `SPENDING_LIMIT_BLOCKED`.
5. **Ambiguous delivery** — never retry a charge blindly. Open a reconciliation
   (`recordAmbiguousDelivery`) and resolve it to exactly one outcome.

## Resolution

1. Resolve the root cause and confirm the component reports `AVAILABLE` with a
   fresh observation.
2. Release the kill switch / vendor shutdown and record the `*_RELEASED` event.
3. Resolve any open reconciliation to `CONFIRMED_CHARGED`,
   `CONFIRMED_NOT_CHARGED`, or `DUPLICATE_SUPPRESSED`.
4. Record `INCIDENT_RESOLVED` with the incident reference.
5. Confirm `/v1/operations/readiness` returns `READY`.

## Honesty rules during an incident

- A transport outcome is **never** a compliance verdict. Every operational
  record carries `complianceClaim: 'NONE'` and `certificationClaim: 'NONE'`.
- The four-state vocabulary is exactly `AVAILABLE / DEGRADED / UNAVAILABLE /
  UNKNOWN`. Never use `HEALTHY`, `COMPLIANT`, `CERTIFIED`, `SECURE`,
  `APPROVED`, `RELEASED`, or `VERIFIED` for operational state.
- Synthetic or in-process metrics are never presented as live production
  telemetry.
- Do not count the same external expense in more than one hub.

## Post-incident

- Confirm the audit trail captured every control action.
- Confirm no duplicate cost event was recorded for an ambiguous delivery.
- File the incident reference in the operational event stream and, once the
  REGIVANTA interface is confirmed, export the incident via
  `apiHub.operationalIncidentReported`.
