// ARMA API Hub — operational events, component health, readiness, and
// operational metrics (Phase 9, Chat 3).
//
// This module is the pure, dependency-free behaviour layer for the operational
// capabilities that sit alongside the transport observation stream:
//
//   * a bounded, closed-set OPERATIONAL EVENT stream (credential expiration and
//     revocation, kill-switch, vendor shutdown, spending-limit, incident
//     references, reconciliation);
//   * COMPONENT HEALTH for connectors, vendors, workers, queues, the routing
//     gate, dependencies and the service itself;
//   * SERVICE READINESS derived fail-closed from component health;
//   * OPERATIONAL METRICS (throughput, retry, held-job, dead-letter and
//     reconciliation) computed from bounded counters.
//
// HONESTY (unchanged): these are TRANSPORT/OPERATIONAL signals. A healthy
// component, a READY service, or a resolved incident is never a compliance
// verdict. Every evaluation carries complianceClaim=NONE and
// certificationClaim=NONE. UNKNOWN never silently becomes AVAILABLE.
//
// BOUNDEDNESS: every event kind is a closed union member, every string is a
// bounded identifier, and no free-text payload field exists. An operational
// event can never carry a request body, secret, credential value, or evidence.

import { percentile, SLO_TARGET_CLASS } from './slo.js';
import { OPERATIONAL_STATES, type Environment, type OperationalState } from './telemetry.js';

// --- Operational event taxonomy ---------------------------------------------

/**
 * The closed operational event set. Each member maps to a bounded category and
 * a fixed severity; a caller cannot invent an event kind or a severity.
 */
export const OPERATIONAL_EVENT_KINDS = [
  'CREDENTIAL_EXPIRING',
  'CREDENTIAL_EXPIRED',
  'CREDENTIAL_REVOKED',
  'KILL_SWITCH_ENGAGED',
  'KILL_SWITCH_RELEASED',
  'VENDOR_SHUTDOWN_ACTIVATED',
  'VENDOR_SHUTDOWN_RELEASED',
  'SPENDING_LIMIT_WARNING',
  'SPENDING_LIMIT_THROTTLED',
  'SPENDING_LIMIT_BLOCKED',
  'COST_CONTROL_DENIED',
  'INCIDENT_OPENED',
  'INCIDENT_RESOLVED',
  'RECONCILIATION_REQUIRED',
  'RECONCILIATION_RESOLVED',
  'CONNECTOR_FAILURE',
  'DEPENDENCY_OUTAGE',
  'DELIVERY_FAILURE',
  'DEAD_LETTER',
  'AUTHORIZATION_FAILURE',
  'SERVICE_DEGRADED',
] as const;

export type OperationalEventKind = (typeof OPERATIONAL_EVENT_KINDS)[number];

export const OPERATIONAL_EVENT_CATEGORIES = [
  'CREDENTIAL',
  'KILL_SWITCH',
  'VENDOR',
  'SPENDING',
  'INCIDENT',
  'RECONCILIATION',
  'CONNECTOR',
  'DEPENDENCY',
  'DELIVERY',
  'AUTHORIZATION',
  'SERVICE',
] as const;

export type OperationalEventCategory = (typeof OPERATIONAL_EVENT_CATEGORIES)[number];

export const OPERATIONAL_EVENT_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export type OperationalEventSeverity = (typeof OPERATIONAL_EVENT_SEVERITIES)[number];

/** Fixed category per event kind. Never caller-supplied. */
export const OPERATIONAL_EVENT_CATEGORY_BY_KIND: Readonly<
  Record<OperationalEventKind, OperationalEventCategory>
> = {
  CREDENTIAL_EXPIRING: 'CREDENTIAL',
  CREDENTIAL_EXPIRED: 'CREDENTIAL',
  CREDENTIAL_REVOKED: 'CREDENTIAL',
  KILL_SWITCH_ENGAGED: 'KILL_SWITCH',
  KILL_SWITCH_RELEASED: 'KILL_SWITCH',
  VENDOR_SHUTDOWN_ACTIVATED: 'VENDOR',
  VENDOR_SHUTDOWN_RELEASED: 'VENDOR',
  SPENDING_LIMIT_WARNING: 'SPENDING',
  SPENDING_LIMIT_THROTTLED: 'SPENDING',
  SPENDING_LIMIT_BLOCKED: 'SPENDING',
  COST_CONTROL_DENIED: 'SPENDING',
  INCIDENT_OPENED: 'INCIDENT',
  INCIDENT_RESOLVED: 'INCIDENT',
  RECONCILIATION_REQUIRED: 'RECONCILIATION',
  RECONCILIATION_RESOLVED: 'RECONCILIATION',
  CONNECTOR_FAILURE: 'CONNECTOR',
  DEPENDENCY_OUTAGE: 'DEPENDENCY',
  DELIVERY_FAILURE: 'DELIVERY',
  DEAD_LETTER: 'DELIVERY',
  AUTHORIZATION_FAILURE: 'AUTHORIZATION',
  SERVICE_DEGRADED: 'SERVICE',
};

