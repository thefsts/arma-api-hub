// ARMA API Hub — live DEVELOPMENT E2E harness: unit tests (Chat 4).
//
// These tests exercise the harness's PURE logic — configuration validation,
// preflight, redaction, the seed plan, the case table, the authorization guard,
// and a full run against injected fakes. No network, no Convex deployment, no
// worker process. They are what makes the harness trustworthy before the owner
// authorizes a live window.

import { describe, expect, it } from 'vitest';
import {
  APPROVED_DEVELOPMENT_HOST,
  LiveConfigError,
  assertAuthorized,
  loadLiveConfig,
  secretsOf,
  type EnvRecord,
} from './live/config.js';
import { REDACTED, containsSecret, redactText, redactValue } from './live/redact.js';
import { EvidenceCollector } from './live/evidence.js';
import { preflightPassed, runPreflight } from './live/preflight.js';
import { LIVE_CASES, isBlockingFailure, notExecuted } from './live/cases.js';
import {
  LIFECYCLE_PATH,
  SYNTHETIC,
  buildCleanupPlan,
  buildRollbackPlan,
  buildSeedPlan,
} from './live/seed-plan.js';
import { executeLiveRun, type JobRow, type LiveDeps } from './live/runner.js';

// ---------------------------------------------------------------------------
// Synthetic environment (DEVELOPMENT only, obviously-fake values)
// ---------------------------------------------------------------------------

const QUEUE_TOKEN = 'synthetic-live-queue-token-0001';
const GATE_TOKEN = 'synthetic-live-gate-token-0002';
const CRED_SECRET = 'synthetic-live-credential-secret-0003';

function validEnv(over: EnvRecord = {}): EnvRecord {
  return {
    API_HUB_ENV: 'development',
    API_HUB_DEV_BOUNDARY_ENABLED: 'false',
    API_HUB_DEV_ROUTING_GATE_URL: `https://${APPROVED_DEVELOPMENT_HOST}/internal/routing-gate`,
    API_HUB_DEV_QUEUE_URL: `https://${APPROVED_DEVELOPMENT_HOST}/queue`,
    API_HUB_DEV_QUEUE_AUTH_TOKEN: QUEUE_TOKEN,
    API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN: GATE_TOKEN,
    API_HUB_DEV_QUEUE_LEASE_OWNER: 'live-e2e-worker-a',
    API_HUB_DEV_QUEUE_LEASE_MS: '60000',
    API_HUB_DEV_QUEUE_TENANT_ID: 'SYNTH-TENANT-E2E-01',
    API_HUB_DEV_QUEUE_ENVIRONMENT: 'DEVELOPMENT',
    API_HUB_DEV_CORE_ENDPOINT: 'https://core-dev.example.test',
    API_HUB_DEV_CORE_SERVICE_IDENTITY: 'svc-synth-e2e',
    API_HUB_DEV_CREDENTIAL_REFERENCE: 'key-synth-e2e-01',
    API_HUB_DEV_CREDENTIAL_KEY_ID: 'key-synth-e2e-01',
    API_HUB_DEV_CREDENTIAL_ALGORITHM: 'HMAC-SHA256',
    API_HUB_DEV_CREDENTIAL_SECRET: CRED_SECRET,
    API_HUB_DEV_REQUEST_TIMEOUT_MS: '5000',
    ...over,
  };
}

function expectConfigError(env: EnvRecord, code: string): void {
  try {
    loadLiveConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(LiveConfigError);
    expect((error as LiveConfigError).code).toBe(code);
    return;
  }
  throw new Error(`expected LiveConfigError ${code}`);
}

// ---------------------------------------------------------------------------
// Configuration (fail closed)
// ---------------------------------------------------------------------------

