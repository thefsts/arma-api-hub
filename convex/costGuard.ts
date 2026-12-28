// ARMA API Hub — governed-dispatch cost & rate guard (Phase 1A item 10).
//
// This module is the single authoritative bridge between the cost-control
// primitives in `costControls.ts` / `costEvents.ts` and the ACTUAL governed
// dispatch path. Before this module the cost-control mutations existed but had
// zero callers: nothing consumed a rate-limit window, a quota, a spending limit
// or a budget, and nothing recorded usage or cost for a dispatched request, so
// the routing gate's spend-limit read could never trip.
//
// Integration points (both authenticated Hub-internal HTTP boundaries):
//
//   * `enforceGovernedDispatch` is called by the routing-gate HTTP handler
//     (`/internal/routing-gate/route`) ONLY when the routing decision is ALLOW.
//     It consumes the rate-limit window, the quota, the spending limit and the
//     budget for the service's connectors. A denial is returned to the worker as
//     a bounded disposition (rate limit -> CLEAN_RETRYABLE; spend/quota/budget
//     -> HELD) so the accepted job is preserved and never consumes retry budget.
//
//   * `recordGovernedDispatchUsage` is called by the receipts HTTP handler
//     (`/receipts/record`) after a delivery receipt is recorded, so usage and
//     cost are recorded only for delivered work. Both records are keyed by the
//     request identity, so a replayed dispatch is idempotent and can never
//     produce a duplicate charge.
//
// No new control logic is invented here: this module composes the existing
// internal mutations (`consumeRateLimit`, `consumeQuota`, `evaluateSpendingLimit`,
// `recordBudgetSpend`, `recordUsage`, `recordCostEvent`) so there is exactly one
// implementation of each control.

import { v, type Infer } from 'convex/values';
import { internalMutation } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import { usageUnitValidator } from './lib/validators';
import { billingPeriodFromEpochMs } from './lib/cost';

/** The rate-limit window is one minute; a window is keyed by its start instant. */
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_CONNECTORS = 50;
const MAX_POLICIES = 50;
const MAX_PRICE_VERSIONS = 50;
/** Warning threshold (percent) used when consuming quota / spending limits. */
const WARNING_PCT = 80;
/** Actor recorded on cost-control audit events raised by the guard. */
const GUARD_ACTOR = 'service:cost-guard';
const DEFAULT_QUANTITY = 1;

type UsageUnit = Infer<typeof usageUnitValidator>;

interface ActivePrice {
  readonly pricingVersionId: string;
  readonly unitPriceMinor: number;
  readonly currency: string;
  readonly effectiveFrom: number;
}

/**
 * Resolve the active vendor price version for a vendor + usage unit at `now`.
 * Returns `null` when no price version covers the instant; the caller then
 * records usage without fabricating a charge (a missing price is never a zero
 * charge, it is an unpriced event).
 */
async function resolveActivePrice(
  ctx: MutationCtx,
  vendorId: string,
  unitType: UsageUnit,
  now: number,
): Promise<ActivePrice | null> {
  const prices = await ctx.db
    .query('vendorPriceVersions')
    .withIndex('by_vendorId_effectiveFrom', (q) => q.eq('vendorId', vendorId))
    .order('desc')
    .take(MAX_PRICE_VERSIONS);
  for (const price of prices) {
    if (price.unitType !== unitType) continue;
    if (price.effectiveFrom > now) continue;
    if (price.effectiveTo !== undefined && price.effectiveTo <= now) continue;
    return {
      pricingVersionId: price.pricingVersionId,
      unitPriceMinor: price.unitPriceMinor,
      currency: price.currency,
      effectiveFrom: price.effectiveFrom,
    };
  }
  return null;
}

/**
 * Pre-dispatch guard. Evaluates the service's cost controls for a governed
 * dispatch that the routing gate has ALLOWED. Returns a bounded ALLOW/DENY; a
 * DENY carries the disposition the worker must apply.
 */
