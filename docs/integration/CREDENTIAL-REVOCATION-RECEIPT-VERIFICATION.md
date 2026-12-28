# Credential Reference, Revocation, Rotation and Signed-Receipt Verification (Chat 2, Phase 1A item 8)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK)
**Reviewed:** 2026-12-27
**Reviewed against:** `origin/main` `7b07b89f142d272c72abf4356b58b5ddc6d78e9f`, PR #10 head `62b8f5d78b6383fb6d54499459de7e7f675ec8f9`

This document records, from the actual source in this repository, how the Hub
handles credential references, credential lifecycle (revocation, retirement,
rotation), replay protection and signed-receipt verification. It is evidence
only: it invents no endpoint, no key and no authority. Every claim below cites a
file that exists in the repository and a test that exercises it.

---

## 1. Credential references (never secret material)

- **Envelope / contract level.** A governed request and a Core invocation carry a
  `credentialReference` / `credentialRef` — an opaque *name* only. Secret
  material is rejected at validation (`CREDENTIAL_REFERENCE_PATTERN` in
  `packages/compliance-core-client/src/core-transport.ts`). The transport never
  resolves, stores or logs the secret; it passes only the reference.
- **Store level.** `convex/credentials.ts` persists `credentialVersions` rows
  holding `serviceId`, `keyId`, `version`, `state`, `algorithm` and lifecycle
  timestamps. No row holds key material.
- **Receipt level.** `convex/receipts.ts` persists `receiptRecords` holding
  `receiptId`, `eventId`, `serviceId`, `signatureAlgorithm`, `keyId` and
  `bodyHash`. It never stores raw signatures, secrets or protected payloads.
- **AI Hub alignment (verified at `ecec63b3`).** The AI Hub's
  `services/integration-gateway/src/index.ts` exposes
  `assertCredentialReferenceOnly({ credentialRef, rawCredential })`, which
  rejects any raw credential, and its `docs/integrations/API-HUB.md` states the
  AI Hub holds only credential references. This is consistent with the Hub's
  reference-only model.

## 2. Credential lifecycle — states and transitions (`convex/credentials.ts`)

All lifecycle mutations are `internalMutation`; all reads are `internalQuery`
scoped by the server-derived service scope (`requireServiceScope` /
`filterByServiceScope`).

| Operation | Function | Effect |
| --- | --- | --- |
| Create a new version | `createVersion` | Inserts a `PENDING` version, incrementing `version` per `keyId`. |
| Activate | `activate` | Sets `ACTIVE` + `activatedAt`. **SEC-04:** if the version is `REVOKED`, it is left untouched and stays `REVOKED` (revocation is terminal). |
| Retire | `retire` | Sets `RETIRED` + `retiredAt`. **SEC-04:** never clears a terminal `REVOKED` marker. |
| Revoke | `revoke` | Sets `REVOKED` + `revokedAt` + `revokedReason`. |
| Read by service | `listByService` | Service-scoped list. |
| Read by key id | `getByKeyId` | Service-scoped lookup. |
| Read by state | `listByState` | Service-scoped list filtered by state. |

**Rotation model.** Rotation creates a new version (`PENDING` → `ACTIVE`) while
the previous version remains usable until `RETIRED`, so an in-flight request or
receipt signed by the prior version is never orphaned. A `RETIRED` version can
still vouch for a receipt that was signed before rotation (see §4). A `REVOKED`
version is terminal: it can never be re-activated or retired back to a usable
state.

## 3. Replay protection and idempotency (`convex/routingGate.ts`)

- `recordNonce` is an `internalMutation` keyed on `(serviceId, nonce)` via the
  `by_serviceId_nonce` index.
- The validity window is bounded: `MAX_GATE_NONCE_WINDOW_MS = 300_000`; a
  `validityMs` outside `[1, MAX_GATE_NONCE_WINDOW_MS]` fails with
  `VALIDATION_FAILED`.
- A nonce seen again inside its validity window returns `{ accepted: false }`
  (replay denied). A nonce whose window has expired is re-recorded and accepted.
- Idempotency on `requestId` / `idempotencyKey` is enforced at the governed
  ingress and the routing authority; a replay resolves to the same result and
  never creates a second side effect.

## 4. Signed-receipt verification (`packages/compliance-core-client/src/core-transport.ts`)

