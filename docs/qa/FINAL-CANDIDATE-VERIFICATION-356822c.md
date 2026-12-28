# ARMA API Hub — Final Exact-Candidate Independent Verification (Chat 4 / P0)

**Tested SHA:** `356822c8b81d073ec01d30f400fddd20cea48dd9`
**Integration target:** PR #10 (`refs/pull/10/head` = the same SHA; branch `phase9/final-api-hub-convergence`)
**Parent:** `b0920cb8c7ea5576a843d48f56611b82cdff13ef` (the previously-tested candidate)
**Existing QA lane:** PR #12 (`phase8/qa-certification`, head `d5cc9c982660b388064bb67614a2f97be51fd2c9`)
**PM-verified main:** `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`
**Exact-head CI on `356822c`:** run `51180183813` — **success**
**Author:** Chat 4 (Independent QA). Chat 4 did not author any candidate code and does not approve its own work.

---

## Verdict summary (three separate verdicts)

| Question | Verdict | Basis |
| --- | --- | --- |
| **Source-merge readiness** (is `356822c` fit to merge to `main`?) | **GO with recorded residual risk** | All previously-identified DQ/SEC defects remain fixed; all eleven Chat 6 DEF-001..011 repairs are present in the integrated runtime and independently re-probed; admin MFA/authorization/audit implemented and tested; Convex bindings in sync; `pnpm validate` EXIT=0 on Node 24; exact-head CI success. Residual: MFA is enforced only on the three governed onboarding mutations (see §6.1). |
| **Development deployment readiness** (is the candidate fit to deploy to the single approved non-production environment?) | **CONDITIONAL GO** | Code-level gates pass. Deployment is gated on owner-supplied environment configuration (trusted issuer that emits `amr`/`acr`, durable admin bindings, durable credential/nonce/idempotency bindings, Convex deployment credentials) and on an explicit deployment authorization. No deployment was performed by Chat 4. |
| **Live interoperability** (QUALIVANTA / REGIVANTA / RESEND / compliance-core live exchange) | **NO-GO / BLOCKED** | No live operation was executed. Three cross-system tests are `it.skip` (BLOCKED on QUALIVANTA contract and issue `thefsts/qualivanta#28`, which is not accessible from this repository). The live DEVELOPMENT E2E suite is `describe.skipIf(!AUTHORIZED)` and NOT EXECUTED. Live success is not claimed. |

No GOLD certification, no enterprise-integration certification, no production
deployment, no merge, no force-push, no branch deletion, and no additional
spending were performed. Nothing below claims live success from mocked or
in-process evidence.

---

## 0. Exact tested head