describe('live harness: configuration fails closed', () => {
  it('loads a valid DEVELOPMENT configuration', () => {
    const config = loadLiveConfig(validEnv());
    expect(config.environment).toBe('development');
    expect(config.tenantId).toBe('SYNTH-TENANT-E2E-01');
    expect(config.leaseMs).toBe(60_000);
    expect(config.boundaryEnabled).toBe(false);
  });

  it('refuses a non-development environment', () => {
    expectConfigError(validEnv({ API_HUB_ENV: 'production' }), 'ENVIRONMENT_NOT_DEVELOPMENT');
    expectConfigError(validEnv({ API_HUB_ENV: '' }), 'ENVIRONMENT_NOT_DEVELOPMENT');
  });

  it('refuses a production-looking Core endpoint', () => {
    expectConfigError(
      validEnv({ API_HUB_DEV_CORE_ENDPOINT: 'https://core.production.example.test' }),
      'PRODUCTION_ENDPOINT_REFUSED',
    );
  });

  it('refuses an unapproved Convex deployment for the queue or gate', () => {
    expectConfigError(
      validEnv({ API_HUB_DEV_QUEUE_URL: 'https://some-other-deployment.convex.cloud/queue' }),
      'CONFIG_INVALID',
    );
    expectConfigError(
      validEnv({
        API_HUB_DEV_ROUTING_GATE_URL:
          'https://some-other-deployment.convex.cloud/internal/routing-gate',
      }),
      'CONFIG_INVALID',
    );
  });

  it('refuses a shared token for the queue and the routing gate', () => {
    expectConfigError(
      validEnv({ API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN: QUEUE_TOKEN }),
      'TOKEN_NOT_DISTINCT',
    );
  });

  it('refuses a non-synthetic tenant', () => {
    expectConfigError(
      validEnv({ API_HUB_DEV_QUEUE_TENANT_ID: 'REAL-TENANT-01' }),
      'NON_SYNTHETIC_TENANT',
    );
  });

  it('refuses a missing required variable', () => {
    expectConfigError(validEnv({ API_HUB_DEV_CREDENTIAL_SECRET: undefined }), 'CONFIG_MISSING');
    expectConfigError(validEnv({ API_HUB_DEV_QUEUE_AUTH_TOKEN: '   ' }), 'CONFIG_MISSING');
  });

  it('refuses a non-boolean boundary flag and an out-of-range lease', () => {
    expectConfigError(validEnv({ API_HUB_DEV_BOUNDARY_ENABLED: 'yes' }), 'CONFIG_INVALID');
    expectConfigError(validEnv({ API_HUB_DEV_QUEUE_LEASE_MS: '0' }), 'CONFIG_INVALID');
  });

  it('refuses a queue environment other than DEVELOPMENT', () => {
    expectConfigError(validEnv({ API_HUB_DEV_QUEUE_ENVIRONMENT: 'PRODUCTION' }), 'CONFIG_INVALID');
  });

  it('exposes only the three secret values for redaction', () => {
    const secrets = secretsOf(loadLiveConfig(validEnv()));
    expect(secrets).toEqual([QUEUE_TOKEN, GATE_TOKEN, CRED_SECRET]);
  });
});

// ---------------------------------------------------------------------------
// Authorization gate
// ---------------------------------------------------------------------------

describe('live harness: owner authorization gate', () => {
  it('refuses to execute without the explicit authorization flag', () => {
    expect(() => assertAuthorized({ API_HUB_ENV: 'development' })).toThrow(LiveConfigError);
    expect(() => assertAuthorized({ API_HUB_ENV: 'development' })).toThrow(/NOT_AUTHORIZED/);
  });

  it('refuses to execute in a non-development environment even with the flag', () => {
    expect(() =>
      assertAuthorized({ API_HUB_ENV: 'production', API_HUB_LIVE_E2E_AUTHORIZED: 'true' }),
    ).toThrow(/ENVIRONMENT_NOT_DEVELOPMENT/);
  });

  it('allows execution only with both the flag and DEVELOPMENT', () => {
    expect(() =>
      assertAuthorized({ API_HUB_ENV: 'development', API_HUB_LIVE_E2E_AUTHORIZED: 'true' }),
    ).not.toThrow();
  });

  it('executeLiveRun throws before touching any dependency when unauthorized', async () => {
    const deps: LiveDeps = {
      readJob: async () => null,
      startWorker: async () => {
        throw new Error('must not start a worker when unauthorized');
      },
    };
    await expect(
      executeLiveRun(loadLiveConfig(validEnv()), deps, { env: { API_HUB_ENV: 'development' } }),
    ).rejects.toThrow(/NOT_AUTHORIZED/);
  });
});

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

