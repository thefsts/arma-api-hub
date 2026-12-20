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
    'CREDENTIAL_REVOKED',
    'KILL_SWITCH_ENGAGED',
    'VENDOR_SHUTDOWN_ACTIVATED',
    'SPENDING_LIMIT_WARNING',
    'SPENDING_LIMIT_THROTTLED',
    'SPENDING_LIMIT_BLOCKED',
    'RECONCILIATION_REQUIRED',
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
