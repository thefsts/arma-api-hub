// ARMA API Hub — live DEVELOPMENT E2E suite (Chat 4).
//
// PREPARED ONLY. This suite is SKIPPED unless the owner has authorized the
// bounded test window. It is skipped by default so `pnpm test` never opens a
// network connection and never enqueues a real job.
//
// To execute (only after PM confirmation of deployment and owner authorization):
//
//   # Node 24 must be on PATH (sandbox: export PATH=/workspace/.node24/bin:$PATH)
//   pnpm build                       # build apps/worker/dist/main.js
//   # operator supplies the DEVELOPMENT configuration out-of-band (see
//   # docs/qa/LIVE-DEVELOPMENT-E2E-HARNESS.md), then:
//   API_HUB_ENV=development \
//   API_HUB_LIVE_E2E_AUTHORIZED=true \
//   API_HUB_DEV_BOUNDARY_ENABLED=false \
//   API_HUB_DEV_ROUTING_GATE_URL=... \
//   API_HUB_DEV_QUEUE_URL=... \
//   API_HUB_DEV_QUEUE_AUTH_TOKEN=... \
//   API_HUB_DEV_ROUTING_GATE_AUTH_TOKEN=... \
//   API_HUB_DEV_QUEUE_LEASE_OWNER=live-e2e-worker-a \
//   API_HUB_DEV_QUEUE_TENANT_ID=SYNTH-TENANT-E2E-01 \
//   API_HUB_DEV_QUEUE_ENVIRONMENT=DEVELOPMENT \
//   API_HUB_DEV_CORE_ENDPOINT=... \
//   API_HUB_DEV_CORE_SERVICE_IDENTITY=... \
//   API_HUB_DEV_CREDENTIAL_REFERENCE=... \
//   API_HUB_DEV_CREDENTIAL_KEY_ID=... \
//   API_HUB_DEV_CREDENTIAL_SECRET=... \
//   pnpm vitest run tests/certification/live-development-e2e.test.ts
//
// The suite never targets production, never uses customer data, and never
// contacts a real vendor.

import { describe, expect, it } from 'vitest';
import { loadLiveConfig } from './live/config.js';
import { executeLiveRun } from './live/runner.js';
import { defaultLiveDeps } from './live/deps.js';

const AUTHORIZED =
  process.env['API_HUB_LIVE_E2E_AUTHORIZED'] === 'true' &&
  (process.env['API_HUB_ENV'] ?? '').toLowerCase() === 'development';

describe.skipIf(!AUTHORIZED)('live DEVELOPMENT E2E (owner-authorized)', () => {
  it('runs the bounded live DEVELOPMENT test and writes redacted evidence', async () => {
    const config = loadLiveConfig();
    const summary = await executeLiveRun(config, defaultLiveDeps(), {
      commit: process.env['GITHUB_SHA'] ?? 'unknown',
    });

    // The summary is the certification report for the window. A FAIL here is
    // a blocking defect: the evidence path is in the summary for the record.
    expect(summary.status, `see ${summary.evidencePath}`).toBe('PASS');
    expect(summary.cases.some((c) => c.status === 'PASS')).toBe(true);
  }, 900_000);
});
