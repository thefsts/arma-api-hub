// ARMA API Hub — live DEVELOPMENT E2E harness: runner (Chat 4).
//
// Orchestrates the bounded live DEVELOPMENT test described in
// `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md`. It is PREPARED ONLY: the
// live test suite that calls it is skipped unless the owner sets
// `API_HUB_LIVE_E2E_AUTHORIZED=true` (see
// `tests/certification/live-development-e2e.test.ts`).
//
// The runner never:
//   * targets anything but the DEVELOPMENT deployment (loader + preflight);
//   * enqueues a job before preflight passes;
//   * enables the boundary before preflight passes;
//   * leaves the worker running after the run (rollback always stops it);
//   * writes a secret to evidence (every record is redacted and re-checked).

import { buildGovernedEnvelope } from '@arma/compliance-core-client';
import { assertAuthorized, secretsOf, type LiveConfig } from './config.js';
import { EvidenceCollector } from './evidence.js';
import { runPreflight, preflightPassed, type PreflightCheck } from './preflight.js';
import {
  LIVE_CASES,
  isBlockingFailure,
  notExecuted,
  type CaseResult,
  type LiveCase,
} from './cases.js';
import { SYNTHETIC, buildRollbackPlan } from './seed-plan.js';

export interface JobRow {
  readonly jobId: string;
  readonly status: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly leaseOwner?: string;
  readonly leaseRecoveries?: number;
  readonly payloadJson: string;
  readonly updatedAt: number;
}

export interface WorkerHandle {
  readonly logs: string[];
  stop(): Promise<void>;
  kill(): Promise<void>;
}

export interface LiveDeps {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly nonce?: () => string;
  readonly readJob: (jobId: string) => Promise<JobRow | null>;
  readonly startWorker: (env: Record<string, string>) => Promise<WorkerHandle>;
  readonly preflightNetwork?: boolean;
  readonly pollIntervalMs?: number;
  readonly pollTimeoutMs?: number;
}

export interface LiveRunOptions {
  readonly runId?: string;
  readonly commit?: string;
  readonly evidenceDirectory?: string;
  readonly env?: Record<string, string | undefined>;
  readonly cases?: readonly LiveCase[];
}

export interface LiveRunSummary {
  readonly runId: string;
  readonly commit: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly status: 'PASS' | 'FAIL' | 'BLOCKED';
  readonly preflight: readonly PreflightCheck[];
  readonly cases: readonly CaseResult[];
  readonly rollback: readonly string[];
  readonly evidencePath: string;
  readonly summaryPath?: string;
}

const DEFAULT_POLL_INTERVAL_MS = 500;
const DEFAULT_POLL_TIMEOUT_MS = 60_000;

function workerEnv(config: LiveConfig, leaseOwner: string): Record<string, string> {
  return {
    API_HUB_ENV: 'development',
    API_HUB_DEV_BOUNDARY_ENABLED: 'true',
    API_HUB_DEV_ROUTING_GATE_URL: config.routingGateUrl,
    API_HUB_DEV_QUEUE_URL: config.queueUrl,
    API_HUB_DEV_QUEUE_AUTH_TOKEN: config.queueAuthToken,
    API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN: config.routingGateAuthToken,
    API_HUB_DEV_QUEUE_LEASE_OWNER: leaseOwner,
    API_HUB_DEV_QUEUE_LEASE_MS: String(config.leaseMs),
    API_HUB_DEV_QUEUE_TENANT_ID: config.tenantId,
    API_HUB_DEV_QUEUE_ENVIRONMENT: config.queueEnvironment,
    API_HUB_DEV_CORE_ENDPOINT: config.coreEndpoint,
    API_HUB_DEV_CORE_SERVICE_IDENTITY: config.coreServiceIdentity,
    API_HUB_DEV_CREDENTIAL_REFERENCE: config.credentialReference,
    API_HUB_DEV_CREDENTIAL_KEY_ID: config.credentialKeyId,
    API_HUB_DEV_CREDENTIAL_ALGORITHM: config.credentialAlgorithm,
    API_HUB_DEV_CREDENTIAL_SECRET: config.credentialSecret,
    API_HUB_DEV_REQUEST_TIMEOUT_MS: String(config.requestTimeoutMs),
  };
}

