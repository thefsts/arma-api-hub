# ARMA API Hub — Final Candidate Independent Verification (Chat 4 / P0)

**Tested SHA:** `b0920cb8c7ea5576a843d48f56611b82cdff13ef`
**Integration target:** PR #10 (`refs/pull/10/head` = the same SHA)
**Existing QA lane:** PR #12 (`phase8/qa-certification`; base `907e4e69`, recovery commits `80120c9`, `138f543`, `6d68304`, head `6d68304f`)
**PM-verified main:** `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Verdict:** **NO-GO for enterprise integration / release certification.**
The convergence candidate is materially improved (main dependency remediation
merged, Resend receiver integrated, `pnpm validate` EXIT=0, 1,352 tests pass,
audit clean), but **Chat 6's DEF-001..011 repairs are NOT present in the
candidate** (22/26 of Chat 6's regression tests fail on `b0920cb`), QUALIVANTA's
DEVELOPMENT identity is still unreconciled, and live verification is NOT
EXECUTED. No merge, production deployment, or additional spending was performed.
No GOLD or enterprise integration certification is claimed.

---

## 0. Exact tested head

| Ref | SHA |
| --- | --- |
| PM-observed candidate | `b0920cb8c7ea5576a843d48f56611b82cdff13ef` |
| `refs/pull/10/head` (fetched) | `b0920cb8c7ea5576a843d48f56611b82cdff13ef` (matches) |
| `phase9/final-api-hub-convergence` | `b0920cb8c7ea5576a843d48f56611b82cdff13ef` |
| `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` |
| QA lane `phase8/qa-certification` (base) | `907e4e69f8c15c8bd5afe80551aa7f6a4261c988` |
| QA lane recovery commits | `80120c928d2b43413813665cc8360a9fd52f7bd8`, `138f5437507d471b2bc10d21d133f039dd968837`, `6d68304fe607d87a7b9436ec396ed67d8c1fcfd3` (head) |
| Exact-head CI on QA lane `6d68304` | run `51177444021` — **success** |
| Exact-head CI on `b0920cb` | run `51164067726` — **success** |

Commits added since the previously-tested `ee1f4e19`:

```
b0920cb fix(deps): restore @arma/compliance-core-client in apps/api
e00060a docs(convergence): runtime hosting plan, deployment package, aligned live-validation runbooks
7dbd608 fix(deps): restore ajv devDependency required by PR #13 manifest schema tests
3f1d37d docs(resend): integration guide, runbook, env template; remove unused validator imports
2ee8dde test(resend): integration coverage for signed HTTP webhook boundary
4def718 test(resend): unit and convex behaviour coverage; hold events with no forwarding destination
bdfd73b feat(resend): shared webhook receiver, verification, ownership and durable acceptance
1beb6b6 chore(convergence): reconcile remaining PR #8 tests and documentation
17b2a98 merge: reconcile main (PR #17 dependency security repairs) into the convergence candidate
7b07b89 fix(deps): remediate security advisories on security/dependabot-remediation-dec2026 (#17)
```

---

## 1. Verification gates on the exact SHA `b0920cb`

| Gate | Result |
| --- | --- |
| Clean frozen-lockfile install (Node 24.13.0, pnpm 10.34.5) | clean |
| `format:check` (prettier) | clean |
| `lint` (eslint) | clean |
| `typecheck` (turbo, 30 tasks) | clean |
| `convex:guardrails` | clean |
| `test` (vitest 4.1.12) | **71 files passed, 1 skipped (72); 1,352 tests passed, 4 skipped (1,356)** |
| `build` (turbo, 19 packages) | 19 successful |
| `secret:scan` | clean (443 tracked files) |
| `deps:check` / `pnpm audit` | dependency-check clean; **No known vulnerabilities found**; SBOM 320 components |
| Exact-head GitHub CI | run `51164067726` — success |

`pnpm validate` EXIT=0. Independent Chat 4 suite on the candidate: **8/8 pass**.

---

## 2. Assignment-by-assignment findings

### Task 1 — Recover + push QA test/evidence to the QA lane (PR #12)

Recovered `tests/certification/final-candidate-verification.test.ts` (from the
prior `ee1f4e19` verification) and committed it, with this report, to the
existing QA lane `phase8/qa-certification` (PR #12) as commit `80120c9`
(followed by prettier formatting commit `138f543` and report-metadata commit `6d68304`, the QA lane head).
The QA lane base (`907e4e6`) predates the candidate's `runtime.ts` and
`@fsts/governed-product-adapters`, so the candidate-only blocks are loaded
dynamically and skip cleanly on the QA base (1 pass / 7 skip there); on the
candidate `b0920cb` the full suite runs **8/8**. No merge, no force-push.
Exact-head CI on the QA lane head `6d68304` (run `51177444021`) is **success**.

### Task 2 — Previously resolved DQ-01..07 and SEC-01..04 defects

**VERIFIED FIXED** on `b0920cb` by code inspection and passing regression tests.
`docs/qa/DEFECT-REGISTER.md` records all eleven entries FIXED; no `it.fails`
markers remain. SEC-03 is correctly relabeled to metadata-validation only
(`/receipts/metadata-validate` → `{metadataValidated, verificationKind:
'METADATA_ONLY'}`); cryptographic verification lives in
`@arma/compliance-core-client`'s `verifySignedReceipt`.

### Task 3 — Chat 6 DEF-001..011 repairs — **BLOCKER**

Chat 6's repairs live on `repair/chat6-build-recovery` (`0d3c3c6`, `3486d0c`,
`ed2175d`, PR #19, DRAFT) and are **NOT contained in the candidate** (none of
those commits is an ancestor of `b0920cb`). Independently retested by running
Chat 6's own `tests/regression/chat6-repairs.test.ts` against `b0920cb`:
**22 of 26 tests FAIL**, confirming the defects are still present:

| ID | Surface | Present in candidate? | Evidence |
| --- | --- | --- | --- |
| DEF-001 | `packages/auth` credential expiry | **YES** — `checkCredential` ignores `state: 'EXPIRED'` and `ROTATING` past `overlapUntil` | test fails |
| DEF-002 | `packages/policy` service binding | **YES** — no `CREDENTIAL_SERVICE_MISMATCH`; credential owner service not compared to `envelope.serviceId` | test fails |
| DEF-003 | `packages/policy` tenant required | **YES** — `TENANT_REQUIRED` only reachable when `request.tenant` present | test fails |
| DEF-004 | `apps/worker` throwing handler | **YES** — `handler(job)` awaited with no try/catch in `processor.ts` | test fails |
| DEF-005 | `apps/worker` retry reservation leak | **YES** — no `release(jobId)`; enqueue does not dedup by `jobId` | test fails |
| DEF-006 | `apps/worker` loop single-flight | **YES** — `setInterval` without single-flight guard in `main.ts` | test fails |
| DEF-007 | `packages/config` boolean env | **YES** — `z.coerce.boolean()` still used for `API_HUB_OUTBOUND_DELIVERY_DISABLED` | test fails |
| DEF-008 | `apps/api` `/v1/validate` replay guard | **YES** — no nonce replay guard, no signature `keyId` binding | test fails |
| DEF-009 | `packages/database` bounded registries | **YES** — unbounded in-memory registries | test fails |
| DEF-010 | `apps/api` graceful shutdown | **YES** — no `lifecycle.ts` / `createShutdownHandler` | test fails |
| DEF-011 | `packages/observability` startup log | **YES** — `environment`/`outboundDeliveryDisabled` not in `SAFE_METADATA_KEYS` | test fails |

**Overlapping defect identifiers:** Chat 6's DEF-008 (API `/v1/validate` replay
guard) overlaps QA's DQ/SEC replay surfaces (`security-certification` replay &
clock-skew, `expanded-security-certification` nonce replay); DEF-004/DEF-005
overlap DQ-04/DQ-05/DQ-07 durable retry/lease fencing; DEF-002/DEF-003 overlap
SEC-01 credential authority and tenant isolation. Both registers are preserved;
Chat 6's IDs are kept distinct and mapped here. **Chat 6's repairs must be
reconciled into the convergence branch before release.**

### Task 4 — Resend receiver, merged-main security corrections, dependency audit

**Resend receiver: VERIFIED PRESENT (IN_PROCESS).** `convex/resendWebhooks.ts`
(974 lines), `convex/lib/resendVerification.ts`, `convex/resendVerifier.ts`,
`packages/contracts/src/resend.ts`, routes `/v1/webhooks/resend` and
`/v1/webhooks/resend/ownership` in `convex/http.ts`. Tests pass: 29 convex + 17
integration + 26 unit = **72 tests**. Coverage includes invalid/stale signature,
tampered body, oversized body, unsupported event type, ownership hold,
deduplication/conflict, all five subscribed event types, forged system binding,
kill-switch engagement.

**Merged-main security corrections: VERIFIED.** `17b2a98` merged main PR #17
(`7b07b89`) into the candidate. `convex 1.52.0`, `vitest 4.1.12`, `zod 4.6.7`
present.

**Dependency audit: CLEAN.** `pnpm audit --audit-level high` → **No known
vulnerabilities found** (0 moderate/high/critical), versus 3 moderate on the
prior `ee1f4e19` candidate. SBOM written (320 components).

### Task 5 — QUALIVANTA synthetic DEVELOPMENT identity and production isolation — **BLOCKER**

`contracts/governed-product/reference-adapters/qualivanta.manifest.json` still
declares `supportedEnvironments: ["PREVIEW","PRODUCTION"]` — **DEVELOPMENT is
absent**; `routingIdentity: svc-qualivanta-verification`. No synthetic
DEVELOPMENT identity reconciliation exists in the candidate.
`docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md` §3.5 remains **BLOCKED — no
contract** (requires DEVELOPMENT `merry-mockingbird-631` + deployment identity).
Production isolation is preserved by the manifest's `PRODUCTION` scoping and the
environment-binding conformance area, but the DEVELOPMENT identity gap is
unresolved.

### Task 6 — Hostile tests

Verified present and passing on `b0920cb`:

| Area | Suite(s) | Result |
| --- | --- | --- |
| Privileged authorization / human-admin boundary | `security-certification` (auth, service identity/delegation), `expanded-security-certification` (unauthorized registration/activation) | pass |
| Cross-tenant access | `security-certification` (tenant/env isolation), `expanded-security-certification`, `executable-runtime-wiring` (cross-tenant denial), `resend-webhooks` (cross-tenant) | pass |
| Credential + signature service binding | `security-certification` (credentials), `expanded-security-certification` (credential lifecycle, forged routing identities) | pass |
| Durable replay protection | `expanded-security-certification` (nonce replay/idempotency conflicts), `replay-idempotency-cost`, `durable-replay-restart` | pass |
| Job reservation + lease fencing | `expanded-security-certification` (duplicate reservations, partition-scoped recovery, same-worker stale fences), `durable-queue-certification` | pass |
| Retry budgets + reconciliation | `durable-queue-certification`, `governance-control-hold`, `worker-hold-semantics`, `durable-replay-restart` | pass |
| Resend ownership/signatures/duplicates | `resend-webhooks` (29), `resend-webhook-endpoint` (17), `resend-verification` (26) | pass |
| Authoritative cost-event deduplication | `replay-idempotency-cost`, `durable-replay-restart` (real Convex indexes), `cost/contracts` | pass |
| Missing dependencies + kill switches | `security-certification` (queue boundary fail-closed), `resend-webhooks` (kill switch), `durable-queue-service` (KILL_SWITCH hold) | pass |

**MFA note:** the Hub is headless and delegates identity to the trusted issuer
(`ARMA_TRUSTED_ISSUER`); MFA is enforced at the identity provider, not inside
the Hub. The Hub enforces issuer trust, durable per-principal authorization,
`requireGlobal`/`requireAdminAuthority` (human-admin) and individual
`auditEvents` records. MFA itself is **not independently verifiable in-process**
and is recorded as a boundary, not a Hub-enforced control.

### Task 7 — Evidence interface via QUALIVANTA issue #28

Issue #28 is **not in this repository** (only #14 and #11 exist here); it
belongs to the QUALIVANTA repository, which this chat cannot access. This is a
**cross-repo coordination item** — the evidence interface must be coordinated
through QUALIVANTA's own issue #28 by the PM/QUALIVANTA owner. No action taken
in the API Hub repo.

### Task 8 — Authenticated development E2E (prepare, do not execute live)

The suite is prepared (`tests/certification/live-development-e2e.test.ts`,
`describe.skipIf(!AUTHORIZED)`), and `tests/certification/live/` contains the
harness. **NOT EXECUTED** — no explicit owner authorization and no Chat 5
readiness confirmation were recorded. No live operation was performed.

---

## 3. Skipped / blocked / unexecuted tests

**4 skipped tests** (matching baseline):
- `cross-system-compatibility.test.ts` — 3 × `it.skip` (live QUALIVANTA
  test-execution exchange; live QUALIVANTA evidence-manifest exchange; live
  QUALIVANTA GOLD certification issuance) — BLOCKED on QUALIVANTA.
- `live-development-e2e.test.ts` — 1 × `describe.skipIf(!AUTHORIZED)` — live
  DEVELOPMENT E2E NOT EXECUTED.

**Blocked / NOT EXECUTED gates:** Task 3 (Chat 6 DEF-001..011 not in
candidate); Task 5 (QUALIVANTA DEVELOPMENT identity); Task 7 (QUALIVANTA issue
#28 cross-repo); Task 8 (live DEVELOPMENT E2E).

---

## 4. Cross-chat dependencies and remaining blockers

| Blocker | Owner | Required action |
| --- | --- | --- |
| Chat 6 DEF-001..011 not in candidate | Chat 1 / Chat 6 | Reconcile `repair/chat6-build-recovery` (PR #19) into the convergence branch |
| QUALIVANTA DEVELOPMENT identity | QUALIVANTA / Chat 1 | Reconcile manifest + authorized development test identity |
| QUALIVANTA issue #28 evidence interface | QUALIVANTA / PM | Coordinate in QUALIVANTA repo (not accessible from this chat) |
| Live DEVELOPMENT E2E | PM / Chat 5 | Explicit owner authorization + Chat 5 readiness confirmation |

---

## 5. Independent GO/NO-GO recommendation

**NO-GO** for the exact SHA `b0920cb8c7ea5576a843d48f56611b82cdff13ef`.

Material progress since `ee1f4e19`: main dependency remediation merged and audit
clean (0 vulnerabilities); Resend receiver integrated and tested (72 tests);
`pnpm validate` EXIT=0 with 1,352 tests passing; exact-head CI success. The
previously resolved DQ/SEC defects remain fixed.

However, the following prevent GO:
1. **Chat 6's DEF-001..011 repairs are absent** from the candidate (22/26
   regression tests fail) — including credential expiry (DEF-001), service
   binding (DEF-002), tenant-required (DEF-003), throwing-handler job loss
   (DEF-004), retry reservation leak (DEF-005), replay guard (DEF-008).
2. **QUALIVANTA DEVELOPMENT identity** is unreconciled (manifest lacks
   DEVELOPMENT).
3. **Live DEVELOPMENT E2E** is NOT EXECUTED.

**Conditions to flip to GO:** reconcile Chat 6's repairs into the convergence
branch; reconcile the QUALIVANTA development identity/evidence contract;
coordinate the evidence interface via QUALIVANTA issue #28; obtain owner
approval + Chat 5 readiness and execute the authenticated DEVELOPMENT E2E; then
re-verify the new exact SHA.

No merge, production deployment, force-push, branch deletion, or additional
spending was performed. No GOLD or enterprise integration certification is
claimed from mocked/in-process tests.
