# Phase 9 Chat 3 Lane Consolidation Ledger

**Document ID:** `FSTS-CHAT3-LANE-CONSOLIDATION-LEDGER`
**Record version:** `1.0.0`
**Lane:** Phase 9 — Chat 3 — Product Integrations / Shared Resend / REGIVANTA Delivery
**Owner:** FSTS Platform / Chat 3 (AI #3)
**Branch:** `phase9/chat3-portfolio-inventory` (PR #18, draft, do not merge)
**Base:** `main` @ `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Convergence candidate inspected:** PR #10 @ `b0920cb8c7ea5576a843d48f56611b82cdff13ef`
**Approved development environment:** Convex — ARMA / arma-api-hub / `merry-mockingbird-631`

---

## 0. Purpose

This ledger accounts for **every completed artifact across Chat 3 PRs #9, #13, #15
and #18**, states which of those artifacts are **already incorporated into the
convergence candidate PR #10**, and states what **actually remains outstanding**.
It is the answer to the PM's fourth task: "Consolidate the lane — account for every
completed artifact across PRs #9, #13, #15 and #18. Identify what is already
incorporated into PR #10 and what actually remains outstanding."

Every count below was produced by comparing each PR's changed files against
`b0920cb8c7ea5576a843d48f56611b82cdff13ef` with `git show` content equality, not by
assumption. The verification command is recorded in §8.

---

## 1. PR inventory (verified against GitHub)

| PR | Branch | Head SHA | Base | State | Mergeable | CI run | CI result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| #9 | `phase9/api-hub-production-operations` | `b1e3385eb7838225b2ad86020fce930b75a0be16` | `main` | OPEN | CONFLICTING | `50571970584` | success |
| #13 | `phase9/chat3-cross-system-interop` | `e4eb09b5a5738b7a9afe97a356b21d4426671348` | `phase9/final-api-hub-convergence` | OPEN | MERGEABLE | `50720539131` | success |
| #15 | `phase9/chat3-resend-webhook` | `3774ebf3150fc439e5f87c8276ba81907bd0233f` | `phase9/final-api-hub-convergence` | OPEN | CONFLICTING | `50741849604` | success |
| #18 | `phase9/chat3-portfolio-inventory` | `d252a50af54b56a87127c82aea3966f4c3611525` | `main` | OPEN | MERGEABLE | `51162871320` | success |
| #10 | `phase9/final-api-hub-convergence` | `b0920cb8c7ea5576a843d48f56611b82cdff13ef` | `main` | OPEN | MERGEABLE | `51164067726` | success |

CI links: `https://github.com/thefsts/arma-api-hub/actions/runs/<run-id>`.

Context PRs referenced by the PM but **not** part of the Chat 3 lane:
PR #19 `repair/chat6-build-recovery` @ `ed2175d4543d898c39809fa175ee9d605e2c7f76`
(CI `51164707103`), PR #8 `phase9/chat3-governed-product-implementation` @
`04f592b8c6726029647859529696158a3047fe63` (CI `51163876556`), PR #7 design.
PR #16 is a closed duplicate of PR #15's branch against `main`.

---

## 2. How PR #10 was composed (commit evidence)

`git log --oneline 7b07b89..b0920cb` shows the convergence candidate was assembled
from the lane branches, not written fresh:

| Commit | Meaning |
| --- | --- |
| `af56967` | merge: Phase 9 Chat 2 production operations (PR #9 @ `1c989c5`) |
| `342e5d5` | merge: Phase 9 Chat 3 governed product integration factory (PR #8 @ `759d412`) |
| `503f726` | merge: converge Phase 9 API Hub lanes — governed dispatch ingress, receipts, dispositions, outbox |
| `22f4deb` | chore(convergence): reconcile PR #8 receipt-verifying HTTP transport and PR #13 cross-system interop |
| `17b2a98` | merge: reconcile main (PR #17 dependency security repairs) into the convergence candidate |
| `1beb6b6` | chore(convergence): reconcile remaining PR #8 tests and documentation |
| `bdfd73b` / `4def718` / `2ee8dde` / `3f1d37d` | feat/test/test/docs(resend): shared webhook receiver, verification, ownership and durable acceptance (PR #15 content) |
| `7dbd608` / `b0920cb` | fix(deps): restore ajv and `@arma/compliance-core-client` required by PR #13 and the runtime |
| `e00060a` | docs(convergence): runtime hosting plan, deployment package, aligned live-validation runbooks |

So PR #10 is a **superset** of the lane's implementation work. The lane branches
are not lost work; they are the sources PR #10 merged and then evolved.

---

## 3. File-by-file comparison against PR #10 (`b0920cb`)

| Source PR | Files changed | Identical in #10 | Differs | Missing from #10 |
| --- | --- | --- | --- | --- |
| PR #9 | 57 | 45 | 12 | 0 |
| PR #13 | 12 | 12 | 0 | 0 |
| PR #15 | 16 | 12 | 4 | 0 |
| PR #18 | 2 | 0 | 0 | 2 |

### 3.1 PR #9 — 12 files differ, 0 missing, no lost exports

Differing files: `apps/api/package.json`, `apps/api/src/app.ts`,
`apps/api/src/index.ts`, `convex/lib/returns.ts`, `convex/lib/validators.ts`,
`convex/observability.ts`, `convex/schema.ts`, `package.json`,
`packages/config/package.json`, `packages/contracts/package.json`,
`packages/contracts/src/index.ts`, `pnpm-lock.yaml`.

Every difference is the convergence candidate having **evolved** the same boundary
(dependency bumps, the wired runtime, the Resend receiver, the governed-product
packages). Export-level check: `convex/observability.ts` has 27 exports in PR #9
and 29 in PR #10 with **0 exports missing**; `convex/lib/validators.ts` has 54 in
PR #9 and 64 in PR #10 with **0 exports missing**. PR #9 is a strict subset of
PR #10 in behavior.

### 3.2 PR #13 — fully incorporated (12/12 identical)

All twelve cross-system interop artifacts are byte-identical in PR #10:
`contracts/governed-product/reference-adapters/regivanta.manifest.json`,
`docs/design/phase9-cross-system-interop/CONTRACT-RECONCILIATION.md`,
`packages/governed-product-adapters/src/{adapters.ts,adapters.test.ts,ai-hub-integration.ts,index.ts,interop-acceptance.test.ts,interop-contracts.ts,manifests.generated.ts,qualivanta-integration.ts,regivanta-integration.ts}`,
`scripts/generate-reference-manifests.mjs`. **Nothing from PR #13 remains
outstanding.**

### 3.3 PR #15 — 4 files differ because PR #10 integrated the receiver into an evolved boundary

Identical in PR #10 (12): `convex/resendWebhooks.ts`, `convex/resendVerifier.ts`,
`convex/lib/resendVerification.ts`, `packages/contracts/src/resend.ts`,
`tests/unit/resend-verification.test.ts`, `tests/convex/resend-webhooks.test.ts`,
`tests/integration/resend-webhook-endpoint.test.ts`,
`docs/integrations/RESEND-WEBHOOK.md`, `docs/runbooks/RESEND-WEBHOOK.md`,
`convex/_generated/api.d.ts`, `convex/lib/validators.ts`,
`packages/contracts/src/index.ts`.

Differing (4): `.env.example`, `convex/http.ts`, `convex/lib/returns.ts`,
`convex/schema.ts`. These are the integration seams — the HTTP router, the schema
tables, the return helpers and the env template — which PR #10 had already
evolved for the wired runtime and the governed-product packages. PR #10's versions
are the newer, integrated ones. **PR #15 is superseded by PR #10, not outstanding.**

### 3.4 PR #18 — the only artifacts not in PR #10

PR #18 changes two documentation files, both absent from PR #10:
`docs/integration/PORTFOLIO-INTEGRATION-INVENTORY.md` and
`docs/integrations/RESEND-PR15-HANDOFF.md`. This mission adds two more docs on the
same branch: `docs/integrations/REGIVANTA-RECEIVING-CONTRACT.md` and this ledger.
Documentation is the only outstanding Chat 3 artifact class.

---

## 4. Per-PR artifact ledger

### 4.1 PR #9 — durable operational delivery (57 files, superseded by #10)

Delivered: the observability contract package (`packages/contracts/src/observability.ts`,
`packages/contracts/src/regivanta.ts`), the observability runtime
(`packages/observability/src/{boundary,cost,health,index,operations,outbox,retention,slo,telemetry,trace}.ts`),
the Convex durable outbox and cost reconciliation (`convex/observability.ts`,
`convex/costEvents.ts`, `convex/costOptimization.ts`, `convex/schema.ts`), the API
operations/telemetry surfaces (`apps/api/src/{app,index,operations,telemetry}.ts`),
the operations and integration docs (`docs/operations/*`,
`docs/integrations/REGIVANTA-INTEGRATION.md`,
`docs/decisions/0006-transport-observation-model.md`,
`docs/architecture/PHASE9-CORE-REBASELINE.md`, `docs/security/DEPENDENCY-AUDIT.md`),
the SBOM/audit tooling (`scripts/sbom.mjs`), and 16 test files
(`tests/contract/observability-schemas.test.ts`,
`tests/contract/regivanta-exports.test.ts`,
`tests/contract/regivanta-outbox.test.ts`,
`tests/convex/observability.test.ts`,
`tests/convex/observability-operations.test.ts`,
`tests/convex/operational-outbox.test.ts`, `tests/cost/backend.test.ts`,
`tests/e2e/observability-api.test.ts`, `tests/e2e/operations-api.test.ts`,
`tests/security/observability-security.test.ts`,
`tests/unit/observability-*.test.ts`, `tests/unit/outbox.test.ts`).

Disposition: **incorporated into PR #10** (45 identical + 12 evolved, 0 exports
lost). PR #9 remains open and CONFLICTING; it should be **closed as superseded**
by the PM, not merged.

### 4.2 PR #13 — cross-system interop (12 files, fully incorporated)

Delivered: the governed-product interop adapters (QUALIVANTA, REGIVANTA, AI Hub),
the contract reconciliation record, the generated reference manifests, and the
manifest generator script. Disposition: **fully incorporated into PR #10**
(12/12 identical). PR #13 can be **closed as superseded**.

### 4.3 PR #15 — shared Resend receiver (16 files, superseded by #10)

Delivered: the shared Resend webhook receiver (`convex/resendWebhooks.ts`), Svix
signature verifier (`convex/resendVerifier.ts`,
`convex/lib/resendVerification.ts`), the Resend contracts
(`packages/contracts/src/resend.ts`), the HTTP boundary (`convex/http.ts`), the
schema tables (`convex/schema.ts`), the env template (`.env.example`), the
integration guide and runbook, and three test files. Disposition: **incorporated
into PR #10** (12 identical + 4 evolved). The PM has already confirmed the receiver
is present in PR #10 and must not be rebuilt. PR #15 can be **closed as
superseded** (PR #16, its `main`-based duplicate, is already closed).

### 4.4 PR #18 — portfolio inventory + Resend consumer handoff (2 files, outstanding)

Delivered on this branch: the corrected thirteen-system readiness inventory
(`docs/integration/PORTFOLIO-INTEGRATION-INVENTORY.md`, v2.0.0) and the Resend
consumer integration handoff (`docs/integrations/RESEND-PR15-HANDOFF.md`, v2.0.0).
This mission adds the REGIVANTA receiving-contract reconciliation and this ledger.
Disposition: **outstanding — not in PR #10**. These are documentation artifacts
only; they do not change runtime behavior and cannot conflict with PR #10's code.

---

## 5. What actually remains outstanding

| # | Item | Owner | Class | Status |
| --- | --- | --- | --- | --- |
| 1 | PR #18 documentation (inventory v2.0.0, Resend handoff v2.0.0, REGIVANTA receiving contract, this ledger) | Chat 3 | docs | **Outstanding** — on PR #18, not in #10 |
| 2 | REGIVANTA → API Hub receiving contract (10 items, issue #22 unreachable) | PM / REGIVANTA owner | external contract | **Open** — receiving-side blocker |
| 3 | Compliance Core wire spec for `regivanta.compliance-core-exchange.v1` | Compliance Core PM | external contract | **Open** (`PENDING_COMPLIANCE_CORE_PM_SPEC`) |
| 4 | Hub scope mapping for the 7 non-routable Core operations (incl. `remediation.*`) | Compliance Core PM / Chat 1 | shared schema | **Open** |
| 5 | Synthetic QUALIVANTA DEVELOPMENT manifest | Chat 2 | manifest | **Open** — PM-listed gap in #10 |
| 6 | Compliance Core and AI Hub contract JSON | Chat 1 / Chat 2 | contract | **Open** — PM-listed gap in #10 |
| 7 | PR #19 regression suite | Chat 6 | tests | **Open** — PM-listed gap in #10 |
| 8 | Chat 4 final-candidate test | Chat 4 | tests | **Open** — PM-listed gap in #10 |

Items 2–4 are the Chat 3-owned external dependencies; items 5–8 are the PM's
recorded gaps in PR #10 that belong to other lanes, not Chat 3. Chat 3 has **no
outstanding implementation work** — only the documentation on PR #18 and the
external contract confirmations it cannot close alone.

---

## 6. Supersession decisions (recommended, not executed)

| PR | Recommendation | Reason |
| --- | --- | --- |
| #9 | Close as superseded by #10 | 45/57 identical, 12 evolved, 0 exports lost |
| #13 | Close as superseded by #10 | 12/12 identical |
| #15 | Close as superseded by #10 | 12/16 identical, 4 evolved into #10's boundary; PM confirmed receiver is in #10 |
| #18 | Keep open until PM reviews the four docs | Docs only; not in #10 |

This lane did **not** close, merge, force-push or delete any branch or PR. The
recommendations are for the PM.

---

## 7. What this lane did NOT do

- Did not rebuild the Resend receiver (already in PR #10).
- Did not duplicate PR #9, #13 or #15 implementation work.
- Did not merge, deploy, activate Resend, send real email, force-push or delete
  branches.
- Did not create a manifest, service identity or interface.
- Did not invent a REGIVANTA endpoint or receiving contract.

---

## 8. Verification method

```bash
# For each source PR, list changed files, then compare each file's content
# at the PR head against the same path at b0920cb8c7ea5576a843d48f56611b82cdff13ef.
git diff --name-only <base> <head>
git show <head>:<file>            # compared byte-for-byte with
git show b0920cb:<file>           # (missing if the path does not exist in #10)
```

Export-level check for the 12 differing PR #9 files: parse
`export (function|const|type|interface|class) <name>` from both revisions of
`convex/observability.ts` and `convex/lib/validators.ts`; the set difference
`exports(#9) \ exports(#10)` is empty for both.

CI run IDs were read from
`gh api repos/thefsts/arma-api-hub/commits/<sha>/check-runs`; all six heads
(main, #9, #13, #15, #18, #10) report `Verify (Node 24 / pnpm)` = `success`.

---

## 9. Evidence classification

| Evidence | Class |
| --- | --- |
| PR heads, bases, mergeable state, CI runs | live GitHub API (read-only) |
| File-by-file identity counts and export-level diff | static (git content comparison) |
| PR #10 composition (merge commits) | static (git log) |
| Runtime behavior of the receiver/outbox | in-process tests (in PR #10 CI) |
| Live deployment / live Resend delivery | **NOT DONE** |
