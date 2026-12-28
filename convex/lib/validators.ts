// Shared Convex validators for the ARMA API Hub control plane.
//
// These mirror the canonical enums defined in `@arma/contracts` so that the
// Convex data model and the shared TypeScript contracts stay aligned. They are
// intentionally strict: unknown values are rejected at the database boundary.

import { v } from 'convex/values';

/** Product / service lifecycle. */
export const lifecycleValidator = v.union(
  v.literal('DRAFT'),
  v.literal('DEVELOPMENT'),
  v.literal('TEST'),
  v.literal('PILOT'),
  v.literal('ACTIVE'),
  v.literal('PAUSED'),
  v.literal('DEPRECATED'),
  v.literal('RETIRED'),
);

/** Ownership classification. PlayRaise is CLIENT_OWNED, never FSTS_OWNED. */
export const ownershipValidator = v.union(
  v.literal('FSTS_OWNED'),
  v.literal('CLIENT_OWNED'),
  v.literal('PARTNER_OWNED'),
);

/** Data classification, ordered PUBLIC < INTERNAL < CONFIDENTIAL < PROTECTED < REGULATED. */
export const classificationValidator = v.union(
  v.literal('PUBLIC'),
  v.literal('INTERNAL'),
  v.literal('CONFIDENTIAL'),
  v.literal('PROTECTED'),
  v.literal('REGULATED'),
);

/** Deployment environment. */
export const environmentValidator = v.union(
  v.literal('DEVELOPMENT'),
  v.literal('PREVIEW'),
  v.literal('PRODUCTION'),
);

/** Credential lifecycle state. Key material is never stored here. */
export const credentialStateValidator = v.union(
  v.literal('PENDING'),
  v.literal('ACTIVE'),
  v.literal('ROTATING'),
  v.literal('REVOKED'),
  v.literal('RETIRED'),
);

/** Webhook delivery status. */
export const deliveryStatusValidator = v.union(
  v.literal('PENDING'),
  v.literal('IN_PROGRESS'),
  v.literal('DELIVERED'),
  v.literal('FAILED'),
  v.literal('DEAD_LETTERED'),
  v.literal('HELD'),
);

/** Failure classification for retry decisions. */
export const failureClassValidator = v.union(
  v.literal('CLEAN_RETRYABLE'),
  v.literal('AMBIGUOUS'),
  v.literal('TERMINAL'),
);

/**
 * Failure classification used by cost/retry-waste accounting. Kept distinct
 * from the webhook delivery `failureClassValidator` so the normalized cost
 * contract (`apiHub.retryWasteRecorded`) and the stored record agree exactly.
 */
export const costFailureClassValidator = v.union(
  v.literal('TRANSIENT'),
  v.literal('PERMANENT'),
  v.literal('TIMEOUT'),
  v.literal('RATE_LIMITED'),
  v.literal('UNKNOWN'),
);

/** Connector health status. */
export const connectorStatusValidator = v.union(
  v.literal('HEALTHY'),
  v.literal('DEGRADED'),
  v.literal('UNHEALTHY'),
  v.literal('UNKNOWN'),
);

/** Incident severity. */
export const incidentSeverityValidator = v.union(
  v.literal('INFO'),
  v.literal('WARNING'),
  v.literal('CRITICAL'),
);

/** Incident status. */
export const incidentStatusValidator = v.union(
  v.literal('OPEN'),
  v.literal('ACKNOWLEDGED'),
  v.literal('RESOLVED'),
);

/** Kill-switch scope. */
export const killSwitchScopeValidator = v.union(
  v.literal('CONNECTOR'),
  v.literal('SERVICE'),
  v.literal('CONTROL_PLANE'),
);

/** Contract kind. */
export const contractKindValidator = v.union(
  v.literal('API'),
  v.literal('EVENT'),
  v.literal('WEBHOOK'),
  v.literal('RECEIPT'),
);

