# January Independent Testing Handoff — ARMA API Hub (for Justin)

Prepared by: **Chat 4 (Independent QA / Security / Release Certification)**
Date: 2026-12-28
Purpose: hand an independent tester (Justin) everything needed to reproduce the
December verification and run the January gates, without relying on any lane's
claims. No GOLD, production-readiness, or enterprise-certification claim is
implied by this handoff.

---

## 1. What to test (exact SHAs)

| Ref | SHA |
| --- | --- |
| Newest integrated candidate (PR #22 head) | `325645700524ff77354663126b4186f38f04588a` |
| PR #10 head (included in #22) | `62b8f5d78b6383fb6d54499459de7e7f675ec8f9` |
| `main` (unchanged, nothing merged) | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` |
| QA verification branch | `phase8/qa-final-verification-356822c` |

Deployed SHA: **none**. Nothing was deployed by QA; the approved Convex dev
deployment `merry-mockingbird-631` was not modified.

---

## 2. Reproduce the December result (clean checkout)

```
git fetch origin
git worktree add --detach /tmp/cand 325645700524ff77354663126b4186f38f04588a
cd /tmp/cand
export PATH=/workspace/node24/bin:$PATH          # Node 24.13.0, pnpm 10.34.5
pnpm install --frozen-lockfile
pnpm validate                                    # expect EXIT=0
```

Expected on `3256457`:
- **87 test files passed / 1 skipped; 1,595 tests passed / 4 skipped**
- secret-scan clean (535 files); deps audit 0 vulnerabilities; SBOM 320 components
- exact-head CI green (run `52310082093`)

Targeted suites (expect **18 files / 421 passed / 3 skipped**):

```
pnpm vitest run \
  tests/regression/chat6-repairs.test.ts \
  tests/regression/chat6-dependency-hygiene.test.ts \
  tests/convex/operational-delivery.test.ts \
  tests/convex/operational-emission.test.ts \
  tests/unit/operational-delivery.test.ts \
  tests/certification/durable-queue-certification.test.ts \
  tests/certification/security-certification.test.ts \
  tests/certification/expanded-security-certification.test.ts \
  tests/security/durable-denial-audit.test.ts \
  tests/security/admin-authorization-mfa-audit.test.ts \
  tests/security/cost-isolation.test.ts \
  tests/security/service-binding.test.ts \
  tests/convex/resend-webhooks.test.ts \
  tests/integration/resend-webhook-endpoint.test.ts \
  tests/integration/durable-replay-restart.test.ts \
  tests/certification/cross-system-compatibility.test.ts \
  tests/convex/operational-outbox.test.ts \
  tests/integration/replay-idempotency-cost.test.ts
```

Independent probe: `tests/certification/independent-final-review.test.ts` — 15/15.

---

## 3. Known skipped / blocked / unexecuted (do not mistake for passes)

| Item | Class | Why |
| --- | --- | --- |
| `live-development-e2e.test.ts` (1) | SKIPPED | owner-authorization gate |
| `cross-system-compatibility.test.ts` (3) | BLOCKED | live QUALIVANTA exchange; repo out of token scope |
| `PERFORMANCE-TEST-PLAN.md` | NOT EXECUTED | plan only |
| Live backup/restore | NOT EXECUTED | needs Chat 5 |
| Live AI Hub / Core / REGIVANTA / QUALIVANTA interop | BLOCKED | contracts unconfirmed / repos inaccessible |

---

## 4. January gates to run (independent)

1. **R-01 scheduler / retention / grant expiry** — confirm `convex/crons.ts` (or
   agreed scheduler) exists and invokes `expireGrants`, retention purges, SLO
   window and outbox claim; require a scheduled-invocation test. Currently OPEN.
2. **R-07 MFA scope** — confirm `requireGovernedAdminAuthority` + MFA covers all
   privileged mutations, not just the 3 onboarding mutations.
3. **R-11 AI Hub connector** — confirm `POST /v1/operations` contract match.
4. **ACK-HTTP** — confirm server-side HMAC/digest re-verification at
   `POST /operations/outbox/ack`.
5. **Authorized DEVELOPMENT E2E** — only when the environment and counterpart
   services are ready and the owner authorizes; use
   `docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md` and
   `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`.
6. **Performance/capacity** — execute `docs/qa/PERFORMANCE-TEST-PLAN.md` against
   DEVELOPMENT only.
7. **Backup/restore/rollback** — exercise with Chat 5; rollback steps are in
   `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4.
8. **Evidence manifest** — record exact SHA, commands, pass/fail/skip counts,
   secret-scan and audit results; the manifest builder is
   `tests/certification/live/manifest.ts` (not yet wired into CI).

---

## 5. Evidence artifacts to read first

- `docs/qa/PHASE1A-INDEPENDENT-VERIFICATION-3256457.md` (this pass)
- `docs/qa/FINAL-RELEASE-ASSURANCE-e9f5cc3.md` (prior pass)
- `docs/qa/DEFECT-REGISTER.md`, `docs/quality/DEFECT-REGISTER.md`
- `docs/qa/CERTIFICATION-MATRIX.md`, `docs/qa/RELEASE-CERTIFICATION-RUNBOOK.md`
- `docs/qa/evidence/` (manifests + digests)
- `docs/integration/OPERATIONAL-READINESS-MATRIX.md`
- `docs/operations/SCHEDULER-REQUIREMENTS.md`

---

## 6. Rules for the independent tester

- Do not claim GOLD, production readiness or enterprise certification from
  mocked or in-process tests.
- Test the exact SHA; record it. Never test a moving branch tip.
- DEVELOPMENT is the only approved non-production target; never load-test
  production.
- Report failures with the exact command and SHA.