/** Fixed severity per event kind. Never caller-supplied. */
export const OPERATIONAL_EVENT_SEVERITY_BY_KIND: Readonly<
  Record<OperationalEventKind, OperationalEventSeverity>
> = {
  CREDENTIAL_EXPIRING: 'WARNING',
  CREDENTIAL_EXPIRED: 'CRITICAL',
  CREDENTIAL_REVOKED: 'CRITICAL',
  KILL_SWITCH_ENGAGED: 'CRITICAL',
  KILL_SWITCH_RELEASED: 'WARNING',
  VENDOR_SHUTDOWN_ACTIVATED: 'CRITICAL',
  VENDOR_SHUTDOWN_RELEASED: 'WARNING',
  SPENDING_LIMIT_WARNING: 'WARNING',
  SPENDING_LIMIT_THROTTLED: 'WARNING',
  SPENDING_LIMIT_BLOCKED: 'CRITICAL',
  COST_CONTROL_DENIED: 'WARNING',
  INCIDENT_OPENED: 'CRITICAL',
  INCIDENT_RESOLVED: 'INFO',
  RECONCILIATION_REQUIRED: 'WARNING',
  RECONCILIATION_RESOLVED: 'INFO',
  CONNECTOR_FAILURE: 'WARNING',
  DEPENDENCY_OUTAGE: 'CRITICAL',
  DELIVERY_FAILURE: 'WARNING',
  DEAD_LETTER: 'CRITICAL',
  AUTHORIZATION_FAILURE: 'CRITICAL',
  SERVICE_DEGRADED: 'WARNING',
};

export function isOperationalEventKind(value: unknown): value is OperationalEventKind {
  return (
    typeof value === 'string' && (OPERATIONAL_EVENT_KINDS as readonly string[]).includes(value)
  );
}

export function operationalEventCategory(kind: OperationalEventKind): OperationalEventCategory {
  return OPERATIONAL_EVENT_CATEGORY_BY_KIND[kind];
}

export function operationalEventSeverity(kind: OperationalEventKind): OperationalEventSeverity {
  return OPERATIONAL_EVENT_SEVERITY_BY_KIND[kind];
}

// --- Component health -------------------------------------------------------

/**
 * The operational components the Hub tracks health for. A connector, a vendor,
 * the durable worker, the queue, the routing gate, a dependency, and the
 * service itself are distinct subjects with distinct health.
 */
export const COMPONENT_KINDS = [
  'CONNECTOR',
  'VENDOR',
  'WORKER',
  'QUEUE',
  'ROUTING_GATE',
  'DEPENDENCY',
  'SERVICE',
] as const;

export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export function isComponentKind(value: unknown): value is ComponentKind {
  return typeof value === 'string' && (COMPONENT_KINDS as readonly string[]).includes(value);
}

export interface ComponentHealthCheck {
  readonly componentId: string;
  readonly componentKind: ComponentKind;
  /** A mandatory component failing makes the service UNAVAILABLE. */
  readonly mandatory: boolean;
  readonly state: OperationalState;
  /** Server-authoritative time the component was observed. */
  readonly observedAt: number;
  readonly reason?: string;
}

export interface ComponentHealthInput {
  readonly checks: readonly ComponentHealthCheck[];
  readonly now: number;
  /** A component older than this is stale and cannot support AVAILABLE. */
  readonly freshnessWindowMs: number;
  readonly killSwitchEngaged?: boolean;
}

export interface ComponentHealthEvaluation {
  readonly state: OperationalState;
  readonly reasons: readonly string[];
  readonly staleComponents: readonly string[];
  readonly unavailableComponents: readonly string[];
  readonly unknownComponents: readonly string[];
  readonly complianceClaim: 'NONE';
  readonly certificationClaim: 'NONE';
}