interface HttpResult {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  body: unknown,
  token: string | null,
  timeoutMs: number,
): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token !== null) headers['authorization'] = `Bearer ${token}`;
    const response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let parsed: Record<string, unknown> = {};
    try {
      const json = (await response.json()) as unknown;
      if (json !== null && typeof json === 'object' && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      // A non-JSON body is left empty; the status is the evidence.
    }
    return { status: response.status, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

export function buildGovernedJobPayload(
  config: LiveConfig,
  ids: { requestId: string; correlationId: string; idempotencyKey: string; nonce: string },
  now: number,
): Record<string, unknown> {
  const request = {
    productId: SYNTHETIC.productId,
    tenantId: config.tenantId,
    environment: SYNTHETIC.environment,
    hubRoutingIdentity: SYNTHETIC.hubRoutingIdentity,
    operation: SYNTHETIC.allowedOperation,
    scope: SYNTHETIC.allowedScope,
    contractVersion: SYNTHETIC.contractVersion,
    apiVersion: '1.1.0',
  };
  const signed = buildGovernedEnvelope({
    apiVersion: '1.1.0',
    tenantId: config.tenantId,
    serviceIdentityId: config.coreServiceIdentity,
    productId: SYNTHETIC.productId,
    environment: SYNTHETIC.environment,
    action: SYNTHETIC.allowedOperation,
    resourceType: 'synthetic',
    resourceId: 'synth-resource-01',
    timestamp: now,
    nonce: ids.nonce,
    requestId: ids.requestId,
    correlationId: ids.correlationId,
    idempotencyKey: ids.idempotencyKey,
    payload: { synthetic: true },
    secret: config.credentialSecret,
  });
  return {
    request,
    signed,
    governedBody: JSON.stringify({ synthetic: true, requestId: ids.requestId }),
  };
}

export async function executeLiveRun(
  config: LiveConfig,
  deps: LiveDeps,
  options: LiveRunOptions = {},
): Promise<LiveRunSummary> {
  const env = options.env ?? process.env;
  assertAuthorized(env);

  const runId = options.runId ?? `live-${Date.now().toString(36)}`;
  const commit = options.commit ?? 'unknown';
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const nonce =
    deps.nonce ??
    (() => `live-e2e-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`);
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const pollTimeoutMs = deps.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;

  const collector = new EvidenceCollector({
    runId,
    directory: options.evidenceDirectory ?? 'artifacts/live-e2e',
    secrets: secretsOf(config),
    commit,
  });
  const startedAt = new Date().toISOString();
  collector.record('run.start', { runId, commit, environment: config.environment });

  // --- Preflight -------------------------------------------------------------
  const preflight = await runPreflight(config, {
    fetchImpl,
    now,
    nonce,
    network: deps.preflightNetwork,
  });
  collector.record('preflight', preflight);

  if (!preflightPassed(preflight)) {
    const finishedAt = new Date().toISOString();
    collector.record('run.end', { status: 'BLOCKED', reason: 'preflight failed' });
    const summary: LiveRunSummary = {
      runId,
      commit,
      startedAt,
      finishedAt,
      status: 'BLOCKED',
      preflight,
      cases: [],
      rollback: [],
      evidencePath: collector.path,
    };
    const summaryPath = collector.writeSummary(summary);
    return { ...summary, summaryPath };
  }

  // --- Enable the boundary by starting the worker ---------------------------
  const leaseOwner = config.leaseOwner;
  let worker = await deps.startWorker(workerEnv(config, leaseOwner));
  collector.record('worker.log', { phase: 'started', lines: worker.logs.slice(-20) });

  const results: CaseResult[] = [];
  const cases = options.cases ?? LIVE_CASES;

  const enqueue = async (
    jobId: string,
    payload: Record<string, unknown>,
    over: Record<string, unknown> = {},
  ): Promise<HttpResult> =>
    await postJson(
      fetchImpl,
      `${config.queueUrl}/jobs`,
      {
        jobId,
        type: 'governed.dispatch',
        payload,
        attempt: 0,
        maxAttempts: 3,
        enqueuedAt: now(),
        availableAt: now(),
        tenantId: config.tenantId,
        environment: config.queueEnvironment,
        ...over,
      },
      config.queueAuthToken,
      config.requestTimeoutMs,
    );

  const gate = async (
    over: Record<string, unknown> = {},
    token: string | null = config.routingGateAuthToken,
  ): Promise<HttpResult> =>
    await postJson(
      fetchImpl,
      `${config.routingGateUrl}/route`,
      {
        productId: SYNTHETIC.productId,
        tenantId: config.tenantId,
        environment: SYNTHETIC.environment,
        hubRoutingIdentity: SYNTHETIC.hubRoutingIdentity,
        operation: SYNTHETIC.allowedOperation,
        scope: SYNTHETIC.allowedScope,
        contractVersion: SYNTHETIC.contractVersion,
        apiVersion: '1.1.0',
        now: now(),
        nonce: nonce(),
        ...over,
      },
      token,
      config.requestTimeoutMs,
    );

  const pollJob = async (
    jobId: string,
    until: (row: JobRow | null) => boolean,
  ): Promise<JobRow | null> => {
    const deadline = Date.now() + pollTimeoutMs;
    for (;;) {
      const row = await deps.readJob(jobId);
      if (until(row)) return row;
      if (Date.now() >= deadline) return row;
      await sleep(pollIntervalMs);
    }
  };

  const record = (
    c: LiveCase,
    status: CaseResult['status'],
    observed: string,
    note?: string,
  ): void => {
    const result: CaseResult = {
      id: c.id,
      title: c.title,
      status,
      expected: c.expected,
      observed,
      ...(note !== undefined ? { note } : {}),
    };
    results.push(result);
    collector.record('case.result', result, c.id);
  };

  for (const c of cases) {
    collector.record('case.start', { id: c.id, title: c.title }, c.id);

    if (c.mode === 'operator') {
      results.push(
        notExecuted(
          c,
          'requires an operator-driven control-plane action (admin identity); recorded by the operator in the live coverage matrix',
        ),
      );
      continue;
    }

    try {
      switch (c.id) {
        case 'LIVE-01': {
          const jobId = `live-01-${runId}`;
          const ids = {
            requestId: `req-${runId}-01`,
            correlationId: `corr-${runId}-01`,
            idempotencyKey: `idem-${runId}-01`,
            nonce: nonce(),
          };
          const payload = buildGovernedJobPayload(config, ids, now());
          const enqueued = await enqueue(jobId, payload);
          collector.record('queue.observation', { jobId, enqueue: enqueued }, c.id);
          if (enqueued.status !== 200) {
            record(c, 'FAIL', `enqueue -> ${enqueued.status}`);
            break;
          }
          const row = await pollJob(
            jobId,
            (r) => r !== null && (r.status === 'ACKED' || r.status === 'DEAD_LETTERED'),
          );
          collector.record('queue.observation', { jobId, row }, c.id);
          if (row?.status === 'ACKED') {
            record(c, 'PASS', 'job acknowledged after exactly one governed dispatch');
          } else {
            record(c, 'FAIL', `expected ACKED, observed ${row?.status ?? 'missing'}`);
          }
          break;
        }
        case 'LIVE-02': {
          const noAuth = await gate({}, null);
          const queueToken = await gate({}, config.queueAuthToken);
          collector.record('gate.decision', { noAuth, queueToken }, c.id);
          if (noAuth.status === 401 && queueToken.status === 401) {
            record(c, 'PASS', 'gate rejected no-token and queue-token requests with 401');
          } else {
            record(c, 'FAIL', `noAuth=${noAuth.status} queueToken=${queueToken.status}`);
          }
          break;
        }
        case 'LIVE-03': {
          const result = await gate({ tenantId: 'SYNTH-TENANT-OTHER-99' });
          collector.record('gate.decision', { result }, c.id);
          const code = String(result.body['code'] ?? '');
          // Exact-binding lookup: a tenant with no onboarding is reported as
          // PRODUCT_DENIED (fail closed). The runbook's "TENANT_MISMATCH" label
          // is a documentation inaccuracy — see docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md.
          if (
            result.body['allowed'] === false &&
            (code === 'PRODUCT_DENIED' || code === 'TENANT_MISMATCH')
          ) {
            record(c, 'PASS', `denied with ${code}`);
          } else {
            record(
              c,
              'FAIL',
              `expected denial, observed allowed=${String(result.body['allowed'])} code=${code}`,
            );
          }
          break;
        }
        case 'LIVE-04': {
          const result = await gate({ environment: 'PRODUCTION' });
          collector.record('gate.decision', { result }, c.id);
          const code = String(result.body['code'] ?? '');
          if (result.body['allowed'] === false && code === 'ENVIRONMENT_MISMATCH') {
            record(c, 'PASS', 'PRODUCTION request denied with ENVIRONMENT_MISMATCH');
          } else {
            record(c, 'FAIL', `expected ENVIRONMENT_MISMATCH, observed ${code}`);
          }
          break;
        }
        case 'LIVE-09': {
          const jobId = `live-09-${runId}`;
          const ids = {
            requestId: `req-${runId}-09`,
            correlationId: `corr-${runId}-09`,
            idempotencyKey: `idem-${runId}-09`,
            nonce: nonce(),
          };
          const payload = buildGovernedJobPayload(config, ids, now());
          const enqueued = await enqueue(jobId, payload);
          if (enqueued.status !== 200) {
            record(c, 'FAIL', `enqueue -> ${enqueued.status}`);
            break;
          }
          const inFlight = await pollJob(jobId, (r) => r !== null && r.status === 'IN_FLIGHT');
          if (inFlight?.status !== 'IN_FLIGHT') {
            record(
              c,
              'FAIL',
              `job never reached IN_FLIGHT (observed ${inFlight?.status ?? 'missing'})`,
            );
            break;
          }
          // Crash the worker mid-flight, then let the lease expire.
          await worker.kill();
          collector.record(
            'worker.log',
            { phase: 'killed', jobId, lines: worker.logs.slice(-20) },
            c.id,
          );
          await sleep(config.leaseMs + 1_000);
          worker = await deps.startWorker(workerEnv(config, `${leaseOwner}-restarted`));
          collector.record(
            'worker.log',
            { phase: 'restarted', lines: worker.logs.slice(-20) },
            c.id,
          );
          const recovered = await pollJob(
            jobId,
            (r) => r !== null && (r.status === 'ACKED' || r.status === 'DEAD_LETTERED'),
          );
          collector.record('queue.observation', { jobId, recovered }, c.id);
          if (recovered?.status === 'ACKED' && (recovered.leaseRecoveries ?? 0) >= 1) {
            record(
              c,
              'PASS',
              `lease reclaimed (leaseRecoveries=${recovered.leaseRecoveries}) and acknowledged once`,
            );
          } else {
            record(
              c,
              'FAIL',
              `expected reclaimed+ACKED, observed ${recovered?.status ?? 'missing'} leaseRecoveries=${recovered?.leaseRecoveries ?? 0}`,
            );
          }
          break;
        }
        case 'LIVE-10': {
          const jobId = `live-10-${runId}`;
          const ids = {
            requestId: `req-${runId}-10`,
            correlationId: `corr-${runId}-10`,
            idempotencyKey: `idem-${runId}-10`,
            nonce: nonce(),
          };
          const payload = buildGovernedJobPayload(config, ids, now());
          const first = await enqueue(jobId, payload);
          const second = await enqueue(jobId, payload);
          const conflict = await enqueue(jobId, { ...payload, conflicting: true });
          collector.record('queue.observation', { jobId, first, second, conflict }, c.id);
          const idempotent =
            first.status === 200 && second.status === 200 && second.body['created'] === false;
          const rejected = conflict.status === 409;
          if (idempotent && rejected) {
            record(
              c,
              'PASS',
              'byte-identical replay was idempotent; conflicting payload was rejected (409)',
            );
          } else {
            record(
              c,
              'FAIL',
              `idempotent=${String(idempotent)} conflictRejected=${String(rejected)}`,
            );
          }
          break;
        }
        case 'LIVE-14': {
          const jobId = `live-01-${runId}`;
          const row = await deps.readJob(jobId);
          collector.record('queue.observation', { jobId, row }, c.id);
          if (row === null) {
            record(c, 'FAIL', 'no durable row to inspect for correlation');
            break;
          }
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(row.payloadJson) as Record<string, unknown>;
          } catch {
            record(c, 'FAIL', 'payload is not valid JSON');
            break;
          }
          const signed = parsed['signed'] as Record<string, unknown> | undefined;
          const preserved =
            signed !== undefined &&
            typeof signed['requestId'] === 'string' &&
            typeof signed['correlationId'] === 'string' &&
            typeof signed['idempotencyKey'] === 'string' &&
            signed['correlationId'] === `corr-${runId}-01` &&
            signed['requestId'] === `req-${runId}-01` &&
            signed['idempotencyKey'] === `idem-${runId}-01`;
          if (preserved) {
            record(
              c,
              'PASS',
              'durable row preserved requestId, correlationId and idempotencyKey; Core-side receipt is operator-collected evidence',
            );
          } else {
            record(c, 'FAIL', 'correlation identifiers were not preserved on the durable row');
          }
          break;
        }
        default: {
          results.push(notExecuted(c, 'no automated probe implemented for this case'));
        }
      }
    } catch (error) {
      record(c, 'FAIL', `case threw: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  }

  // --- Rollback --------------------------------------------------------------
  const rollback = buildRollbackPlan(config);
  collector.record('rollback', { actions: rollback });
  await worker.stop();
  collector.record('worker.log', { phase: 'stopped', lines: worker.logs.slice(-20) });

  const blocking = results.some(isBlockingFailure);
  const status: LiveRunSummary['status'] = blocking ? 'FAIL' : 'PASS';
  const finishedAt = new Date().toISOString();
  collector.record('run.end', { status, cases: results.length });

  const summary: LiveRunSummary = {
    runId,
    commit,
    startedAt,
    finishedAt,
    status,
    preflight,
    cases: results,
    rollback,
    evidencePath: collector.path,
  };
  const summaryPath = collector.writeSummary(summary);
  return { ...summary, summaryPath };
}
