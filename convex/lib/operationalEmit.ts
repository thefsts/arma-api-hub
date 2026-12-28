// Server-side operational emission (Phase 9, Chat 3).
//
// Records an operational event and, for alert kinds, enqueues its durable outbox
// export in the SAME transaction as the condition that caused it. Enqueuing is
// not delivery: outbound delivery stays disabled until the worker driver is
// explicitly enabled.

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
