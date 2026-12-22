# Worker Boundary — Adapter Contract (Chat 2 → Chat 1)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (owner of `@fsts/governed-product-client` and `packages/compliance-core-client/src/core-transport.ts`)
**Consumer:** Chat 1 (owner of `apps/worker` runtime and `apps/worker/src/boundary.ts`)

> **Ownership note.** Chat 1 owns the worker runtime and `apps/worker/src/boundary.ts`.
> This document is the **adapter contract** the SDK offers to the worker. **No
> worker files are changed in this lane.** Chat 1 wires the worker to this
> contract on its own branch and QA verifies independently.

---

## 0. Two distinct transports — never conflate them, never re-enter Hub ingress

There are **two separate transport hops** in the governed path. They are owned
by different layers, have different interfaces, and are never interchangeable:

```
PRODUCT / AI HUB ──[ HubTransport ]──▶ ARMA API HUB ──[ ComplianceCoreTransport ]──▶ COMPLIANCE CORE
(worker client)      createHttpHubTransport           (Hub server trusted gate)     createCoreServiceTransport
                     packages/governed-product-client                                packages/compliance-core-client
```

- **Product / AI Hub → Hub** uses **`HubTransport`**, implemented by
  `createHttpHubTransport` (`packages/governed-product-client/src/http-transport.ts`).
  This is the only egress the product or worker has.
- **Hub worker → Compliance Core** uses **`ComplianceCoreTransport`** /
  **`CoreServiceInvoker`**, implemented by `createCoreServiceTransport`
  (`packages/compliance-core-client/src/core-transport.ts`), and only **after the
  Hub's own trusted gate** (authentication, authorization, tenant/product/scope
  binding, idempotency, cost reference) has admitted the job.

**Hard rule:** a Core-bound worker job must **never** be sent back into Hub
ingress (`HubTransport.send`) as a way to reach the Core. The Hub ingress is the
product-facing boundary; the Hub → Core hop is a server-side call made by the
Hub after its gate. Re-entering Hub ingress would double-charge, double-verify
and re-run the gate on an already-admitted job. If a worker holds a Core-bound
job, it hands the job to the Hub's Core dispatcher (which owns
`createCoreServiceTransport`), not to `HubTransport`.

The worker must never import a Convex client, a database handle for governed
product traffic, or construct a `ComplianceCoreTransport` on the product side.

---

## 1. Interface the worker consumes — Product / AI Hub → Hub

### 1.1 `HubTransport` (the single egress seam)

`packages/governed-product-client/src/transport.ts`:

```ts
export interface HubTransport {
  send(signed: GovernedRequest, governedBody: string): Promise<HubResponse>;
  health(): Promise<{ readonly available: boolean; readonly killSwitchEngaged: boolean }>;
}

export type HubResponse =
  | {
      readonly ok: true;
      readonly body: string;
      readonly correlationId: string;
      /** Verified receipt acknowledged acceptance. Acceptance != completion. */
      readonly accepted?: boolean;
      readonly receiptStatus?: 'ACCEPTED' | 'DUPLICATE';
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly correlationId: string;
      readonly retryable?: boolean;
      /** Explicit delivery disposition; AMBIGUOUS/HELD are never blind-retried. */
      readonly disposition?: DeliveryDisposition;
      readonly reason?: string;
    };
```

### 1.2 Shared result type (coordinated with Chat 1)

`DeliveryDisposition` and `TransportResult` are exported from
`@arma/compliance-core-client` (shared by both hops). **Change since the
previous delivery:** `TransportResult` failure now carries explicit
`disposition` and `correlationId` at the top level, in addition to
`ApiError.context`:

```ts
export type DeliveryDisposition = 'CLEAN_RETRYABLE' | 'AMBIGUOUS' | 'TERMINAL' | 'HELD';

export type TransportResult =
  | { readonly ok: true; readonly body: string; readonly correlationId: string }
  | {
      readonly ok: false;
      readonly error: ApiError;
      readonly retryable: boolean;
      readonly disposition: DeliveryDisposition;
      readonly correlationId: string;
    };
```

