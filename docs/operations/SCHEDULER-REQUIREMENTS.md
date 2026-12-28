# Scheduler Requirements — Chat 3 → Chat 1 Coordination

Status: requirements recorded, not yet agreed. This document states what the
durable operational delivery lane (Chat 3) needs from the scheduler/queue lane
(Chat 1). It does not change any scheduler behaviour and does not assert that
Chat 1 has accepted these requirements.

## Why this exists

The outbox delivery driver and quarantine reconciliation are now executable
runtime paths. They are invoked from the worker tick
(`apps/worker/src/main.ts`), which is currently driven by
`createWorkerLoop` at `API_HUB_WORKER_POLL_INTERVAL_MS`. That is a single
in-process poll loop. It is sufficient for a single worker instance, but it
does not provide the coordination guarantees a multi-instance deployment
needs. Those guarantees belong to the scheduler/queue lane, so they are
recorded here rather than implemented unilaterally.

## What the delivery lane guarantees today (no scheduler dependency)

- **Durable lease, not in-process state.** `claimDueOperationalExports` claims
  due `PENDING` entries and expired `IN_FLIGHT` entries under a bounded lease
  (`DEFAULT_LEASE_MS = 30 000`, max 300 000). Two workers cannot both hold the
  same lease.
- **Bounded retries.** `maxAttempts` is 1..20, backoff is deterministic
  exponential (`1000 * 2^(attempt-1)`, capped at 300 000 ms), and
  `recordOperationalDeliveryAttempt` rejects a stale `attemptNumber` with
  `CONFLICT`.
- **Idempotent acknowledgement.** One ack per `exportId`; replay with the same
  `idempotencyKey` + `ackReference` + `acknowledgedBy` returns
  `ALREADY_ACKNOWLEDGED`.
- **Fail-closed default.** `API_HUB_DEV_OUTBOX_ENABLED=false` means the driver
  claims nothing and delivers nothing.

These guarantees hold with or without a scheduler, because they are enforced
server-side in Convex, not by the caller.

## Requirements on the scheduler lane (Chat 1)

### R1 — Tick cadence and jitter

The driver should be invoked at a bounded cadence. The current poll interval is
a single global value shared with governed dispatch. Requested behaviour:

- A configurable outbox tick cadence independent of the governed-dispatch
  cadence, so a slow dispatch does not starve delivery and vice versa.
- Bounded jitter on the tick so multiple worker instances do not claim in
  lockstep.
- The tick must be re-entrant-safe: a tick that is still running must not be
  overlapped by the next tick in the same instance.

### R2 — Lease ownership and fencing

The driver presents `API_HUB_DEV_OUTBOX_LEASE_OWNER` as its lease owner. The
scheduler must ensure:

- A lease owner identity is **stable for the lifetime of a worker instance** and
  **distinct across instances** (e.g. include a pod/instance suffix).
- A worker that is shutting down stops claiming new leases before it stops
  processing (graceful drain), so an in-flight delivery is not abandoned
  mid-attempt.
- The lease duration used by the driver (`API_HUB_DEV_OUTBOX_LEASE_MS`) is
  never shorter than the scheduler's own tick interval plus the maximum
  expected delivery latency, otherwise a live worker's lease can expire while
  it is still delivering.

### R3 — Single-writer discipline for quarantine reconciliation

`jobQueue.resolveQuarantined` is an operator/system decision, not a delivery
step. The scheduler must not auto-resolve a quarantined job. Only an explicit
`/queue/resolve-quarantine` call with a resolution decision
(`CONFIRMED_DELIVERED` / `CONFIRMED_NOT_DELIVERED` / `ABANDONED`) may resolve
it. If the scheduler introduces an automated reconciliation job, it must:

- Supply an explicit resolution, never a blind replay.
- Pass the observed `expectedAttempt` so the optimistic-concurrency check
  applies.
- Tolerate `CONFLICT` / `STALE_QUARANTINE` as "another actor already decided"
  rather than retrying the decision.

### R4 — Dead-letter and retry-budget ownership

The scheduler owns the queue retry budget. The delivery lane only observes it.
Requested behaviour:

- A quarantined job whose `CONFIRMED_NOT_DELIVERED` retry exhausts the budget
  must dead-letter with reason `quarantine:retry_budget_exhausted` (already
  implemented in `resolveQuarantined`); the scheduler must not resurrect it.
- A dead-lettered job must emit a `DEAD_LETTER` operational event so the
  condition is observable. Emission is the delivery lane's contract; the
  scheduler must not suppress it.

### R5 — Purge and retention scheduling

`purgeExpiredOperationalOutbox` purges only terminal entries past `expiresAt`.
Requested behaviour:

- A scheduled purge invocation (e.g. hourly) owned by the scheduler, with the
  result (count purged) logged.
- The purge must never run against non-terminal entries; this is enforced in
  the mutation, but the scheduler must not pass a "force" flag.

### R6 — Clock discipline

All durable transitions take `now` from the trusted server clock, never a
caller-supplied timestamp. The scheduler must not pass a synthetic clock into
the driver. `computeNextAttemptAt` is pure and takes `nowMs` so tests are
deterministic; production must use `Date.now()` on the server.

### R7 — Observability of the tick

The scheduler must surface, per tick:

- entries claimed, delivered, retried, failed, acknowledged
- tick duration and error class (`WORKER_TICK_FAILED`)
- whether the outbox driver is enabled

These map to the existing `OutboxDriverTickResult` counters and the
`worker.outbox` log line. The scheduler must not swallow a tick error; a
dispatch tick failure must not stop operational delivery from draining (already
true in `main.ts`, where the outbox driver runs before the governed worker).

## What Chat 1 must confirm

1. Whether an outbox-specific cadence can be added, or whether the single poll
   interval is the intended long-term design.
2. The lease-owner identity scheme for multi-instance deployments.
3. Whether a scheduler-owned quarantine reconciliation job is planned, and if so
   that it will follow R3.
4. Whether the purge invocation will be scheduled, and at what cadence.

## Non-goals

- This document does not propose a new scheduler, a new queue, or a change to
  the existing `jobQueue` schema.
- It does not claim Chat 1 has agreed to any requirement above.
- It does not change the fail-closed default: outbound delivery remains
  disabled until separately authorized.

## Implementation status (Chat 3 verification)

Chat 3 re-checked the runtime wiring against this document:

- **Single-flight and graceful drain are implemented.** `createWorkerLoop`
  (`apps/worker/src/loop.ts`) blocks a new tick while one is in flight and
  `stop()` resolves only after the in-flight tick settles; `main.ts` wires
  `SIGINT`/`SIGTERM` to `loop.stop()`. This satisfies the re-entrancy and drain
  parts of R1/R2 for a single instance.
- **Outbox tick is independent of governed dispatch.** `main.ts` runs
  `outboxDriver.runOnce(now)` before the governed worker on every tick, and a
  dispatch failure is caught by `onTickError` without stopping the outbox drain
  (R7).
- **Lease fencing and bounded budgets are enforced server-side** and covered by
  tests (`tests/convex/operational-outbox-fencing.test.ts`,
  `tests/convex/operational-outbox.test.ts`).

Still owned by Chat 1 and **not** implemented by Chat 3 (unchanged from the
requirements above): an outbox-specific cadence with jitter (R1), a
multi-instance lease-owner identity scheme (R2), a scheduler-owned purge
invocation (R5), and confirmation of any scheduler-driven quarantine
reconciliation (R3). Chat 3 does not assume any of these are agreed.
