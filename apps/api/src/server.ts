import { loadConfig } from '@arma/config';
import { buildApp } from './app.js';
import { createShutdownHandler } from './lifecycle.js';
import { buildRuntimeBoundaries } from './runtime.js';

/**
 * Executable API entrypoint.
 *
 * PM finding 1: this process previously started `buildApp({ config })` with no
 * trusted identity resolver, no durable dispatch enqueuer and no durable
 * operational sink, so every governed route failed closed at runtime. The
 * boundaries are now composed from explicit configuration (see `runtime.ts`);
 * a missing value still leaves the boundary ABSENT and the app still fails
 * closed — nothing is defaulted, assumed or fabricated.
 *
 * DEF-010: SIGINT/SIGTERM now drain the server gracefully via an idempotent
 * shutdown handler instead of terminating without closing in-flight requests.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const boundaries = buildRuntimeBoundaries(config);
  const app = buildApp({ config, ...boundaries });
  const shutdown = createShutdownHandler(app, (error: unknown) => {
    console.error('api: shutdown error', error instanceof Error ? error.message : 'unknown');
  });
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
  await app.listen({ port: config.API_HUB_API_PORT, host: '0.0.0.0' });

  // Graceful, idempotent shutdown: repeated signals close the server exactly
  // once and an in-flight request is allowed to finish.
  const shutdown = createShutdownHandler(app, (error: unknown) => {
    console.error('api: shutdown error', error instanceof Error ? error.message : 'unknown');
    process.exitCode = 1;
  });
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
main().catch((error: unknown) => {
  console.error('api: fatal startup error', error instanceof Error ? error.message : 'unknown');
  process.exitCode = 1;
});
