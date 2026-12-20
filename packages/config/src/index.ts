// ARMA API Hub — configuration loading.
//
// Loads and validates environment configuration. Secrets are referenced by
// name only; this module never logs or returns secret values. Kill switches
// default to the fail-closed state.

import { z } from 'zod';

export const environmentSchema = z.enum(['development', 'preview', 'production']);
export type RuntimeEnvironment = z.infer<typeof environmentSchema>;

/**
 * Strict boolean flag. Unlike `z.coerce.boolean()` (which treats the string
 * `"false"` as truthy), this only accepts an explicit boolean or the exact
 * strings `true`/`false`/`1`/`0`. Anything else fails validation, so a
 * misconfigured flag cannot silently enable a capability.
 */
function booleanFlag(defaultValue: boolean) {
  return z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .optional()
    .transform((value) => {
      if (value === undefined) return defaultValue;
      if (typeof value === 'boolean') return value;
      return value === 'true' || value === '1';
    });
}

export const configSchema = z.object({
  API_HUB_ENV: environmentSchema.default('development'),
  API_HUB_API_PORT: z.coerce.number().int().positive().default(8080),
  API_HUB_CONSOLE_PORT: z.coerce.number().int().positive().default(3000),
  API_HUB_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  API_HUB_WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  API_HUB_LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  API_HUB_SIGNING_KEY_ID: z.string().min(1).default('local-dev-key-0001'),
  API_HUB_SIGNING_ALGORITHM: z
    .enum(['HMAC-SHA256', 'ED25519', 'ECDSA-P256-SHA256'])
    .default('HMAC-SHA256'),
  // Fail-closed defaults: outbound delivery is disabled unless explicitly enabled.
  API_HUB_OUTBOUND_DELIVERY_DISABLED: z.coerce.boolean().default(true),
  API_HUB_CONNECTOR_DELIVERY_DISABLED: z.coerce.boolean().default(true),

  // -------------------------------------------------------------------------
  // DEVELOPMENT governed boundary (Phase 8 final runtime readiness).
  //
  // DISABLED BY DEFAULT and DEVELOPMENT-ONLY. When enabled, the worker composes
  // the complete governed path (durable queue -> governed worker -> authenticated
  // internal routing gate -> trusted clock -> credential resolution ->
  // authenticated Compliance Core transport). Every endpoint and credential is
  // supplied explicitly at runtime; there is NO default URL and NO production
  // fallback. Missing configuration fails closed at startup. Secret values are
  // read from the environment only and are never logged or committed.
  // -------------------------------------------------------------------------
  API_HUB_DEV_BOUNDARY_ENABLED: booleanFlag(false),
  /** Authenticated Hub-internal routing gate (invokes internal governance gate). */
  API_HUB_DEV_ROUTING_GATE_URL: z.string().optional(),
  /** Authenticated Hub-internal durable queue endpoint. */
  API_HUB_DEV_QUEUE_URL: z.string().optional(),
  /**
   * Bearer token for the Hub-internal DURABLE QUEUE endpoints only (secret).
   * LEAST PRIVILEGE: this is NOT the routing-gate token. A compromised queue
   * token cannot call the routing gate, and it grants no administrative
   * authority anywhere else in the Hub.
   */
  API_HUB_DEV_QUEUE_AUTH_TOKEN: z.string().optional(),
  /**
   * Bearer token for the Hub-internal ROUTING GATE endpoint only (secret).
   * LEAST PRIVILEGE: this is NOT the queue token. A compromised gate token
   * cannot mutate queue state, and it grants no administrative authority.
   */
  API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN: z.string().optional(),
  /** Worker instance identity presented as the reservation lease owner. */
  API_HUB_DEV_QUEUE_LEASE_OWNER: z.string().optional(),
  /** Reservation lease duration in milliseconds (bounded server-side). */
  API_HUB_DEV_QUEUE_LEASE_MS: z.coerce.number().int().positive().default(60000),
  /** Tenant partition the worker reserves from (DEVELOPMENT synthetic tenant). */
  API_HUB_DEV_QUEUE_TENANT_ID: z.string().optional(),
  /** Environment partition the worker reserves from (must be DEVELOPMENT). */
  API_HUB_DEV_QUEUE_ENVIRONMENT: z.string().optional(),
  /** Compliance Core DEVELOPMENT boundary endpoint (no production fallback). */
  API_HUB_DEV_CORE_ENDPOINT: z.string().optional(),
  /** Service identity the Hub presents to the Compliance Core boundary. */
  API_HUB_DEV_CORE_SERVICE_IDENTITY: z.string().optional(),
  /** Credential reference the onboarding binds (key reference only). */
  API_HUB_DEV_CREDENTIAL_REFERENCE: z.string().optional(),
  /** Key id of the DEVELOPMENT credential (reference, not material). */
  API_HUB_DEV_CREDENTIAL_KEY_ID: z.string().optional(),
  /** Signing algorithm of the DEVELOPMENT credential. */
  API_HUB_DEV_CREDENTIAL_ALGORITHM: z.string().default('HMAC-SHA256'),
  /** Secret material for the DEVELOPMENT credential (secret; env only). */
  API_HUB_DEV_CREDENTIAL_SECRET: z.string().optional(),
  /** Per-request timeout for the DEVELOPMENT boundary HTTP calls. */
  API_HUB_DEV_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  /** Authenticated Hub-internal signed-receipt endpoint (optional). */
  API_HUB_DEV_RECEIPTS_URL: z.string().optional(),
  /**
   * Bearer token for the Hub-internal RECEIPTS endpoints only (secret).
   * LEAST PRIVILEGE: this is NOT the queue token and NOT the routing-gate
   * token. A compromised receipts token cannot mutate the queue or read
   * onboarding authority.
   */
  API_HUB_DEV_RECEIPTS_AUTH_TOKEN: z.string().optional(),
});

export type ApiHubConfig = z.infer<typeof configSchema>;

/** Parse configuration from an environment map. Throws on invalid input. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiHubConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    throw new Error(`CONFIG_INVALID: ${summary}`);
  }
  return parsed.data;
}

/** True when outbound delivery is permitted (fail-closed when disabled). */
export function isOutboundDeliveryEnabled(config: ApiHubConfig): boolean {
  return config.API_HUB_OUTBOUND_DELIVERY_DISABLED === false;
}

/**
 * True only when the DEVELOPMENT governed boundary is explicitly enabled in the
 * DEVELOPMENT environment. In any other environment this always returns false
 * (the boundary loader additionally refuses to start if the flag is set outside
 * DEVELOPMENT, so a misconfiguration fails closed rather than silently idling).
 */
export function isDevelopmentBoundaryEnabled(config: ApiHubConfig): boolean {
  return config.API_HUB_ENV === 'development' && config.API_HUB_DEV_BOUNDARY_ENABLED === true;
}
