// ARMA API Hub — REGIVANTA oversight export contracts (Phase 9, Chat 3).
//
// REGIVANTA is the operational and financial OVERSIGHT system. API Hub is a
// source of operational and external-vendor-cost signals; it does NOT rebuild
// REGIVANTA's dashboard, does NOT own profitability/margin/allocation, and
// does NOT claim compliance or certification.
//
// These are the MINIMUM API Hub-side outbound contracts required to feed the
// REGIVANTA interfaces named in the Phase 9 mission:
//
//   * system health
//   * dependency monitoring
//   * operational incidents
//   * external vendor costs        (see ./cost.ts `costExportEnvelopeSchema`)
//   * service availability
//   * alerts
//   * financial allocation         (REGIVANTA-owned; API Hub exports attribution
//                                   only, never an allocation or margin field)
//
// Every envelope carries explicit non-claims. They are strict: an unknown key
// rejects. No tenant payloads, secrets, or credentials ever appear here.
//
// NOTE: the exact REGIVANTA-side transport (endpoint, auth, acknowledgement
// shape) is an external dependency. See docs/integrations/REGIVANTA-INTEGRATION.md
// for the dependency task raised to the PM.

import { z } from 'zod';
import {
  correlationIdSchema,
  environmentSchema,
  idempotencyKeySchema,
  opaqueIdSchema,
  schemaVersionSchema,
  sha256HexSchema,
  timestampSchema,
} from './primitives.js';
import { componentKindSchema, operationalStateSchema } from './observability.js';

const nonClaim = {
  complianceClaim: z.literal('NONE'),
  certificationClaim: z.literal('NONE'),
} as const;

/** Shared header on every API Hub -> REGIVANTA oversight export. */
const regivantaExportBase = {
  exportId: opaqueIdSchema,
  sourceHub: z.literal('ARMA_API_HUB'),
  target: z.literal('REGIVANTA'),
  schemaVersion: schemaVersionSchema,
  environment: environmentSchema,
  correlationId: correlationIdSchema,
  idempotencyKey: idempotencyKeySchema,
  generatedAt: timestampSchema,
  ...nonClaim,
};

// --- 1. System health -------------------------------------------------------

export const systemHealthExportSchema = z.strictObject({
  ...regivantaExportBase,
  eventType: z.literal('apiHub.systemHealthReported'),
  state: operationalStateSchema,
  reasons: z.array(z.string().max(120)),
});

// --- 2. Dependency monitoring ----------------------------------------------

export const dependencyHealthExportSchema = z.strictObject({
  ...regivantaExportBase,
  eventType: z.literal('apiHub.dependencyHealthReported'),
  dependencies: z.array(
    z.strictObject({
      componentId: opaqueIdSchema,
      componentKind: componentKindSchema,
      mandatory: z.boolean(),
      state: operationalStateSchema,
      observedAt: timestampSchema,
    }),
  ),
});

// --- 3. Operational incidents ----------------------------------------------

export const operationalIncidentExportSchema = z.strictObject({
  ...regivantaExportBase,
  eventType: z.literal('apiHub.operationalIncidentReported'),
  incidentRef: opaqueIdSchema,
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']),
  summary: z.string().min(1).max(240),
  openedAt: timestampSchema,
  resolvedAt: timestampSchema.optional(),
});

// --- 4. Service availability -----------------------------------------------

export const serviceAvailabilityExportSchema = z.strictObject({
  ...regivantaExportBase,
  eventType: z.literal('apiHub.serviceAvailabilityReported'),
  windowStart: timestampSchema,
  windowEnd: timestampSchema,
  state: operationalStateSchema,
  requests: z.number().int().nonnegative(),
  failures: z.number().int().nonnegative(),
  availabilityRatio: z.number().min(0).max(1),
  targetClass: z.literal('INTERNAL_OPERATIONAL_TARGET'),
});

// --- 5. Operational alerts --------------------------------------------------

export const operationalAlertExportSchema = z.strictObject({
  ...regivantaExportBase,
  eventType: z.literal('apiHub.operationalAlertRaised'),
  alertId: opaqueIdSchema,
  alertKind: z.enum([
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
  ]),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']),
  subjectRef: opaqueIdSchema.optional(),
  incidentRef: opaqueIdSchema.optional(),
});