/** Contract version status. */
export const contractStatusValidator = v.union(
  v.literal('DRAFT'),
  v.literal('PUBLISHED'),
  v.literal('DEPRECATED'),
  v.literal('RETIRED'),
);

/** Idempotency outcome. */
export const idempotencyStatusValidator = v.union(
  v.literal('FRESH'),
  v.literal('DUPLICATE'),
  v.literal('CONFLICT'),
);

/** Audit outcome. */
export const auditOutcomeValidator = v.union(
  v.literal('SUCCESS'),
  v.literal('DENIED'),
  v.literal('FAILURE'),
);

// --- Cost and Usage Guard ---

/** Authoritative source hub for a cost event. */
export const sourceHubValidator = v.union(
  v.literal('ARMA_API_HUB'),
  v.literal('FSTS_AI_HUB'),
  v.literal('REGIVANTA'),
);

/** Unit type for a measured usage quantity. */
export const usageUnitValidator = v.union(
  v.literal('REQUEST'),
  v.literal('TOKEN'),
  v.literal('BYTE'),
  v.literal('SECOND'),
  v.literal('CALL'),
  v.literal('DELIVERY'),
  v.literal('RETRY'),
  v.literal('STORAGE_BYTE_MONTH'),
);

/** Whether a cost amount is an estimate or finalized. */
export const costStatusValidator = v.union(v.literal('ESTIMATED'), v.literal('FINALIZED'));

/** Budget / quota threshold status. */
export const thresholdStatusValidator = v.union(
  v.literal('OK'),
  v.literal('WARNING'),
  v.literal('THROTTLED'),
  v.literal('BLOCKED'),
);

/** Cost anomaly status. */
export const anomalyStatusValidator = v.union(
  v.literal('OPEN'),
  v.literal('ACKNOWLEDGED'),
  v.literal('RESOLVED'),
  v.literal('FALSE_POSITIVE'),
);

/** Vendor shutdown control status. */
export const shutdownStatusValidator = v.union(v.literal('ACTIVE'), v.literal('RELEASED'));

/** Optimization decision kind. */
export const optimizationKindValidator = v.union(
  v.literal('DEDUPLICATION'),
  v.literal('IDEMPOTENCY'),
  v.literal('CACHE'),
  v.literal('BATCHING'),
  v.literal('RETRY_CEILING'),
  v.literal('BACKOFF'),
  v.literal('CIRCUIT_BREAKER'),
  v.literal('WEBHOOK_CONSOLIDATION'),
  v.literal('REQUEST_COALESCING'),
  v.literal('QUOTA_AWARE_ROUTING'),
  v.literal('PAYLOAD_SIZE_CONTROL'),
  v.literal('UNUSED_CONNECTOR_DETECTION'),
  v.literal('THROTTLING'),
  v.literal('HARD_BLOCK'),
);

/** Cost export target. */
export const costExportTargetValidator = v.union(v.literal('REGIVANTA'), v.literal('AI_HUB'));

/** Ambiguous-delivery reconciliation status. */
export const costReconciliationStatusValidator = v.union(v.literal('OPEN'), v.literal('RESOLVED'));

/** How an ambiguous vendor delivery was resolved. */
export const costReconciliationResolutionValidator = v.union(
  v.literal('CONFIRMED_CHARGED'),
  v.literal('CONFIRMED_NOT_CHARGED'),
  v.literal('DUPLICATE_SUPPRESSED'),
);

/**
 * How a QUARANTINED governed job is reconciled (Phase 9, Chat 3).
 *
 * A quarantined job is an AMBIGUOUS delivery: the Hub cannot tell whether the
 * external side effect was applied. Reconciliation never guesses. The operator
 * (or the reconciler that observed the external system) must state which of the
 * three mutually-exclusive facts is true:
 *
 *   * CONFIRMED_DELIVERED     — the side effect WAS applied. The job is ACKED
 *                               and never replayed.
 *   * CONFIRMED_NOT_DELIVERED — the side effect was NOT applied (verified
 *                               absent). The job may be re-queued under the
 *                               normal bounded retry budget.
 *   * ABANDONED               — the operator declines to retry. The job is
 *                               DEAD_LETTERED and never replayed.
 *
 * There is no "retry anyway" resolution: an unverified replay is exactly the
 * blind replay this contract exists to prevent.
 */
