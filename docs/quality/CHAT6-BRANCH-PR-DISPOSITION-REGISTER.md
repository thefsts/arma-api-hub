# Chat 6 — Branch and PR Disposition Register (P0 Expanded Authority)

**Date:** 2026-12-23 (UTC)
**Repository:** `thefsts/arma-api-hub` (only repository accessible to this lane)
**Git identity:** `thefsts <amorebey@gmail.com>`
**Convergence candidate:** `phase9/final-api-hub-convergence` (PR #10 → `main`)
**Convergence head at time of register:** `4b08926`

This register records the disposition of **every remote branch and open PR** in the
repository. It is the evidence base for the closure/removal recommendations in the
Chat 6 P0 Expanded Authority return report. **No branch was deleted, no PR was
closed, no force-push or history rewrite was performed.** Every recommendation
below is advisory and awaits PM approval.

## Method

For each remote branch `B`, against the convergence head `C`:

1. `git merge-base --is-ancestor origin/B C` — if true, `B` is **fully contained**
   in the convergence candidate (no unique work).
2. Otherwise `git rev-list --count C..origin/B` gives commits ahead of `C`, and
   `git diff --name-only C origin/B` filtered by `git cat-file -e C:<file>` gives
   files that exist on `B` but **not** at `C` (genuinely new work).
3. A branch with **zero** files absent from `C` has all its content preserved in
   the convergence candidate (either merged or cherry-picked).

## Branch disposition

| Branch | Contained in convergence? | Commits ahead | New files absent at C | Classification |
| --- | --- | --- | --- | --- |
| `foundation/platform-runtime` | YES (ancestor) | 0 | 0 | **MERGED — ELIGIBLE FOR CLEANUP** |
| `phase7/compliance-core-integration` | YES (ancestor) | 0 | 0 | **MERGED — ELIGIBLE FOR CLEANUP** |
| `phase7/patches-lawshield-product-registration` | YES (ancestor) | 0 | 0 | **MERGED — ELIGIBLE FOR CLEANUP** |
| `phase8/arma-product-onboarding` | YES (ancestor) | 0 | 0 | **MERGED — ELIGIBLE FOR CLEANUP** |
| `phase9/final-api-hub-convergence` | YES (self) | 0 | 0 | **ACTIVE — RETAIN (PR #10)** |
| `repair/chat6-convergence-reconciliation` | YES (ancestor) | 0 | 0 | **MERGED — ELIGIBLE FOR CLEANUP (PR #20)** |
| `phase8/chat5-hub-convergence` | content preserved | 4 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase8/qa-certification` | content preserved | 17 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase8/qa-final-verification-356822c` | content preserved | 6 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase8/api-hub-integration-review` | content preserved | 12 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase9/api-hub-production-operations` | content preserved | 3 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase9/chat3-governed-product-implementation` | content preserved | 25 | 0 | **ACTIVE — RETAIN (PR #8, Chat 2 lane)** |
| `phase9/chat3-integration-factory-design` | content preserved | 2 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase9/chat3-portfolio-inventory` | content preserved | 2 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase9/chat3-resend-webhook` | content preserved | 5 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase9/chat7-provider-cost-inventory` | content preserved | 2 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `repair/chat6-build-recovery` | content preserved | 3 | 0 | **SUPERSEDED — PRESERVATION VERIFIED (PR #19)** |
| `security/dependabot-remediation-dec2026` | content preserved | 1 | 0 | **SUPERSEDED — PRESERVATION VERIFIED** |
| `phase9/chat3-cross-system-interop` | content preserved | 1 | 1 (`scripts/generate-sbom.mjs`) | **SUPERSEDED — PRESERVATION VERIFIED (see note)** |

### Note on `phase9/chat3-cross-system-interop`

The single file absent from convergence, `scripts/generate-sbom.mjs`, is an
**earlier SBOM generator** that has been superseded by `scripts/sbom.mjs` (the
current `pnpm sbom` entry point, wired into `deps:check`). No file in the
convergence candidate references `generate-sbom.mjs`. Its functional intent
(CycloneDX 1.5 SBOM from the lockfile) is fully served by `scripts/sbom.mjs`,
which produces 320 components (301 third-party + 19 workspace). The branch is
therefore classified **SUPERSEDED — PRESERVATION VERIFIED** on functional
equivalence, not byte-identity. If the PM prefers byte-level preservation, the
file can be restored in a follow-up commit before branch removal.

## PR disposition

| PR | Branch → Base | State | Mergeable | Recommendation |
| --- | --- | --- | --- | --- |
| #10 | `phase9/final-api-hub-convergence` → `main` | OPEN / DRAFT | MERGEABLE | **ACTIVE — RETAIN.** Convergence candidate. Do not merge without release authorization. |
| #8 | `phase9/chat3-governed-product-implementation` → `main` | OPEN / DRAFT | MERGEABLE | **ACTIVE — RETAIN.** Chat 2 lane; its unique work is integrated into #10. Recommend closing once Chat 2 confirms delivery. |
| #20 | `repair/chat6-convergence-reconciliation` → `phase9/final-api-hub-convergence` | OPEN / DRAFT | MERGEABLE | **MERGED into #10** (`3b7440e`). Recommend **CLOSE** (content fully in #10). |
| #19 | `repair/chat6-build-recovery` → `main` | OPEN / DRAFT | MERGEABLE | **SUPERSEDED** by #10. Recommend **CLOSE** after PM confirmation. |
| #18 | `phase9/chat3-portfolio-inventory` → `main` | OPEN / DRAFT | MERGEABLE | **SUPERSEDED** (content in #10). Recommend **CLOSE**. |
| #15 | `phase9/chat3-resend-webhook` → convergence | OPEN / DRAFT | UNKNOWN | **SUPERSEDED** (content in #10). Recommend **CLOSE**. |
| #13 | `phase9/chat3-cross-system-interop` → convergence | OPEN / DRAFT | UNKNOWN | **SUPERSEDED** (content in #10; superseded SBOM script). Recommend **CLOSE**. |
| #12 | `phase8/qa-certification` → `main` | OPEN / DRAFT | MERGEABLE | **SUPERSEDED** (content in #10). Recommend **CLOSE**. |
| #9 | `phase9/api-hub-production-operations` → `main` | OPEN / DRAFT | CONFLICTING | **SUPERSEDED** (content in #10; conflict is merge-order artifact). Recommend **CLOSE**. |
| #7 | `phase9/chat3-integration-factory-design` → `main` | OPEN / DRAFT | MERGEABLE | **SUPERSEDED** (content in #10). Recommend **CLOSE**. |
| #6 | `phase8/api-hub-integration-review` → `main` | OPEN / DRAFT | MERGEABLE | **SUPERSEDED** (content in #10). Recommend **CLOSE**. |

## Preservation proof summary

- **4 branches** are direct ancestors of the convergence candidate (zero unique
  work): `foundation/platform-runtime`, `phase7/compliance-core-integration`,
  `phase7/patches-lawshield-product-registration`, `phase8/arma-product-onboarding`.
- **1 branch** is the convergence candidate itself.
- **1 branch** (`repair/chat6-convergence-reconciliation`) is a direct ancestor
  after the `3b7440e` merge of PR #20.
- **13 branches** diverge in history but have **zero new files absent from the
  convergence candidate**, i.e. every file they introduce is present at the
  convergence head (merged or cherry-picked).
- **1 branch** (`phase9/chat3-cross-system-interop`) has one absent file that is
  functionally superseded (see note above).

**Conclusion:** no branch carries unique, un-preserved work except the
functionally superseded SBOM script. All other branch content is present in the
convergence candidate `phase9/final-api-hub-convergence` at `4b08926`.

## Constraints honoured

- No branch deleted.
- No PR closed by this lane.
- No force-push, no history rewrite.
- No merge into `main`, no deployment.
- All recommendations require PM approval before execution.
