// ARMA API Hub — live DEVELOPMENT E2E harness: default runtime deps (Chat 4).
//
// The default implementations the owner-authorized live suite uses:
//   * `readJob` shells out to `npx convex run jobQueue:getByJobId` against the
//     DEVELOPMENT deployment (requires the operator's Convex CLI auth);
//   * `startWorker` spawns the built worker (`apps/worker/dist/main.js`) with
//     the DEVELOPMENT boundary env, capturing stdout/stderr as evidence.
//
// Nothing here runs during `pnpm test`: the live suite is skipped unless
// `API_HUB_LIVE_E2E_AUTHORIZED=true`.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { JobRow, LiveDeps, WorkerHandle } from './runner.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Repository root: tests/certification/live -> ../../.. */
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

function parseConvexRunOutput(stdout: string): unknown {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // `convex run` may print a leading banner; take the last JSON-looking line.
    const lines = trimmed
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('{') || l.startsWith('[') || l === 'null');
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(lines[i] as string) as unknown;
      } catch {
        // try the previous line
      }
    }
    return null;
  }
}

export function readJobViaConvex(jobId: string): JobRow | null {
  const stdout = execFileSync(
    'npx',
    ['convex', 'run', 'jobQueue:getByJobId', JSON.stringify({ jobId })],
    { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const parsed = parseConvexRunOutput(stdout);
  if (parsed === null || typeof parsed !== 'object') return null;
  return parsed as JobRow;
}

export function startWorkerProcess(env: Record<string, string>): Promise<WorkerHandle> {
  const logs: string[] = [];
  const child: ChildProcess = spawn('node', ['apps/worker/dist/main.js'], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));

  const stop = async (signal: NodeJS.Signals): Promise<void> => {
    if (child.exitCode !== null) return;
    child.kill(signal);
    await new Promise<void>((resolveExit) => {
      const timer = setTimeout(() => resolveExit(), 5_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolveExit();
      });
    });
  };

  return Promise.resolve({
    logs,
    stop: () => stop('SIGTERM'),
    kill: () => stop('SIGKILL'),
  });
}

export function defaultLiveDeps(): LiveDeps {
  return {
    readJob: async (jobId) => readJobViaConvex(jobId),
    startWorker: (env) => startWorkerProcess(env),
  };
}
