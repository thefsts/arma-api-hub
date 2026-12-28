# Defect Register — Chat 6 Build Recovery, Code Repair & Regression Prevention

Baseline: `main` @ `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`.
Repair branch: `repair/chat6-convergence-reconciliation` (PR #20), reconciled onto
the Phase 9 convergence candidate `phase9/final-api-hub-convergence` @ `e9f5cc3`.
Scope: confirmed defects found by code inspection of the baseline control plane.
Every entry below has a root-cause repair and an automated regression test in
`tests/regression/chat6-repairs.test.ts`.

Verification method: the regression suite was run against the unmodified
baseline (repairs temporarily reverted) and **12 of 23 tests failed**, confirming
the tests detect the defects; with the repairs applied, all **27** tests pass on
the convergence candidate. (The original 23-test suite was reconciled onto the
convergence code, which uses durable queue/processor semantics; three tests were
added — retry-transition de-duplication and the bounded replay guard — bringing
the reconciled suite to 27.) DEF-012 and DEF-013 are covered by a separate
three-test file, `tests/regression/chat6-dependency-hygiene.test.ts`.

| ID | Severity | Component | Status |
| --- | --- | --- | --- |
| DEF-001 | High | `packages/auth` | Repaired |
| DEF-002 | Critical | `packages/policy` (admission) | Repaired |
| DEF-003 | High | `packages/policy` (policy engine) | Repaired |
| DEF-004 | High | `apps/worker` (processor) | Repaired |
| DEF-005 | High | `apps/worker` (queue + processor) | Repaired |
| DEF-006 | Medium | `apps/worker` (main loop) | Repaired |
| DEF-007 | High | `packages/config` | Repaired |
| DEF-008 | High | `apps/api` | Repaired |
| DEF-009 | Medium | `packages/database` | Repaired |
| DEF-010 | Medium | `apps/api` (server entrypoint) | Repaired |
| DEF-011 | Low | `packages/observability` | Repaired |

---

## DEF-001 — Expired / retired credentials were accepted

- **Severity:** High (authentication bypass of credential lifecycle).
- **Component:** `packages/auth/src/index.ts` — `checkCredential`.
- **Root cause:** `checkCredential` only rejected `REVOKED` and `expiresAt`.
  A credential in state `EXPIRED` was treated as usable, and a `ROTATING`
  credential remained usable forever after its `overlapUntil` window closed.
- **Reproduction:** put a credential with `state: 'EXPIRED'` (or `ROTATING`
  with `overlapUntil` in the past) in the store, call `checkCredential`; it
  returned `{ ok: true }`.
- **Repair:** fail closed on `EXPIRED`, and on `ROTATING` when
  `now >= overlapUntil`, both returning `CREDENTIAL_EXPIRED`.
- **Regression test:** `DEF-001 credential expiry is enforced fail-closed`
  (4 tests).
- **Verification:** baseline fails 2 of 4; repaired passes all 4.

## DEF-002 — A key could sign for a different service identity

- **Severity:** Critical (service-identity spoofing / policy inheritance).
- **Component:** `packages/policy/src/admission.ts` — `admitServiceRequest`.
- **Root cause:** the admission pipeline checked credential state but never
  compared `credential.record.serviceId` with `envelope.serviceId`. A valid key
  owned by service A could sign an envelope claiming `serviceId: B` and inherit
  B's policy, capabilities and tenant scope.
- **Reproduction:** create a harness for `arma-sentinel`, sign an envelope with
  `serviceId: 'arma-other-service'` using the sentinel key, admit it; it was
  admitted.
- **Repair:** new failure code `CREDENTIAL_SERVICE_MISMATCH`; the pipeline now
  compares the credential's owning service with the envelope's claimed service
  immediately after the credential-state check.
- **Regression test:** `DEF-002 a key may only sign for the service that owns
  it`.
- **Verification:** baseline admits; repaired returns
  `CREDENTIAL_SERVICE_MISMATCH`.

## DEF-003 — Tenant-scoped services accepted requests with no tenant

- **Severity:** High (tenant isolation bypass).
- **Component:** `packages/policy/src/index.ts` — `evaluatePolicy`.
- **Root cause:** the `TENANT_REQUIRED` branch was unreachable: the code only
  validated a tenant when `request.tenant` was present, so a tenant-scoped (or
  `REGULATED`) service silently accepted an unscoped request.
- **Reproduction:** service with `authorizedTenantIds: ['tenant-alpha']`,
  request with no tenant; policy returned `{ ok: true }`.
- **Repair:** compute `tenantScoped` from `authorizedTenantIds`; when the
  request carries no tenant, deny with `TENANT_REQUIRED` if the service is
  tenant-scoped or classified `REGULATED`.
- **Regression test:** `DEF-003 tenant-scoped services must carry an authorized
  tenant` (3 tests).
- **Verification:** baseline fails 2 of 3; repaired passes all 3.

## DEF-004 — A throwing job handler lost the job and produced an unhandled rejection

- **Severity:** High (job loss, process instability).
- **Component:** `apps/worker/src/processor.ts` — `processJob`.
- **Root cause:** `handler(job)` was awaited without a try/catch. An exception
  propagated out of `processJob`, leaving the job reserved in-flight forever and
  the rejection unhandled.
- **Reproduction:** reserve a job, call `processJob` with a handler that throws;
  the promise rejects and the job is neither acked nor held for reconciliation.
- **Repair:** handler exceptions are caught and mapped to an `AMBIGUOUS`
  failure outcome (reason = error message or `HANDLER_EXCEPTION`). Under the
  convergence semantics `AMBIGUOUS` is quarantined as `HELD_FOR_REVIEW` — never
  blind-retried and never silently dead-lettered, because the side effect may
  already have happened.
- **Regression test:** `DEF-004 a throwing handler is quarantined, never
  silently lost` → `converts a handler exception into an ambiguous
  reconciliation hold`.
- **Verification:** baseline rejects; repaired returns `HELD_FOR_REVIEW` with
  `inFlightCount() === 0`.

## DEF-005 — Retry leaked the in-flight reservation and could duplicate a job

- **Severity:** High (duplicate processing / reservation leak).
- **Component:** `apps/worker/src/queue.ts`, `apps/worker/src/processor.ts`.
- **Root cause:** the retry path re-enqueued the job without releasing the
  in-flight reservation, and `InMemoryQueue.enqueue` appended without checking
  for an existing `jobId`. A retried job could be both in-flight and ready, and
  re-enqueueing the same job twice created two processable copies.
- **Reproduction:** reserve a job, process it with a `CLEAN_RETRYABLE` failure,
  then reserve twice; the reservation leaked and duplicate copies could be
  reserved.
- **Repair:** the retry path releases the in-flight reservation before
  re-enqueueing (or uses the durable `reschedule` path when available);
  `enqueue` de-duplicates by `jobId`; a strictly-greater `attempt` on the same
  identity is treated as the retry transition rather than a duplicate; `reserve`
  skips jobs that are already in-flight; added `inFlightCount()` for leak
  detection.
- **Regression test:** `DEF-005 retries release the reservation and never
  duplicate a job` (3 tests).
- **Verification:** baseline fails; repaired passes all 3.

## DEF-006 — Worker loop could overlap ticks and leak unhandled rejections

- **Severity:** Medium (concurrent processing, crash on tick error).
- **Component:** `apps/worker/src/main.ts` (now `apps/worker/src/loop.ts`).
- **Root cause:** `setInterval(() => void tick(), ...)` started a new tick on
  every interval regardless of whether the previous tick had settled, and any
  rejection escaped as an unhandled promise rejection. Shutdown cleared nothing
  and did not drain the in-flight tick.
- **Reproduction:** a tick that rejects or is slow; the interval overlaps and
  the rejection is unhandled.
- **Repair:** extracted a deterministic `createWorkerLoop` with single-flight
  guarding, error routing via `onTickError`, idempotent `stop()` that clears the
  interval and drains the in-flight tick before `onStop`.
- **Regression test:** `DEF-006 the worker loop is single-flight, drains, and
  never leaks rejections` (3 tests).
- **Verification:** repaired passes all 3.

## DEF-007 — Boolean env vars could not be set to false

- **Severity:** High (kill-switch could not be released; misconfiguration).
- **Component:** `packages/config/src/index.ts`.
- **Root cause:** `z.coerce.boolean()` treats any non-empty string as `true`,
  so `API_HUB_OUTBOUND_DELIVERY_DISABLED=false` parsed as `true` and outbound
  delivery could never be enabled via environment configuration. Ambiguous
  spellings were also silently accepted.
- **Reproduction:** `loadConfig({ API_HUB_OUTBOUND_DELIVERY_DISABLED: 'false' })`
  returned `true`.
- **Repair:** replaced coercion with a strict `booleanFlag` preprocessor that
  accepts only `true`/`false`/`1`/`0` and fails closed on anything else.
- **Regression test:** `DEF-007 boolean env vars parse explicitly instead of
  coercing any string to true` (3 tests).
- **Verification:** baseline fails 2 of 3; repaired passes all 3.

## DEF-008 — API `/v1/validate` had no replay guard and did not bind signature key id

- **Severity:** High (replay of a validly signed envelope; key-id confusion).
- **Component:** `apps/api/src/app.ts` (new `apps/api/src/replay.ts`).
- **Root cause:** the service-facing API verified the signature but never
  consumed the nonce, so a captured envelope could be replayed indefinitely
  inside the clock-skew window. It also verified `envelope.signature.value`
  without checking `envelope.signature.keyId === envelope.keyId`.
- **Reproduction:** POST the same signed envelope twice; both returned 200.
- **Repair:** added a bounded `InMemoryReplayGuard` (injectable via
  `BuildAppOptions.replayGuard` for a durable store) consumed after signature
  verification, returning 401 `NONCE_REPLAYED` (`errorClass: REPLAY`); added
  the signature-key-id binding check returning 401 `SIGNATURE_INVALID`. The
  governed dispatch path retains its durable routing-gate replay protection; the
  in-memory guard is the bounded fallback for the stateless validate path.
- **Regression test:** `DEF-008 the API rejects replayed nonces and mismatched
  signature key ids` (3 tests, including the bounded replay guard).
- **Verification:** baseline fails 2 of 3; repaired passes all 3.

## DEF-009 — In-memory idempotency and nonce registries were unbounded

- **Severity:** Medium (unbounded memory growth).
- **Component:** `packages/database/src/index.ts`.
- **Root cause:** `InMemoryIdempotencyRepository.records` grew forever (no TTL,
  no cap); `InMemoryNonceRepository` evicted expired entries but had no cap
  against a flood of unique nonces inside the window.
- **Reproduction:** record many unique idempotency keys; the map grows without
  limit and keys never expire.
- **Repair:** idempotency records now carry a TTL (default 24h, injectable) and
  both registries enforce `maxEntries` with expired-then-oldest eviction; added
  `size()` diagnostics.
- **Regression test:** `DEF-009 in-memory registries are bounded` (3 tests).
- **Verification:** repaired passes all 3.

## DEF-010 — API server had no graceful shutdown

- **Severity:** Medium (in-flight requests cut off on deploy/restart).
- **Component:** `apps/api/src/server.ts` (new `apps/api/src/lifecycle.ts`).
- **Root cause:** the API entrypoint registered no `SIGINT`/`SIGTERM` handler,
  so a signal terminated the process immediately without closing the HTTP
  server or draining in-flight requests.
- **Reproduction:** start the built API, send `SIGTERM`; the process exits
  without closing Fastify.
- **Repair:** added an idempotent `createShutdownHandler` that closes the
  server once and routes close failures to `onError`; `server.ts` registers it
  for `SIGINT` and `SIGTERM`.
- **Regression test:** `DEF-010 API shutdown is graceful and idempotent`
  (2 tests).
- **Verification:** repaired passes both; runtime smoke test confirms the built
  server answers `/healthz` and `/readyz` and exits cleanly on `SIGTERM`.

## DEF-011 — Worker startup log silently dropped environment and kill-switch state

- **Severity:** Low (observability gap; no security impact).
- **Component:** `packages/observability/src/index.ts` — `SAFE_METADATA_KEYS`.
- **Root cause:** `apps/worker/src/main.ts` logged `environment` and
  `outboundDeliveryDisabled` on startup, but neither key was on the redaction
  allow-list, so `redactMetadata` dropped them and the startup record emitted
  `metadata: {}`.
- **Reproduction:** run the built worker; `worker.started` logs empty metadata.
- **Repair:** added the two safe scalar keys (`environment`,
  `outboundDeliveryDisabled`) to `SAFE_METADATA_KEYS`.
- **Regression test:** `DEF-011 startup log metadata is not silently dropped`.
- **Verification:** repaired passes; worker smoke test now logs both fields.

## DEF-012 — Six declared workspace dependencies were never imported

- **Severity:** Low (dead dependency edges; unnecessary install/typecheck weight).
- **Component:** `apps/api/package.json`, `apps/console/package.json`,
  `apps/worker/package.json`, `packages/auth/package.json`.
- **Root cause:** dependency declarations drifted from the source. After
  reconciling onto the convergence candidate, six `workspace:*` edges were not
  imported anywhere in their package: `apps/api` → `@arma/policy`,
  `@arma/database`; `apps/console` → `@arma/contracts`; `apps/worker` →
  `@arma/events`, `@arma/policy`; `packages/auth` → `@arma/crypto`.
- **Repair:** removed the six unused declarations and regenerated
  `pnpm-lock.yaml`. No source import changed.
- **Regression test:** `tests/regression/chat6-dependency-hygiene.test.ts`
  `CHAT6-DEP-001` — every `@arma/*`/`@fsts/*` dependency must be imported by its
  package.
- **Verification:** test fails with the six edges present; passes after removal.

## DEF-013 — Two operational docs referenced Convex modules that do not exist

- **Severity:** Low (documentation drift; misleading incident/ops guidance).
- **Component:** `docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md`,
  `docs/operations/DEPENDENCY-RECONCILIATION.md`.
- **Root cause:** the incident-response runbook cited `convex/rateLimits.ts`
  (the rate-limit window table is actually `rateLimitWindows` in
  `convex/schema.ts`, enforced by `convex/costControls.ts`); the dependency
  reconciliation doc cited `convex/queue.ts`/`convex/worker.ts` (the actual
  modules are `convex/jobQueue.ts` and `apps/worker/src/queue.ts` /
  `processor.ts`).
- **Repair:** corrected both references to the real modules.
- **Regression test:** `tests/regression/chat6-dependency-hygiene.test.ts`
  `CHAT6-DOC-001`.
- **Verification:** test fails with the stale references; passes after the fix.

## DEF-014 — Architecture docs cited Compliance Core modules as if they were local

- **Severity:** Low (documentation ambiguity; a reader could mistake a sibling
  repository's module for a missing API Hub module).
- **Component:** `docs/architecture/COMPLIANCE-CORE-INTEGRATION.md`,
  `docs/architecture/COMPLIANCE-CORE-FAILURE-MATRIX.md`,
  `docs/design/phase9-cross-system-interop/CONTRACT-RECONCILIATION.md`,
  `docs/architecture/PHASE9-CORE-REBASELINE.md`.
- **Root cause:** these docs describe the Hub ↔ Compliance Core boundary and cite
  `convex/lib/apiPipeline.ts`, `convex/apiService.ts`, and
  `convex/onboardingControlPlane.ts`, which live in the sibling
  `thefsts/FSTS-COMPLIANCE-CORE` repository, not in this API Hub repository. The
  paths were not qualified as external.
- **Repair:** annotated each reference as belonging to the **Compliance Core**
  repository (and added a clarifying note to the Core re-baseline file table).
- **Regression test:** `tests/regression/chat6-dependency-hygiene.test.ts`
  `CHAT6-DOC-001` ("every reference to a Compliance Core-only module is
  qualified as Compliance Core").
- **Verification:** test passes after the annotations.

---

## Notes and boundaries

- All repairs are carried on `repair/chat6-convergence-reconciliation` (PR #20)
  and are additive to the convergence candidate; no existing test was removed or
  weakened, no authorization check was bypassed, and no validation was relaxed.
- The Phase 9 convergence candidate (`phase9/final-api-hub-convergence`, PR #10)
  already contains the code-level repairs for DEF-001..DEF-011 (integrated via
  `e9f5cc3`). This register records the reconciled regression suite and the
  corrected documentation; it does not overwrite the convergence implementations.
- All verification here is in-process (mocked/in-memory). No live production
  system, broker, or database was exercised.
