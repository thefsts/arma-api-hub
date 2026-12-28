// ARMA API Hub — durable operational export producer (Phase 9, Chat 3).
//
// This module turns a validated API Hub -> REGIVANTA oversight export into a
// durable outbox ENQUEUE input. It is pure: no I/O, no clock reads, no random
// ids. Every identifier is derived deterministically from the event content so
// that a duplicate emission produces the SAME idempotencyKey and the SAME
// exportId — the outbox deduplicates on both and therefore a duplicate event
// can never create a duplicate export, a duplicate downstream incident, or a
// duplicate charge.
//
// HONESTY: the produced envelope carries complianceClaim=NONE and
// certificationClaim=NONE; the payload is redacted and checked against the
// forbidden claim vocabulary before it is enqueued. Nothing here asserts a
// compliance, certification, security, approval or health verdict.
//
// BOUNDEDNESS: the canonical payload is bounded to MAX_OUTBOX_PAYLOAD_BYTES;
// an oversized export is rejected rather than truncated.

import { REGIVANTA_EXPORT_SCHEMAS, type RegivantaExportType } from '@arma/contracts';
import {
  MAX_OUTBOX_PAYLOAD_BYTES,
  assertOutboxHonesty,
  boundedMaxAttempts,
  canonicalJson,
  payloadDigest,
  redactOperationalPayload,
  stringDigest,
} from './outbox.js';
import type { Environment } from './telemetry.js';

/** Semantic version stamped on every operational export envelope. */
export const OPERATIONAL_EXPORT_SCHEMA_VERSION = '1.0.0';

/** Deterministic outbox id derived from the export id. */
export function deriveOutboxId(exportId: string): string {
  return `obx_${stringDigest(`outbox:${exportId}`).slice(0, 40)}`;
}

/** Deterministic export id derived from the event type and idempotency key. */
export function deriveExportId(eventType: RegivantaExportType, idempotencyKey: string): string {
  return `exp_${stringDigest(`${eventType}:${idempotencyKey}`).slice(0, 40)}`;
}

/**
 * Deterministic idempotency key derived from a stable natural dedupe key. Two
 * emissions of the same logical event (same dedupe key) always produce the same
 * idempotency key, so the outbox treats the second as EXISTING.
 */
export function deriveIdempotencyKey(dedupeKey: string): string {
  return `idem_${stringDigest(`operational-export:${dedupeKey}`).slice(0, 40)}`;
}

export interface OperationalExportSpec {
  /** Closed API Hub -> REGIVANTA export event type. */
  readonly eventType: RegivantaExportType;
  readonly environment: Environment;
  readonly serviceId: string;
  readonly tenantId?: string;
  readonly correlationId: string;
  readonly causationId?: string;
  /** Epoch milliseconds the export was generated. */
  readonly generatedAt: number;
  /**
   * Stable natural key for this logical event (e.g. an alertId, an incident
   * reference, or a cost-event id). Drives the deterministic idempotency key.
   */
  readonly dedupeKey: string;
  /** Event-specific body fields; header fields are supplied by the producer. */
  readonly payload: Record<string, unknown>;
  readonly maxAttempts?: number;
  readonly expiresAt?: number;
}

/** The exact shape accepted by `observability.enqueueOperationalExport`. */
export interface BuiltOperationalExport {
  readonly outboxId: string;
  readonly exportId: string;
  readonly eventType: RegivantaExportType;
  readonly schemaVersion: string;
  readonly environment: Environment;
  readonly serviceId: string;
  readonly tenantId?: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly idempotencyKey: string;
  readonly payloadJson: string;
  readonly payloadDigest: string;
  readonly maxAttempts: number;
  readonly expiresAt?: number;
}

function requireNonEmpty(value: string, field: string): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`buildOperationalExport: ${field} must be a non-empty string`);
  }
}

/**
 * Build one durable operational export from a spec.
 *
 * The envelope is validated against the strict export schema for its event
 * type, redacted, honesty-checked, canonicalised and digested. The result is
 * ready to hand to `enqueueOperationalExport`.
 */
