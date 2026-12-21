import { loadConfig } from '@arma/config';
import { buildApp } from './app.js';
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
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const boundaries = buildRuntimeBoundaries(config);
  const app = buildApp({ config, ...boundaries });
  await app.listen({ port: config.API_HUB_API_PORT, host: '0.0.0.0' });
}
main().catch((error: unknown) => {
  console.error('api: fatal startup error', error instanceof Error ? error.message : 'unknown');
  process.exitCode = 1;
});