/**
 * Derive the aggregate operational state from component health. Fail-closed
 * ordering mirrors `deriveOperationalState`:
 *
 *   1. kill switch engaged              -> UNAVAILABLE
 *   2. no components at all             -> UNKNOWN
 *   3. any mandatory component stale    -> UNKNOWN
 *   4. all components stale             -> UNKNOWN
 *   5. any mandatory UNAVAILABLE        -> UNAVAILABLE
 *   6. any mandatory UNKNOWN            -> UNKNOWN
 *   7. any optional UNAVAILABLE         -> DEGRADED
 *   8. any UNKNOWN (optional)           -> UNKNOWN
 *   9. any DEGRADED                     -> DEGRADED
 *  10. otherwise                         -> AVAILABLE
 */
export function deriveComponentHealth(input: ComponentHealthInput): ComponentHealthEvaluation {
  const staleComponents = input.checks
    .filter((check) => input.now - check.observedAt > input.freshnessWindowMs)
    .map((check) => check.componentId);
  const unavailableComponents = input.checks
    .filter((check) => check.state === 'UNAVAILABLE')
    .map((check) => check.componentId);
  const unknownComponents = input.checks
    .filter((check) => check.state === 'UNKNOWN')
    .map((check) => check.componentId);

  const base = {
    staleComponents,
    unavailableComponents,
    unknownComponents,
    complianceClaim: 'NONE' as const,
    certificationClaim: 'NONE' as const,
  };

  if (input.killSwitchEngaged === true) {
    return { ...base, state: 'UNAVAILABLE', reasons: ['KILL_SWITCH_ENGAGED'] };
  }
  if (input.checks.length === 0) {
    return { ...base, state: 'UNKNOWN', reasons: ['NO_COMPONENT_OBSERVATIONS'] };
  }
  const staleMandatory = input.checks.filter(
    (check) => check.mandatory && input.now - check.observedAt > input.freshnessWindowMs,
  );
  if (staleMandatory.length > 0) {
    return { ...base, state: 'UNKNOWN', reasons: ['MANDATORY_COMPONENT_STALE'] };
  }
  if (staleComponents.length === input.checks.length) {
    return { ...base, state: 'UNKNOWN', reasons: ['ALL_COMPONENTS_STALE'] };
  }
  if (input.checks.some((check) => check.mandatory && check.state === 'UNAVAILABLE')) {
    return { ...base, state: 'UNAVAILABLE', reasons: ['MANDATORY_COMPONENT_UNAVAILABLE'] };
  }
  if (input.checks.some((check) => check.mandatory && check.state === 'UNKNOWN')) {
    return { ...base, state: 'UNKNOWN', reasons: ['MANDATORY_COMPONENT_UNKNOWN'] };
  }
  if (input.checks.some((check) => !check.mandatory && check.state === 'UNAVAILABLE')) {
    return { ...base, state: 'DEGRADED', reasons: ['OPTIONAL_COMPONENT_UNAVAILABLE'] };
  }
  if (unknownComponents.length > 0) {
    return { ...base, state: 'UNKNOWN', reasons: ['COMPONENT_UNKNOWN'] };
  }
  if (input.checks.some((check) => check.state === 'DEGRADED')) {
    return { ...base, state: 'DEGRADED', reasons: ['COMPONENT_DEGRADED'] };
  }
  return { ...base, state: 'AVAILABLE', reasons: ['ALL_COMPONENTS_AVAILABLE'] };
}

// --- Service readiness ------------------------------------------------------

export const READINESS_STATES = ['READY', 'NOT_READY'] as const;
export type ReadinessState = (typeof READINESS_STATES)[number];

export interface ReadinessEvaluation {
  readonly readiness: ReadinessState;
  readonly state: OperationalState;
  readonly reasons: readonly string[];
  readonly blockingComponents: readonly string[];
  readonly complianceClaim: 'NONE';
  readonly certificationClaim: 'NONE';
}

/**
 * Derive service readiness from component health. READY requires a state of
 * AVAILABLE or DEGRADED — a DEGRADED service is still able to serve governed
 * requests. UNKNOWN and UNAVAILABLE are NOT READY. READY != CERTIFIED.
 */
