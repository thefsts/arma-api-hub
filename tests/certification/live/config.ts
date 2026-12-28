// ARMA API Hub — live DEVELOPMENT E2E harness: configuration (Chat 4).
//
// PREPARED ONLY. Nothing in this directory opens a network connection unless
// the harness is invoked explicitly with owner authorization
// (`API_HUB_LIVE_E2E_AUTHORIZED=true`) and `API_HUB_ENV=development`.
//
// The loader mirrors the worker's own fail-closed configuration contract
// (`apps/worker/src/boundary.ts` `loadGovernedBoundary` / `loadGovernedQueue`)
// so the harness refuses to run against anything the worker would refuse to
// run against. It adds the certification-only guards:
//
//   * DEVELOPMENT only — a non-development environment fails closed;
//   * no production endpoint — a production-looking host fails closed;
//   * synthetic tenant only — the tenant must carry the `SYNTH-` prefix;
//   * two distinct bearer tokens — a shared token fails closed;
//   * explicit owner authorization — the harness will not execute without it.
//
// All values are read from the runtime environment and are never written into
// the repository. Secrets are referenced by name only in errors and evidence.

export type LiveConfigErrorCode =
  | 'CONFIG_MISSING'
  | 'CONFIG_INVALID'
  | 'ENVIRONMENT_NOT_DEVELOPMENT'
  | 'PRODUCTION_ENDPOINT_REFUSED'
  | 'NON_SYNTHETIC_TENANT'
  | 'TOKEN_NOT_DISTINCT'
  | 'NOT_AUTHORIZED';

export class LiveConfigError extends Error {
  constructor(
    readonly code: LiveConfigErrorCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'LiveConfigError';
  }
}

export type EnvRecord = Record<string, string | undefined>;

export interface LiveConfig {
  readonly environment: 'development';
  readonly boundaryEnabled: boolean;
  readonly routingGateUrl: string;
  readonly queueUrl: string;
  readonly queueAuthToken: string;
  readonly routingGateAuthToken: string;
  readonly leaseOwner: string;
  readonly leaseMs: number;
  readonly tenantId: string;
  readonly queueEnvironment: string;
  readonly coreEndpoint: string;
  readonly coreServiceIdentity: string;
  readonly credentialReference: string;
  readonly credentialKeyId: string;
  readonly credentialAlgorithm: string;
  readonly credentialSecret: string;
  readonly requestTimeoutMs: number;
}

/** Approved non-production Convex deployment (PM directive: no new sandbox). */
export const APPROVED_DEVELOPMENT_DEPLOYMENT = 'merry-mockingbird-631';
export const APPROVED_DEVELOPMENT_HOST = `${APPROVED_DEVELOPMENT_DEPLOYMENT}.convex.cloud`;
export const SYNTHETIC_TENANT_PREFIX = 'SYNTH-';

/** Names of the secret variables. Used for redaction and never logged. */
export const SECRET_ENV_NAMES = [
  'API_HUB_DEV_QUEUE_AUTH_TOKEN',
  'API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN',
  'API_HUB_DEV_CREDENTIAL_SECRET',
  'ARMA_QUEUE_AUTH_TOKEN',
  'ARMA_ROUTING_GATE_AUTH_TOKEN',
] as const;

const LEASE_MS_MIN = 1_000;
const LEASE_MS_MAX = 600_000;
const TIMEOUT_MS_MIN = 100;
const TIMEOUT_MS_MAX = 60_000;
const MIN_TOKEN_LENGTH = 16;

function required(env: EnvRecord, name: string): string {
  const value = env[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new LiveConfigError('CONFIG_MISSING', `${name} is required for the live E2E harness`);
  }
  return value;
}

function optionalInt(
  env: EnvRecord,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new LiveConfigError(
      'CONFIG_INVALID',
      `${name} must be an integer in [${min}, ${max}] (got ${raw})`,
    );
  }
  return parsed;
}

