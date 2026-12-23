# Chat 6 — Convergence Reconciliation Register (P0 Final Convergence)

Base candidate: `b0920cb8c7ea5576a843d48f56611b82cdff13ef`
(`origin/phase9/final-api-hub-convergence`, PR #10)
Reconciliation branch: `repair/chat6-convergence-reconciliation`

This register reconciles the eleven defects repaired on Chat 6's earlier branch
`repair/chat6-build-recovery` (head `ed2175d4543d898c39809fa175ee9d605e2c7f76`,
PR #19) against the Phase 9 convergence candidate. The older in-memory queue and
replay implementations were **not** transplanted over the newer durable
implementations; each defect was re-evaluated against the convergence code and
repaired in place where it was missing or partial.

## DEF-001 — Credential expiry / rotation overlap

- **Convergence status before repair:** MISSING. `checkCredential` only rejected
  `REVOKED` and checked `expiresAt`; a credential in state `EXPIRED` or a
  `ROTATING` credential past its `overlapUntil` was accepted.
- **Disposition:** missing repair → repaired in `packages/auth/src/index.ts`.
- **Repair:** fail closed on `EXPIRED` state, on `expiresAt <= now`, and on
  `ROTATING` past `overlapUntil` (returns `CREDENTIAL_EXPIRED`).

## DEF-002 — Credential-to-service binding

- **Convergence status before repair:** MISSING. `admitServiceRequest` verified a
  credential without binding it to the envelope's `serviceId`.
- **Disposition:** missing repair → repaired in `packages/policy/src/admission.ts`.
- **Repair:** added `CREDENTIAL_SERVICE_MISMATCH` to `AdmissionFailureCode` and a
  check that `credential.record.serviceId === envelope.serviceId` before body and
  signature work.

## DEF-003 — Tenant-required enforcement

- **Convergence status before repair:** PARTIAL. The tenant check lived only
  inside `if (request.tenant)`, so `TENANT_REQUIRED` was effectively
  unreachable when a tenant was absent.
- **Disposition:** partial → repaired in `packages/policy/src/index.ts`.
- **Repair:** a tenant-scoped service (non-empty `authorizedTenantIds`) or a
  `REGULATED` service now requires a tenant; absence returns `TENANT_REQUIRED`.
  Tenant mismatch still returns `TENANT_MISMATCH`.

## DEF-004 — Handler exception must not lose the job

- **Convergence status before repair:** MISSING. `processJob` awaited the handler
  with no try/catch; a thrown handler escaped and lost the reservation.
- **Disposition:** missing repair → repaired in `apps/worker/src/processor.ts`.
- **Repair:** wrap `handler(job)` in try/catch and classify a throw as
  `AMBIGUOUS`. Convergence semantics quarantine `AMBIGUOUS` as
  `HELD_FOR_REVIEW` (never blind-retried, never silently dropped).

## DEF-005 — Durable queue reservation / release / de-duplication

- **Convergence status before repair:** PARTIAL. `reschedule` released the
  in-flight reservation, but `enqueue` did not de-duplicate by job identity, and
  there was no in-flight count.
- **Disposition:** partial → repaired in `apps/worker/src/queue.ts`.
- **Repair:** `enqueue` is idempotent on `jobId`; a strictly-greater `attempt` on
  the same identity is treated as the retry transition (replaces the
  reserved/ready copy) so the fallback path for queues without `reschedule`
  still works. Added `inFlightCount()`. The durable `reschedule` path is
  unchanged and preferred.

## DEF-006 — Single-flight worker execution and graceful shutdown

- **Convergence status before repair:** MISSING. `apps/worker/src/main.ts` used a
  bare `setInterval` with no single-flight guard and no drain-on-shutdown.
- **Disposition:** missing repair → repaired.
- **Repair:** new `apps/worker/src/loop.ts` (`createWorkerLoop`) with a
  single-flight guard, tick-error routing (no unhandled rejection), and an
  idempotent drain-on-stop. Wired into `main.ts` with `SIGINT`/`SIGTERM`
  handlers. Exported from the worker package index.

## DEF-007 — Strict boolean config flags

- **Convergence status before repair:** MISSING. `API_HUB_OUTBOUND_DELIVERY_DISABLED`
  and `API_HUB_CONNECTOR_DELIVERY_DISABLED` used `z.coerce.boolean().default(true)`,
  which treats the string `"false"` as truthy.
- **Disposition:** missing repair → repaired in `packages/config/src/index.ts`.
- **Repair:** use the strict `booleanFlag(true)` helper so a kill switch cannot
  silently flip.

## DEF-008 — Authenticated nonce consumption and signature key binding

- **Convergence status before repair:** MISSING for `/v1/validate`; `/v1/dispatch`
  already had durable replay protection via `convex/routingGate.ts recordNonce`
  plus idempotent `DUPLICATE` receipts.
- **Disposition:** missing repair → repaired for `/v1/validate` only. The
  in-memory replay guard from the earlier branch was **not** transplanted over
  `/v1/dispatch` (that would duplicate/weaken the durable routing-gate path and
  break the existing `DUPLICATE` receipt contract).
- **Repair:** `/v1/validate` now rejects a signature whose `keyId` differs from
  the envelope `keyId` (`SIGNATURE_INVALID`), and consumes the nonce through an
  injectable `NonceRepository` only after the signature is verified, returning
  `NONCE_REPLAYED` on replay.

## DEF-009 — Bounded nonce and idempotency registries

- **Convergence status before repair:** MISSING. `InMemoryNonceRepository` had no
  capacity bound; `InMemoryIdempotencyRepository` had no TTL or bound.
- **Disposition:** missing repair → repaired in `packages/database/src/index.ts`.
- **Repair:** nonce registry bounded with oldest-first eviction after expired
  pruning; idempotency registry gains TTL expiry and bounded eviction (expired
  first, then oldest), plus `size()` accessors.

## DEF-010 — API graceful shutdown

- **Convergence status before repair:** MISSING. `apps/api/src/server.ts` had no
  `SIGINT`/`SIGTERM` handler.
- **Disposition:** missing repair → repaired.
- **Repair:** new `apps/api/src/lifecycle.ts` (`createShutdownHandler`) with
  idempotent close and error routing, wired into `server.ts` for `SIGINT` and
  `SIGTERM`. Exported from the API package index.

## DEF-011 — Safe metadata allowlist

- **Convergence status before repair:** MISSING. `SAFE_METADATA_KEYS` lacked
  `environment` and `outboundDeliveryDisabled`.
- **Disposition:** missing repair → repaired in `packages/observability/src/index.ts`.
- **Repair:** added both keys to the redaction allowlist.

## Regression evidence

`tests/regression/chat6-repairs.test.ts` — 26 tests, one or more per defect,
adapted to convergence semantics (AMBIGUOUS → `HELD_FOR_REVIEW`; reschedule-based
retry; `/v1/validate` nonce replay). All 26 pass. Full suite: 1378 passed, 4
skipped, 0 failed.

## Files changed on this branch

- `apps/api/package.json` (adds `@arma/database` workspace dependency)
- `apps/api/src/app.ts`, `apps/api/src/index.ts`, `apps/api/src/server.ts`
- `apps/api/src/lifecycle.ts` (new)
- `apps/worker/src/index.ts`, `apps/worker/src/main.ts`,
  `apps/worker/src/processor.ts`, `apps/worker/src/queue.ts`
- `apps/worker/src/loop.ts` (new)
- `packages/auth/src/index.ts`
- `packages/config/src/index.ts`
- `packages/database/src/index.ts`
- `packages/observability/src/index.ts`
- `packages/policy/src/admission.ts`, `packages/policy/src/index.ts`
- `pnpm-lock.yaml`
- `tests/regression/chat6-repairs.test.ts` (new)
- `docs/quality/DEFECT-REGISTER.md`, `docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md` (new)
