// ARMA API Hub — Convex schema.
//
// This schema is the control-plane data model. It stores registry, identity,
// contract, webhook, delivery, idempotency, nonce, event, receipt, connector,
// kill-switch, and audit records.
//
// It must never store raw private keys, plaintext secrets, full protected
// payloads, LawShield evidence, payment-card data, cannabis regulator
// credentials, camera/audio evidence, or unrelated product data. Credential
// tables hold key *references* only; key material lives in a secrets manager.
//
// Every expected read path is backed by an index. No unbounded `.collect()` is
// used by the functions in this directory.

import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import {
  anomalyStatusValidator,
  auditOutcomeValidator,
  authorizationStateValidator,
  capabilityStatusValidator,
  classificationValidator,
  connectorStatusValidator,
  contractKindValidator,
  contractStatusValidator,
  costExportTargetValidator,
  costReconciliationStatusValidator,
  costReconciliationResolutionValidator,
  costFailureClassValidator,
  costStatusValidator,
  credentialStateValidator,
  deliveryStatusValidator,
  dependencyTypeValidator,
  directionValidator,
  environmentValidator,
  failureClassValidator,
  failureCodeValidator,
  hopValidator,
  idempotencyStatusValidator,
  incidentSeverityValidator,
  incidentStatusValidator,
  killSwitchScopeValidator,
  lifecycleValidator,
  observationKindValidator,
  onboardingStateValidator,
  operationalStateValidator,
  operationalEventKindValidator,
  operationalEventCategoryValidator,
  operationalEventSeverityValidator,
  componentKindValidator,
  deliveryAttemptOutcomeValidator,
  jobQueueStatusValidator,
  quarantineResolutionValidator,
  operationalOutboxEventTypeValidator,
  operationalOutboxStatusValidator,
  optimizationKindValidator,
  outcomeValidator,
  ownershipValidator,
  principalTypeValidator,
  roleValidator,
  resendEventTypeValidator,
  resendForwardStatusValidator,
  resendOwnershipScopeValidator,
  resendOwnershipStatusValidator,
  resendQuarantineReasonValidator,
  resendQuarantineStatusValidator,
  resendSystemValidator,
  resendWebhookStatusValidator,
  shutdownStatusValidator,
  sourceHubValidator,
  thresholdStatusValidator,
  usageUnitValidator,
} from './lib/validators';

