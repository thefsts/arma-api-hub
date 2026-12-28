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

### 4.1 Durable denied-administration audit (added on the release candidate)

Convex rolls back all writes when a mutation throws, so a `DENIED` audit row
cannot be persisted by the mutation that denies. A rejected administrative
attempt is therefore recorded by a **separate, non-transactional sink**:

- `convex/audit.ts` → `recordDeniedAdministration` is an `internalMutation`
  (not client-callable) that inserts a `DENIED` row. It **grants nothing**: it
  returns only the new audit row id, resolves no authorization context, and
  cannot be used to obtain access.
- `actor` is **never caller-supplied**. It is derived server-side from
  `getVerifiedSubject(ctx)`; an unauthenticated or untrusted caller is recorded
  as `unauthenticated`, so a denied caller cannot attribute its attempt to
  another principal.
- Metadata passes through `redactMetadata()` (allow-list + secret pattern), so
  a rejected attempt can never persist a secret.
- The three governed entry points are **actions** —
  `registerGoverned`, `advanceStateGoverned`, `setLifecycleStateGoverned` in
  `convex/productOnboardings.ts`. An action is not transactional, so it calls
  the authoritative mutation, catches the denial, commits the `DENIED` row in a
  separate transaction, and **rethrows the original denial unchanged**.
- Only authorization denials (`UNAUTHENTICATED`, `FORBIDDEN`) are recorded. An
  ordinary business error (`CONFLICT`, `NOT_FOUND`, `VALIDATION_FAILED`) is
  rethrown as-is and produces no `DENIED` row.

Authorization is **not weakened**: the decision is still made by the
authoritative mutation, which still fails closed and still throws the same
structured denial the caller would receive without the sink. The sink writes
*after* the denial, never instead of it.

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
3. ~~**Durable denial audit sink**~~ — **completed on the release candidate**
   (see §4.1). Rejected administrative attempts are now recorded durably by
   `convex/audit.ts` → `recordDeniedAdministration`, invoked by the governed
   action entry points. The sink is internal-only, derives `actor` server-side,
   and grants nothing.

## 7. Verification

`tests/security/admin-authorization-mfa-audit.test.ts` (12 tests, IN-PROCESS)
and `tests/security/durable-denial-audit.test.ts` (13 tests, IN-PROCESS)
proves: password-only and claim-less identities are denied; `amr` second-factor
and `acr=mfa` identities are accepted; a `SERVICE` principal with an `admin`
role and MFA is still denied; `register` / `advanceState` /
`setLifecycleState` each write an audit event attributed to the verified
principal with no secret-bearing metadata; a global `HUMAN` admin can
administer across environments and service identities while a scoped admin
cannot escalate service or environment.

`tests/security/durable-denial-audit.test.ts` additionally proves the durable
denial sink: a password-only admin, an unauthenticated caller, an untrusted
issuer, a `SERVICE` principal with an admin role, and a scoped admin denied on
environment each leave exactly one `DENIED` audit row with the correct actor,
action, target and reason, while the original denial is still thrown; an
authorized call writes only a `SUCCESS` row; an ordinary `CONFLICT` writes no
`DENIED` row; the sink is internal-only and returns only a row id; and the raw
mutation still rolls back its audit write on throw (which is why the action
wrapper exists).

## 8. Reconciliation with Chat 5 (identity, MFA, administrative provisioning)

Chat 5's lane (`phase8/chat5-hub-convergence`, head
`a486604adce6e2fd1105af3017e63806568bd3ec`, merged to `main` as PR #5) owns the
Hub's authorization architecture. This section records that the convergence
candidate **preserves that architecture verbatim** and that the MFA and
administrative-provisioning additions are strictly additive.

**Documents are byte-identical.** `docs/security/ADR-0005-authentication-decision.md`,
`docs/onboarding/SERVICE-ONBOARDING.md` and
`docs/architecture/PRODUCT-REGISTRATION-ISOLATION.md` show **no diff** between
Chat 5's lane head and the candidate. ADR-0005's five decisions are unchanged:

1. every control-plane data function is an internal function (the candidate has
   0 public functions \u2014 `convex:guardrails` asserts it);
2. `convex/auth.config.ts` is intentionally not committed (the guardrails script
   still reports `auth.config.ts present: false`);
3. authorization is server-derived, never caller-supplied (`trustedIssuer` \u2192
   `getVerifiedSubject` \u2192 `resolveAuthorizationContext`);
4. the trusted issuer is configuration and fails closed (`ARMA_TRUSTED_ISSUER`);
5. cross-scope access requires an explicit, durable `global: true` grant.

**MFA is additive, not a change of model.** ADR-0005 defines the verified
subject and the durable record; it does not define a second-factor requirement.
`requireGovernedAdminAuthority` composes `requireAuthorizationContext` +
`requireAdminAuthority` + `requireMfaAssurance`. The MFA claim is read from the
standard OIDC `amr` / `acr` claims the trusted issuer already signs, so no new
identity provider, no Clerk application, and no frontend are introduced \u2014
consistent with ADR-0005's "no fake authentication provider" and with the
headless-Hub constraint. An identity that carries no second-factor claim is
denied, which is the fail-closed extension of ADR-0005's "missing, malformed,
unknown, or untrusted identity fails closed".

**Administrative provisioning matches ADR-0005's durable-grant model.** The two
canonical administrators (Curtis Weems = `FSTS_OWNER`, Justin Thomas =
`FSTS_SUPER_ADMIN`) are modeled as durable `principalAuthorizations` records
with `principalType: 'HUMAN'`, `roles: ['admin']`, `global: true`, and all
environments \u2014 exactly ADR-0005's "explicit, durable global grant". No live
provisioning is performed by this task (see \u00a76 item 2); the model and the
required record shape are documented, and the tests seed the same shape
synthetically.

**Chat 5's own tests still pass.** `tests/integration/arma-product-onboarding.test.ts`
(28 tests) and `tests/integration/product-registration-isolation.test.ts`
(12 tests) \u2014 40 tests, IN-PROCESS \u2014 pass unchanged in semantics. The only
diff in the onboarding test is that its synthetic router fixture now holds
`roles: ['admin']` (governed onboarding writes require HUMAN admin authority)
and seeds a provisioned credential version; no assertion about the routing
decision was weakened (the `toEqual` \u2192 `toMatchObject` changes only
accommodate an added, non-authorization field on the decision object).

**Nothing in Chat 5's lane was overwritten.** The candidate's `convex/lib/authz.ts`
still exports the complete Chat 5 surface: `trustedIssuer`, `getVerifiedSubject`,
`resolveAuthorizationContext`, `requireAuthorizationContext`, `requireGlobal`,
`requireRole`, `requireAdminAuthority`, `requireSystemScope`,
`requireServiceScope`, `requireTenantScope`, `requireCustomerScope`,
`requireCapability`, `requireEnvironment`, `requireServiceBinding`,
`requireServiceDelegation`, `filterByServiceScope`, `filterBySystemScope`,
`resolveConnectorServiceId`.
