// Shared audit-event writer.
//
// Used by the audit module and by privileged cost-control operations so that
// every warning, throttle, block, approval, and shutdown produces an audit
// record within the same transaction. Metadata is redaction-safe.

import type { MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { redactMetadata } from './redaction';

export interface AuditInput {
  readonly actor: string;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  readonly correlationId?: string;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Authorization denial codes that must produce a durable DENIED audit record.
 *
 * Only authorization failures are recorded by the denial sink: a NOT_FOUND,
 * CONFLICT or VALIDATION_FAILED is an ordinary business error, not a rejected
 * administrative attempt.
 */
export const AUTHORIZATION_DENIAL_CODES: ReadonlySet<string> = new Set([
  'UNAUTHENTICATED',
  'FORBIDDEN',
]);

/**
 * Extract the structured error code from a thrown error, or null when the
 * error is not a structured `fail()` payload. Never throws.
 */
export function errorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const data = (error as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null) return null;
  const code = (data as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * True when the thrown error is an authorization denial (unauthenticated or
 * forbidden) that must be recorded in the durable denial audit sink.
 */
export function isAuthorizationDenial(error: unknown): boolean {
  const code = errorCode(error);
  return code !== null && AUTHORIZATION_DENIAL_CODES.has(code);
}

/** Insert a redaction-safe audit event. Returns the new audit row id. */
export async function writeAuditEvent(
  ctx: MutationCtx,
  input: AuditInput,
): Promise<Id<'auditEvents'>> {
  const safe = redactMetadata(input.metadata ?? {});
  return await ctx.db.insert('auditEvents', {
    actor: input.actor,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    outcome: input.outcome,
    ...(input.correlationId !== undefined ? { correlationId: input.correlationId } : {}),
    ...(Object.keys(safe).length > 0 ? { metadata: safe } : {}),
    createdAt: Date.now(),
  });
}
