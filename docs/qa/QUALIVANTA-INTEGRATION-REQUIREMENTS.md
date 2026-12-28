# QUALIVANTA Integration Requirements — ARMA API Hub (Chat 4)

Owner: **Chat 4 (QA / Security / Release Certification)**.
Status: **PREPARED — BLOCKED on QUALIVANTA repository access.**
Target coordination issue: `thefsts/qualivanta#28`.

This document defines what the ARMA API Hub needs to exchange with QUALIVANTA so
that QUALIVANTA can own software test results, automated QA, evidence
verification, defect verification, release assurance, production verification,
and GOLD certification, while the API Hub supplies integration test targets, test
evidence, and operational contract verification.

It is a **requirements** document. It does not fabricate a QUALIVANTA contract,
does not modify QUALIVANTA, and does not assert any QUALIVANTA certification or
GOLD status.

---

## 0. Blocking dependency (read this first)

The QUALIVANTA repository and coordination issue are **not accessible** with the
current GitHub token scope. Only `thefsts/arma-api-hub` is in scope:

```
gh issue view 28 --repo thefsts/qualivanta
→ Could not resolve to a Repository with the name 'thefsts/qualivanta'.
```

Consequently every item below that requires inspecting or calling QUALIVANTA is
**BLOCKED**, not PASS. The API Hub side of each requirement is prepared and
testable in-process; the QUALIVANTA side cannot be validated until read access
to `thefsts/qualivanta` (or a PM-supplied export of its API / testing contracts)
is granted. This is recorded in `docs/qa/CERTIFICATION-MATRIX.md` §5 and encoded
as `it.skip` (reported as skipped, never passing) in
`tests/certification/cross-system-compatibility.test.ts`.