export function deriveServiceReadiness(input: ComponentHealthInput): ReadinessEvaluation {
  const health = deriveComponentHealth(input);
  const ready = health.state === 'AVAILABLE' || health.state === 'DEGRADED';
  const blocking = input.checks
    .filter(
      (check) =>
        check.mandatory &&
        (check.state === 'UNAVAILABLE' ||
          check.state === 'UNKNOWN' ||
          input.now - check.observedAt > input.freshnessWindowMs),
    )
    .map((check) => check.componentId);

  const reasons: string[] = [...health.reasons];
  if (!ready && blocking.length > 0) reasons.push('MANDATORY_COMPONENT_BLOCKING');

  return {
    readiness: ready ? 'READY' : 'NOT_READY',
    state: health.state,
    reasons,
    blockingComponents: blocking,
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  };
}

// --- Operational metrics ----------------------------------------------------

export interface OperationalMetricsInput {
  readonly windowId: string;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly environment: Environment;
  readonly requests: number;
  readonly successes: number;
  readonly failures: number;
  readonly retries: number;
  readonly heldJobs: number;
  readonly deadLettered: number;
  readonly reconciliationRequired: number;
  readonly reconciliationResolved: number;
  readonly latenciesMs: readonly number[];
}

export interface OperationalMetricsWindow {
  readonly windowId: string;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly environment: Environment;
  readonly throughputRequests: number;
  readonly throughputSuccesses: number;
  readonly throughputFailures: number;
  readonly throughputPerSecond: number;
  readonly retries: number;
  readonly retryRate: number;
  readonly heldJobs: number;
  readonly heldJobRate: number;
  readonly deadLettered: number;
  readonly deadLetterRate: number;
  readonly reconciliationRequired: number;
  readonly reconciliationResolved: number;
  readonly reconciliationOpen: number;
  readonly reconciliationResolutionRatio: number;
  readonly latencyP50Ms: number;
  readonly latencyP95Ms: number;
  readonly latencyP99Ms: number;
  readonly targetClass: typeof SLO_TARGET_CLASS;
  readonly complianceClaim: 'NONE';
  readonly breaches: readonly string[];
}

function safeRatio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return numerator / denominator;
}

/**
 * Compute an operational metrics window from bounded counters. All rates are
 * bounded to [0, 1] except throughputPerSecond, which is requests divided by
 * the window duration in seconds (0 for a zero-length window).
 */
export function computeOperationalMetrics(
  input: OperationalMetricsInput,
): OperationalMetricsWindow {
  const durationSeconds = Math.max(0, (input.windowEnd - input.windowStart) / 1000);
  const reconciliationOpen = Math.max(
    0,
    input.reconciliationRequired - input.reconciliationResolved,
  );

  const breaches: string[] = [];
  if (input.requests > 0 && input.deadLettered / input.requests > 0.001) {
    breaches.push('DEAD_LETTER_RATE_ABOVE_INTERNAL_TARGET');
  }
  if (input.requests > 0 && input.retries / input.requests > 0.02) {
    breaches.push('RETRY_RATE_ABOVE_INTERNAL_TARGET');
  }
  if (reconciliationOpen > 0) {
    breaches.push('RECONCILIATION_OPEN');
  }
  if (input.heldJobs > 0) {
    breaches.push('HELD_JOBS_PRESENT');
  }

  return {
    windowId: input.windowId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    environment: input.environment,
    throughputRequests: input.requests,
    throughputSuccesses: input.successes,
    throughputFailures: input.failures,
    throughputPerSecond: durationSeconds > 0 ? input.requests / durationSeconds : 0,
    retries: input.retries,
    retryRate: safeRatio(input.retries, input.requests),
    heldJobs: input.heldJobs,
    heldJobRate: safeRatio(input.heldJobs, input.requests),
    deadLettered: input.deadLettered,
    deadLetterRate: safeRatio(input.deadLettered, input.requests),
    reconciliationRequired: input.reconciliationRequired,
    reconciliationResolved: input.reconciliationResolved,
    reconciliationOpen,
    reconciliationResolutionRatio: safeRatio(
      input.reconciliationResolved,
      input.reconciliationRequired,
    ),
    latencyP50Ms: percentile(input.latenciesMs, 50),
    latencyP95Ms: percentile(input.latenciesMs, 95),
    latencyP99Ms: percentile(input.latenciesMs, 99),
    targetClass: SLO_TARGET_CLASS,
    complianceClaim: 'NONE',
    breaches,
  };
}