`ApiError.context` also preserves `disposition`, `correlationId`, and the
`idempotencyKey` of the request, so a worker can reconcile an ambiguous outcome
without re-dispatching it.

**Chat 1 action required:** `apps/worker/src/retry.ts` currently types
`FailureClass = 'CLEAN_RETRYABLE' | 'AMBIGUOUS' | 'TERMINAL'` and defaults to
`TERMINAL`. Chat 1 must add `HELD` (preserve work, do not consume retry budget)
and map the shared `disposition` field into its failure class rather than
inferring from `retryable`. Chat 2 has not edited any worker file.

### 1.3 Client-level `GovernedResult`

`createGovernedProductClient` combines the transport disposition with the
closed denial map using the most conservative outcome
(`AMBIGUOUS > HELD > TERMINAL > CLEAN_RETRYABLE`). A `BoundedFailure` exposes
`{ ok: false, code, retryable, ambiguous, disposition, cause, correlationId,
requestId }`. A `GovernedSuccess` exposes `{ ok: true, data, correlationId,
requestId }` — acceptance, never completed execution.

---

## 2. Production HTTP transport — Product / AI Hub → Hub

`createHttpHubTransport(config)` (`packages/governed-product-client/src/http-transport.ts`):

```ts
const transport = createHttpHubTransport({
  endpoint: {
    confirmed: true,
    baseUrl: 'https://<hub-host>',
    invokePath: '/<owner-confirmed-invoke-path>',
    healthPath: '/<owner-confirmed-health-path>',
    environment: 'DEVELOPMENT', // DEVELOPMENT | PREVIEW | PRODUCTION
    apiVersion: '1.0.0',
  },
  receiptVerification: {
    expectedIssuer: 'arma-api-hub',
    secret: process.env.HUB_RECEIPT_SECRET!, // resolved out-of-band; never in source
    expectedKeyId: 'hub-key-0001',
  },
  fetchImpl,          // optional; defaults to global fetch
  timeoutMs: 10_000,  // optional; 100..60000 ms; timeout => AMBIGUOUS
  healthMaxAgeMs: 300_000, // optional; stale/missing checkedAt => unavailable
});
```

### Contract guarantees the worker can rely on

- **Fail closed:** `assertHubEndpointContract` throws `HubEndpointContractError`
  when the endpoint is unconfirmed, invalid, missing a path, or carries an
  unsupported apiVersion. There is **no default path** and no `/v1/governed`
  assumption. A non-`DEVELOPMENT` endpoint must be `https`
  (`HUB_ENDPOINT_TLS_REQUIRED`); `timeoutMs` must be within `100..60000`
  (`HUB_TIMEOUT_INVALID`).
- **Receipt verification is mandatory:** the constructor throws
  `HUB_RECEIPT_VERIFICATION_MISSING` if `receiptVerification` is absent or empty.
  A successful (2xx) response is only trusted when it is a **signed receipt**
  that binds the exact request id, correlation id and body hash, with a valid
  signature and a trusted issuer/key. The receipt is validated against the
  response, never synthesized from the request.
- **Malformed successful responses are rejected:** a 2xx body that is not a
  valid signed receipt is rejected (`VALIDATION_FAILED` / `INTEGRITY_FAILED`,
  `disposition: 'AMBIGUOUS'`), never treated as success.
- **Acceptance ≠ completion:** a verified `ACCEPTED` / `DUPLICATE` receipt yields
  `{ ok: true, accepted, receiptStatus }` — acceptance for processing, not
  completed execution. A `REJECTED` / `DEAD_LETTERED` receipt yields a bounded
  failure (`ok: false`, `disposition: 'TERMINAL'`) carrying the receipt's reason
  code.
