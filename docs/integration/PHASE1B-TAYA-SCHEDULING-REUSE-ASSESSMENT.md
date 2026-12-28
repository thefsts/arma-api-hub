# Phase 1B — TAYA Scheduling Reuse Assessment

**Date:** 2026-12-23 (UTC)
**Lane:** Chat 1 — Core Platform / Final Convergence / Integration Authority
**Convergence candidate:** `phase9/final-api-hub-convergence` (PR #10 → `main`, DRAFT)
**External repository reviewed:** `thefsts/TAYA` at `9f86e0168b2601ef631afbffc6205d63831e2ba8`
**Access note:** `thefsts/TAYA` is outside this chat's repository scope. All TAYA
facts below are taken from evidence already recorded inside `arma-api-hub`
(`docs/integration/CHAT7-PROVIDER-COST-INVENTORY.md`,
`docs/integration/chat7-optimization-register.csv`,
`docs/integration/chat7-provider-registry-v2.csv`,
`docs/status/CHAT5-P0-INDEPENDENT-ENGINEERING-ASSESSMENT-ADDENDUM-2026-12-23.md`),
each of which cites a TAYA source file at the pinned commit above. No TAYA code
was copied into this repository.

---

## 1. Why TAYA was reviewed

The Phase 1B directive asks the platform integration lead to review TAYA's
scheduling implementation as an **architectural reuse candidate** — reuse the
*pattern*, not the code, and never build a second engine.

TAYA is the only accessible FSTS system that already runs a Convex cron
scheduler in the same toolchain family as the API Hub. REC-42 in the Chat 5
addendum records it as the working precedent the Hub lacked:

> `/tmp/taya/convex/crons.ts` is a working FSTS precedent: `cronJobs()`,
> `crons.interval("lifecycleClock", { minutes: 5 }, internal.lifecycle.tick)`,
> `crons.daily("daily-lifecycle-archive", { hourUTC: 1, minuteUTC: 0 }, ...)`,
> a daily 03:00 UTC `daily-site-backups` job, and an hourly health check.

---

## 2. What was reused (pattern only)

| TAYA pattern | API Hub adoption | Where |
| --- | --- | --- |
| Single `convex/crons.ts` using `cronJobs()` | Adopted — `convex/crons.ts` is the ONE authoritative scheduler | `convex/crons.ts` |
| `crons.interval(name, cadence, internal.*)` calling internal mutations | Adopted — 6 `crons.interval` registrations, all `internal.scheduler.*` | `convex/crons.ts` |
| UTC scheduling discipline | Adopted — all cadences expressed in minutes/hours UTC | `convex/crons.ts` |
| Internal-only job entry points (never client-callable) | Adopted — every entry point is an `internalMutation` | `convex/scheduler.ts` |
| Proven Convex cron API in this FSTS toolchain version | Confirmed — codegen + guardrails + tests pass on Node 24 | `tests/convex/scheduler.test.ts` |

The API Hub scheduler registers six bounded, idempotent maintenance jobs:

| Job | Entry point | Cadence |
| --- | --- | --- |
| Capability grant expiry | `internal.scheduler.runGrantExpiry` | 1 minute |
| Retention sweep | `internal.scheduler.runRetentionSweep` | 1 hour |
| Outbox retention purge | `internal.scheduler.runOutboxRetention` | 1 hour |
| SLO window rollup | `internal.scheduler.runSloRollup` | 5 minutes |
| Operational metrics rollup | `internal.scheduler.runOperationalMetricsRollup` | 5 minutes |
| Component health snapshot | `internal.scheduler.runHealthSnapshot` | 5 minutes |

Delivery cadence (governed dispatch + outbox) is deliberately **not** a cron:
it requires an outbound HTTP transport a Convex mutation cannot perform, so it
is owned by the worker process (`apps/worker`) with bounded, jittered loops and
lease ownership. This split — scheduler owns server-side maintenance, worker
owns delivery — is documented in `docs/operations/SCHEDULER-REQUIREMENTS.md`.

---

## 3. What was deliberately NOT reused (anti-patterns TAYA exhibits)

The Chat 7 provider-cost inventory records four TAYA scheduling anti-patterns
that the API Hub must **not** replicate. Each is a cost or correctness hazard:

| TAYA anti-pattern | Evidence | API Hub stance |
| --- | --- | --- |
| 30-minute per-site CRM inbound polling (`crm-inbound-sync`) | `TAYA/convex/crons.ts`, `TAYA/convex/crm.ts` | No polling loops in the scheduler; maintenance jobs are bounded single-pass sweeps. |
| Duplicate scheduled work — 5-minute `lifecycleClock` plus a redundant daily archive run | `TAYA/convex/crons.ts` | One job per concern; no overlapping cadences for the same work. |
| Duplicate outbound health probes (hourly + daily) | `TAYA/convex/health.ts`, `healthScans.ts` | Single `runHealthSnapshot` (5 min) — one probe path. |
| Billable retries in a 10-minute sweep (up to 5 attempts) | `TAYA/convex/crons.ts` (`payment-email-retry`) | Retries are governed by the dispatch retry budget and cost guard, not an unbounded cron sweep. |

These are recorded as optimization candidates for TAYA itself (T-007, W02–W05
in the Chat 7 inventory) — they are TAYA's to fix, and are out of scope for the
API Hub except as design guardrails.

---

## 4. Architectural boundaries preserved

- **No duplicate implementation.** The Hub did not copy TAYA job bodies; it
  reused only the file shape and naming convention. Job bodies are Hub-specific
  and delegate to existing runtime functions in `convex/lib/maintenance.ts`.
- **No second queue, second database or paid scheduler.** The scheduler activates
  code that already exists; it introduces no new infrastructure and no spend.
- **Provider-neutral, versioned contracts untouched.** TAYA's provider adapters
  (Square, Resend, OpenAI, OPERON CRM, Google Maps, Facebook, Yelp) were not
  imported; provider governance stays in the Hub's existing tables and contracts.
- **No Phase 2 scope creep.** The TAYA review informed only the already-complete
  Phase 1A scheduler; it added no Phase 2 functionality and did not delay Phase 1.

---

## 5. Outcome

| Question | Answer |
| --- | --- |
| Was TAYA's scheduling implementation reviewed as a reuse candidate? | **Yes** — pattern reused, code not copied. |
| Does the Hub's scheduler follow the reviewed pattern? | **Yes** — `convex/crons.ts`, `cronJobs()`, `crons.interval`, internal entry points. |
| Were TAYA's scheduling anti-patterns avoided? | **Yes** — documented in §3 and enforced by single-job-per-concern design. |
| Was any TAYA code or provider adapter copied? | **No.** |
| Was any spend, deployment or merge introduced? | **No.** |

**Conclusion:** TAYA's `convex/crons.ts` was a valid architectural reuse
candidate and its pattern is fully adopted in the API Hub's single authoritative
scheduler. No further TAYA reuse is required for Phase 1A completion; remaining
TAYA items (polling reduction, health-probe dedupe, lifecycle-cron collapse) are
TAYA-owned optimization candidates recorded in the Chat 7 inventory.
