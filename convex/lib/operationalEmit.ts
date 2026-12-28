// Server-side operational emission (Phase 9, Chat 3).
//
// Records an operational event and, for alert kinds, enqueues its durable outbox
// export in the SAME transaction as the condition that caused it. Enqueuing is
// not delivery: outbound delivery stays disabled until the worker driver is
// explicitly enabled.
//
// Phase 1A: the module also carries the server-side producers for the five
// non-alert REGIVANTA oversight export types (system health, dependency health,
// operational incident, service availability, cost attribution). Each producer
// writes a STRICT envelope matching the contract schema for its event type, so
// an unknown or missing field is a bug caught by tests rather than a payload
// REGIVANTA has to reject.

import type { Infer } from 'convex/values';
import type { MutationCtx } from '../_generated/server';
import type { operationalEventKindValidator } from './validators';

type Kind = Infer<typeof operationalEventKindValidator>;
type Environment = 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';

/** Kinds accepted by `operationalAlertExportSchema.alertKind`. */
const ALERT_KINDS: ReadonlySet<string> = new Set([
  'CREDENTIAL_EXPIRING',
  'CREDENTIAL_EXPIRED',
  'CREDENTIAL_REVOKED',
  'KILL_SWITCH_ENGAGED',
  'VENDOR_SHUTDOWN_ACTIVATED',
  'SPENDING_LIMIT_WARNING',
  'SPENDING_LIMIT_THROTTLED',
  'SPENDING_LIMIT_BLOCKED',
  'COST_CONTROL_DENIED',
  'RECONCILIATION_REQUIRED',
  'CONNECTOR_FAILURE',
  'DEPENDENCY_OUTAGE',
  'DELIVERY_FAILURE',
  'DEAD_LETTER',
  'AUTHORIZATION_FAILURE',
  'SERVICE_DEGRADED',
]);

const CATEGORY_SEVERITY = {
  COST_CONTROL_DENIED: ['SPENDING', 'WARNING'],
  CONNECTOR_FAILURE: ['CONNECTOR', 'WARNING'],
  DEPENDENCY_OUTAGE: ['DEPENDENCY', 'CRITICAL'],
  DELIVERY_FAILURE: ['DELIVERY', 'WARNING'],
  DEAD_LETTER: ['DELIVERY', 'CRITICAL'],
  AUTHORIZATION_FAILURE: ['AUTHORIZATION', 'CRITICAL'],
  SERVICE_DEGRADED: ['SERVICE', 'WARNING'],
} as const;

export type EmittableKind = keyof typeof CATEGORY_SEVERITY;

const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/;

function asEnvironment(value: string | undefined): Environment | null {
  return value === 'DEVELOPMENT' || value === 'PREVIEW' || value === 'PRODUCTION' ? value : null;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sorted-key JSON for the flat alert envelope. */
function canonicalFlatJson(value: Record<string, string>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))),
  );
}

/** Enqueue the REGIVANTA alert export for one recorded event. Idempotent. */
export async function enqueueAlertExport(
  ctx: MutationCtx,
  input: {
    eventId: string;
    eventKind: Kind;
    severity: string;
    environment: Environment;
    observedAt: number;
    tenantId?: string;
    subjectRef?: string;
    incidentRef?: string;
  },
): Promise<void> {
  if (!ALERT_KINDS.has(input.eventKind)) return;
  // The driver claims by service id, so every alert is scoped to the Hub's own.
  const serviceId = process.env.ARMA_OUTBOX_SERVICE_ID ?? 'svc-arma-api-hub';
  const idHash = await sha256Hex(`${input.environment}:${input.eventId}`);
  const idempotencyKey = `idem_${idHash.slice(0, 40)}`;
  const existing = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_idempotencyKey', (q) => q.eq('idempotencyKey', idempotencyKey))
    .first();
  if (existing) return;

  const exportId = `exp_${idHash.slice(0, 40)}`;
  const correlationId = `corr_${idHash.slice(0, 40)}`;
  const payloadJson = canonicalFlatJson({
    exportId,
    sourceHub: 'ARMA_API_HUB',
    target: 'REGIVANTA',
    schemaVersion: '1.0.0',
    environment: input.environment,
    correlationId,
    idempotencyKey,
    generatedAt: String(input.observedAt),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    eventType: 'apiHub.operationalAlertRaised',
    alertId: `alert_${idHash.slice(0, 40)}`,
    alertKind: input.eventKind,
    severity: input.severity,
    ...(input.subjectRef !== undefined && OPAQUE_ID.test(input.subjectRef)
      ? { subjectRef: input.subjectRef }
      : {}),
    ...(input.incidentRef !== undefined && OPAQUE_ID.test(input.incidentRef)
      ? { incidentRef: input.incidentRef }
      : {}),
  });
  const now = Date.now();
  await ctx.db.insert('operationalOutbox', {
    outboxId: `obx_${idHash.slice(0, 40)}`,
    exportId,
    eventType: 'apiHub.operationalAlertRaised',
    schemaVersion: '1.0.0',
    environment: input.environment,
    serviceId,
    ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
    correlationId,
    idempotencyKey,
    payloadJson,
    payloadDigest: await sha256Hex(payloadJson),
    status: 'PENDING',
    attempts: 0,
    maxAttempts: 8,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  });
}