describe('live harness: secret redaction', () => {
  const secrets = [QUEUE_TOKEN, GATE_TOKEN, CRED_SECRET];

  it('replaces every known secret value', () => {
    const text = `token=${QUEUE_TOKEN} gate=${GATE_TOKEN} secret=${CRED_SECRET}`;
    const out = redactText(text, secrets);
    expect(out).not.toContain(QUEUE_TOKEN);
    expect(out).not.toContain(GATE_TOKEN);
    expect(out).not.toContain(CRED_SECRET);
    expect(out).toContain(REDACTED);
  });

  it('scrubs bearer tokens even when the value is unknown', () => {
    expect(redactText('authorization: Bearer abc.def-123', [])).toBe(
      `authorization: Bearer ${REDACTED}`,
    );
  });

  it('redacts secret-named fields and nested strings', () => {
    const out = redactValue(
      { authorization: 'x', nested: { apiToken: 'y', note: `see ${QUEUE_TOKEN}` } },
      secrets,
    ) as { authorization: string; nested: { apiToken: string; note: string } };
    expect(out.authorization).toBe(REDACTED);
    expect(out.nested.apiToken).toBe(REDACTED);
    expect(out.nested.note).not.toContain(QUEUE_TOKEN);
  });

  it('detects a surviving secret', () => {
    expect(containsSecret(`oops ${CRED_SECRET}`, secrets)).toBe(true);
    expect(containsSecret('clean', secrets)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Evidence collector
// ---------------------------------------------------------------------------

describe('live harness: evidence collector', () => {
  it('writes redacted JSONL and a summary', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'arma-live-evidence-'));
    try {
      const collector = new EvidenceCollector({
        runId: 'run-test',
        directory: dir,
        secrets: [QUEUE_TOKEN],
        commit: 'abc123',
      });
      collector.record('run.start', { token: QUEUE_TOKEN, note: `bearer ${QUEUE_TOKEN}` });
      collector.record('case.result', { id: 'LIVE-01', status: 'PASS' }, 'LIVE-01');
      const summaryPath = collector.writeSummary({ status: 'PASS', token: QUEUE_TOKEN });

      const jsonl = readFileSync(collector.path, 'utf8');
      expect(jsonl).not.toContain(QUEUE_TOKEN);
      expect(jsonl).toContain('LIVE-01');
      const summary = readFileSync(summaryPath, 'utf8');
      expect(summary).not.toContain(QUEUE_TOKEN);
      expect(summary).toContain('PASS');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Preflight
// ---------------------------------------------------------------------------

function fakeFetch(overrides: {
  sizeWithQueueToken?: number;
  sizeWithGateToken?: number;
  gateNoAuth?: number;
  gateWithQueueToken?: number;
  gateAllowed?: boolean;
  gateCode?: string;
  health?: Record<string, unknown>;
}): typeof fetch {
  const config = loadLiveConfig(validEnv());
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const auth = headers['authorization'] ?? '';
    const json = (body: unknown, status = 200): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });

    if (url.endsWith('/queue/size')) {
      if (auth === `Bearer ${config.queueAuthToken}`) {
        return json({ size: 0 }, overrides.sizeWithQueueToken ?? 200);
      }
      return json({ error: 'UNAUTHORIZED' }, overrides.sizeWithGateToken ?? 401);
    }
    if (url.endsWith('/route')) {
      if (auth === '') return json({ error: 'UNAUTHORIZED' }, overrides.gateNoAuth ?? 401);
      if (auth === `Bearer ${config.queueAuthToken}`) {
        return json({ error: 'UNAUTHORIZED' }, overrides.gateWithQueueToken ?? 401);
      }
      if (overrides.gateAllowed === false) {
        return json({
          allowed: false,
          code: overrides.gateCode ?? 'PRODUCT_DENIED',
          disposition: 'TERMINAL',
        });
      }
      return json({ allowed: true, route: { productId: 'p' } });
    }
    if (url.endsWith('/health')) {
      return json(
        overrides.health ?? {
          status: 'AVAILABLE',
          killSwitchEngaged: false,
          contractVersion: '1.0.0',
        },
      );
    }
    return json({ error: 'NOT_FOUND' }, 404);
  };
  return impl as unknown as typeof fetch;
}

describe('live harness: preflight', () => {
  it('passes all checks against a correctly configured boundary', async () => {
    const config = loadLiveConfig(validEnv());
    const checks = await runPreflight(config, { fetchImpl: fakeFetch({}) });
    expect(preflightPassed(checks)).toBe(true);
    expect(checks.every((c) => c.ok)).toBe(true);
  });

  it('fails when the boundary is already enabled during preflight', async () => {
    const config = loadLiveConfig(validEnv({ API_HUB_DEV_BOUNDARY_ENABLED: 'true' }));
    const checks = await runPreflight(config, { network: false });
    expect(preflightPassed(checks)).toBe(false);
    expect(checks.find((c) => c.id === 'config.boundary-disabled')?.ok).toBe(false);
  });

  it('fails when the queue accepts the routing-gate token (token separation broken)', async () => {
    const config = loadLiveConfig(validEnv());
    const checks = await runPreflight(config, {
      fetchImpl: fakeFetch({ sizeWithGateToken: 200 }),
    });
    expect(preflightPassed(checks)).toBe(false);
    expect(checks.find((c) => c.id === 'queue.rejects-gate-token')?.ok).toBe(false);
  });

  it('fails when the gate denies the synthetic request (seed incomplete)', async () => {
    const config = loadLiveConfig(validEnv());
    const checks = await runPreflight(config, {
      fetchImpl: fakeFetch({ gateAllowed: false, gateCode: 'GATE_UNAUTHORIZED' }),
    });
    expect(preflightPassed(checks)).toBe(false);
    const check = checks.find((c) => c.id === 'gate.admits-synthetic');
    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain('GATE_UNAUTHORIZED');
  });

  it('fails when the Core boundary is unhealthy or reports a different contract version', async () => {
    const config = loadLiveConfig(validEnv());
    const unhealthy = await runPreflight(config, {
      fetchImpl: fakeFetch({
        health: { status: 'UNAVAILABLE', killSwitchEngaged: true, contractVersion: '1.0.0' },
      }),
    });
    expect(preflightPassed(unhealthy)).toBe(false);
    const wrongVersion = await runPreflight(config, {
      fetchImpl: fakeFetch({
        health: { status: 'AVAILABLE', killSwitchEngaged: false, contractVersion: '2.0.0' },
      }),
    });
    expect(preflightPassed(wrongVersion)).toBe(false);
  });

  it('runs configuration-only checks in a dry-run preflight', async () => {
    const config = loadLiveConfig(validEnv());
    const checks = await runPreflight(config, { network: false });
    expect(checks.map((c) => c.id)).toEqual([
      'config.environment',
      'config.boundary-disabled',
      'config.tokens-distinct',
      'config.synthetic-tenant',
      'config.queue-environment',
    ]);
    expect(preflightPassed(checks)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Seed plan
// ---------------------------------------------------------------------------

describe('live harness: synthetic seed plan', () => {
  const config = loadLiveConfig(validEnv());
  const plan = buildSeedPlan(config, 'synth-gate-service');

  it('seeds a DEVELOPMENT onboarding with the synthetic tenant only', () => {
    const register = plan.find((s) => s.id === 'seed.onboarding-register');
    expect(register).toBeDefined();
    expect(register?.args['environment']).toBe('DEVELOPMENT');
    expect(register?.args['tenantId']).toBe(SYNTHETIC.tenantId);
    expect(register?.args['credentialReference']).toBe(config.credentialReference);
  });

  it('walks the onboarding through the full lifecycle to ACTIVE', () => {
    const transitions = plan
      .filter((s) => s.target === 'productOnboardings:advanceState')
      .map((s) => s.args['to']);
    expect(transitions).toEqual([...LIFECYCLE_PATH]);
    expect(transitions[transitions.length - 1]).toBe('ACTIVE');
  });

  it('binds the gate SERVICE delegation and the admin binding', () => {
    const delegation = plan.find((s) => s.id === 'seed.gate-delegation');
    expect(delegation?.args['principalType']).toBe('SERVICE');
    expect(delegation?.args['principalId']).toBe('synth-gate-service');
    expect(delegation?.args['environments']).toEqual(['DEVELOPMENT']);
    const admin = plan.find((s) => s.id === 'seed.admin-binding');
    expect(admin?.args['roles']).toEqual(['admin']);
  });

  it('creates and activates the synthetic credential version without a secret', () => {
    const create = plan.find((s) => s.id === 'seed.credential-create');
    const activate = plan.find((s) => s.id === 'seed.credential-activate');
    expect(create?.args['keyId']).toBe(config.credentialReference);
    expect(JSON.stringify(create?.args)).not.toContain(CRED_SECRET);
    expect(activate?.args['version']).toBe(1);
  });

  it('never references a PRODUCTION onboarding or a real vendor endpoint', () => {
    // Only the mutation arguments and targets are the executable contract; the
    // human-readable note may mention PRODUCTION in order to forbid it.
    const executable = JSON.stringify(plan.map((s) => ({ target: s.target, args: s.args })));
    expect(executable).not.toContain('PRODUCTION');
    expect(executable).not.toContain('http://');
    expect(executable).not.toContain('https://');
    for (const step of plan) {
      expect(step.args['environment'] ?? 'DEVELOPMENT').toBe('DEVELOPMENT');
    }
  });

  it('builds a cleanup plan that revokes the credential and suspends the onboarding', () => {
    const cleanup = buildCleanupPlan(config);
    expect(cleanup.map((s) => s.id)).toEqual([
      'cleanup.credential-revoke',
      'cleanup.onboarding-suspend',
    ]);
    expect(cleanup[0]?.args['reason']).toBe('synthetic-e2e-cleanup');
  });

  it('builds a rollback plan that disables the boundary first and revokes last', () => {
    const rollback = buildRollbackPlan(config);
    expect(rollback[0]).toContain('API_HUB_DEV_BOUNDARY_ENABLED=false');
    expect(rollback.some((s) => s.includes('CONTROL_PLANE'))).toBe(true);
    expect(rollback.some((s) => s.includes('Revoke'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Case table
// ---------------------------------------------------------------------------

describe('live harness: coverage case table', () => {
  it('defines exactly the 15 runbook cases', () => {
    expect(LIVE_CASES).toHaveLength(15);
    expect(LIVE_CASES.map((c) => c.id)).toEqual(
      Array.from({ length: 15 }, (_, i) => `LIVE-${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('marks the fault-injection case as needing fault injection', () => {
    const ambiguous = LIVE_CASES.find((c) => c.id === 'LIVE-12');
    expect(ambiguous?.needsFaultInjection).toBe(true);
  });

  it('a not-executed case is never PASS and a failure is blocking', () => {
    const c = LIVE_CASES[0]!;
    const result = notExecuted(c, 'no probe');
    expect(result.status).toBe('NOT EXECUTED');
    expect(isBlockingFailure(result)).toBe(false);
    expect(isBlockingFailure({ ...result, status: 'FAIL' })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Full run against injected fakes
// ---------------------------------------------------------------------------

describe('live harness: full run against injected fakes', () => {
  it('executes the automated cases, records operator cases as NOT EXECUTED, and redacts evidence', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'arma-live-run-'));

    const config = loadLiveConfig(validEnv());
    const store = new Map<string, Record<string, unknown>>();
    let workerKilled = false;

    const fetchImpl = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const auth = headers['authorization'] ?? '';
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      const json = (payload: unknown, status = 200): Response =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { 'content-type': 'application/json' },
        });

      if (url.endsWith('/queue/size')) {
        return auth === `Bearer ${config.queueAuthToken}`
          ? json({ size: 0 })
          : json({ error: 'UNAUTHORIZED' }, 401);
      }
      if (url.endsWith('/route')) {
        if (auth === '' || auth === `Bearer ${config.queueAuthToken}`) {
          return json({ error: 'UNAUTHORIZED' }, 401);
        }
        if (body['environment'] === 'PRODUCTION') {
          return json({ allowed: false, code: 'ENVIRONMENT_MISMATCH', disposition: 'TERMINAL' });
        }
        if (body['tenantId'] !== config.tenantId) {
          return json({ allowed: false, code: 'PRODUCT_DENIED', disposition: 'TERMINAL' });
        }
        return json({ allowed: true, route: { productId: 'p' } });
      }
      if (url.endsWith('/queue/jobs')) {
        const jobId = String(body['jobId']);
        const existing = store.get(jobId);
        if (existing !== undefined) {
          if (JSON.stringify(existing) !== JSON.stringify(body['payload'])) {
            return json({ error: 'ENQUEUE_REJECTED' }, 409);
          }
          return json({ jobId, created: false, status: 'READY' });
        }
        store.set(jobId, body['payload'] as Record<string, unknown>);
        return json({ jobId, created: true, status: 'READY' });
      }
      if (url.endsWith('/health')) {
        return json({ status: 'AVAILABLE', killSwitchEngaged: false, contractVersion: '1.0.0' });
      }
      return json({ error: 'NOT_FOUND' }, 404);
    }) as unknown as typeof fetch;

    const deps: LiveDeps = {
      fetchImpl,
      sleep: async () => undefined,
      now: () => 1_700_000_000_000,
      readJob: async (jobId): Promise<JobRow | null> => {
        const payload = store.get(jobId);
        if (payload === undefined) return null;
        if (jobId.startsWith('live-09') && !workerKilled) {
          return {
            jobId,
            status: 'IN_FLIGHT',
            attempt: 0,
            maxAttempts: 3,
            leaseOwner: 'live-e2e-worker-a',
            leaseRecoveries: 0,
            payloadJson: JSON.stringify(payload),
            updatedAt: 1_700_000_000_000,
          };
        }
        return {
          jobId,
          status: 'ACKED',
          attempt: 0,
          maxAttempts: 3,
          leaseOwner: 'live-e2e-worker-a',
          leaseRecoveries: jobId.startsWith('live-09') ? 1 : 0,
          payloadJson: JSON.stringify(payload),
          updatedAt: 1_700_000_000_000,
        };
      },
      startWorker: async () => ({
        logs: ['worker.started queue=durable-http'],
        stop: async () => undefined,
        kill: async () => {
          workerKilled = true;
        },
      }),
    };

    try {
      const summary = await executeLiveRun(config, deps, {
        runId: 'run-fake',
        commit: 'deadbeef',
        evidenceDirectory: dir,
        env: { API_HUB_ENV: 'development', API_HUB_LIVE_E2E_AUTHORIZED: 'true' },
      });

      expect(summary.status).toBe('PASS');
      const byId = new Map(summary.cases.map((c) => [c.id, c]));
      expect(byId.get('LIVE-01')?.status).toBe('PASS');
      expect(byId.get('LIVE-02')?.status).toBe('PASS');
      expect(byId.get('LIVE-03')?.status).toBe('PASS');
      expect(byId.get('LIVE-04')?.status).toBe('PASS');
      expect(byId.get('LIVE-09')?.status).toBe('PASS');
      expect(byId.get('LIVE-10')?.status).toBe('PASS');
      expect(byId.get('LIVE-14')?.status).toBe('PASS');
      // Operator-driven cases are never reported as PASS.
      expect(byId.get('LIVE-05')?.status).toBe('NOT EXECUTED');
      expect(byId.get('LIVE-08')?.status).toBe('NOT EXECUTED');
      expect(byId.get('LIVE-15')?.status).toBe('NOT EXECUTED');
      // The rollback plan is always recorded.
      expect(summary.rollback.length).toBeGreaterThan(0);

      const evidence = readFileSync(summary.evidencePath, 'utf8');
      expect(evidence).not.toContain(QUEUE_TOKEN);
      expect(evidence).not.toContain(GATE_TOKEN);
      expect(evidence).not.toContain(CRED_SECRET);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stops as BLOCKED without enqueuing when preflight fails', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'arma-live-blocked-'));
    const config = loadLiveConfig(validEnv());
    let enqueued = false;

    const fetchImpl = (async (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.endsWith('/queue/jobs')) enqueued = true;
      return new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), { status: 401 });
    }) as unknown as typeof fetch;

    const deps: LiveDeps = {
      fetchImpl,
      readJob: async () => null,
      startWorker: async () => {
        throw new Error('must not start a worker when preflight fails');
      },
    };

    try {
      const summary = await executeLiveRun(config, deps, {
        runId: 'run-blocked',
        commit: 'deadbeef',
        evidenceDirectory: dir,
        env: { API_HUB_ENV: 'development', API_HUB_LIVE_E2E_AUTHORIZED: 'true' },
      });
      expect(summary.status).toBe('BLOCKED');
      expect(summary.cases).toHaveLength(0);
      expect(enqueued).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
