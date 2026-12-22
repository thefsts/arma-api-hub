# Chat 6 Defect Register

Each defect is a confirmed root cause with a regression test that fails if the
repair is reverted. See `docs/quality/CHAT6-CONVERGENCE-RECONCILIATION.md` for
the per-defect disposition against the Phase 9 convergence candidate.

| ID | Area | Root cause | Repair | Regression test |
|----|------|-----------|--------|-----------------|
| DEF-001 | Credential expiry | `EXPIRED` state and `ROTATING` past `overlapUntil` accepted | `packages/auth/src/index.ts` fail-closed checks | `chat6-repairs.test.ts` DEF-001 |
| DEF-002 | Credential binding | Key not bound to envelope `serviceId` | `CREDENTIAL_SERVICE_MISMATCH` in admission | DEF-002 |
| DEF-003 | Tenant enforcement | `TENANT_REQUIRED` unreachable when tenant absent | Tenant-scoped/REGULATED require tenant | DEF-003 |
| DEF-004 | Handler throw | Exception escaped, losing reservation | try/catch → `AMBIGUOUS` → `HELD_FOR_REVIEW` | DEF-004 |
| DEF-005 | Queue reservation | No enqueue dedupe / in-flight count; fallback retry dropped | Idempotent enqueue + retry transition + `inFlightCount()` | DEF-005 |
| DEF-006 | Worker loop | Bare `setInterval`, no single-flight, no drain | `createWorkerLoop` + SIGINT/SIGTERM wiring | DEF-006 |
| DEF-007 | Config flags | `z.coerce.boolean()` treats `"false"` as true | Strict `booleanFlag(true)` | DEF-007 |
| DEF-008 | Replay / key binding | `/v1/validate` had no nonce consume or signature key binding | Authenticated nonce consume + key-id check on `/v1/validate` only | DEF-008 |
| DEF-009 | Registry bounds | Nonce/idempotency maps unbounded | Capacity bound + TTL eviction | DEF-009 |
| DEF-010 | API shutdown | No SIGINT/SIGTERM handling | `createShutdownHandler` wired in `server.ts` | DEF-010 |
| DEF-011 | Redaction allowlist | Missing `environment`, `outboundDeliveryDisabled` | Added to `SAFE_METADATA_KEYS` | DEF-011 |
