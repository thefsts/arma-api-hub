# Sandbox Consolidation Report — ARMA API Hub (Chat 4)

Owner: **Chat 4 (QA / Security / Release Certification)**.

This report answers the PM directive *"ARMA API HUB — PM DIRECTIVE / NO SEPARATE
SANDBOX / ENVIRONMENT CONSOLIDATION"* for the QA and certification scope. It
records the sandbox-related resources discovered, who created them where
identifiable, active dependencies, affected files and configurations, recurring
costs, the safe removal plan, and confirmation that development and production
remain isolated.

## 1. Summary

No separate sandbox infrastructure exists in the ARMA API Hub repository or its
CI. There is no sandbox deployment, no sandbox environment variable, no sandbox
endpoint, no sandbox database, no sandbox credential reference, no sandbox
script, and no sandbox workflow. The only Convex deployment named anywhere in the
repository is the approved DEVELOPMENT deployment `merry-mockingbird-631`. The
only CI workflow is `.github/workflows/ci.yml` (eight validation stages).

The word "sandbox" appears in the repository in exactly two places, both
documentation references to an **external** reference repository
(`arma-partner-api-sandbox`) that was studied for reusable patterns during
planning — not infrastructure that this project provisions, deploys, or depends
on at runtime.

## 2. Sandbox resources discovered

| Resource type | Found | Detail |
| --- | --- | --- |
| Sandbox Convex deployment | **No** | Only `merry-mockingbird-631` (DEVELOPMENT) is named. |
| Sandbox environment variables | **No** | No `SANDBOX`, `*_SANDBOX_*`, or sandbox-scoped variable in code, config, or workflows. |
| Sandbox endpoints / URLs | **No** | No sandbox host in code, config, or workflows. |
| Sandbox database | **No** | No sandbox data store. |
| Sandbox credentials / references | **No** | No sandbox credential reference. |
| Sandbox scripts | **No** | No sandbox script under `scripts/`. |
| Sandbox CI workflows | **No** | Only `.github/workflows/ci.yml`. |
| Sandbox docs references | **Yes (2)** | `infrastructure/development/README.md:19` and `docs/planning/REUSE-ASSESSMENT.md` (multiple lines) reference the external `arma-partner-api-sandbox`. |

### 2.1 The two documentation references

- `infrastructure/development/README.md` — states that *"no separate sandbox
  environment is used or maintained"* and that development and integration
  testing run against the single approved non-production deployment
  `merry-mockingbird-631`. This is the consolidation statement, not a sandbox
  resource.
- `docs/planning/REUSE-ASSESSMENT.md` — analyses the external public reference
  repository `arma-partner-api-sandbox` for patterns (signing, envelopes,
  redaction, retry, durable processor, registry, telemetry) that were
  re-implemented in this repository. It is a planning document about an external
  reference, not a deployment or dependency.

## 3. Who created them

Not applicable — no sandbox resource was created in this repository. The external
`arma-partner-api-sandbox` is a separate public reference repository outside the
scope of the ARMA API Hub deployment and is not owned or provisioned by this
project. (The current GitHub token scope covers only `thefsts/arma-api-hub`; the
external reference is not a deployment target and was not inspected as
infrastructure.)

## 4. Active dependencies on a sandbox

**None.** No runtime code path, configuration, environment variable, CI stage,
or test depends on a sandbox environment. Local automated testing uses
mocked transports, in-memory queue implementations, test fixtures, and synthetic
development data, all of which are preserved and none of which are redirected to
production.

The certification suites (`tests/certification/`) drive the real authenticated
HTTP boundary and routing authority through `convex-test` in-process, and the
live DEVELOPMENT E2E harness targets only the approved DEVELOPMENT deployment
`merry-mockingbird-631`. Neither depends on a sandbox.

## 5. Files and configurations affected

No file required a sandbox-specific change, because no sandbox-specific code or
configuration exists. The QA and certification artifacts were written to target
the approved DEVELOPMENT environment only:

- `docs/qa/CERTIFICATION-MATRIX.md` — §7 records the consolidation status; every
  gate targets the approved DEVELOPMENT environment.
- `docs/qa/RELEASE-CERTIFICATION-RUNBOOK.md` — baseline capture and live
  execution target `merry-mockingbird-631` only.
