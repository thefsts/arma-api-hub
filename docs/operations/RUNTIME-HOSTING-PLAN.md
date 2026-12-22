# Operations — API Server and Worker Runtime Hosting Plan

**Repository:** `thefsts/arma-api-hub`
**Lane:** Chat 1 (core platform / final convergence)
**Constraint:** existing approved infrastructure only; **$0 additional spending**; the API Hub remains headless.

This document establishes how the two long-lived runtime units — the
service-facing API server (`apps/api`) and the durable worker (`apps/worker`) —
are hosted. It does not provision anything. It selects no new provider, creates
no new database, no new queue, no new sandbox, no new managed platform, and no
paid tier. The plan is written so that the owner can authorize hosting later
without any further design work and without any additional spend.

## 1. What already exists (the approved infrastructure)

There is exactly one approved non-production environment and it is already
provisioned:

| Resource | Identity | Already approved | Cost |
| --- | --- | --- | --- |
| Convex development deployment | `merry-mockingbird-631` (`https://merry-mockingbird-631.convex.cloud`) | Yes — the single approved non-production deployment | Existing |
| Repository and CI | `thefsts/arma-api-hub`, GitHub Actions (Node 24, pnpm 10.34.5) | Yes | Existing |
| Development host | the operator's existing development host / sandbox | Yes | Existing |

The Convex deployment already holds the durable control plane: the `jobQueue`
table and its `/queue/*` HTTP routes, the `/internal/routing-gate/route` gate,
the `/receipts/*` routes, the `/operations/events` routes, the Resend webhook
tables and routes, and every other schema table. **No new database and no new
queue are required or permitted.** Both runtime units are stateless Node 24
processes that talk only to this deployment over HTTPS.

## 2. The two runtime units

### API server (`apps/api`)

Started with `node apps/api/dist/server.js` (or `pnpm --filter @arma/api start`).
It is a Fastify HTTP server that binds `0.0.0.0` on `API_HUB_API_PORT` (default
`8080`). It validates signed service requests, enqueues governed-dispatch jobs
through the authenticated `/queue/jobs` boundary, returns a request-bound
`SignedReceipt`, and forwards operational events to the durable `/operations/events`
sink. It holds no durable state of its own: every piece of state lives in the
Convex deployment. It fails closed — without a configured receipt signer it
returns **503 `RECEIPT_SIGNING_NOT_CONFIGURED`** before enqueueing anything, and
without an ingress identity map it returns **401 `CREDENTIAL_UNKNOWN`**.

### Worker (`apps/worker`)

Started with `node apps/worker/dist/main.js` (or `pnpm --filter @arma/worker start`).
It polls the durable queue every `API_HUB_WORKER_POLL_INTERVAL_MS` (default
`1000`), reserves a job under a lease, routes it through the authenticated
routing gate, resolves the credential reference, and forwards to the Compliance
Core through the confirmed contract-backed transport. Its only durable state is
the lease and job row in the Convex `jobQueue` table. When no governed boundary
is configured it idles — it does not invent a destination. When the Core
invocation contract is unconfirmed it fails closed with `CORE_ENDPOINT_UNCONFIRMED`
and disposition `HELD`, preserving the work without consuming the retry budget.

## 3. Hosting plan within the approved infrastructure

The hosting plan has two tiers and no others.

**Development / integration (the only tier in scope today).** Run the API server
and the worker as long-running Node 24 processes on the existing development
host, pointed at `merry-mockingbird-631`. Both processes are stateless, so a
restart is safe: the API server can be restarted at any time (the queue is the
source of truth) and the worker reclaims any expired lease on restart. Nothing
new is provisioned and nothing is paid for.

**Bounded validation windows.** For a short, owner-authorized validation window
the two processes may be started ephemerally on the existing CI runner or the
development host, driven by the live harness in `tests/certification/live/`.
This is validation only, never durable hosting, and it is gated on
`API_HUB_LIVE_E2E_AUTHORIZED=true` plus `API_HUB_ENV=development`.

**Production is deliberately not selected.** The runtime is provider-agnostic
and this plan does not choose a production provider. Any future production host
must satisfy the same four requirements — a long-running process, outbound HTTPS
to the approved Convex deployment, secret injection through the runtime
environment, and Node 24 — and its selection must be recorded in a documented
ADR with its tradeoffs and the owner's explicit approval. Until then the plan
stops at the development tier.

## 4. Process requirements any host must satisfy

| Requirement | Why |
| --- | --- |
| Node.js 24.x | `.node-version`, `engines.node`, and the workspace build all require Node 24. |
| Long-running process | The worker polls continuously; a short-lived function cannot hold a lease or drain retries. |
| Outbound HTTPS to `merry-mockingbird-631.convex.cloud` | The durable queue, gate, receipts, and operations boundaries are Convex HTTP routes. |
| Secret injection through the environment | Secrets are never committed; they are read from the runtime environment or secret store by name. |
| No inbound requirement for the worker | The worker only calls out; it needs no public listener. |
| A single public listener for the API server | `API_HUB_API_PORT`, bound to `0.0.0.0`, behind whatever ingress the owner already operates. |

## 5. Cost position

**$0 additional spending.** The plan provisions no new resource. The only
external dependency is the already-approved Convex development deployment and
the already-approved repository/CI. Both runtime units are plain Node 24
processes that run on hardware the owner already operates. There is no new
database, no new queue, no new secrets manager, no new sandbox, and no new paid
tier.

## 6. What this plan explicitly does not do

It does not provision, deploy, or activate anything. It does not select a
production provider. It does not create a new frontend, a Clerk application, a
sandbox, a database, or paid infrastructure. It does not enable outbound
delivery — `API_HUB_OUTBOUND_DELIVERY_DISABLED` defaults to `true` and the
governed boundary is disabled by default. Deployment and outbound activation
require the owner's explicit approval.