export const quarantineResolutionValidator = v.union(
  v.literal('CONFIRMED_DELIVERED'),
  v.literal('CONFIRMED_NOT_DELIVERED'),
  v.literal('ABANDONED'),
);

// --- Authorization ---

/**
 * Caller role. Roles are NEVER trusted from raw client claims: they are
 * resolved from durable authorization records after the caller's identity has
 * been verified against the configured trusted issuer.
 */
export const roleValidator = v.union(
  v.literal('admin'),
  v.literal('operator'),
  v.literal('service'),
  v.literal('viewer'),
);

/** Principal kind for a durable authorization binding. */
export const principalTypeValidator = v.union(v.literal('HUMAN'), v.literal('SERVICE'));

/** Lifecycle state of a durable authorization binding. */
export const authorizationStateValidator = v.union(
  v.literal('ACTIVE'),
  v.literal('SUSPENDED'),
  v.literal('REVOKED'),
);

/**
 * Explicit status of a capability grant. Expiration is materialized into this
 * field by a scheduled internal mutation so that reads stay deterministic and
 * reactive (no `Date.now()` inside a query handler).
 */
export const capabilityStatusValidator = v.union(
  v.literal('ACTIVE'),
  v.literal('EXPIRED'),
  v.literal('REVOKED'),
);

// --- Product onboarding (Phase 8) ---

/**
 * Product onboarding lifecycle state. Mirrors the Core onboarding state machine
 * (`@arma/compliance-core-client` ONBOARDING_STATES). APPROVED != ACTIVE,
 * PROVISIONED != VERIFIED, VERIFIED != CERTIFIED; only ACTIVE produces
 * consumable traffic. REVOKED and REJECTED are terminal.
 */
export const onboardingStateValidator = v.union(
  v.literal('PROPOSED'),
  v.literal('REVIEWED'),
  v.literal('APPROVED'),
  v.literal('PROVISIONED'),
  v.literal('VERIFIED'),
  v.literal('ACTIVE'),
  v.literal('SUSPENDED'),
  v.literal('REVOKED'),
  v.literal('REJECTED'),
);

// --- Production operations / observability (Phase 9) ---

/** The published 18-code failure taxonomy. Bounded: no free-text error codes. */
export const failureCodeValidator = v.union(
  v.literal('AUTHENTICATION_FAILED'),
  v.literal('AUTHORIZATION_DENIED'),
  v.literal('TENANT_DENIED'),
  v.literal('PRODUCT_DENIED'),
  v.literal('ENVIRONMENT_DENIED'),
  v.literal('SCOPE_DENIED'),
  v.literal('INTEGRATION_INACTIVE'),
  v.literal('REPLAY_DENIED'),
  v.literal('STALE_REQUEST'),
  v.literal('INTEGRITY_FAILED'),
  v.literal('IDEMPOTENCY_CONFLICT'),
  v.literal('RATE_LIMITED'),
  v.literal('UNSUPPORTED_VERSION'),
  v.literal('UNKNOWN_OPERATION'),
  v.literal('VALIDATION_FAILED'),
  v.literal('DEPENDENCY_UNAVAILABLE'),
  v.literal('INTERNAL_FAILURE'),
  v.literal('NOT_FOUND'),
);

/** Observation kind. Closed set. */
export const observationKindValidator = v.union(
  v.literal('REQUEST'),
  v.literal('RESPONSE'),
  v.literal('HOP'),
  v.literal('FAILURE'),
  v.literal('RETRY'),
  v.literal('REPLAY'),
  v.literal('RATELIMIT'),
  v.literal('HEALTH'),
  v.literal('COST'),
);

