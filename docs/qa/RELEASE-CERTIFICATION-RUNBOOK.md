# Release Certification Runbook — ARMA API Hub

Owner: **Chat 4 (QA / Security / Release Certification)**.

This runbook is the executable procedure for certifying a release candidate of
the ARMA API Hub. It defines who owns each evidence source, the exact commands
that produce evidence, how a gate is decided, how a defect is handled, and how
the final certification report is assembled. It does **not** grant the authority
to execute live tests: a live DEVELOPMENT run additionally requires PM
confirmation of the deployed baseline and owner authorization of the test
window (see `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`).

## 1. Scope and principles

Certification is evidence-driven. A gate is **PASS** only when an automated test
or an operator-recorded live observation on the *recorded baseline* proves the
required behaviour. The following are never acceptable as evidence on their own:

- code inspection ("the code looks correct");
- a green CI run whose test list does not include the property being claimed;
- a zero public Convex function count used as proof that the authenticated HTTP
  boundary is secure (the HTTP endpoints are exercised directly instead);
- a capacity or performance claim derived from reading the implementation.

Every status is one of **PASS**, **FAIL**, **BLOCKED**, or **NOT EXECUTED**.
The definitions and the live matrix are maintained in
`docs/qa/CERTIFICATION-MATRIX.md`; confirmed defects are tracked in
`docs/qa/DEFECT-REGISTER.md`.

## 2. Baseline capture (do this first, every time)

Never quote a count, SHA, or CI result from a previous run without re-verifying
it. Capture the baseline before running anything else:

```bash
# Node 24 must be on PATH (sandbox: export PATH=/workspace/.node24/bin:$PATH)
node --version                                  # must be 24.x
git fetch origin --prune
git rev-parse origin/main                       # record main HEAD
git log --oneline -5 origin/main
gh pr list --state open --limit 20              # record open PR heads
gh run list --limit 10 --json databaseId,headSha,conclusion,status
```

Record in the certification report: main HEAD SHA, the head SHA of every PR
under certification, the CI run id and conclusion for each, Node version
(`node --version`, must be 24.x), pnpm version, and the Convex deployment name
(`merry-mockingbird-631` for DEVELOPMENT).

## 3. Static and structural evidence

