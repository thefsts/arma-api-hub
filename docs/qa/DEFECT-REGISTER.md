# QA Defect Register — ARMA API Hub

Owner of this document: **Chat 4 (QA / Security / Release Certification)**.
Defect owners: the chat that owns the implementation surface (see
`docs/qa/RELEASE-CERTIFICATION-RUNBOOK.md` § Ownership).

Every defect below is **confirmed by an executable test** in
`tests/certification/`. A defect encoded with `it.fails` states the REQUIRED
behaviour in the test body: the test is expected to fail today and turns red the
moment the defect is fixed (at which point the `it.fails` marker must be
converted to a normal passing `it`).

No defect in this register is marked fixed without a passing regression test.
No release gate is marked PASS while an open defect touches that gate.

**Current status:** all eight defects (DQ-01..DQ-07, SEC-01..SEC-04) are FIXED
on the convergence candidate. No `it.fails` markers remain; every defect is now
a normal passing regression test asserting the required behaviour.

---

## Summary

| ID | Severity | Surface | Owner | Status | Test |
| --- | --- | --- | --- | --- | --- |
| DQ-01 | High | `convex/jobQueue.ts` enqueue | Chat 1 | FIXED (PR #6 `0ba062f`) | `durable-queue-certification.test.ts` |
| DQ-02 | High | `convex/jobQueue.ts` lease fencing | Chat 1 | FIXED (PR #6 `0ba062f`) | `durable-queue-certification.test.ts` |
| DQ-03 | High | `convex/jobQueue.ts` partition integrity | Chat 1 | FIXED (PR #6 `0ba062f`) | `durable-queue-certification.test.ts` |
| DQ-04 | **High** | `convex/jobQueue.ts` enqueue / retry scheduling | Chat 1 | **FIXED** (convergence candidate `ce8d787`) | `durable-queue-certification.test.ts` (normal passing `it`) |
| DQ-05 | **High** | `convex/jobQueue.ts` bounded retry budget | Chat 1 | **FIXED** (convergence candidate `ce8d787`) | `durable-queue-certification.test.ts` (normal passing `it`) |
| SEC-01 | **High** | `convex/productOnboardings.ts` credential authority | Chat 1 | **FIXED** (convergence candidate `ce8d787`) | `security-certification.test.ts` (normal passing `it`) |
| SEC-02 | Medium | `convex/http.ts` `/queue/reserve` input validation | Chat 1 | **FIXED** (convergence candidate `ce8d787`) | `security-certification.test.ts` (normal passing `it`) |
| DQ-06 | Medium | `convex/jobQueue.ts` partition-scoped lease recovery | Chat 1 | **FIXED** (convergence candidate `503f726`) | `expanded-security-certification.test.ts` (normal passing `it`) |
| SEC-03 | **High** | `convex/receipts.ts` receipt hash/signature verification | Chat 1 | **FIXED** (convergence candidate `phase9/final-api-hub-convergence`) | `expanded-security-certification.test.ts` (normal passing `it`) |
| SEC-04 | **High** | `convex/credentials.ts` credential revocation permanence | Chat 1 | **FIXED** (convergence candidate `phase9/final-api-hub-convergence`) | `expanded-security-certification.test.ts` (normal passing `it`) |
| DQ-07 | **High** | `convex/jobQueue.ts` same-worker lease generation fencing | Chat 1 | **FIXED** (convergence candidate `phase9/final-api-hub-convergence`) | `expanded-security-certification.test.ts` (normal passing `it`) |

Severity scale: **Critical** = unauthorized dispatch, data loss, secret
exposure; **High** = a required security or durability property does not hold
and could lead to lost/duplicated work or an unauthenticated dispatch;
**Medium** = fail-closed behaviour is preserved but the boundary returns an
unbounded error class (e.g. HTTP 500) instead of a bounded 4xx.

---

## DQ-04 — A clean retryable failure cannot be scheduled on the durable queue

**Status:** FIXED (convergence candidate `ce8d787`).

### Required behaviour

After a `CLEAN_RETRYABLE` failure the worker must be able to re-schedule the
job on the durable row: `attempt` advances, `availableAt` is set to the backoff
instant, and the row returns to `READY` so a later `reserve` at or after
`availableAt` can claim it again.

**Resolution (Chat 1, convergence candidate `ce8d787`).** Implemented option (a)
plus the compatibility path, sharing one implementation (`applyRetryTransition`):
`convex/jobQueue.ts` gained a fenced internal mutation `reschedule` that advances
`attempt`, sets `availableAt` to the backoff instant and returns the row to
`READY` (or `DEAD_LETTERED` at the budget, see DQ-05). `enqueue` treats a repeat
`jobId` with the same identity and a strictly greater `attempt` as a retry
transition; an equal-or-lower `attempt` remains a pure idempotent replay. The
worker (`apps/worker/src/processor.ts`) now prefers `queue.reschedule` and falls
back to `enqueue`; `HttpDurableQueue` calls the new `POST /queue/reschedule`
route. The `it.fails` marker was removed and the assertions are unchanged.

### Observed behaviour

`convex/jobQueue.ts` `enqueue` treats any repeat `jobId` as an idempotent replay
and returns the existing row unchanged:

```ts
const existing = await findByJobId(ctx, args.jobId);
if (existing !== null) {
  // ... identity conflict check ...
  return { jobId: existing.jobId, created: false, status: existing.status };
}
```

The worker's retry path calls `queue.enqueue({ ...job, attempt: next,
availableAt: now + delay })` (see `apps/worker/src/composition.ts`). On the
durable queue that call is a replay of the same `jobId`, so `attempt`,
`availableAt` and `status` are never updated. The row stays `IN_FLIGHT` with an
expired lease and the job is only ever recovered through lease expiry, not
through the bounded retry schedule.

### Impact

* The bounded retry schedule (`RETRY_SCHEDULE_MS`) is not honoured on the
  durable path.
* A clean retryable transport failure is not retried at the scheduled instant;
  it is retried only when the lease expires, which is a different (and
  unbounded-by-attempt) mechanism.
* Combined with DQ-05, the retry budget is not enforced for clean retryable
  failures.

### Evidence

`tests/certification/durable-queue-certification.test.ts` — test
`DQ-04 schedules a retry on the durable row (attempt, availableAt, READY)`
(`it.fails`). The test enqueues, reserves, then re-enqueues with
`attempt: 1, availableAt: NOW + 1000` and asserts the row becomes `READY` with
the advanced attempt and the new `availableAt`, and that a `reserve` at the
backoff instant returns the job.

### Required fix (for Chat 1)

Either (a) add a dedicated internal mutation (e.g. `reschedule`) that the worker
calls on a `CLEAN_RETRYABLE` failure and that advances `attempt` / `availableAt`
/ `status` under the lease fence, or (b) make `enqueue` distinguish a retry
re-enqueue (same `jobId`, same identity, `attempt` strictly greater than the
stored attempt, lease held by the caller) from a replay and apply the retry
transition. Option (a) is preferred: it keeps `enqueue` purely idempotent and
gives the retry transition its own audited, fenced path.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

---

## DQ-05 — The bounded retry budget is not enforced on the durable path

**Status:** FIXED (convergence candidate `ce8d787`).

### Required behaviour

`

**Resolution (Chat 1, convergence candidate `ce8d787`).** `applyRetryTransition`
dead-letters the row when `attempt >= maxAttempts` (`status: DEAD_LETTERED`,
`reason: MAX_ATTEMPTS_EXHAUSTED`) and clears the lease; a dead-lettered row is
never reserved again. `attempt` (retry budget) stays distinct from
`leaseRecoveries` (crash recovery) — recovery never advances `attempt`. The
`it.fails` marker was removed and the assertions are unchanged.attempt` / `maxAttempts` bound the number of attempts. A job that reaches
`maxAttempts` must be `DEAD_LETTERED` and never reserved again.

### Observed behaviour

Because a retry cannot be scheduled on the durable row (DQ-04), `attempt` never
advances there. `reserve` does not increment `attempt` on the durable row; only
lease recoveries are bounded by `maxAttempts` (via `leaseRecoveries`). A job
whose handler fails cleanly and retryably therefore never reaches the attempt
budget on the durable path.

### Impact

A poison job that fails cleanly and retryably is not dead-lettered by the
attempt budget; it can be retried indefinitely through lease recovery until
`leaseRecoveries` reaches its own bound. The two budgets are not the same
guarantee, and the directive requires "bounded retry" and "backoff" to hold.

### Evidence

`tests/certification/durable-queue-certification.test.ts` — test
`DQ-05 enforces the bounded attempt budget on the durable path` (`it.fails`).
The test enqueues with `maxAttempts: 2`, reserves, re-enqueues attempt 1,
reserves again, then re-enqueues attempt 2 and asserts the row is
`DEAD_LETTERED`.

### Required fix (for Chat 1)

The retry transition introduced for DQ-04 must, when the next attempt would
exceed `maxAttempts`, transition the row to `DEAD_LETTERED` with a bounded
reason instead of scheduling another retry. `attempt` must be advanced exactly
once per failed attempt and must be visible on the durable row.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

---

## SEC-01 — A credential reference with no provisioned credential version is admitted

**Status:** FIXED (convergence candidate `ce8d787`).
(`

**Resolution (Chat 1, convergence candidate `ce8d787`).** The routing gate
(`convex/productOnboardings.ts` `route`) now requires the route's
`credentialReference` to resolve to an `ACTIVE` credential version bound to the
calling service identity; absence (or a non-ACTIVE state) is denied with
`AUTHENTICATION_FAILED` / `TERMINAL` and never forwarded. Existing test fixtures
that seeded an ACTIVE onboarding without provisioning a credential version were
updated to provision one (`seedCredentialVersion`). The `it.fails` marker was
removed and the assertions are unchanged.convex/productOnboardings.ts` / `convex/lib/productRouting.ts`).

### Required behaviour

A route whose `credentialReference` has no provisioned, ACTIVE credential
version for the service identity must be denied at the routing gate
(`AUTHENTICATION_FAILED`), never forwarded.

### Observed behaviour

The routing authority only checks whether any `credentialVersions` row for the
reference is `REVOKED`:

```ts
const credentials = await ctx.db
  .query('credentialVersions')
  .withIndex('by_keyId', (q) => q.eq('keyId', credentialReference))
  .take(20);
if (credentials.some((c) => c.state === 'REVOKED')) {
  return { allowed: false, code: 'CREDENTIAL_REVOKED', disposition: 'TERMINAL' };
}
```

A reference with **no** `credentialVersions` row at all passes this check and
the gate allows the route. The onboarding's `credentialReference` is a string
on the onboarding row; nothing requires a matching provisioned credential row.

### Impact

A misconfigured or unprovisioned credential reference is admitted at the
routing gate. The worker still fails closed at credential resolution (the
reference must match the startup-bound DEVELOPMENT credential, and
`resolveCredential` throws `CREDENTIAL_REFERENCE_MISMATCH` on mismatch), so a
dispatch does not occur — but the gate's own authority check is weaker than the
certification requirement "invalid/expired/revoked credentials are denied" and
the denial is reported as a routing-gate error rather than a clean
`AUTHENTICATION_FAILED` decision.

### Evidence

`tests/certification/security-certification.test.ts` — test
`SEC-01 denies when the credential reference has no provisioned credential
version` (`it.fails`). The test seeds an active onboarding and the gate
delegation but **no** `credentialVersions` row, calls the gate, and asserts
`allowed === false` with `code === 'AUTHENTICATION_FAILED'`.

A companion passing test asserts that a `REVOKED` credential version is denied
with `CREDENTIAL_REVOKED` / `TERMINAL` and is not bypassed by releasing a kill
switch.

### Required fix (for Chat 1)

Require a provisioned credential version bound to the service identity and the
credential reference, in an `ACTIVE` (non-`REVOKED`, non-expired) state, before
the gate allows the route. Absence must be a denial (`AUTHENTICATION_FAILED`),
not an allow.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

---

## SEC-02 — A non-positive lease is not validated at the HTTP boundary

**Status:** FIXED (convergence candidate `ce8d787`).
(`co

**Resolution (Chat 1, convergence candidate `ce8d787`).** `POST /queue/reserve`
validates `leaseMs` at the HTTP boundary and rejects a non-positive or
non-integer value with a bounded `400 INVALID_LEASE` before any read or patch of
a job row. The `it.fails` marker was removed and the assertions are unchanged.nvex/http.ts` / `convex/jobQueue.ts`).

### Required behaviour

`POST /queue/reserve` with a non-positive `leaseMs` must be rejected with a
bounded 4xx (`400`, `error: 'INVALID_LEASE'`), consistent with the other
boundary validation errors (`INVALID_PARTITION`, `VALIDATION_FAILED`).

### Observed behaviour

`leaseMs` is not validated at the HTTP boundary. The mutation throws an
unhandled `ConvexError`, which the HTTP action surfaces as a 500 rather than a
bounded 4xx. The job is **not** left leased (the mutation aborts), so the
failure is still fail-closed.

### Impact

An unbounded error class (500) is returned for a client input error. The
behaviour is fail-closed (no job is leased, no state is mutated) but the
boundary contract is not met and a 500 can mask the real cause in monitoring.

### Evidence

`tests/certification/security-certification.test.ts` — test
`SEC-02 rejects a non-positive lease with a bounded 4xx` (`it.fails`).

A companion passing test `a rejected non-positive lease still fails closed (job
stays READY, unleased)` asserts the job remains `READY` with no `leaseOwner`,
proving the defect does not leak a lease.

### Required fix (for Chat 1)

Validate `leaseMs` (and `now`) at the HTTP boundary or in the mutation with the
same bounded validation helper used for the partition, returning
`INVALID_LEASE` (400) before any read/patch of the job row.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

---

## SEC-03 — Receipt metadata is stamped without hash/credential validation

**Status:** FIXED (convergence candidate `phase9/final-api-hub-convergence`).

### Required behaviour

The receipt validation mutation must refuse to stamp a validation timestamp
unless the recorded receipt is internally consistent: the `bodyHash` must be a
valid SHA-256 digest, and the receipt's `keyId`/`serviceId` must bind to a
provisioned, non-revoked credential version. A receipt with a malformed body
hash or an unprovisioned/revoked signing credential must never be stamped.

### Observed behaviour

The original `markVerified` patched `verifiedAt` unconditionally whenever the
receipt record existed, without validating the body hash or the signing
credential. A receipt recorded with a malformed (non-SHA-256) body hash was
still stamped.

### Impact

A forged or corrupted receipt could be recorded as validated, undermining the
signed-receipt evidence chain that downstream compliance relies on.

### Resolution (Chat 1, convergence candidate `phase9/final-api-hub-convergence`)

`convex/receipts.ts` now fails closed (returns `false`, no timestamp) unless:
(1) `bodyHash` matches `/^[0-9a-f]{64}$/`; and (2) a `credentialVersions` row
exists for the receipt's `keyId` and `serviceId` in state `ACTIVE` or `RETIRED`
(a `PENDING` or `REVOKED` version cannot vouch for a receipt; a `RETIRED`
version can, as it may have signed before rotation).

**PM finding 5 correction (Chat 1 / P0 final closeout).** The mutation was
renamed `markVerified` -> `markMetadataValidated`, the field `verifiedAt` ->
`metadataValidatedAt`, and a `verificationKind: 'METADATA_ONLY'` discriminator
was added. The HTTP route moved from `/receipts/verify` to
`/receipts/metadata-validate` and returns `{metadataValidated,
verificationKind: 'METADATA_ONLY'}`. This is **metadata validation, not
cryptographic verification**: the Hub never stores the receipt signature value,
so it cannot verify a signature. Cryptographic verification happens in
`@arma/compliance-core-client`'s `verifySignedReceipt`, which holds the trusted
secret. No field name or response key may be read as proof that a signature was
checked.

### Evidence

`tests/certification/expanded-security-certification.test.ts` — tests
`refuses to mark receipt metadata validated when its body hash is not a valid
SHA-256 digest` and `refuses to mark receipt metadata validated when its
credential is not provisioned`, both normal passing `it` with unchanged
assertions. `tests/integration/governed-ingress-e2e.test.ts` asserts
`metadataValidatedAt` is a number and `verificationKind === 'METADATA_ONLY'`.

---

## SEC-04 — Credential revocation is not permanent

**Status:** FIXED (convergence candidate `phase9/final-api-hub-convergence`).

### Required behaviour

Revocation of a credential version must be TERMINAL. Once a version is
`REVOKED`, no subsequent `activate` (or `retire`) may return it to `ACTIVE`; the
routing authority must continue to deny with `CREDENTIAL_REVOKED`.

### Observed behaviour

`credentials.activate` patched a `REVOKED` version back to `ACTIVE` with no
guard, so a revoked credential could be un-revoked, defeating the routing
authority's "revocation is permanent" guarantee.

### Impact

A compromised credential that had been revoked could be silently restored to
service, allowing it to sign and route requests again.

### Resolution (Chat 1, convergence candidate `phase9/final-api-hub-convergence`)

`convex/credentials.ts` `activate` and `retire` now return early (leaving the
record untouched) when `record.state === 'REVOKED'`, so the terminal `REVOKED`
marker is preserved and the gate keeps denying.

### Evidence

`tests/certification/expanded-security-certification.test.ts` — test
`revoking a credential is permanent: a later activation cannot restore it`,
normal passing `it` with unchanged assertions.

---

## DQ-07 — Same-worker lease generation fencing

**Status:** FIXED (convergence candidate `phase9/final-api-hub-convergence`).

### Required behaviour

The lease fence must distinguish reservations, not just lease owners. When the
SAME worker re-reserves a job after its own lease expired and was reclaimed, a
stale transition from the superseded reservation must be rejected with
`LEASE_FENCE_VIOLATION` (HTTP 409).

### Observed behaviour

The fence compared only the owner string. When the same worker re-reserved
after its own lease expired, a stale transition from the superseded reservation
was indistinguishable from the current one and was accepted.

### Impact

A worker holding a stale view of a job it previously owned could acknowledge,
hold, or dead-letter a job now owned by a newer reservation of the same worker,
producing lost or duplicated work.

### Resolution (Chat 1, convergence candidate `phase9/final-api-hub-convergence`)

Each `jobQueue` reservation now carries a monotonic `leaseGeneration`
(persisted on the row alongside `leaseOwners`/`leaseOwnerReused`). `reserve`
increments the generation and returns it in the job envelope; the fence rejects
a mismatched generation, and rejects an owner-only fence once the same owner has
re-reserved (ambiguous without the generation token). `convex/http.ts` accepts
and forwards an optional `leaseGeneration` on fenced transitions (400
`INVALID_LEASE_GENERATION` on malformed input); `HttpDurableQueue` caches the
generation returned by `reserve` and presents it on every fenced transition.

### Evidence

`tests/certification/expanded-security-certification.test.ts` — test
`rejects a stale ack from a superseded reservation by the SAME worker`, normal
passing `it` with unchanged assertions.

---

## Fixed defects (retained for history)

### DQ-01 — Conflicting duplicate payload accepted (FIXED)

Fixed in PR #6 commit `0ba062f`. `enqueue` now treats the payload as part of the
job identity: a replay with the same `jobId` but a different payload fails
closed with `IDEMPOTENCY_CONFLICT`. Regression test:
`rejects a conflicting PAYLOAD for the same jobId (DQ-01 fixed)` — passing.

### DQ-02 — Stale worker could mutate a job after lease loss (FIXED)

Fixed in PR #6 commit `0ba062f`. Every transition carries a lease fence
(`assertLeaseFence`); a stale worker whose lease expired and was reclaimed is
rejected and cannot acknowledge or mutate the job. Regression tests in
`durable-queue-certification.test.ts` — passing.

### DQ-03 — Tenant partition integrity (FIXED)

Fixed in PR #6 commit `0ba062f`. `reserve` / `release` / `size` are scoped to a
complete `(tenantId, environment)` partition and never cross it; an incomplete
partition is rejected (`INVALID_PARTITION`). Regression tests in
`durable-queue-certification.test.ts` — passing.

### DQ-06 — A partition-scoped reservation reclaimed another tenant's expired lease (FIXED)

Fixed in convergence candidate `503f726`. `reclaimExpiredLeases` is now scoped to
the caller's `(tenantId, environment)` partition when the reservation is scoped,
using the `by_tenantId_environment_status_leaseExpiresAt` index. A reservation
scoped to tenant A can no longer mutate (reclaim or dead-letter) tenant B's
in-flight jobs. Only an unscoped operator sweep recovers across partitions.
Regression test: `a partition-scoped reservation does not reclaim another
tenant's expired lease` in `tests/certification/expanded-security-certification.test.ts`
— normal passing `it`.

---

## Reporting a new defect

1. Encode the REQUIRED behaviour as an `it.fails` test in the appropriate
   certification suite (`tests/certification/*.test.ts`), with a comment naming
   the defect ID and pointing at this register.
2. Add a row to the Summary table and a section to this register with the
   required behaviour, observed behaviour, impact, evidence, owner, and required
   fix.
3. Report the defect to the owning chat through the PM. Do **not** modify the
   implementation surface to fix it — see `docs/qa/RELEASE-CERTIFICATION-RUNBOOK.md`
   § File ownership.
4. Do not mark a gate PASS while the defect is open.