/** The four governed hops. */
export const hopValidator = v.union(
  v.literal('PRODUCT_TO_HUB'),
  v.literal('HUB_TO_CORE'),
  v.literal('CORE_TO_HUB'),
  v.literal('HUB_TO_PRODUCT'),
);

/** Transport outcome. Never a compliance verdict. */
export const outcomeValidator = v.union(
  v.literal('ALLOWED'),
  v.literal('DENIED'),
  v.literal('DELIVERED'),
  v.literal('FAILED'),
  v.literal('TIMEOUT'),
  v.literal('UNKNOWN'),
);

/**
 * Operational state. Exactly four members. There is deliberately no
 * COMPLIANT/CERTIFIED/SECURE member: transport health is not a compliance claim.
 */
export const operationalStateValidator = v.union(
  v.literal('AVAILABLE'),
  v.literal('DEGRADED'),
  v.literal('UNAVAILABLE'),
  v.literal('UNKNOWN'),
);

/** Dependency kind for availability tracking. */
export const dependencyTypeValidator = v.union(
  v.literal('CORE'),
  v.literal('PRODUCT'),
  v.literal('CONNECTOR'),
  v.literal('WEBHOOK'),
);

/** Direction of a governed hop. */
export const directionValidator = v.union(v.literal('INBOUND'), v.literal('OUTBOUND'));

/**
 * The observation input. Mirrors `@arma/observability` `TransportObservation`
 * minus the server-assigned identity fields. `complianceClaim` and
 * `certificationClaim` are literals so a caller cannot claim otherwise.
 */
export const observationInputValidator = v.object({
  observationId: v.string(),
  observedAt: v.number(),
  kind: observationKindValidator,
  traceId: v.string(),
  callerCorrelationRef: v.optional(v.string()),
  causationId: v.optional(v.string()),
  productId: v.optional(v.string()),
  tenantId: v.optional(v.string()),
  environment: v.optional(environmentValidator),
  serviceId: v.optional(v.string()),
  hubRoutingIdentity: v.optional(v.string()),
  operation: v.optional(v.string()),
  scope: v.optional(v.string()),
  contractVersion: v.optional(v.string()),
  apiVersion: v.optional(v.string()),
  direction: v.optional(directionValidator),
  hop: v.optional(hopValidator),
  outcome: v.optional(outcomeValidator),
  errorCode: v.optional(failureCodeValidator),
  failureClass: v.optional(failureClassValidator),
  httpStatus: v.optional(v.number()),
  latencyMs: v.optional(v.number()),
  attempt: v.optional(v.number()),
  maxAttempts: v.optional(v.number()),
  retryable: v.optional(v.boolean()),
  killSwitchEngaged: v.optional(v.boolean()),
  replayed: v.optional(v.boolean()),
  idempotencyMatched: v.optional(v.boolean()),
  nonceFresh: v.optional(v.boolean()),
  dependencyId: v.optional(v.string()),
  dependencyType: v.optional(dependencyTypeValidator),
  operationalState: v.optional(operationalStateValidator),
  complianceClaim: v.literal('NONE'),
  certificationClaim: v.literal('NONE'),
});

/** Dependency health snapshot input. */
export const dependencyHealthInputValidator = v.object({
  snapshotId: v.string(),
  dependencyId: v.string(),
  dependencyType: dependencyTypeValidator,
  environment: environmentValidator,
  state: operationalStateValidator,
  observedAt: v.number(),
  latencyMs: v.optional(v.number()),
  reason: v.optional(v.string()),
  complianceClaim: v.literal('NONE'),
  certificationClaim: v.literal('NONE'),
});

