// ARMA API Hub — shared Resend webhook contracts (Phase 9, Chat 3).
//
// The API Hub is the SINGLE centralized receiver for Resend delivery webhooks
// for the three FSTS products:
//
//   * QUALIVANTA   -> qualivanta.tech
//   * REGIVANTA    -> regivanta.com
//   * OPERON CRM   -> operoncrm.com
//
// The webhook payload is NEVER trusted for tenant authority. The From domain is
// only a consistency check; ownership of a provider message is established by a
// durable, authenticated `providerMessageOwnership` record registered by the
// sending system. Every contract below is strict (unknown keys reject) and
// carries explicit non-claims: the Hub never claims compliance or certification.
//
// No secret material, raw email payload, subject, body, or raw recipient
// address appears in any normalized event or ownership record.

import { z } from 'zod';
import {
  correlationIdSchema,
  environmentSchema,
  idempotencyKeySchema,
  opaqueIdSchema,
  schemaVersionSchema,
  serviceIdSchema,
  timestampSchema,
} from './primitives.js';

/** Route path of the centralized Resend webhook receiver. */
export const RESEND_WEBHOOK_PATH = '/v1/webhooks/resend';

/** Route path used by sending systems to register provider-message ownership. */
export const RESEND_OWNERSHIP_REGISTRATION_PATH = '/v1/webhooks/resend/ownership';

/** The exact Resend event subscriptions the Hub accepts. */
export const RESEND_SUPPORTED_EVENT_TYPES = [
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.failed',
  'email.delivery_delayed',
] as const;

export const resendEventTypeSchema = z.enum(RESEND_SUPPORTED_EVENT_TYPES);
export type ResendEventType = z.infer<typeof resendEventTypeSchema>;

/** The three FSTS product systems served by the shared receiver. */
export const resendSystemSchema = z.enum(['QUALIVANTA', 'REGIVANTA', 'OPERON_CRM']);
export type ResendSystem = z.infer<typeof resendSystemSchema>;

/** Exact normalized From-domain allowlist. */
export const resendSenderDomainSchema = z.enum([
  'qualivanta.tech',
  'regivanta.com',
  'operoncrm.com',
]);
export type ResendSenderDomain = z.infer<typeof resendSenderDomainSchema>;

/**
 * Domain -> system consistency map. A domain is ONLY a consistency check and is
 * never tenant authority; the durable ownership record is authoritative.
 */
export const RESEND_SENDER_DOMAIN_TO_SYSTEM: Readonly<Record<ResendSenderDomain, ResendSystem>> =
  Object.freeze({
    'qualivanta.tech': 'QUALIVANTA',
    'regivanta.com': 'REGIVANTA',
    'operoncrm.com': 'OPERON_CRM',
  });

/** Whether an ownership binding is tenant-scoped or explicitly system-level. */
export const resendOwnershipScopeSchema = z.enum(['TENANT', 'SYSTEM']);
export type ResendOwnershipScope = z.infer<typeof resendOwnershipScopeSchema>;

/** Ownership lifecycle. Only ACTIVE bindings authorize routing. */
export const resendOwnershipStatusSchema = z.enum(['ACTIVE', 'REVOKED']);
export type ResendOwnershipStatus = z.infer<typeof resendOwnershipStatusSchema>;

/** Durable state of a verified webhook event. */
export const resendWebhookStatusSchema = z.enum(['ACCEPTED', 'HELD', 'QUARANTINED']);
export type ResendWebhookStatus = z.infer<typeof resendWebhookStatusSchema>;

/** Forwarding disposition for an accepted event. */
export const resendForwardStatusSchema = z.enum([
  'NOT_ENQUEUED',
  'ENQUEUED',
  'HELD_NO_DESTINATION',
]);
export type ResendForwardStatus = z.infer<typeof resendForwardStatusSchema>;

/** Result of accepting one verified webhook delivery. */
export const resendAcceptanceStatusSchema = z.enum([
  'ACCEPTED',
  'DUPLICATE',
  'HELD',
  'QUARANTINED',
  'CONFLICT',
]);
export type ResendAcceptanceStatus = z.infer<typeof resendAcceptanceStatusSchema>;

/** Closed set of reasons a verified event is held or quarantined. */
export const resendQuarantineReasonSchema = z.enum([
  'UNKNOWN_PROVIDER_MESSAGE',
  'OWNERSHIP_REVOKED',
  'OWNERSHIP_EXPIRED',
  'ENVIRONMENT_MISMATCH',
  'DOMAIN_MISMATCH',
  'SYSTEM_MISMATCH',
  'TENANT_MISMATCH',
  'CONFLICTING_PAYLOAD',
  'DESTINATION_NOT_ALLOWED',
]);
export type ResendQuarantineReason = z.infer<typeof resendQuarantineReasonSchema>;

