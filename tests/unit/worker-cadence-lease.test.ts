// Worker cadence, jitter and lease-ownership guards (PR #22 R1/R2, Phase 1A
// items 6 and 7).
//
// These tests pin the three properties the scheduler requirements demand:
//   1. Bounded per-tick jitter that never exceeds `jitterMs` and is re-drawn
//      per tick.
//   2. A lease-owner identity that is stable per instance and distinct across
//      instances.
//   3. A fail-closed guard that rejects a lease shorter than
//      `tick interval + max delivery latency`.

import { hostname } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertLeaseCoversTick,
  createWorkerLoop,
  resolveLeaseOwner,
  resolveWorkerInstanceId,
} from '@arma/worker';

afterEach(() => {
  vi.useRealTimers();
});

describe('worker instance identity (R2)', () => {
  it('uses an explicit API_HUB_WORKER_INSTANCE_ID when configured', () => {
    expect(resolveWorkerInstanceId({ API_HUB_WORKER_INSTANCE_ID: 'pod-abc-123' })).toBe(
      'pod-abc-123',
    );
  });

  it('trims whitespace around an explicit instance id', () => {
    expect(resolveWorkerInstanceId({ API_HUB_WORKER_INSTANCE_ID: '  pod-abc  ' })).toBe('pod-abc');
  });

  it('falls back to <hostname>:<pid> when unset or blank', () => {
    const expected = `${hostname()}:${process.pid}`;
    expect(resolveWorkerInstanceId({})).toBe(expected);
    expect(resolveWorkerInstanceId({ API_HUB_WORKER_INSTANCE_ID: '   ' })).toBe(expected);
  });

  it('is stable across repeated calls for the same process', () => {
    expect(resolveWorkerInstanceId({})).toBe(resolveWorkerInstanceId({}));
  });

  it('derives distinct lease owners per subsystem, environment and instance', () => {
    const instance = 'pod-abc';
    const queue = resolveLeaseOwner('queue', 'development', instance);
    const outbox = resolveLeaseOwner('outbox', 'development', instance);
    const otherEnv = resolveLeaseOwner('outbox', 'production', instance);
    const otherInstance = resolveLeaseOwner('outbox', 'development', 'pod-xyz');

    expect(queue).toBe('worker:queue:development:pod-abc');
    expect(outbox).toBe('worker:outbox:development:pod-abc');
    expect(new Set([queue, outbox, otherEnv, otherInstance]).size).toBe(4);
  });
});

describe('lease covers tick guard (R2)', () => {
  it('accepts a lease equal to tick interval plus max delivery latency', () => {
    expect(() =>
      assertLeaseCoversTick({
        leaseMs: 11_000,
        tickIntervalMs: 1_000,
        maxDeliveryLatencyMs: 10_000,
        label: 'outbox',
      }),
    ).not.toThrow();
  });

  it('accepts a lease longer than the requirement', () => {
    expect(() =>
      assertLeaseCoversTick({
        leaseMs: 60_000,
        tickIntervalMs: 1_000,
        maxDeliveryLatencyMs: 10_000,
        label: 'outbox',
      }),
    ).not.toThrow();
  });

  it('fails closed when the lease is shorter than the requirement', () => {
    expect(() =>
      assertLeaseCoversTick({
        leaseMs: 10_999,
        tickIntervalMs: 1_000,
        maxDeliveryLatencyMs: 10_000,
        label: 'outbox',
      }),
    ).toThrow(/CONFIG_INVALID: outbox lease \(10999ms\) must be >= tick interval/);
  });

  it('names the subsystem in the failure message', () => {
    expect(() =>
      assertLeaseCoversTick({
        leaseMs: 500,
        tickIntervalMs: 1_000,
        maxDeliveryLatencyMs: 10_000,
        label: 'queue',
      }),
    ).toThrow(/CONFIG_INVALID: queue lease/);
  });
});

describe('worker loop bounded jitter (R1)', () => {
  it('fires at exactly intervalMs when jitterMs is omitted', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => {});
    const loop = createWorkerLoop({ intervalMs: 1_000, tick, onTickError: () => {} });
    loop.start();

    await vi.advanceTimersByTimeAsync(999);
    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);
    await loop.stop();
  });

  it('adds floor(random * jitterMs) to each scheduled delay', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => {});
    const loop = createWorkerLoop({
      intervalMs: 1_000,
      jitterMs: 500,
      random: () => 0.5,
      tick,
      onTickError: () => {},
    });
    loop.start();

    // delay = 1000 + floor(0.5 * 500) = 1250
    await vi.advanceTimersByTimeAsync(1_249);
    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);
    await loop.stop();
  });

  it('re-draws the jitter on every tick', async () => {
    vi.useFakeTimers();
    const draws = [0, 1, 0.25];
    let index = 0;
    const tick = vi.fn(async () => {});
    const loop = createWorkerLoop({
      intervalMs: 1_000,
      jitterMs: 400,
      random: () => draws[Math.min(index++, draws.length - 1)] ?? 0,
      tick,
      onTickError: () => {},
    });
    loop.start();

    // First delay: 1000 + floor(0 * 400) = 1000
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tick).toHaveBeenCalledTimes(1);
    // Second delay: 1000 + floor(1 * 400) = 1400
    await vi.advanceTimersByTimeAsync(1_399);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);
    await loop.stop();
  });

  it('never exceeds intervalMs + jitterMs even when random returns 1', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => {});
    const loop = createWorkerLoop({
      intervalMs: 1_000,
      jitterMs: 250,
      random: () => 1,
      tick,
      onTickError: () => {},
    });
    loop.start();

    await vi.advanceTimersByTimeAsync(1_250);
    expect(tick).toHaveBeenCalledTimes(1);
    await loop.stop();
  });

  it('clamps an out-of-range random draw into [0, 1]', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => {});
    const loop = createWorkerLoop({
      intervalMs: 1_000,
      jitterMs: 200,
      random: () => 5,
      tick,
      onTickError: () => {},
    });
    loop.start();

    await vi.advanceTimersByTimeAsync(1_200);
    expect(tick).toHaveBeenCalledTimes(1);
    await loop.stop();
  });

  it('stops scheduling immediately when stop() is called during the jitter wait', async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => {});
    const loop = createWorkerLoop({
      intervalMs: 1_000,
      jitterMs: 500,
      random: () => 0.5,
      tick,
      onTickError: () => {},
    });
    loop.start();
    expect(loop.isRunning()).toBe(true);

    await loop.stop();
    expect(loop.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).not.toHaveBeenCalled();
  });

  it('does not overlap ticks when a tick outlives the interval', async () => {
    vi.useFakeTimers();
    let resolveTick: (() => void) | null = null;
    let calls = 0;
    const loop = createWorkerLoop({
      intervalMs: 1_000,
      jitterMs: 100,
      random: () => 0,
      tick: () => {
        calls += 1;
        return new Promise<void>((resolve) => {
          resolveTick = resolve;
        });
      },
      onTickError: () => {},
    });
    loop.start();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toBe(1);
    // Advance well past the next interval while the tick is still pending.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toBe(1);
    expect(loop.isTickInFlight()).toBe(true);

    resolveTick?.();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toBe(2);
    resolveTick?.();
    await vi.advanceTimersByTimeAsync(0);
    await loop.stop();
  });
});
