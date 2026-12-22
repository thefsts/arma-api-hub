# Administrative Authorization Reconciliation — FSTS_OWNER / FSTS_SUPER_ADMIN

- Status: Active (convergence candidate)
- Owner: Full Stack Tech & Solutions LLC
- Scope: ARMA API Hub control plane (`convex/**`), governed administrative actions
- Related: ADR-0005 (authentication decision), `convex/lib/authz.ts`,
  `convex/lib/audit.ts`, `convex/productOnboardings.ts`
- Evidence class: IN-PROCESS (convex-test). No live deployment, no real identity
  provider, no spending.

## 1. Purpose

The FSTS Master PM directive requires that the canonical administrative roles be
reconciled against the Hub's **actual** authorization architecture:

- **Curtis Weems** remains `FSTS_OWNER`.
- **Justin Thomas** is authorized as `FSTS_SUPER_ADMIN` with **full
  administrative and QA rights** — not QA-only.
- Both administrators act through a **trusted verified issuer/subject mapping**,
  **MFA assurance**, **durable role permissions**, and **individual audit
  attribution** for governed administrative actions.
- Neither administrator may bypass service boundaries, fabricate verification
  evidence, or expose credentials.
- No separate Clerk application or frontend is added for the headless Hub.

This document records how those requirements map onto the Hub as built, what was
changed on the convergence candidate to close the gaps, and what remains an
explicit, fail-closed limitation.

## 2. The Hub's actual authorization architecture

Authorization is server-derived and never caller-supplied. The enforcement path
is:

1. **Verified subject.** `getVerifiedSubject()` (`convex/lib/authz.ts`) reads the
   caller's identity from `ctx.auth.getUserIdentity()` and accepts it **only**
   when `identity.issuer === ARMA_TRUSTED_ISSUER` and `identity.subject` is a
   non-empty string. When `ARMA_TRUSTED_ISSUER` is unset the function returns
   `null` and every check fails closed. Caller-supplied role claims are ignored.
2. **Durable binding.** `resolveAuthorizationContext()` loads the `ACTIVE`
   `principalAuthorizations` row for that verified subject. There is no
   authorization without a durable record. A `SERVICE` principal that is
   mistakenly granted `global` is treated as unauthorized.
3. **Enforcement helpers.** `requireRole`, `requireEnvironment`,
   `requireServiceScope`, `requireTenantScope`, `requireCustomerScope`,
   `requireCapability`, `requireServiceBinding`, and the cross-scope predicates
   (`canAccessSystem/Service/Tenant/Customer/Environment`, `hasCapability`).
4. **Cross-scope access.** The **only** source of cross-scope access is the
   explicit `global: true` grant on a `HUMAN` binding. `requireGlobal()` is used
   by `convex/costOptimization.ts` and `convex/killSwitches.ts`.
5. **Governed administrative authority.** `requireGovernedAdminAuthority()`
   (added on the convergence candidate) requires, in order: a verified subject,
   an `ACTIVE` durable binding, `principalType === 'HUMAN'`, the `admin` role,
   **and** a verified MFA assurance claim (see §3).

### 2.1 Role model

The Hub's role vocabulary is `admin | operator | service | viewer`
(`convex/lib/authz.ts`). The canonical FSTS roles are expressed as **durable
bindings**, not as new role strings:

| Canonical role | Hub representation |
| --- | --- |
| `FSTS_OWNER` (Curtis Weems) | `principalType: 'HUMAN'`, `roles: ['admin']`, `global: true`, all environments |
| `FSTS_SUPER_ADMIN` (Justin Thomas) | `principalType: 'HUMAN'`, `roles: ['admin']`, `global: true`, all environments |

Both administrators therefore hold **identical full administrative authority**
across systems, services, tenants, customers, capabilities, and environments.
Justin Thomas is **not** restricted to QA: the `admin` role plus the `global`
grant is the same authority the owner holds. QA is a responsibility he carries,
not a ceiling on his permissions.

The identifiers `FSTS_OWNER_ADMIN` and `COMPLIANCE_ADMINISTRATOR` that appear in
`tests/fixtures/core-handoff/convex/lib/authorization.ts` are a **vendored Core
handoff fixture**, not live Hub code. The live Hub does not define those role
strings; the canonical roles are realized through the durable binding above.
This is intentional: the Hub is the routing and control plane, not a second
identity provider, and it does not invent a parallel role taxonomy.

## 3. MFA assurance (added on the convergence candidate)

Before this change the repository contained **no MFA / `amr` / `acr` /
two-factor field anywhere** — a genuine TASK 003 gap. The Hub has no identity
provider of its own, so MFA assurance is taken from the standard OpenID Connect
claims that the **trusted issuer** asserts and Convex verifies as part of the
signed token:

