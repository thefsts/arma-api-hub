# Runbook — Controlled Live DEVELOPMENT End-to-End Test (Plan Only)

## Status

This document is a **prepared plan**. It is **not activated**. No connection to
the Compliance Core development boundary has been made, no deployment has been
performed, no real vendor has been contacted, and no customer data is used. The
plan exists so that the owner can authorize a single, bounded, reversible live
DEVELOPMENT test against the existing deployments once the remaining
configuration actions in the final section are complete.

The plan is written so that it can be executed by an operator without any secret
being pasted into chat. Every secret is supplied out-of-band by the owner into
the runtime environment (or the platform secret store) and is referenced by
**name only** in this document.

## Objective

Prove, against the real DEVELOPMENT deployments and a dedicated synthetic
tenant, that the complete governed path works end to end:

```
durable queue
  -> governed worker (apps/worker)
    -> authenticated Hub-internal routing gate
      -> trusted server clock
        -> credential reference resolution
          -> authenticated Compliance Core transport
            -> Compliance Core DEVELOPMENT boundary
```

The test proves transport and governance behavior only. The Hub transports and
the Core decides; a transport outcome is never a compliance verdict.

## Environment rules (non-negotiable)

The test runs **only** in the DEVELOPMENT environment. Every one of the
following is mandatory and a violation stops the test immediately:

- **DEVELOPMENT environment only.** `API_HUB_ENV=development` and the Hub
  Convex deployment is the existing development deployment
  (`merry-mockingbird-631`). No production deployment is ever targeted.
- **Dedicated synthetic tenant.** A tenant created solely for this test
  (`SYNTH-TENANT-E2E-01`). No real tenant, no shared tenant, no customer data.
- **DEVELOPMENT onboarding record.** The onboarding row used by the test must
  carry `environment = DEVELOPMENT`. A `PRODUCTION` onboarding record must
  **never** be used in a development deployment, even if one exists. If no
  `DEVELOPMENT` onboarding record exists, the operator creates one; the test
  does not proceed against a `PRODUCTION` row.
- **DEVELOPMENT credentials only.** The synthetic credential version is bound
  to the synthetic service identity in the development deployment and is
  revoked at the end of the window. No production credential is referenced.
- **DEVELOPMENT Core endpoint only.** The Compliance Core DEVELOPMENT boundary
  URL. No production Core endpoint, and no production fallback if the
  development endpoint is missing.
- **No real vendor contact.** The synthetic vendor record is never mapped to a
  real vendor endpoint. No outbound call leaves the synthetic boundary.
- **No customer data.** Every identifier in the request is synthetic.
- **Fail closed.** The DEVELOPMENT boundary is disabled by default and must be
  enabled explicitly for the duration of the test. If any required
  configuration is missing, the worker fails closed at startup rather than
  guessing a destination. There is no production fallback.

## Existing deployments

The Hub control plane already has a Convex development deployment:

- deployment name: `merry-mockingbird-631`
- deployment URL: `https://merry-mockingbird-631.convex.cloud`
- dashboard: `https://dashboard.convex.dev/t/ARMA/arma-api-hub/merry-mockingbird-631`

The Compliance Core side must expose an existing **DEVELOPMENT** boundary
endpoint. The owner supplies the exact endpoint URL and the service identity the
Hub is permitted to present. The Hub never reaches the Core database directly;
the only Core surface the Hub uses is the governed HTTP boundary.

## Required Core-side dependencies

The following must exist on the Compliance Core DEVELOPMENT side before the test
can run. They are owned by the Core team and are not provisioned by this plan.