- **Body-read failure:** if a 2xx body cannot be read, the outcome is
  `INTEGRITY_FAILED` / `reason: 'BODY_READ_FAILED'` / `disposition: 'AMBIGUOUS'`
  — the Hub may have accepted the request.
- **Redirects are refused:** the request is sent with `redirect: 'manual'`; any
  3xx, a `response.redirected === true`, or a response URL differing from the
  confirmed endpoint URL is rejected as an unapproved endpoint redirect
  (`INTEGRITY_FAILED`, `reason: 'REDIRECT_DENIED'`, `disposition: 'TERMINAL'`).
- **Local isolation:** `send()` rejects a cross-environment envelope
  (`ENVIRONMENT_DENIED`) and a cross-version envelope (`UNSUPPORTED_VERSION`)
  **before** any `fetch`.
- **Bounded status mapping and disposition:** 401 → `AUTHENTICATION_FAILED`
  (TERMINAL), 403 → `AUTHORIZATION_DENIED` (TERMINAL), 409 →
  `IDEMPOTENCY_CONFLICT` (TERMINAL), 429 → `RATE_LIMITED` (CLEAN_RETRYABLE),
  other 4xx → `VALIDATION_FAILED` (TERMINAL), 5xx → `DEPENDENCY_UNAVAILABLE`
  (**AMBIGUOUS** — never blind-retry).
- **Closed error-code set:** only codes in the closed Core/Hub denial set are
  read from the Hub body (`error` / `code` / `failureCode`); an unknown string
  is ignored and the status default is used.
- **Timeout semantics:** an aborted/timed-out request throws so the client
  classifies the outcome as `AMBIGUOUS` (never blindly retried).
- **Correlation headers:** `x-arma-request-id`, `x-arma-correlation-id`,
  `x-arma-service-identity`, `x-arma-environment`, `x-arma-api-version`.

---

## 3. Hub → Core transport (server-side; NOT a worker egress)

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
  declaredContract: loadCoreServiceContract('contracts/compliance-core/core-handoff'),
  invoker,             // injected CoreServiceInvoker (Convex service function)
  entrypoints,         // must equal the declared Core entrypoints
  receiptVerification: { expectedIssuer: 'arma-compliance-core', secret, expectedKeyId },
  timeoutMs: 10_000,
  healthMaxAgeMs: 300_000,
});
```

### Precise invoker interface (Chat 1 wires this in the Hub's Core dispatcher)

> **Reconciled 2026-12-22.** This block previously omitted
> `originatingServiceIdentityId` and `tenantId` and did not mention
> `approvedOriginatingIdentities`. It now matches
> `packages/compliance-core-client/src/core-transport.ts` verbatim, and the
> authoritative record of the whole invocation contract is
> `contracts/compliance-core/core-invocation-contract.json`.

```ts
export interface CoreInvocationBase {
  readonly entrypoint: string;              // must equal the declared entrypoint
  /**
   * The HUB's own authenticated principal on the Hub->Core hop
   * (CoreEndpointContract.serviceIdentityId). The Core authorizes THIS identity.
   */
  readonly serviceIdentityId: string;
  /**
   * The ORIGINATING signed service identity (GovernedRequest.serviceIdentityId).
   * Audit/attribution metadata only — never the Hub's principal. Present on
   * `invoke`; absent on health/readiness probes.
   */
  readonly originatingServiceIdentityId?: string;
  /** Tenant of the originating request (audit linkage). */
  readonly tenantId?: string;
  readonly credentialReference: string;    // opaque name, resolved out-of-band
  readonly correlationId: string;
  readonly requestId: string;
}

export interface CoreInvokeRequest extends CoreInvocationBase {
  readonly kind: 'invoke';
  readonly signed: GovernedRequest;
  readonly governedBody: string;
}

