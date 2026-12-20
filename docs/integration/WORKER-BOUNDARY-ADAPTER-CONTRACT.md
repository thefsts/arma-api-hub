# Worker Boundary — Adapter Contract (Chat 2 → Chat 1)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (owner of `@fsts/governed-product-client`)
**Consumer:** Chat 1 (owner of `apps/worker` runtime and `apps/worker/src/boundary.ts`)

> **Ownership note.** Chat 1 owns the worker runtime and `apps/worker/src/boundary.ts`.
> This document is the **adapter contract** the SDK offers to the worker. It does
> **not** overwrite or modify `apps/worker/**`. Chat 1 wires the worker to this
> contract on its own branch.

---

## 0. Two distinct transports — do not conflate them

There are **two separate transport hops** in the governed path, owned by
different layers and never interchangeable:

```
PRODUCT (worker) ──[ PRODUCT → HUB transport ]──▶ ARMA API HUB ──[ HUB → CORE transport ]──▶ COMPLIANCE CORE
                     HubTransport /                     (Hub server side)      ComplianceCoreTransport /
                     createHttpHubTransport                                    createCoreServiceTransport
                     (packages/governed-product-client)                        (packages/compliance-core-client)
```

- **Product → Hub transport** (`HubTransport`, implemented by
  `createHttpHubTransport` in `packages/governed-product-client/src/http-transport.ts`)
  is what the **worker** uses. It speaks HTTP to the API Hub and nothing else.
- **Hub → Core transport** (`ComplianceCoreTransport`, implemented by
  `createCoreServiceTransport` in `packages/compliance-core-client/src/core-transport.ts`)
  is what the **API Hub server** uses to reach the Compliance Core through an
  injected `CoreServiceInvoker`. It is **not** a worker dependency and the
  worker must never construct or call it.

The worker must **never** import a Convex client, a Core transport
(`ComplianceCoreTransport` / `createCoreServiceTransport`), or a database handle
for governed product traffic. It receives a `HubTransport` and forwards signed
envelopes through it.

---

## 1. The seam the worker consumes (Product → Hub)

The SDK exposes exactly one egress seam to the product — `HubTransport`
(`packages/governed-product-client/src/transport.ts`):

```ts
export interface HubTransport {
  send(signed: GovernedRequest, governedBody: string): Promise<HubResponse>;
  health(): Promise<{ available: boolean; killSwitchEngaged: boolean }>;
}
```

A `HubResponse` is either:

```ts
{
  ok: true;
  body: string;
  correlationId: string;
  accepted?: boolean;
  receiptStatus?: 'ACCEPTED' | 'DUPLICATE';
}
| {
  ok: false;
  code: string;
  correlationId: string;
  retryable?: boolean;
  reason?: string;
}
```

`accepted` / `receiptStatus` distinguish **acceptance for processing** from
**completed execution**. `ACCEPTED` is never completed execution and never a
compliance verdict.

---

