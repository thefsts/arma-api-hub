# Operations — Convergence Deployment Package

**Repository:** `thefsts/arma-api-hub`
**Branch:** `phase9/final-api-hub-convergence` (PR #10)
**Lane:** Chat 1 (core platform / final convergence)

This package is **prepared, not executed**. It states the exact environment
configuration, the non-destructive deployment plan, the regression verification,
and the rollback procedure for the convergence candidate. Nothing here is
performed without the owner's explicit approval. No merge, no deployment, and no
outbound activation happens as part of this document.

## 0. Approval gate

Deployment requires, in order: (1) the owner approves the merge of PR #10 into
`main`; (2) the owner approves the deployment to the approved DEVELOPMENT
deployment `merry-mockingbird-631`; (3) the owner supplies the secret values
out-of-band into the runtime environment or secret store. Until all three are in
place the runtime stays at its fail-closed defaults — outbound delivery disabled
(`API_HUB_OUTBOUND_DELIVERY_DISABLED=true`) and the governed boundary disabled
(`API_HUB_DEV_BOUNDARY_ENABLED=false`).

## 1. Exact environment configuration requirements

Secrets are never committed and never pasted into chat. Each value is read from
the runtime environment or secret store by name only.

### 1.1 Convex deployment environment (`merry-mockingbird-631`)

Set on the Convex deployment, not in the repository:

| Variable | Required value | Secret |
| --- | --- | --- |
| `ARMA_ENVIRONMENT` | `DEVELOPMENT` | no |
| `ARMA_QUEUE_AUTH_TOKEN` | bearer token accepted by `/queue/*` | **yes** |
| `ARMA_ROUTING_GATE_AUTH_TOKEN` | bearer token accepted by `/internal/routing-gate/route` | **yes** |
| `ARMA_QUEUE_ACTOR` | audit actor for queue transitions (default `service:api-hub-worker`) | no |
| `ARMA_ROUTING_GATE_SERVICE_ID` | service identity the gate delegates as (needs a durable `SERVICE` authorization binding) | no |
| `ARMA_OPERATIONS_AUTH_TOKEN` | bearer token accepted by `/operations/events` and `/operations/events/list` | **yes** |
| `ARMA_OPERATIONS_ACTOR` | audit actor for service operational events (default `service:api-hub-api`) | no |
| `ARMA_RECEIPTS_AUTH_TOKEN` | bearer token accepted by `/receipts/record` and `/receipts/metadata-validate` | **yes** |
| `ARMA_OPERATOR_TOKEN` | bearer token accepted by the operator console routes | **yes** |
| `RESEND_WEBHOOK_SECRET` | Svix signing secret for `/v1/webhooks/resend` | **yes** |
| `ARMA_RESEND_WEBHOOK_ENABLED` | explicit `true` to enable the Resend receiver | no |
| `ARMA_RESEND_FORWARDING_ENABLED` | explicit `true` to enable forwarding | no |
| `ARMA_RESEND_SOURCE_ID` | approved Resend source id | no |
| `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN` | bearer token for `/v1/webhooks/resend/ownership` | **yes** |
| `ARMA_RESEND_OWNERSHIP_SERVICE_ID` | service id the ownership route delegates as | no |

The queue, routing-gate, operations, receipts, operator, and Resend-ownership
tokens must all be **distinct** values.

### 1.2 API server process (`node apps/api/dist/server.js`)

| Variable | Required value | Secret |
| --- | --- | --- |
| `API_HUB_ENV` | `development` | no |
| `API_HUB_API_PORT` | listen port (default `8080`) | no |
| `API_HUB_RECEIPT_ISSUER` | issuer written into the acceptance receipt (default `arma-api-hub`) | no |
| `API_HUB_RECEIPT_KEY_ID` | key id written into the acceptance receipt (default `hub-acceptance-v1`) | no |
| `API_HUB_RECEIPT_SECRET` | HMAC secret that signs the acceptance receipt — **required**; absent means 503 `RECEIPT_SIGNING_NOT_CONFIGURED` | **yes** |
| `API_HUB_INGRESS_IDENTITY_SECRETS` | JSON map of approved ingress identities to shared secrets — **required**; absent means 401 `CREDENTIAL_UNKNOWN` | **yes** |
| `API_HUB_DEV_QUEUE_URL` | base URL of the durable queue (`https://merry-mockingbird-631.convex.cloud`) | no |
| `API_HUB_DEV_QUEUE_AUTH_TOKEN` | must equal `ARMA_QUEUE_AUTH_TOKEN` | **yes** |
| `API_HUB_DEV_OPERATIONS_URL` | base URL of the operational sink (`https://merry-mockingbird-631.convex.cloud`) | no |
| `API_HUB_DEV_OPERATIONS_AUTH_TOKEN` | must equal `ARMA_OPERATIONS_AUTH_TOKEN` | **yes** |
| `API_HUB_OUTBOUND_DELIVERY_DISABLED` | `true` (default) until outbound activation is approved | no |
| `API_HUB_LOG_LEVEL` | log level (default `info`) | no |

### 1.3 Worker process (`node apps/worker/dist/main.js`)

| Variable | Required value | Secret |
| --- | --- | --- |
| `API_HUB_ENV` | `development` | no |
| `API_HUB_DEV_BOUNDARY_ENABLED` | `false` (default) until the owner authorizes the window; `true` enables the governed boundary | no |
| `API_HUB_DEV_ROUTING_GATE_URL` | base URL of the routing gate (`https://merry-mockingbird-631.convex.cloud`) | no |
| `API_HUB_DEV_QUEUE_URL` | base URL of the durable queue (`https://merry-mockingbird-631.convex.cloud`) | no |
| `API_HUB_DEV_QUEUE_AUTH_TOKEN` | must equal `ARMA_QUEUE_AUTH_TOKEN` | **yes** |
| `API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN` | must equal `ARMA_ROUTING_GATE_AUTH_TOKEN` | **yes** |
| `API_HUB_DEV_QUEUE_LEASE_OWNER` | lease owner identity the worker reserves under | no |
| `API_HUB_DEV_QUEUE_LEASE_MS` | lease duration in ms (default `60000`) | no |
| `API_HUB_DEV_QUEUE_TENANT_ID` | synthetic tenant partition (`SYNTH-…`) | no |
| `API_HUB_DEV_QUEUE_ENVIRONMENT` | `DEVELOPMENT` | no |
| `API_HUB_DEV_CORE_ENDPOINT` | base URL of the Compliance Core DEVELOPMENT boundary | no |
| `API_HUB_DEV_CORE_SERVICE_IDENTITY` | service identity presented to the Core | no |
| `API_HUB_DEV_CORE_CONTRACT_CONFIRMED` | explicit `true` only after the Core owner confirms the contract; anything else fails closed (`HELD`) | no |
| `API_HUB_DEV_CORE_SURFACE` | confirmed Core surface | no |
| `API_HUB_DEV_CORE_CONTRACT_VERSION` | confirmed contract version (default `1.0.0`) | no |
| `API_HUB_DEV_CORE_API_VERSION` | confirmed API version (default `v1`) | no |
| `API_HUB_DEV_CORE_INVOKE_PATH` | confirmed invoke path — **no default** | no |
| `API_HUB_DEV_CORE_HEALTH_PATH` | confirmed health path — no default | no |
| `API_HUB_DEV_CORE_READINESS_PATH` | confirmed readiness path — no default | no |
| `API_HUB_DEV_CORE_CONTRACT_DIR` | optional confirmed-contract directory | no |
| `API_HUB_DEV_CORE_RECEIPT_ISSUER` | expected issuer of the Core's signed receipt | no |
| `API_HUB_DEV_CORE_RECEIPT_SECRET` | shared secret to verify the Core's signed receipt | **yes** |
| `API_HUB_DEV_CORE_RECEIPT_KEY_ID` | expected key id of the Core's receipt signature | no |
| `API_HUB_DEV_ORIGINATING_IDENTITIES` | JSON map of approved originating identities | no |
| `API_HUB_DEV_CREDENTIAL_REFERENCE` | credential reference bound by the onboarding | no |
| `API_HUB_DEV_CREDENTIAL_KEY_ID` | key id of the DEVELOPMENT credential | no |
| `API_HUB_DEV_CREDENTIAL_ALGORITHM` | signing algorithm (default `HMAC-SHA256`) | no |
| `API_HUB_DEV_CREDENTIAL_SECRET` | signing secret for the DEVELOPMENT credential | **yes** |
| `API_HUB_DEV_REQUEST_TIMEOUT_MS` | per-request timeout (default `5000`) | no |
| `API_HUB_DEV_RECEIPTS_URL` | optional base URL of the receipts boundary | no |
| `API_HUB_DEV_RECEIPTS_AUTH_TOKEN` | must equal `ARMA_RECEIPTS_AUTH_TOKEN` | **yes** |
| `API_HUB_WORKER_POLL_INTERVAL_MS` | poll interval in ms (default `1000`) | no |
| `API_HUB_OUTBOUND_DELIVERY_DISABLED` | `true` (default) until outbound activation is approved | no |

## 2. Non-destructive deployment plan

The deployment is **additive only**. The schema change adds three new tables
(`providerMessageOwnership`, `resendWebhookEvents`, `resendWebhookQuarantine`)
and new indexes; it removes no table, no field, and no index, and it does not
rewrite existing rows. Existing `jobQueue`, `operationalEvents`, and
`credentialVersions` data is untouched. There is no destructive migration and no
data backfill.

The order is fixed so that no unit can observe a half-deployed state:

1. **Confirm the candidate.** Record the exact SHA of
   `phase9/final-api-hub-convergence` and confirm the exact-head CI run is
   green. Do not deploy a SHA whose CI is not green.
2. **Deploy the Convex functions and schema** to `merry-mockingbird-631`
   (`npx convex deploy --yes` against the approved development deployment). The
   schema change is additive, so this is safe while the current functions are
   still running. Verify the three new tables and the new routes exist.
3. **Set the Convex deployment environment** (§1.1). Set the new tokens
   (`ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`,
   `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, `RESEND_WEBHOOK_SECRET`) to distinct
   values. Leave `ARMA_RESEND_WEBHOOK_ENABLED` unset until the owner enables it.
4. **Deploy the API server** with the §1.2 configuration. Confirm it starts and
   binds `API_HUB_API_PORT`. A missing receipt signer or identity map must leave
   the app failing closed (503 / 401) — that is the expected safe state.
5. **Deploy the worker** with the §1.3 configuration and
   `API_HUB_DEV_BOUNDARY_ENABLED=false`. Confirm it starts, logs
   `queue: in-memory-dev-only` (boundary disabled) and idles. It must not send
   anything.
6. **Enable the governed boundary only inside an authorized window** by setting
   `API_HUB_DEV_BOUNDARY_ENABLED=true` and confirming the worker logs
   `queue: durable-http`. If the Core contract is not confirmed the worker must
   return `HELD` (`CORE_ENDPOINT_UNCONFIRMED`) and send nothing.
7. **Enable outbound delivery only with explicit owner approval** by setting
   `API_HUB_OUTBOUND_DELIVERY_DISABLED=false`.

Every step is reversible by configuration. No step deletes data.

## 3. Regression verification

Run the full validation suite on the exact candidate before any deployment:

```bash
node --version                       # must be 24.x
pnpm install --frozen-lockfile
pnpm validate                        # format:check && lint && typecheck && convex:guardrails && test && build && secret:scan && deps:check
```

`pnpm validate` must exit 0. Expected: `format:check`, `lint`, `typecheck`,
`convex:guardrails`, `test`, `build`, `secret:scan` all clean, and
`deps:check` reporting **no known vulnerabilities** at the high audit gate.

Targeted regression suites that must pass:

```bash
npx vitest run tests/integration/executable-runtime-wiring.test.ts
npx vitest run tests/integration/governed-ingress-e2e.test.ts
npx vitest run tests/integration/core-invocation-contract.test.ts
npx vitest run tests/integration/compliance-core-transport-adapter.test.ts
npx vitest run tests/integration/governed-product-client-dispositions.test.ts
npx vitest run tests/integration/resend-webhook-endpoint.test.ts
npx vitest run tests/convex/resend-webhooks.test.ts
npx vitest run tests/unit/resend-verification.test.ts
npx vitest run packages/governed-product-adapters/src/interop-acceptance.test.ts
npx vitest run packages/governed-product-adapters/src/adapters.test.ts
npx vitest run packages/governed-product-adapters/src/schema.test.ts
```

Post-deployment smoke checks against `merry-mockingbird-631` (authenticated):

- `POST /queue/size` with the queue token returns 200; the routing-gate token is
  rejected 401.
- `POST /internal/routing-gate/route` rejects an unauthenticated request 401.
- `POST /operations/events/list` with the operations token returns 200; without
  it returns 401.
- `POST /v1/webhooks/resend` with an invalid signature is rejected and nothing is
  accepted.
- The worker logs `queue: durable-http` when the boundary is enabled and sends
  nothing when the Core contract is unconfirmed.

## 4. Rollback procedure

Rollback is configuration-first and requires no data restore, because the
deployment is additive.

1. **Stop outbound dispatch immediately.** Set
   `API_HUB_DEV_BOUNDARY_ENABLED=false` and restart the worker; it returns to
   its disabled default and idles. If any dispatch must stop at once, engage the
   control-plane kill switch (`CONTROL_PLANE` / `global`) or the connector kill
   switch — held work is preserved and is never discarded.
2. **Stop the API server** (or leave it running with the receipt signer removed
   so it fails closed 503). No job is enqueued while the boundary is disabled.
3. **Revert the Convex deployment** to the previous function/schema revision
   (`npx convex deploy` from the previous commit). Because the schema change is
   additive, reverting the functions is safe and leaves the three new tables
   empty and harmless; they can be left in place or dropped later with owner
   approval. Existing `jobQueue`, `operationalEvents`, and `credentialVersions`
   rows are untouched.
4. **Rotate the new tokens** if any may have been exposed: regenerate
   `ARMA_OPERATIONS_AUTH_TOKEN`, `ARMA_RECEIPTS_AUTH_TOKEN`,
   `ARMA_RESEND_OWNERSHIP_AUTH_TOKEN`, and `RESEND_WEBHOOK_SECRET`, and update
   their client counterparts. Revocation is permanent and cannot be bypassed.
5. **Confirm the safe state.** The worker idles with the boundary disabled, the
   API server fails closed, and no production system was touched.

## 5. What this package does not do

It does not merge, deploy, or activate anything. It does not enable outbound
delivery. It does not create new infrastructure, a new database, a new queue, a
new sandbox, a new frontend, a Clerk application, or any paid resource. It
requires the owner's explicit approval at every gate in §0.
