# Phase 9 — Chat 3 — P0 Phase 1A Completion & Phase 1B Reuse — Return Report

**Date:** 2026-12-28 (UTC)
**Repository:** `thefsts/arma-api-hub` (only repository reachable from this lane's token)
**Git identity:** `thefsts <amorebey@gmail.com>`
**Lane branch:** `phase9/chat3-operational-delivery` (PR #22, DRAFT, base `main`)
**Validated head:** `a70d4a358224caca29dfa9bcddb4c47db223ed9a`
**Exact-head CI:** run `52322872678` — **SUCCESS**
**Toolchain:** Node `v24.4.1`, pnpm `10.34.5`

This report covers the P0 Phase 1A operational-delivery completion and the Phase
1B reuse evaluation. All work is additive and fail-closed. **Nothing was merged
into `main` or into PR #10, nothing was deployed, Resend was not activated, no
real email was sent, no billing was touched, no branch was deleted and no
history was rewritten.**

---

## 1. Development status

### 1A.1 — PR #22 into PR #10 integration

- PR #22 head `3256457` is an **ancestor** of PR #10 head `2e6be56` (Chat 6
  fast-forward merged PR #22 into the convergence candidate).
- The three commits on PR #10 after `3256457` (`5c0a9f6`, `beb1fb5`, `2e6be56`)
  touch only source-map/debug-build and Chat 6 report/register files — no
  overlap with the Phase 1A files.
- This Phase 1A pass adds one commit (`a70d4a3`) on top of `3256457`; it is a
  clean fast-forward candidate onto PR #10. This lane did not merge.
- Coordination note: `docs/integration/PHASE9-CHAT3-PHASE1A-INTEGRATION-AND-BLOCKERS.md` §1.

### 1A.2 — Server-side producers for the six REGIVANTA export types

All six export types now have a server-side producer:

| Export type | Producer |
| --- | --- |
| `apiHub.operationalAlertRaised` | `enqueueAlertExport` (existing) |
| `apiHub.systemHealthReported` | `recordComponentHealth` → `emitSystemHealthExport` |
| `apiHub.dependencyHealthReported` | `recordDependencyHealth` → `emitDependencyHealthExport` |
| `apiHub.operationalIncidentReported` | `openIncident` / `setIncidentStatus` → `emitOperationalIncidentExport` |
| `apiHub.serviceAvailabilityReported` | `computeSloWindow` → `emitServiceAvailabilityExport` |
| `apiHub.costAttributionProvided` | `enqueueCostAttributionExport` |

Each writes a strict, contract-valid envelope with a matching SHA-256 digest.
Tests: `tests/convex/operational-export-producers.test.ts` (7 tests).

### 1A.3 — REGIVANTA receiving endpoint and ingestion authorization

**BLOCKED.** `thefsts/regivanta` returns 404 to this lane's token. No endpoint,
authorization credential or receiver idempotency implementation can be verified.
None is invented. Outbound stays disabled. Owner action recorded in
`PHASE9-CHAT3-PHASE1A-INTEGRATION-AND-BLOCKERS.md` §2.

### 1A.4 — Durable receiver-side idempotency before retries of uncertain deliveries

**DONE (gate); receiver confirmation blocked under 1A.3.** A fail-closed gate
means an `UNCERTAIN` delivery is **not retried** unless
`API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED=true`. Otherwise the attempt
is recorded with `retryBlocked: true` and the entry resolves to `FAILED`
(terminal) while the attempt row keeps `outcome: UNCERTAIN` for audit.
Wired through config, driver, boundary, route, validator, schema, returns and
mutation; tested in `tests/unit/operational-delivery.test.ts` and
`tests/convex/operational-outbox-fencing.test.ts`.

### 1A.5 — Signed acknowledgement verification and key rotation

- `convex/lib/ackSignature.ts` — server-side HMAC-SHA256 verification over
  `operational-ack:v1:<replayDigest>` with a rotating keyring
  (`ARMA_OUTBOX_ACK_SIGNING_KEY` / `ARMA_OUTBOX_ACK_KEY_ID`, plus optional
  `ARMA_OUTBOX_ACK_PREVIOUS_*`).
- Verified outcomes: `VERIFIED`, `NO_KEYRING`, `UNSUPPORTED_ALGORITHM`,
  `MALFORMED`, `UNKNOWN_KEY_ID`, `INVALID_SIGNATURE`.
- Tests: `tests/convex/operational-ack-signature.test.ts` (6 tests), including
  rotation acceptance and tamper/unknown-key rejection.
- Documented in `.env.example`, `DURABLE-OPERATIONAL-DELIVERY.md` and
  `REGIVANTA-OBSERVATION-ACK-CONTRACT.md`.

### 1A.6 — Restart recovery, expired leases, generation fencing, bounded retry budgets

Tests in `tests/convex/operational-outbox-fencing.test.ts` (6 tests): stale
worker fenced after lease expiry and reclaim by a second worker; lease clamped
to 300 000 ms; `maxAttempts` clamped to 20; backoff 1000 → 2000 → 300 000 ms
cap; `UNCERTAIN` with `retryBlocked` → terminal `FAILED`; `UNCERTAIN` without
it → `PENDING`.

### 1A.7 — Cadence, graceful shutdown and retention scheduling

`SCHEDULER-REQUIREMENTS.md` matches the implemented single-flight/drain worker
loop and the outbox-before-dispatch tick. Chat 1 vs Chat 3 ownership is
documented (outbox cadence with jitter, multi-instance lease-owner scheme,
scheduler-owned purge invocation and quarantine reconciliation remain Chat 1).

### 1A.8 — Notification transport and webhook consumer handling

- `dispatchNotification` is the single fail-closed call site; a disabled
  transport never sends.
- `HttpNotificationTransport` sends with an `idempotency-key` header and maps
  failures to bounded error codes.
- Tests: `tests/unit/notification-transport.test.ts` (12 tests).
- Webhook consumer handling (signature, ownership, orphan reconciliation)
  verified by the existing Resend suites.

### 1A.9 — Resend ownership registration, orphan reconciliation, duplicate handling

Verified by the existing receiver suites: `resend-webhooks.test.ts` (29),
`resend-webhook-endpoint.test.ts` (17), `resend-verification.test.ts` (26).

### 1A.10 — Operational event and cost-attribution boundaries

Verified: no duplicate event or cost creation across paths. Deterministic
event/export ids and dedupe keys; a single `apiCostEvents` insert site with
`costEventId` + `idempotencyKey` idempotency; cost-attribution export carries
attribution only. Evidence table in
`PHASE9-CHAT3-PHASE1A-INTEGRATION-AND-BLOCKERS.md` §4.

### 1B — Reuse evaluation

Documented in `docs/integration/PHASE9-CHAT3-PHASE1B-REUSE-EVALUATION.md`:

- The five priority systems (ARMA System 360, PATCHES, ARMA Law Shield,
  QUALIVANTA, REGIVANTA) are all 404 to this lane's token; nothing is attributed
  to them.
- Reused in place: the QUALIVANTA and REGIVANTA read-only adapter mirrors and
  their acceptance/synthetic-identity testing patterns; the existing Resend
  receiver, webhook delivery tables, notification mapping/transport, outbox
  driver and acknowledgement verification.
- No duplicate delivery engine, incident management system or provider account.

---

## 2. Tests

```
pnpm validate → EXIT 0
  format:check .......... clean
  lint .................. clean
  typecheck ............. clean
  convex:typecheck ...... clean
  convex:guardrails ..... clean
  test .................. 91 passed / 1 skipped test files (92)
                          1627 passed / 4 skipped tests (1631)
  build ................. 19 turbo tasks successful
  secret:scan ........... clean (535 tracked files)
  deps:check ............ dependency-check clean (19 workspace packages)
                          pnpm audit --audit-level high: No known vulnerabilities
                          SBOM: 320 components (301 third-party + 19 workspace)
```

New / extended suites this pass:

| Suite | Tests |
| --- | --- |
| `tests/convex/operational-ack-signature.test.ts` | 6 |
| `tests/convex/operational-export-producers.test.ts` | 7 |
| `tests/convex/operational-outbox-fencing.test.ts` | 6 |
| `tests/unit/notification-transport.test.ts` | 12 |
| `tests/unit/operational-delivery.test.ts` | 30 |
| `tests/convex/operational-delivery.test.ts` | 26 |
| `tests/convex/operational-emission.test.ts` | 5 |

---

## 3. CI

| Head | Run | Conclusion |
| --- | --- | --- |
| `a70d4a3` (this pass) | `52322872678` | **SUCCESS** |

CI triggers on push to the PR branch; `workflow_dispatch` returns 403 for this
integration.

---

## 4. Dependencies

- No new external dependency added.
- No new workspace package added.
- `packages/config` gained one `booleanFlag(false)` field
  (`API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED`); its `dist` is rebuilt
  by the build step and is not tracked.
- `pnpm audit --audit-level high` → no known vulnerabilities.

---

## 5. Remaining engineering effort

| Item | Owner | Effort |
| --- | --- | --- |
| Fast-forward `phase9/chat3-operational-delivery` into PR #10 | PM / Chat 6 | Minutes (clean fast-forward) |
| Confirm REGIVANTA receiving endpoint, ingestion authorization and durable receiver idempotency | REGIVANTA owner / PM | Blocked on repo access |
| Grant read access to the five priority-system repositories for a follow-up reuse pass | FSTS PM | External dependency |
| Chat 1: outbox-specific cadence with jitter, multi-instance lease-owner scheme, scheduler-owned purge invocation, quarantine reconciliation confirmation | Chat 1 | As scheduled |
| Outbound activation (set `API_HUB_DEV_OUTBOX_ENABLED` / `..._RECEIVER_IDEMPOTENCY_CONFIRMED` / notification transport) | PM / release owner | Requires separate authorization |
| QUALIVANTA / REGIVANTA live wire bindings | Owning lanes | Blocked on PM wire spec |

---

## 6. Deliverables

- `docs/integration/PHASE9-CHAT3-PHASE1A-INTEGRATION-AND-BLOCKERS.md`
- `docs/integration/PHASE9-CHAT3-PHASE1B-REUSE-EVALUATION.md`
- `docs/integration/PHASE9-CHAT3-P0-PHASE1A-1B-RETURN-REPORT-2026-12-28.md` (this report)
- Code: `convex/lib/ackSignature.ts`, `convex/lib/operationalEmit.ts`,
  `convex/{connectors,costEvents,http,observability,schema}.ts`,
  `convex/lib/{validators,returns}.ts`,
  `apps/worker/src/{main,notificationTransport,outboxBoundary,outboxDriver}.ts`,
  `packages/config/src/index.ts`
- Tests: the four new suites and the two extended suites listed in §2.
