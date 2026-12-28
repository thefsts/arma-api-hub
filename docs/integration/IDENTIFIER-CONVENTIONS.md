# Identifier Conventions — Cross-System Reconciliation (Chat 2)

**Repository:** `thefsts/arma-api-hub`
**Lane:** Phase 9 — Chat 2 (Cross-System Integration / Governed SDK)
**Status:** Reference reconciliation. Documentation only — no product is
activated, no other repository is modified, no production deployment is touched.

> **Evidence basis (recorded honestly).** The Hub-side identifier shapes below
> are the real primitives in `packages/contracts/src/primitives.ts` and the real
> manifest patterns in `contracts/governed-product/manifest.schema.json`. The
> AI Hub field names are read from `thefsts/fsts-ai-hub` `main`
> `ecec63b3116ef7ee839d81adb2150fc9cdf4b953`
> (`packages/contracts/src/connectors.ts`). `FSTS-COMPLIANCE-CORE`, `qualivanta`
> and `regivanta` are **not accessible** from this lane; their identifier
> conventions are derived from artifacts already vendored inside `arma-api-hub`
> and are recorded as **requirements to confirm**, never as claims.

---

## 1. The four identifier kinds

Every governed request carries four identity fields, plus the correlation /
idempotency identifiers that bind a request to its audit trail:

| Field | Meaning | Hub shape (authoritative) |
| --- | --- | --- |
| `tenantId` | Tenant / organization scope | `opaqueIdSchema` — `^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$` |
| `serviceIdentityId` | The signed service identity of the calling product | `serviceIdSchema` — `^[a-z0-9][a-z0-9-]{2,63}$` (lowercase, hyphenated) |
| `productId` | Stable product identifier, unique across FSTS | `^[a-z0-9][a-z0-9-]{2,63}$` (lowercase, hyphenated) |
| `environment` | Environment the request is bound to | `DEVELOPMENT \| PREVIEW \| PRODUCTION` (uppercase enum) |

Supporting identifiers (defined once in `primitives.ts`):

| Field | Shape |
| --- | --- |
| `correlationId` | `^[A-Za-z0-9_.:-]{8,128}$` |
| `idempotencyKey` | `^[A-Za-z0-9_-]{8,128}$` |
| `nonce` | `^[A-Za-z0-9_-]{20,128}$` |
| `timestamp` | epoch milliseconds as a decimal string, `^\d{1,16}$` |
| `keyId` | `^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$` (opaque reference, never a secret) |
| `schemaVersion` | `MAJOR.MINOR.PATCH` |

**Rule.** `tenantId` is an opaque string and is **never parsed** for structure
or meaning. `serviceIdentityId` and `productId` are lowercase hyphenated
identifiers. `environment` is an uppercase enum. The Hub never infers one kind
from another.

---

## 2. Hub-side identifier binding (authoritative)

The governed product client compiles a manifest into a request and binds the
identifiers 1:1 (`packages/governed-product-client/src/client.ts`,
`compiler.ts`):

- `serviceIdentityId` = `manifest.hubRoute.routingIdentity`
- `productId` = `manifest.productId`
- `environment` = the environment the request is bound to; it must equal the
  endpoint environment (`ENVIRONMENT_MISMATCH` / `ENVIRONMENT_DENIED` otherwise).
- `tenantId` is supplied by the caller and must be approved for the originating
  identity (`TENANT_DENIED` otherwise).

`manifest.schema.json` enforces:

- `productId` matches `^[a-z0-9][a-z0-9-]{2,63}$` and is unique across FSTS.
- `hubRoute.routingIdentity` matches `^[a-z0-9][a-z0-9-]{2,63}$`.
- `supportedEnvironments` is a non-empty, unique subset of
  `["DEVELOPMENT", "PREVIEW", "PRODUCTION"]`.

### 2.1 Declared identities in this repository (verified)

