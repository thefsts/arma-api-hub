// ARMA API Hub — live DEVELOPMENT E2E harness: preflight (Chat 4).
//
// Preflight proves the environment is safe and correctly configured BEFORE the
// boundary is enabled and before any job is enqueued. It never enqueues a job
// and never enables the boundary. Every probe is injectable so the preflight
// logic is unit-tested without a network (`tests/certification/live-harness.test.ts`).

import type { LiveConfig } from './config.js';
import { SYNTHETIC } from './seed-plan.js';

export interface PreflightCheck {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
  /** A fatal check stops the run; a non-fatal check is recorded as a warning. */
  readonly fatal: boolean;
}

export interface PreflightProbes {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly nonce?: () => string;
}

const DEFAULT_TIMEOUT_MS = 5_000;

async function timedFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function syntheticGateBody(now: number, nonce: string): Record<string, unknown> {
  return {
    productId: SYNTHETIC.productId,
    tenantId: SYNTHETIC.tenantId,
    environment: SYNTHETIC.environment,
    hubRoutingIdentity: SYNTHETIC.hubRoutingIdentity,
    operation: SYNTHETIC.allowedOperation,
    scope: SYNTHETIC.allowedScope,
    contractVersion: SYNTHETIC.contractVersion,
    apiVersion: '1.1.0',
    now,
    nonce,
  };
}

async function probe(
  id: string,
  fatal: boolean,
  fn: () => Promise<{ ok: boolean; detail: string }>,
): Promise<PreflightCheck> {
  try {
    const result = await fn();
    return { id, ok: result.ok, detail: result.detail, fatal };
  } catch (error) {
    return {
      id,
      ok: false,
      detail: `probe threw: ${error instanceof Error ? error.message : 'unknown'}`,
      fatal,
    };
  }
}

/**
 * Run the preflight checks. Configuration-only checks run first and always
 * succeed (the loader already failed closed on a bad config). Network probes
 * are skipped when `network: false` (a dry-run preflight).
 */