- `amr` (Authentication Methods References) must include a second factor beyond
  a single password: `otp`, `totp`, `sms`, `mfa`, `hwk`, `swk`, `webauthn`,
  `passkey`, `u2f`, or `phone`; **or**
- `acr` (Authentication Context Class Reference) must assert a multi-factor
  level: `mfa` or `aal2`.

`hasMfaAssurance()` / `requireMfaAssurance()` in `convex/lib/authz.ts` implement
this and **fail closed**: an identity carrying neither claim is denied with
`FORBIDDEN` and `reason: 'MFA_REQUIRED'`. A password-only identity (`amr:
['pwd']`) is denied even when it holds a durable `admin` binding.

MFA assurance is enforced on every governed administrative action through
`requireGovernedAdminAuthority()`. It is deliberately **not** enforced on
read-only queries or on the service-facing governed path (which authenticates
with signed envelopes and service credentials, not human identity).

> **Limitation (fail-closed, documented).** The Hub does not itself perform a
> second-factor challenge; it relies on the trusted issuer to assert MFA in the
> signed token and rejects any identity that does not. Until the production
> issuer is configured (`ARMA_TRUSTED_ISSUER`) and is confirmed to emit `amr` or
> `acr`, governed administrative actions will deny — which is the intended
> fail-closed behaviour, not a defect.

## 4. Individual audit attribution (added on the convergence candidate)

Before this change the three privileged onboarding mutations
(`register`, `advanceState`, `setLifecycleState` in
`convex/productOnboardings.ts`) enforced `requireAdminAuthority` but wrote **no
audit events**. On the convergence candidate each writes a redaction-safe audit
event **in the same transaction as the write**, attributed to the verified
principal (`actor: authz.principalId`):

| Action | `action` | `targetType` | Metadata (allow-listed keys only) |
| --- | --- | --- | --- |
| `register` | `onboarding.register` | `productOnboarding` | `environment`, `tenantId`, `serviceId`, `status: 'PROPOSED'` |
| `advanceState` | `onboarding.advance_state` | `productOnboarding` | `environment`, `serviceId`, `status`, `reason: '<from>-><to>'` |
| `setLifecycleState` | `onboarding.set_lifecycle_state` | `productOnboarding` | `environment`, `serviceId`, `status`, `reason: 'from:<state>'` |

Metadata passes through `redactMetadata()`, which keeps only allow-listed keys
and drops anything that looks like a secret. The credential reference is never
recorded (asserted by test).

> **Note on denied attempts.** Convex rolls back all writes when a mutation
> throws, so a `DENIED` audit row cannot be persisted by the mutation that
> denies. Denied administrative attempts are rejected at the runtime boundary
> and surfaced through structured error codes and the observability log; a
> durable denial record would require a separate, non-transactional sink, which
> is out of scope for this task and is recorded as a remaining item in §6.

## 5. Boundary guarantees preserved

Neither administrator can bypass a service boundary, fabricate verification
evidence, or expose credentials:

- **Service boundaries.** Administrative authority is a control-plane grant. It
  does not let an administrator impersonate a service identity on the governed
  request path: that path authenticates with a signed envelope and a bound
  service credential (`packages/policy/src/admission.ts`,
  `CREDENTIAL_SERVICE_MISMATCH` / `SIGNATURE_KEY_MISMATCH` checks). A `SERVICE`
  principal can never hold administrative authority (`requireAdminAuthority`
  requires `HUMAN`).
- **No fabricated evidence.** The Hub transports and records; the Core decides.
  A routing `ALLOW` is an operational fact, never a compliance verdict, and the
  Hub writes no verdict it did not receive from a verified Core response.
- **No credential exposure.** Credentials are referenced, not stored in the
  clear; audit metadata is redacted; error payloads carry no secrets.

## 6. Remaining items (explicit, not silently assumed)

1. **Issuer configuration is an owner action.** `ARMA_TRUSTED_ISSUER` must be
   set to the approved production issuer, and that issuer must emit `amr` or
   `acr` for MFA-assured administrators. Until then administrative actions fail
   closed.
2. **Durable bindings for both administrators** must be provisioned in the
   approved development deployment (`merry-mockingbird-631`) by an owner action
   with `principalType: 'HUMAN'`, `roles: ['admin']`, `global: true`, and all
   environments. No live provisioning is performed by this task.
3. **Durable denial audit sink** (see §4) is a follow-up if the PM requires
   persisted records of rejected administrative attempts.

## 7. Verification

`tests/security/admin-authorization-mfa-audit.test.ts` (12 tests, IN-PROCESS)
proves: password-only and claim-less identities are denied; `amr` second-factor
and `acr=mfa` identities are accepted; a `SERVICE` principal with an `admin`
role and MFA is still denied; `register` / `advanceState` /
`setLifecycleState` each write an audit event attributed to the verified
principal with no secret-bearing metadata; a global `HUMAN` admin can
administer across environments and service identities while a scoped admin
cannot escalate service or environment.
