// Strict `returns` validators for every Convex function in the control plane.
//
// Every function declares an explicit `returns` validator. There is no
// `v.any()` anywhere: object shapes are strict, arrays carry explicit element
// validators, and nullable results are expressed as unions with `v.null()`.
//
// The document validators below mirror `convex/schema.ts` exactly, including
// the Convex-managed `_id` and `_creationTime` fields, so a function that
// returns a stored document validates without loosening the shape.

import { v } from 'convex/values';
import type { GenericValidator } from 'convex/values';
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
  costFailureClassValidator,
  costReconciliationResolutionValidator,
  costReconciliationStatusValidator,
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
  operationalStateValidator,
  operationalEventKindValidator,
  operationalEventCategoryValidator,
  operationalEventSeverityValidator,
  componentKindValidator,
  deliveryAttemptOutcomeValidator,
  jobQueueStatusValidator,
  operationalOutboxEventTypeValidator,
  operationalOutboxStatusValidator,
  optimizationKindValidator,
  outcomeValidator,
  ownershipValidator,
  principalTypeValidator,
  roleValidator,
  shutdownStatusValidator,
  sourceHubValidator,
  thresholdStatusValidator,
  usageUnitValidator,
} from './validators';

// --- Core control-plane documents -------------------------------------------

export const systemDoc = v.object({
  _id: v.id('systems'),
  _creationTime: v.number(),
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
});

export const serviceDoc = v.object({
  _id: v.id('services'),
  _creationTime: v.number(),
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
});

export const externalIntegrationDoc = v.object({
  _id: v.id('externalIntegrations'),
  _creationTime: v.number(),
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
});

export const serviceIdentityDoc = v.object({
  _id: v.id('serviceIdentities'),
  _creationTime: v.number(),
  serviceId: v.string(),
  keyId: v.string(),
  state: credentialStateValidator,
  algorithm: v.string(),
  createdAt: v.number(),
  rotatedAt: v.optional(v.number()),
  revokedAt: v.optional(v.number()),
  revokedReason: v.optional(v.string()),
});

export const credentialVersionDoc = v.object({
  _id: v.id('credentialVersions'),
  _creationTime: v.number(),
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
});

export const capabilityGrantDoc = v.object({
  _id: v.id('capabilityGrants'),
  _creationTime: v.number(),
  serviceId: v.string(),
  capability: v.string(),
  scope: v.string(),
  status: capabilityStatusValidator,
  grantedAt: v.number(),
  grantedBy: v.string(),
  expiresAt: v.optional(v.number()),
  revokedAt: v.optional(v.number()),
});

