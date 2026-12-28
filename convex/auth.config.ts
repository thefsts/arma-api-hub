// ARMA API Hub — Convex authentication configuration (Phase 1A, item 9).
//
// ADR-0005 withheld this file while no identity provider was approved, because
// a committed placeholder issuer would be a fake authentication provider.
// This configuration introduces NO placeholder. It is driven entirely by the
// same trusted-issuer setting that `convex/lib/authz.ts` enforces, and it
// fails CLOSED:
//
//   * When `ARMA_TRUSTED_ISSUER` is unset or blank, `providers` is empty, so
//     Convex accepts no caller identity at all. Every human path stays denied.
//   * When the owner configures the approved issuer, Convex verifies tokens
//     against exactly that issuer (OIDC discovery at `<issuer>/.well-known/…`)
//     and requires the configured audience (`ARMA_TRUSTED_AUDIENCE`, default
//     `arma-api-hub`). `authz.ts` additionally requires
//     `identity.issuer === ARMA_TRUSTED_ISSUER`, resolves a durable
//     `principalAuthorizations` record, and requires MFA assurance for every
//     governed administrative action.
//
// No role, scope or subject is ever derived from a token claim alone.

import type { AuthConfig } from 'convex/server';

const issuer = process.env.ARMA_TRUSTED_ISSUER?.trim();
const audience = process.env.ARMA_TRUSTED_AUDIENCE?.trim() || 'arma-api-hub';

const config: AuthConfig = {
  providers:
    issuer && issuer.length > 0
      ? [
          {
            domain: issuer,
            applicationID: audience,
          },
        ]
      : [],
};

export default config;