export interface CoreProbeRequest extends CoreInvocationBase {
  readonly kind: 'health' | 'readiness';
}

export type CoreInvocationRequest = CoreInvokeRequest | CoreProbeRequest;

export type CoreInvocationOutcome =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly code: string; readonly httpStatus?: number };

export type CoreServiceInvoker = (
  request: CoreInvocationRequest,
) => Promise<CoreInvocationOutcome>;

/** Approved originating identity bound to the tenants it may act for. */
export interface CoreOriginatingBinding {
  readonly serviceIdentityId: string;
  readonly tenantIds: readonly string[];
}
```

**Originating identity binding.** `CoreServiceTransportConfig.approvedOriginatingIdentities`
is trusted configuration, never a caller assertion. When provided, the
envelope's `serviceIdentityId` must match an approved binding AND its `tenantId`
must be in that binding's `tenantIds`, or the request is rejected before
dispatch (`AUTHENTICATION_FAILED` / `TENANT_DENIED`). When omitted, the transport
accepts only `endpoint.serviceIdentityId` as the originating identity
(single-identity, backwards-compatible mode). A malformed binding throws
`CORE_ORIGINATING_BINDING_INVALID` at construction. The Hub always presents its
own principal to the Core regardless of the originating identity.

### Key guarantees (server-side; Chat 1's awareness)

- **Trusted configuration, not caller assertions:** `declaredContract` is
  required. The transport validates the endpoint's `contractVersion` and
  `apiVersion` against it, validates the wire→Core version mapping
  (`wireToCoreVersion`, e.g. `1.1.0 → v1`), and enforces that the configured
  entrypoints are exactly the declared Convex service functions
  (`CORE_ENTRYPOINT_NOT_PERMITTED`). A non-`DEVELOPMENT` endpoint must be
  `https` (`CORE_ENDPOINT_TLS_REQUIRED`); `timeoutMs` must be within
  `100..60000` (`CORE_TIMEOUT_INVALID`).
- **Explicit environment / identity / credential binding:** a mismatched
  envelope environment (`ENVIRONMENT_DENIED`), service identity
  (`AUTHENTICATION_FAILED`) or invalid credential reference is rejected before
  dispatch. The credential reference is an opaque name; secret material is
  rejected.
- **No invented HTTP endpoints:** the actual Core surface is Convex service
  functions (`CONVEX_SERVICE_FUNCTION`). HTTP paths are only accepted when an
  `HTTP_GATEWAY` surface is explicitly confirmed by the Core owner.
- **Signed receipt verification** is mandatory, identical to the Hub hop.
- **Explicit disposition on the shared result:** timeout → `CORE_TIMEOUT`
  (AMBIGUOUS), invoker throw → `DEPENDENCY_UNAVAILABLE` (AMBIGUOUS), 429 →
  CLEAN_RETRYABLE, 4xx → TERMINAL, 5xx → AMBIGUOUS, `INTEGRATION_INACTIVE` →
  HELD. `correlationId` and `idempotencyKey` are preserved on the failure.
- **Unknown codes are bounded:** a code outside the vendored failure taxonomy
  collapses to `INTERNAL_FAILURE`; the untrusted text is never echoed.
- **Health/readiness validation:** probes are parsed and validated for status,
  `killSwitchEngaged`, contract version, and freshness (`checkedAt` within
  `healthMaxAgeMs`, not future-dated). Missing/stale/unknown stays unknown
  (UNAVAILABLE/DEGRADED).

If the Core owner has not confirmed the live invocation contract,
`createUnconfirmedCoreTransport(reason)` fails closed (`DEPENDENCY_UNAVAILABLE`,
`disposition: 'TERMINAL'`, `killSwitchEngaged: true`).

---

## 4. Fixture pairs for Chat 1

Committed under `contracts/governed-product/fixtures/v1.0.0/` and verified by
`tests/integration/governed-product-fixtures.test.ts`. All material is
test-only synthetic and safe to commit.

### 4.1 Product / AI Hub → Hub pair (issuer `arma-api-hub`)

| Fixture | Kind | Status | Binding |
| --- | --- | --- | --- |
| `signed-receipt.accepted.json` | `SIGNED_RECEIPT` | `ACCEPTED` | request `req-fixture-00000001`, correlation `corr-fixture-0000001`, body `{"reference":"ref-fixture-0001"}` |
| `signed-receipt.rejected.json` | `SIGNED_RECEIPT` | `REJECTED` (`POLICY_DENIED`) | same binding |
| `signed-receipt.duplicate.json` | `SIGNED_RECEIPT` | `DUPLICATE` (`accepted: true`) | same binding |

Verification material (from `fixture-manifest.json` → `verification`):
`issuer: arma-api-hub`, `keyId: fixture-key-0001`, `secret:
test-only-synthetic-fixture-secret`.

### 4.2 Hub worker → Compliance Core pair (issuer `arma-compliance-core`)

| Fixture | Kind | Status | Binding |
| --- | --- | --- | --- |
| `core-receipt.accepted.json` | `CORE_SIGNED_RECEIPT` | `ACCEPTED` | request `req-core-fixture-000001`, correlation `corr-core-fixture-0001`, body `{"operation":"evidence.read","subject":"SYNTH-CORE-FIXTURE"}` |
| `core-receipt.rejected.json` | `CORE_SIGNED_RECEIPT` | `REJECTED` (`POLICY_DENIED`) | same binding |

Verification material (from `fixture-manifest.json` → `coreVerification`):
`issuer: arma-compliance-core`, `keyId: core-fixture-key-0001`, `secret:
test-only-synthetic-core-fixture-secret`.

The Core pair is deliberately signed with different key material than the Hub
pair; a Core receipt verified with Hub material must fail (covered by test).

### 4.3 Health / readiness fixtures

`hub-health.available.json`, `hub-health.degraded.json`,
`core-health.available.json`, `core-readiness.ready.json`,
`core-readiness.not-ready.json` all carry `checkedAt: "1700000000000"` so the
freshness validation can be exercised deterministically.

### 4.4 API Hub → FSTS AI Hub pair (SYNTHETIC issuer `aihub-synthetic-fixture`)

| Fixture | Kind | Status | Binding |
| --- | --- | --- | --- |
| `aihub-receipt.accepted.json` | `AIHUB_SIGNED_RECEIPT` | `ACCEPTED` | request `req-aihub-fixture-00001`, correlation `corr-aihub-fixture-0001`, body `{"operation":"aihub.fixture.ping","subject":"SYNTH-AIHUB-FIXTURE"}` |
| `aihub-receipt.duplicate.json` | `AIHUB_SIGNED_RECEIPT` | `DUPLICATE` (`accepted: true`) | same binding |
| `aihub-receipt.rejected.json` | `AIHUB_SIGNED_RECEIPT` | `REJECTED` (`POLICY_DENIED`) | same binding |
| `aihub-cost-reference.json` | `AIHUB_COST_REFERENCE` | — | `aiExecutionCostReferenceSchema`, no monetary amount |

**The AI Hub issuer/key material is SYNTHETIC TEST-ONLY.** The real AI Hub
issuer id, key id and rotation procedure are unconfirmed and are a
receiving-side blocker (`thefsts/fsts-ai-hub#10`). See
`contracts/ai-hub/ai-hub-connector-contract.json`.