**Exact missing dependency:** read access to `thefsts/qualivanta` (issue #28) so
the existing QA capabilities — API testing, automated test execution, GitHub
integration, deployment verification, evidence persistence, defect reporting,
retesting, release decisions, certification history — can be inspected and
reused rather than duplicated.

---

## 1. Authority split (locked)

| Concern | Owner |
| --- | --- |
| Software test results | **QUALIVANTA** |
| Automated QA | **QUALIVANTA** |
| Evidence verification | **QUALIVANTA** |
| Defect verification | **QUALIVANTA** |
| Release assurance | **QUALIVANTA** |
| Production verification | **QUALIVANTA** |
| GOLD certification | **QUALIVANTA** |
| Integration test targets | ARMA API Hub |
| Test evidence (redacted) | ARMA API Hub |
| Operational contract verification | ARMA API Hub |

The API Hub **must not** independently issue GOLD or compliance certification.
This is enforced by a passing in-process test: the API Hub exposes no
GOLD/certification-issuing Convex function, and its health/readiness contracts
carry `certificationClaim: 'NONE'` and `complianceClaim: 'NONE'`.

A transport or test outcome is never a compliance verdict, and a passing test is
never a certification. `PASS != COMPLIANT`, `READY != CERTIFIED`,
`VERIFIED != CERTIFIED`.

---

## 2. Preserve the existing direct QUALIVANTA–REGIVANTA Bridge V1

The existing **direct QUALIVANTA–REGIVANTA Bridge V1** must be preserved
unchanged. The API Hub does **not** sit between QUALIVANTA and REGIVANTA and
must not intercept, proxy, or re-route that bridge. Any API Hub ↔ QUALIVANTA
integration is additive and independent of the QUALIVANTA–REGIVANTA path.

The Core handoff vocabulary already accepted for the QUALIVANTA bridge is reused
verbatim where it applies (from the vendored Core fixture):

* Handoff states: `PREPARED`, `SENT`, `ACKNOWLEDGED`, `ACCEPTED_FOR_REVIEW`,
  `REJECTED`, `CLOSED`.
* Verification results: `PASS`, `FAIL`, `ERROR`, `PENDING`, `BLOCKED`,
  `NOT_APPLICABLE` (a verification outcome only — never a compliance state).
* Evidence references stay `PROPOSED`; the bridge never promotes evidence.
* Handoffs carry **references + digests only**, never raw evidence payloads.

---

## 3. Integration requirements (the eight exchange areas)

Each requirement states the API Hub-side artifact that is prepared and the
QUALIVANTA-side contract that must be agreed.

### 3.1 Test execution references

The API Hub must be able to reference a specific test execution unambiguously.

* **API Hub supplies:** a `runId`, the exact `commit`, the test file + test name
  (the evidence reference), and the `evidenceSha256` of the redacted evidence
  file for that run.
* **Required from QUALIVANTA:** an execution-reference schema that accepts a
  repository + commit + run identity and returns a stable execution ID that
  QUALIVANTA can attach results to.
* **Prepared artifact:** `tests/certification/live/manifest.ts`
  (`buildEvidenceManifest`, `manifestDigest`, `sha256File`).

### 3.2 Verified result exchange

Test results must be exchangeable as a bounded, closed vocabulary.

* **API Hub supplies:** per-case results in the closed status set
  `PASS | FAIL | BLOCKED | NOT_EXECUTED | SKIPPED`, with the evidence class
  (`IN_PROCESS | CONTRACT | MOCKED | LIVE`) attached to each result so a reader
  can never mistake a mocked/in-process result for live interoperability.
* **Required from QUALIVANTA:** a verified-result endpoint/schema and the
  confirmation that QUALIVANTA — not the API Hub — records the authoritative
  result.
* **Rule:** a `BLOCKED` or `NOT_EXECUTED` result is never transmitted as, or
  promoted to, `PASS`.

### 3.3 Evidence manifest and hashes

* **API Hub supplies:** an evidence manifest bound to the run:
  `manifestVersion`, `runId`, `repository`, `commit`, `environment`,
  `deployment`, `generatedAt`, and `evidence: { file, sha256, bytes, recordCount }`,
  plus `redaction: { secretCount, valuesDisclosed: false }`.
* **Hashes:** SHA-256 over the exact redacted JSONL bytes on disk
  (`evidence.sha256`) and a deterministic manifest digest (`manifestDigest`).
* **No secret values:** the manifest discloses only a redaction count, never the
  secret values. Redaction is value-based and re-checked before write.
* **Required from QUALIVANTA:** an evidence-ingestion contract that verifies the
  hash and accepts references + digests only (consistent with the existing
  QUALIVANTA bridge rule: no raw evidence payloads).
* **Prepared artifact:** `tests/certification/live/manifest.ts`, verified by
  `tests/certification/cross-system-compatibility.test.ts`.

### 3.4 Repository and exact commit identity

* **API Hub supplies:** `repository` (`thefsts/arma-api-hub`) and the exact
  commit SHA under test (full 40-char SHA, never a branch name alone).
* **Rule:** results are only meaningful against an exact commit. A branch ref is
  insufficient; the manifest records the SHA.
* **Required from QUALIVANTA:** acceptance of a full commit SHA and rejection of
  a non-SHA / mutable ref.

### 3.5 Deployment and environment identity

* **API Hub supplies:** the logical `environment` (for QA runs: `DEVELOPMENT`)
  and the approved `deployment` identity (`merry-mockingbird-631`).
* **Rule:** no QA run targets production; no production data, customer data, or
  production credentials are used. The live harness refuses any non-DEVELOPMENT
  environment or production-looking host.
* **Required from QUALIVANTA:** a deployment-identity field and a
  production-refusal guard on its side.

### 3.6 Defect references and retest results

* **API Hub supplies:** defect IDs from `docs/qa/DEFECT-REGISTER.md`
  (DQ-01…DQ-07, SEC-01…SEC-04), each bound to an executable test (an `it.fails`
  test that states the required behaviour), the defect status
  (`OPEN | FIXED`), and — after a fix — the retest result against the exact head.
* **Rule:** a defect is not closed until the implementation correction passes the
  normal regression assertion (the `it.fails` is converted to a passing `it`).
  Retest results are recorded per commit.
* **Required from QUALIVANTA:** a defect-reference schema and a retest-result
  exchange so QUALIVANTA can independently verify defect closure.

### 3.7 Release verification records

* **API Hub supplies:** a release-verification record per exact head: the gate
  matrix (functionality, integration, security, data isolation, durability,
  recovery, cost accuracy, operational monitoring, performance, rollback, live
  verification), each gate's status (`PASS | FAIL | BLOCKED | NOT EXECUTED`) and
  its test evidence, plus the QA release recommendation.
* **Rule:** no gate is `PASS` without test evidence; open defects touching a gate
  keep that gate `FAIL`.
* **Required from QUALIVANTA:** the release-verification record contract and the
  certification-history linkage.

### 3.8 Integration health

* **API Hub supplies:** a health signal for the API Hub ↔ QUALIVANTA integration
  itself (reachable / degraded / unavailable), separate from compliance health.
* **Rule:** health/readiness carries `complianceClaim: 'NONE'` and
  `certificationClaim: 'NONE'`; integration health is an operational signal, not
  a compliance or certification claim.
* **Required from QUALIVANTA:** an integration-health endpoint/contract.

---

## 4. Evidence classes (must be distinguished)

Every exchanged result carries one of these evidence classes so simulated,
mocked, in-process, and live interoperability evidence are never conflated:

| Class | Meaning |
| --- | --- |
| `IN_PROCESS` | Real Hub code + real Convex control plane under `convex-test`, or the real vendored Compliance Core conformance fixture. No network. |
| `CONTRACT` | Schema + fixture validation against shared `@arma/contracts`. Remote system not contacted. |
| `MOCKED` | A mocked transport/adapter; the remote side is simulated. |
| `LIVE` | A real remote system was contacted in an authorized window. |
| `BLOCKED` | Cannot be executed because a dependency is inaccessible. Never reported as `PASS`. |

---

## 5. Security and fail-closed rules

* No production data, customer data, or production credentials in any exchange.
* Evidence is redacted before it leaves the API Hub; the manifest discloses a
  redaction count only.
* The API Hub never reads or writes the QUALIVANTA database directly; every
  exchange crosses an authenticated, governed boundary.
* An unknown/unsupported contract version fails closed; no silent downgrade.
* The API Hub never issues GOLD or compliance certification.

---

## 6. What is prepared vs. what is blocked

| Requirement | API Hub side | QUALIVANTA side |
| --- | --- | --- |
| 3.1 Test execution references | Prepared (`manifest.ts`) | **BLOCKED** — no contract |
| 3.2 Verified result exchange | Prepared (closed status vocabulary) | **BLOCKED** — no contract |
| 3.3 Evidence manifest + hashes | Prepared + tested in-process | **BLOCKED** — no contract |
| 3.4 Repo + exact commit identity | Prepared (full SHA) | **BLOCKED** — no contract |
| 3.5 Deployment + environment identity | Prepared (`merry-mockingbird-631`, DEVELOPMENT only) | **BLOCKED** — no contract |
| 3.6 Defect references + retest results | Prepared (`DEFECT-REGISTER.md`) | **BLOCKED** — no contract |
| 3.7 Release verification records | Prepared (`CERTIFICATION-MATRIX.md`) | **BLOCKED** — no contract |
| 3.8 Integration health | Prepared (health/readiness invariants) | **BLOCKED** — no contract |

**Next step (needs PM action):** grant read access to `thefsts/qualivanta`
(issue #28) or supply an export of its QA/testing contracts, so the QUALIVANTA
side of each requirement can be validated and the blocked interoperability tests
in `tests/certification/cross-system-compatibility.test.ts` can be enabled.
