// ARMA API Hub — operational API helpers (Phase 9, Chat 3).
//
// A bounded, in-process operational event buffer and an explicit operator-token
// authorization check for the operational HTTP surface. These routes are
// AUTHENTICATED: an unset operator token fails closed (the route is not open),
// and a missing or mismatched token is rejected. The buffer is bounded so an
// operational endpoint can never grow without limit or be used as a telemetry
// sink. It holds operational signals only — never request bodies or secrets.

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
