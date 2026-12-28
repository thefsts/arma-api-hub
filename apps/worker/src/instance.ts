// ARMA API Hub — worker instance identity and lease guard (Phase 9, Chat 1).
//
// PR #22 R2 requires that a lease owner identity is STABLE for the lifetime of
// a worker instance and DISTINCT across instances, and that a lease is never
// shorter than the tick interval plus the maximum expected delivery latency.
// These helpers centralise that logic so the governed queue and the outbox
// driver derive their identities the same way.

import { hostname } from 'node:os';

/**
 * Resolve a stable-per-instance, distinct-across-instances worker identity.
 *
 * An explicit `API_HUB_WORKER_INSTANCE_ID` wins (e.g. a pod name). Otherwise
 * the identity is `<hostname>:<pid>`, which is stable for the process lifetime
 * and distinct between processes/hosts.
 */
export function resolveWorkerInstanceId(config: {
  readonly API_HUB_WORKER_INSTANCE_ID?: string | undefined;
}): string {
  const configured = config.API_HUB_WORKER_INSTANCE_ID;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim();
  }
  return `${hostname()}:${process.pid}`;
}

/** Build a lease owner identity that names the subsystem, env and instance. */
export function resolveLeaseOwner(
  subsystem: 'queue' | 'outbox',
  environment: string,
  instanceId: string,
): string {
  return `worker:${subsystem}:${environment}:${instanceId}`;
}

/**
 * Fail closed when a lease is shorter than the tick interval plus the maximum
 * expected delivery latency. A shorter lease can expire while a live worker is
 * still delivering, letting a second worker claim the same entry.
 */
export function assertLeaseCoversTick(input: {
  readonly leaseMs: number;
  readonly tickIntervalMs: number;
  readonly maxDeliveryLatencyMs: number;
  readonly label: string;
}): void {
  const required = input.tickIntervalMs + input.maxDeliveryLatencyMs;
  if (input.leaseMs < required) {
    throw new Error(
      `CONFIG_INVALID: ${input.label} lease (${input.leaseMs}ms) must be >= tick interval ` +
        `(${input.tickIntervalMs}ms) + max delivery latency (${input.maxDeliveryLatencyMs}ms) = ` +
        `${required}ms`,
    );
  }
}
