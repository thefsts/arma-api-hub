// ARMA API Hub — durable Resend webhook acceptance, deduplication, and routing
// (Phase 9, Chat 3).
//
// This is the durable core of the centralized Resend webhook receiver. The
// provider-facing HTTP boundary in `convex/http.ts` verifies the Svix signature
// against the raw request body (via `convex/resendVerifier.ts`) and then calls
// `acceptVerifiedResendEvent`. Every function here is INTERNAL.
//
// Security and correctness invariants:
//   * The webhook payload is NEVER trusted for tenant authority. Ownership of a
//     provider message is established by a durable, authenticated
//     `providerMessageOwnership` record registered by the sending system.
//   * The From domain is only a consistency check against the allowlist.
//   * Atomic idempotent acceptance is keyed by verified source + Svix event id
//     and the payload hash. An exact replay is acknowledged as DUPLICATE; a
//     same-id different-body delivery is quarantined as CONFLICTING_PAYLOAD.
//   * The webhook-before-registration race is handled with a bounded durable
//     HELD record that is reconciled when ownership arrives. No fan-out and no
//     tenant guessing ever happens.
//   * System, tenant, and environment isolation are enforced on every read and
//     every write. A mismatched binding is quarantined, never routed.
//   * Forwarding is off by default. When enabled, an event is enqueued only to
//     an allowlisted exact HTTPS destination bound to the owning service. If no
//     destination is available the event is persisted as HELD_NO_DESTINATION
//     with no forwarding.
//   * A delivery failure is never treated as an email send failure, and the Hub
//     never resends email automatically from a webhook.
//   * Every stored row carries explicit non-claims: complianceClaim 'NONE' and
//     certificationClaim 'NONE'.

import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import {
  environmentValidator,
  resendAcceptanceStatusValidator,
  resendEventTypeValidator,
  resendForwardStatusValidator,
  resendOwnershipScopeValidator,
  resendOwnershipStatusValidator,
  resendQuarantineReasonValidator,
  resendSystemValidator,
} from './lib/validators';
import {
  filterByServiceScope,
  requireAuthorizationContext,
  requireEnvironment,
  requireServiceBinding,
  requireServiceDelegation,
  requireServiceScope,
  requireSystemScope,
  requireTenantScope,
} from './lib/authz';
import type { AuthorizationContext } from './lib/authz';
import {
  providerMessageOwnershipDoc,
  resendWebhookEventDoc,
  resendWebhookQuarantineDoc,
} from './lib/returns';
import { fail } from './lib/errors';
import { newId } from './lib/ids';
import { writeAuditEvent } from './lib/audit';
import {
  isAllowedHttpsDestination,
  isOpaqueId,
  isSha256Hex,
  isSupportedResendEventType,
  productMatchesSystemSlug,
  systemForSenderDomain,
} from './lib/resendVerification';

const PROVIDER = 'RESEND' as const;
const NORMALIZED_SCHEMA_VERSION = '1.0.0';
const EVENT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const QUARANTINE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_RECONCILE_ROWS = 50;
const MAX_LIST_LIMIT = 200;

type ResendSystem = 'QUALIVANTA' | 'REGIVANTA' | 'OPERON_CRM';
type OwnershipScope = 'TENANT' | 'SYSTEM';
type Environment = 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';
type ForwardStatus = 'NOT_ENQUEUED' | 'ENQUEUED' | 'HELD_NO_DESTINATION';
type AcceptanceStatus = 'ACCEPTED' | 'DUPLICATE' | 'HELD' | 'QUARANTINED' | 'CONFLICT';
type QuarantineReason =
  | 'UNKNOWN_PROVIDER_MESSAGE'
  | 'OWNERSHIP_REVOKED'
  | 'OWNERSHIP_EXPIRED'
  | 'ENVIRONMENT_MISMATCH'
  | 'DOMAIN_MISMATCH'
  | 'SYSTEM_MISMATCH'
  | 'TENANT_MISMATCH'
  | 'CONFLICTING_PAYLOAD'
  | 'DESTINATION_NOT_ALLOWED';
type QuarantineStatus = 'HELD' | 'QUARANTINED' | 'CONFLICT' | 'RESOLVED';

interface AcceptEventInput {
  readonly providerSourceId: string;
  readonly providerEventId: string;
  readonly providerMessageId: string;
  readonly payloadHash: string;
  readonly eventType:
    | 'email.delivered'
    | 'email.bounced'
    | 'email.complained'
    | 'email.failed'
    | 'email.delivery_delayed';
  readonly senderDomain: string;
  readonly occurredAt: number;
  readonly recipientDomain?: string;
  readonly receivedAt: number;
  readonly environment: Environment;
}

interface AcceptanceResult {
  status: AcceptanceStatus;
  eventId?: string;
  reason?: QuarantineReason;
  forwardStatus?: ForwardStatus;
  deliveryId?: string;
}

