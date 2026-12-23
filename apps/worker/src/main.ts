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

import { loadConfig } from '@arma/config';
import { SafeLogger } from '@arma/observability';
import { loadGovernedBoundary, loadGovernedQueue } from './boundary.js';
import { createGovernedWorker } from './composition.js';
import { createWorkerLoop } from './loop.js';
import { InMemoryQueue, type Queue } from './queue.js';
import type { GovernedDispatchJobPayload } from './governedDispatch.js';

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

  const tick = async (): Promise<void> => {
    const now = Date.now();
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