### 4.5 Compatibility fixtures (must be rejected fail-closed)

Under `fixtures/v1.0.0/compatibility/`, listed in
`fixture-manifest.json` → `compatibilityFixtures`:

| Fixture | Kind | Expected |
| --- | --- | --- |
| `unsupported-receipt-schema-version.json` | `SIGNED_RECEIPT` | `RECEIPT_SCHEMA_VERSION_UNSUPPORTED` |
| `unsupported-manifest-contract-version.json` | `GOVERNED_MANIFEST` | `CONFIG_INVALID` |
| `unsupported-manifest-api-version.json` | `GOVERNED_MANIFEST` | `CONFIG_INVALID` |
| `unsupported-manifest-core-version.json` | `GOVERNED_MANIFEST` | `CONFIG_INVALID` |

`verifySignedReceipt` now enforces `receipt.schemaVersion === '1.0.0'`; an
otherwise valid receipt declaring an unsupported schemaVersion fails closed with
`RECEIPT_SCHEMA_VERSION_UNSUPPORTED` (no silent downgrade).

---

## 5. Retry disposition the worker must honour

| Disposition | Worker behaviour |
| --- | --- |
| `CLEAN_RETRYABLE` | Retry on `RETRY_SCHEDULE_MS` `[1000, 5000, 30000, 120000, 600000]`, max 5 attempts. |
| `AMBIGUOUS` | Quarantine / reconcile — never blindly retry an accepted side effect; no duplicate charge. |
| `TERMINAL` | Dead-letter / stop. |
| `HELD` | Preserve work; do not retry and do not consume retry budget until operator action. |