interface OwnershipRegistrationArgs {
  providerSourceId: string;
  providerMessageId: string;
  systemId: ResendSystem;
  scope: OwnershipScope;
  tenantId?: string;
  environment: Environment;
  serviceId: string;
  messageRef: string;
  correlationId: string;
  causationId?: string;
  idempotencyKey: string;
  senderDomain: string;
  destinationEndpointId?: string;
  expiresAt?: number;
}

// --- Predicates --------------------------------------------------------------

const SERVICE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const CORRELATION_ID_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function isServiceId(value: unknown): value is string {
  return typeof value === 'string' && SERVICE_ID_PATTERN.test(value);
}

function isCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && CORRELATION_ID_PATTERN.test(value);
}

function isIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && IDEMPOTENCY_KEY_PATTERN.test(value);
}

function clampLimit(limit: number | undefined): number {
  const value = limit ?? 100;
  if (!Number.isFinite(value)) return 100;
  return Math.min(Math.max(Math.trunc(value), 1), MAX_LIST_LIMIT);
}

/**
 * Forwarding is enabled only when BOTH the receiver and forwarding flags are
 * explicitly true AND neither existing delivery kill switch is engaged. Flags
 * default to false.
 */
function forwardingEnabled(): boolean {
  return (
    process.env['ARMA_RESEND_FORWARDING_ENABLED'] === 'true' &&
    process.env['ARMA_RESEND_WEBHOOK_ENABLED'] === 'true' &&
    process.env['API_HUB_OUTBOUND_DELIVERY_DISABLED'] !== 'true' &&
    process.env['API_HUB_CONNECTOR_DELIVERY_DISABLED'] !== 'true'
  );
}

// --- Durable helpers ---------------------------------------------------------

async function findOwnership(
  ctx: QueryCtx | MutationCtx,
  providerSourceId: string,
  providerMessageId: string,
) {
  return await ctx.db
    .query('providerMessageOwnership')
    .withIndex('by_provider_message', (q) =>
      q
        .eq('provider', PROVIDER)
        .eq('providerSourceId', providerSourceId)
        .eq('providerMessageId', providerMessageId),
    )
    .first();
}

async function findEventByProviderEvent(
  ctx: QueryCtx | MutationCtx,
  providerSourceId: string,
  providerEventId: string,
) {
  return await ctx.db
    .query('resendWebhookEvents')
    .withIndex('by_provider_event', (q) =>
      q
        .eq('provider', PROVIDER)
        .eq('providerSourceId', providerSourceId)
        .eq('providerEventId', providerEventId),
    )
    .first();
}

/**
 * Persist a bounded durable HELD/QUARANTINED/CONFLICT record. Idempotent per
 * (provider event id, payload hash, reason, status) so a provider retry of the
 * same rejected delivery does not multiply rows.
 */
async function recordQuarantine(
  ctx: MutationCtx,
  input: AcceptEventInput,
  reason: QuarantineReason,
  status: QuarantineStatus,
  serviceId?: string,
): Promise<void> {
  const existing = await ctx.db
    .query('resendWebhookQuarantine')
    .withIndex('by_provider_event', (q) =>
      q
        .eq('provider', PROVIDER)
        .eq('providerSourceId', input.providerSourceId)
        .eq('providerEventId', input.providerEventId),
    )
    .take(8);
  const duplicate = existing.find(
    (row) =>
      row.payloadHash === input.payloadHash && row.reason === reason && row.status === status,
  );
  if (duplicate) return;

  const quarantineId = newId('rwq');
  await ctx.db.insert('resendWebhookQuarantine', {
    quarantineId,
    provider: PROVIDER,
    providerSourceId: input.providerSourceId,
    providerEventId: input.providerEventId,
    providerMessageId: input.providerMessageId,
    payloadHash: input.payloadHash,
    eventType: input.eventType,
    senderDomain: input.senderDomain,
    occurredAt: input.occurredAt,
    receivedAt: input.receivedAt,
    ...(input.recipientDomain !== undefined ? { recipientDomain: input.recipientDomain } : {}),
    environment: input.environment,
    reason,
    status,
    ...(serviceId !== undefined ? { serviceId } : {}),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    expiresAt: input.receivedAt + QUARANTINE_RETENTION_MS,
  });
  await writeAuditEvent(ctx, {
    actor: 'resend-webhook-receiver',
    action: 'resend.webhook.event.quarantined',
    targetType: 'resendWebhookQuarantine',
    targetId: quarantineId,
    outcome: 'SUCCESS',
    metadata: {
      eventType: input.eventType,
      status,
      reason,
      environment: input.environment,
      ...(serviceId !== undefined ? { serviceId } : {}),
    },
  });
}