/** Durable quarantine/held/conflict record state. */
export const resendQuarantineStatusSchema = z.enum(['HELD', 'QUARANTINED', 'CONFLICT', 'RESOLVED']);
export type ResendQuarantineStatus = z.infer<typeof resendQuarantineStatusSchema>;

/** Schema version of the normalized redacted Resend event. */
export const RESEND_NORMALIZED_EVENT_SCHEMA_VERSION = '1.0.0';

/**
 * Authenticated contract used by a sending system to register the provider
 * message id returned by its existing Resend send response. The Hub verifies
 * the service owns the tenant/system/environment and sender domain before
 * accepting the binding.
 */
export const providerMessageOwnershipRegistrationSchema = z.strictObject({
  providerSourceId: opaqueIdSchema,
  providerMessageId: opaqueIdSchema,
  systemId: resendSystemSchema,
  scope: resendOwnershipScopeSchema,
  tenantId: opaqueIdSchema.optional(),
  environment: environmentSchema,
  serviceId: serviceIdSchema,
  messageRef: opaqueIdSchema,
  correlationId: correlationIdSchema,
  causationId: correlationIdSchema.optional(),
  idempotencyKey: idempotencyKeySchema,
  senderDomain: resendSenderDomainSchema,
  destinationEndpointId: opaqueIdSchema.optional(),
  expiresAt: timestampSchema.optional(),
});
export type ProviderMessageOwnershipRegistration = z.infer<
  typeof providerMessageOwnershipRegistrationSchema
>;

/** Durable ownership binding: provider account/source + provider message id. */
export const providerMessageOwnershipSchema = z.strictObject({
  ownershipId: opaqueIdSchema,
  provider: z.literal('RESEND'),
  providerSourceId: opaqueIdSchema,
  providerMessageId: opaqueIdSchema,
  systemId: resendSystemSchema,
  scope: resendOwnershipScopeSchema,
  tenantId: opaqueIdSchema.optional(),
  environment: environmentSchema,
  serviceId: serviceIdSchema,
  messageRef: opaqueIdSchema,
  correlationId: correlationIdSchema,
  causationId: correlationIdSchema.optional(),
  idempotencyKey: idempotencyKeySchema,
  senderDomain: resendSenderDomainSchema,
  destinationEndpointId: opaqueIdSchema.optional(),
  status: resendOwnershipStatusSchema,
  registeredAt: timestampSchema,
  expiresAt: timestampSchema.optional(),
  complianceClaim: z.literal('NONE'),
  certificationClaim: z.literal('NONE'),
});
export type ProviderMessageOwnership = z.infer<typeof providerMessageOwnershipSchema>;

/**
 * Redacted, versioned normalized event delivered to the owning system. It never
 * carries subject, body, raw recipients, secrets, or unrelated tenant data.
 */
export const normalizedResendEventSchema = z.strictObject({
  schemaVersion: schemaVersionSchema,
  provider: z.literal('RESEND'),
  providerEventId: opaqueIdSchema,
  providerMessageId: opaqueIdSchema,
  systemId: resendSystemSchema,
  scope: resendOwnershipScopeSchema,
  tenantId: opaqueIdSchema.optional(),
  environment: environmentSchema,
  serviceId: serviceIdSchema,
  eventType: resendEventTypeSchema,
  occurredAt: timestampSchema,
  receivedAt: timestampSchema,
  correlationId: correlationIdSchema,
  causationId: correlationIdSchema.optional(),
  idempotencyKey: idempotencyKeySchema,
  /** Minimum safe recipient association: the recipient domain only. */
  recipientDomain: z
    .string()
    .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/)
    .optional(),
  ownershipId: opaqueIdSchema,
  complianceClaim: z.literal('NONE'),
  certificationClaim: z.literal('NONE'),
});
export type NormalizedResendEvent = z.infer<typeof normalizedResendEventSchema>;

/** Result returned to the provider-facing receiver. */
export const resendWebhookAcceptanceResultSchema = z.strictObject({
  status: resendAcceptanceStatusSchema,
  eventId: opaqueIdSchema.optional(),
  reason: resendQuarantineReasonSchema.optional(),
});
export type ResendWebhookAcceptanceResult = z.infer<typeof resendWebhookAcceptanceResultSchema>;
