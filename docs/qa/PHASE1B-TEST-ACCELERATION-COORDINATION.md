# Phase 1B — Test Acceleration Coordination (QUALIVANTA + acceleration team)

Owner: **Chat 4 (Independent QA)** — coordination only; this lane does not own
the implementation lanes and does not approve its own corrections.
Date: 2026-12-28
Scope: coordinate reusable test harnesses, security fixtures, contract validation
and evidence-manifest technology with QUALIVANTA and the new acceleration team.
**Do not rebuild existing testing frameworks** — reuse what already exists.

---

## 1. What already exists and should be reused (not rebuilt)

| Capability | Location | Reuse note |
| --- | --- | --- |
| Synthetic fixtures | `packages/testing/src/index.ts` (`syntheticActiveService`, etc.) | Deterministic, synthetic-only; extend rather than fork |
| Convex test harness | `tests/convex/helpers.ts` (`setup`, `identity`, `seedAuthorization`, `seedCredentialVersion`, `seedGlobalAdmin`) | Shared by all convex suites |
| Certification helpers | `tests/certification/helpers.ts` | Shared by certification suites |
| Live E2E harness | `tests/certification/live/{runner,config,deps,cases,evidence,manifest,preflight,redact,seed-plan}.ts` | Authorized DEVELOPMENT runs only |
| Evidence manifest | `tests/certification/live/manifest.ts` (`buildEvidenceManifest`, `manifestDigest`, `sha256File`, `sha256Text`, `EVIDENCE_MANIFEST_VERSION=1.0.0`) | Single manifest format for all lanes |
| Signed-receipt / contract validation | `packages/compliance-core-client`, `packages/contracts` | Do not create a second Core transport |
| Governed product conformance | `packages/governed-product-conformance` (`harness.ts`, `areas.ts`, `report.ts`) | Reusable conformance harness for product lanes |
| Signed operational ack | `packages/observability/src/acknowledgement.ts` | HMAC-SHA256 replay digest; reuse for REGIVANTA ack producer |
| Durable outbox state machine | `packages/observability/src/outbox.ts` | Reuse for receiver-side dedup |
| Security suites | `tests/security/*`, `tests/certification/security-*.test.ts` | Negative authorization, MFA, cost isolation, service binding |

**Rule:** any new harness must import these; a parallel harness is a defect.

---

## 2. Shared technology to standardize across lanes

1. **One evidence-manifest format (v1.0.0).** Every lane emits a manifest with
   exact SHA, commands, pass/fail/skip counts, secret-scan and audit results,
   and a digest. Builder: `tests/certification/live/manifest.ts`. Recommend
   wiring it into CI (currently not wired — R-10).
2. **One security-fixture vocabulary.** Reuse `identity`, `seedAuthorization`,
   `seedCredentialVersion`, `seedGlobalAdmin`; tenant ids prefixed `SYNTH-`;
   no real secrets/customer data.
3. **One contract-validation path.** Validate against `packages/contracts` and
   `packages/compliance-core-client`; do not invent a second Core transport or
   SDK.
4. **One negative-test pattern.** Every authorization boundary gets a
   fail-closed negative test (unauthorized, wrong service, wrong tenant, wrong
   environment, replay, tamper).
5. **One evidence class vocabulary.** `IN_PROCESS` / `CONTRACT` / `BLOCKED` /
   `NOT EXECUTED`; never report a mocked/in-process test as live evidence.

---

## 3. Coordination asks

### To QUALIVANTA (target `thefsts/qualivanta#28`; repo currently out of token scope)
- Confirm the shared evidence-manifest schema (v1.0.0) and exchange format.
- Confirm the test-execution and verified-result exchange contract
  (see `docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md`).
- Confirm the `svc-qualivanta-verification` (prod) / `svc-qualivanta-development`
  (DEV) identities and a DEVELOPMENT manifest environment.
- Agree that QUALIVANTA owns test results / GOLD issuance; the Hub supplies
  targets, evidence and contract verification only.

### To the acceleration team
- Reuse `packages/testing`, `tests/convex/helpers.ts`,
  `tests/certification/helpers.ts`, `packages/governed-product-conformance`
  and `tests/certification/live/*` rather than creating new frameworks.
- Adopt the v1.0.0 evidence manifest and evidence-class vocabulary.
- Coordinate on the scheduler/retention gap (R-01) and MFA scope (R-07) so
  tests are added once, in the owning lane, and reused by QA.

---

## 4. Blockers

- QUALIVANTA / REGIVANTA / FSTS-COMPLIANCE-CORE repositories are outside this
  lane's GitHub token scope (404). Coordination must go through the owner or a
  chat with those repositories selected.
- No product manifest declares the approved DEVELOPMENT environment, so no
  product can be exercised end-to-end under its manifest identity yet.

---

## 5. Boundaries

Coordination only. No new framework, no new infrastructure, no deployment, no
spend, no merge to `main`. Independent verification authority is retained by
Chat 4.