/** Internal SLO window input. `targetClass` is a literal, not a free string. */
export const sloWindowInputValidator = v.object({
  windowId: v.string(),
  windowStart: v.number(),
  windowEnd: v.number(),
  totalRequests: v.number(),
  successRatio: v.number(),
  latencyP50Ms: v.number(),
  latencyP95Ms: v.number(),
  latencyP99Ms: v.number(),
  availabilityRatio: v.number(),
  retryRate: v.number(),
  rateLimitEventRate: v.number(),
  deadLetterRate: v.number(),
  targetClass: v.literal('INTERNAL_OPERATIONAL_TARGET'),
  complianceClaim: v.literal('NONE'),
  breaches: v.array(v.string()),
});

// --- Operational events / component health / metrics (Phase 9, Chat 3) -----

/** Closed operational event kind set. Mirrors `@arma/observability`. */
export const operationalEventKindValidator = v.union(
  v.literal('CREDENTIAL_EXPIRING'),
  v.literal('CREDENTIAL_EXPIRED'),
  v.literal('CREDENTIAL_REVOKED'),
  v.literal('KILL_SWITCH_ENGAGED'),
  v.literal('KILL_SWITCH_RELEASED'),
  v.literal('VENDOR_SHUTDOWN_ACTIVATED'),
  v.literal('VENDOR_SHUTDOWN_RELEASED'),
  v.literal('SPENDING_LIMIT_WARNING'),
  v.literal('SPENDING_LIMIT_THROTTLED'),
  v.literal('SPENDING_LIMIT_BLOCKED'),
  v.literal('COST_CONTROL_DENIED'),
  v.literal('INCIDENT_OPENED'),
  v.literal('INCIDENT_RESOLVED'),
  v.literal('RECONCILIATION_REQUIRED'),
  v.literal('RECONCILIATION_RESOLVED'),
  v.literal('CONNECTOR_FAILURE'),
  v.literal('DEPENDENCY_OUTAGE'),
  v.literal('DELIVERY_FAILURE'),
  v.literal('DEAD_LETTER'),
  v.literal('AUTHORIZATION_FAILURE'),
  v.literal('SERVICE_DEGRADED'),
);

export const operationalEventCategoryValidator = v.union(
  v.literal('CREDENTIAL'),
  v.literal('KILL_SWITCH'),
  v.literal('VENDOR'),
  v.literal('SPENDING'),
  v.literal('INCIDENT'),
  v.literal('RECONCILIATION'),
  v.literal('CONNECTOR'),
  v.literal('DEPENDENCY'),
  v.literal('DELIVERY'),
  v.literal('AUTHORIZATION'),
  v.literal('SERVICE'),
);

export const operationalEventSeverityValidator = v.union(
  v.literal('INFO'),
  v.literal('WARNING'),
  v.literal('CRITICAL'),
);

/**
 * Operational event input. Category and severity are NOT caller-supplied: the
 * mutation derives them from `eventKind` so a caller cannot inflate or deflate
 * severity. There is no free-text payload field.
 */
export const operationalEventInputValidator = v.object({
  eventId: v.string(),
  eventKind: operationalEventKindValidator,
  environment: environmentValidator,
  observedAt: v.number(),
  serviceId: v.optional(v.string()),
  tenantId: v.optional(v.string()),
  productId: v.optional(v.string()),
  connectorId: v.optional(v.string()),
  vendorId: v.optional(v.string()),
  credentialId: v.optional(v.string()),
  incidentRef: v.optional(v.string()),
  subjectRef: v.optional(v.string()),
  reason: v.optional(v.string()),
  complianceClaim: v.literal('NONE'),
  certificationClaim: v.literal('NONE'),
});

export const componentKindValidator = v.union(
  v.literal('CONNECTOR'),
  v.literal('VENDOR'),
  v.literal('WORKER'),
  v.literal('QUEUE'),
  v.literal('ROUTING_GATE'),
  v.literal('DEPENDENCY'),
  v.literal('SERVICE'),
);

