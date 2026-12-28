# Operations — Sandbox Consolidation (Chat 3 lane)

Per the PM directive **NO SEPARATE SANDBOX / ENVIRONMENT CONSOLIDATION**, this
records the Chat 3 lane scan: monitoring, operational telemetry, and cost
reporting.

## Sandbox resources discovered

**None in the Chat 3 lane.** A repository-wide scan for `sandbox` / `SANDBOX`
across code, config, env templates, endpoints, databases, credentials, scripts,
and workflows found no sandbox deployment, endpoint, database, credential,
script, or workflow reference in monitoring, operational telemetry, or cost
reporting.

The only references found are documentation:

| File | Reference | Nature |
| --- | --- | --- |
| `infrastructure/development/README.md` | "shared non-production sandbox" | Prose describing the development environment. No endpoint, credential, or resource. Owned by Chat 1 (environment consolidation). |
| `docs/planning/REUSE-ASSESSMENT.md` | `arma-partner-api-sandbox` | Historical reference to a public reference implementation used for pattern reuse. Not an active dependency. |
| `docs/integrations/REGIVANTA-INTEGRATION.md` | "no separate sandbox" | Chat 3 statement that REGIVANTA ingress must be per approved environment only. |

## Who created them

No sandbox resource was created by Chat 3. The two documentation references
predate this lane: `infrastructure/development/README.md` is a Phase 0
placeholder; `docs/planning/REUSE-ASSESSMENT.md` is a planning artifact.

## Active dependencies

**None.** No monitoring, telemetry, or cost-reporting code path reads a sandbox
endpoint, environment variable, database, or credential. The operational surface
uses:

- the approved Convex development deployment `merry-mockingbird-631` for
  development/integration testing;
- in-process, mocked, and synthetic fixtures for automated tests.

## Files and configurations affected

No Chat 3 file required a code or configuration change for sandbox removal. The
Chat 3 lane confirms:

- `convex/observability.ts`, `convex/costEvents.ts`, `convex/costOptimization.ts`
  contain no sandbox-specific endpoint, credential, or environment branch.
- `apps/api/src/operations.ts`, `apps/api/src/app.ts` contain no sandbox
  reference.
- `packages/observability/**`, `packages/contracts/src/observability.ts`,
  `packages/contracts/src/regivanta.ts` contain no sandbox reference.
- `.github/workflows/ci.yml` contains no sandbox reference.

## Unnecessary recurring costs

**None identified** in the Chat 3 lane. No sandbox infrastructure is provisioned
by, or depended on by, monitoring, operational telemetry, or cost reporting.

## Safe removal plan

No removal is required in the Chat 3 lane. For the documentation references:

1. `infrastructure/development/README.md` — Chat 1 may reword "shared
   non-production sandbox" to reference the approved development environment
   only. No functional impact.
2. `docs/planning/REUSE-ASSESSMENT.md` — historical; retain as evidence of
   pattern reuse. No action required.

No deployment, database, credential, or historical evidence was deleted.

## Development / production isolation confirmation

- Development and integration testing target the approved Convex development
  deployment `merry-mockingbird-631` and local/in-process fixtures only.
- No development test is redirected to production.
- Outbound delivery remains disabled by default
  (`API_HUB_OUTBOUND_DELIVERY_DISABLED=true`), so no telemetry or cost event
  leaves the development environment.
- Environment isolation is enforced in code: an operational event claiming a
  different environment than the running process is rejected (403), and every
  governed record carries its environment.