// --- 6. Financial allocation (REGIVANTA-owned) ------------------------------
//
// API Hub supplies cost ATTRIBUTION only (tenant, product, connector, vendor,
// cost-event id) and never an allocation, margin, or profitability field. The
// allocation itself is computed and owned by REGIVANTA.

export const costAttributionExportSchema = z.strictObject({
  ...regivantaExportBase,
  eventType: z.literal('apiHub.costAttributionProvided'),
  billingPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  records: z.array(
    z.strictObject({
      costEventId: opaqueIdSchema,
      vendorId: opaqueIdSchema,
      connectorId: opaqueIdSchema,
      tenantId: opaqueIdSchema.optional(),
      productId: opaqueIdSchema.optional(),
      amountMinor: z.number().int().nonnegative(),
      currency: z.string().regex(/^[A-Z]{3}$/),
    }),
  ),
  totalMinor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

/** All API Hub -> REGIVANTA oversight export schemas, keyed by event type. */
export const REGIVANTA_EXPORT_SCHEMAS = {
  'apiHub.systemHealthReported': systemHealthExportSchema,
  'apiHub.dependencyHealthReported': dependencyHealthExportSchema,
  'apiHub.operationalIncidentReported': operationalIncidentExportSchema,
  'apiHub.serviceAvailabilityReported': serviceAvailabilityExportSchema,
  'apiHub.operationalAlertRaised': operationalAlertExportSchema,
  'apiHub.costAttributionProvided': costAttributionExportSchema,
} as const;

export type RegivantaExportType = keyof typeof REGIVANTA_EXPORT_SCHEMAS;
export type SystemHealthExport = z.infer<typeof systemHealthExportSchema>;
export type DependencyHealthExport = z.infer<typeof dependencyHealthExportSchema>;
export type OperationalIncidentExport = z.infer<typeof operationalIncidentExportSchema>;
export type ServiceAvailabilityExport = z.infer<typeof serviceAvailabilityExportSchema>;
export type OperationalAlertExport = z.infer<typeof operationalAlertExportSchema>;
export type CostAttributionExport = z.infer<typeof costAttributionExportSchema>;

/** Any API Hub -> REGIVANTA oversight export, discriminated by `eventType`. */
export const regivantaExportSchema = z.discriminatedUnion('eventType', [
  systemHealthExportSchema,
  dependencyHealthExportSchema,
  operationalIncidentExportSchema,
  serviceAvailabilityExportSchema,
  operationalAlertExportSchema,
  costAttributionExportSchema,
]);

// ============================================================================
// Durable operational delivery (outbox) contracts.
//
// An operational export is NOT "delivered" because it was handed to an
// in-process buffer. It is durably ENQUEUED, then claimed under a lease,
// attempted a bounded number of times, and finally ACKNOWLEDGED by the
// receiving system. A delivery that may or may not have arrived is UNCERTAIN
// and is retried with the SAME idempotencyKey so the receiver can deduplicate.
//
// The outbox is API Hub-owned transport state. It is NOT an enterprise
// incident record and NOT a financial record: REGIVANTA owns incident
// lifecycle, remediation, allocation and margin. API Hub owns the durable
// evidence that it emitted a signal, and whether that signal was acknowledged.
// ============================================================================

/** Lifecycle of one outbox entry. Terminal states never re-enter PENDING. */
export const operationalOutboxStatusSchema = z.enum([
  'PENDING',
  'IN_FLIGHT',
  'DELIVERED',
  'ACKNOWLEDGED',
  'FAILED',
  'ABANDONED',
]);

/** Outcome of one bounded delivery attempt. */
export const deliveryAttemptOutcomeSchema = z.enum([
  'DELIVERED',
  'RETRYABLE_FAILURE',
  'TERMINAL_FAILURE',
  'UNCERTAIN',
]);

/** Delivery classification derived from an attempt outcome. */
export const deliveryOutcomeClassSchema = z.enum(['CLEAN', 'RETRYABLE', 'TERMINAL', 'UNCERTAIN']);

/**
 * One durable outbox entry. `payloadJson` is the canonical, redacted JSON of a
 * validated export envelope; `payloadDigest` is the SHA-256 of that exact
 * string, so a receiver can prove the payload it received is the payload that
 * was enqueued. No secret, credential, request body or tenant payload is ever
 * present in the envelope.
 */
export const operationalOutboxEntrySchema = z.strictObject({
  outboxId: opaqueIdSchema,
  exportId: opaqueIdSchema,
  eventType: z.enum([
    'apiHub.systemHealthReported',
    'apiHub.dependencyHealthReported',
    'apiHub.operationalIncidentReported',
    'apiHub.serviceAvailabilityReported',
    'apiHub.operationalAlertRaised',
    'apiHub.costAttributionProvided',
  ]),
  schemaVersion: schemaVersionSchema,
  environment: environmentSchema,
  correlationId: correlationIdSchema,
  causationId: opaqueIdSchema.optional(),
  idempotencyKey: idempotencyKeySchema,
  payloadJson: z.string().min(2).max(8192),
  payloadDigest: sha256HexSchema,
  status: operationalOutboxStatusSchema,
  attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().min(1).max(20),
  nextAttemptAt: timestampSchema.optional(),
  lastAttemptAt: timestampSchema.optional(),
  lastErrorCode: z.string().max(64).optional(),
  leaseOwner: z.string().max(120).optional(),
  leaseExpiresAt: timestampSchema.optional(),
  ackReference: z.string().max(120).optional(),
  acknowledgedBy: z.string().max(120).optional(),
  acknowledgedAt: timestampSchema.optional(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  expiresAt: timestampSchema.optional(),
  complianceClaim: z.literal('NONE'),
  certificationClaim: z.literal('NONE'),
});

/** One recorded delivery attempt for an outbox entry. */
export const operationalDeliveryAttemptSchema = z.strictObject({
  attemptId: opaqueIdSchema,
  outboxId: opaqueIdSchema,
  exportId: opaqueIdSchema,
  attemptNumber: z.number().int().min(1).max(20),
  outcome: deliveryAttemptOutcomeSchema,
  errorCode: z.string().max(64).optional(),
  leaseOwner: z.string().max(120).optional(),
  startedAt: timestampSchema,
  finishedAt: timestampSchema,
  environment: environmentSchema,
});

/**
 * Acknowledgement of an operational export by the receiving system. One
 * acknowledgement per exportId; a replay with the same idempotencyKey and
 * ackReference is idempotent, and a replay with different content is a
 * conflict, never a second acknowledgement.
 */
export const operationalExportAckSchema = z.strictObject({
  ackId: opaqueIdSchema,
  exportId: opaqueIdSchema,
  outboxId: opaqueIdSchema,
  idempotencyKey: idempotencyKeySchema,
  acknowledgedBy: z.string().min(1).max(120),
  ackReference: z.string().min(1).max(120),
  acknowledgedAt: timestampSchema,
  environment: environmentSchema,
  correlationId: correlationIdSchema,
  replayDigest: sha256HexSchema,
  complianceClaim: z.literal('NONE'),
  certificationClaim: z.literal('NONE'),
});

/** Result of an acknowledgement request, including replay handling. */
export const operationalExportAckResultSchema = z.enum([
  'ACKNOWLEDGED',
  'ALREADY_ACKNOWLEDGED',
  'NOT_FOUND',
  'CONFLICT',
]);

/** Result of an enqueue request. A duplicate idempotencyKey is not a new entry. */
export const operationalExportEnqueueResultSchema = z.enum(['ENQUEUED', 'EXISTING']);

export type OperationalOutboxStatus = z.infer<typeof operationalOutboxStatusSchema>;
export type DeliveryAttemptOutcome = z.infer<typeof deliveryAttemptOutcomeSchema>;
export type DeliveryOutcomeClass = z.infer<typeof deliveryOutcomeClassSchema>;
export type OperationalOutboxEntry = z.infer<typeof operationalOutboxEntrySchema>;
export type OperationalDeliveryAttempt = z.infer<typeof operationalDeliveryAttemptSchema>;
export type OperationalExportAck = z.infer<typeof operationalExportAckSchema>;
export type OperationalExportAckResult = z.infer<typeof operationalExportAckResultSchema>;
export type OperationalExportEnqueueResult = z.infer<typeof operationalExportEnqueueResultSchema>;

/**
 * Forbidden claim vocabulary for any operational export payload. A transport or
 * health observation must never assert compliance, certification, security,
 * approval, release or verification. `assertOutboxHonesty` rejects these.
 */
export const OUTBOX_FORBIDDEN_CLAIM_WORDS = [
  'COMPLIANT',
  'CERTIFIED',
  'SECURE',
  'APPROVED',
  'RELEASED',
  'VERIFIED',
  'HEALTHY',
] as const;
