# Chat 6 — Final Cleanup Register (P0 Release Candidate Closeout)

This is the **final consolidated Chat 6 register** carried by the Phase 9 release
candidate. It closes closeout item 8: "obtain the final Chat 6 cleanup register."

## Source registers and their heads

| Source | Branch | Head SHA | State |
| --- | --- | --- | --- |
| PR #19 — Chat 6 build recovery, control-plane repairs, regression suite | `repair/chat6-build-recovery` | `ed2175d4543d898c39809fa175ee9d605e2c7f76` | OPEN / MERGEABLE |
| PR #20 — Chat 6 convergence reconciliation of DEF-001..DEF-011 | `repair/chat6-convergence-reconciliation` | `ec4603bc46696d4fd7370cbc1398062c0695f902` | OPEN / **CONFLICTING** |

PR #20 was re-based onto the convergence candidate `b0920cb` and is now
`CONFLICTING` against `main`. Its content is **fully incorporated** into this
candidate, so the conflict is a merge-order artifact, not a content gap.

## What the candidate carries

| Document | Relationship to Chat 6 source |
| --- | --- |
| `docs/quality/DEFECT-REGISTER.md` | PR #19's full 11-defect register (223 lines, one section per defect with severity, component, root cause, reproduction, repair, regression test, verification). **Superset** of PR #20's shorter table. |
| `docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md` | **Byte-identical** to PR #20 (`ec4603b`). Per-defect disposition against the Phase 9 convergence code. |
| `tests/regression/chat6-repairs.test.ts` | 26 tests, one or more per defect, adapted to convergence semantics. **26/26 pass** on this candidate. |

`git diff ec4603b HEAD -- docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md`
is empty (identical). `git diff ec4603b HEAD -- docs/quality/DEFECT-REGISTER.md`
shows only the candidate's richer per-defect register replacing PR #20's table.

## The eleven defects — final disposition

| ID | Defect | Repair location | Convergence disposition | Regression |
| --- | --- | --- | --- | --- |
| DEF-001 | `EXPIRED` state and `ROTATING` past `overlapUntil` accepted | `packages/auth/src/index.ts` | MISSING → repaired (`CREDENTIAL_EXPIRED`) | DEF-001 |
| DEF-002 | Key not bound to envelope `serviceId` | `packages/policy/src/admission.ts` | MISSING → repaired (`CREDENTIAL_SERVICE_MISMATCH`) | DEF-002 |
| DEF-003 | `TENANT_REQUIRED` unreachable when tenant absent | `packages/policy/src/index.ts` | PARTIAL → repaired | DEF-003 |
| DEF-004 | Throwing handler escaped, losing the reservation | `apps/worker/src/processor.ts` | MISSING → repaired (`AMBIGUOUS` → `HELD_FOR_REVIEW`) | DEF-004 |
| DEF-005 | Enqueue dedupe / in-flight count / fallback retry | `apps/worker/src/queue.ts` | PARTIAL → repaired (`reschedule` path unchanged) | DEF-005 |
| DEF-006 | Bare `setInterval`, no single-flight, no drain | `apps/worker/src/loop.ts` | MISSING → repaired (`createWorkerLoop`, SIGINT/SIGTERM) | DEF-006 |
| DEF-007 | `z.coerce.boolean()` treats `"false"` as true | `packages/config/src/index.ts` | MISSING → repaired (`booleanFlag(true)`) | DEF-007 |
| DEF-008 | `/v1/validate` no nonce consume, no key-id binding | `apps/api/src/app.ts`, `apps/api/src/replay.ts` | MISSING → repaired for `/v1/validate` only | DEF-008 |
| DEF-009 | Nonce / idempotency registries unbounded | `packages/database/src/index.ts` | MISSING → repaired (bounds + TTL, `size()`) | DEF-009 |
| DEF-010 | API server had no graceful shutdown | `apps/api/src/lifecycle.ts` | MISSING → repaired (`createShutdownHandler`) | DEF-010 |
| DEF-011 | Worker startup log dropped environment / kill-switch state | `packages/observability/src/index.ts` | MISSING → repaired (`environment`, `outboundDeliveryDisabled`) | DEF-011 |

All eleven are **Repaired** on this candidate. The older in-memory queue and
replay implementations from PR #19 were **not** transplanted over the newer
durable implementations — each defect was re-evaluated against the convergence
code and repaired in place.

## Semantic-preservation check (closeout item 2)

Re-run on this candidate:

- `npx vitest run tests/regression/chat6-repairs.test.ts` → **26/26 pass**.
- Source grep confirms every repair symbol is present: `CREDENTIAL_EXPIRED`,
  `CREDENTIAL_SERVICE_MISMATCH`, `TENANT_REQUIRED`, `AMBIGUOUS` →
  `HELD_FOR_REVIEW`, `reschedule` / `releaseReservation` / `inFlightCount`,
  `createWorkerLoop`, `booleanFlag`, `createShutdownHandler`, `maxEntries` /
  `size()`, `environment` / `outboundDeliveryDisabled` in
  `SAFE_METADATA_KEYS`.

Evidence class: **IN-PROCESS** (vitest, in-memory). No live deployment was
exercised.

## Cleanup actions still owned by others

- PR #20 (`ec4603bc46696d4fd7370cbc1398062c0695f902`) is `CONFLICTING` and can be
  **closed** once this candidate is accepted — its content is already here. It is
  not required to merge.
- PR #19 (`ed2175d4543d898c39809fa175ee9d605e2c7f76`) is `MERGEABLE` but
  superseded by this candidate for the same content.
- No branch deletion, force-push, or PR merge is performed by this task.
