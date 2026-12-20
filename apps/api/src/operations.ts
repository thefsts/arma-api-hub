// ARMA API Hub — operational API helpers (Phase 9, Chat 3).
//
// A bounded, in-process operational event READ MODEL and an explicit
// operator-token authorization check for the operational HTTP surface. These
// routes are AUTHENTICATED: an unset operator token fails closed (the route is
// not open), and a missing or mismatched token is rejected. The buffer is
// bounded so an operational endpoint can never grow without limit or be used as
// a telemetry sink. It holds operational signals only — never request bodies or
// secrets.
//
// DURABILITY: the buffer is NOT an authoritative record. Authoritative
// operational events live in the Convex `operationalEvents` table and durable
// outbound delivery in `operationalOutbox`. Every response from this surface
// carries an explicit `durability` label; without a durable sink the buffer is
// labelled `IN_PROCESS_NON_AUTHORITATIVE` and incident / reconciliation /
// spending-limit kinds are refused (503 DURABLE_STORE_REQUIRED).

import { timingSafeEqual } from 'node:crypto';
import {
  operationalEventCategory,
  operationalEventSeverity,
  type Environment,
  type OperationalEventKind,
  type OperationalEventSeverity,
} from '@arma/observability';

export interface OperationalEventRecord {
  readonly eventId: string;
  readonly eventKind: OperationalEventKind;
  readonly category: string;
  readonly severity: OperationalEventSeverity;
  readonly environment: Environment;
  readonly observedAt: number;
  readonly tenantId?: string | undefined;
  readonly productId?: string | undefined;
  readonly connectorId?: string | undefined;
  readonly vendorId?: string | undefined;
  readonly credentialId?: string | undefined;
  readonly incidentRef?: string | undefined;
  readonly subjectRef?: string | undefined;
  readonly reason?: string | undefined;
  readonly complianceClaim: 'NONE';
  readonly certificationClaim: 'NONE';
}

export type OperationalEventInput = Omit<
  OperationalEventRecord,
  'category' | 'severity' | 'complianceClaim' | 'certificationClaim'
>;

/** Hard cap on the in-process event buffer. Oldest events are evicted. */
export const MAX_OPERATIONAL_EVENTS = 500;

/**
 * A bounded ring buffer of operational events. Category and severity are
 * derived from the closed event kind; a caller cannot assert them.
 */
export class OperationalEventBuffer {
  private readonly events: OperationalEventRecord[] = [];

  record(input: OperationalEventInput): OperationalEventRecord {
    const event: OperationalEventRecord = {
      ...input,
      category: operationalEventCategory(input.eventKind),
      severity: operationalEventSeverity(input.eventKind),
      complianceClaim: 'NONE',
      certificationClaim: 'NONE',
    };
    this.events.push(event);
    if (this.events.length > MAX_OPERATIONAL_EVENTS) {
      this.events.splice(0, this.events.length - MAX_OPERATIONAL_EVENTS);
    }
    return event;
  }

  list(filter?: {
    readonly eventKind?: string | undefined;
    readonly incidentRef?: string | undefined;
    readonly tenantId?: string | undefined;
    readonly limit?: number | undefined;
  }): OperationalEventRecord[] {
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), MAX_OPERATIONAL_EVENTS);
    const result: OperationalEventRecord[] = [];
    for (let i = this.events.length - 1; i >= 0 && result.length < limit; i -= 1) {
      const event = this.events[i]!;
      if (filter?.eventKind !== undefined && event.eventKind !== filter.eventKind) continue;
      if (filter?.incidentRef !== undefined && event.incidentRef !== filter.incidentRef) continue;
      if (filter?.tenantId !== undefined && event.tenantId !== filter.tenantId) continue;
      result.push(event);
    }
    return result;
  }

  size(): number {
    return this.events.length;
  }
}

export type OperatorAuthResult = 'OK' | 'NOT_CONFIGURED' | 'DENIED';

/**
 * Compare a presented operator token against the configured token in constant
 * time. Fails closed: an unconfigured token means the route is NOT open, not
 * that any token is accepted.
 */
export function operatorTokenMatches(
  provided: string | undefined,
  expected: string | undefined,
): OperatorAuthResult {
  if (expected === undefined || expected.length === 0) return 'NOT_CONFIGURED';
  if (provided === undefined || provided.length === 0) return 'DENIED';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return 'DENIED';
  return timingSafeEqual(a, b) ? 'OK' : 'DENIED';
}

// ============================================================================
// Durability boundary (Phase 9, Chat 3).
//
// An in-process buffer is a bounded READ MODEL. It is not a durable record and
// must never serve as an authoritative incident or financial record. The
// authoritative store is the Convex `operationalEvents` table (and, for
// outbound delivery, the `operationalOutbox` table).
//
// The HTTP surface therefore labels every response with its durability. When
// no durable sink is wired, the route still accepts non-authoritative
// operational signals for local development but returns 202 with
// `authoritative: false`. Incident, reconciliation and spending-limit signals
// are durable-authority records: without a durable sink they are REFUSED
// (503 DURABLE_STORE_REQUIRED) rather than buffered in memory.
// ============================================================================

/** Durability of the store that served an operations response. */
export type OperationsDurability = 'DURABLE' | 'IN_PROCESS_NON_AUTHORITATIVE';

/**
 * Event kinds that are authoritative incident or financial records. These may
 * never be held only in an in-process buffer.
 */
export const DURABLE_AUTHORITY_EVENT_KINDS: readonly OperationalEventKind[] = [
  'INCIDENT_OPENED',
  'INCIDENT_RESOLVED',
  'RECONCILIATION_REQUIRED',
  'RECONCILIATION_RESOLVED',
  'SPENDING_LIMIT_WARNING',
  'SPENDING_LIMIT_THROTTLED',
  'SPENDING_LIMIT_BLOCKED',
] as const;

/** True when the event kind requires a durable store to be accepted. */
export function requiresDurableStore(kind: OperationalEventKind): boolean {
  return DURABLE_AUTHORITY_EVENT_KINDS.includes(kind);
}

/**
 * A durable operational event sink. In production this is backed by the Convex
 * `operationalEvents` table; tests inject an in-memory implementation to prove
 * the durable path is used and labelled correctly. `record` must be idempotent
 * on `eventId`.
 */
export interface DurableOperationsSink {
  record(input: OperationalEventInput): Promise<void>;
  list(filter?: {
    readonly eventKind?: string | undefined;
    readonly incidentRef?: string | undefined;
    readonly tenantId?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<OperationalEventRecord[]>;
}

/** Fixed warning attached to every non-authoritative response. */
export const NON_AUTHORITATIVE_WARNING = 'IN_PROCESS_BUFFER_IS_NOT_A_DURABLE_RECORD' as const;