function parseUrl(env: EnvRecord, name: string): URL {
  const raw = required(env, name);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new LiveConfigError('CONFIG_INVALID', `${name} must be an absolute URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new LiveConfigError('CONFIG_INVALID', `${name} must use http(s)`);
  }
  return parsed;
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * Refuse a production-looking host. This is a guard, not a substitute for the
 * owner supplying the right URL: it catches the common accident of pointing a
 * development run at a production endpoint.
 */
function assertNotProductionHost(url: URL, name: string): void {
  const host = url.hostname.toLowerCase();
  if (isLoopback(host)) return;
  if (host.includes('prod') || host.includes('production')) {
    throw new LiveConfigError(
      'PRODUCTION_ENDPOINT_REFUSED',
      `${name} host looks like a production endpoint; the live harness is DEVELOPMENT only`,
    );
  }
}

/**
 * The Hub control-plane endpoints must be the approved DEVELOPMENT deployment
 * (or a loopback address for a local run). A different Convex deployment is
 * refused so the harness cannot drift onto unapproved infrastructure.
 */
function assertApprovedDeploymentHost(url: URL, name: string): void {
  const host = url.hostname.toLowerCase();
  if (isLoopback(host)) return;
  if (host === APPROVED_DEVELOPMENT_HOST) return;
  throw new LiveConfigError(
    'CONFIG_INVALID',
    `${name} must target the approved DEVELOPMENT deployment (${APPROVED_DEVELOPMENT_HOST}) or loopback`,
  );
}

export function loadLiveConfig(env: EnvRecord = process.env): LiveConfig {
  const environment = (env['API_HUB_ENV'] ?? '').trim().toLowerCase();
  if (environment !== 'development') {
    throw new LiveConfigError(
      'ENVIRONMENT_NOT_DEVELOPMENT',
      `API_HUB_ENV must be 'development' (got '${environment || '<unset>'}')`,
    );
  }

  const boundaryRaw = (env['API_HUB_DEV_BOUNDARY_ENABLED'] ?? '').trim().toLowerCase();
  if (boundaryRaw !== 'true' && boundaryRaw !== 'false') {
    throw new LiveConfigError(
      'CONFIG_INVALID',
      'API_HUB_DEV_BOUNDARY_ENABLED must be an explicit true/false',
    );
  }
  const boundaryEnabled = boundaryRaw === 'true';

  const routingGateUrl = parseUrl(env, 'API_HUB_DEV_ROUTING_GATE_URL');
  const queueUrl = parseUrl(env, 'API_HUB_DEV_QUEUE_URL');
  const coreEndpoint = parseUrl(env, 'API_HUB_DEV_CORE_ENDPOINT');

  assertApprovedDeploymentHost(routingGateUrl, 'API_HUB_DEV_ROUTING_GATE_URL');
  assertApprovedDeploymentHost(queueUrl, 'API_HUB_DEV_QUEUE_URL');
  assertNotProductionHost(coreEndpoint, 'API_HUB_DEV_CORE_ENDPOINT');

  const queueAuthToken = required(env, 'API_HUB_DEV_QUEUE_AUTH_TOKEN');
  const routingGateAuthToken = required(env, 'API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN');
  if (queueAuthToken === routingGateAuthToken) {
    throw new LiveConfigError(
      'TOKEN_NOT_DISTINCT',
      'the queue token and the routing-gate token must be different values (least privilege)',
    );
  }
  if (queueAuthToken.length < MIN_TOKEN_LENGTH || routingGateAuthToken.length < MIN_TOKEN_LENGTH) {
    throw new LiveConfigError(
      'CONFIG_INVALID',
      `bearer tokens must be at least ${MIN_TOKEN_LENGTH} characters`,
    );
  }

  const tenantId = required(env, 'API_HUB_DEV_QUEUE_TENANT_ID');
  if (!tenantId.startsWith(SYNTHETIC_TENANT_PREFIX)) {
    throw new LiveConfigError(
      'NON_SYNTHETIC_TENANT',
      `the live harness uses a synthetic tenant only (prefix ${SYNTHETIC_TENANT_PREFIX})`,
    );
  }

  const queueEnvironment = required(env, 'API_HUB_DEV_QUEUE_ENVIRONMENT');
  if (queueEnvironment !== 'DEVELOPMENT') {
    throw new LiveConfigError(
      'CONFIG_INVALID',
      `API_HUB_DEV_QUEUE_ENVIRONMENT must be DEVELOPMENT (got '${queueEnvironment}')`,
    );
  }

  const credentialSecret = required(env, 'API_HUB_DEV_CREDENTIAL_SECRET');

  return {
    environment: 'development',
    boundaryEnabled,
    routingGateUrl: routingGateUrl.toString().replace(/\/+$/, ''),
    queueUrl: queueUrl.toString().replace(/\/+$/, ''),
    queueAuthToken,
    routingGateAuthToken,
    leaseOwner: required(env, 'API_HUB_DEV_QUEUE_LEASE_OWNER'),
    leaseMs: optionalInt(env, 'API_HUB_DEV_QUEUE_LEASE_MS', 60_000, LEASE_MS_MIN, LEASE_MS_MAX),
    tenantId,
    queueEnvironment,
    coreEndpoint: coreEndpoint.toString().replace(/\/+$/, ''),
    coreServiceIdentity: required(env, 'API_HUB_DEV_CORE_SERVICE_IDENTITY'),
    credentialReference: required(env, 'API_HUB_DEV_CREDENTIAL_REFERENCE'),
    credentialKeyId: required(env, 'API_HUB_DEV_CREDENTIAL_KEY_ID'),
    credentialAlgorithm: (env['API_HUB_DEV_CREDENTIAL_ALGORITHM'] ?? 'HMAC-SHA256').trim(),
    credentialSecret,
    requestTimeoutMs: optionalInt(
      env,
      'API_HUB_DEV_REQUEST_TIMEOUT_MS',
      5_000,
      TIMEOUT_MS_MIN,
      TIMEOUT_MS_MAX,
    ),
  };
}

/**
 * Owner authorization gate. The harness refuses to execute a live case unless
 * the owner has explicitly authorized the bounded test window.
 */
export function assertAuthorized(env: EnvRecord = process.env): void {
  if ((env['API_HUB_ENV'] ?? '').trim().toLowerCase() !== 'development') {
    throw new LiveConfigError('ENVIRONMENT_NOT_DEVELOPMENT', 'live execution is DEVELOPMENT only');
  }
  if ((env['API_HUB_LIVE_E2E_AUTHORIZED'] ?? '').trim().toLowerCase() !== 'true') {
    throw new LiveConfigError(
      'NOT_AUTHORIZED',
      'set API_HUB_LIVE_E2E_AUTHORIZED=true only after the owner authorizes the test window',
    );
  }
}

/** The secret values that must be redacted from any evidence. */
export function secretsOf(config: LiveConfig): string[] {
  return [config.queueAuthToken, config.routingGateAuthToken, config.credentialSecret].filter(
    (s) => typeof s === 'string' && s.length > 0,
  );
}