/**
 * Record a detected condition. `dedupeKey` identifies the condition, so a
 * replay creates neither a second event nor a second export. An unbound or
 * unknown environment records nothing rather than guessing one.
 */
export async function emitOperationalEvent(
  ctx: MutationCtx,
  input: {
    eventKind: EmittableKind;
    dedupeKey: string;
    environment?: string | undefined;
    tenantId?: string | undefined;
    subjectRef?: string | undefined;
    /** False suppresses the export (avoids alerting about a failed alert). */
    exportAlert?: boolean;
  },
): Promise<void> {
  const environment = asEnvironment(input.environment ?? process.env.ARMA_ENVIRONMENT);
  if (environment === null) return;
  const eventId = `evt_${(await sha256Hex(`${environment}:${input.eventKind}:${input.dedupeKey}`)).slice(0, 40)}`;
  const existing = await ctx.db
    .query('operationalEvents')
    .withIndex('by_eventId', (q) => q.eq('eventId', eventId))
    .first();
  if (existing) return;
  const [category, severity] = CATEGORY_SEVERITY[input.eventKind];
  const observedAt = Date.now();
  const scope = {
    ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
    ...(input.subjectRef !== undefined ? { subjectRef: input.subjectRef } : {}),
  };
  await ctx.db.insert('operationalEvents', {
    eventId,
    eventKind: input.eventKind,
    category,
    severity,
    environment,
    observedAt,
    ...scope,
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  });
  if (input.exportAlert === false) return;
  await enqueueAlertExport(ctx, {
    eventId,
    eventKind: input.eventKind,
    severity,
    environment,
    observedAt,
    ...scope,
  });
}

// ============================================================================
// Typed export producers (Phase 1A) — the five non-alert export types.
//
// Each producer writes a strict envelope whose keys match the corresponding
// `packages/contracts/src/regivanta.ts` schema exactly. `payloadJson` is the
// canonical (sorted-key) JSON of that envelope and `payloadDigest` is its
// SHA-256, matching the outbox contract. Ids are deterministic from
// (eventType, environment, dedupeKey) so a duplicate emission is deduplicated
// on `idempotencyKey` and never creates a second export.
// ============================================================================

/** Max canonical payload size accepted by the outbox contract. */
const MAX_EXPORT_PAYLOAD_BYTES = 8192;

export type ExportEnqueueResult = 'ENQUEUED' | 'EXISTING' | 'SKIPPED_UNBOUND' | 'SKIPPED_TOO_LARGE';

type ExportType =
  | 'apiHub.systemHealthReported'
  | 'apiHub.dependencyHealthReported'
  | 'apiHub.operationalIncidentReported'
  | 'apiHub.serviceAvailabilityReported'
  | 'apiHub.costAttributionProvided';