## 2. Production HTTP transport — Product → Hub (new in this lane)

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
  receiptVerification: {
    expectedIssuer: 'arma-api-hub',
    secret: process.env.HUB_RECEIPT_SECRET!, // resolved out-of-band; never in source
    expectedKeyId: 'hub-key-0001',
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
- **Receipt verification is mandatory:** the constructor throws
  `HUB_RECEIPT_VERIFICATION_MISSING` if `receiptVerification` is absent or empty.
  A successful (2xx) response is only trusted when it is a **signed receipt**
  that binds the exact request id, correlation id and body hash, with a valid
  signature and a trusted issuer/key.
- **Malformed successful responses are rejected:** a 2xx body that is not a
  valid signed receipt is rejected (`VALIDATION_FAILED` / `INTEGRITY_FAILED`),
  never treated as success.
- **Acceptance ≠ completion:** a verified `ACCEPTED` / `DUPLICATE` receipt yields
  `{ ok: true, accepted, receiptStatus }` — acceptance for processing, not
  completed execution. A `REJECTED` / `DEAD_LETTERED` receipt yields a bounded
  failure (`ok: false`) carrying the receipt's reason code.
- **Redirects are refused:** the request is sent with `redirect: 'manual'`; any
  3xx, a `response.redirected === true`, or a response URL differing from the
  confirmed endpoint URL is rejected as an unapproved endpoint redirect
  (`INTEGRITY_FAILED`, `reason: 'REDIRECT_DENIED'`, non-retryable).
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

## 3. Hub → Core transport (server-side; NOT a worker concern)

The API Hub server reaches the Compliance Core through
`createCoreServiceTransport(config)` (`packages/compliance-core-client/src/core-transport.ts`),
which implements `ComplianceCoreTransport`:

```ts
const coreTransport = createCoreServiceTransport({
  endpoint: {
    surface: 'CONVEX_SERVICE_FUNCTION', // or 'HTTP_GATEWAY' with explicit paths
    confirmed: true,
    environment: 'DEVELOPMENT',
    baseUrl: 'https://<core-host>',
    contractVersion: '1.0.0',
    apiVersion: 'v1',
    serviceIdentityId: '<hub-service-identity>',
    credentialReference: '<credential-name>', // a NAME, never secret material
  },
  invoker,             // injected CoreServiceInvoker (Convex service function)
  entrypoints,
  receiptVerification: { expectedIssuer: 'arma-compliance-core', secret, expectedKeyId },
});
```

Key guarantees (server-side, for Chat 1's awareness — the worker does not use
these directly):

- **Explicit environment binding:** `CoreEndpointContract.environment` is
  required; a mismatched envelope is rejected (`ENVIRONMENT_DENIED`) before
  dispatch.
- **No invented HTTP endpoints:** the actual Core surface is Convex service
  functions (`CONVEX_SERVICE_FUNCTION`). HTTP paths are only accepted when a
  `HTTP_GATEWAY` surface is explicitly confirmed by the Core owner.
- **Credential references only:** `credentialReference` is validated as an
  opaque name; secret material is rejected.
- **Signed receipt verification** is mandatory, identical to the Hub hop.
- **Disposition preservation:** uncertain outcomes (timeout, invoker throw,
  5xx) are preserved as `AMBIGUOUS` in `ApiError.context.disposition` and are
  **never blindly retried**.
- **Health/readiness validation:** health and readiness probes are parsed and
  validated for status, `killSwitchEngaged`, and contract version.

If the Core owner has not confirmed the live invocation contract,
`createUnconfirmedCoreTransport(reason)` fails closed (`DEPENDENCY_UNAVAILABLE`,
`killSwitchEngaged: true`).

---

## 4. Retry disposition the worker should honour

The SDK classifies every outcome into a four-way disposition
(`packages/governed-product-client/src/retry.ts`):

| Disposition | Worker behaviour |
| --- | --- |
| `CLEAN_RETRYABLE` | Retry on `RETRY_SCHEDULE_MS` `[1000, 5000, 30000, 120000, 600000]`, max 5 attempts. |
| `AMBIGUOUS` | Reconcile — never blindly retry an accepted side effect. |
| `TERMINAL` | Dead-letter / stop. |
| `HELD` | Preserve; do not retry until operator action. |

Never blindly retry a post-dispatch timeout or an ambiguous failure; preserve it
for reconciliation.

---

## 5. Health / readiness

`transport.health()` returns `{ available, killSwitchEngaged }`. The adapter
validates the health body: it parses `status`, `killSwitchEngaged`, and
`contractVersion`, treats a version mismatch or an unparseable body as
unavailable, and refuses redirects. This is **observational only** — it is never
a compliance verdict, and the worker must not surface it as one. Core owns
health derivation.

---

## 6. What Chat 1 must do

1. Construct a **Product → Hub** `HubTransport` via `createHttpHubTransport`
   with an owner-confirmed endpoint contract **and** `receiptVerification`.
   Do **not** construct a `ComplianceCoreTransport` in the worker — that is the
   Hub server's Hub → Core hop.
2. Pass the `HubTransport` into the governed product client / worker boundary.
3. Honour the four-way retry disposition and the retry schedule; preserve
   `AMBIGUOUS` outcomes for reconciliation and never blindly retry them.
4. Treat `ACCEPTED` as acceptance for processing, never as completed execution
   or a compliance verdict.
5. Keep the worker runtime free of any direct Core/Convex access.
