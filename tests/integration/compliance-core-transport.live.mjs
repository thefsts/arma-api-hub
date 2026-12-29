// ARMA API Hub — Compliance Core transport LIVE development integration harness
// (Batch 009 Addendum 020 · P2).
//
// PREPARED ONLY. This harness is skipped unless the live-development gate is
// explicitly enabled AND a real development service identity + credential
// reference are provisioned (owner decision, ADR-0005). It never runs in CI and
// never touches production.
//
// Enable (development only):
//   FSTS_CORE_LIVE_TEST=1 \
//   FSTS_CORE_LIVE_BASE_URL=https://dusty-kookabura-339.convex.cloud \
//   FSTS_CORE_LIVE_DEPLOYMENT=dusty-kookabura-339 \
//   FSTS_CORE_LIVE_SERVICE_IDENTITY=<approved dev service identity id> \
//   FSTS_CORE_LIVE_SECRET=<approved dev service identity secret> \
//   node --test tests/integration/compliance-core-transport.live.mjs
//
// The harness asserts the REAL Core contract end-to-end: a business-level
// rejection inside a Convex success is surfaced as a transport failure, and a
// genuine success carries a bounded service envelope. It does not assert any
// compliance verdict.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGovernedEnvelope,
  hashPayload,
} from '../../packages/compliance-core-client/src/index.ts';
import { createComplianceCoreTransport } from '../../packages/compliance-core-client/src/transport.ts';

const ENABLED = process.env.FSTS_CORE_LIVE_TEST === '1';
const BASE_URL = process.env.FSTS_CORE_LIVE_BASE_URL ?? '';
const DEPLOYMENT = process.env.FSTS_CORE_LIVE_DEPLOYMENT ?? '';
const SERVICE_IDENTITY = process.env.FSTS_CORE_LIVE_SERVICE_IDENTITY ?? '';
const SECRET = process.env.FSTS_CORE_LIVE_SECRET ?? '';

const gateReady =
  ENABLED && BASE_URL !== '' && DEPLOYMENT !== '' && SERVICE_IDENTITY !== '' && SECRET !== '';

test(
  'live: health maps the real Core health report',
  {
    skip: gateReady
      ? false
      : 'live-development gate not enabled / service identity not provisioned',
  },
  async () => {
    const transport = createComplianceCoreTransport({
      baseUrl: BASE_URL,
      deploymentName: DEPLOYMENT,
      serviceIdentityId: SERVICE_IDENTITY,
      environment: 'development',
      resolveSecret: async () => SECRET,
    });
    const health = await transport.health();
    assert.ok(['AVAILABLE', 'DEGRADED', 'UNAVAILABLE'].includes(health.status));
    assert.equal(health.killSwitchEngaged, false);
  },
);

test(
  'live: a governed call returns a bounded envelope or a bounded business failure',
  {
    skip: gateReady
      ? false
      : 'live-development gate not enabled / service identity not provisioned',
  },
  async () => {
    const payload = { note: 'synthetic-live-probe' };
    const signed = buildGovernedEnvelope({
      apiVersion: 'v1',
      tenantId: process.env.FSTS_CORE_LIVE_TENANT_ID ?? 'tenant-dev-probe',
      serviceIdentityId: SERVICE_IDENTITY,
      productId: process.env.FSTS_CORE_LIVE_PRODUCT_ID ?? 'product-dev-probe',
      environment: 'development',
      action: process.env.FSTS_CORE_LIVE_ACTION ?? 'observation.record',
      resourceType: 'observation',
      resourceId: 'LIVE-PROBE-1',
      timestamp: Date.now(),
      nonce: `nonce-live-${Date.now()}-0001`,
      requestId: `req-live-${Date.now()}`,
      correlationId: `corr-live-${Date.now()}`,
      idempotencyKey: `idem-live-${Date.now()}`,
      payload,
      secret: SECRET,
    });
    const transport = createComplianceCoreTransport({
      baseUrl: BASE_URL,
      deploymentName: DEPLOYMENT,
      serviceIdentityId: SERVICE_IDENTITY,
      environment: 'development',
      resolveSecret: async () => SECRET,
    });
    const result = await transport.forward(signed, JSON.stringify(payload));
    assert.equal(hashPayload(payload), signed.payloadHash);
    if (result.ok) {
      const body = JSON.parse(result.body);
      assert.equal(typeof body.operation, 'string');
      assert.equal(typeof body.replay, 'boolean');
    } else {
      // A business-level rejection is a bounded, machine-readable failure.
      assert.equal(typeof result.error.error, 'string');
      assert.equal(typeof result.retryable, 'boolean');
    }
  },
);