export const enforceGovernedDispatch = internalMutation({
  args: {
    serviceId: v.string(),
    now: v.number(),
    quantity: v.optional(v.number()),
    unitType: v.optional(usageUnitValidator),
  },
  returns: v.object({
    allowed: v.boolean(),
    code: v.optional(v.string()),
    disposition: v.optional(v.string()),
    connectorsEvaluated: v.number(),
  }),
  handler: async (ctx, args) => {
    const quantity = args.quantity ?? DEFAULT_QUANTITY;
    const unitType: UsageUnit = args.unitType ?? 'REQUEST';
    const billingPeriod = billingPeriodFromEpochMs(args.now);

    // Rate limit: the per-minute ceiling is the maximum configured on the
    // service's connection policies. No policy (or a zero limit) means no
    // configured rate limit and the check is skipped.
    const policies = await ctx.db
      .query('connectionPolicies')
      .withIndex('by_serviceId', (q) => q.eq('serviceId', args.serviceId))
      .take(MAX_POLICIES);
    let rateLimitPerMinute = 0;
    for (const policy of policies) {
      if (policy.rateLimitPerMinute > rateLimitPerMinute) {
        rateLimitPerMinute = policy.rateLimitPerMinute;
      }
    }
    const windowStart = Math.floor(args.now / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
    const windowEnd = windowStart + RATE_LIMIT_WINDOW_MS;

    const connectors = await ctx.db
      .query('connectorSubscriptions')
      .withIndex('by_serviceId', (q) => q.eq('serviceId', args.serviceId))
      .take(MAX_CONNECTORS);

    let connectorsEvaluated = 0;
    for (const connector of connectors) {
      connectorsEvaluated += 1;

      // 1. Rate limit (per connector, per minute window).
      if (rateLimitPerMinute > 0) {
        const rate = await ctx.runMutation(internal.costControls.consumeRateLimit, {
          vendorId: connector.vendorId,
          connectorId: connector.connectorId,
          windowStart,
          windowEnd,
          limit: rateLimitPerMinute,
          amount: quantity,
        });
        if (rate.exceeded) {
          return {
            allowed: false,
            code: 'RATE_LIMITED',
            disposition: 'CLEAN_RETRYABLE',
            connectorsEvaluated,
          };
        }
      }

      // 2. Quota allocation (only when one exists for this connector + period).
      const quotas = await ctx.db
        .query('quotaAllocations')
        .withIndex('by_connectorId_billingPeriod', (q) =>
          q.eq('connectorId', connector.connectorId).eq('billingPeriod', billingPeriod),
        )
        .take(2);
      for (const quota of quotas) {
        const quotaResult = await ctx.runMutation(internal.costControls.consumeQuota, {
          quotaId: quota.quotaId,
          amount: quantity,
          warningPct: WARNING_PCT,
          actor: GUARD_ACTOR,
        });
        if (quotaResult.status === 'BLOCKED') {
          return {
            allowed: false,
            code: 'QUOTA_EXCEEDED',
            disposition: 'HELD',
            connectorsEvaluated,
          };
        }
      }

      // 3. Spending limit (evaluated against the active vendor price).
      const price = await resolveActivePrice(ctx, connector.vendorId, unitType, args.now);
      const incrementalMinor = price === null ? 0 : price.unitPriceMinor * quantity;
      const spend = await ctx.runMutation(internal.costControls.evaluateSpendingLimit, {
        connectorId: connector.connectorId,
        billingPeriod,
        incrementalMinor,
        warningPct: WARNING_PCT,
        actor: GUARD_ACTOR,
      });
      if (!spend.allowed) {
        return {
          allowed: false,
          code: 'SPEND_LIMIT_BLOCKED',
          disposition: 'HELD',
          connectorsEvaluated,
        };
      }

      // 4. Usage budget (only when one exists for the connector scope).
      const budgets = await ctx.db
        .query('usageBudgets')
        .withIndex('by_scope_scopeId', (q) =>
          q.eq('scope', 'CONNECTOR').eq('scopeId', connector.connectorId),
        )
        .take(2);
      for (const budget of budgets) {
        const budgetResult = await ctx.runMutation(internal.costControls.recordBudgetSpend, {
          budgetId: budget.budgetId,
          amountMinor: incrementalMinor,
          actor: GUARD_ACTOR,
        });
        if (budgetResult.status === 'BLOCKED') {
          return {
            allowed: false,
            code: 'BUDGET_EXCEEDED',
            disposition: 'HELD',
            connectorsEvaluated,
          };
        }
      }
    }

    return { allowed: true, connectorsEvaluated };
  },
});

/**
 * Post-dispatch recording. Called after a delivery receipt is recorded so usage
 * and cost are recorded only for delivered work. Both records are keyed by the
 * request identity, so a replay is idempotent and can never double-charge.
 */
export const recordGovernedDispatchUsage = internalMutation({
  args: {
    requestId: v.string(),
    serviceId: v.string(),
    now: v.number(),
    tenantId: v.optional(v.string()),
    correlationId: v.optional(v.string()),
    quantity: v.optional(v.number()),
    unitType: v.optional(usageUnitValidator),
  },
  returns: v.object({
    recorded: v.boolean(),
    duplicate: v.boolean(),
    connectorsRecorded: v.number(),
  }),
  handler: async (ctx, args) => {
    const quantity = args.quantity ?? DEFAULT_QUANTITY;
    const unitType: UsageUnit = args.unitType ?? 'REQUEST';
    const billingPeriod = billingPeriodFromEpochMs(args.now);
    const correlationId = args.correlationId ?? args.requestId;

    // Recover the tenant from the durable job row when the caller did not pass
    // it. The job row is the authoritative dispatch record for this request id.
    let tenantId = args.tenantId;
    if (tenantId === undefined) {
      const job = await ctx.db
        .query('jobQueue')
        .withIndex('by_jobId', (q) => q.eq('jobId', args.requestId))
        .first();
      if (job !== null) tenantId = job.tenantId;
    }

    const connectors = await ctx.db
      .query('connectorSubscriptions')
      .withIndex('by_serviceId', (q) => q.eq('serviceId', args.serviceId))
      .take(MAX_CONNECTORS);

    let connectorsRecorded = 0;
    let duplicate = false;
    for (const connector of connectors) {
      connectorsRecorded += 1;

      // Usage record — idempotent on the request/connector key.
      await ctx.runMutation(internal.costEvents.recordUsage, {
        requestId: args.requestId,
        vendorId: connector.vendorId,
        connectorId: connector.connectorId,
        systemId: args.serviceId,
        serviceId: args.serviceId,
        ...(tenantId !== undefined ? { tenantId } : {}),
        quantity,
        unitType,
        correlationId,
        idempotencyKey: `usage:${args.requestId}:${connector.connectorId}`,
        billingPeriod,
      });

      // Cost event — deterministic id + idempotency key derived from the request
      // identity so a replay is DUPLICATE (no duplicate charge). Recorded only
      // when an active vendor price exists; an unpriced dispatch records usage
      // without fabricating a charge.
      const price = await resolveActivePrice(ctx, connector.vendorId, unitType, args.now);
      if (price !== null) {
        const result = await ctx.runMutation(internal.costEvents.recordCostEvent, {
          costEventId: `cev:${args.requestId}:${connector.connectorId}`,
          sourceHub: 'ARMA_API_HUB',
          eventVersion: '1.0.0',
          schemaVersion: '1.0.0',
          vendorId: connector.vendorId,
          connectorId: connector.connectorId,
          systemId: args.serviceId,
          serviceId: args.serviceId,
          ...(tenantId !== undefined ? { tenantId } : {}),
          correlationId,
          idempotencyKey: `cost:${args.requestId}:${connector.connectorId}`,
          requestId: args.requestId,
          quantity,
          unitType,
          unitPriceMinor: price.unitPriceMinor,
          currency: price.currency,
          pricingVersionId: price.pricingVersionId,
          costStatus: 'ESTIMATED',
          calculationVersion: '1.0.0',
          effectiveDate: price.effectiveFrom,
          auditRef: `audit:${args.requestId}`,
          billingPeriod,
        });
        if (result.status === 'DUPLICATE') duplicate = true;
      }
    }

    return { recorded: connectorsRecorded > 0, duplicate, connectorsRecorded };
  },
});