- `docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md` — the config loader refuses any
  unapproved host and any production-looking endpoint.
- `docs/qa/PERFORMANCE-TEST-PLAN.md` — DEVELOPMENT-only, no production stress.
- `tests/certification/live/config.ts` — `APPROVED_DEVELOPMENT_DEPLOYMENT =
  'merry-mockingbird-631'`; `PRODUCTION_ENDPOINT_REFUSED` and
  `ENVIRONMENT_NOT_DEVELOPMENT` fail closed.
- `infrastructure/development/README.md` — already states the single approved
  non-production environment and that no sandbox is maintained.

## 6. Unnecessary recurring costs

**None identified.** No sandbox deployment, database, or credential exists in
this repository, so there is no sandbox resource incurring recurring cost. The
only non-production deployment is the approved DEVELOPMENT deployment
`merry-mockingbird-631`, which is existing authorized infrastructure and is not
a sandbox cost.

## 7. Safe removal plan

**No removal is required or proposed.** There is no sandbox infrastructure to
remove. The two documentation references to the external
`arma-partner-api-sandbox` are historical planning references; they are not
infrastructure and do not require removal. Per the PM directive, no deployment,
database, credential, or historical evidence is deleted without PM review and
owner authorization — and none is being deleted here.

If a future audit finds a sandbox resource outside this repository, the safe
removal sequence would be: (1) confirm no active dependency; (2) confirm no
historical evidence would be lost; (3) obtain PM review and owner authorization;
(4) disable/remove in a reversible step; (5) record the removal. None of these
steps is triggered by the current state.

## 8. Confirmation that development and production remain isolated

Development and production remain isolated:

- **Separate configuration.** The boundary is gated by
  `isDevelopmentBoundaryEnabled` (`API_HUB_ENV === 'development'` **and**
  `API_HUB_DEV_BOUNDARY_ENABLED === true`). Production never enables the
  development boundary.
- **Separate deployment.** The only named deployment is the DEVELOPMENT
  deployment `merry-mockingbird-631`; no production deployment is targeted by
  any QA or certification procedure.
- **Separate credentials.** The queue token and the routing-gate token are
  distinct least-privilege tokens (the harness refuses a shared token). The
  DEVELOPMENT credential is a synthetic reference, never a production secret.
- **Separate data.** The queue partition is tenant- and environment-scoped; the
  certification and live harness use synthetic `SYNTH-` tenants and a
  `DEVELOPMENT` environment. Environment isolation is asserted by the durable
  queue suite (a DEVELOPMENT reservation never claims PRODUCTION work) and by
  the live harness (a PRODUCTION request is denied with
  `ENVIRONMENT_MISMATCH`).
- **Fail-closed redirection guard.** The live harness configuration loader
  refuses any queue/gate host other than the approved DEVELOPMENT deployment or
  loopback, refuses a production-looking Core endpoint, and refuses a
  non-synthetic tenant. Development tests are never redirected to production.
- **No replacement infrastructure.** No replacement environment was provisioned
  for this cleanup; the existing approved DEVELOPMENT environment is used.

## 9. Directive compliance (Chat 4 scope)

| Directive action | Status |
| --- | --- |
| Stop creating/provisioning separate sandbox infrastructure | **Compliant** — none created. |
| Identify every sandbox-related resource | **Done** — none found; two external doc references recorded. |
| Determine whether active functionality depends on a sandbox | **Done** — no dependency. |
| Redirect legitimate development/integration testing to approved DEVELOPMENT | **Done** — all QA/certification targets `merry-mockingbird-631`. |
| Remove unnecessary sandbox-specific code/config after confirming no loss | **N/A** — none exists; no removal needed. |
| Preserve local automated testing, mocked transports, fixtures, synthetic data | **Preserved** — unchanged. |
| Never redirect development tests to production | **Enforced** — fail-closed loader. |
| Do not create replacement infrastructure | **Compliant** — none created. |
| Do not delete deployment/database/credential/evidence without review | **Compliant** — nothing deleted. |
| Integrations use appropriate approved environment contracts | **QA scope** — certification uses the DEVELOPMENT boundary contract; Core/AI Hub/QUALIVANTA/REGIVANTA integration contracts are owned by their respective chats. |

No new branch or PR was created solely for this cleanup; the QA documentation
and harness live on the existing certification branch.
