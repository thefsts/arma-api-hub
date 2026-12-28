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
  /**
   * Independent outbox-driver cadence (ms). The outbox loop runs on its own
   * timer so outbox delivery never blocks or is blocked by dispatch (R1).
   */
  API_HUB_WORKER_OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  /**
   * Bounded per-tick jitter (ms). Each tick is scheduled at
   * `interval + floor(random() * jitterMs)`, so a fleet of workers never
   * synchronises on the same instant (R1). Bounded to 0..5000 ms.
   */
  API_HUB_WORKER_TICK_JITTER_MS: z.coerce.number().int().min(0).max(5000).default(250),
  /**
   * Stable per-instance worker identity. Defaults to `<hostname>:<pid>`
   * when unset; used to derive the lease-owner identity (R2).
   */
  API_HUB_WORKER_INSTANCE_ID: z.string().optional(),
  API_HUB_LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  API_HUB_SIGNING_KEY_ID: z.string().min(1).default('local-dev-key-0001'),
  API_HUB_SIGNING_ALGORITHM: z
    .enum(['HMAC-SHA256', 'ED25519', 'ECDSA-P256-SHA256'])
    .default('HMAC-SHA256'),
  // Fail-closed defaults: outbound delivery is disabled unless explicitly enabled.
  API_HUB_OUTBOUND_DELIVERY_DISABLED: booleanFlag(true),
  API_HUB_CONNECTOR_DELIVERY_DISABLED: booleanFlag(true),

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

  // -------------------------------------------------------------------------
  // Compliance Core INVOCATION CONTRACT (PM finding 2).
  //
  // The Hub must never ASSUME a Core path. The vendored Core service contract
  // declares a CONVEX_SERVICE_FUNCTION surface (its entrypoints are
  // `service.*` identifiers, not URLs), so there is NO default HTTP path and
  // `/v1/governed` is NOT assumed. An HTTP gateway surface is usable only when
  // the Core owner has explicitly confirmed it (`..._CONTRACT_CONFIRMED=true`)
  // AND every path is supplied. Until then the boundary fails closed and the
  // work is preserved as HELD.
  // -------------------------------------------------------------------------
  /** True ONLY when the Core owner has confirmed this invocation surface. */
  API_HUB_DEV_CORE_CONTRACT_CONFIRMED: booleanFlag(false),
  /** Surface the Core owner confirmed for this environment. */
  API_HUB_DEV_CORE_SURFACE: z
    .enum(['HTTP_GATEWAY', 'CONVEX_SERVICE_FUNCTION'])
    .default('HTTP_GATEWAY'),
  /** Environment the confirmed Core endpoint serves (defaults to API_HUB_ENV). */
  API_HUB_DEV_CORE_ENVIRONMENT: z.enum(['DEVELOPMENT', 'PREVIEW', 'PRODUCTION']).optional(),
  /** Core contract version the confirmed endpoint serves. */
  API_HUB_DEV_CORE_CONTRACT_VERSION: z.string().default('1.0.0'),
  /** Governed API version the confirmed endpoint serves. */
  API_HUB_DEV_CORE_API_VERSION: z.string().default('v1'),
  /** Explicit governed invocation path (no default; required for HTTP_GATEWAY). */
  API_HUB_DEV_CORE_INVOKE_PATH: z.string().optional(),
  /** Explicit health path (no default; required for HTTP_GATEWAY). */
  API_HUB_DEV_CORE_HEALTH_PATH: z.string().optional(),
  /** Explicit readiness path (no default; required for HTTP_GATEWAY). */
  API_HUB_DEV_CORE_READINESS_PATH: z.string().optional(),
  /** Directory holding the vendored Core service contract (trusted config). */
  API_HUB_DEV_CORE_CONTRACT_DIR: z.string().optional(),
  /** Expected issuer service identity of the signed Core receipt. */
  API_HUB_DEV_CORE_RECEIPT_ISSUER: z.string().optional(),
  /** Shared verification secret for the signed Core receipt (secret; env only). */
  API_HUB_DEV_CORE_RECEIPT_SECRET: z.string().optional(),
  /** Optional pinned key id for the Core receipt signing key. */
  API_HUB_DEV_CORE_RECEIPT_KEY_ID: z.string().optional(),
  /**
   * Approved originating service identities, as a JSON array of
   * `{ "serviceIdentityId": string, "tenantIds": string[] }`. Trusted
   * configuration: it authorizes which originating products/tenants this Hub
   * may relay to the Core. Omitted means single-identity mode (the envelope
   * identity must equal the Hub's own Core principal).
   */
  API_HUB_DEV_ORIGINATING_IDENTITIES: z.string().optional(),
  // -------------------------------------------------------------------------
  // Hub ACCEPTANCE RECEIPTS (PM finding 4).
  //
  // `/v1/dispatch` acknowledges an accepted request with a SIGNED receipt that
  // the governed product SDK verifies cryptographically (`verifySignedReceipt`).
  // That receipt is an ACCEPTANCE FOR PROCESSING acknowledgement issued by the
  // Hub — it is NOT a downstream execution receipt and NOT a compliance
  // verdict. The signing identity is the Hub's own service identity and the
  // secret is read from the environment only (never logged, never committed).
  // When no secret is configured the ingress fails closed BEFORE enqueueing:
  // the Hub never accepts work it cannot acknowledge.
  // -------------------------------------------------------------------------
  /** Issuing service identity of Hub acceptance receipts (`serviceIdSchema`). */
  API_HUB_RECEIPT_ISSUER: z.string().default('arma-api-hub'),
  /** Key id of the Hub acceptance-receipt signing key (`keyIdSchema`). */
  API_HUB_RECEIPT_KEY_ID: z.string().default('hub-acceptance-v1'),
  /** Shared HMAC secret for Hub acceptance receipts (secret; env only). */
  API_HUB_RECEIPT_SECRET: z.string().optional(),

  // -------------------------------------------------------------------------
  // Executable API runtime wiring (PM finding 1).
  //
  // `apps/api/src/server.ts` composes the REAL boundaries: the trusted
  // identity resolver, the durable dispatch enqueuer and the durable
  // operational sink. Every value is supplied explicitly; nothing is assumed
  // and nothing falls back to a production default.
  // -------------------------------------------------------------------------
  /**
   * Trusted governed service identities, as a JSON object mapping a service
   * identity id to its signing secret: `{ "<serviceIdentityId>": "<secret>" }`.
   * This is the ONLY source of the trusted-identity binding for `/v1/dispatch`
   * — the credential is looked up by the envelope's service identity, never by
   * a caller-supplied key id. Unset means no identity resolves (fail closed).
   */
  API_HUB_INGRESS_IDENTITY_SECRETS: z.string().optional(),
  /** Authenticated Hub-internal OPERATIONS endpoint (durable event sink). */
  API_HUB_DEV_OPERATIONS_URL: z.string().optional(),
  /**
   * Bearer token for the Hub-internal OPERATIONS endpoints only (secret).
   * LEAST PRIVILEGE: this is NOT the queue token, NOT the routing-gate token
   * and NOT the receipts token.
   */
  API_HUB_DEV_OPERATIONS_AUTH_TOKEN: z.string().optional(),
  /** Authenticated Hub-internal signed-receipt endpoint (optional). */
  API_HUB_DEV_RECEIPTS_URL: z.string().optional(),
  /**
   * Bearer token for the Hub-internal RECEIPTS endpoints only (secret).
   * LEAST PRIVILEGE: this is NOT the queue token and NOT the routing-gate
   * token. A compromised receipts token cannot mutate the queue or read
   * onboarding authority.
   */
  API_HUB_DEV_RECEIPTS_AUTH_TOKEN: z.string().optional(),

  // -------------------------------------------------------------------------
  // Durable operational outbox driver (Phase 9, Chat 3).
  //
  // DISABLED BY DEFAULT. When enabled the worker claims due operational exports
  // from the durable outbox, delivers them to the receiving system, records a
  // bounded attempt and records the signed acknowledgement. The driver reuses
  // the OPERATIONS endpoint + token (`API_HUB_DEV_OPERATIONS_URL` /
  // `API_HUB_DEV_OPERATIONS_AUTH_TOKEN`) — the outbox routes are part of the
  // `/operations/*` family and share its least-privilege bearer token.
  // -------------------------------------------------------------------------
  /** True only when the durable outbox delivery driver is explicitly enabled. */
  API_HUB_DEV_OUTBOX_ENABLED: booleanFlag(false),
  /** Service identity the outbox entries are scoped to. */
  API_HUB_DEV_OUTBOX_SERVICE_ID: z.string().optional(),
  /** Environment partition the driver claims from. */
  API_HUB_DEV_OUTBOX_ENVIRONMENT: z.enum(['DEVELOPMENT', 'PREVIEW', 'PRODUCTION']).optional(),
  /** Worker instance identity presented as the outbox lease owner. */
  API_HUB_DEV_OUTBOX_LEASE_OWNER: z.string().optional(),
  /** Outbox reservation lease duration in ms (bounded server-side). */
  API_HUB_DEV_OUTBOX_LEASE_MS: z.coerce.number().int().positive().default(30000),
  /** Max expected single-delivery latency (ms); the lease must cover tick + this (R2). */
  API_HUB_DEV_OUTBOX_MAX_DELIVERY_LATENCY_MS: z.coerce.number().int().positive().default(10000),
  /** Max outbox entries claimed per driver tick. */
  API_HUB_DEV_OUTBOX_BATCH_LIMIT: z.coerce.number().int().positive().default(10),
  /** Key id of the shared HMAC key that verifies acknowledgement signatures. */
  API_HUB_DEV_OUTBOX_ACK_KEY_ID: z.string().default('hub-outbox-ack-v1'),
  /** Shared HMAC key for acknowledgement signature verification (secret). */
  API_HUB_DEV_OUTBOX_ACK_SIGNING_KEY: z.string().optional(),
  /** Explicit receiving-system ingestion endpoint (no default; required to deliver). */
  API_HUB_DEV_OUTBOX_DELIVERY_ENDPOINT: z.string().optional(),
  /** Bearer token for the receiving-system ingestion endpoint (secret). */
  API_HUB_DEV_OUTBOX_DELIVERY_AUTH_TOKEN: z.string().optional(),
  /** Stable identity of the receiving system (e.g. REGIVANTA). */
  API_HUB_DEV_OUTBOX_TARGET_SYSTEM: z.string().default('REGIVANTA'),
  /**
   * Whether the receiver's durable idempotency on `idempotencyKey` has been
   * confirmed. Fail closed: false (the default) means an UNCERTAIN delivery is
   * NOT retried; it fails closed instead of risking a double-apply.
   */
  API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED: booleanFlag(false),

  // -------------------------------------------------------------------------
  // Outbound notification transport (Phase 9, Chat 3).
  //
  // DISABLED BY DEFAULT. Requires BOTH the explicit enable flag AND outbound
  // delivery to be permitted AND an explicit endpoint + credential. There is no
  // default provider URL and no fallback: a disabled transport sends nothing.
  // -------------------------------------------------------------------------
  API_HUB_DEV_NOTIFICATION_TRANSPORT_ENABLED: booleanFlag(false),
  /** Explicit provider send endpoint (no default). */
  API_HUB_DEV_NOTIFICATION_ENDPOINT: z.string().optional(),
  /** Provider credential for the send endpoint (secret; env only). */
  API_HUB_DEV_NOTIFICATION_AUTH_TOKEN: z.string().optional(),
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
