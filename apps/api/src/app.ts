// ARMA API Hub — service-facing API application.
//
// Phase 0 scope: prove workspace wiring and expose the control-plane surface
// shape. This app validates signed service request envelopes and reports
// health. It does NOT connect to any production system and does NOT hold
// privileged credentials on behalf of browser or mobile clients.
//
// Phase 9 adds the production-operations surface:
//
//   * every governed request mints a Hub-authoritative trace identity and
//     emits bounded transport observations (REQUEST / RESPONSE / FAILURE);
//   * `/v1/health` reports the four-state operational vocabulary with an
//     explicit `complianceClaim: NONE` — a healthy transport is never a
//     compliance verdict;
//   * `/v1/metrics` exposes a bounded Prometheus exposition with closed-enum
//     labels only (no tenant, product, trace, or operation labels);
//   * `/readyz` fails closed (503) when a mandatory dependency is UNAVAILABLE
//     or UNKNOWN. `UNKNOWN != HEALTHY`.

import Fastify, { type FastifyInstance } from 'fastify';
import {
  operationalEventInputSchema,
  serviceRequestEnvelopeSchema,
  validate,
} from '@arma/contracts';
import { verifyCanonicalRequestSignature } from '@arma/crypto';
import {
  SafeLogger,
  computeOperationalMetrics,
  deriveOperationalState,
  deriveServiceReadiness,
  type ComponentHealthCheck,
  type Environment,
  type FailureCode,
  type HealthCheck,
} from '@arma/observability';
import type { ApiHubConfig } from '@arma/config';
import {
  TransportTelemetryEmitter,
  buildOperationalHealth,
  renderMetrics,
  type EmitInput,
} from './telemetry.js';
import {
  NON_AUTHORITATIVE_WARNING,
  OperationalEventBuffer,
  operatorTokenMatches,
  requiresDurableStore,
  type DurableOperationsSink,
  type OperationsDurability,
} from './operations.js';

/** A dependency probe used to derive operational state. */
export interface DependencyProbe {
  readonly name: string;
  readonly mandatory: boolean;
  readonly probe: () => { readonly ok: boolean; readonly observedAt: number };
}

export interface TelemetryOptions {
  /** Override the emitter (tests, custom sinks). */
  readonly emitter?: TransportTelemetryEmitter;
  /** Product identity used for trace minting on the control plane. */
  readonly productId?: string;
  /** Hub routing identity used for trace minting. */
  readonly hubRoutingIdentity?: string;
  /** Mandatory/optional dependency probes for health derivation. */
  readonly probes?: readonly DependencyProbe[];
  /** A check older than this cannot support AVAILABLE. */
  readonly freshnessWindowMs?: number;
  readonly now?: () => number;
}

export interface BuildAppOptions {
  readonly config: ApiHubConfig;
  /** Resolves the signing secret for a key id. Never logged. */
  readonly resolveSecret?: (keyId: string) => string | null;
  readonly logger?: SafeLogger;
  readonly telemetry?: TelemetryOptions;
  /**
   * Operator token authorizing the `/v1/operations/*` surface. When unset the
   * surface fails closed (503) — it is never open by default.
   */
  readonly operatorToken?: string;
  /**
   * Durable operational event sink (Convex `operationalEvents` in production).
   * When absent the operations surface is explicitly NON-AUTHORITATIVE and
   * refuses incident / reconciliation / spending-limit records.
   */
  readonly durableOperations?: DurableOperationsSink;
}

const DEFAULT_FRESHNESS_WINDOW_MS = 60_000;

/** Map the runtime environment vocabulary onto the governed one. */
function toGovernedEnvironment(environment: ApiHubConfig['API_HUB_ENV']): Environment {
  switch (environment) {
    case 'production':
      return 'PRODUCTION';
    case 'preview':
      return 'PREVIEW';
    default:
      return 'DEVELOPMENT';
  }
}