export function buildOperationalExport(spec: OperationalExportSpec): BuiltOperationalExport {
  requireNonEmpty(spec.dedupeKey, 'dedupeKey');
  requireNonEmpty(spec.correlationId, 'correlationId');
  requireNonEmpty(spec.serviceId, 'serviceId');

  const idempotencyKey = deriveIdempotencyKey(spec.dedupeKey);
  const exportId = deriveExportId(spec.eventType, idempotencyKey);
  const outboxId = deriveOutboxId(exportId);

  // Header fields are applied AFTER the payload so a payload can never spoof
  // the export identity, environment or non-claim flags.
  const envelope: Record<string, unknown> = {
    ...spec.payload,
    exportId,
    sourceHub: 'ARMA_API_HUB',
    target: 'REGIVANTA',
    schemaVersion: OPERATIONAL_EXPORT_SCHEMA_VERSION,
    environment: spec.environment,
    correlationId: spec.correlationId,
    idempotencyKey,
    generatedAt: String(spec.generatedAt),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    eventType: spec.eventType,
  };

  const schema = REGIVANTA_EXPORT_SCHEMAS[spec.eventType];
  const parsed = schema.parse(envelope);

  const redacted = redactOperationalPayload(parsed);
  assertOutboxHonesty(redacted);

  const payloadJson = canonicalJson(redacted);
  const bytes = new TextEncoder().encode(payloadJson).length;
  if (bytes > MAX_OUTBOX_PAYLOAD_BYTES) {
    throw new Error(
      `buildOperationalExport: payload is ${bytes} bytes, exceeding the ${MAX_OUTBOX_PAYLOAD_BYTES}-byte bound`,
    );
  }

  const digest = payloadDigest(redacted);
  const maxAttempts = boundedMaxAttempts(spec.maxAttempts);

  return {
    outboxId,
    exportId,
    eventType: spec.eventType,
    schemaVersion: OPERATIONAL_EXPORT_SCHEMA_VERSION,
    environment: spec.environment,
    serviceId: spec.serviceId,
    ...(spec.tenantId !== undefined ? { tenantId: spec.tenantId } : {}),
    correlationId: spec.correlationId,
    ...(spec.causationId !== undefined ? { causationId: spec.causationId } : {}),
    idempotencyKey,
    payloadJson,
    payloadDigest: digest,
    maxAttempts,
    ...(spec.expiresAt !== undefined ? { expiresAt: spec.expiresAt } : {}),
  };
}

// --- Cost attribution (A4) --------------------------------------------------

export interface CostAttributionRecordInput {
  readonly costEventId: string;
  readonly vendorId: string;
  readonly connectorId: string;
  readonly tenantId?: string;
  readonly productId?: string;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface CostAttributionSpec {
  readonly environment: Environment;
  readonly serviceId: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly generatedAt: number;
  readonly billingPeriod: string;
  readonly records: readonly CostAttributionRecordInput[];
  readonly currency: string;
  /**
   * Optional natural dedupe key. When omitted the key is derived from the
   * sorted set of authoritative cost-event ids, so a duplicate cost event can
   * never produce a second attribution export or a second downstream charge.
   */
  readonly dedupeKey?: string;
  readonly maxAttempts?: number;
  readonly expiresAt?: number;
}

/**
 * Build a cost-attribution export from authoritative API Hub cost events.
 *
 * The builder is attribution-only: it preserves the authoritative cost-event
 * ids and integer minor-unit amounts and never allocates, marks up, or creates
 * a charge. `totalMinor` is the exact integer sum of the record amounts and the
 * currency must be uniform across the batch.
 */
export function buildCostAttributionExport(spec: CostAttributionSpec): BuiltOperationalExport {
  if (spec.records.length === 0) {
    throw new Error('buildCostAttributionExport: at least one cost record is required');
  }
  let totalMinor = 0;
  const seen = new Set<string>();
  for (const record of spec.records) {
    requireNonEmpty(record.costEventId, 'records[].costEventId');
    if (seen.has(record.costEventId)) {
      throw new Error(
        `buildCostAttributionExport: duplicate costEventId ${record.costEventId} in one export`,
      );
    }
    seen.add(record.costEventId);
    if (record.currency !== spec.currency) {
      throw new Error(
        `buildCostAttributionExport: record currency ${record.currency} does not match batch currency ${spec.currency}`,
      );
    }
    if (!Number.isInteger(record.amountMinor) || record.amountMinor < 0) {
      throw new Error(
        `buildCostAttributionExport: amountMinor must be a non-negative integer for ${record.costEventId}`,
      );
    }
    totalMinor += record.amountMinor;
  }

  const dedupeKey = spec.dedupeKey ?? `cost:${[...seen].sort().join(',')}`;

  return buildOperationalExport({
    eventType: 'apiHub.costAttributionProvided',
    environment: spec.environment,
    serviceId: spec.serviceId,
    correlationId: spec.correlationId,
    ...(spec.causationId !== undefined ? { causationId: spec.causationId } : {}),
    generatedAt: spec.generatedAt,
    dedupeKey,
    payload: {
      billingPeriod: spec.billingPeriod,
      records: spec.records.map((record) => ({
        costEventId: record.costEventId,
        vendorId: record.vendorId,
        connectorId: record.connectorId,
        ...(record.tenantId !== undefined ? { tenantId: record.tenantId } : {}),
        ...(record.productId !== undefined ? { productId: record.productId } : {}),
        amountMinor: record.amountMinor,
        currency: record.currency,
      })),
      totalMinor,
      currency: spec.currency,
    },
    ...(spec.maxAttempts !== undefined ? { maxAttempts: spec.maxAttempts } : {}),
    ...(spec.expiresAt !== undefined ? { expiresAt: spec.expiresAt } : {}),
  });
}