export async function runPreflight(
  config: LiveConfig,
  options: PreflightProbes & { network?: boolean } = {},
): Promise<PreflightCheck[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const nonce =
    options.nonce ??
    (() => `live-e2e-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`);
  const timeoutMs = config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  const checks: PreflightCheck[] = [
    {
      id: 'config.environment',
      ok: config.environment === 'development',
      detail: `API_HUB_ENV=${config.environment}`,
      fatal: true,
    },
    {
      id: 'config.boundary-disabled',
      ok: config.boundaryEnabled === false,
      detail: config.boundaryEnabled
        ? 'API_HUB_DEV_BOUNDARY_ENABLED must be false during preflight; enable it only after preflight passes'
        : 'API_HUB_DEV_BOUNDARY_ENABLED=false (disabled, as required before enablement)',
      fatal: true,
    },
    {
      id: 'config.tokens-distinct',
      ok: config.queueAuthToken !== config.routingGateAuthToken,
      detail: 'queue token and routing-gate token are distinct',
      fatal: true,
    },
    {
      id: 'config.synthetic-tenant',
      ok: config.tenantId.startsWith('SYNTH-'),
      detail: `tenant=${config.tenantId}`,
      fatal: true,
    },
    {
      id: 'config.queue-environment',
      ok: config.queueEnvironment === 'DEVELOPMENT',
      detail: `API_HUB_DEV_QUEUE_ENVIRONMENT=${config.queueEnvironment}`,
      fatal: true,
    },
  ];

  if (options.network === false) {
    return checks;
  }

  // --- Queue boundary probes -------------------------------------------------

  checks.push(
    await probe('queue.authenticated', true, async () => {
      const response = await timedFetch(
        fetchImpl,
        `${config.queueUrl}/size`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.queueAuthToken}`,
          },
          body: JSON.stringify({
            tenantId: config.tenantId,
            environment: config.queueEnvironment,
          }),
        },
        timeoutMs,
      );
      return {
        ok: response.status === 200,
        detail: `POST /queue/size -> ${response.status}`,
      };
    }),
  );

  checks.push(
    await probe('queue.rejects-gate-token', true, async () => {
      const response = await timedFetch(
        fetchImpl,
        `${config.queueUrl}/size`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.routingGateAuthToken}`,
          },
          body: JSON.stringify({
            tenantId: config.tenantId,
            environment: config.queueEnvironment,
          }),
        },
        timeoutMs,
      );
      return {
        ok: response.status === 401,
        detail: `POST /queue/size with the routing-gate token -> ${response.status} (expected 401)`,
      };
    }),
  );

  // --- Routing gate probes ---------------------------------------------------

  checks.push(
    await probe('gate.rejects-no-auth', true, async () => {
      const response = await timedFetch(
        fetchImpl,
        `${config.routingGateUrl}/route`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(syntheticGateBody(now(), nonce())),
        },
        timeoutMs,
      );
      return {
        ok: response.status === 401,
        detail: `POST /internal/routing-gate/route with no token -> ${response.status} (expected 401)`,
      };
    }),
  );

  checks.push(
    await probe('gate.rejects-queue-token', true, async () => {
      const response = await timedFetch(
        fetchImpl,
        `${config.routingGateUrl}/route`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.queueAuthToken}`,
          },
          body: JSON.stringify(syntheticGateBody(now(), nonce())),
        },
        timeoutMs,
      );
      return {
        ok: response.status === 401,
        detail: `POST /internal/routing-gate/route with the queue token -> ${response.status} (expected 401)`,
      };
    }),
  );

  // This probe proves the synthetic seed exists: an ACTIVE DEVELOPMENT
  // onboarding, an ACTIVE credential version, and the gate's SERVICE
  // delegation. If it does not return allowed=true, seeding is incomplete.
  checks.push(
    await probe('gate.admits-synthetic', true, async () => {
      const response = await timedFetch(
        fetchImpl,
        `${config.routingGateUrl}/route`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.routingGateAuthToken}`,
          },
          body: JSON.stringify(syntheticGateBody(now(), nonce())),
        },
        timeoutMs,
      );
      if (response.status !== 200) {
        return {
          ok: false,
          detail: `POST /internal/routing-gate/route -> ${response.status} (expected 200 allowed)`,
        };
      }
      const body = (await response.json()) as Record<string, unknown>;
      if (body['allowed'] !== true) {
        return {
          ok: false,
          detail: `gate denied the synthetic request: code=${String(body['code'])} disposition=${String(body['disposition'])}`,
        };
      }
      return { ok: true, detail: 'gate admitted the synthetic request (seed verified)' };
    }),
  );

  // --- Compliance Core development boundary probe ---------------------------

  checks.push(
    await probe('core.health', true, async () => {
      const response = await timedFetch(
        fetchImpl,
        `${config.coreEndpoint}/health`,
        {
          method: 'GET',
          headers: { 'x-arma-service-identity': config.coreServiceIdentity },
        },
        timeoutMs,
      );
      if (!response.ok) {
        return { ok: false, detail: `GET /health -> ${response.status}` };
      }
      const body = (await response.json()) as Record<string, unknown>;
      const contractVersion = body['contractVersion'];
      const killSwitchEngaged = body['killSwitchEngaged'] === true;
      if (killSwitchEngaged) {
        return { ok: false, detail: 'Core DEVELOPMENT boundary reports killSwitchEngaged=true' };
      }
      if (contractVersion !== SYNTHETIC.contractVersion) {
        return {
          ok: false,
          detail: `Core contract version ${String(contractVersion)} != ${SYNTHETIC.contractVersion}`,
        };
      }
      return {
        ok: true,
        detail: `Core DEVELOPMENT boundary healthy, contract ${String(contractVersion)}`,
      };
    }),
  );

  return checks;
}

/** True when every fatal check passed. */
export function preflightPassed(checks: readonly PreflightCheck[]): boolean {
  return checks.every((c) => !c.fatal || c.ok);
}
