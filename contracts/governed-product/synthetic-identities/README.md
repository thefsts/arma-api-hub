# Synthetic non-production testing identities

These manifests are **synthetic, DEVELOPMENT-only testing identities**. They exist
so a product can be exercised against a non-production Hub/Core without widening
any production manifest.

## Why this directory exists

The four authoritative reference manifests under
`contracts/governed-product/reference-adapters/` declare
`supportedEnvironments: ["PREVIEW", "PRODUCTION"]` and **deliberately omit
`DEVELOPMENT`**. That omission is a production-authorization boundary: a
reference adapter cannot be bound to a development environment.

Rather than relax those manifests (which would weaken production
authorization), a separate synthetic identity is declared here. It:

- is **not** a reference adapter and is **not** part of `REFERENCE_MANIFESTS`;
- declares `supportedEnvironments: ["DEVELOPMENT"]` only;
- binds its kill switch to `scope: "ENVIRONMENT"`, `scopeRef: "DEVELOPMENT"`;
- carries no secret material (credential reference only);
- never grants authority, never asserts a compliance state, and never activates
  a product.

## Contents

| File | Identity | Environment | Notes |
| --- | --- | --- | --- |
| `qualivanta-development.manifest.json` | `qualivanta-development` (`svc-qualivanta-development`) | `DEVELOPMENT` only | Scoped QUALIVANTA development testing identity. Same routable operation/scope set as the QUALIVANTA reference manifest, bound to development only. |

## Rules

1. The production reference manifests must keep omitting `DEVELOPMENT`. A test
   asserts this; if someone adds `DEVELOPMENT` to a reference manifest, the test
   fails.
2. A synthetic identity must validate against both
   `contracts/governed-product/manifest.schema.json` (JSON Schema) and
   `validateGovernedManifest` (runtime validator).
3. A synthetic identity must declare only routable operations and only known Hub
   scopes.
4. A synthetic identity is a **declaration of intent**, not an approval. Using it
   in a live environment still requires owner authorization and the receiving-side
   confirmations recorded in `docs/integration/PHASE9-CHAT2-DELIVERY-REPORT.md`.
