// Governed-dispatch cost & rate guard tests (Phase 1A item 10).
//
// These prove that the cost-control primitives are wired to the ACTUAL governed
// dispatch path via `convex/costGuard.ts`:
//
//   * `enforceGovernedDispatch` (pre-dispatch, called on routing-gate ALLOW)
//     consumes the rate-limit window, quota, spending limit and budget for the
//     service's connectors, and returns a bounded disposition:
//       - rate limit   -> RATE_LIMITED (CLEAN_RETRYABLE)
//       - quota        -> QUOTA_EXCEEDED (HELD)
//       - spend limit  -> SPEND_LIMIT_BLOCKED (HELD)
//       - budget       -> BUDGET_EXCEEDED (HELD)
//   * `recordGovernedDispatchUsage` (post-delivery, called from /receipts/record)
//     records usage + one cost event per request/connector, and is idempotent so
//     a replay never produces a duplicate charge.

import { describe, expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api.js';
import { setup, type TestConvex } from './helpers.js';

const NOW = 1_700_000_000_000; // 2023-11-14 -> billing period "2023-11"
const BILLING_PERIOD = '2023-11';
const SERVICE_ID = 'arma-system-360';
const CONNECTOR_ID = 'conn-0001';
const VENDOR_ID = 'vnd-0001';

/** Seed a connector subscription binding the service to a vendor/connector. */
async function seedConnector(t: TestConvex): Promise<void> {
  await t.mutation(internal.costVendors.registerSubscription, {
    connectorId: CONNECTOR_ID,
    vendorId: VENDOR_ID,
    serviceId: SERVICE_ID,
    plan: 'synthetic-plan',
    lifecycle: 'ACTIVE',
    monthlyBaseMinor: 0,
    currency: 'USD',
  });
}

/** Seed a connection policy with a per-minute rate limit for the service. */
async function seedRateLimitPolicy(t: TestConvex, rateLimitPerMinute: number): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('connectionPolicies', {
      policyId: 'pol-0001',
      serviceId: SERVICE_ID,
      destination: 'vendor:compliance',
      allowed: true,
      classificationCeiling: 'INTERNAL',
      rateLimitPerMinute,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });
}

/** Seed an active vendor price version (REQUEST unit) effective at NOW. */
async function seedPrice(t: TestConvex, unitPriceMinor: number): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('vendorPriceVersions', {
      pricingVersionId: 'pv-0001',
      vendorId: VENDOR_ID,
      unitType: 'REQUEST',
      unitPriceMinor,
      currency: 'USD',
      pricingSource: 'synthetic-contract',
      effectiveFrom: NOW - 1_000,
      createdAt: NOW - 1_000,
    });
  });
}

/** Seed a connector-scoped quota allocation for the current billing period. */
async function seedQuota(
  t: TestConvex,
  limitQuantity: number,
  consumedQuantity: number,
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('quotaAllocations', {
      quotaId: 'quota-0001',
      scope: 'CONNECTOR',
      scopeId: CONNECTOR_ID,
      connectorId: CONNECTOR_ID,
      billingPeriod: BILLING_PERIOD,
      limitQuantity,
      consumedQuantity,
      unitType: 'REQUEST',
      thresholdStatus: 'OK',
      updatedAt: NOW,
    });
  });
}

/** Seed a connector spending limit for the current billing period. */
async function seedSpendingLimit(
  t: TestConvex,
  limitMinor: number,
  consumedMinor: number,
  action: 'WARN' | 'THROTTLE' | 'BLOCK',
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('spendingLimits', {
      limitId: 'limit-0001',
      connectorId: CONNECTOR_ID,
      vendorId: VENDOR_ID,
      billingPeriod: BILLING_PERIOD,
      limitMinor,
      consumedMinor,
      currency: 'USD',
      action,
      thresholdStatus: 'OK',
      updatedAt: NOW,
    });
  });
}

