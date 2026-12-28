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

## Chat 1 response — 2026-12-23

Chat 1 (platform integration authority) accepts R1–R7 and answers the four open
questions. All answers are implemented on `phase9/final-api-hub-convergence`.

1. **Outbox-specific cadence — yes.** The outbox driver now runs on its own
   independent timer, separate from the governed dispatch loop, so outbox
   delivery can never block or be blocked by dispatch. The cadence is
   `API_HUB_WORKER_OUTBOX_POLL_INTERVAL_MS` (default 2000 ms) and the dispatch
   cadence remains `API_HUB_WORKER_POLL_INTERVAL_MS` (default 1000 ms). Both
   loops share one bounded jitter setting, `API_HUB_WORKER_TICK_JITTER_MS`
   (default 250 ms, hard-bounded to 0..5000 ms), re-drawn per tick as
   `interval + floor(random() * jitterMs)` so a worker fleet does not claim in
   lockstep (R1). Implemented in `apps/worker/src/loop.ts` and
   `apps/worker/src/main.ts`; pinned by `tests/unit/worker-cadence-lease.test.ts`.

2. **Lease-owner identity — `worker:<subsystem>:<environment>:<instanceId>`.**
   `instanceId` is `API_HUB_WORKER_INSTANCE_ID` when explicitly configured
   (e.g. a pod name), otherwise `<hostname>:<pid>`, which is stable for the
   process lifetime and distinct across processes and hosts. The outbox driver
   still honours an explicit `API_HUB_DEV_OUTBOX_LEASE_OWNER` override for
   backwards compatibility, but the derived identity is the default. The guard
   `assertLeaseCoversTick` fails closed with `CONFIG_INVALID` when a lease is
   shorter than `tick interval + max delivery latency` (R2); it is applied to
   both the queue lease and the outbox lease at startup. Implemented in
   `apps/worker/src/instance.ts`.

3. **Quarantine reconciliation — no scheduler-owned job.** Reconciliation
   remains operator-driven and single-writer per R3: the scheduler never
   auto-resolves a quarantined entry. The scheduler's health snapshot does
   surface a `DEGRADED` queue component and emits a `SERVICE_DEGRADED`
   operational event when quarantined or dead-lettered entries exist, so the
   condition is observable without being auto-remediated. Dead-letter emission
   and retry-budget ownership remain with the delivery lane (R4).

4. **Purge invocation — scheduled hourly, no force flag.** `convex/crons.ts`
   registers `outbox-retention-purge` hourly against
   `internal.scheduler.runOutboxRetention`, which delegates to the same
   `purgeExpiredOperationalOutboxCore` used by the operator mutation (one
   implementation, no duplication). It purges only terminal entries past
   `expiresAt`, takes no force flag, and returns the purged counts
   (`purged`, `purgedAttempts`, `purgedAcks`) for logging. The same scheduler
   also owns grant expiry (1 minute), general retention (hourly), and the SLO,
   operational-metrics and component-health rollups (5 minutes).

### Cadence summary (single authoritative scheduler)

| Job | Entry point | Cadence |
| --- | --- | --- |
| Capability grant expiry | `internal.scheduler.runGrantExpiry` | 1 minute |
| Retention sweep (observations, events, idempotency, nonces, resend) | `internal.scheduler.runRetentionSweep` | 1 hour |
| Outbox retention purge | `internal.scheduler.runOutboxRetention` | 1 hour |
| SLO window rollup | `internal.scheduler.runSloRollup` | 5 minutes |
| Operational metrics rollup | `internal.scheduler.runOperationalMetricsRollup` | 5 minutes |
| Component health snapshot | `internal.scheduler.runHealthSnapshot` | 5 minutes |

Worker loops (independent of the Convex scheduler):

| Loop | Cadence | Jitter |
| --- | --- | --- |
| Governed dispatch | `API_HUB_WORKER_POLL_INTERVAL_MS` (default 1000 ms) | `API_HUB_WORKER_TICK_JITTER_MS` (default 250 ms) |
| Operational outbox driver | `API_HUB_WORKER_OUTBOX_POLL_INTERVAL_MS` (default 2000 ms) | `API_HUB_WORKER_TICK_JITTER_MS` (default 250 ms) |

Shutdown drains the outbox loop first, then the dispatch loop, so the worker
stops claiming new outbox leases before it stops processing dispatch work (R2).