| Ref | SHA |
| --- | --- |
| Candidate under test | `356822c8b81d073ec01d30f400fddd20cea48dd9` |
| `refs/pull/10/head` (fetched) | `356822c8b81d073ec01d30f400fddd20cea48dd9` (matches) |
| Parent | `b0920cb8c7ea5576a843d48f56611b82cdff13ef` |
| `main` | `7b07b89f142d272c72abf4356b58b5ddc6d78e9f` |
| QA lane `phase8/qa-certification` (PR #12) | `d5cc9c982660b388064bb67614a2f97be51fd2c9` |
| Exact-head CI on candidate | run `51180183813` — **success** |

The candidate is a single commit on top of `b0920cb`: 65 files changed,
6,312 insertions, 141 deletions. Chat 1 applied the Chat 6 repairs directly in
`356822c`; the separate repair branch `repair/chat6-convergence-reconciliation`
(`ec4603bc46696d4fd7370cbc1398062c0695f902`) is **not** an ancestor of the
candidate, so verification was performed against the integrated implementation
in `356822c` itself, not against the repair branch.

Verification was done in a fresh detached worktree (`/workspace/cand3`) with a
clean `pnpm install --frozen-lockfile` on Node 24.13.0 / pnpm 10.34.5.

---

## 1. Verification gates on the exact SHA `356822c`

| Gate | Result |
| --- | --- |
| Clean frozen-lockfile install (Node 24.13.0, pnpm 10.34.5) | clean |
| `format:check` (prettier) | clean |
| `lint` (eslint) | clean |
| `typecheck` (turbo, 30 tasks) | clean |
| `convex:guardrails` | clean — 183 Convex functions, all with args + returns validators |
| `test` (vitest 4.1.12) | **77 files passed, 1 skipped (78); 1,453 tests passed, 4 skipped (1,457)** |
| `build` (turbo, 19 tasks) | 19 successful |
| `secret:scan` | clean (475 tracked files) |
| `deps:check` / `pnpm audit` | dependency-check clean; **No known vulnerabilities found** |
| SBOM (CycloneDX 1.5) | 301 third-party + 19 workspace = 320 components |
| Backend typecheck (`tsc -p convex/tsconfig.json --noEmit`) | EXIT=0 (not covered by turbo `typecheck`) |
| Exact-head GitHub CI | run `51180183813` — success |

`pnpm validate` **EXIT=0**. Test count rose from 1,352 on `b0920cb` to 1,453
on `356822c` (+101 tests).

---

## 2. Previously identified security and queue defects (DQ-01..07, SEC-01..04)

Re-verified on `356822c` by code inspection plus the four certification suites
(`durable-queue`, `security`, `expanded-security`, `governance`): **174/174
tests pass**. No `it.fails` / `it.skip` masking was introduced. All DQ-01..07
and SEC-01..04 entries remain marked FIXED in `docs/qa/DEFECT-REGISTER.md`.

Spot checks confirming the fixes are still live in the integrated code:

- **Lease fencing / idempotent payload identity / tenant partition** — still
  enforced in `apps/worker/src/queue.ts` and the Convex queue mutations.
- **Fail-closed runtime boundary composition** — `buildRuntimeBoundaries` still
  throws with no configuration; no invented URL/token/secret/signer.
- **Strict trusted-identity secret parsing** — still fail-closed.
- **Authoritative cost dedup via Convex indexes** — still enforced by
  `costEventId` + `idempotencyKey` indexes, not an in-process Set.
- **Deterministic REGIVANTA exchange idempotency keys** — still derived from the
  exchange identity, never the payload or a timestamp.
- **Replay / nonce / idempotency durability** — durable nonce and idempotency
  repositories retained (and now additionally bounded, see DEF-009).

---

## 3. Chat 6 repairs DEF-001..011 — verified against the integrated implementation

Chat 6's regression suite (`tests/regression/chat6-repairs.test.ts`) went from
**22/26 failing on `b0920cb`** to **26/26 passing on `356822c`**. Because a
passing implementation-owned regression suite is not sufficient evidence, Chat
4 wrote its own adversarial probe from scratch
(`tests/certification/independent-final-review.test.ts`, 15 tests, **15/15
pass**), exercising the public exports / HTTP boundary / Convex mutations
directly. The table records the code location reviewed and the independent
probe that confirms it.

| ID | Defect | Integrated implementation reviewed | Independent probe result |
| --- | --- | --- | --- |
| DEF-001 | Credential expiry not enforced | `packages/auth/src/index.ts` — `checkCredential` rejects `state === 'EXPIRED'`, rejects past `expiresAt`, and rejects `ROTATING` past `overlapUntil`; live overlap still allowed | PASS |
| DEF-002 | Service binding / signature keyId not bound | `packages/policy/src/admission.ts` — `CREDENTIAL_SERVICE_MISMATCH` when `credential.record.serviceId !== envelope.serviceId`; `SIGNATURE_KEY_MISMATCH` when `envelope.signature.keyId !== envelope.keyId` | PASS |
| DEF-003 | Tenant not required for scoped/regulated services | `packages/policy/src/index.ts` — `evaluatePolicy` returns `TENANT_REQUIRED` when tenant absent and service is tenant-scoped or `REGULATED` | PASS |
| DEF-004 | Throwing handler lost the job | `apps/worker/src/processor.ts` — handler wrapped in try/catch → `AMBIGUOUS` → `holdForReconciliation` (`HELD_FOR_REVIEW`) | PASS |
| DEF-005 | Retry leaked the reservation | `apps/worker/src/processor.ts` calls `queue.releaseReservation?.(jobId)` before re-enqueue; `apps/worker/src/queue.ts` adds `releaseReservation`, `inFlightCount`, reserve-skips-inFlight, enqueue dedup by `jobId` | PASS |
| DEF-006 | Worker loop re-entrancy / unhandled rejection | `apps/worker/src/loop.ts` (new) — `createWorkerLoop` single-flight, no unhandled rejections, idempotent stop; `main.ts` uses it | PASS |
| DEF-007 | `z.coerce.boolean()` accepted `"false"` as true | `packages/config/src/index.ts` — `booleanFlag` is a strict union of boolean / enum `'true' \| 'false' \| '1' \| '0'` | PASS |
| DEF-008 | API replay not guarded / keyId not bound | `apps/api/src/replay.ts` (new) — bounded `InMemoryReplayGuard` (default 10,000 entries), scoped by service; `app.ts` consumes the nonce **after** signature verification on `/v1/validate` (`NONCE_REPLAYED` → `REPLAY_DENIED`) and binds `signature.keyId`; dispatch route relies on durable idempotency (documented design choice) | PASS |
| DEF-009 | Unbounded in-memory registries | `packages/database/src/index.ts` — `InMemoryNonceRepository` bounded (100,000), `InMemoryIdempotencyRepository` bounded + TTL | PASS (code review) |
| DEF-010 | No graceful shutdown | `apps/api/src/lifecycle.ts` (new) — `createShutdownHandler` idempotent close; `server.ts` wires SIGINT/SIGTERM | PASS |
| DEF-011 | Observability leaked unsafe metadata keys | `packages/observability/src/index.ts` — added `environment`, `outboundDeliveryDisabled` to `SAFE_METADATA_KEYS`; all other keys redacted | PASS |

`docs/quality/DEFECT-REGISTER.md` marks all DEF-001..011 as Repaired, matching
the code.

---

## 4. Administrative MFA, authorization and audit integrity

Reviewed `convex/lib/authz.ts`, `convex/productOnboardings.ts`,
`convex/lib/audit.ts`, and `docs/security/ADMINISTRATIVE-AUTHORIZATION-RECONCILIATION.md`.

- **Authorization chain** — `requireGovernedAdminAuthority()` requires, in
  order: verified subject (`identity.issuer === ARMA_TRUSTED_ISSUER`, non-empty
  `subject`), an `ACTIVE` durable `principalAuthorizations` binding,
  `principalType === 'HUMAN'`, the `admin` role, and a verified MFA assurance
  claim. Caller-supplied role claims are ignored; unset issuer fails closed.
- **MFA assurance** — `hasMfaAssurance()` / `requireMfaAssurance()` accept a
  second-factor `amr` (`otp`, `totp`, `sms`, `mfa`, `hwk`, `swk`, `webauthn`,
  `passkey`, `u2f`, `phone`) **or** an `acr` of `mfa`/`aal2`. Password-only
  (`amr: ['pwd']`) is denied with `FORBIDDEN` / `MFA_REQUIRED`.
- **Audit attribution** — `register`, `advanceState`, `setLifecycleState` in
  `convex/productOnboardings.ts` write a redaction-safe audit event in the
  **same transaction** as the write, attributed to `authz.principalId`
  (the verified principal), using allow-listed metadata keys only.
- **Tests** — `tests/security/admin-authorization-mfa-audit.test.ts` (12 tests,
  all pass) plus Chat 4's independent probe confirm: password-only admin denied;
  `SERVICE` principal with MFA denied; forged issuer denied; MFA-asserting human
  admin accepted; `acr=mfa` accepted; audit actor attribution correct; no secret
  values in audit metadata; global admin cross-scope allowed; scoped admin
  cannot escalate.
- **Canonical roles** — `FSTS_OWNER` and `FSTS_SUPER_ADMIN` map to identical
  durable `HUMAN` + `admin` + `global: true` bindings; Justin Thomas is not
  restricted to QA. The Hub does not add a parallel role taxonomy.

### 4.1 Residual finding — MFA scope is narrower than "all admin mutations"

`requireGovernedAdminAuthority` is enforced on **three** mutations (the
`productOnboardings` register / advanceState / setLifecycleState actions).
Other privileged admin mutations still use the pre-existing guards:

- `convex/killSwitches.ts` and `convex/costOptimization.ts` use `requireGlobal`
  (global human admin, **no MFA check**);
- `convex/credentials.ts`, `convex/costControls.ts`, `convex/costVendors.ts`,
  `convex/serviceIdentities.ts`, `convex/policies.ts`, `convex/systems.ts`,
  `convex/services.ts`, `convex/connectors.ts`, `convex/webhooks.ts`,
  `convex/externalIntegrations.ts`, `convex/receipts.ts`, `convex/audit.ts`, and
  others use `requireAuthorizationContext` / `requireRole` (**no MFA check**).

The security reconciliation document scopes MFA to "governed administrative
actions" and states it is deliberately not enforced on read queries or the
service-facing signed path. That scoping is intentional and documented, but it
means a password-only global admin can still call e.g. kill-switch or credential
mutations. This is recorded as a **residual risk**, not a blocker for source
merge, and is a recommended follow-up (extend `requireGovernedAdminAuthority`
to the remaining privileged mutations, or add a dedicated `requireMfaAdmin`).

---

## 5. Generated Convex bindings and backend typechecking

- `npx convex codegen` cannot run in this sandbox (no `CONVEX_DEPLOYMENT` set),
  so bindings were verified structurally: every Convex module referenced by
  `convex/_generated/api.d.ts` exists on disk (37 generated module entries vs
  38 actual modules; only `schema` is excluded, which is expected). The
  candidate added `http`, `lib/productRouting`, and `observability` to the
  generated bindings, matching the new/changed modules.
- `npx tsc -p convex/tsconfig.json --noEmit` → **EXIT=0**. (Turbo `typecheck`
  does not include `convex/`, so this was run separately.)
- `pnpm convex:guardrails` → **all guardrails satisfied**, 183 functions, each
  with args and returns validators.
- Schema change: deprecated optional `verifiedAt` added to `receipts` — additive
  and backward-compatible.

---

## 6. Independent review of the changed runtime implementation

Chat 4 read the changed runtime code directly (not only the tests):
`apps/api/src/app.ts`, `apps/api/src/replay.ts`, `apps/api/src/lifecycle.ts`,
`apps/api/src/server.ts`, `apps/worker/src/loop.ts`, `apps/worker/src/queue.ts`,
`apps/worker/src/processor.ts`, `apps/worker/src/main.ts`,
`packages/auth/src/index.ts`, `packages/policy/src/admission.ts`,
`packages/policy/src/index.ts`, `packages/config/src/index.ts`,
`packages/database/src/index.ts`, `packages/observability/src/index.ts`,
`convex/lib/authz.ts`, `convex/productOnboardings.ts`, `convex/schema.ts`,
`convex/observability.ts`, `convex/http.ts`, `convex/resendWebhooks.ts`.

Observations:

1. **Replay guard placement is correct.** In `/v1/validate` the nonce is
   consumed only after the signature is verified, so an unauthenticated caller
   cannot burn nonces for a legitimate service. The guard is bounded and
   service-scoped. The dispatch route deliberately relies on durable
   idempotency rather than the in-memory guard — documented, and the durable
   path is the authoritative one.
2. **Worker single-flight is sound.** `createWorkerLoop` guards against
   overlapping ticks and swallows nothing silently; stop is idempotent. The
   processor's try/catch converts an unknown handler outcome into `AMBIGUOUS`
   and holds for reconciliation rather than dropping or blindly retrying.
3. **Reservation release happens before re-enqueue**, closing the leak window;
   `inFlightCount()` gives a testable invariant.
4. **Boolean flag parsing is strict** — no truthy coercion of `"false"`.
5. **Bounded registries** have explicit caps and (for idempotency) TTL.
6. **Observability allow-list** is additive and does not widen redaction.
7. **Residual MFA scope limitation** — see §4.1.
8. **QUALIVANTA synthetic identity** — new
   `contracts/governed-product/synthetic-identities/qualivanta-development.manifest.json`
   (`productId: qualivanta-development`, `supportedEnvironments: ["DEVELOPMENT"]`,
   `routingIdentity: svc-qualivanta-development`, scopes
   `verification.submit`, `evidence.metadata.write`, `telemetry.write`, kill
   switch `ENVIRONMENT/DEVELOPMENT`, no secret material). The production
   reference manifest `reference-adapters/qualivanta.manifest.json` is
   **unchanged** (`supportedEnvironments: ["PREVIEW","PRODUCTION"]`,
   `routingIdentity: svc-qualivanta-verification`), and a test asserts that
   production reference manifests keep omitting `DEVELOPMENT` — production
   isolation is preserved. `packages/governed-product-adapters/src/synthetic-identities.test.ts`
   (10 tests) passes.

---

## 7. Skipped, blocked and not-executed tests

Exactly **4 skipped tests** remain in the full run, all intentional:

| Test | Kind | Evidence class |
| --- | --- | --- |
| `tests/certification/cross-system-compatibility.test.ts` — live QUALIVANTA test-execution / verified-result exchange | `it.skip` | BLOCKED (QUALIVANTA contract + issue #28 inaccessible) |
| `tests/certification/cross-system-compatibility.test.ts` — live QUALIVANTA evidence-manifest / release-verification record exchange | `it.skip` | BLOCKED |
| `tests/certification/cross-system-compatibility.test.ts` — live QUALIVANTA GOLD certification issuance | `it.skip` | BLOCKED |
| `tests/certification/live-development-e2e.test.ts` — live DEVELOPMENT E2E | `describe.skipIf(!AUTHORIZED)` | NOT EXECUTED (no owner authorization) |

These are reported as skipped, never as passing. Nothing was converted to
`it.fails` or otherwise masked.

---

## 8. Evidence prepared for QUALIVANTA ingestion

An evidence bundle bound to the exact candidate is provided alongside this
report:

- `docs/qa/evidence/evidence-356822c.jsonl` — redacted, one JSON record per
  verification gate / defect check / verdict; contains identities, SHAs, counts
  and hashes only, **no secret values**.
- `docs/qa/evidence/manifest-356822c.json` — produced with the repository's own
  `buildEvidenceManifest` (`tests/certification/live/manifest.ts`,
  `EVIDENCE_MANIFEST_VERSION = 1.0.0`): `runId`, `repository`
  (`thefsts/arma-api-hub`), `commit` (`356822c…`), `environment`
  (`DEVELOPMENT`), `deployment` (logical, non-production), `evidence.file`,
  `evidence.sha256`, `evidence.bytes`, `evidence.recordCount`,
  `redaction.secretCount`, `redaction.valuesDisclosed: false`.
- `docs/qa/evidence/manifest-356822c.digest.txt` — `manifestDigest(manifest)`
  (deterministic SHA-256 of canonical JSON).

**Ingestion status:** the API Hub side of the evidence contract (manifest +
hashes + exact repository/commit identity + deployment/environment identity) is
satisfied. The receiving side is **BLOCKED**: `thefsts/qualivanta#28` is in a
different repository that this session cannot access, and no QUALIVANTA
evidence-ingestion endpoint or contract is available here. The bundle is ready
to hand off; it has not been ingested.

Evidence classes used throughout: **IN_PROCESS** (convex-test / vitest with
in-memory and convex-test harnesses), **CONTRACT** (schema/contract/fixture
assertions), **BLOCKED** (external dependency unavailable), **NOT EXECUTED**
(requires explicit authorization / live environment).

### 8.1 Where the evidence lives

The probe suite, this report and the evidence bundle were committed to a new
branch based on the exact candidate (candidate `356822c` itself is untouched):

- Branch: `phase8/qa-final-verification-356822c`
- Head: `d037032` (plus a follow-up documentation commit) — single QA commit on
  top of `356822c8b81d073ec01d30f400fddd20cea48dd9`
- Files: `tests/certification/independent-final-review.test.ts`,
  `docs/qa/FINAL-CANDIDATE-VERIFICATION-356822c.md`, `docs/qa/evidence/*`

On that branch `pnpm test` gives **78 files passed, 1 skipped (79); 1,468 tests
passed, 4 skipped (1,472)** — i.e. the candidate's 1,453 plus Chat 4's 15
independent probes. The repository's CI workflow triggers only on pushes to
`main`, pull requests to `main`, or manual `workflow_dispatch`; the integration
token has no `actions:write` scope, so no branch CI run was triggered. The
authoritative exact-head CI evidence therefore remains run `51180183813`
(success) on the candidate `356822c` itself, and the branch differs from it
only by this QA test and QA documentation.

---

## 9. Cross-chat dependencies and remaining actions

| Item | Owner | Action |
| --- | --- | --- |
| Merge `356822c` to `main` | PM / Chat 1 | Owner decision; Chat 4 does not merge |
| Deployment configuration (trusted issuer emitting `amr`/`acr`, durable admin bindings, durable credential/nonce/idempotency bindings, Convex deployment credentials) | Owner / Chat 5 | Provision and confirm before DEVELOPMENT deploy |
| Extend MFA to remaining privileged admin mutations (kill switches, credentials, cost controls, etc.) | Chat 1 / Chat 6 | Recommended follow-up; residual risk |
| QUALIVANTA evidence ingestion contract (`thefsts/qualivanta#28`) | QUALIVANTA / PM | Coordinate in QUALIVANTA repo |
| Live DEVELOPMENT E2E | PM / Chat 5 | Explicit owner authorization + readiness confirmation, then execute |
| Live interoperability (REGIVANTA, RESEND, compliance-core, QUALIVANTA) | PM / Chat 5 / partners | Requires live environment and partner readiness |

---

## 10. Non-approval statement

Chat 4 is an independent reviewer and did not author any code in `356822c`. This
report verifies the candidate on the evidence classes above and does **not**
claim GOLD, enterprise-integration certification, live interoperability, or
production readiness. No merge, deployment, live operation, force-push, branch
deletion, or additional spending was performed by Chat 4.