/** Seed a connector-scoped usage budget. */
async function seedBudget(t: TestConvex, limitMinor: number, consumedMinor: number): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('usageBudgets', {
      budgetId: 'budget-0001',
      scope: 'CONNECTOR',
      scopeId: CONNECTOR_ID,
      billingPeriod: BILLING_PERIOD,
      limitMinor,
      consumedMinor,
      currency: 'USD',
      warningThresholdPct: 80,
      thresholdStatus: 'OK',
      updatedAt: NOW,
    });
  });
}

async function enforce(t: TestConvex) {
  return t.mutation(internal.costGuard.enforceGovernedDispatch, {
    serviceId: SERVICE_ID,
    now: NOW,
  });
}

describe('enforceGovernedDispatch — pre-dispatch cost & rate guard', () => {
  it('ALLOWs when the service has no connectors', async () => {
    const t = setup();
    const result = await enforce(t);
    expect(result).toEqual({ allowed: true, connectorsEvaluated: 0 });
  });

  it('ALLOWs a connector with no configured controls', async () => {
    const t = setup();
    await seedConnector(t);
    const result = await enforce(t);
    expect(result).toEqual({ allowed: true, connectorsEvaluated: 1 });
  });

  it('denies with RATE_LIMITED / CLEAN_RETRYABLE once the per-minute window is exceeded', async () => {
    const t = setup();
    await seedConnector(t);
    await seedRateLimitPolicy(t, 1);

    const first = await enforce(t);
    expect(first).toEqual({ allowed: true, connectorsEvaluated: 1 });

    const second = await enforce(t);
    expect(second).toEqual({
      allowed: false,
      code: 'RATE_LIMITED',
      disposition: 'CLEAN_RETRYABLE',
      connectorsEvaluated: 1,
    });
  });

  it('denies with QUOTA_EXCEEDED / HELD when the connector quota is exhausted', async () => {
    const t = setup();
    await seedConnector(t);
    await seedQuota(t, 10, 10);

    const result = await enforce(t);
    expect(result).toEqual({
      allowed: false,
      code: 'QUOTA_EXCEEDED',
      disposition: 'HELD',
      connectorsEvaluated: 1,
    });
  });

  it('denies with SPEND_LIMIT_BLOCKED / HELD when a BLOCK spending limit is reached', async () => {
    const t = setup();
    await seedConnector(t);
    await seedPrice(t, 50);
    await seedSpendingLimit(t, 100, 100, 'BLOCK');

    const result = await enforce(t);
    expect(result).toEqual({
      allowed: false,
      code: 'SPEND_LIMIT_BLOCKED',
      disposition: 'HELD',
      connectorsEvaluated: 1,
    });
  });

  it('denies with SPEND_LIMIT_BLOCKED / HELD when a THROTTLE spending limit is reached', async () => {
    const t = setup();
    await seedConnector(t);
    await seedPrice(t, 50);
    await seedSpendingLimit(t, 100, 100, 'THROTTLE');

    const result = await enforce(t);
    expect(result).toEqual({
      allowed: false,
      code: 'SPEND_LIMIT_BLOCKED',
      disposition: 'HELD',
      connectorsEvaluated: 1,
    });
  });

  it('ALLOWs when a WARN spending limit is reached (warn only, never blocks)', async () => {
    const t = setup();
    await seedConnector(t);
    await seedPrice(t, 50);
    await seedSpendingLimit(t, 100, 100, 'WARN');

    const result = await enforce(t);
    expect(result).toEqual({ allowed: true, connectorsEvaluated: 1 });
  });

  it('denies with BUDGET_EXCEEDED / HELD when the connector budget is exhausted', async () => {
    const t = setup();
    await seedConnector(t);
    await seedBudget(t, 100, 100);

    const result = await enforce(t);
    expect(result).toEqual({
      allowed: false,
      code: 'BUDGET_EXCEEDED',
      disposition: 'HELD',
      connectorsEvaluated: 1,
    });
  });

  it('consumes the rate-limit window (durable state advances on ALLOW)', async () => {
    const t = setup();
    await seedConnector(t);
    await seedRateLimitPolicy(t, 5);

    await enforce(t);

    const windows = await t.run(async (ctx) => ctx.db.query('rateLimitWindows').collect());
    expect(windows).toHaveLength(1);
    expect(windows[0]?.consumed).toBe(1);
    expect(windows[0]?.limit).toBe(5);
  });
});