/**
 * Resolve the forwarding disposition for an owned event. Returns the endpoint
 * id (when one is configured) and whether a delivery should be enqueued. An
 * endpoint that is missing, inactive, not allowlisted, bound to a different
 * service, or not an allowed HTTPS destination is never forwarded to.
 */
async function resolveForwarding(
  ctx: MutationCtx,
  ownership: { destinationEndpointId?: string; serviceId: string },
): Promise<{
  endpointId?: string;
  enqueue: boolean;
  notAllowed: boolean;
  missingDestination: boolean;
}> {
  if (!forwardingEnabled()) {
    return { enqueue: false, notAllowed: false, missingDestination: false };
  }
  const endpointId = ownership.destinationEndpointId;
  if (endpointId === undefined) {
    // Forwarding is enabled but no destination is registered for this ownership
    // record: hold the scoped event without forwarding.
    return { enqueue: false, notAllowed: false, missingDestination: true };
  }
  const endpoint = await ctx.db
    .query('webhookEndpoints')
    .withIndex('by_endpointId', (q) => q.eq('endpointId', endpointId))
    .first();
  const allowed =
    endpoint !== undefined &&
    endpoint.active &&
    endpoint.allowListed &&
    endpoint.serviceId === ownership.serviceId &&
    isAllowedHttpsDestination(endpoint.url);
  if (!allowed) {
    return { endpointId, enqueue: false, notAllowed: true, missingDestination: false };
  }
  return { endpointId, enqueue: true, notAllowed: false, missingDestination: false };
}

/**
 * Core atomic acceptance. Runs inside a single Convex mutation transaction, so
 * concurrent duplicate deliveries are serialized by the database.
 */