export default defineSchema({
  // FSTS-owned products, client systems, and partners.
  systems: defineTable({
    systemId: v.string(),
    name: v.string(),
    slug: v.string(),
    ownership: ownershipValidator,
    lifecycle: lifecycleValidator,
    environment: environmentValidator,
    description: v.optional(v.string()),
    owner: v.string(),
    dataClassification: classificationValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_systemId', ['systemId'])
    .index('by_slug', ['slug'])
    .index('by_ownership', ['ownership'])
    .index('by_lifecycle', ['lifecycle'])
    .index('by_environment', ['environment']),

  // Registered services that may send or receive events.
  services: defineTable({
    serviceId: v.string(),
    systemId: v.string(),
    name: v.string(),
    lifecycle: lifecycleValidator,
    environment: environmentValidator,
    audience: v.string(),
    capabilities: v.array(v.string()),
    authorizedTenantIds: v.array(v.string()),
    owner: v.string(),
    dataClassification: classificationValidator,
    killSwitchEngaged: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_serviceId', ['serviceId'])
    .index('by_systemId', ['systemId'])
    .index('by_lifecycle', ['lifecycle'])
    .index('by_environment', ['environment'])
    .index('by_killSwitchEngaged', ['killSwitchEngaged']),

  // External / client integrations, registered separately from FSTS products.
  externalIntegrations: defineTable({
    integrationId: v.string(),
    name: v.string(),
    ownership: ownershipValidator,
    lifecycle: lifecycleValidator,
    environment: environmentValidator,
    owner: v.string(),
    dataClassification: classificationValidator,
    destinationAllowList: v.array(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_integrationId', ['integrationId'])
    .index('by_ownership', ['ownership'])
    .index('by_lifecycle', ['lifecycle'])
    .index('by_environment', ['environment']),

  // Service identity records. Holds key references, never key material.
  serviceIdentities: defineTable({
    serviceId: v.string(),
    keyId: v.string(),
    state: credentialStateValidator,
    algorithm: v.string(),
    createdAt: v.number(),
    rotatedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
  })
    .index('by_serviceId', ['serviceId'])
    .index('by_keyId', ['keyId'])
    .index('by_state', ['state'])
    .index('by_serviceId_state', ['serviceId', 'state']),

  // Credential versions for rotation and revocation. References only.
  credentialVersions: defineTable({
    serviceId: v.string(),
    keyId: v.string(),
    version: v.number(),
    state: credentialStateValidator,
    algorithm: v.string(),
    createdAt: v.number(),
    activatedAt: v.optional(v.number()),
    retiredAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
  })
    .index('by_keyId', ['keyId'])
    .index('by_serviceId', ['serviceId'])
    .index('by_state', ['state'])
    .index('by_keyId_version', ['keyId', 'version']),

  // Scoped capability grants.
  //
  // `status` is the materialized, deterministic view of the grant. Expiration
  // is applied by a scheduled internal mutation (`capabilities.expireGrants`)
  // so that reads never evaluate wall-clock time inside a query handler.
  capabilityGrants: defineTable({
    serviceId: v.string(),
    capability: v.string(),
    scope: v.string(),
    status: capabilityStatusValidator,
    grantedAt: v.number(),
    grantedBy: v.string(),
    expiresAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index('by_serviceId', ['serviceId'])
    .index('by_capability', ['capability'])
    .index('by_serviceId_capability', ['serviceId', 'capability'])
    .index('by_status', ['status'])
    .index('by_status_expiresAt', ['status', 'expiresAt']),

  // Durable authorization bindings.
  //
  // This is the single source of truth for what a principal (a human subject or
  // a service identity) is permitted to access. Authorization is NEVER derived
  // from caller-supplied claims or caller-supplied scope: the authenticated
  // subject/service is looked up here and the resulting scope is enforced.
  //
  // `global` is the explicit, audited FSTS owner/admin grant. It is the ONLY
  // way to obtain cross-tenant / cross-service access, and every global access
  // is audited.
  principalAuthorizations: defineTable({
    principalId: v.string(),
    principalType: principalTypeValidator,
    roles: v.array(roleValidator),
    global: v.boolean(),
    systemIds: v.array(v.string()),
    serviceIds: v.array(v.string()),
    tenantIds: v.array(v.string()),
    customerRefs: v.array(v.string()),
    capabilities: v.array(v.string()),
    environments: v.array(environmentValidator),
    state: authorizationStateValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_principalId', ['principalId'])
    .index('by_principalType', ['principalType'])
    .index('by_state', ['state'])
    .index('by_principalId_state', ['principalId', 'state']),

  // Connection policies: destination allow lists and classification ceilings.
  connectionPolicies: defineTable({
    policyId: v.string(),
    serviceId: v.string(),
    destination: v.string(),
    allowed: v.boolean(),
    classificationCeiling: classificationValidator,
    rateLimitPerMinute: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_policyId', ['policyId'])
    .index('by_serviceId', ['serviceId'])
    .index('by_destination', ['destination'])
    .index('by_serviceId_destination', ['serviceId', 'destination']),

  // Contract definitions.
  contractDefinitions: defineTable({
    contractId: v.string(),
    kind: contractKindValidator,
    name: v.string(),
    description: v.string(),
    owner: v.string(),
    dataClassification: classificationValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_contractId', ['contractId'])
    .index('by_kind', ['kind'])
    .index('by_owner', ['owner']),

  // Contract versions with lifecycle and deprecation state.
  contractVersions: defineTable({
    contractId: v.string(),
    version: v.string(),
    schemaVersion: v.string(),
    status: contractStatusValidator,
    checksum: v.string(),
    publishedAt: v.optional(v.number()),
    deprecatedAt: v.optional(v.number()),
    retiredAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_contractId', ['contractId'])
    .index('by_contractId_version', ['contractId', 'version'])
    .index('by_status', ['status']),

  // Webhook endpoints. `secretRef` is a reference, never a secret value.
  webhookEndpoints: defineTable({
    endpointId: v.string(),
    serviceId: v.string(),
    url: v.string(),
    secretRef: v.string(),
    allowListed: v.boolean(),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_endpointId', ['endpointId'])
    .index('by_serviceId', ['serviceId'])
    .index('by_active', ['active'])
    .index('by_serviceId_active', ['serviceId', 'active']),

  // Webhook deliveries with retry scheduling.
  webhookDeliveries: defineTable({
    deliveryId: v.string(),
    endpointId: v.string(),
    eventId: v.string(),
    status: deliveryStatusValidator,
    attemptCount: v.number(),
    nextAttemptAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_deliveryId', ['deliveryId'])
    .index('by_endpointId', ['endpointId'])
    .index('by_status', ['status'])
    .index('by_nextAttemptAt', ['nextAttemptAt'])
    .index('by_status_nextAttemptAt', ['status', 'nextAttemptAt']),

  // Individual delivery attempts with failure classification.
  deliveryAttempts: defineTable({
    deliveryId: v.string(),
    attempt: v.number(),
    status: deliveryStatusValidator,
    failureClass: v.optional(failureClassValidator),
    responseStatus: v.optional(v.number()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index('by_deliveryId', ['deliveryId'])
    .index('by_deliveryId_attempt', ['deliveryId', 'attempt']),

  // Idempotency registry. Stores a request hash, never the request body.
  idempotencyRecords: defineTable({
    idempotencyKey: v.string(),
    serviceId: v.string(),
    requestHash: v.string(),
    status: idempotencyStatusValidator,
    responseRef: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index('by_idempotencyKey', ['idempotencyKey'])
    .index('by_serviceId_key', ['serviceId', 'idempotencyKey'])
    .index('by_expiresAt', ['expiresAt']),

  // Nonce replay guard.
  nonceRecords: defineTable({
    nonce: v.string(),
    serviceId: v.string(),
    keyId: v.string(),
    seenAt: v.number(),
    expiresAt: v.number(),
  })
    .index('by_nonce', ['nonce'])
    .index('by_expiresAt', ['expiresAt'])
    .index('by_serviceId_nonce', ['serviceId', 'nonce']),

  // Event records for routing and audit.
  eventRecords: defineTable({
    eventId: v.string(),
    eventType: v.string(),
    source: v.string(),
    destination: v.string(),
    classification: classificationValidator,
    correlationId: v.string(),
    causationId: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    schemaVersion: v.string(),
    status: v.string(),
    createdAt: v.number(),
  })
    .index('by_eventId', ['eventId'])
    .index('by_eventType', ['eventType'])
    .index('by_correlationId', ['correlationId'])
    .index('by_source', ['source'])
    .index('by_status', ['status']),

  // Signed receipt records. Stores hashes and references, never payloads.
  receiptRecords: defineTable({
    receiptId: v.string(),
    eventId: v.string(),
    serviceId: v.string(),
    signatureAlgorithm: v.string(),
    keyId: v.string(),
    bodyHash: v.string(),
    issuedAt: v.number(),
    // PM finding 5: this timestamp records that the receipt's METADATA was
    // validated (well-formed SHA-256 body hash + a provisioned, non-revoked
    // credential version bound to the recorded service). It is NOT a
    // cryptographic verification of a signature: the Hub never holds the
    // receipt signature value, so it cannot verify one. Never read this field
    // as proof that a signature was checked.
    metadataValidatedAt: v.optional(v.number()),
    // Discriminator so a reader can never mistake the validation above for a
    // cryptographic verification. Only 'METADATA_ONLY' is ever written.
    verificationKind: v.optional(v.literal('METADATA_ONLY')),
    // DEPRECATED (additive-compatibility only): the pre-convergence name of
    // `metadataValidatedAt`. Retained so an existing row written before the
    // rename still validates on deploy; no new code writes or reads it. Remove
    // only after the deployment has been confirmed free of legacy rows.
    verifiedAt: v.optional(v.number()),
  })
    .index('by_receiptId', ['receiptId'])
    .index('by_eventId', ['eventId'])
    .index('by_serviceId', ['serviceId']),

  // Connector health snapshots.
  connectorHealth: defineTable({
    connectorId: v.string(),
    serviceId: v.string(),
    status: connectorStatusValidator,
    lastCheckedAt: v.number(),
    latencyMs: v.optional(v.number()),
    errorRate: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index('by_connectorId', ['connectorId'])
    .index('by_serviceId', ['serviceId'])
    .index('by_status', ['status']),

  // Connector incidents.
  connectorIncidents: defineTable({
    incidentId: v.string(),
    connectorId: v.string(),
    severity: incidentSeverityValidator,
    status: incidentStatusValidator,
    summary: v.string(),
    openedAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index('by_incidentId', ['incidentId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_status', ['status'])
    .index('by_severity', ['severity']),

  // Kill switches, scoped to a connector, a service, or the control plane.
  killSwitches: defineTable({
    scope: killSwitchScopeValidator,
    targetId: v.string(),
    engaged: v.boolean(),
    reason: v.optional(v.string()),
    engagedBy: v.optional(v.string()),
    engagedAt: v.optional(v.number()),
    releasedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index('by_scope_target', ['scope', 'targetId'])
    .index('by_engaged', ['engaged'])
    .index('by_scope', ['scope']),

  // Audit events. Metadata is redaction-safe.
  auditEvents: defineTable({
    actor: v.string(),
    action: v.string(),
    targetType: v.string(),
    targetId: v.string(),
    outcome: auditOutcomeValidator,
    correlationId: v.optional(v.string()),
    metadata: v.optional(v.record(v.string(), v.string())),
    createdAt: v.number(),
  })
    .index('by_actor', ['actor'])
    .index('by_action', ['action'])
    .index('by_targetType_targetId', ['targetType', 'targetId'])
    .index('by_correlationId', ['correlationId'])
    .index('by_createdAt', ['createdAt']),

  // ==========================================================================
  // Cost and Usage Guard
  //
  // Monetary amounts are stored as INTEGER MINOR CURRENCY UNITS (e.g. cents).
  // Floating-point numbers are never used for money. Historical usage is never
  // overwritten with a new vendor price; the price version that applied when
  // the request occurred is preserved on each record.
  //
  // Vendor credentials are never stored in these tables.
  // ==========================================================================

  // External API vendors.
  apiVendors: defineTable({
    vendorId: v.string(),
    name: v.string(),
    slug: v.string(),
    lifecycle: lifecycleValidator,
    environment: environmentValidator,
    owner: v.string(),
    dataClassification: classificationValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_vendorId', ['vendorId'])
    .index('by_slug', ['slug'])
    .index('by_lifecycle', ['lifecycle'])
    .index('by_environment', ['environment']),

  // Vendor price versions. Immutable once effective; a new price is a new row.
  vendorPriceVersions: defineTable({
    pricingVersionId: v.string(),
    vendorId: v.string(),
    unitType: usageUnitValidator,
    unitPriceMinor: v.number(),
    currency: v.string(),
    pricingSource: v.string(),
    effectiveFrom: v.number(),
    effectiveTo: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_pricingVersionId', ['pricingVersionId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_vendorId_effectiveFrom', ['vendorId', 'effectiveFrom'])
    .index('by_unitType', ['unitType']),

  // Connector subscriptions to a vendor.
  connectorSubscriptions: defineTable({
    subscriptionId: v.string(),
    connectorId: v.string(),
    vendorId: v.string(),
    serviceId: v.string(),
    plan: v.string(),
    lifecycle: lifecycleValidator,
    monthlyBaseMinor: v.number(),
    currency: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_subscriptionId', ['subscriptionId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_serviceId', ['serviceId'])
    .index('by_lifecycle', ['lifecycle']),

  // Raw API usage records (measured quantity, no money).
  apiUsageRecords: defineTable({
    usageId: v.string(),
    requestId: v.string(),
    vendorId: v.string(),
    connectorId: v.string(),
    systemId: v.string(),
    serviceId: v.string(),
    tenantId: v.optional(v.string()),
    customerRef: v.optional(v.string()),
    quantity: v.number(),
    unitType: usageUnitValidator,
    correlationId: v.string(),
    causationId: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    billingPeriod: v.string(),
    recordedAt: v.number(),
  })
    .index('by_usageId', ['usageId'])
    .index('by_requestId', ['requestId'])
    .index('by_vendorId_billingPeriod', ['vendorId', 'billingPeriod'])
    .index('by_connectorId_billingPeriod', ['connectorId', 'billingPeriod'])
    .index('by_systemId_billingPeriod', ['systemId', 'billingPeriod'])
    .index('by_tenantId_billingPeriod', ['tenantId', 'billingPeriod'])
    .index('by_customerRef_billingPeriod', ['customerRef', 'billingPeriod'])
    .index('by_correlationId', ['correlationId'])
    .index('by_causationId', ['causationId'])
    .index('by_idempotencyKey', ['idempotencyKey']),

  // Authoritative cost events. One authoritative charge per costEventId.
  apiCostEvents: defineTable({
    costEventId: v.string(),
    sourceHub: sourceHubValidator,
    eventVersion: v.string(),
    schemaVersion: v.string(),
    vendorId: v.string(),
    connectorId: v.string(),
    systemId: v.string(),
    serviceId: v.string(),
    tenantId: v.optional(v.string()),
    customerRef: v.optional(v.string()),
    correlationId: v.string(),
    causationId: v.optional(v.string()),
    idempotencyKey: v.string(),
    requestId: v.string(),
    quantity: v.number(),
    unitType: usageUnitValidator,
    amountMinor: v.number(),
    currency: v.string(),
    pricingVersionId: v.string(),
    costStatus: costStatusValidator,
    calculationVersion: v.string(),
    effectiveDate: v.number(),
    auditRef: v.string(),
    billingPeriod: v.string(),
    createdAt: v.number(),
  })
    .index('by_costEventId', ['costEventId'])
    .index('by_idempotencyKey', ['idempotencyKey'])
    .index('by_requestId', ['requestId'])
    .index('by_pricingVersionId', ['pricingVersionId'])
    .index('by_correlationId', ['correlationId'])
    .index('by_causationId', ['causationId'])
    .index('by_billingPeriod', ['billingPeriod'])
    .index('by_vendorId_billingPeriod', ['vendorId', 'billingPeriod'])
    .index('by_connectorId_billingPeriod', ['connectorId', 'billingPeriod'])
    .index('by_systemId_billingPeriod', ['systemId', 'billingPeriod'])
    .index('by_tenantId_billingPeriod', ['tenantId', 'billingPeriod'])
    .index('by_customerRef_billingPeriod', ['customerRef', 'billingPeriod']),

  // Rate-limit consumption windows.
  rateLimitWindows: defineTable({
    windowId: v.string(),
    vendorId: v.string(),
    connectorId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    limit: v.number(),
    consumed: v.number(),
    updatedAt: v.number(),
  })
    .index('by_windowId', ['windowId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_connectorId_windowStart', ['connectorId', 'windowStart']),

  // Quota allocations per tenant / customer / connector.
  quotaAllocations: defineTable({
    quotaId: v.string(),
    scope: v.string(),
    scopeId: v.string(),
    tenantId: v.optional(v.string()),
    customerRef: v.optional(v.string()),
    connectorId: v.optional(v.string()),
    billingPeriod: v.string(),
    limitQuantity: v.number(),
    consumedQuantity: v.number(),
    unitType: usageUnitValidator,
    thresholdStatus: thresholdStatusValidator,
    updatedAt: v.number(),
  })
    .index('by_quotaId', ['quotaId'])
    .index('by_scope_scopeId', ['scope', 'scopeId'])
    .index('by_tenantId_billingPeriod', ['tenantId', 'billingPeriod'])
    .index('by_customerRef_billingPeriod', ['customerRef', 'billingPeriod'])
    .index('by_connectorId_billingPeriod', ['connectorId', 'billingPeriod'])
    .index('by_thresholdStatus', ['thresholdStatus']),

  // Usage budgets.
  usageBudgets: defineTable({
    budgetId: v.string(),
    scope: v.string(),
    scopeId: v.string(),
    billingPeriod: v.string(),
    limitMinor: v.number(),
    consumedMinor: v.number(),
    currency: v.string(),
    warningThresholdPct: v.number(),
    thresholdStatus: thresholdStatusValidator,
    updatedAt: v.number(),
  })
    .index('by_budgetId', ['budgetId'])
    .index('by_scope_scopeId', ['scope', 'scopeId'])
    .index('by_thresholdStatus', ['thresholdStatus'])
    .index('by_billingPeriod', ['billingPeriod']),

  // Connector-level spending limits.
  spendingLimits: defineTable({
    limitId: v.string(),
    connectorId: v.string(),
    vendorId: v.string(),
    billingPeriod: v.string(),
    limitMinor: v.number(),
    consumedMinor: v.number(),
    currency: v.string(),
    action: v.union(v.literal('WARN'), v.literal('THROTTLE'), v.literal('BLOCK')),
    thresholdStatus: thresholdStatusValidator,
    updatedAt: v.number(),
  })
    .index('by_limitId', ['limitId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_thresholdStatus', ['thresholdStatus'])
    .index('by_connectorId_billingPeriod', ['connectorId', 'billingPeriod']),

  // Cost anomalies.
  costAnomalies: defineTable({
    anomalyId: v.string(),
    vendorId: v.string(),
    connectorId: v.optional(v.string()),
    systemId: v.optional(v.string()),
    billingPeriod: v.string(),
    expectedMinor: v.number(),
    observedMinor: v.number(),
    currency: v.string(),
    deviationPct: v.number(),
    status: anomalyStatusValidator,
    detectedAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index('by_anomalyId', ['anomalyId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_status', ['status'])
    .index('by_billingPeriod', ['billingPeriod']),

  // Optimization decisions (dedup, cache, batch, throttle, block, ...).
  optimizationDecisions: defineTable({
    decisionId: v.string(),
    kind: optimizationKindValidator,
    connectorId: v.optional(v.string()),
    vendorId: v.optional(v.string()),
    systemId: v.optional(v.string()),
    correlationId: v.optional(v.string()),
    estimatedSavingsMinor: v.number(),
    currency: v.string(),
    applied: v.boolean(),
    reason: v.string(),
    createdAt: v.number(),
  })
    .index('by_decisionId', ['decisionId'])
    .index('by_kind', ['kind'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_correlationId', ['correlationId']),

  // Cache usage / savings records.
  cacheUsageRecords: defineTable({
    cacheRecordId: v.string(),
    connectorId: v.string(),
    vendorId: v.string(),
    tenantId: v.optional(v.string()),
    cacheKey: v.string(),
    hit: v.boolean(),
    classification: classificationValidator,
    tenantScoped: v.boolean(),
    savingsMinor: v.number(),
    currency: v.string(),
    correlationId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_cacheRecordId', ['cacheRecordId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_tenantId', ['tenantId'])
    .index('by_correlationId', ['correlationId']),

  // Batch usage / savings records.
  batchUsageRecords: defineTable({
    batchRecordId: v.string(),
    connectorId: v.string(),
    vendorId: v.string(),
    batchSize: v.number(),
    realtimeEquivalentMinor: v.number(),
    batchedMinor: v.number(),
    savingsMinor: v.number(),
    currency: v.string(),
    correlationId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_batchRecordId', ['batchRecordId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_correlationId', ['correlationId']),

  // Retry waste records.
  retryWasteRecords: defineTable({
    retryRecordId: v.string(),
    connectorId: v.string(),
    vendorId: v.string(),
    requestId: v.string(),
    attempts: v.number(),
    wastedMinor: v.number(),
    currency: v.string(),
    failureClass: costFailureClassValidator,
    correlationId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_retryRecordId', ['retryRecordId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_requestId', ['requestId'])
    .index('by_correlationId', ['correlationId']),

  // Emergency vendor shutdown controls.
  vendorShutdownControls: defineTable({
    shutdownId: v.string(),
    vendorId: v.string(),
    connectorId: v.optional(v.string()),
    status: shutdownStatusValidator,
    reason: v.string(),
    activatedBy: v.string(),
    activatedAt: v.number(),
    releasedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index('by_shutdownId', ['shutdownId'])
    .index('by_vendorId', ['vendorId'])
    .index('by_connectorId', ['connectorId'])
    .index('by_status', ['status']),

  // Cost export receipts (to REGIVANTA / AI HUB).
  costExportReceipts: defineTable({
    exportReceiptId: v.string(),
    target: costExportTargetValidator,
    billingPeriod: v.string(),
    recordCount: v.number(),
    totalMinor: v.number(),
    currency: v.string(),
    contractVersion: v.string(),
    schemaVersion: v.string(),
    correlationId: v.string(),
    idempotencyKey: v.optional(v.string()),
    exportedAt: v.number(),
  })
    .index('by_exportReceiptId', ['exportReceiptId'])
    .index('by_target', ['target'])
    .index('by_billingPeriod', ['billingPeriod'])
    .index('by_correlationId', ['correlationId'])
    .index('by_idempotencyKey', ['idempotencyKey']),

  // Ambiguous vendor delivery reconciliation. When a vendor call's outcome is
  // uncertain (e.g. a timeout after the vendor may have charged), the charge is
  // NOT recorded twice. An OPEN reconciliation holds the ambiguity until it is
  // resolved to CONFIRMED_CHARGED, CONFIRMED_NOT_CHARGED, or
  // DUPLICATE_SUPPRESSED. Exactly one row may exist per costEventId.
  costReconciliations: defineTable({
    reconciliationId: v.string(),
    costEventId: v.string(),
    vendorId: v.string(),
    connectorId: v.string(),
    requestId: v.string(),
    correlationId: v.string(),
    causationId: v.optional(v.string()),
    idempotencyKey: v.string(),
    ambiguousReason: v.string(),
    status: costReconciliationStatusValidator,
    resolution: v.optional(costReconciliationResolutionValidator),
    resolvedBy: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_reconciliationId', ['reconciliationId'])
    .index('by_costEventId', ['costEventId'])
    .index('by_status', ['status'])
    .index('by_vendorId', ['vendorId'])
    .index('by_correlationId', ['correlationId']),

  // Product onboarding registry (Phase 8).
  //
  // Binds a real FSTS product (ARMA System 360 is the first) to the governed
  // Core path. This is the Hub's ROUTING registry, not a compliance authority:
  // it records the governed product identity (product id, tenant, environment,
  // Hub routing identity, allowed scopes, allowed operations, credential
  // *reference*, contract version) and its onboarding lifecycle state.
  //
  // `credentialReference` is a key reference only (a P0-5 `keyId`); key
  // material lives in a secrets manager. `history` is the append-only walk of
  // the onboarding state machine so a forged ACTIVE claim (a state with no
  // legal walk) fails closed at the routing gate. Only ACTIVE is consumable.
  productOnboardings: defineTable({
    onboardingId: v.string(),
    productId: v.string(),
    tenantId: v.string(),
    environment: v.string(),
    hubRoutingIdentity: v.string(),
    allowedScopes: v.array(v.string()),
    allowedOperations: v.array(v.string()),
    credentialReference: v.string(),
    contractVersion: v.string(),
    state: onboardingStateValidator,
    history: v.array(v.string()),
    credentialExpiresAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_onboardingId', ['onboardingId'])
    .index('by_productId', ['productId'])
    .index('by_productId_tenantId', ['productId', 'tenantId'])
    // Exact binding index: (productId, tenantId, environment) is the routing
    // authority key. A composite index lets registration and routing query the
    // EXACT binding (never a bounded `.take(N)` scan whose limit could hide a
    // conflicting sibling), so uniqueness is provable rather than inferred.
    .index('by_productId_tenantId_environment', ['productId', 'tenantId', 'environment'])
    .index('by_state', ['state']),

  // ==========================================================================
  // Production operations / observability (Phase 9)
  //
  // APPEND-ONLY transport telemetry. A row describes a TRANSPORT fact only:
  // there is no body, payload, signature, secret, credential value, evidence,
  // verdict, or applied field, because none exists in this shape. A transport
  // outcome is never a compliance verdict.
  //
  // `traceId` is Hub-minted and authoritative; `callerCorrelationRef` is the
  // caller's reference, preserved for interoperability but never used as the
  // trace identity. Retention is governed per row via `retentionPolicyRef` and
  // `expiresAt` rather than a global hardcoded window.
  // ==========================================================================
  transportObservations: defineTable({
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
    retentionPolicyRef: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  })
    .index('by_observationId', ['observationId'])
    .index('by_traceId_observedAt', ['traceId', 'observedAt'])
    .index('by_productId_observedAt', ['productId', 'observedAt'])
    .index('by_tenantId_observedAt', ['tenantId', 'observedAt'])
    .index('by_environment_observedAt', ['environment', 'observedAt'])
    .index('by_errorCode_observedAt', ['errorCode', 'observedAt'])
    .index('by_kind_observedAt', ['kind', 'observedAt'])
    .index('by_hop_observedAt', ['hop', 'observedAt'])
    .index('by_expiresAt', ['expiresAt']),

  // Dependency availability snapshots (Core, product, connector, webhook).
  dependencyHealthSnapshots: defineTable({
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
  })
    .index('by_snapshotId', ['snapshotId'])
    .index('by_dependencyId_observedAt', ['dependencyId', 'observedAt'])
    .index('by_dependencyType_observedAt', ['dependencyType', 'observedAt'])
    .index('by_environment_observedAt', ['environment', 'observedAt'])
    .index('by_state', ['state']),

  // Computed INTERNAL operational SLO windows. Never an SLA or certification.
  sloWindows: defineTable({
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
    createdAt: v.number(),
  })
    .index('by_windowId', ['windowId'])
    .index('by_windowStart', ['windowStart'])
    .index('by_windowEnd', ['windowEnd']),

  // ==========================================================================
  // Operational events / component health / operational metrics (Phase 9,
  // Chat 3). These extend the transport observation stream with the bounded
  // operational signals operators act on: credential expiration and
  // revocation, kill-switch and vendor-shutdown transitions, spending-limit
  // events, incident references, and reconciliation. Every row carries
  // complianceClaim=NONE and certificationClaim=NONE. No free-text payload.
  // ==========================================================================
  operationalEvents: defineTable({
    eventId: v.string(),
    eventKind: operationalEventKindValidator,
    category: operationalEventCategoryValidator,
    severity: operationalEventSeverityValidator,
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
    expiresAt: v.optional(v.number()),
  })
    .index('by_eventId', ['eventId'])
    .index('by_kind_observedAt', ['eventKind', 'observedAt'])
    .index('by_category_observedAt', ['category', 'observedAt'])
    .index('by_environment_observedAt', ['environment', 'observedAt'])
    .index('by_tenantId_observedAt', ['tenantId', 'observedAt'])
    .index('by_incidentRef_observedAt', ['incidentRef', 'observedAt'])
    .index('by_expiresAt', ['expiresAt']),

  // Component health snapshots for connectors, vendors, workers, queues, the
  // routing gate, dependencies and the service. Readiness is derived from the
  // latest snapshot per component, never asserted by a caller.
  componentHealthSnapshots: defineTable({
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
  })
    .index('by_snapshotId', ['snapshotId'])
    .index('by_componentId_observedAt', ['componentId', 'observedAt'])
    .index('by_componentKind_observedAt', ['componentKind', 'observedAt'])
    .index('by_environment_observedAt', ['environment', 'observedAt'])
    .index('by_state', ['state']),

  // Bounded operational metrics windows (throughput, retry, held-job,
  // dead-letter, reconciliation, latency). Recomputed from bounded counters;
  // targetClass is always INTERNAL_OPERATIONAL_TARGET.
  operationalMetricsWindows: defineTable({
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
    createdAt: v.number(),
  })
    .index('by_windowId', ['windowId'])
    .index('by_windowStart', ['windowStart'])
    .index('by_environment_windowStart', ['environment', 'windowStart']),

  // ==========================================================================
  // Durable operational delivery / outbox (Phase 9, Chat 3).
  //
  // An operational export is durable only when it is ENQUEUED here, claimed
  // under a lease, attempted a bounded number of times, and ACKNOWLEDGED by
  // the receiving system. The payload is canonical redacted JSON with a
  // SHA-256 digest; no secret, credential, request body or tenant payload is
  // ever stored. An in-process buffer is NOT authoritative.
  //
  // The outbox is API Hub-owned transport state. It is NOT an enterprise
  // incident record (REGIVANTA owns incident lifecycle) and NOT a financial
  // record (REGIVANTA owns allocation and margin; apiCostEvents stays the
  // canonical cost authority).
  // ==========================================================================
  operationalOutbox: defineTable({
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
    status: operationalOutboxStatusValidator,
    attempts: v.number(),
    maxAttempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    lastAttemptAt: v.optional(v.number()),
    lastErrorCode: v.optional(v.string()),
    leaseOwner: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    ackReference: v.optional(v.string()),
    acknowledgedBy: v.optional(v.string()),
    acknowledgedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    expiresAt: v.optional(v.number()),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
  })
    .index('by_outboxId', ['outboxId'])
    .index('by_exportId', ['exportId'])
    .index('by_idempotencyKey', ['idempotencyKey'])
    .index('by_status_nextAttemptAt', ['status', 'nextAttemptAt'])
    .index('by_environment_status', ['environment', 'status'])
    .index('by_environment_createdAt', ['environment', 'createdAt'])
    .index('by_eventType_createdAt', ['eventType', 'createdAt'])
    .index('by_correlationId', ['correlationId'])
    .index('by_expiresAt', ['expiresAt']),

  // Bounded delivery-attempt log. One row per attempt; never rewritten.
  operationalOutboxAttempts: defineTable({
    attemptId: v.string(),
    outboxId: v.string(),
    exportId: v.string(),
    attemptNumber: v.number(),
    outcome: deliveryAttemptOutcomeValidator,
    errorCode: v.optional(v.string()),
    retryBlocked: v.optional(v.boolean()),
    leaseOwner: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.number(),
    environment: environmentValidator,
  })
    .index('by_attemptId', ['attemptId'])
    .index('by_outboxId_attemptNumber', ['outboxId', 'attemptNumber'])
    .index('by_outboxId_startedAt', ['outboxId', 'startedAt'])
    .index('by_environment_finishedAt', ['environment', 'finishedAt']),

  // Acknowledgements. One per exportId; a replay with the same idempotencyKey
  // and ackReference is idempotent, a differing replay is a conflict.
  operationalExportAcks: defineTable({
    ackId: v.string(),
    exportId: v.string(),
    outboxId: v.string(),
    idempotencyKey: v.string(),
    acknowledgedBy: v.string(),
    ackReference: v.string(),
    acknowledgedAt: v.number(),
    environment: environmentValidator,
    correlationId: v.string(),
    replayDigest: v.string(),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
  })
    .index('by_ackId', ['ackId'])
    .index('by_exportId', ['exportId'])
    .index('by_outboxId', ['outboxId'])
    .index('by_idempotencyKey', ['idempotencyKey'])
    .index('by_environment_acknowledgedAt', ['environment', 'acknowledgedAt']),
  // Durable governed job queue (Phase 8)
  //
  // Backing store for the worker's HttpDurableQueue client. Convex mutations
  // are serializable, so a single mutation is the atomic unit for reserve,
  // ack, hold, quarantine, release and dead-letter. Jobs carry their own
  // tenant/environment partition so one tenant's worker can never reserve
  // another tenant's work. `payloadJson` is the bounded JSON job payload
  // (never a secret; the governed request carries only references/hashes).
  // ==========================================================================
  jobQueue: defineTable({
    jobId: v.string(),
    type: v.string(),
    payloadJson: v.string(),
    attempt: v.number(),
    maxAttempts: v.number(),
    enqueuedAt: v.number(),
    availableAt: v.number(),
    status: jobQueueStatusValidator,
    tenantId: v.string(),
    environment: v.string(),
    leaseOwner: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    // DQ-07: a per-reservation generation counter. Every `reserve` advances it
    // and returns the new value to the worker; a fenced transition must present
    // the current generation. `leaseOwners` accumulates every owner that has
    // held a reservation so a reused owner string (same worker re-reserving)
    // is detected as ambiguous and requires the generation token.
    leaseGeneration: v.optional(v.number()),
    leaseOwners: v.optional(v.array(v.string())),
    leaseOwnerReused: v.optional(v.boolean()),
    leaseRecoveries: v.number(),
    reservedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    // Phase 9 Chat 3 — quarantine reconciliation. An ambiguous delivery is
    // resolved to exactly one outcome with operator evidence. The resolution is
    // durable so a replay cannot re-resolve it, and so a CONFIRMED_NOT_DELIVERED
    // re-queue can be distinguished from a blind replay.
    quarantineResolution: v.optional(quarantineResolutionValidator),
    quarantineEvidence: v.optional(v.string()),
    quarantineResolvedBy: v.optional(v.string()),
    quarantineResolvedAt: v.optional(v.number()),
    updatedAt: v.number(),
    createdAt: v.number(),
  })
    .index('by_jobId', ['jobId'])
    .index('by_status_availableAt', ['status', 'availableAt'])
    .index('by_status_leaseExpiresAt', ['status', 'leaseExpiresAt'])
    .index('by_status_enqueuedAt', ['status', 'enqueuedAt'])
    .index('by_tenantId_environment_status_availableAt', [
      'tenantId',
      'environment',
      'status',
      'availableAt',
    ])
    .index('by_tenantId_environment_status_enqueuedAt', [
      'tenantId',
      'environment',
      'status',
      'enqueuedAt',
    ])
    // Partition-scoped expired-lease recovery. A reservation scoped to one
    // tenant/environment partition must never sweep (or reclaim) another
    // partition's expired leases; this index bounds the recovery query to the
    // caller's own partition.
    .index('by_tenantId_environment_status_leaseExpiresAt', [
      'tenantId',
      'environment',
      'status',
      'leaseExpiresAt',
    ]),

  // --- Shared Resend webhook integration (Phase 9, Chat 3) ---

  // Trusted provider-message ownership records. A sending system registers the
  // provider message id returned by its existing Resend send response; the Hub
  // verifies the service owns the tenant/system/environment and sender domain
  // before accepting the binding. The webhook payload is NEVER trusted for
  // tenant authority. No secret material or raw email payload is stored.
  providerMessageOwnership: defineTable({
    ownershipId: v.string(),
    provider: v.literal('RESEND'),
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
    status: resendOwnershipStatusValidator,
    registeredAt: v.number(),
    expiresAt: v.optional(v.number()),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
  })
    .index('by_ownershipId', ['ownershipId'])
    .index('by_idempotencyKey', ['idempotencyKey'])
    .index('by_provider_message', ['provider', 'providerSourceId', 'providerMessageId'])
    .index('by_serviceId', ['serviceId'])
    .index('by_systemId', ['systemId'])
    .index('by_status', ['status']),

  // Durable, deduplicated, redacted normalized Resend webhook events. Atomic
  // idempotent acceptance is keyed by verified source + Svix event id and the
  // payload hash. No subject, body, raw recipients, or secrets are stored.
  resendWebhookEvents: defineTable({
    eventId: v.string(),
    provider: v.literal('RESEND'),
    providerSourceId: v.string(),
    providerEventId: v.string(),
    providerMessageId: v.string(),
    payloadHash: v.string(),
    eventType: resendEventTypeValidator,
    systemId: resendSystemValidator,
    scope: resendOwnershipScopeValidator,
    tenantId: v.optional(v.string()),
    environment: environmentValidator,
    serviceId: v.string(),
    ownershipId: v.string(),
    correlationId: v.string(),
    causationId: v.optional(v.string()),
    idempotencyKey: v.string(),
    occurredAt: v.number(),
    receivedAt: v.number(),
    recipientDomain: v.optional(v.string()),
    normalizedJson: v.string(),
    status: resendWebhookStatusValidator,
    forwardStatus: resendForwardStatusValidator,
    destinationEndpointId: v.optional(v.string()),
    deliveryId: v.optional(v.string()),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
    expiresAt: v.optional(v.number()),
  })
    .index('by_eventId', ['eventId'])
    .index('by_provider_event', ['provider', 'providerSourceId', 'providerEventId'])
    .index('by_provider_message', ['providerSourceId', 'providerMessageId'])
    .index('by_status', ['status'])
    .index('by_serviceId', ['serviceId'])
    .index('by_systemId', ['systemId'])
    .index('by_environment', ['environment'])
    .index('by_expiresAt', ['expiresAt']),

  // Bounded durable pending/quarantine records. Handles the webhook-before-
  // registration race (HELD, reconciled when ownership arrives), revoked or
  // expired ownership, environment/domain/system/tenant mismatches, and
  // conflicting same-id different-body deliveries (QUARANTINED / CONFLICT).
  resendWebhookQuarantine: defineTable({
    quarantineId: v.string(),
    provider: v.literal('RESEND'),
    providerSourceId: v.string(),
    providerEventId: v.string(),
    providerMessageId: v.string(),
    payloadHash: v.string(),
    eventType: resendEventTypeValidator,
    senderDomain: v.string(),
    occurredAt: v.number(),
    receivedAt: v.number(),
    recipientDomain: v.optional(v.string()),
    environment: environmentValidator,
    reason: resendQuarantineReasonValidator,
    status: resendQuarantineStatusValidator,
    serviceId: v.optional(v.string()),
    resolvedEventId: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
    complianceClaim: v.literal('NONE'),
    certificationClaim: v.literal('NONE'),
    expiresAt: v.optional(v.number()),
  })
    .index('by_quarantineId', ['quarantineId'])
    .index('by_provider_event', ['provider', 'providerSourceId', 'providerEventId'])
    .index('by_provider_message', ['providerSourceId', 'providerMessageId'])
    .index('by_status', ['status'])
    .index('by_environment', ['environment'])
    .index('by_expiresAt', ['expiresAt']),
});