/** Component health snapshot input. */
export const componentHealthInputValidator = v.object({
  snapshotId: v.string(),
  componentId: v.string(),
  componentKind: componentKindValidator,
  environment: environmentValidator,
  mandatory: v.boolean(),
  state: operationalStateValidator,
  observedAt: v.number(),
  reason: v.optional(v.string()),
  complianceClaim: v.literal('NONE'),
  certificationClaim: v.literal('NONE'),
});

/** Operational metrics window input. */
export const operationalMetricsInputValidator = v.object({
  windowId: v.string(),
  windowStart: v.number(),
  windowEnd: v.number(),
  environment: environmentValidator,
  throughputRequests: v.number(),
  throughputSuccesses: v.number(),
  throughputFailures: v.number(),
  throughputPerSecond: v.number(),
  retries: v.number(),
  retryRate: v.number(),
  heldJobs: v.number(),
  heldJobRate: v.number(),
  deadLettered: v.number(),
  deadLetterRate: v.number(),
  reconciliationRequired: v.number(),
  reconciliationResolved: v.number(),
  reconciliationOpen: v.number(),
  reconciliationResolutionRatio: v.number(),
  latencyP50Ms: v.number(),
  latencyP95Ms: v.number(),
  latencyP99Ms: v.number(),
  targetClass: v.literal('INTERNAL_OPERATIONAL_TARGET'),
  complianceClaim: v.literal('NONE'),
  breaches: v.array(v.string()),
});

// ============================================================================
// Durable operational delivery / outbox validators (Phase 9, Chat 3).
//
// An operational export is durable only when it is enqueued in persistent
// storage, claimed under a lease, attempted a bounded number of times, and
// acknowledged by the receiving system. The payload is stored as canonical
// redacted JSON with a SHA-256 digest so the receiver can prove integrity.
// ============================================================================

/** Outbox lifecycle. Terminal states never re-enter PENDING. */
export const operationalOutboxStatusValidator = v.union(
  v.literal('PENDING'),
  v.literal('IN_FLIGHT'),
  v.literal('DELIVERED'),
  v.literal('ACKNOWLEDGED'),
  v.literal('FAILED'),
  v.literal('ABANDONED'),
);

/** Outcome of one bounded delivery attempt. */
export const deliveryAttemptOutcomeValidator = v.union(
  v.literal('DELIVERED'),
  v.literal('RETRYABLE_FAILURE'),
  v.literal('TERMINAL_FAILURE'),
  v.literal('UNCERTAIN'),
);

/** Closed set of API Hub -> REGIVANTA oversight export event types. */
export const operationalOutboxEventTypeValidator = v.union(
  v.literal('apiHub.systemHealthReported'),
  v.literal('apiHub.dependencyHealthReported'),
  v.literal('apiHub.operationalIncidentReported'),
  v.literal('apiHub.serviceAvailabilityReported'),
  v.literal('apiHub.operationalAlertRaised'),
  v.literal('apiHub.costAttributionProvided'),
);

/** Input for enqueueing one durable operational export. */
export const operationalOutboxEnqueueInputValidator = v.object({
  outboxId: v.string(),
  exportId: v.string(),
  eventType: operationalOutboxEventTypeValidator,
  schemaVersion: v.string(),
  environment: environmentValidator,
  serviceId: v.string(),
  tenantId: v.optional(v.string()),
  correlationId: v.string(),
  causationId: v.optional(v.string()),
  idempotencyKey: v.string(),
  payloadJson: v.string(),
  payloadDigest: v.string(),
  maxAttempts: v.optional(v.number()),
  expiresAt: v.optional(v.number()),
});

/** Input for recording one delivery attempt against a leased outbox entry. */
export const deliveryAttemptInputValidator = v.object({
  attemptId: v.string(),
  outboxId: v.string(),
  attemptNumber: v.number(),
  outcome: deliveryAttemptOutcomeValidator,
  errorCode: v.optional(v.string()),
  leaseOwner: v.string(),
  startedAt: v.number(),
  finishedAt: v.number(),
  // When true, an UNCERTAIN outcome is not retried: the entry is failed
  // closed because the receiver's idempotency has not been confirmed.
  retryBlocked: v.optional(v.boolean()),
});

