# Worker Boundary — Adapter Contract (Chat 2 → Chat 1)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (owner of `@fsts/governed-product-client`)
**Consumer:** Chat 1 (owner of `apps/worker` runtime and `apps/worker/src/boundary.ts`)

> **Ownership note.** Chat 1 owns the worker runtime and `apps/worker/src/boundary.ts`.
> This document is the **adapter contract** the SDK offers to the worker. It does
> **not** overwrite or modify `apps/worker/**`. Chat 1 wires the worker to this
> contract on its own branch.

---

## 1. The seam the worker consumes

The SDK exposes exactly one egress seam — `HubTransport`
(`packages/governed-product-client/src/transport.ts`):

```ts
export interface HubTransport {
  send(signed: GovernedRequest, governedBody: string): Promise<HubResponse>;
  health(): Promise<{ available: boolean; killSwitchEngaged: boolean }>;
}
```

A `HubResponse` is either:

```ts
{ ok: true; body: string; correlationId: string }
| { ok: false; code: string; correlationId: string; retryable?: boolean }
```

The worker must **never** import a Convex client, a Core transport, or a database
handle for governed product traffic. It receives a `HubTransport` and forwards
signed envelopes through it.

---

## 2. Production HTTP transport (new in this lane)

`createHttpHubTransport(config)` (`packages/governed-product-client/src/http-transport.ts`)
implements `HubTransport` over HTTP to the API Hub:

```ts
const transport = createHttpHubTransport({
  endpoint: {
    confirmed: true,
    baseUrl: 'https://<hub-host>',
    invokePath: '/<owner-confirmed-invoke-path>',
    healthPath: '/<owner-confirmed-health-path>',
    environment: 'DEVELOPMENT',
    apiVersion: '1.0.0',
  },
  fetchImpl,          // optional; defaults to global fetch
  timeoutMs: 10_000,  // optional; timeout => AMBIGUOUS
});
```

### Contract guarantees the worker can rely on

- **Fail closed:** `assertHubEndpointContract` throws `HubEndpointContractError`
  when the endpoint is unconfirmed, invalid, missing a path, or carries an
  unsupported apiVersion. There is **no default path** and no `/v1/governed`
  assumption.
- **Local isolation:** `send()` rejects a cross-environment envelope
  (`ENVIRONMENT_DENIED`) and a cross-version envelope (`UNSUPPORTED_VERSION`)
  **before** any `fetch`.
- **Bounded status mapping:** 401 → `AUTHENTICATION_FAILED`, 403 →
  `AUTHORIZATION_DENIED`, 409 → `IDEMPOTENCY_CONFLICT`, 429 → `RATE_LIMITED`,
  5xx → `DEPENDENCY_UNAVAILABLE`, other 4xx → `VALIDATION_FAILED`.
- **Body error preference:** a bounded error code in the Hub JSON body
  (`error` / `code` / `failureCode`) is preferred over the status default.
- **Timeout semantics:** an aborted/timed-out request throws so the client
  classifies the outcome as `AMBIGUOUS` (never blindly retried).
- **Correlation headers:** `x-arma-request-id`, `x-arma-correlation-id`,
  `x-arma-service-identity`, `x-arma-environment`, `x-arma-api-version`.

---

## 3. Retry disposition the worker should honour

The SDK classifies every outcome into a four-way disposition
(`packages/governed-product-client/src/retry.ts`):

| Disposition | Worker behaviour |
| --- | --- |
| `CLEAN_RETRYABLE` | Retry on `RETRY_SCHEDULE_MS` `[1000, 5000, 30000, 120000, 600000]`, max 5 attempts. |
| `AMBIGUOUS` | Reconcile — never blindly retry an accepted side effect. |
| `TERMINAL` | Dead-letter / stop. |
| `HELD` | Preserve; do not retry until operator action. |

---

## 4. Health / readiness

`transport.health()` returns `{ available, killSwitchEngaged }`. This is
**observational only** — it is never a compliance verdict, and the worker must
not surface it as one. Core owns health derivation.

---

## 5. What Chat 1 must do

1. Construct a `HubTransport` (via `createHttpHubTransport` with an
   owner-confirmed endpoint contract, or the injected `CoreServiceInvoker` path
   for Core traffic).
2. Pass it into the governed product client / worker boundary.
3. Honour the four-way retry disposition and the retry schedule.
4. Keep the worker runtime free of any direct Core/Convex access.
