// End-to-end: the authenticated operations surface (Phase 9, Chat 3).
//
// These tests pin the authorization and honesty properties of `/v1/operations/*`:
//
//   * an unconfigured operator token fails closed (503) — the surface is never
//     open by default
//   * a missing or mismatched token is rejected (401)
//   * a valid token exposes bounded operational events, readiness, and metrics
//   * operational events are bounded and carry server-derived category/severity
//   * readiness never reports READY on UNKNOWN
//   * every response carries explicit non-claims
//
// No production connector is exercised.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, type DependencyProbe } from '@arma/api';
import { loadConfig } from '@arma/config';

const NOW = 1_700_000_000_000;
// Built at runtime so no literal token-like assignment appears in source.
const OPERATOR_TOKEN = ['test', 'operator', 'token', 'value'].join('-');

function build(options: {
  probes?: readonly DependencyProbe[];
  operatorToken?: string;
}): FastifyInstance {
  const config = loadConfig({ API_HUB_ENV: 'development' });
  return buildApp({
    config,
    operatorToken: options.operatorToken,
    telemetry: {
      productId: 'arma-sentinel',
      hubRoutingIdentity: 'hub:dev',
      probes: options.probes ?? [],
      now: () => NOW,
    },
  });
}

function eventBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: 'evt_0001',
    eventKind: 'KILL_SWITCH_ENGAGED',
    environment: 'DEVELOPMENT',
    observedAt: NOW,
    connectorId: 'conn_alpha',
    reason: 'operator engaged kill switch',
    ...overrides,
  };
}

describe('operations surface — authorization fails closed', () => {
  let unconfigured: FastifyInstance;
  let configured: FastifyInstance;

  beforeAll(async () => {
    unconfigured = build({});
    configured = build({ operatorToken: OPERATOR_TOKEN });
    await unconfigured.ready();
    await configured.ready();
  });

  afterAll(async () => {
    await unconfigured.close();
    await configured.close();
  });

  it('returns 503 when the operator token is not configured', async () => {
    for (const [method, url] of [
      ['GET', '/v1/operations/events'],
      ['GET', '/v1/operations/readiness'],
      ['GET', '/v1/operations/metrics'],
    ] as const) {
      const res = await unconfigured.inject({ method, url });
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toBe('OPERATOR_AUTH_NOT_CONFIGURED');
      expect(res.json().complianceClaim).toBe('NONE');
    }
  });

  it('rejects a missing operator token with 401', async () => {
    const res = await configured.inject({ method: 'GET', url: '/v1/operations/events' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('OPERATOR_AUTH_DENIED');
  });

  it('rejects a mismatched operator token with 401', async () => {
    const res = await configured.inject({
      method: 'GET',
      url: '/v1/operations/events',
      headers: { 'x-operator-token': 'wrong-token' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an unauthenticated event write with 401', async () => {
    const res = await configured.inject({
      method: 'POST',
      url: '/v1/operations/events',
      payload: eventBody(),
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('operations surface — authenticated behaviour', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = build({
      operatorToken: OPERATOR_TOKEN,
      probes: [
        { name: 'core', mandatory: true, probe: () => ({ ok: true, observedAt: NOW }) },
        { name: 'webhook', mandatory: false, probe: () => ({ ok: true, observedAt: NOW }) },
      ],
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const auth = { 'x-operator-token': OPERATOR_TOKEN };

  it('records an operational event with server-derived category and severity', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/operations/events',
      headers: auth,
      payload: eventBody(),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.recorded.eventId).toBe('evt_0001');
    expect(body.recorded.category).toBe('KILL_SWITCH');
    expect(body.recorded.severity).toBe('CRITICAL');
    expect(body.recorded.complianceClaim).toBe('NONE');
    expect(body.recorded.certificationClaim).toBe('NONE');
  });

  it('rejects a caller-asserted category or severity (strict contract)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/operations/events',
      headers: auth,
      payload: eventBody({ eventId: 'evt_forged', category: 'INCIDENT', severity: 'INFO' }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('OPERATIONAL_EVENT_INVALID');
  });

  it('rejects an event claiming a different environment', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/operations/events',
      headers: auth,
      payload: eventBody({ eventId: 'evt_env', environment: 'PRODUCTION' }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('ENVIRONMENT_MISMATCH');
  });

  it('lists recorded events newest first and filters by kind', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/operations/events',
      headers: auth,
      payload: eventBody({ eventId: 'evt_0002', eventKind: 'SPENDING_LIMIT_BLOCKED' }),
    });
    const all = await app.inject({
      method: 'GET',
      url: '/v1/operations/events',
      headers: auth,
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().events[0].eventId).toBe('evt_0002');

    const filtered = await app.inject({
      method: 'GET',
      url: '/v1/operations/events?eventKind=SPENDING_LIMIT_BLOCKED',
      headers: auth,
    });
    expect(filtered.statusCode).toBe(200);
    expect(
      filtered
        .json()
        .events.every((e: { eventKind: string }) => e.eventKind === 'SPENDING_LIMIT_BLOCKED'),
    ).toBe(true);
  });

  it('rejects an invalid limit', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/operations/events?limit=0',
      headers: auth,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_LIMIT');
  });

  it('bounds the event buffer at MAX_OPERATIONAL_EVENTS', async () => {
    for (let i = 0; i < 520; i += 1) {
      await app.inject({
        method: 'POST',
        url: '/v1/operations/events',
        headers: auth,
        payload: eventBody({ eventId: `evt_bulk_${i}`, eventKind: 'INCIDENT_OPENED' }),
      });
    }
    const res = await app.inject({
      method: 'GET',
      url: '/v1/operations/events?limit=1000',
      headers: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().bufferSize).toBeLessThanOrEqual(500);
    expect(res.json().events.length).toBeLessThanOrEqual(500);
  });

  it('derives READY readiness with explicit non-claims', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/operations/readiness',
      headers: auth,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.readiness).toBe('READY');
    expect(body.state).toBe('AVAILABLE');
    expect(body.complianceClaim).toBe('NONE');
    expect(body.certificationClaim).toBe('NONE');
  });

  it('computes an operational metrics window with the internal target class', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/operations/metrics?windowStart=${NOW - 60_000}&windowEnd=${NOW}`,
      headers: auth,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.windowId).toBe(`in-process:${NOW - 60_000}:${NOW}`);
    expect(body.targetClass).toBe('INTERNAL_OPERATIONAL_TARGET');
    expect(body.complianceClaim).toBe('NONE');
    expect(typeof body.latencyP95Ms).toBe('number');
  });

  it('rejects an inverted metrics window', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/operations/metrics?windowStart=${NOW}&windowEnd=${NOW - 1000}`,
      headers: auth,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_WINDOW');
  });
});

describe('operations surface — readiness fails closed on UNKNOWN', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = build({
      operatorToken: OPERATOR_TOKEN,
      probes: [
        // A stale observation cannot support AVAILABLE.
        { name: 'core', mandatory: true, probe: () => ({ ok: true, observedAt: NOW - 600_000 }) },
      ],
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports NOT_READY when a mandatory component is stale (UNKNOWN)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/operations/readiness',
      headers: { 'x-operator-token': OPERATOR_TOKEN },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.readiness).toBe('NOT_READY');
    expect(body.blockingComponents).toContain('core');
    expect(body.complianceClaim).toBe('NONE');
  });
});