| Manifest | `productId` | `routingIdentity` (`serviceIdentityId`) | Environments |
| --- | --- | --- | --- |
| `arma-system-360.manifest.json` | `arma-system-360` | `svc-arma-system-360` | PREVIEW, PRODUCTION |
| `lawshield.manifest.json` | `arma-law-shield` | `svc-lawshield-compliance-assurance` | PRODUCTION |
| `patches.manifest.json` | `patches` | `svc-patches-compliance-signals` | PRODUCTION |
| `qualivanta.manifest.json` | `qualivanta` | `svc-qualivanta-verification` | PREVIEW, PRODUCTION |
| `regivanta.manifest.json` | `regivanta` | `svc-regivanta-operations` | PREVIEW, PRODUCTION |
| `qualivanta-development.manifest.json` (synthetic) | `qualivanta-development` | `svc-qualivanta-development` | DEVELOPMENT |

The four production reference manifests deliberately **omit `DEVELOPMENT`**; the
synthetic QUALIVANTA identity is the only `DEVELOPMENT`-only identity and is not
a reference adapter.

---

## 3. Cross-system identifier conventions

| System | `tenantId` | Service identity | Product identity | Environment |
| --- | --- | --- | --- | --- |
| **ARMA API Hub** (authoritative) | opaque `tenantId` | `serviceIdentityId` (`svc-…`) | `productId` | `DEVELOPMENT\|PREVIEW\|PRODUCTION` |
| **Compliance Core** | `tenantId` (audit binding via `approvedOriginatingIdentities`) | Hub principal (`endpoint.serviceIdentityId`) + `originatingServiceIdentityId` | `productId` (audit) | `environment` must equal endpoint environment |
| **FSTS AI Hub** | `tenantId` (connector request) | `connectedSystemId` (connector request) — **name differs** | not carried | `environmentId` — **name differs** |
| **QUALIVANTA** | `tenantId` (requirement) | `svc-qualivanta-verification` / `svc-qualivanta-development` | `qualivanta` / `qualivanta-development` | `DEVELOPMENT` (QA runs) |
| **REGIVANTA** | `tenantId` (requirement) | `svc-regivanta-operations` | `regivanta` | `PREVIEW\|PRODUCTION` |

### 3.1 AI Hub field-name mapping (verified — owner confirmation required)

The AI Hub's `ApiHubOperationRequestSchema`
(`thefsts/fsts-ai-hub@ecec63b3 packages/contracts/src/connectors.ts`) uses
different field names for the same concepts:

| Hub concept | AI Hub connector field | Note |
| --- | --- | --- |
| `tenantId` | `tenantId` | same name; same opaque convention |
| — | `organizationId` | AI Hub carries an extra organization id |
| `serviceIdentityId` | `connectedSystemId` | **name differs** — mapping not confirmed |
| `productId` | (not carried) | AI Hub does not carry a product id on the connector |
| `environment` | `environmentId` | **name differs** — mapping not confirmed |
| `correlationId` | `correlationId` | same name |
| `idempotencyKey` | `idempotencyKey` | same name |

**Status:** the AI Hub connector's `environmentId` and `connectedSystemId` are
**not** confirmed to be the Hub's `environment` and `serviceIdentityId`. The
mapping is a formal-agreement item for the AI Hub PM
(`contractDiscrepancy.formalAgreementRequest` in
`contracts/ai-hub/ai-hub-connector-contract.json`). The Hub does not assume the
mapping.

### 3.1.1 AI Hub service-identity model (verified — `ecec63b3`)

The AI Hub's `packages/security/src/service-identity.ts` defines a
`ServiceIdentityRecord` that is conceptually compatible with the Hub's
credential lifecycle but uses different field names:

| AI Hub `ServiceIdentityRecord` field | Meaning | Hub analogue |
| --- | --- | --- |
| `keyId` | Identity key reference | `keyId` (opaque reference) |
| `secretDigest` | Hex-64 digest of the secret (never plaintext) | Hub stores only key refs; never key material |
| `scopes` | Granted scopes | Hub `hubScopes` / `deriveHubScope(action)` |
| `status` | `active \| suspended \| disabled` | Hub credential state `PENDING \| ACTIVE \| RETIRED \| REVOKED` |
| `expiresAt` | Optional epoch-ms expiry | Credential expiry / freshness |
| `allowedTenantIds` | Allowed tenants | Hub tenant binding (`TENANT_DENIED`) |
| `allowedConnectedSystemIds` | Allowed connected systems | Hub `serviceIdentityId` / `approvedOriginatingIdentities` |
| `allowedEnvironments` | Allowed environments | Hub `environment` enum |
| `createdAt` / `updatedAt` / `lastUsedAt` | Lifecycle timestamps | Credential lifecycle timestamps |