type OperationalState = 'AVAILABLE' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN';

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Recursively sorted-key JSON, so the digest is stable across key order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Enqueue one typed export envelope. Shared by the five producers below.
 *
 * `body` must contain ONLY the event-specific fields; the header is applied
 * here so a caller can never spoof exportId, environment or the non-claim
 * literals. Fail-closed: an unbound environment writes nothing, and an
 * oversized payload is skipped rather than truncated.
 */
async function enqueueTypedExport(
  ctx: MutationCtx,
  input: {
    eventType: ExportType;
    environment: string | undefined;
    dedupeKey: string;
    body: Record<string, unknown>;
    tenantId?: string | undefined;
    generatedAt?: number | undefined;
  },
): Promise<ExportEnqueueResult> {
  const environment = asEnvironment(input.environment ?? process.env.ARMA_ENVIRONMENT);
  if (environment === null) return 'SKIPPED_UNBOUND';
  const serviceId = process.env.ARMA_OUTBOX_SERVICE_ID ?? 'svc-arma-api-hub';
  const idHash = await sha256Hex(`${input.eventType}:${environment}:${input.dedupeKey}`);
  const idempotencyKey = `idem_${idHash.slice(0, 40)}`;
  const existing = await ctx.db
    .query('operationalOutbox')
    .withIndex('by_idempotencyKey', (q) => q.eq('idempotencyKey', idempotencyKey))
    .first();
  if (existing) return 'EXISTING';

  const exportId = `exp_${idHash.slice(0, 40)}`;
  const correlationId = `corr_${idHash.slice(0, 40)}`;
  const envelope: Record<string, unknown> = {
    ...input.body,
    exportId,
    sourceHub: 'ARMA_API_HUB',
    target: 'REGIVANTA',
    schemaVersion: '1.0.0',
    environment,
    correlationId,
    idempotencyKey,
    generatedAt: String(input.generatedAt ?? Date.now()),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    eventType: input.eventType,
  };
  const payloadJson = canonicalJson(envelope);
  if (byteLength(payloadJson) > MAX_EXPORT_PAYLOAD_BYTES) return 'SKIPPED_TOO_LARGE';
  const now = Date.now();
  await ctx.db.insert('operationalOutbox', {
    outboxId: `obx_${idHash.slice(0, 40)}`,
    exportId,
    eventType: input.eventType,
    schemaVersion: '1.0.0',
    environment,
    serviceId,
    ...(input.tenantId !== undefined ? { tenantId: input.tenantId } : {}),
    correlationId,
    idempotencyKey,
    payloadJson,
    payloadDigest: await sha256Hex(payloadJson),
    status: 'PENDING',
    attempts: 0,
    maxAttempts: 8,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  });
  return 'ENQUEUED';
}

/** `apiHub.systemHealthReported` — derived aggregate state, never asserted. */
export async function emitSystemHealthExport(
  ctx: MutationCtx,
  input: {
    environment: string | undefined;
    dedupeKey: string;
    state: OperationalState;
    reasons: string[];
    tenantId?: string | undefined;
  },
): Promise<ExportEnqueueResult> {
  return enqueueTypedExport(ctx, {
    eventType: 'apiHub.systemHealthReported',
    environment: input.environment,
    dedupeKey: input.dedupeKey,
    tenantId: input.tenantId,
    body: {
      state: input.state,
      reasons: input.reasons.map((reason) => reason.slice(0, 120)).slice(0, 20),
    },
  });
}

/** `apiHub.dependencyHealthReported` — one row per observed dependency. */
export async function emitDependencyHealthExport(
  ctx: MutationCtx,
  input: {
    environment: string | undefined;
    dedupeKey: string;
    dependencies: Array<{
      componentId: string;
      mandatory: boolean;
      state: OperationalState;
      observedAt: number;
    }>;
    tenantId?: string | undefined;
  },
): Promise<ExportEnqueueResult> {
  return enqueueTypedExport(ctx, {
    eventType: 'apiHub.dependencyHealthReported',
    environment: input.environment,
    dedupeKey: input.dedupeKey,
    tenantId: input.tenantId,
    body: {
      dependencies: input.dependencies.slice(0, 40).map((dependency) => ({
        componentId: dependency.componentId,
        componentKind: 'DEPENDENCY',
        mandatory: dependency.mandatory,
        state: dependency.state,
        observedAt: String(dependency.observedAt),
      })),
    },
  });
}

