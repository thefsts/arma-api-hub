// ARMA API Hub — durable worker entrypoint.
//
// The worker runs the GOVERNED dispatch path: every job it processes is routed
// through the trusted routing gate before any Compliance Core transport call. The
// governed path is composed in `composition.ts`; this entrypoint wires the queue,
// the trusted server clock, and the runtime boundary, then drives the loop.
//
// In Phase 0 / DEVELOPMENT no live boundary is configured and outbound delivery
// is disabled by default, so the loop idles: it proves the governed wiring
// without performing any delivery and without inventing production
// infrastructure.

import { loadConfig, type ApiHubConfig } from '@arma/config';
import { SafeLogger } from '@arma/observability';
import { loadGovernedBoundary, loadGovernedQueue } from './boundary.js';
import { createGovernedWorker } from './composition.js';
import { createWorkerLoop } from './loop.js';
import { InMemoryQueue, type Queue } from './queue.js';
import type { GovernedDispatchJobPayload } from './governedDispatch.js';
import { loadOperationalOutboxBoundary } from './outboxBoundary.js';
import {
  createDisabledOutboxDriver,
  createOutboxDriver,
  type OutboxDriver,
} from './outboxDriver.js';
import { HttpRegivantaTarget } from './regivantaTarget.js';
import { loadNotificationTransport } from './notificationTransport.js';

/**
 * Compose the durable outbox delivery driver.
 *
 * FAIL CLOSED: returns a disabled driver (claims nothing, delivers nothing)
 * unless the outbox is explicitly enabled AND every required value is present.
 * When the outbox IS enabled but misconfigured, this throws so the worker fails
 * at startup rather than silently running without delivery.
 */
function loadOutboxDriver(config: ApiHubConfig, log: SafeLogger): OutboxDriver {
  const boundary = loadOperationalOutboxBoundary(config);
  if (boundary === null) return createDisabledOutboxDriver();

  const serviceId = config.API_HUB_DEV_OUTBOX_SERVICE_ID;
  const environment = config.API_HUB_DEV_OUTBOX_ENVIRONMENT;
  if (typeof serviceId !== 'string' || serviceId.length === 0) {
    throw new Error('CONFIG_INVALID: API_HUB_DEV_OUTBOX_SERVICE_ID is required');
  }
  if (environment === undefined) {
    throw new Error('CONFIG_INVALID: API_HUB_DEV_OUTBOX_ENVIRONMENT is required');
  }
  const endpoint = config.API_HUB_DEV_OUTBOX_DELIVERY_ENDPOINT;
  const authToken = config.API_HUB_DEV_OUTBOX_DELIVERY_AUTH_TOKEN;
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    throw new Error('CONFIG_INVALID: API_HUB_DEV_OUTBOX_DELIVERY_ENDPOINT is required');
  }
  if (typeof authToken !== 'string' || authToken.length === 0) {
    throw new Error('CONFIG_INVALID: API_HUB_DEV_OUTBOX_DELIVERY_AUTH_TOKEN is required');
  }

  const target = new HttpRegivantaTarget({
    endpoint,
    authToken,
    timeoutMs: config.API_HUB_DEV_REQUEST_TIMEOUT_MS,
    targetSystemId: config.API_HUB_DEV_OUTBOX_TARGET_SYSTEM,
  });

  return createOutboxDriver({
    boundary,
    target,
    clock: () => Date.now(),
    leaseOwner: config.API_HUB_DEV_OUTBOX_LEASE_OWNER ?? `worker:${config.API_HUB_ENV}`,
    serviceId,
    environment,
    leaseMs: config.API_HUB_DEV_OUTBOX_LEASE_MS,
    limit: config.API_HUB_DEV_OUTBOX_BATCH_LIMIT,
    ...(config.API_HUB_DEV_OUTBOX_ACK_SIGNING_KEY !== undefined
      ? { ackSigningKey: config.API_HUB_DEV_OUTBOX_ACK_SIGNING_KEY }
      : {}),
    receiverIdempotencyConfirmed: config.API_HUB_DEV_OUTBOX_RECEIVER_IDEMPOTENCY_CONFIRMED === true,
    onEvent: (event) => {
      log.info('outbox.driver', {
        eventType: event.type,
        ...(event.outboxId !== undefined ? { outboxId: event.outboxId } : {}),
        ...(event.attempts !== undefined ? { attempts: event.attempts } : {}),
        ...(event.errorCode !== undefined ? { errorCode: event.errorCode } : {}),
      });
    },
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  const log = new SafeLogger({ level: config.API_HUB_LOG_LEVEL });

  // Load the governed boundary first: it fails closed (throws) on a
  // misconfigured DEVELOPMENT boundary before the worker starts.
  const boundary = loadGovernedBoundary(config);
  // When the DEVELOPMENT boundary is enabled the worker requires the durable
  // HTTP queue (it never represents the in-memory queue as durable). Otherwise
  // it uses the local in-memory queue, which is DEVELOPMENT/local-only.
  const durableQueue = boundary === null ? null : loadGovernedQueue(config);
  const queue: Queue<GovernedDispatchJobPayload> =
    durableQueue ?? new InMemoryQueue<GovernedDispatchJobPayload>();

  log.info('worker.started', {
    environment: config.API_HUB_ENV,
    outboundDeliveryDisabled: config.API_HUB_OUTBOUND_DELIVERY_DISABLED,
    queue: durableQueue === null ? 'in-memory-dev-only' : 'durable-http',
  });

  if (boundary === null) {
    // Fail-closed: no live boundary means no governed dispatch. The loop idles.
    log.info('worker.governed-boundary.unconfigured', {
      note: 'no live internal routing boundary / Core transport configured; idling',
    });
  }

  const worker =
    boundary === null
      ? null
      : createGovernedWorker({
          queue,
          // Trusted server clock; never caller-supplied.
          clock: () => Date.now(),
          boundary,
        });

  // Durable operational outbox delivery driver. Disabled by default: the
  // returned driver claims nothing and delivers nothing unless the outbox is
  // explicitly enabled and fully configured.
  const outboxDriver = loadOutboxDriver(config, log);
  // Notification transport is DISABLED by default and sends nothing.
  const notificationTransport = loadNotificationTransport(config);
  log.info('worker.outbox', {
    outboxEnabled: config.API_HUB_DEV_OUTBOX_ENABLED === true,
    notificationTransportEnabled: notificationTransport.enabled,
  });

  const tick = async (): Promise<void> => {
    const now = Date.now();
    // The outbox driver is independent of the governed dispatch path: a
    // dispatch tick failure must not stop operational delivery from draining.
    await outboxDriver.runOnce(now);
    if (worker === null) {
      // No boundary: reserve-and-hold nothing; simply idle.
      await queue.reserve(now);
      return;
    }
    await worker.runOnce(now);
  };

  const loop = createWorkerLoop({
    intervalMs: config.API_HUB_WORKER_POLL_INTERVAL_MS,
    tick,
    onTickError: (error: unknown) => {
      log.error('worker.tick.failed', {
        errorClass: 'WORKER_TICK_FAILED',
        errorCode: error instanceof Error ? error.message.slice(0, 64) : 'UNKNOWN',
      });
    },
    onStop: () => {
      log.info('worker.stopped', {});
    },
  });

  loop.start();

  const shutdown = (): void => {
    void loop.stop();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  console.error('worker: fatal startup error', error instanceof Error ? error.message : 'unknown');
  process.exitCode = 1;
});