async function acceptEventInternal(
  ctx: MutationCtx,
  input: AcceptEventInput,
  now: number,
): Promise<AcceptanceResult> {
  // 1. Idempotency / replay / conflict on verified source + Svix event id.
  const existingEvent = await findEventByProviderEvent(
    ctx,
    input.providerSourceId,
    input.providerEventId,
  );
  if (existingEvent !== null) {
    if (existingEvent.payloadHash === input.payloadHash) {
      return {
        status: 'DUPLICATE',
        eventId: existingEvent.eventId,
        forwardStatus: existingEvent.forwardStatus,
        ...(existingEvent.deliveryId !== undefined ? { deliveryId: existingEvent.deliveryId } : {}),
      };
    }
    await recordQuarantine(ctx, input, 'CONFLICTING_PAYLOAD', 'CONFLICT', existingEvent.serviceId);
    return { status: 'CONFLICT', reason: 'CONFLICTING_PAYLOAD' };
  }

  // 2. Environment binding. Fail closed when the deployment environment is not
  //    bound; quarantine a mismatch between the deployment and the event.
  const boundEnvironment = process.env['ARMA_ENVIRONMENT'];
  if (
    boundEnvironment !== 'DEVELOPMENT' &&
    boundEnvironment !== 'PREVIEW' &&
    boundEnvironment !== 'PRODUCTION'
  ) {
    fail('POLICY_DENIED', 'ARMA_ENVIRONMENT is not bound to a valid environment.');
  }
  if (boundEnvironment !== input.environment) {
    await recordQuarantine(ctx, input, 'ENVIRONMENT_MISMATCH', 'QUARANTINED');
    return { status: 'QUARANTINED', reason: 'ENVIRONMENT_MISMATCH' };
  }

  // 3. Ownership lookup. The webhook payload is never trusted for authority.
  const ownership = await findOwnership(ctx, input.providerSourceId, input.providerMessageId);
  if (ownership === null) {
    // Webhook-before-registration race: hold durably, never guess a tenant.
    await recordQuarantine(ctx, input, 'UNKNOWN_PROVIDER_MESSAGE', 'HELD');
    return { status: 'HELD', reason: 'UNKNOWN_PROVIDER_MESSAGE' };
  }
  if (ownership.status === 'REVOKED') {
    await recordQuarantine(ctx, input, 'OWNERSHIP_REVOKED', 'QUARANTINED', ownership.serviceId);
    return { status: 'QUARANTINED', reason: 'OWNERSHIP_REVOKED' };
  }
  if (ownership.expiresAt !== undefined && ownership.expiresAt <= now) {
    await recordQuarantine(ctx, input, 'OWNERSHIP_EXPIRED', 'QUARANTINED', ownership.serviceId);
    return { status: 'QUARANTINED', reason: 'OWNERSHIP_EXPIRED' };
  }
  if (ownership.environment !== input.environment) {
    await recordQuarantine(ctx, input, 'ENVIRONMENT_MISMATCH', 'QUARANTINED', ownership.serviceId);
    return { status: 'QUARANTINED', reason: 'ENVIRONMENT_MISMATCH' };
  }
  if (ownership.senderDomain !== input.senderDomain) {
    await recordQuarantine(ctx, input, 'DOMAIN_MISMATCH', 'QUARANTINED', ownership.serviceId);
    return { status: 'QUARANTINED', reason: 'DOMAIN_MISMATCH' };
  }
  const domainSystem = systemForSenderDomain(input.senderDomain);
  if (domainSystem === null || domainSystem !== ownership.systemId) {
    await recordQuarantine(ctx, input, 'SYSTEM_MISMATCH', 'QUARANTINED', ownership.serviceId);
    return { status: 'QUARANTINED', reason: 'SYSTEM_MISMATCH' };
  }
  if (
    ownership.scope === 'TENANT' &&
    (ownership.tenantId === undefined || ownership.tenantId.length === 0)
  ) {
    await recordQuarantine(ctx, input, 'TENANT_MISMATCH', 'QUARANTINED', ownership.serviceId);
    return { status: 'QUARANTINED', reason: 'TENANT_MISMATCH' };
  }

  // 4. Build the redacted, versioned normalized event. No subject, body, raw
  //    recipients, secrets, or unrelated tenant data is included.
  const normalized = {
    schemaVersion: NORMALIZED_SCHEMA_VERSION,
    provider: PROVIDER,
    providerEventId: input.providerEventId,
    providerMessageId: input.providerMessageId,
    systemId: ownership.systemId,
    scope: ownership.scope,
    ...(ownership.tenantId !== undefined ? { tenantId: ownership.tenantId } : {}),
    environment: ownership.environment,
    serviceId: ownership.serviceId,
    eventType: input.eventType,
    occurredAt: String(input.occurredAt),
    receivedAt: String(input.receivedAt),
    correlationId: ownership.correlationId,
    ...(ownership.causationId !== undefined ? { causationId: ownership.causationId } : {}),
    idempotencyKey: ownership.idempotencyKey,
    ...(input.recipientDomain !== undefined ? { recipientDomain: input.recipientDomain } : {}),
    ownershipId: ownership.ownershipId,
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  };
  const normalizedJson = JSON.stringify(normalized);

  // 5. Forwarding disposition (off by default).
  const forwarding = await resolveForwarding(ctx, ownership);
  let forwardStatus: ForwardStatus = 'NOT_ENQUEUED';
  if (forwarding.missingDestination) {
    forwardStatus = 'HELD_NO_DESTINATION';
  } else if (forwarding.notAllowed) {
    forwardStatus = 'HELD_NO_DESTINATION';
    await recordQuarantine(
      ctx,
      input,
      'DESTINATION_NOT_ALLOWED',
      'QUARANTINED',
      ownership.serviceId,
    );
  } else if (forwarding.enqueue) {
    forwardStatus = 'ENQUEUED';
  }

  // 6. Persist the accepted event and enqueue a delivery when forwarding.
  const eventId = newId('rwe');
  const deliveryId = forwarding.enqueue ? newId('dlv') : undefined;
  await ctx.db.insert('resendWebhookEvents', {
    eventId,
    provider: PROVIDER,
    providerSourceId: input.providerSourceId,
    providerEventId: input.providerEventId,
    providerMessageId: input.providerMessageId,
    payloadHash: input.payloadHash,
    eventType: input.eventType,
    systemId: ownership.systemId,
    scope: ownership.scope,
    ...(ownership.tenantId !== undefined ? { tenantId: ownership.tenantId } : {}),
    environment: ownership.environment,
    serviceId: ownership.serviceId,
    ownershipId: ownership.ownershipId,
    correlationId: ownership.correlationId,
    ...(ownership.causationId !== undefined ? { causationId: ownership.causationId } : {}),
    idempotencyKey: ownership.idempotencyKey,
    occurredAt: input.occurredAt,
    receivedAt: input.receivedAt,
    ...(input.recipientDomain !== undefined ? { recipientDomain: input.recipientDomain } : {}),
    normalizedJson,
    status: 'ACCEPTED',
    forwardStatus,
    ...(forwarding.endpointId !== undefined
      ? { destinationEndpointId: forwarding.endpointId }
      : {}),
    ...(deliveryId !== undefined ? { deliveryId } : {}),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
    expiresAt: now + EVENT_RETENTION_MS,
  });

  if (forwarding.enqueue && forwarding.endpointId !== undefined && deliveryId !== undefined) {
    await ctx.db.insert('webhookDeliveries', {
      deliveryId,
      endpointId: forwarding.endpointId,
      eventId,
      status: 'PENDING',
      attemptCount: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }

  await writeAuditEvent(ctx, {
    actor: 'resend-webhook-receiver',
    action: 'resend.webhook.event.accepted',
    targetType: 'resendWebhookEvents',
    targetId: eventId,
    outcome: 'SUCCESS',
    correlationId: ownership.correlationId,
    metadata: {
      eventType: input.eventType,
      eventId,
      serviceId: ownership.serviceId,
      systemId: ownership.systemId,
      environment: ownership.environment,
      scope: ownership.scope,
      status: 'ACCEPTED',
      reason: 'OK',
      forwardStatus,
      ...(ownership.tenantId !== undefined ? { tenantId: ownership.tenantId } : {}),
    },
  });

  return {
    status: 'ACCEPTED',
    eventId,
    forwardStatus,
    ...(deliveryId !== undefined ? { deliveryId } : {}),
  };
}

// --- Ownership registration --------------------------------------------------

const ownershipRegistrationArgs = {
  providerSourceId: v.string(),
  providerMessageId: v.string(),
  systemId: resendSystemValidator,
  scope: resendOwnershipScopeValidator,
  tenantId: v.optional(v.string()),
  environment: environmentValidator,
  serviceId: v.string(),
  messageRef: v.string(),
  correlationId: v.string(),
  causationId: v.optional(v.string()),
  idempotencyKey: v.string(),
  senderDomain: v.string(),
  destinationEndpointId: v.optional(v.string()),
  expiresAt: v.optional(v.number()),
};

const ownershipRegistrationResultValidator = v.object({
  ownershipId: v.string(),
  status: v.union(v.literal('CREATED'), v.literal('EXISTING')),
  reconciledEventIds: v.array(v.string()),
});

/**
 * Register a trusted provider-message ownership binding. Verifies that the
 * service owns the tenant/system/environment and sender domain before accepting
 * the binding, rejects collisions and forged mappings, and reconciles any HELD
 * events that arrived before registration.
 */
async function performRegistration(
  ctx: MutationCtx,
  args: OwnershipRegistrationArgs,
  authz: AuthorizationContext | null,
  now: number,
): Promise<{ ownershipId: string; status: 'CREATED' | 'EXISTING'; reconciledEventIds: string[] }> {
  if (!isOpaqueId(args.providerSourceId)) fail('VALIDATION_FAILED', 'Invalid providerSourceId.');
  if (!isOpaqueId(args.providerMessageId)) fail('VALIDATION_FAILED', 'Invalid providerMessageId.');
  if (!isOpaqueId(args.messageRef)) fail('VALIDATION_FAILED', 'Invalid messageRef.');
  if (args.destinationEndpointId !== undefined && !isOpaqueId(args.destinationEndpointId)) {
    fail('VALIDATION_FAILED', 'Invalid destinationEndpointId.');
  }
  if (!isServiceId(args.serviceId)) fail('VALIDATION_FAILED', 'Invalid serviceId.');
  if (!isCorrelationId(args.correlationId)) fail('VALIDATION_FAILED', 'Invalid correlationId.');
  if (args.causationId !== undefined && !isCorrelationId(args.causationId)) {
    fail('VALIDATION_FAILED', 'Invalid causationId.');
  }
  if (!isIdempotencyKey(args.idempotencyKey)) fail('VALIDATION_FAILED', 'Invalid idempotencyKey.');
  if (args.expiresAt !== undefined) {
    if (!Number.isFinite(args.expiresAt) || args.expiresAt <= now) {
      fail('VALIDATION_FAILED', 'expiresAt must be a future timestamp.');
    }
  }
  if (systemForSenderDomain(args.senderDomain) !== args.systemId) {
    fail('VALIDATION_FAILED', 'Sender domain is not consistent with the declared system.');
  }

  // Durable service ownership proof.
  const service = await ctx.db
    .query('services')
    .withIndex('by_serviceId', (q) => q.eq('serviceId', args.serviceId))
    .first();
  if (service === null) fail('NOT_FOUND', 'Service not found.');
  if (service.environment !== args.environment) {
    fail('FORBIDDEN', 'Service is not in the requested environment.');
  }
  if (service.killSwitchEngaged) {
    fail('KILL_SWITCH_ENGAGED', 'Service kill switch is engaged.');
  }
  if (service.systemId !== args.systemId) {
    fail('FORBIDDEN', 'Service does not belong to the declared system.');
  }

  const system = await ctx.db
    .query('systems')
    .withIndex('by_systemId', (q) => q.eq('systemId', args.systemId))
    .first();
  if (system === null) fail('NOT_FOUND', 'System not found.');
  if (system.environment !== args.environment) {
    fail('FORBIDDEN', 'System is not in the requested environment.');
  }
  if (!productMatchesSystemSlug(args.systemId, system.slug)) {
    fail('VALIDATION_FAILED', 'System does not match the declared product.');
  }

  if (args.scope === 'TENANT') {
    if (args.tenantId === undefined || args.tenantId.length === 0) {
      fail('VALIDATION_FAILED', 'A tenant-scoped ownership requires a tenantId.');
    }
    if (!isOpaqueId(args.tenantId)) fail('VALIDATION_FAILED', 'Invalid tenantId.');
    if (!service.authorizedTenantIds.includes(args.tenantId)) {
      fail('FORBIDDEN', 'Service is not authorized for this tenant.');
    }
    if (authz !== null) requireTenantScope(authz, args.tenantId);
  } else if (args.tenantId !== undefined) {
    fail('VALIDATION_FAILED', 'A system-scoped ownership must not carry a tenantId.');
  }
  if (authz !== null) requireSystemScope(authz, args.systemId);

  // Destination endpoint, when supplied, must be active, allowlisted, bound to
  // the same service, and an allowed HTTPS destination.
  if (args.destinationEndpointId !== undefined) {
    const endpoint = await ctx.db
      .query('webhookEndpoints')
      .withIndex('by_endpointId', (q) => q.eq('endpointId', args.destinationEndpointId as string))
      .first();
    if (endpoint === null) fail('VALIDATION_FAILED', 'Destination endpoint not found.');
    if (!endpoint.active) fail('VALIDATION_FAILED', 'Destination endpoint is not active.');
    if (!endpoint.allowListed) {
      fail('VALIDATION_FAILED', 'Destination endpoint is not allowlisted.');
    }
    if (endpoint.serviceId !== args.serviceId) {
      fail('FORBIDDEN', 'Destination endpoint is not bound to this service.');
    }
    if (!isAllowedHttpsDestination(endpoint.url)) {
      fail('VALIDATION_FAILED', 'Destination endpoint URL is not an allowed HTTPS destination.');
    }
  }

  // Idempotency-key collision: a key may not be reused for a different message.
  const byKey = await ctx.db
    .query('providerMessageOwnership')
    .withIndex('by_idempotencyKey', (q) => q.eq('idempotencyKey', args.idempotencyKey))
    .first();
  if (
    byKey !== null &&
    (byKey.providerSourceId !== args.providerSourceId ||
      byKey.providerMessageId !== args.providerMessageId)
  ) {
    fail(
      'IDEMPOTENCY_CONFLICT',
      'idempotencyKey is already bound to a different provider message.',
    );
  }

  // Existing binding for the same provider message.
  const existing = await findOwnership(ctx, args.providerSourceId, args.providerMessageId);
  if (existing !== null) {
    const identical =
      existing.systemId === args.systemId &&
      existing.scope === args.scope &&
      existing.tenantId === args.tenantId &&
      existing.environment === args.environment &&
      existing.serviceId === args.serviceId &&
      existing.messageRef === args.messageRef &&
      existing.correlationId === args.correlationId &&
      existing.causationId === args.causationId &&
      existing.idempotencyKey === args.idempotencyKey &&
      existing.senderDomain === args.senderDomain &&
      existing.destinationEndpointId === args.destinationEndpointId &&
      existing.expiresAt === args.expiresAt;
    if (!identical) {
      fail('CONFLICT', 'A different ownership binding already exists for this provider message.');
    }
    return { ownershipId: existing.ownershipId, status: 'EXISTING', reconciledEventIds: [] };
  }

  const ownershipId = newId('pmo');
  await ctx.db.insert('providerMessageOwnership', {
    ownershipId,
    provider: PROVIDER,
    providerSourceId: args.providerSourceId,
    providerMessageId: args.providerMessageId,
    systemId: args.systemId,
    scope: args.scope,
    ...(args.tenantId !== undefined ? { tenantId: args.tenantId } : {}),
    environment: args.environment,
    serviceId: args.serviceId,
    messageRef: args.messageRef,
    correlationId: args.correlationId,
    ...(args.causationId !== undefined ? { causationId: args.causationId } : {}),
    idempotencyKey: args.idempotencyKey,
    senderDomain: args.senderDomain,
    ...(args.destinationEndpointId !== undefined
      ? { destinationEndpointId: args.destinationEndpointId }
      : {}),
    status: 'ACTIVE',
    registeredAt: now,
    ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  });
  await writeAuditEvent(ctx, {
    actor: 'resend-ownership-registry',
    action: 'resend.ownership.registered',
    targetType: 'providerMessageOwnership',
    targetId: ownershipId,
    outcome: 'SUCCESS',
    correlationId: args.correlationId,
    metadata: {
      systemId: args.systemId,
      serviceId: args.serviceId,
      environment: args.environment,
      scope: args.scope,
      status: 'ACTIVE',
      ...(args.tenantId !== undefined ? { tenantId: args.tenantId } : {}),
    },
  });

  // Reconcile any HELD events that arrived before ownership was registered.
  const reconciledEventIds: string[] = [];
  const pending = await ctx.db
    .query('resendWebhookQuarantine')
    .withIndex('by_provider_message', (q) =>
      q
        .eq('providerSourceId', args.providerSourceId)
        .eq('providerMessageId', args.providerMessageId),
    )
    .take(MAX_RECONCILE_ROWS);
  for (const row of pending) {
    if (row.status !== 'HELD') continue;
    const result = await acceptEventInternal(
      ctx,
      {
        providerSourceId: row.providerSourceId,
        providerEventId: row.providerEventId,
        providerMessageId: row.providerMessageId,
        payloadHash: row.payloadHash,
        eventType: row.eventType,
        senderDomain: row.senderDomain,
        occurredAt: row.occurredAt,
        ...(row.recipientDomain !== undefined ? { recipientDomain: row.recipientDomain } : {}),
        receivedAt: row.receivedAt,
        environment: row.environment,
      },
      now,
    );
    if (
      (result.status === 'ACCEPTED' || result.status === 'DUPLICATE') &&
      result.eventId !== undefined
    ) {
      await ctx.db.patch(row._id, {
        status: 'RESOLVED',
        resolvedEventId: result.eventId,
        resolvedAt: now,
      });
      reconciledEventIds.push(result.eventId);
    }
  }

  return { ownershipId, status: 'CREATED', reconciledEventIds };
}

/** Identity-bound ownership registration (internal callers with a principal). */
export const registerProviderMessageOwnership = internalMutation({
  args: ownershipRegistrationArgs,
  returns: ownershipRegistrationResultValidator,
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireServiceBinding(authz, args.serviceId);
    requireEnvironment(authz, args.environment);
    const now = Date.now();
    return await performRegistration(ctx, args, authz, now);
  },
});

/**
 * Boundary-delegated ownership registration. The HTTP boundary has no user
 * identity, so it authenticates with a bearer token and delegates through the
 * existing service-delegation primitive (`ARMA_RESEND_OWNERSHIP_SERVICE_ID`).
 */
export const registerProviderMessageOwnershipFromBoundary = internalMutation({
  args: { boundaryServiceId: v.string(), ...ownershipRegistrationArgs },
  returns: ownershipRegistrationResultValidator,
  handler: async (ctx, args) => {
    const { boundaryServiceId, ...registration } = args;
    await requireServiceDelegation(
      ctx,
      boundaryServiceId,
      registration.serviceId,
      registration.environment,
    );
    const now = Date.now();
    return await performRegistration(ctx, registration, null, now);
  },
});

// --- Provider-facing acceptance ---------------------------------------------

const acceptanceResultValidator = v.object({
  status: resendAcceptanceStatusValidator,
  eventId: v.optional(v.string()),
  reason: v.optional(resendQuarantineReasonValidator),
  forwardStatus: v.optional(resendForwardStatusValidator),
  deliveryId: v.optional(v.string()),
});

/**
 * Accept one verified Resend webhook event. Called only by the HTTP boundary
 * after the Svix signature has been verified against the raw request body.
 */
export const acceptVerifiedResendEvent = internalMutation({
  args: {
    providerSourceId: v.string(),
    providerEventId: v.string(),
    providerMessageId: v.string(),
    payloadHash: v.string(),
    eventType: v.string(),
    senderDomain: v.string(),
    occurredAt: v.number(),
    recipientDomain: v.optional(v.string()),
    receivedAt: v.number(),
    environment: environmentValidator,
  },
  returns: acceptanceResultValidator,
  handler: async (ctx, args) => {
    if (!isOpaqueId(args.providerSourceId)) fail('VALIDATION_FAILED', 'Invalid providerSourceId.');
    if (!isOpaqueId(args.providerEventId)) fail('VALIDATION_FAILED', 'Invalid providerEventId.');
    if (!isOpaqueId(args.providerMessageId))
      fail('VALIDATION_FAILED', 'Invalid providerMessageId.');
    if (!isSha256Hex(args.payloadHash)) fail('VALIDATION_FAILED', 'Invalid payloadHash.');
    if (!isSupportedResendEventType(args.eventType)) {
      fail('VALIDATION_FAILED', 'Unsupported Resend event type.');
    }
    if (typeof args.senderDomain !== 'string' || args.senderDomain.length === 0) {
      fail('VALIDATION_FAILED', 'Invalid senderDomain.');
    }
    if (!Number.isFinite(args.occurredAt)) fail('VALIDATION_FAILED', 'Invalid occurredAt.');
    if (!Number.isFinite(args.receivedAt)) fail('VALIDATION_FAILED', 'Invalid receivedAt.');
    if (args.recipientDomain !== undefined && typeof args.recipientDomain !== 'string') {
      fail('VALIDATION_FAILED', 'Invalid recipientDomain.');
    }
    const now = Date.now();
    return await acceptEventInternal(
      ctx,
      {
        providerSourceId: args.providerSourceId,
        providerEventId: args.providerEventId,
        providerMessageId: args.providerMessageId,
        payloadHash: args.payloadHash,
        eventType: args.eventType,
        senderDomain: args.senderDomain,
        occurredAt: args.occurredAt,
        ...(args.recipientDomain !== undefined ? { recipientDomain: args.recipientDomain } : {}),
        receivedAt: args.receivedAt,
        environment: args.environment,
      },
      now,
    );
  },
});

// --- Revocation, inspection, and retention ----------------------------------

export const revokeProviderMessageOwnership = internalMutation({
  args: { ownershipId: v.string(), reason: v.optional(v.string()) },
  returns: v.object({
    ownershipId: v.string(),
    status: resendOwnershipStatusValidator,
  }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    if (!isOpaqueId(args.ownershipId)) fail('VALIDATION_FAILED', 'Invalid ownershipId.');
    const record = await ctx.db
      .query('providerMessageOwnership')
      .withIndex('by_ownershipId', (q) => q.eq('ownershipId', args.ownershipId))
      .first();
    if (record === null) fail('NOT_FOUND', 'Ownership record not found.');
    requireServiceBinding(authz, record.serviceId);
    requireEnvironment(authz, record.environment);
    if (record.status === 'REVOKED') {
      return { ownershipId: record.ownershipId, status: 'REVOKED' };
    }
    await ctx.db.patch(record._id, { status: 'REVOKED' });
    await writeAuditEvent(ctx, {
      actor: 'resend-ownership-registry',
      action: 'resend.ownership.revoked',
      targetType: 'providerMessageOwnership',
      targetId: record.ownershipId,
      outcome: 'SUCCESS',
      correlationId: record.correlationId,
      metadata: {
        serviceId: record.serviceId,
        systemId: record.systemId,
        environment: record.environment,
        status: 'REVOKED',
      },
    });
    return { ownershipId: record.ownershipId, status: 'REVOKED' };
  },
});

export const getOwnershipByProviderMessage = internalQuery({
  args: { providerSourceId: v.string(), providerMessageId: v.string() },
  returns: v.union(providerMessageOwnershipDoc, v.null()),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    const record = await findOwnership(ctx, args.providerSourceId, args.providerMessageId);
    if (record === null) return null;
    if (authz.principalType === 'SERVICE') {
      if (authz.principalId !== record.serviceId) {
        fail('FORBIDDEN', 'The caller is not authorized for this ownership record.');
      }
    } else if (!authz.global && !authz.serviceIds.has(record.serviceId)) {
      fail('FORBIDDEN', 'The caller is not authorized for this ownership record.');
    }
    return record;
  },
});