describe('recordGovernedDispatchUsage — post-delivery recording', () => {
  it('records one usage row and one cost event for a priced dispatch', async () => {
    const t = setup();
    await seedConnector(t);
    await seedPrice(t, 50);

    const result = await t.mutation(internal.costGuard.recordGovernedDispatchUsage, {
      requestId: 'req-0001',
      serviceId: SERVICE_ID,
      now: NOW,
    });
    expect(result).toEqual({ recorded: true, duplicate: false, connectorsRecorded: 1 });

    const usage = await t.run(async (ctx) => ctx.db.query('apiUsageRecords').collect());
    const costs = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(usage).toHaveLength(1);
    expect(usage[0]?.quantity).toBe(1);
    expect(usage[0]?.billingPeriod).toBe(BILLING_PERIOD);
    expect(costs).toHaveLength(1);
    expect(costs[0]?.amountMinor).toBe(50);
    expect(costs[0]?.costStatus).toBe('ESTIMATED');
  });

  it('is idempotent on replay — no duplicate usage and no duplicate charge', async () => {
    const t = setup();
    await seedConnector(t);
    await seedPrice(t, 50);

    const first = await t.mutation(internal.costGuard.recordGovernedDispatchUsage, {
      requestId: 'req-0002',
      serviceId: SERVICE_ID,
      now: NOW,
    });
    expect(first.duplicate).toBe(false);

    const second = await t.mutation(internal.costGuard.recordGovernedDispatchUsage, {
      requestId: 'req-0002',
      serviceId: SERVICE_ID,
      now: NOW,
    });
    expect(second).toEqual({ recorded: true, duplicate: true, connectorsRecorded: 1 });

    const usage = await t.run(async (ctx) => ctx.db.query('apiUsageRecords').collect());
    const costs = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(usage).toHaveLength(1);
    expect(costs).toHaveLength(1);
  });

  it('records usage without fabricating a charge when no price version covers the instant', async () => {
    const t = setup();
    await seedConnector(t);

    const result = await t.mutation(internal.costGuard.recordGovernedDispatchUsage, {
      requestId: 'req-0003',
      serviceId: SERVICE_ID,
      now: NOW,
    });
    expect(result).toEqual({ recorded: true, duplicate: false, connectorsRecorded: 1 });

    const usage = await t.run(async (ctx) => ctx.db.query('apiUsageRecords').collect());
    const costs = await t.run(async (ctx) => ctx.db.query('apiCostEvents').collect());
    expect(usage).toHaveLength(1);
    expect(costs).toHaveLength(0);
  });

  it('recovers the tenant from the durable job row when not passed', async () => {
    const t = setup();
    await seedConnector(t);
    await seedPrice(t, 50);
    await t.run(async (ctx) => {
      await ctx.db.insert('jobQueue', {
        jobId: 'req-0004',
        type: 'governed.request',
        payloadJson: '{}',
        attempt: 0,
        maxAttempts: 3,
        enqueuedAt: NOW,
        availableAt: NOW,
        status: 'ACKED',
        tenantId: 'SYNTH-TENANT-A',
        environment: 'PRODUCTION',
        leaseRecoveries: 0,
        updatedAt: NOW,
        createdAt: NOW,
      });
    });

    await t.mutation(internal.costGuard.recordGovernedDispatchUsage, {
      requestId: 'req-0004',
      serviceId: SERVICE_ID,
      now: NOW,
    });

    const usage = await t.run(async (ctx) => ctx.db.query('apiUsageRecords').collect());
    expect(usage).toHaveLength(1);
    expect(usage[0]?.tenantId).toBe('SYNTH-TENANT-A');
  });
});