/** Input for acknowledging one operational export. */
export const operationalExportAckInputValidator = v.object({
  ackId: v.string(),
  exportId: v.string(),
  idempotencyKey: v.string(),
  acknowledgedBy: v.string(),
  ackReference: v.string(),
  acknowledgedAt: v.number(),
  environment: environmentValidator,
  correlationId: v.string(),
  replayDigest: v.string(),
});

// --- Durable governed job queue (Phase 8) ---

/**
 * Durable queue job lifecycle. READY is reservable; IN_FLIGHT is leased to a
 * worker; HELD is paused under a governance control (no retry budget consumed);
 * QUARANTINED is an ambiguous delivery awaiting reconciliation (never
 * auto-replayed); ACKED and DEAD_LETTERED are terminal.
 */
export const jobQueueStatusValidator = v.union(
  v.literal('READY'),
  v.literal('IN_FLIGHT'),
  v.literal('HELD'),
  v.literal('QUARANTINED'),
  v.literal('ACKED'),
  v.literal('DEAD_LETTERED'),
);

// --- Shared Resend webhook integration (Phase 9, Chat 3) ---

/** The exact Resend email event subscriptions the Hub accepts. */
export const resendEventTypeValidator = v.union(
  v.literal('email.delivered'),
  v.literal('email.bounced'),
  v.literal('email.complained'),
  v.literal('email.failed'),
  v.literal('email.delivery_delayed'),
);

/** The three FSTS product systems served by the shared receiver. */
export const resendSystemValidator = v.union(
  v.literal('QUALIVANTA'),
  v.literal('REGIVANTA'),
  v.literal('OPERON_CRM'),
);

/** Ownership binding scope: tenant-scoped or explicitly approved system-level. */
export const resendOwnershipScopeValidator = v.union(v.literal('TENANT'), v.literal('SYSTEM'));

/** Ownership lifecycle. Only ACTIVE bindings authorize routing. */
export const resendOwnershipStatusValidator = v.union(v.literal('ACTIVE'), v.literal('REVOKED'));

/** Durable state of a verified webhook event. */
export const resendWebhookStatusValidator = v.union(
  v.literal('ACCEPTED'),
  v.literal('HELD'),
  v.literal('QUARANTINED'),
);

/** Forwarding disposition for an accepted event. */
export const resendForwardStatusValidator = v.union(
  v.literal('NOT_ENQUEUED'),
  v.literal('ENQUEUED'),
  v.literal('HELD_NO_DESTINATION'),
);

/** Result of accepting one verified webhook delivery. */
export const resendAcceptanceStatusValidator = v.union(
  v.literal('ACCEPTED'),
  v.literal('DUPLICATE'),
  v.literal('HELD'),
  v.literal('QUARANTINED'),
  v.literal('CONFLICT'),
);

/** Closed set of reasons a verified event is held or quarantined. */
export const resendQuarantineReasonValidator = v.union(
  v.literal('UNKNOWN_PROVIDER_MESSAGE'),
  v.literal('OWNERSHIP_REVOKED'),
  v.literal('OWNERSHIP_EXPIRED'),
  v.literal('ENVIRONMENT_MISMATCH'),
  v.literal('DOMAIN_MISMATCH'),
  v.literal('SYSTEM_MISMATCH'),
  v.literal('TENANT_MISMATCH'),
  v.literal('CONFLICTING_PAYLOAD'),
  v.literal('DESTINATION_NOT_ALLOWED'),
);

/** Durable quarantine/held/conflict record state. */
export const resendQuarantineStatusValidator = v.union(
  v.literal('HELD'),
  v.literal('QUARANTINED'),
  v.literal('CONFLICT'),
  v.literal('RESOLVED'),
);
