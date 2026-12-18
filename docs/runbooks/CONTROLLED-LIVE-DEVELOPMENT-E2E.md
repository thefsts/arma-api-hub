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

Prove, against the real DEVELOPMENT deployments and a synthetic tenant, that the
complete governed path works end to end:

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

## Guardrails

The test runs only in the DEVELOPMENT environment (`API_HUB_ENV=development`).
It uses only synthetic identifiers. It does not contact a real vendor, does not
use customer data, and does not write to any production system. The
DEVELOPMENT boundary is disabled by default and must be enabled explicitly for
the duration of the test; it fails closed when any required configuration is
missing and refuses to start if the enable flag is set outside DEVELOPMENT.

No production endpoint is used as a fallback. If a required DEVELOPMENT
endpoint is not supplied, the worker fails closed at startup rather than
guessing a destination.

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
| Core DEVELOPMENT endpoint | Base URL of the Core governed boundary (`/v1/governed` and `/health`) | Core owner, out-of-band |
| Core service identity | The service identity the Hub presents to the Core | Core owner, out-of-band |
| Core credential reference | The key reference the Core accepts for that service identity | Core owner, out-of-band |
| Core credential material | The signing secret for the DEVELOPMENT credential | Owner, into the secret store only |
| Core contract version | Must be `1.0.0` (the Hub's supported contract version) | Core contract registry |

The Hub-side routing gate and durable queue are Hub-internal endpoints that the
owner exposes for the test. They are authenticated with a shared bearer token
that the owner generates and places in the runtime environment; the token is
never committed and never pasted into chat.

## Required configuration (variable names only)

All variables below are read from the runtime environment. Values are never
written into the repository. Secret values are supplied by the owner directly
into the environment or secret store.

| Variable | Purpose | Secret |
| --- | --- | --- |
| `API_HUB_ENV` | Must be `development` for the boundary to enable | no |
| `API_HUB_DEV_BOUNDARY_ENABLED` | Explicit DEVELOPMENT-only enable flag (default `false`) | no |
| `API_HUB_DEV_ROUTING_GATE_URL` | Base URL of the authenticated Hub-internal routing gate | no |
| `API_HUB_DEV_QUEUE_URL` | Base URL of the authenticated durable queue endpoint | no |
| `API_HUB_DEV_INTERNAL_AUTH_TOKEN` | Shared bearer token for the Hub-internal gate and queue | **yes** |
| `API_HUB_DEV_CORE_ENDPOINT` | Base URL of the Compliance Core DEVELOPMENT boundary | no |
| `API_HUB_DEV_CORE_SERVICE_IDENTITY` | Service identity presented to the Core | no |
| `API_HUB_DEV_CREDENTIAL_REFERENCE` | Credential reference bound by the synthetic onboarding | no |
| `API_HUB_DEV_CREDENTIAL_KEY_ID` | Key id of the DEVELOPMENT credential (reference, not material) | no |
| `API_HUB_DEV_CREDENTIAL_ALGORITHM` | Signing algorithm (default `HMAC-SHA256`) | no |
| `API_HUB_DEV_CREDENTIAL_SECRET` | Signing secret for the DEVELOPMENT credential | **yes** |
| `API_HUB_DEV_REQUEST_TIMEOUT_MS` | Per-request timeout for boundary HTTP calls (default `5000`) | no |

The two secret variables (`API_HUB_DEV_INTERNAL_AUTH_TOKEN` and
`API_HUB_DEV_CREDENTIAL_SECRET`) must be provisioned into the runtime secret
store by the owner. They must never be committed, logged, or pasted into chat.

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
| Tenant | `SYNTH-TENANT-E2E-01` | New synthetic tenant, DEVELOPMENT only |
| Product | `arma-system-360` | Existing pilot product identity |
| Environment | `PRODUCTION` onboarding row scoped to the dev deployment | Or a dedicated `DEVELOPMENT` onboarding row; the binding is exact |
| Hub routing identity | `arma-system-360` | Service identity the product calls as |
| Allowed scope | `compliance.read` | Maps to Core `runtime:read` |
| Allowed operation | `compliance.applicability.read` | Governed read action |
| Contract version | `1.0.0` | Supported contract version |
| Connector | `conn-synth-e2e-01` | Synthetic connector subscription |
| Vendor | `vnd-synth-e2e-01` | Synthetic vendor record, DEVELOPMENT only |

The synthetic onboarding is registered in `PROPOSED` state and walked through
`REVIEWED -> APPROVED -> PROVISIONED -> VERIFIED -> ACTIVE` using the existing
onboarding lifecycle mutations. No real product is onboarded.

## Durable queue requirements

When the DEVELOPMENT boundary is enabled, the worker requires the durable HTTP
queue endpoint (`API_HUB_DEV_QUEUE_URL`). The in-memory queue is never treated
as durable infrastructure and is not used for the live test. The durable queue
must:

- persist job identity, idempotency key, correlation ID, causation ID, request
  ID, cost-event ID, retry state, held state, and reconciliation state across a
  worker restart;
- support the operations the worker uses: enqueue, reserve, ack, dead-letter,
  hold, hold-for-reconciliation, release, and size;
- authenticate every call with the shared bearer token
  (`API_HUB_DEV_INTERNAL_AUTH_TOKEN`);
- preserve held work (a governance block never discards a job and never consumes
  its retry budget) and quarantine ambiguous work (never auto-replayed).

## Procedure

**Step 1 — Confirm authorization and freeze.** Confirm the owner has authorized
the single bounded test window. Confirm no other deployment or production
activation is in scope. Record the start time and the exact commit under test.

**Step 2 — Provision configuration out-of-band.** The owner places the two
secret values and the endpoint URLs into the runtime environment or secret
store. Confirm every required variable name from the table above is present.
Do not enable the boundary yet.

**Step 3 — Seed synthetic control-plane records.** In the Hub Convex
development deployment, register the synthetic vendor and connector
subscription, register the synthetic onboarding, and walk it to `ACTIVE`.
Create and activate the synthetic credential version for the synthetic service
identity. Confirm no kill switch, vendor shutdown, or spend limit is engaged.

**Step 4 — Enable the DEVELOPMENT boundary.** Set
`API_HUB_DEV_BOUNDARY_ENABLED=true` with `API_HUB_ENV=development` and start the
worker. Confirm the worker logs that the boundary is enabled and that the queue
is `durable-http` (not `in-memory-dev-only`). If startup fails closed with
`CONFIG_MISSING` or `CONFIG_INVALID`, stop: a required variable is missing or
misconfigured.

**Step 5 — Dispatch one synthetic job.** Enqueue a single governed-dispatch job
carrying the synthetic request and signed envelope. Observe the worker reserve
the job, consult the authenticated routing gate, resolve the credential
reference, and forward to the Core DEVELOPMENT boundary exactly once.

**Step 6 — Verify the positive outcome.** Confirm the job is acknowledged and
that the Core boundary returned a transport success. Confirm the forwarded
envelope preserved the request ID, correlation ID, and idempotency key. Confirm
no second dispatch occurred.

**Step 7 — Verify a governance hold.** Engage the connector kill switch for the
synthetic connector, enqueue a second synthetic job, and confirm the job is
HELD (not dead-lettered, retry budget unchanged, never forwarded). Release the
kill switch and confirm the job resumes and dispatches once. This proves the
temporary control preserves accepted work.

**Step 8 — Verify permanent revocation cannot be bypassed.** Revoke the
synthetic credential, enqueue a third synthetic job, and confirm it is
dead-lettered as `CREDENTIAL_REVOKED` and never forwarded. Confirm a governance
release does not resurrect it.

**Step 9 — Verify ambiguous delivery is not replayed.** Only if a safe synthetic
fault-injection path exists on the Core DEVELOPMENT boundary, induce a timeout
after send and confirm the job is quarantined for reconciliation and never
automatically replayed. If no such path exists, mark this case as not exercised
and record why.

**Step 10 — Disable and clean up.** Set `API_HUB_DEV_BOUNDARY_ENABLED=false` and
restart the worker so the boundary returns to its disabled default. Remove the
synthetic credential secret from the runtime environment. Leave the synthetic
control-plane records in place for audit, or mark the synthetic onboarding
`REVOKED` if the owner prefers.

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

The test is complete when the positive dispatch, the governance hold and resume,
and the permanent revocation cases have each been observed once against the real
DEVELOPMENT deployments, with evidence recorded and with the boundary returned
to its disabled default. Any failure to fail closed, any duplicate dispatch, and
any forward after revocation is a blocking defect and stops the test.

## Out of scope

This plan does not merge or deploy any branch, does not activate any production
path, does not contact any real vendor, does not use customer data, and does not
request that the owner paste any secret into chat.

## Owner configuration actions required before execution

The owner must, out-of-band: supply the Compliance Core DEVELOPMENT endpoint URL
and the Core service identity; provision the Core credential reference and its
secret material into the runtime secret store; expose the authenticated
Hub-internal routing gate and durable queue endpoints and generate the shared
bearer token; place the two secret values and the endpoint URLs into the runtime
environment; and authorize the bounded test window. Until all of these are in
place, the boundary remains disabled and the worker idles.