/** Map a crypto/validation failure onto the governed 18-code taxonomy. */
function toGovernedFailureCode(rawCode: string): FailureCode {
  switch (rawCode) {
    case 'CREDENTIAL_UNKNOWN':
    case 'SIGNATURE_ALGORITHM_UNSUPPORTED':
    case 'SIGNATURE_INPUT_INVALID':
    case 'SIGNATURE_TIMESTAMP_INVALID':
    case 'SIGNATURE_CLOCK_SKEW_EXCEEDED':
    case 'SIGNATURE_NONCE_INVALID':
    case 'SIGNATURE_BODY_HASH_INVALID':
    case 'SIGNATURE_SIGNATURE_MISMATCH':
      return 'AUTHENTICATION_FAILED';
    case 'ENVELOPE_INVALID':
      return 'VALIDATION_FAILED';
    default:
      // Fail closed: an unrecognised failure is never retryable and never
      // silently mapped onto a benign code.
      return 'INTERNAL_FAILURE';
  }
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger: false });
  const log = options.logger ?? new SafeLogger({ level: options.config.API_HUB_LOG_LEVEL });
  const now = options.telemetry?.now ?? Date.now;
  const environment = toGovernedEnvironment(options.config.API_HUB_ENV);
  const productId = options.telemetry?.productId ?? 'arma-api-hub';
  const hubRoutingIdentity =
    options.telemetry?.hubRoutingIdentity ?? `hub:${options.config.API_HUB_ENV}`;
  const freshnessWindowMs = options.telemetry?.freshnessWindowMs ?? DEFAULT_FRESHNESS_WINDOW_MS;
  const operatorToken = options.operatorToken ?? process.env['ARMA_OPERATOR_TOKEN'];
  const durableOperations = options.durableOperations;
  const durability: OperationsDurability =
    durableOperations === undefined ? 'IN_PROCESS_NON_AUTHORITATIVE' : 'DURABLE';
  const authoritative = durableOperations !== undefined;

  // Bounded in-process operational state for the authenticated operations
  // surface. The event buffer is a fixed-size ring; latency samples are capped.
  const operationalEvents = new OperationalEventBuffer();
  const latencySamples: number[] = [];
  const MAX_LATENCY_SAMPLES = 1000;

  /**
   * Explicit authorization for the `/v1/operations/*` surface. Fails closed:
   * an unconfigured token returns 503 and a missing/mismatched token 401.
   */
  const authorizeOperator = (
    provided: string | undefined,
    reply: {
      status: (code: number) => { send: (body: unknown) => unknown };
    },
  ): boolean => {
    const result = operatorTokenMatches(provided, operatorToken);
    if (result === 'OK') return true;
    log.warn('operations.auth_rejected', { result });
    reply.status(result === 'NOT_CONFIGURED' ? 503 : 401).send({
      schemaVersion: '1.0.0',
      error: result === 'NOT_CONFIGURED' ? 'OPERATOR_AUTH_NOT_CONFIGURED' : 'OPERATOR_AUTH_DENIED',
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
    return false;
  };

  const operatorTokenFrom = (headers: Record<string, unknown>): string | undefined => {
    const raw = headers['x-operator-token'];
    if (Array.isArray(raw)) return typeof raw[0] === 'string' ? raw[0] : undefined;
    return typeof raw === 'string' ? raw : undefined;
  };

  // Bounded metric counters: closed-enum label triples only.
  const counters = new Map<string, number>();
  const bump = (kind: string, outcome: string, errorCode?: string): void => {
    const key =
      errorCode === undefined
        ? `kind="${kind}",outcome="${outcome}"`
        : `kind="${kind}",outcome="${outcome}",errorCode="${errorCode}"`;
    counters.set(key, (counters.get(key) ?? 0) + 1);
  };

  const emitter =
    options.telemetry?.emitter ??
    new TransportTelemetryEmitter({
      environment,
      dataClassification: 'INTERNAL',
      retentionPolicyRef: 'phase9.api-hub.transport',
      now,
    });

  const emit = (input: EmitInput): void => {
    const result = emitter.emit(input);
    if (!result.ok) {
      // A rejected projection is never persisted. Log the field names only —
      // never the rejected values, which may contain sensitive input.
      log.warn('telemetry.projection_rejected', {
        fields: result.issues.map((issue) => issue.field).join(','),
      });
      bump(input.kind, 'UNKNOWN');
      return;
    }
    bump(input.kind, input.outcome ?? 'UNKNOWN', input.errorCode);
    if (typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)) {
      latencySamples.push(Math.max(0, input.latencyMs));
      if (latencySamples.length > MAX_LATENCY_SAMPLES) {
        latencySamples.splice(0, latencySamples.length - MAX_LATENCY_SAMPLES);
      }
    }
  };

  /** Derive the current operational state from probes + a self-check. */
  const evaluateHealth = (): ReturnType<typeof deriveOperationalState> => {
    const checkedAt = now();
    const checks: HealthCheck[] = [
      // The process can serve this request, so the self-check is legitimately
      // ok. It is mandatory: if it fails the boundary is UNAVAILABLE.
      { name: 'hub.self', mandatory: true, ok: true, observedAt: checkedAt },
    ];
    for (const probe of options.telemetry?.probes ?? []) {
      let observed: { ok: boolean; observedAt: number };
      try {
        observed = probe.probe();
      } catch {
        // A throwing probe is unverifiable, not healthy.
        observed = { ok: false, observedAt: 0 };
      }
      checks.push({
        name: probe.name,
        mandatory: probe.mandatory,
        ok: observed.ok,
        observedAt: observed.observedAt,
      });
    }
    return deriveOperationalState({
      checks,
      now: checkedAt,
      freshnessWindowMs,
    });
  };

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (_request, reply) => {
    const health = evaluateHealth();
    // Fail closed: UNKNOWN and UNAVAILABLE are not ready.
    const ready = health.state === 'AVAILABLE' || health.state === 'DEGRADED';
    return reply.status(ready ? 200 : 503).send({
      status: ready ? 'ok' : 'not_ready',
      state: health.state,
      environment: options.config.API_HUB_ENV,
      outboundDeliveryDisabled: options.config.API_HUB_OUTBOUND_DELIVERY_DISABLED,
      reasons: health.reasons,
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
  });

  // Operational health. Never a compliance or certification claim.
  app.get('/v1/health', async (_request, reply) => {
    const health = evaluateHealth();
    return reply.status(200).send(
      buildOperationalHealth({
        state: health.state,
        environment,
        reasons: health.reasons,
        checkedAt: now(),
      }),
    );
  });

  // Bounded metrics exposition. Text format, closed-enum labels only.
  app.get('/v1/metrics', async (_request, reply) => {
    const health = evaluateHealth();
    const counts: Record<string, number> = {};
    for (const [key, value] of counters) counts[key] = value;
    return reply
      .status(200)
      .header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(renderMetrics({ counts, state: health.state }));
  });

  // Validate a signed service request envelope. This is a control-plane
  // primitive, not a production connector.
  app.post('/v1/validate', async (request, reply) => {
    const startedAt = now();
    const parsed = validate(serviceRequestEnvelopeSchema, request.body);

    if (!parsed.ok) {
      log.warn('envelope.invalid', { errorCode: 'ENVELOPE_INVALID' });
      // No trace identity exists for an unparseable envelope, so no observation
      // is fabricated. Only the bounded counter moves.
      bump('REQUEST', 'DENIED', 'VALIDATION_FAILED');
      return reply.status(400).send({
        schemaVersion: '1.0.0',
        error: 'ENVELOPE_INVALID',
        errorClass: 'INPUT',
        retryable: false,
      });
    }
    const envelope = parsed.value;

    // Mint the Hub-authoritative trace identity. The caller's requestId is
    // preserved only as an untrusted interop reference.
    const tenantId = envelope.tenant?.tenantId ?? 'platform';
    const minted = emitter.mintTrace({
      productId,
      tenantId,
      environment,
      hubRoutingIdentity,
      serviceId: envelope.serviceId,
      callerCorrelationRef: envelope.requestId,
    });
    if (!minted.ok) {
      log.warn('trace.mint_failed', { code: minted.code });
      return reply.status(500).send({
        schemaVersion: '1.0.0',
        error: 'INTERNAL_FAILURE',
        errorClass: 'INTERNAL',
        retryable: false,
        requestId: envelope.requestId,
      });
    }
    const traceId = minted.traceId;

    const base: Omit<EmitInput, 'kind' | 'outcome' | 'errorCode' | 'failureClass' | 'httpStatus'> =
      {
        traceId,
        observedAt: startedAt,
        callerCorrelationRef: envelope.requestId,
        productId,
        tenantId,
        environment,
        serviceId: envelope.serviceId,
        hubRoutingIdentity,
        operation: envelope.operation,
        contractVersion: envelope.schemaVersion,
        direction: 'INBOUND',
      };

    emit({ ...base, kind: 'REQUEST', outcome: 'UNKNOWN' });

    const fail = (status: number, error: string, errorClass: string, retryable: boolean) => {
      const errorCode = toGovernedFailureCode(error);
      emit({
        ...base,
        kind: 'FAILURE',
        outcome: 'DENIED',
        errorCode,
        failureClass: 'TERMINAL',
        httpStatus: status,
        latencyMs: Math.max(0, now() - startedAt),
      });
      return reply.status(status).send({
        schemaVersion: '1.0.0',
        error,
        errorClass,
        retryable,
        requestId: envelope.requestId,
      });
    };

    const secret = options.resolveSecret?.(envelope.keyId) ?? null;
    if (!secret) {
      log.warn('envelope.unknown_key', { keyId: envelope.keyId, requestId: envelope.requestId });
      return fail(401, 'CREDENTIAL_UNKNOWN', 'AUTHENTICATION', false);
    }

    const verification = verifyCanonicalRequestSignature({
      secret,
      method: 'POST',
      path: '/v1/validate',
      timestamp: envelope.timestamp,
      nonce: envelope.nonce,
      bodyHash: envelope.bodyHash,
      providedSignature: envelope.signature.value,
      algorithm: envelope.signature.algorithm,
    });

    if (!verification.ok) {
      log.warn('envelope.signature_invalid', {
        requestId: envelope.requestId,
        errorCode: verification.code,
      });
      return fail(401, verification.code, 'AUTHENTICATION', false);
    }

    log.info('envelope.accepted', {
      requestId: envelope.requestId,
      serviceId: envelope.serviceId,
      operation: envelope.operation,
    });
    emit({
      ...base,
      kind: 'RESPONSE',
      outcome: 'ALLOWED',
      httpStatus: 200,
      latencyMs: Math.max(0, now() - startedAt),
    });
    return reply.status(200).send({ accepted: true, requestId: envelope.requestId, traceId });
  });

  // --- Authenticated operations surface (Phase 9, Chat 3) -------------------
  // Every route below requires an explicit operator token and fails closed.
  // Nothing here is a compliance or certification claim.

  const buildComponentChecks = (): ComponentHealthCheck[] => {
    const checkedAt = now();
    const checks: ComponentHealthCheck[] = [
      {
        componentId: 'hub.self',
        componentKind: 'SERVICE',
        mandatory: true,
        state: 'AVAILABLE',
        observedAt: checkedAt,
      },
    ];
    for (const probe of options.telemetry?.probes ?? []) {
      let observed: { ok: boolean; observedAt: number };
      try {
        observed = probe.probe();
      } catch {
        observed = { ok: false, observedAt: 0 };
      }
      const fresh = observed.observedAt > 0 && checkedAt - observed.observedAt <= freshnessWindowMs;
      const state = !observed.ok ? 'UNAVAILABLE' : fresh ? 'AVAILABLE' : 'UNKNOWN';
      checks.push({
        componentId: probe.name,
        componentKind: 'DEPENDENCY',
        mandatory: probe.mandatory,
        state,
        observedAt: observed.observedAt,
      });
    }
    return checks;
  };

  // Record a bounded operational event. Category and severity are server-derived.
  app.post('/v1/operations/events', async (request, reply) => {
    if (!authorizeOperator(operatorTokenFrom(request.headers), reply)) return reply;
    const parsed = validate(operationalEventInputSchema, request.body);
    if (!parsed.ok) {
      return reply.status(400).send({
        schemaVersion: '1.0.0',
        error: 'OPERATIONAL_EVENT_INVALID',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    const input = parsed.value;
    // Environment isolation: an event may not claim a different environment
    // than the one this process is running in.
    if (input.environment !== environment) {
      return reply.status(403).send({
        schemaVersion: '1.0.0',
        error: 'ENVIRONMENT_MISMATCH',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    // Durable path: the authoritative store is the source of truth.
    if (durableOperations !== undefined) {
      await durableOperations.record({ ...input, environment });
      return reply.status(201).send({
        eventId: input.eventId,
        durability,
        authoritative,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    // Fail closed: an authoritative incident or financial record may never be
    // held only in an in-process buffer.
    if (requiresDurableStore(input.eventKind)) {
      log.warn('operations.durable_store_required', { eventKind: input.eventKind });
      return reply.status(503).send({
        schemaVersion: '1.0.0',
        error: 'DURABLE_STORE_REQUIRED',
        eventKind: input.eventKind,
        durability,
        authoritative,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    const recorded = operationalEvents.record({ ...input, environment });
    return reply.status(202).send({
      recorded,
      bufferSize: operationalEvents.size(),
      durability,
      authoritative,
      warning: NON_AUTHORITATIVE_WARNING,
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
  });

  // List bounded operational events (newest first) with optional filters.
  app.get('/v1/operations/events', async (request, reply) => {
    if (!authorizeOperator(operatorTokenFrom(request.headers), reply)) return reply;
    const query = request.query as {
      eventKind?: string;
      incidentRef?: string;
      tenantId?: string;
      limit?: string;
    };
    const rawLimit = query.limit === undefined ? undefined : Number(query.limit);
    if (rawLimit !== undefined && (!Number.isFinite(rawLimit) || rawLimit < 1)) {
      return reply.status(400).send({
        schemaVersion: '1.0.0',
        error: 'INVALID_LIMIT',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    const filter = {
      eventKind: query.eventKind,
      incidentRef: query.incidentRef,
      tenantId: query.tenantId,
      limit: rawLimit,
    };
    if (durableOperations !== undefined) {
      const events = await durableOperations.list(filter);
      return reply.status(200).send({
        events,
        count: events.length,
        durability,
        authoritative,
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    const events = operationalEvents.list(filter);
    return reply.status(200).send({
      events,
      count: events.length,
      bufferSize: operationalEvents.size(),
      durability,
      authoritative,
      warning: NON_AUTHORITATIVE_WARNING,
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    });
  });

  // Service readiness derived from component health. UNKNOWN != READY.
  app.get('/v1/operations/readiness', async (request, reply) => {
    if (!authorizeOperator(operatorTokenFrom(request.headers), reply)) return reply;
    const readiness = deriveServiceReadiness({
      checks: buildComponentChecks(),
      now: now(),
      freshnessWindowMs,
    });
    return reply.status(200).send(readiness);
  });

  // Operational metrics window computed from observed in-process signals only.
  app.get('/v1/operations/metrics', async (request, reply) => {
    if (!authorizeOperator(operatorTokenFrom(request.headers), reply)) return reply;
    const query = request.query as { windowStart?: string; windowEnd?: string };
    const windowEnd = query.windowEnd === undefined ? now() : Number(query.windowEnd);
    const windowStart =
      query.windowStart === undefined ? windowEnd - 60_000 : Number(query.windowStart);
    if (
      !Number.isFinite(windowStart) ||
      !Number.isFinite(windowEnd) ||
      windowStart < 0 ||
      windowEnd < windowStart
    ) {
      return reply.status(400).send({
        schemaVersion: '1.0.0',
        error: 'INVALID_WINDOW',
        complianceClaim: 'NONE',
        certificationClaim: 'NONE',
      });
    }
    let requests = 0;
    let successes = 0;
    let failures = 0;
    for (const [key, value] of counters) {
      if (key.startsWith('kind="REQUEST"')) requests += value;
      if (key.startsWith('kind="RESPONSE"') && key.includes('outcome="ALLOWED"'))
        successes += value;
      if (key.startsWith('kind="FAILURE"')) failures += value;
    }
    const window = computeOperationalMetrics({
      windowId: `in-process:${windowStart}:${windowEnd}`,
      windowStart,
      windowEnd,
      environment,
      requests,
      successes,
      failures,
      retries: 0,
      heldJobs: 0,
      deadLettered: 0,
      reconciliationRequired: 0,
      reconciliationResolved: 0,
      latenciesMs: latencySamples,
    });
    return reply.status(200).send(window);
  });

  return app;
}