**Constants (verified in source):**

- `RECEIPT_SCHEMA_VERSION = '1.0.0'`
- `RECEIPT_DEFAULT_MAX_AGE_MS = 300_000` (5 minutes)
- `RECEIPT_FUTURE_SKEW_MS = 30_000` (30 seconds)
- `RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION = true`
- `RECEIPT_HASH_ALGORITHM = 'sha256'`, `RECEIPT_SIGNATURE_ALGORITHM = 'HMAC-SHA256'`

**`verifySignedReceipt(rawBody, binding, config)`** verifies, in order:

1. receipt well-formedness (strict schema) → `RECEIPT_MALFORMED`
2. schema version → `RECEIPT_SCHEMA_VERSION_UNSUPPORTED`
3. issuer trust (`expectedIssuer`) → `RECEIPT_ISSUER_UNTRUSTED`
4. key trust (`expectedKeyId`) → `RECEIPT_KEY_UNTRUSTED`
5. request-id binding (`subjectId`) → `RECEIPT_REQUEST_BINDING_MISMATCH`
6. correlation binding → `RECEIPT_CORRELATION_MISMATCH`
7. body-hash binding → `RECEIPT_BODY_HASH_MISMATCH`
8. status consistency → `RECEIPT_STATUS_INCONSISTENT`
9. receipt hash (`computeReceiptHash`) → `RECEIPT_HASH_MISMATCH`
10. signature (`receiptSignatureFor`, HMAC-SHA256) → `RECEIPT_SIGNATURE_INVALID`
11. freshness (`maxAgeMs` / `futureSkewMs`) → `RECEIPT_STALE`

The full failure-reason union is exactly the 11 codes above and is mirrored in
both cross-system contracts and asserted by
`tests/contract/cross-system-contract-validation.test.ts`.

**Acceptance is not completion.** `ACCEPTED` and `DUPLICATE` are acceptance for
processing only (`accepted: true`); `REJECTED` and `DEAD_LETTERED` are terminal
(`accepted: false`). Completion is a separate signal and is never inferred from a
receipt.

## 5. Metadata validation vs cryptographic verification (`convex/receipts.ts`)

`markMetadataValidated` is deliberately named and documented as **METADATA
VALIDATION, not cryptographic verification**. It checks only that (1) the
recorded `bodyHash` is a well-formed SHA-256 digest (`^[0-9a-f]{64}$`), and
(2) the receipt's `keyId` + `serviceId` resolves to a provisioned, non-revoked
credential version (`ACTIVE` or `RETIRED`; `PENDING`/`REVOKED` cannot vouch).
On success it stamps `metadataValidatedAt` and `verificationKind:
'METADATA_ONLY'` so no reader can mistake it for a cryptographic check.
Cryptographic verification happens only at the party holding the verification
secret, via `verifySignedReceipt`.

## 6. Automated test coverage (executed 2026-12-27, all passing)

Command:

```
export PATH=/opt/node24/bin:$PATH
npx vitest run \
  tests/certification/expanded-security-certification.test.ts \
  tests/certification/security-certification.test.ts \
  tests/certification/cross-system-compatibility.test.ts \
  tests/security/
```

Result: **13 files, 261 passed, 3 skipped** (the 3 skipped are the blocked live
QUALIVANTA interoperability cases). Relevant suites:

- `tests/certification/expanded-security-certification.test.ts` (50 tests) —
  credential expiry/revocation/rotation, forged/stale receipts, nonce replay,
  idempotency, duplicate reservations/cost charges, lease recovery, ambiguous
  delivery quarantine, version drift, evidence tampering.
- `tests/certification/security-certification.test.ts` (51 tests).
- `tests/security/` — `service-binding`, `cost-isolation`, `durable-denial-audit`,
  `role-claims`, `admin-authorization-mfa-audit`, `observability-security`,
  `policy`, `idempotency`, `signature`, `redaction`.
- `tests/certification/cross-system-compatibility.test.ts` (28 tests, 3 skipped).

## 7. What this lane did not do

- Did not invent a credential, key, issuer or rotation procedure.
- Did not store or log secret material.
- Did not claim metadata validation is cryptographic verification.
- Did not claim live interoperability with any counterpart (all remain
  `NOT PROVEN` until the counterpart's receiving-side blockers are confirmed).