`verifyServiceIdentityAccess` denies unknown identity, key mismatch, invalid
digest, non-active status, expiry, and any tenant / connected-system /
environment / scope mismatch — a fail-closed check. `registerServiceIdentity`
rejects plaintext secrets and empty scopes; `rotateServiceIdentity` rejects
plaintext; `revokeServiceIdentity` sets status `disabled` (terminal until
re-registration). This confirms the AI Hub and the Hub share the same
digest-only, fail-closed identity philosophy; the field names are **not**
assumed to be a 1:1 mapping and remain an AI Hub PM confirmation item.

### 3.2 Compliance Core identifier binding

The Hub always authenticates to Core as `endpoint.serviceIdentityId` (the Hub
principal). The originating product's signed identity travels as audit metadata
(`CoreInvocationRequest.originatingServiceIdentityId`) and is validated against
`CoreServiceTransportConfig.approvedOriginatingIdentities: [{ serviceIdentityId,
tenantIds[] }]` — trusted configuration, never a caller assertion. An
unapproved identity is `AUTHENTICATION_FAILED`; an unapproved tenant is
`TENANT_DENIED` (both TERMINAL, before dispatch).

### 3.3 QUALIVANTA / REGIVANTA

Their `productId` and `routingIdentity` are declared in the reference manifests
above. Their internal tenant/organization identifier conventions are **not
observable** from this lane; the Hub treats `tenantId` as opaque and requires the
owning PM to confirm that the value the product sends is the value the Hub
approves.

---

## 4. Environment identifier conventions

- The Hub environment vocabulary is the closed enum
  `DEVELOPMENT | PREVIEW | PRODUCTION`.
- The **only approved development environment** is Convex ARMA / `arma-api-hub` /
  `merry-mockingbird-631` (`productionDeployed: false`). No separate hosted
  sandbox may be created or used.
- The canonical Core development deployment `dusty-kookabura-339` reports
  `NEVER_DEPLOYED`, so no live Hub → Core interoperability can be proven yet
  (`CORE-46-DEPLOYMENT`).
- A non-`DEVELOPMENT` endpoint must be HTTPS (`CORE_ENDPOINT_TLS_REQUIRED`);
  redirects are rejected (`REDIRECT_DENIED`).
- QA runs target `DEVELOPMENT` only and never `PRODUCTION`.

---

## 5. Reconciliation rules (fail closed)

1. `tenantId` is opaque — never parsed, never inferred from a product or service
   id.
2. `serviceIdentityId` and `productId` are lowercase hyphenated identifiers;
   `environment` is an uppercase enum. A value that does not match its shape is
   rejected, not normalised.
3. The Hub binds `serviceIdentityId` and `productId` 1:1 from the product
   manifest; a mismatch fails closed.
4. The request `environment` must equal the endpoint environment; a mismatch is
   `ENVIRONMENT_MISMATCH` / `ENVIRONMENT_DENIED`.
5. Where another system uses a different field name (AI Hub `environmentId`,
   `connectedSystemId`), the mapping is **not assumed** and must be confirmed by
   that system's PM before any live integration.

## 6. Blocked / unconfirmed

| Item | Owner | Status |
| --- | --- | --- |
| AI Hub `environmentId` ↔ Hub `environment` mapping | AI Hub PM | **UNCONFIRMED** |
| AI Hub `connectedSystemId` ↔ Hub `serviceIdentityId` mapping | AI Hub PM | **UNCONFIRMED** |
| Core `originatingServiceIdentityId` / `tenantId` audit acceptance | Compliance Core PM | **BLOCKED** (`CORE-46-AUTH-CONFIRM`) |
| QUALIVANTA / REGIVANTA internal tenant conventions | respective PM | **BLOCKED** (repo not accessible) |

This document invents no identifier value, no scope, and no authority that is not
already present in `arma-api-hub` or verified in `fsts-ai-hub`.
