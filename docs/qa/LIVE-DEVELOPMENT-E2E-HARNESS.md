# Live DEVELOPMENT E2E Harness — ARMA API Hub

Owner: **Chat 4 (QA / Security / Release Certification)**.

Status: **harness prepared, live run NOT EXECUTED.** The harness is executable
and its own unit suite passes (37 tests). A live run against the DEVELOPMENT
deployment has not been performed and must not be performed until the PM
confirms the deployed baseline and the owner authorizes a test window.

This document describes the harness that implements
`docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`. The runbook is the
authority for the environment rules, the required Core-side dependencies, the
synthetic data plan, and the rollback procedure; this document describes how the
harness enforces them and how an operator runs it.

## 1. What the harness is

The harness lives under `tests/certification/live/`:

| Module | Responsibility |
| --- | --- |
| `config.ts` | Fail-closed configuration loader and authorization gate. |
| `redact.ts` | Value-based and pattern-based secret redaction. |
| `evidence.ts` | `EvidenceCollector` — redacted JSONL + summary writer. |
| `seed-plan.ts` | Ordered synthetic seed plan, cleanup plan, rollback plan. |
| `cases.ts` | The 15 live coverage cases (LIVE-01 … LIVE-15). |
| `preflight.ts` | Configuration and network preflight checks. |
| `runner.ts` | `executeLiveRun` — preflight, worker lifecycle, case execution. |
| `deps.ts` | Real dependencies: Convex job read, worker process spawn. |

The entry point is `tests/certification/live-development-e2e.test.ts`. It is
`describe.skipIf(!AUTHORIZED)`, where `AUTHORIZED` requires **both**
`API_HUB_LIVE_E2E_AUTHORIZED=true` and `API_HUB_ENV=development`. In a normal
CI run the suite is skipped and touches nothing.

## 2. Fail-closed configuration

`loadLiveConfig(env)` refuses to build a configuration unless every rule holds.
Each refusal is a typed `LiveConfigError` with a code:

| Code | Trigger |
| --- | --- |
| `CONFIG_MISSING` | A required variable is absent or empty. |
| `CONFIG_INVALID` | A variable has an invalid value (bad URL, out-of-range lease or timeout, token too short, boundary flag not an explicit boolean). |
| `ENVIRONMENT_NOT_DEVELOPMENT` | `API_HUB_ENV` is not `development`. |
| `PRODUCTION_ENDPOINT_REFUSED` | A queue/gate URL targets a host other than the approved DEVELOPMENT deployment or loopback, or the Core endpoint looks like production. |
| `NON_SYNTHETIC_TENANT` | The queue tenant id does not start with `SYNTH-`. |
| `TOKEN_NOT_DISTINCT` | The queue token and the routing-gate token are the same value (least-privilege separation broken). |
| `NOT_AUTHORIZED` | `assertAuthorized` is called without both the authorization flag and DEVELOPMENT. |

The approved DEVELOPMENT host is `merry-mockingbird-631.convex.cloud`. The
loader also enforces: queue environment is `DEVELOPMENT`, lease in
`[1000, 600000]` ms, request timeout in `[100, 60000]` ms, tokens at least 16
characters, and the three secrets are exposed for redaction via `secretsOf`.

## 3. Required configuration variable names

These are the variable names the harness reads. Values are never committed;
secrets are supplied by the operator for the authorized window only.