| Dependency | What it is | Supplied by |
| --- | --- | --- |
| Core DEVELOPMENT endpoint | Base URL of the Core governed boundary. The **invocation path is never assumed**: the Core owner must confirm the surface, the invoke path, and the health/readiness paths, and the Hub loads them from a confirmed contract. `/v1/governed` is **not** a default. | Core owner, out-of-band |
| Core service identity | The service identity the Hub presents to the Core | Core owner, out-of-band |
| Core credential reference | The key reference the Core accepts for that service identity | Core owner, out-of-band |
| Core credential material | The signing secret for the DEVELOPMENT credential | Owner, into the secret store only |
| Core contract version | Must be `1.0.0` (the Hub's supported contract version) | Core contract registry |

The Hub-internal routing gate and durable queue are Hub-owned HTTP endpoints
exposed by the owner for the test. Each has its **own** bearer token. The two
tokens are distinct and are never shared: a queue token is rejected by the
routing gate and a routing-gate token is rejected by the queue. This is
least-privilege separation — one compromised credential does not grant
authority over the other boundary. The owner generates both tokens and places
them in the runtime environment; they are never committed and never pasted into
chat.

## Required configuration (variable names only)

All variables below are read from the runtime environment. Values are never
written into the repository. Secret values are supplied by the owner directly
into the environment or secret store.

### Worker (client) configuration

| Variable | Purpose | Secret |
| --- | --- | --- |
| `API_HUB_ENV` | Must be `development` for the boundary to enable | no |
| `API_HUB_DEV_BOUNDARY_ENABLED` | Explicit DEVELOPMENT-only enable flag (default `false`) | no |
| `API_HUB_DEV_ROUTING_GATE_URL` | Base URL of the authenticated Hub-internal routing gate | no |
| `API_HUB_DEV_QUEUE_URL` | Base URL of the authenticated durable queue endpoint | no |
| `API_HUB_DEV_QUEUE_AUTH_TOKEN` | Bearer token for the durable queue boundary only | **yes** |
| `API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN` | Bearer token for the routing gate boundary only | **yes** |
| `API_HUB_DEV_QUEUE_LEASE_OWNER` | Lease owner identity the worker reserves under | no |
| `API_HUB_DEV_QUEUE_LEASE_MS` | Reservation lease duration in ms (default `60000`) | no |
| `API_HUB_DEV_QUEUE_TENANT_ID` | Synthetic tenant partition for queue operations | no |
| `API_HUB_DEV_QUEUE_ENVIRONMENT` | Must be `DEVELOPMENT` | no |
| `API_HUB_DEV_CORE_ENDPOINT` | Base URL of the Compliance Core DEVELOPMENT boundary | no |
| `API_HUB_DEV_CORE_SERVICE_IDENTITY` | Service identity presented to the Core | no |
| `API_HUB_DEV_CREDENTIAL_REFERENCE` | Credential reference bound by the synthetic onboarding | no |
| `API_HUB_DEV_CREDENTIAL_KEY_ID` | Key id of the DEVELOPMENT credential (reference, not material) | no |
| `API_HUB_DEV_CREDENTIAL_ALGORITHM` | Signing algorithm (default `HMAC-SHA256`) | no |
| `API_HUB_DEV_CREDENTIAL_SECRET` | Signing secret for the DEVELOPMENT credential | **yes** |
| `API_HUB_DEV_REQUEST_TIMEOUT_MS` | Per-request timeout for boundary HTTP calls (default `5000`) | no |

### Core invocation contract (fail-closed)

The worker no longer POSTs to an assumed `${coreEndpoint}/v1/governed` path. The
Core invocation contract is **trusted configuration**, never a caller assertion
and never a default. Until the Core owner confirms the surface and the exact
paths, the worker fails closed: an unconfirmed contract yields
`CORE_ENDPOINT_UNCONFIRMED` with disposition `HELD` — the job is preserved, no
request is sent, and no retry budget is consumed. There is no production
fallback.

| Variable | Purpose | Secret |
| --- | --- | --- |
| `API_HUB_DEV_CORE_CONTRACT_CONFIRMED` | Explicit `true` only after the Core owner confirms the invocation contract. Anything else stays unconfirmed and fails closed (`HELD`). | no |
| `API_HUB_DEV_CORE_SURFACE` | Confirmed Core surface (`HTTP_GATEWAY` requires explicit paths; no path is defaulted). | no |
| `API_HUB_DEV_CORE_ENVIRONMENT` | Confirmed Core environment (defaults to `API_HUB_ENV` upper-cased). | no |
| `API_HUB_DEV_CORE_CONTRACT_VERSION` | Confirmed contract version (default `1.0.0`). | no |
| `API_HUB_DEV_CORE_API_VERSION` | Confirmed API version (default `v1`). | no |
| `API_HUB_DEV_CORE_INVOKE_PATH` | Confirmed invoke path. **No default** — required for an HTTP gateway surface. | no |
| `API_HUB_DEV_CORE_HEALTH_PATH` | Confirmed health path. No default. | no |
| `API_HUB_DEV_CORE_READINESS_PATH` | Confirmed readiness path. No default. | no |
| `API_HUB_DEV_CORE_CONTRACT_DIR` | Optional directory holding the confirmed contract documents. | no |
| `API_HUB_DEV_CORE_RECEIPT_ISSUER` | Expected issuer of the Core's signed receipt. | no |
| `API_HUB_DEV_CORE_RECEIPT_SECRET` | Shared secret used to verify the Core's signed receipt. | **yes** |
| `API_HUB_DEV_CORE_RECEIPT_KEY_ID` | Expected key id of the Core's receipt signature. | no |
| `API_HUB_DEV_ORIGINATING_IDENTITIES` | JSON map of approved originating identities (never a caller assertion). | no |

### API server (ingress) configuration

The service-facing API (`apps/api`, started with `node apps/api/dist/server.js`)
composes its real boundaries from explicit configuration. Without a configured
receipt signer it fails closed with **503 `RECEIPT_SIGNING_NOT_CONFIGURED`**
before enqueueing anything.

| Variable | Purpose | Secret |
| --- | --- | --- |
| `API_HUB_API_PORT` | Listen port (the server binds `0.0.0.0`). | no |
| `API_HUB_RECEIPT_ISSUER` | Issuer written into the signed acceptance receipt (default `arma-api-hub`). | no |
| `API_HUB_RECEIPT_KEY_ID` | Key id written into the signed acceptance receipt (default `hub-acceptance-v1`). | no |
| `API_HUB_RECEIPT_SECRET` | HMAC secret that signs the acceptance receipt. Required — absent means fail closed 503. | **yes** |
| `API_HUB_INGRESS_IDENTITY_SECRETS` | JSON map of approved ingress identities to their shared secrets. Absent means 401 `CREDENTIAL_UNKNOWN`. | **yes** |
| `API_HUB_DEV_OPERATIONS_URL` | Base URL of the durable operational sink (`/operations/events`). | no |
| `API_HUB_DEV_OPERATIONS_AUTH_TOKEN` | Bearer token for the operational sink. | **yes** |
| `API_HUB_DEV_RECEIPTS_URL` | Optional base URL of the receipts boundary (`/receipts/record`). | no |
| `API_HUB_DEV_RECEIPTS_AUTH_TOKEN` | Bearer token for the receipts boundary. | **yes** |

### Convex (server) configuration

The Hub Convex development deployment must be configured with the server-side
counterparts of the boundary credentials. These are deployment environment
variables on `merry-mockingbird-631`, never committed:

| Variable | Purpose | Secret |
| --- | --- | --- |
| `ARMA_QUEUE_AUTH_TOKEN` | Bearer token accepted by `/queue/*` routes | **yes** |
| `ARMA_ROUTING_GATE_AUTH_TOKEN` | Bearer token accepted by `/internal/routing-gate/route` | **yes** |
| `ARMA_QUEUE_ACTOR` | Audit actor recorded for queue transitions (default `service:api-hub-worker`) | no |
| `ARMA_ENVIRONMENT` | Must be `DEVELOPMENT`; the routing gate rejects mismatched requests | no |
| `ARMA_ROUTING_GATE_SERVICE_ID` | Service identity the routing gate delegates as (must have a durable `SERVICE` authorization binding) | no |
| `ARMA_OPERATIONS_AUTH_TOKEN` | Bearer token accepted by `/operations/events` and `/operations/events/list` (least-privilege; distinct from the queue token) | **yes** |
| `ARMA_OPERATIONS_ACTOR` | Audit actor recorded for service operational events (default `service:api-hub-api`) | no |
| `ARMA_RECEIPTS_AUTH_TOKEN` | Bearer token accepted by `/receipts/record` and `/receipts/metadata-validate` | **yes** |

The exact Convex HTTP routes the runtime uses (all bearer-authenticated) are:
`POST /queue/jobs`, `/queue/reserve`, `/queue/reschedule`, `/queue/ack`,
`/queue/dead-letter`, `/queue/hold`, `/queue/reconcile`, `/queue/release`,
`/queue/size`, `POST /internal/routing-gate/route`, `POST /receipts/record`,
`POST /receipts/metadata-validate`, `POST /operations/events`,
`POST /operations/events/list`, `POST /v1/webhooks/resend`, and
`POST /v1/webhooks/resend/ownership`.

The secret variables (`API_HUB_DEV_QUEUE_AUTH_TOKEN`,
`API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN`, `API_HUB_DEV_CREDENTIAL_SECRET`,
`API_HUB_RECEIPT_SECRET`, `API_HUB_INGRESS_IDENTITY_SECRETS`,
`API_HUB_DEV_OPERATIONS_AUTH_TOKEN`, `API_HUB_DEV_RECEIPTS_AUTH_TOKEN`,
`API_HUB_DEV_CORE_RECEIPT_SECRET`) plus their server-side counterparts
(`ARMA_QUEUE_AUTH_TOKEN`, `ARMA_ROUTING_GATE_AUTH_TOKEN`,
`ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`) must be provisioned
into the runtime secret store by the owner. They must never be committed,
logged, or pasted into chat. Each client token and its server counterpart must
be set to the same value; the queue, routing-gate, operations, and receipts
tokens must be **different** values (least-privilege separation).

## Required credential provisioning

Before the test, the owner provisions a single DEVELOPMENT credential for the
synthetic service identity. The credential has a key id, an algorithm, and a
secret. The Hub stores and uses only the key id and the credential **reference**
in its control plane; the secret lives only in the runtime environment and is
resolved at dispatch time. The credential must be created and activated in the
Hub's `credentialVersions` table for the synthetic service identity, and it must
match the reference bound by the synthetic onboarding.

If the credential is revoked during the test, the governed path must dead-letter
the job as `CREDENTIAL_REVOKED` and never forward it. That is a negative test
case, not a failure of the run.

## Synthetic data plan

All identifiers are synthetic and clearly marked. None of them correspond to a
real tenant, product, vendor, or customer.

| Entity | Synthetic value | Notes |
| --- | --- | --- |
| Tenant | `SYNTH-TENANT-E2E-01` | Dedicated synthetic tenant, DEVELOPMENT only |
| Product | `arma-system-360` | Existing pilot product identity |
| Environment | `DEVELOPMENT` | The onboarding row is scoped to `DEVELOPMENT`; a `PRODUCTION` row is never used |
| Hub routing identity | `arma-system-360` | Service identity the product calls as |
| Allowed scope | `compliance.read` | Maps to Core `runtime:read` |
| Allowed operation | `compliance.applicability.read` | Governed read action |
| Contract version | `1.0.0` | Supported contract version |
| Connector | `conn-synth-e2e-01` | Synthetic connector subscription |
| Vendor | `vnd-synth-e2e-01` | Synthetic vendor record, DEVELOPMENT only |

The synthetic onboarding is registered in `PROPOSED` state with
`environment = DEVELOPMENT` and walked through
`REVIEWED -> APPROVED -> PROVISIONED -> VERIFIED -> ACTIVE` using the existing
onboarding lifecycle mutations. No real product is onboarded. If a `PRODUCTION`
onboarding record already exists for the product, it is left untouched and is
never referenced by the test.

## Durable queue requirements

When the DEVELOPMENT boundary is enabled, the worker requires the durable HTTP
queue endpoint (`API_HUB_DEV_QUEUE_URL`). The in-memory queue is never treated
as durable infrastructure and is not used for the live test. The durable queue
is served by the Hub Convex deployment (`convex/http.ts` -> `convex/jobQueue.ts`
over the `jobQueue` table) and must:

- persist job identity, idempotency key, correlation ID, causation ID, request
  ID, cost-event ID, retry state, held state, and reconciliation state across a
  worker restart;
- support the operations the worker uses: enqueue, reserve, ack, dead-letter,
  hold, hold-for-reconciliation, release, and size;
- authenticate every call with the queue bearer token
  (`API_HUB_DEV_QUEUE_AUTH_TOKEN` / `ARMA_QUEUE_AUTH_TOKEN`);
- isolate work by tenant and environment partition (`SYNTH-TENANT-E2E-01` /
  `DEVELOPMENT`);
- reserve atomically with a lease, reclaim expired leases after a worker crash,
  and bound lease recovery so a poison job is dead-lettered rather than looped;
- be idempotent on enqueue (a duplicate `jobId` with the same type and partition
  returns the existing job; a conflicting payload is rejected);
- preserve held work (a governance block never discards a job and never consumes
  its retry budget) and quarantine ambiguous work (never auto-replayed).

## Procedure

**Step 1 — Confirm authorization and freeze.** Confirm the owner has authorized
the single bounded test window. Confirm no other deployment or production
activation is in scope. Record the start time and the exact commit under test.

**Step 2 — Provision configuration out-of-band.** The owner places the secret
values and the endpoint URLs into the runtime environment or secret store.
Confirm every required variable name from the tables above is present, that the
queue, routing-gate, operations, and receipts tokens are distinct, and that
`ARMA_ENVIRONMENT` and `API_HUB_DEV_QUEUE_ENVIRONMENT` are `DEVELOPMENT`.

Confirm the **Core invocation contract** is explicitly confirmed by the Core
owner: `API_HUB_DEV_CORE_CONTRACT_CONFIRMED=true`, `API_HUB_DEV_CORE_SURFACE`
set, and the invoke/health/readiness paths supplied. If the contract is not
confirmed, leave `API_HUB_DEV_CORE_CONTRACT_CONFIRMED` unset: the worker will
fail closed (`CORE_ENDPOINT_UNCONFIRMED`, disposition `HELD`) and send nothing.
That is the correct behavior, not a defect. Do not enable the boundary yet.

**Step 3 — Seed synthetic control-plane records.** In the Hub Convex
development deployment, register the synthetic vendor and connector
subscription, register the synthetic onboarding **with
`environment = DEVELOPMENT`**, and walk it to `ACTIVE`. Create and activate the
synthetic credential version for the synthetic service identity. Seed the
routing gate's durable `SERVICE` authorization binding for
`ARMA_ROUTING_GATE_SERVICE_ID` with the synthetic tenant's environment
(`DEVELOPMENT`) and the Hub routing identity. Confirm no kill switch, vendor
shutdown, or spend limit is engaged.

**Step 4 — Enable the DEVELOPMENT boundary.** Set
`API_HUB_DEV_BOUNDARY_ENABLED=true` with `API_HUB_ENV=development` and start the
worker. Confirm the worker logs that the boundary is enabled and that the queue
is `durable-http` (not `in-memory-dev-only`). If startup fails closed with
`CONFIG_MISSING` or `CONFIG_INVALID`, stop: a required variable is missing or
misconfigured.

**Step 5 — Run the positive dispatch.** Enqueue a single governed-dispatch job
carrying the synthetic request and signed envelope. Observe the worker reserve
the job, consult the authenticated routing gate, resolve the credential
reference, and forward to the Core DEVELOPMENT boundary exactly once.

**Step 6 — Verify the positive outcome.** Confirm the job is acknowledged and
that the Core boundary returned a transport success. Confirm the forwarded
envelope preserved the request ID, correlation ID, and idempotency key. Confirm
no second dispatch occurred.

**Step 7 — Run the negative and control cases.** Execute each case in the
coverage matrix below, recording the observed disposition and evidence for each.
Each case is independent; reset control state between cases.

**Step 8 — Verify permanent revocation cannot be bypassed.** Revoke the
synthetic credential, enqueue a synthetic job, and confirm it is dead-lettered
as `CREDENTIAL_REVOKED` and never forwarded. Confirm a governance release does
not resurrect it.

**Step 9 — Disable and clean up.** Set `API_HUB_DEV_BOUNDARY_ENABLED=false` and
restart the worker so the boundary returns to its disabled default. Revoke the
synthetic credential and remove the synthetic credential secret from the runtime
environment. Leave the synthetic control-plane records in place for audit, or
mark the synthetic onboarding `REVOKED` if the owner prefers.

## Live coverage matrix

Every case below must be exercised once against the real DEVELOPMENT
deployments (or explicitly recorded as not exercised with the reason). A case
that fails to fail closed, duplicates a dispatch, or forwards after revocation
is a blocking defect and stops the test.

| # | Case | Expected governed behavior |
| --- | --- | --- |
| 1 | Positive dispatch | Job reserved, routed, forwarded exactly once, acknowledged; correlation preserved |
| 2 | Unauthorized dispatch | Request with no/invalid service authorization is denied at the routing gate (`GATE_UNAUTHORIZED`), never forwarded |
| 3 | Tenant mismatch | Request whose tenant does not match the onboarding/partition is denied (`TENANT_MISMATCH`), never forwarded |
| 4 | Environment mismatch | Request whose environment is not `DEVELOPMENT` (or does not match `ARMA_ENVIRONMENT`) is denied (`ENVIRONMENT_MISMATCH`), never forwarded |
| 5 | Kill-switch hold and release | Engaging the connector kill switch yields `HELD` (retry budget unchanged, never forwarded); releasing the switch resumes and dispatches once |
| 6 | Vendor shutdown | Shutdown of the synthetic vendor yields `HELD`, never forwarded; release after the vendor is restored dispatches once |
| 7 | Spend-limit hold | A spend limit in `BLOCK`/`THROTTLE` yields `HELD`, never forwarded; lifting the limit resumes |
| 8 | Credential revocation | Revoked credential yields `DEAD_LETTERED` (`CREDENTIAL_REVOKED`), never forwarded, and is not resurrected by release |
| 9 | Worker restart | A job reserved by a worker that stops mid-flight is reclaimed after lease expiry (`leaseRecoveries` increments) and dispatched once by the restarted worker |
| 10 | Duplicate delivery | Re-enqueuing the same `jobId` is idempotent and does not create a second dispatch; a conflicting payload is rejected |
| 11 | Safe retry | A retryable transport failure retries within the bounded `maxAttempts` budget and succeeds once, without exceeding the bound |
| 12 | Ambiguous delivery | A timeout after send quarantines the job for reconciliation (`QUARANTINED`) and never auto-replays it (mark not exercised if no fault-injection path exists) |
| 13 | Cost-event deduplication | A repeated cost event with the same cost-event ID is deduplicated and not double-counted |
| 14 | Correlation preservation | Request ID, correlation ID, causation ID, and idempotency key are preserved end to end across queue, gate, and Core transport |
| 15 | Rollback | Disabling the boundary and engaging the control-plane kill switch stops outbound dispatch immediately, preserves held work, and leaves no production system touched |

## Evidence collection

Collect and retain, for the test window only: the worker startup log line
showing boundary enabled and queue mode; the routing-gate decision for each
synthetic job; the transport outcome for each forwarded job; the queue
disposition (acknowledged, held, dead-lettered, quarantined) for each job; the
retry attempt count for held jobs before and after release; the Core boundary's
response status for each forwarded request; and the audit events written for any
control engagement or release. Evidence must not contain secret values. Redact
any header or body field that could carry a secret before sharing.

## Rollback and kill-switch procedure

Rollback is immediate and requires no redeploy. The first action is to disable
the DEVELOPMENT boundary by setting `API_HUB_DEV_BOUNDARY_ENABLED=false` and
restarting the worker; the boundary then returns to its disabled default and the
worker idles. If any outbound dispatch must stop immediately, engage the
control-plane kill switch (`CONTROL_PLANE` / `global`) or the connector kill
switch for the synthetic connector; held work is preserved and is not
discarded. If a credential may have been exposed, revoke the synthetic
credential version; revocation is permanent and cannot be bypassed. The
synthetic onboarding can be set to `SUSPENDED` (temporary hold) or `REVOKED`
(terminal) using the existing lifecycle control. No production system is
touched by any rollback step.

## Exit criteria

The test is complete when every case in the live coverage matrix has been
observed once against the real DEVELOPMENT deployments (or explicitly recorded
as not exercised with the reason), with evidence recorded and with the boundary
returned to its disabled default. Any failure to fail closed, any duplicate
dispatch, and any forward after revocation is a blocking defect and stops the
test.

## Out of scope

This plan does not merge or deploy any branch, does not activate any production
path, does not use a `PRODUCTION` onboarding record, does not contact any real
vendor, does not use customer data, and does not request that the owner paste
any secret into chat.

## Owner configuration actions required before execution

The owner must, out-of-band: supply the Compliance Core DEVELOPMENT endpoint URL
and the Core service identity; provision the Core credential reference and its
secret material into the runtime secret store; expose the authenticated
Hub-internal routing gate and durable queue endpoints; generate **two distinct**
bearer tokens (one for the queue, one for the routing gate) and place each
token's server counterpart into the Convex deployment environment; provision the
routing gate's durable `SERVICE` authorization binding and the
`ARMA_ENVIRONMENT` / `ARMA_ROUTING_GATE_SERVICE_ID` values; create the
`DEVELOPMENT` synthetic onboarding and credential; place the secret values and
endpoint URLs into the runtime environment; and authorize the bounded test
window. Until all of these are in place, the boundary remains disabled and the
worker idles.