// --- Incident references ----------------------------------------------------

export interface IncidentEventLike {
  readonly eventKind: OperationalEventKind;
  readonly observedAt: number;
  readonly incidentRef?: string;
  readonly severity?: OperationalEventSeverity;
}

export interface IncidentSummary {
  readonly incidentRef: string;
  readonly openedAt: number;
  readonly latestAt: number;
  readonly eventCount: number;
  readonly open: boolean;
  readonly severity: OperationalEventSeverity;
  readonly kinds: readonly OperationalEventKind[];
}

/**
 * Group operational events that carry an `incidentRef` into bounded incident
 * summaries. An incident is open when an INCIDENT_OPENED event has no later
 * INCIDENT_RESOLVED event. Events without an incidentRef are ignored.
 */
export function summarizeIncidents(
  events: readonly IncidentEventLike[],
): readonly IncidentSummary[] {
  const byRef = new Map<string, IncidentEventLike[]>();
  for (const event of events) {
    if (typeof event.incidentRef !== 'string' || event.incidentRef.length === 0) continue;
    const list = byRef.get(event.incidentRef);
    if (list) list.push(event);
    else byRef.set(event.incidentRef, [event]);
  }

  const summaries: IncidentSummary[] = [];
  for (const [incidentRef, list] of byRef) {
    const sorted = [...list].sort((a, b) => a.observedAt - b.observedAt);
    const opened = sorted.filter((e) => e.eventKind === 'INCIDENT_OPENED');
    const resolved = sorted.filter((e) => e.eventKind === 'INCIDENT_RESOLVED');
    const firstOpen = opened[0];
    const lastResolved = resolved[resolved.length - 1];
    const open =
      firstOpen !== undefined &&
      (lastResolved === undefined || lastResolved.observedAt < firstOpen.observedAt);
    const kinds = [...new Set(sorted.map((e) => e.eventKind))];
    const severity: OperationalEventSeverity = sorted.some((e) => e.eventKind === 'INCIDENT_OPENED')
      ? 'CRITICAL'
      : 'INFO';
    summaries.push({
      incidentRef,
      openedAt: firstOpen?.observedAt ?? sorted[0]!.observedAt,
      latestAt: sorted[sorted.length - 1]!.observedAt,
      eventCount: sorted.length,
      open,
      severity,
      kinds,
    });
  }
  return summaries.sort((a, b) => b.latestAt - a.latestAt);
}

// --- Honesty guard ----------------------------------------------------------

/** Values that must never appear as a state/readiness claim. */
const FORBIDDEN_CLAIM_VALUES = [
  'COMPLIANT',
  'CERTIFIED',
  'SECURE',
  'APPROVED',
  'VERIFIED',
] as const;

/**
 * Static guard used by tests and boundary adapters: an operational record may
 * never claim compliance or certification, and its state/readiness fields must
 * be members of the approved vocabularies.
 */
export function assertOperationalHonesty(record: Record<string, unknown>): void {
  if ('complianceClaim' in record && record['complianceClaim'] !== 'NONE') {
    throw new Error('OPERATIONAL_COMPLIANCE_CLAIM_MUST_BE_NONE');
  }
  if ('certificationClaim' in record && record['certificationClaim'] !== 'NONE') {
    throw new Error('OPERATIONAL_CERTIFICATION_CLAIM_MUST_BE_NONE');
  }
  if ('state' in record) {
    const state = record['state'];
    if (typeof state !== 'string' || !(OPERATIONAL_STATES as readonly string[]).includes(state)) {
      throw new Error('OPERATIONAL_STATE_NOT_IN_APPROVED_VOCABULARY');
    }
  }
  if ('readiness' in record) {
    const readiness = record['readiness'];
    if (
      typeof readiness !== 'string' ||
      !(READINESS_STATES as readonly string[]).includes(readiness)
    ) {
      throw new Error('READINESS_NOT_IN_APPROVED_VOCABULARY');
    }
  }
  const serialized = JSON.stringify(record).toUpperCase();
  for (const word of FORBIDDEN_CLAIM_VALUES) {
    if (serialized.includes(`:"${word}"`)) {
      throw new Error(`FORBIDDEN_OPERATIONAL_CLAIM: ${word}`);
    }
  }
}