export const connectionPolicyDoc = v.object({
  _id: v.id('connectionPolicies'),
  _creationTime: v.number(),
  policyId: v.string(),
  serviceId: v.string(),
  destination: v.string(),
  allowed: v.boolean(),
  classificationCeiling: classificationValidator,
  rateLimitPerMinute: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const contractDefinitionDoc = v.object({
  _id: v.id('contractDefinitions'),
  _creationTime: v.number(),
  contractId: v.string(),
  kind: contractKindValidator,
  name: v.string(),
  description: v.string(),
  owner: v.string(),
  dataClassification: classificationValidator,
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const contractVersionDoc = v.object({
  _id: v.id('contractVersions'),
  _creationTime: v.number(),
  contractId: v.string(),
  version: v.string(),
  schemaVersion: v.string(),
  status: contractStatusValidator,
  checksum: v.string(),
  publishedAt: v.optional(v.number()),
  deprecatedAt: v.optional(v.number()),
  retiredAt: v.optional(v.number()),
  createdAt: v.number(),
});

export const webhookEndpointDoc = v.object({
  _id: v.id('webhookEndpoints'),
  _creationTime: v.number(),
  endpointId: v.string(),
  serviceId: v.string(),
  url: v.string(),
  secretRef: v.string(),
  allowListed: v.boolean(),
  active: v.boolean(),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const webhookDeliveryDoc = v.object({
  _id: v.id('webhookDeliveries'),
  _creationTime: v.number(),
  deliveryId: v.string(),
  endpointId: v.string(),
  eventId: v.string(),
  status: deliveryStatusValidator,
  attemptCount: v.number(),
  nextAttemptAt: v.optional(v.number()),
  lastError: v.optional(v.string()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const deliveryAttemptDoc = v.object({
  _id: v.id('deliveryAttempts'),
  _creationTime: v.number(),
  deliveryId: v.string(),
  attempt: v.number(),
  status: deliveryStatusValidator,
  failureClass: v.optional(failureClassValidator),
  responseStatus: v.optional(v.number()),
  startedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

export const idempotencyRecordDoc = v.object({
  _id: v.id('idempotencyRecords'),
  _creationTime: v.number(),
  idempotencyKey: v.string(),
  serviceId: v.string(),
  requestHash: v.string(),
  status: idempotencyStatusValidator,
  responseRef: v.optional(v.string()),
  createdAt: v.number(),
  expiresAt: v.number(),
});

export const nonceRecordDoc = v.object({
  _id: v.id('nonceRecords'),
  _creationTime: v.number(),
  nonce: v.string(),
  serviceId: v.string(),
  keyId: v.string(),
  seenAt: v.number(),
  expiresAt: v.number(),
});

export const eventRecordDoc = v.object({
  _id: v.id('eventRecords'),
  _creationTime: v.number(),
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
});

export const receiptRecordDoc = v.object({
  _id: v.id('receiptRecords'),
  _creationTime: v.number(),
  receiptId: v.string(),
  eventId: v.string(),
  serviceId: v.string(),
  signatureAlgorithm: v.string(),
  keyId: v.string(),
  bodyHash: v.string(),
  issuedAt: v.number(),
  metadataValidatedAt: v.optional(v.number()),
  verificationKind: v.optional(v.literal('METADATA_ONLY')),
});

export const connectorHealthDoc = v.object({
  _id: v.id('connectorHealth'),
  _creationTime: v.number(),
  connectorId: v.string(),
  serviceId: v.string(),
  status: connectorStatusValidator,
  lastCheckedAt: v.number(),
  latencyMs: v.optional(v.number()),
  errorRate: v.optional(v.number()),
  updatedAt: v.number(),
});

export const connectorIncidentDoc = v.object({
  _id: v.id('connectorIncidents'),
  _creationTime: v.number(),
  incidentId: v.string(),
  connectorId: v.string(),
  severity: incidentSeverityValidator,
  status: incidentStatusValidator,
  summary: v.string(),
  openedAt: v.number(),
  closedAt: v.optional(v.number()),
});

export const killSwitchDoc = v.object({
  _id: v.id('killSwitches'),
  _creationTime: v.number(),
  scope: killSwitchScopeValidator,
  targetId: v.string(),
  engaged: v.boolean(),
  reason: v.optional(v.string()),
  engagedBy: v.optional(v.string()),
  engagedAt: v.optional(v.number()),
  releasedAt: v.optional(v.number()),
  updatedAt: v.number(),
});

export const auditEventDoc = v.object({
  _id: v.id('auditEvents'),
  _creationTime: v.number(),
  actor: v.string(),
  action: v.string(),
  targetType: v.string(),
  targetId: v.string(),
  outcome: auditOutcomeValidator,
  correlationId: v.optional(v.string()),
  metadata: v.optional(v.record(v.string(), v.string())),
  createdAt: v.number(),
});

export const principalAuthorizationDoc = v.object({
  _id: v.id('principalAuthorizations'),
  _creationTime: v.number(),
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
});

// --- Cost & Usage Guard documents -------------------------------------------

export const apiVendorDoc = v.object({
  _id: v.id('apiVendors'),
  _creationTime: v.number(),
  vendorId: v.string(),
  name: v.string(),
  slug: v.string(),
  lifecycle: lifecycleValidator,
  environment: environmentValidator,
  owner: v.string(),
  dataClassification: classificationValidator,
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const vendorPriceVersionDoc = v.object({
  _id: v.id('vendorPriceVersions'),
  _creationTime: v.number(),
  pricingVersionId: v.string(),
  vendorId: v.string(),
  unitType: usageUnitValidator,
  unitPriceMinor: v.number(),
  currency: v.string(),
  pricingSource: v.string(),
  effectiveFrom: v.number(),
  effectiveTo: v.optional(v.number()),
  createdAt: v.number(),
});

export const connectorSubscriptionDoc = v.object({
  _id: v.id('connectorSubscriptions'),
  _creationTime: v.number(),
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
});

export const apiUsageRecordDoc = v.object({
  _id: v.id('apiUsageRecords'),
  _creationTime: v.number(),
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
});

export const apiCostEventDoc = v.object({
  _id: v.id('apiCostEvents'),
  _creationTime: v.number(),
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
});

export const rateLimitWindowDoc = v.object({
  _id: v.id('rateLimitWindows'),
  _creationTime: v.number(),
  windowId: v.string(),
  vendorId: v.string(),
  connectorId: v.string(),
  windowStart: v.number(),
  windowEnd: v.number(),
  limit: v.number(),
  consumed: v.number(),
  updatedAt: v.number(),
});

export const quotaAllocationDoc = v.object({
  _id: v.id('quotaAllocations'),
  _creationTime: v.number(),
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
});

export const usageBudgetDoc = v.object({
  _id: v.id('usageBudgets'),
  _creationTime: v.number(),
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
});

export const spendingLimitDoc = v.object({
  _id: v.id('spendingLimits'),
  _creationTime: v.number(),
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
});

export const costAnomalyDoc = v.object({
  _id: v.id('costAnomalies'),
  _creationTime: v.number(),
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
});

export const optimizationDecisionDoc = v.object({
  _id: v.id('optimizationDecisions'),
  _creationTime: v.number(),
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
});

export const cacheUsageRecordDoc = v.object({
  _id: v.id('cacheUsageRecords'),
  _creationTime: v.number(),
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
});

export const batchUsageRecordDoc = v.object({
  _id: v.id('batchUsageRecords'),
  _creationTime: v.number(),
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
});

export const retryWasteRecordDoc = v.object({
  _id: v.id('retryWasteRecords'),
  _creationTime: v.number(),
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
});

export const vendorShutdownControlDoc = v.object({
  _id: v.id('vendorShutdownControls'),
  _creationTime: v.number(),
  shutdownId: v.string(),
  vendorId: v.string(),
  connectorId: v.optional(v.string()),
  status: shutdownStatusValidator,
  reason: v.string(),
  activatedBy: v.string(),
  activatedAt: v.number(),
  releasedAt: v.optional(v.number()),
  updatedAt: v.number(),
});

export const costExportReceiptDoc = v.object({
  _id: v.id('costExportReceipts'),
  _creationTime: v.number(),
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
});

export const costReconciliationDoc = v.object({
  _id: v.id('costReconciliations'),
  _creationTime: v.number(),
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
});

// --- Common composite validators --------------------------------------------

/** A stored document or null (for `get`-style lookups). */
export function nullable<T extends GenericValidator>(validator: T) {
  return v.union(validator, v.null());
}

/** A bounded list of stored documents. */
export function docList<T extends GenericValidator>(validator: T) {
  return v.array(validator);
}

// --- Production operations / observability documents (Phase 9) --------------

export const transportObservationDoc = v.object({
  _id: v.id('transportObservations'),
  _creationTime: v.number(),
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
});

export const dependencyHealthSnapshotDoc = v.object({
  _id: v.id('dependencyHealthSnapshots'),
  _creationTime: v.number(),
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

export const sloWindowDoc = v.object({
  _id: v.id('sloWindows'),
  _creationTime: v.number(),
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
});

// --- Operational events / component health / metrics (Phase 9, Chat 3) -----

export const operationalEventDoc = v.object({
  _id: v.id('operationalEvents'),
  _creationTime: v.number(),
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
});

export const componentHealthSnapshotDoc = v.object({
  _id: v.id('componentHealthSnapshots'),
  _creationTime: v.number(),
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

export const operationalMetricsWindowDoc = v.object({
  _id: v.id('operationalMetricsWindows'),
  _creationTime: v.number(),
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
});

// --- Durable operational delivery / outbox (Phase 9, Chat 3) ----------------

export const operationalOutboxEntryDoc = v.object({
  _id: v.id('operationalOutbox'),
  _creationTime: v.number(),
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
});

export const operationalOutboxAttemptDoc = v.object({
  _id: v.id('operationalOutboxAttempts'),
  _creationTime: v.number(),
  attemptId: v.string(),
  outboxId: v.string(),
  exportId: v.string(),
  attemptNumber: v.number(),
  outcome: deliveryAttemptOutcomeValidator,
  errorCode: v.optional(v.string()),
  leaseOwner: v.optional(v.string()),
  startedAt: v.number(),
  finishedAt: v.number(),
  environment: environmentValidator,
});

export const operationalExportAckDoc = v.object({
  _id: v.id('operationalExportAcks'),
  _creationTime: v.number(),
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
});

// --- Durable governed job queue ---------------------------------------------

export const jobQueueDoc = v.object({
  _id: v.id('jobQueue'),
  _creationTime: v.number(),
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
  leaseGeneration: v.optional(v.number()),
  leaseOwners: v.optional(v.array(v.string())),
  leaseOwnerReused: v.optional(v.boolean()),
  leaseRecoveries: v.number(),
  reservedAt: v.optional(v.number()),
  completedAt: v.optional(v.number()),
  reason: v.optional(v.string()),
  updatedAt: v.number(),
  createdAt: v.number(),
});