| Variable | Purpose | Secret |
| --- | --- | --- |
| `API_HUB_ENV` | Must be `development`. | no |
| `API_HUB_DEV_BOUNDARY_ENABLED` | Explicit DEVELOPMENT-only enable flag. | no |
| `API_HUB_DEV_ROUTING_GATE_URL` | Base URL of the Hub-internal routing gate. | no |
| `API_HUB_DEV_QUEUE_URL` | Base URL of the durable queue endpoint. | no |
| `API_HUB_DEV_QUEUE_AUTH_TOKEN` | Bearer token for the durable queue only. | **yes** |
| `API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN` | Bearer token for the routing gate only. | **yes** |
| `API_HUB_DEV_QUEUE_LEASE_OWNER` | Lease owner the worker reserves under. | no |
| `API_HUB_DEV_QUEUE_LEASE_MS` | Reservation lease duration (default 60000). | no |
| `API_HUB_DEV_QUEUE_TENANT_ID` | Synthetic tenant partition (`SYNTH-…`). | no |
| `API_HUB_DEV_QUEUE_ENVIRONMENT` | Must be `DEVELOPMENT`. | no |
| `API_HUB_DEV_CORE_ENDPOINT` | Base URL of the Core DEVELOPMENT boundary. | no |
| `API_HUB_DEV_CORE_SERVICE_IDENTITY` | Service identity presented to the Core. | no |
| `API_HUB_DEV_CREDENTIAL_REFERENCE` | Credential reference bound by the onboarding. | no |
| `API_HUB_DEV_CREDENTIAL_KEY_ID` | Key id of the DEVELOPMENT credential. | no |
| `API_HUB_DEV_CREDENTIAL_ALGORITHM` | Signing algorithm (default HMAC-SHA256). | no |
| `API_HUB_DEV_CREDENTIAL_SECRET` | Signing secret for the DEVELOPMENT credential. | **yes** |
| `API_HUB_DEV_REQUEST_TIMEOUT_MS` | Per-request timeout (default 5000). | no |
| `API_HUB_LIVE_E2E_AUTHORIZED` | Explicit owner authorization flag for the window. | no |

The three secrets plus the two Convex boundary tokens
(`ARMA_QUEUE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_AUTH_TOKEN`) form the redaction
set (`SECRET_ENV_NAMES`).

## 4. Preflight

`runPreflight(config, deps)` runs before any worker is started. If any fatal
check fails the run stops as **BLOCKED** without enqueuing a job or starting a
worker.

Configuration checks: environment is DEVELOPMENT; the boundary is not already
enabled during preflight; tokens are distinct; the tenant is synthetic; the
queue environment is DEVELOPMENT.

Network probes (against the DEVELOPMENT boundary):

- `queue.authenticated` — `POST /queue/size` with the queue token returns 200.
- `queue.rejects-gate-token` — the queue rejects the routing-gate token (401).
- `gate.rejects-no-auth` — the gate rejects an unauthenticated request (401).
- `gate.rejects-queue-token` — the gate rejects the queue token (401).
- `gate.admits-synthetic` — a signed synthetic request is allowed.
- `core.health` — `GET /health` reports kill switch not engaged and contract
  version `1.0.0`.

The token-separation probes are the operational proof that the queue and the
routing gate do not accept each other's credentials.

## 5. Synthetic data plan

`buildSeedPlan(config, gateServiceId)` returns an ordered list of steps that
seed a DEVELOPMENT-only synthetic partition. Every identifier is synthetic:

- tenant `SYNTH-TENANT-E2E-01`, product `arma-system-360`, environment
  `DEVELOPMENT`;
- connector `conn-synth-e2e-01`, vendor `vnd-synth-e2e-01`, plan
  `synthetic-plan`, currency `USD`, zero monthly base;
- onboarding `onb-synth-e2e-01`, credential key `key-synth-e2e-01`.

The plan inserts the human admin binding and the gate SERVICE delegation, then
registers the synthetic connector subscription and onboarding, advances the
onboarding through `REVIEWED → APPROVED → PROVISIONED → VERIFIED → ACTIVE`,
creates credential version 1, and activates it. The seed plan never references a
PRODUCTION onboarding or a real vendor endpoint (asserted by the harness unit
suite).

`buildCleanupPlan(config)` revokes credential version 1 (reason
`synthetic-e2e-cleanup`) and suspends the onboarding. `buildRollbackPlan(config)`
returns the ordered rollback: disable the boundary, engage the control-plane
kill switch, engage the connector kill switch, revoke the credential, suspend
the onboarding, remove the secrets, and confirm no production resource was
touched.

## 6. Coverage cases

`LIVE_CASES` defines the 15 runbook cases. Six are automated by the runner and
nine are operator cases recorded as **NOT EXECUTED** by an automated run:

| Case | Title | Mode |
| --- | --- | --- |
| LIVE-01 | Positive dispatch | automated |
| LIVE-02 | Unauthorized dispatch | automated |
| LIVE-03 | Tenant mismatch | automated |
| LIVE-04 | Environment mismatch | automated |
| LIVE-05 | Kill-switch hold and release | operator |
| LIVE-06 | Vendor shutdown | operator |
| LIVE-07 | Spend-limit hold | operator |
| LIVE-08 | Credential revocation | operator |
| LIVE-09 | Worker restart (lease reclaimed) | automated |
| LIVE-10 | Duplicate delivery | automated |
| LIVE-11 | Safe retry within budget | operator |
| LIVE-12 | Ambiguous delivery quarantine | operator (needs fault injection) |
| LIVE-13 | Cost-event deduplication | operator |
| LIVE-14 | Correlation preservation | automated |
| LIVE-15 | Rollback | operator |

Automated cases: LIVE-01 enqueues a governed job and polls to ACKED; LIVE-02
asserts the gate returns 401 for unauthorized requests; LIVE-03 asserts a tenant
mismatch is denied (the routing authority returns `PRODUCT_DENIED` for an unknown
tenant; the runner accepts `PRODUCT_DENIED` or `TENANT_MISMATCH`); LIVE-04
asserts a PRODUCTION request is denied with `ENVIRONMENT_MISMATCH`; LIVE-09
kills the worker mid-flight, waits lease + 1 s, restarts, and expects the job
ACKED with `leaseRecoveries ≥ 1`; LIVE-10 asserts idempotent replay and a 409
conflict on a conflicting payload; LIVE-14 asserts the durable row preserves
`requestId`, `correlationId`, and `idempotencyKey`.

`isBlockingFailure` treats a **FAIL** as blocking. `notExecuted(case, reason)`
produces a NOT EXECUTED result that is never counted as PASS.

## 7. Running the harness (operator procedure)

Only inside an authorized window, with the PM's deployment confirmation and the
owner's authorization:

1. Confirm the deployed baseline and record the SHA and CI run id.
2. Provision the DEVELOPMENT-only secrets and the three secret variables for the
   window; do not commit them.
3. Run the seed plan against the DEVELOPMENT deployment (the operator steps in
   `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md` §Procedure).
4. Set `API_HUB_ENV=development` and `API_HUB_LIVE_E2E_AUTHORIZED=true`, then run:

   ```bash
   # Node 24 must be on PATH (sandbox: export PATH=/workspace/.node24/bin:$PATH)
   npx vitest run tests/certification/live-development-e2e.test.ts
   ```

   The test has a 900 s timeout and expects the run status to be **PASS**.
5. Execute the nine operator cases per the runbook and record the observations.
6. Run cleanup and rollback (`buildCleanupPlan`, `buildRollbackPlan`), disable
   the boundary (`API_HUB_DEV_BOUNDARY_ENABLED=false`), and confirm no production
   resource was touched.
7. Unset the authorization flag.

## 8. Evidence collection

The `EvidenceCollector` writes a redacted JSONL stream to
`<directory>/<runId>.jsonl` and a summary to `<runId>.summary.json`. Evidence
kinds are: `run.start`, `preflight`, `seed.plan`, `case.start`, `case.result`,
`queue.observation`, `gate.decision`, `transport.outcome`, `worker.log`,
`rollback`, `run.end`. Every payload passes through redaction before it is
written, and the collector throws `EVIDENCE_REDACTION_FAILED` if a known secret
survives — evidence is never written with a secret in it.

`LiveRunSummary` records the run id, commit, start/finish timestamps, overall
status (`PASS`/`FAIL`/`BLOCKED`), the preflight checks, the case results, the
rollback plan, and the evidence and summary paths.

## 9. Rollback and kill-switch

Rollback is always recorded, even when the run fails. The ordered rollback
disables the boundary first, then engages the control-plane and connector kill
switches, revokes the credential, suspends the onboarding, removes the secrets,
and confirms no production resource was touched. The kill switches preserve
accepted work and do not consume retry budgets; permanent credential revocation
is not bypassed.

## 10. What remains before a live run

- PM confirmation of the deployed baseline and the Convex deployment.
- Owner authorization of the test window (`API_HUB_LIVE_E2E_AUTHORIZED=true`).
- Provisioning of the DEVELOPMENT-only secrets and the synthetic credential.
- Confirmation of the Compliance Core DEVELOPMENT interface (coordinated with
  Chat 2) and the operational evidence path (coordinated with Chat 3).
- Fault injection capability for LIVE-12 (ambiguous delivery quarantine).

Until these are in place the live gate is **NOT EXECUTED**.