Run the eight validation stages. These are the same stages CI runs and are the
minimum structural evidence for any candidate:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm convex:guardrails        # expect 140 internal / 0 public (re-verify)
pnpm test                     # expect the full unit + certification suite
pnpm build
pnpm secret:scan
pnpm deps:check
```

`pnpm validate` runs all eight in sequence. Record the test file count and test
count from `pnpm test`; do not assume they match a prior run. The guardrail
script is the authority for the Convex function surface — record its printed
internal/public counts.

## 4. Certification suites (automated)

The certification evidence is produced by the suites under `tests/certification/`:

| Suite | File | Covers | Baseline expectation |
| --- | --- | --- | --- |
| Durable queue | `durable-queue-certification.test.ts` | §3, 19 properties | 53 tests; 2 `it.fails` (DQ-04, DQ-05) |
| Security | `security-certification.test.ts` | §4, 21 properties | 51 tests; 2 `it.fails` (SEC-01, SEC-02) |
| Governance | `governance-certification.test.ts` | §5, 15 properties | 20 tests; all pass |
| Live harness unit | `live-harness.test.ts` | harness correctness | 37 tests; all pass |

`it.fails` is used deliberately to encode a **confirmed defect**: the test
asserts the required behaviour and is expected to fail until the defect is
fixed. A passing `it.fails` is evidence that the defect is still present, not
that the property is satisfied. When a defect is fixed the owning chat converts
the test to a normal `it`, updates `docs/qa/DEFECT-REGISTER.md`, and the
certification owner re-runs the suite.

Run the certification suites in isolation while developing, and as part of the
full `pnpm test` for the record:

```bash
npx vitest run tests/certification
```

## 5. Live DEVELOPMENT E2E (gated, NOT part of default CI)

The live harness is prepared but **skipped by default**. It executes only when
both `API_HUB_LIVE_E2E_AUTHORIZED=true` and `API_HUB_ENV=development` are set.
Do not set the authorization flag until the PM has confirmed the deployed
baseline and the owner has authorized a test window. The full operator
procedure, required configuration variable names, synthetic data plan, evidence
collection, and rollback are in `docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md` and
`docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`.

Live execution is DEVELOPMENT-only against the approved deployment
`merry-mockingbird-631`. Production is never a target. Real customer data and
real vendor charges are never used. Any request that would resolve to a
production host is refused by the harness configuration loader before a single
network call is made.

## 6. Performance and capacity (bounded, DEVELOPMENT-only)

Capacity is never certified from code inspection. The bounded development plan
is in `docs/qa/PERFORMANCE-TEST-PLAN.md`. It is **NOT EXECUTED** by default and
must not be pointed at production. A capacity gate stays **NOT EXECUTED** until
the bounded plan has been run against the DEVELOPMENT deployment and the results
recorded.

## 7. Evidence collection and retention

Evidence is collected per run and redacted before it is written to disk:

- **Automated suites** — the test names in the matrix are the evidence; the CI
  run id and the `pnpm test` summary are the run record.
- **Live harness** — the `EvidenceCollector` writes a redacted JSONL stream
  (`<runId>.jsonl`) and a summary (`<runId>.summary.json`). Every payload passes
  through `redactValue`/`redactText`, and the collector throws
  `EVIDENCE_REDACTION_FAILED` if a known secret survives redaction. The three
  secret variables plus the two Convex boundary tokens are the redaction set
  (`SECRET_ENV_NAMES`).
- **Defects** — each confirmed defect is recorded in `DEFECT-REGISTER.md` with
  severity, required behaviour, observed behaviour, impact, evidence, and the
  required fix.

Secrets are never written to evidence, never committed, and never pasted into
the certification report. Redaction is value-based (the known secret values are
replaced wherever they appear) and pattern-based (bearer tokens are scrubbed
even when the value is unknown).

## 8. Gate decision procedure

For each gate in `docs/qa/CERTIFICATION-MATRIX.md`:

1. Identify the properties the gate covers.
2. For each property, locate the test or live observation on the recorded
   baseline. If there is none, the property is **NOT EXECUTED**.
3. If a property is proven broken by a confirmed defect, the gate is **FAIL**.
4. If a dependency is missing or inaccessible (for example the QUALIVANTA
   repository is outside the current token scope), the gate is **BLOCKED** and
   the dependency is named.
5. The gate is **PASS** only when every property it covers is PASS.

The overall release status is **NOT CERTIFIED** while any gate is FAIL or
BLOCKED, or while a gate that is required for the release is NOT EXECUTED. The
current overall status and the reason for it are recorded at the top of the
matrix.

## 9. Defect handling

When a certification test exposes a defect:

1. Write the test first, asserting the *required* behaviour. If the defect is
   confirmed and the owning chat has not yet fixed it, encode the test as
   `it.fails` so the suite stays green while the defect is tracked.
2. Record the defect in `docs/qa/DEFECT-REGISTER.md` with an id (DQ-nn, SEC-nn,
   GOV-nn), severity, required behaviour, observed behaviour, impact, evidence,
   and required fix.
3. Report the defect to the owning chat through the PM. Chat 4 does **not**
   independently modify `convex/schema.ts`, the worker runtime, the Compliance
   Core client, the SDK implementation, the observability implementation, or the
   shared dependency lockfile. Implementation fixes belong to the owning chat.
4. When the owning chat fixes the defect, convert the `it.fails` to `it`, update
   the register entry to FIXED with the fixing commit, and re-run the suite.

## 10. Assembly of the certification report

The certification report is assembled from the matrix, the defect register, and
the run record. It states, at minimum:

- the baseline (main HEAD, PR heads, CI run ids, Node/pnpm versions, Convex
  deployment);
- the status of each gate with the evidence that decided it;
- every confirmed defect with its id and severity;
- every BLOCKED gate with the named dependency;
- every NOT EXECUTED gate with the plan that will execute it;
- the overall status and the exact remaining blockers;
- the estimated time to execute certification once the deployment is confirmed
  and the test window is authorized.

## 11. Post-deployment execution checklist

Once the PM confirms the deployed baseline and the owner authorizes the test
window, certification is executed in this order:

1. Re-capture the baseline (§2).
2. Run the eight validation stages (§3).
3. Run the certification suites (§4) and record the counts and any `it.fails`.
4. Run the live DEVELOPMENT E2E harness per `LIVE-DEVELOPMENT-E2E-HARNESS.md`,
   with the authorization flag set only for the authorized window.
5. Run the bounded performance plan per `PERFORMANCE-TEST-PLAN.md` if the
   release requires a capacity gate.
6. Update the matrix and defect register with the results.
7. Assemble and deliver the certification report (§10).
8. Disable the boundary (`API_HUB_DEV_BOUNDARY_ENABLED=false`) and run the
   cleanup/rollback steps; confirm no production resource was touched.
