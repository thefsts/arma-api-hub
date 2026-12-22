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

---

## Summary

| ID | Severity | Surface | Owner | Status | Test |
| --- | --- | --- | --- | --- | --- |
| DQ-01 | High | `convex/jobQueue.ts` enqueue | Chat 1 | FIXED (PR #6 `0ba062f`) | `durable-queue-certification.test.ts` |
| DQ-02 | High | `convex/jobQueue.ts` lease fencing | Chat 1 | FIXED (PR #6 `0ba062f`) | `durable-queue-certification.test.ts` |
| DQ-03 | High | `convex/jobQueue.ts` partition integrity | Chat 1 | FIXED (PR #6 `0ba062f`) | `durable-queue-certification.test.ts` |
| DQ-04 | **High** | `convex/jobQueue.ts` enqueue / retry scheduling | Chat 1 | **OPEN** (retested 2faa7bd) | `durable-queue-certification.test.ts` (`it.fails`) |
| DQ-05 | **High** | `convex/jobQueue.ts` bounded retry budget | Chat 1 | **OPEN** (retested 2faa7bd) | `durable-queue-certification.test.ts` (`it.fails`) |
| SEC-01 | **High** | `convex/productOnboardings.ts` credential authority | Chat 1 | **OPEN** (retested 2faa7bd) | `security-certification.test.ts` (`it.fails`) |
| SEC-02 | Medium | `convex/http.ts` `/queue/reserve` input validation | Chat 1 | **OPEN** (retested 2faa7bd) | `security-certification.test.ts` (`it.fails`) |
| SEC-03 | **High** | `convex/receipts.ts` receipt verification | Chat 1 | **OPEN** (new, expanded suite) | `expanded-security-certification.test.ts` (`it.fails` \u00d72) |
| SEC-04 | **High** | `convex/credentials.ts` revocation permanence | Chat 1 | **OPEN** (new, expanded suite) | `expanded-security-certification.test.ts` (`it.fails`) |
| DQ-06 | **High** | `convex/jobQueue.ts` partition-scoped lease recovery | Chat 1 | **OPEN** (new, expanded suite) | `expanded-security-certification.test.ts` (`it.fails`) |
| DQ-07 | **High** | `convex/jobQueue.ts` lease fence (same-worker generation) | Chat 1 | **OPEN** (new, expanded suite) | `expanded-security-certification.test.ts` (`it.fails`) |

### Retest provenance (directive \u00a74)

All four previously registered defects (DQ-04, DQ-05, SEC-01, SEC-02) were
independently retested on the QA branch head `2faa7bd` (which includes the PR
#6 queue/HTTP boundary `9db1d1c`). Each defect's `it.fails` test still fails
against the current implementation, so each defect remains **OPEN**; none was
closed. The retest was performed by running the four `it.fails` tests in
isolation (the required-behaviour assertions fail today).

**Convergence-gap limitation (blocker to retesting on the convergence head):**
the draft convergence branch PR #10 (`phase9/final-api-hub-convergence`,
`342e5d5`) does **not** contain `convex/jobQueue.ts`, `convex/http.ts`,
`apps/worker/src/boundary.ts`, `tests/certification/**`, or `docs/qa/**`. The
durable queue, the authenticated HTTP boundary, and the QA suites are therefore
absent from the convergence head, and the four defects cannot be retested there.
Retesting was performed on the QA branch / PR #6 head instead. This divergence is
reported to the PM as a release blocker: the convergence branch must be
reconciled with the PR #6 implementation and the QA branch before any GOLD
recommendation.

Severity scale: **Critical** = unauthorized dispatch, data loss, secret
exposure; **High** = a required security or durability property does not hold
and could lead to lost/duplicated work or an unauthenticated dispatch;
**Medium** = fail-closed behaviour is preserved but the boundary returns an
unbounded error class (e.g. HTTP 500) instead of a bounded 4xx.

---

## DQ-04 — A clean retryable failure cannot be scheduled on the durable queue

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1 (`convex/jobQueue.ts`).

### Required behaviour

After a `CLEAN_RETRYABLE` failure the worker must be able to re-schedule the
job on the durable row: `attempt` advances, `availableAt` is set to the backoff
instant, and the row returns to `READY` so a later `reserve` at or after
`availableAt` can claim it again.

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

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1 (`convex/jobQueue.ts`).

### Required behaviour

`attempt` / `maxAttempts` bound the number of attempts. A job that reaches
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

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1
(`convex/productOnboardings.ts` / `convex/lib/productRouting.ts`).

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

**Status:** OPEN. **Severity:** Medium. **Owner:** Chat 1
(`convex/http.ts` / `convex/jobQueue.ts`).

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

## SEC-03 — Receipt verification performs no signature or body-hash check

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1 (`convex/receipts.ts`).

### Required behaviour

`receipts.markVerified` must verify the receipt before it can be marked
verified. A receipt whose recorded `bodyHash` is not a valid SHA-256 digest, or
whose recorded `bodyHash` does not match the body it claims to cover, must not
be marked verified; `markVerified` must fail closed (return `false` / reject)
rather than stamping `verifiedAt`.

### Observed behaviour

`markVerified({ receiptId })` patches `verifiedAt` onto the receipt row without
inspecting the signature algorithm, key id, or `bodyHash`:

```ts
const receipt = await ctx.db.get(args.receiptId);
if (receipt === null) return false;
await ctx.db.patch(args.receiptId, { verifiedAt: Date.now() });
return true;
```

A forged receipt (malformed digest) or a receipt whose body hash mismatches the
body it purports to cover is marked verified. The receipt record stores only
hashes and metadata; no signature verification is performed at this mutation.

### Impact

The verification flag on a receipt is not evidence of authenticity. A forged or
tampered receipt can be marked verified, undermining the "forged, stale or
mismatched receipts" requirement and any downstream assurance that a verified
receipt attests to a real, intact body.

### Evidence

`tests/certification/expanded-security-certification.test.ts` \u2014 two `it.fails`
tests:

* `refuses to mark a receipt verified when its body hash is not a valid SHA-256
  digest`
* `refuses to mark a receipt verified when its body hash mismatches the recorded
  body`

Companion passing tests assert that `markVerified` returns `false` for a missing
receipt and that the receipt schema stores no secret/signature key material.

### Required fix (for Chat 1)

Validate the recorded `bodyHash` against the actual body (recompute the digest
over the stored body / body reference) and verify the signature against the
provisioned credential version (key id + algorithm) before setting `verifiedAt`.
Reject malformed digests and mismatches with a bounded failure (`false` or a
`ConvexError` with a validation code). Do not stamp `verifiedAt` on failure.

### Regression test to convert on fix

Convert both `it.fails` to `it` and keep the assertions unchanged.

---

## SEC-04 — Revoking a credential is not permanent; a later activation restores it

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1 (`convex/credentials.ts`).

### Required behaviour

`REVOKED` is a terminal credential state. Once a credential version is revoked,
no subsequent `activate` (or rotation) may return it to `ACTIVE`. The routing
gate must continue to deny with `CREDENTIAL_REVOKED` / `TERMINAL` after any
attempted re-activation.

### Observed behaviour

`credentials.activate({ keyId, version })` patches the version to `ACTIVE`
without checking its current state. A `REVOKED` version can therefore be
re-activated, and the routing gate (which only looks for any `REVOKED` row for
the key id) no longer sees a revoked version \u2014 the route is admitted again.

```ts
await ctx.db.patch(version._id, { state: 'ACTIVE', activatedAt: Date.now() });
```

### Impact

Revocation \u2014 the emergency control for a compromised credential \u2014 can be
silently undone by a subsequent activation/rotation. This defeats the
"credential expiry, revocation and rotation" requirement and turns a terminal
security control into a reversible one.

### Evidence

`tests/certification/expanded-security-certification.test.ts` \u2014 test
`revoking a credential is permanent: a later activation cannot restore it`
(`it.fails`). The test revokes the active credential version, attempts to
re-activate it, and asserts the route is still denied (`CREDENTIAL_REVOKED`).
Today the re-activation succeeds and the route is admitted.

Companion passing tests assert that a revoked credential is denied with
`CREDENTIAL_REVOKED` / `TERMINAL`, that rotation (new version + activate +
retire old) is admitted, and that a `PENDING` version does not by itself admit
a route.

### Required fix (for Chat 1)

Make `REVOKED` terminal in `credentials.activate` (and any rotation path):
reject activation of a `REVOKED` version with a bounded `ConvexError`
(e.g. `CREDENTIAL_REVOKED` / `CONFLICT`). Revocation must require issuing a new
key id / version, never restoring the revoked one.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

---

## DQ-06 — Partition-scoped lease recovery sweeps other tenants' leases

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1 (`convex/jobQueue.ts`).

### Required behaviour

A `reserve` scoped to one `(tenantId, environment)` partition must not reclaim
expired leases belonging to a different tenant/environment partition. Lease
recovery must be confined to the partition being reserved (the isolation
boundary DQ-03 established for reserve/release/size).

### Observed behaviour

`reclaimExpiredLeases` runs over the **global** `by_status_leaseExpiresAt` index
on every `reserve`, regardless of the caller's partition:

```ts
const expired = await ctx.db
  .query('jobQueue')
  .withIndex('by_status_leaseExpiresAt', (q) =>
    q.eq('status', 'IN_FLIGHT').lt('leaseExpiresAt', now))
  .take(MAX_SWEEP);
```

A `reserve` in tenant A's partition can therefore transition tenant B's expired
`IN_FLIGHT` rows (e.g. to `READY` or dead-letter), mutating another tenant's
queue state as a side effect of an unrelated reservation.

### Impact

Cross-tenant side effects: one tenant's reservation activity mutates another
tenant's job lifecycle (lease recovery, dead-lettering, attempt accounting).
This violates the tenant isolation boundary and the "cross-tenant access" and
"partition-scoped lease recovery" requirements.

### Evidence

`tests/certification/expanded-security-certification.test.ts` \u2014 test
`a partition-scoped reservation does not reclaim another tenant's expired lease`
(`it.fails`). The test seeds an expired `IN_FLIGHT` job in tenant B, then
reserves in tenant A's partition and asserts tenant B's job is untouched. Today
tenant B's row is reclaimed by tenant A's reservation.

A companion passing test asserts that a reservation in the job's own partition
does reclaim its expired lease (recovery still works within the partition).

### Required fix (for Chat 1)

Scope `reclaimExpiredLeases` to the complete `(tenantId, environment)` partition
of the reservation (query by the partition-scoped index, or filter to the
partition before patching). Recovery of other partitions must be driven only by
a reservation in that partition.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

---

## DQ-07 — A stale acknowledgement from the same worker is not fenced

**Status:** OPEN. **Severity:** High. **Owner:** Chat 1 (`convex/jobQueue.ts`).

### Required behaviour

Each reservation is a distinct generation. A worker whose lease expired and was
re-reserved (even by the **same** worker identity) must not be able to
acknowledge or mutate the job using the superseded reservation. A stale ack must
be rejected with a bounded conflict (HTTP 409 / `LEASE_FENCE_VIOLATION`).

### Observed behaviour

`assertLeaseFence` compares only the `leaseOwner` string, and only when the row
is `IN_FLIGHT`:

```ts
if (job.status !== 'IN_FLIGHT') return; // ...
if (job.leaseOwner !== args.leaseOwner) {
  fail('LEASE_FENCE_VIOLATION', ...);
}
```

When the same worker re-reserves after expiry, the `leaseOwner` string is
identical, so a stale acknowledgement carrying the old reservation is accepted
against the new reservation. There is no per-reservation generation/token to
distinguish the two.

### Impact

A stale worker that lost its lease but has the same identity can acknowledge a
job it no longer owns, potentially acknowledging work that a newer reservation
is still processing. The lease fence is not a true fence \u2014 it fences by
identity, not by reservation generation.

### Evidence

`tests/certification/expanded-security-certification.test.ts` \u2014 test
`rejects a stale ack from a superseded reservation by the SAME worker`
(`it.fails`). The test reserves as `worker-a` with a short lease, lets the lease
expire, re-reserves as `worker-a` (new generation), then sends an ack carrying
the superseded reservation and asserts a bounded 409. Today the stale ack is
accepted.

A companion passing test asserts that a stale ack from a **different** worker is
rejected with a bounded 409 (the existing identity fence works across distinct
owners).

### Required fix (for Chat 1)

Introduce a per-reservation generation/fence token (e.g. a monotonically
increasing `leaseGeneration` or a random `leaseToken` returned by `reserve`) and
require every fenced transition (`ack`, `release`, `deadLetter`, `hold`,
`reschedule`) to present the current token. Reject a superseded token with
`LEASE_FENCE_VIOLATION` (409) regardless of whether the `leaseOwner` string
matches.

### Regression test to convert on fix

Convert the `it.fails` to `it` and keep the assertions unchanged.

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