/**
 * `apiHub.operationalIncidentReported` — API Hub reports the incident it
 * OBSERVED. Incident lifecycle, remediation and financial governance stay
 * REGIVANTA-owned; this is a signal, not an incident record.
 */
export async function emitOperationalIncidentExport(
  ctx: MutationCtx,
  input: {
    environment: string | undefined;
    dedupeKey: string;
    incidentRef: string;
    status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    summary: string;
    openedAt: number;
    resolvedAt?: number | undefined;
    tenantId?: string | undefined;
  },
): Promise<ExportEnqueueResult> {
  return enqueueTypedExport(ctx, {
    eventType: 'apiHub.operationalIncidentReported',
    environment: input.environment,
    dedupeKey: input.dedupeKey,
    tenantId: input.tenantId,
    body: {
      incidentRef: input.incidentRef,
      status: input.status,
      severity: input.severity,
      summary: input.summary.slice(0, 240),
      openedAt: String(input.openedAt),
      ...(input.resolvedAt !== undefined ? { resolvedAt: String(input.resolvedAt) } : {}),
    },
  });
}

/** `apiHub.serviceAvailabilityReported` — INTERNAL operational target only. */
export async function emitServiceAvailabilityExport(
  ctx: MutationCtx,
  input: {
    environment: string | undefined;
    dedupeKey: string;
    windowStart: number;
    windowEnd: number;
    state: OperationalState;
    requests: number;
    failures: number;
    availabilityRatio: number;
    tenantId?: string | undefined;
  },
): Promise<ExportEnqueueResult> {
  const requests = Math.max(0, Math.trunc(input.requests));
  const failures = Math.min(requests, Math.max(0, Math.trunc(input.failures)));
  const availabilityRatio = Math.min(1, Math.max(0, input.availabilityRatio));
  return enqueueTypedExport(ctx, {
    eventType: 'apiHub.serviceAvailabilityReported',
    environment: input.environment,
    dedupeKey: input.dedupeKey,
    tenantId: input.tenantId,
    body: {
      windowStart: String(input.windowStart),
      windowEnd: String(input.windowEnd),
      state: input.state,
      requests,
      failures,
      availabilityRatio,
      targetClass: 'INTERNAL_OPERATIONAL_TARGET',
    },
  });
}

/**
 * `apiHub.costAttributionProvided` — attribution only. Never an allocation,
 * margin or charge: `apiCostEvents` stays the canonical cost authority and
 * REGIVANTA owns allocation.
 */
export async function emitCostAttributionExport(
  ctx: MutationCtx,
  input: {
    environment: string | undefined;
    dedupeKey?: string | undefined;
    billingPeriod: string;
    records: Array<{
      costEventId: string;
      vendorId: string;
      connectorId: string;
      tenantId?: string | undefined;
      amountMinor: number;
      currency: string;
    }>;
    currency: string;
    tenantId?: string | undefined;
  },
): Promise<ExportEnqueueResult> {
  const records = input.records.slice(0, 60).map((record) => ({
    costEventId: record.costEventId,
    vendorId: record.vendorId,
    connectorId: record.connectorId,
    ...(record.tenantId !== undefined ? { tenantId: record.tenantId } : {}),
    amountMinor: Math.max(0, Math.trunc(record.amountMinor)),
    currency: record.currency,
  }));
  const totalMinor = records.reduce((sum, record) => sum + record.amountMinor, 0);
  // When no explicit dedupe key is supplied, derive it from the exported
  // content so an unchanged period is never exported twice and a changed
  // period is exported again.
  const dedupeKey =
    input.dedupeKey ??
    `cost:${input.billingPeriod}:${(await sha256Hex(canonicalJson(records))).slice(0, 32)}`;
  return enqueueTypedExport(ctx, {
    eventType: 'apiHub.costAttributionProvided',
    environment: input.environment,
    dedupeKey,
    tenantId: input.tenantId,
    body: {
      billingPeriod: input.billingPeriod,
      records,
      totalMinor,
      currency: input.currency,
    },
  });
}