export const listResendWebhookEvents = internalQuery({
  args: { serviceId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(resendWebhookEventDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireServiceScope(authz, args.serviceId);
    const limit = clampLimit(args.limit);
    const rows = await ctx.db
      .query('resendWebhookEvents')
      .withIndex('by_serviceId', (q) => q.eq('serviceId', args.serviceId))
      .take(limit);
    return filterByServiceScope(authz, rows, (row) => row.serviceId);
  },
});

export const listResendWebhookQuarantine = internalQuery({
  args: { environment: environmentValidator, limit: v.optional(v.number()) },
  returns: v.array(resendWebhookQuarantineDoc),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    requireEnvironment(authz, args.environment);
    const limit = clampLimit(args.limit);
    const rows = await ctx.db
      .query('resendWebhookQuarantine')
      .withIndex('by_environment', (q) => q.eq('environment', args.environment))
      .take(limit);
    if (authz.global) return rows;
    if (authz.principalType === 'SERVICE') {
      return rows.filter((row) => row.serviceId === authz.principalId);
    }
    return rows.filter((row) => row.serviceId !== undefined && authz.serviceIds.has(row.serviceId));
  },
});

export const purgeExpiredResendWebhooks = internalMutation({
  args: { now: v.number(), limit: v.optional(v.number()) },
  returns: v.object({ eventsPurged: v.number(), quarantinePurged: v.number() }),
  handler: async (ctx, args) => {
    const authz = await requireAuthorizationContext(ctx);
    if (!authz.global) {
      fail('FORBIDDEN', 'Only a global administrator may purge expired webhook records.');
    }
    if (!Number.isFinite(args.now)) fail('VALIDATION_FAILED', 'Invalid now.');
    const limit = clampLimit(args.limit);
    const events = await ctx.db
      .query('resendWebhookEvents')
      .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
      .take(limit);
    for (const row of events) {
      await ctx.db.delete(row._id);
    }
    const quarantine = await ctx.db
      .query('resendWebhookQuarantine')
      .withIndex('by_expiresAt', (q) => q.lte('expiresAt', args.now))
      .take(limit);
    for (const row of quarantine) {
      await ctx.db.delete(row._id);
    }
    return { eventsPurged: events.length, quarantinePurged: quarantine.length };
  },
});