Never blindly retry a post-dispatch timeout, reset, or 5xx; preserve it for
reconciliation with the original `correlationId` and `idempotencyKey`.

---

## 6. Health / readiness

`transport.health()` returns `{ available, killSwitchEngaged }`. The adapter
validates the health body: it parses `status`, `killSwitchEngaged`,
`contractVersion`, and `checkedAt`; a version mismatch, missing/stale/future
timestamp, unparseable body, failed body read, or unrecognized status yields
`available: false`. Redirects are refused. This is **observational only** — it
is never a compliance verdict. Core owns health derivation.

---

## 7. What Chat 1 must do

1. Construct a **Product / AI Hub → Hub** `HubTransport` via
   `createHttpHubTransport` with an owner-confirmed endpoint contract **and**
   `receiptVerification`. Do **not** construct a `ComplianceCoreTransport` on
   the product side.
2. In the Hub server's Core dispatcher (after its trusted gate), construct
   `createCoreServiceTransport` with the authoritative `declaredContract` and
   the declared entrypoints. Never route a Core-bound worker job back through
   Hub ingress.
3. Map the shared `disposition` (`TransportResult.disposition` /
   `HubResponse.disposition`) into the worker failure class, adding `HELD`
   alongside `CLEAN_RETRYABLE | AMBIGUOUS | TERMINAL`.
4. Honour the four-way retry disposition and schedule; preserve `AMBIGUOUS`
   outcomes for reconciliation and never blindly retry them.
5. Treat `ACCEPTED` as acceptance for processing, never as completed execution
   or a compliance verdict.
6. Keep the worker runtime free of any direct Core/Convex access.

## Originating identity vs Hub-to-Core principal (PM follow-up)

The governed envelope carries the **originating signed service identity**
(`GovernedRequest.serviceIdentityId`) and `tenantId`. The Hub authenticates to
Core with the confirmed principal `endpoint.serviceIdentityId`; that principal
is always what `CoreInvocationRequest.serviceIdentityId` receives. The
originating identity and tenant travel as audit metadata
(`originatingServiceIdentityId`, `tenantId`).

`CoreServiceTransportConfig.approvedOriginatingIdentities` (list of
`{ serviceIdentityId, tenantIds }`) declares which originating products/tenants
may relay through this Hub principal. When configured, an unapproved originating
identity fails closed with `AUTHENTICATION_FAILED` and an unapproved tenant with
`TENANT_DENIED` (both `TERMINAL`, before dispatch). When omitted, legacy
single-identity mode applies: the signed identity must equal
`endpoint.serviceIdentityId`. Malformed bindings fail closed at construction
with `CORE_ORIGINATING_BINDING_INVALID`.
