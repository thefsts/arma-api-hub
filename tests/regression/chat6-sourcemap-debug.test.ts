// Chat 6 regression suite — production source-map policy and opt-in debug build.
//
// The P0 performance pass disabled `sourceMap`/`declarationMap` in
// `tsconfig.base.json` to shrink the deployed runtime artifact (~31% smaller,
// zero `.map` files in `dist/`). That is the right default for production, but
// it removes stack-trace source mapping. These tests lock in BOTH halves of the
// decision:
//
//   1. Production `dist/` stays map-free (the default build never emits maps).
//   2. A self-contained debug build (`pnpm build:debug`) emits maps into a
//      separate, git-ignored `dist-debug/` directory — retaining diagnostic
//      capability without increasing deployed runtime size.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readJson(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as Record<string, unknown>;
}

describe('CHAT6-SOURCEMAP — production build is map-free, debug build is opt-in', () => {
  it('tsconfig.base.json keeps sourceMap and declarationMap disabled', () => {
    const base = readJson('tsconfig.base.json') as {
      compilerOptions: Record<string, unknown>;
    };
    expect(base.compilerOptions.sourceMap).toBe(false);
    expect(base.compilerOptions.declarationMap).toBe(false);
  });

  it.each(['apps/api', 'apps/worker'])(
    '%s ships a debug tsconfig that emits maps to a separate dist-debug directory',
    (app) => {
      const debug = readJson(`${app}/tsconfig.debug.json`) as {
        extends: string;
        compilerOptions: Record<string, unknown>;
      };
      expect(debug.extends).toBe('./tsconfig.json');
      expect(debug.compilerOptions.sourceMap).toBe(true);
      expect(debug.compilerOptions.inlineSources).toBe(true);
      expect(debug.compilerOptions.outDir).toBe('dist-debug');
      // The debug build must not overwrite the production dist or emit
      // declaration files that would duplicate the production artifact.
      expect(debug.compilerOptions.declaration).toBe(false);
      expect(debug.compilerOptions.declarationMap).toBe(false);
      expect(debug.compilerOptions.composite).toBe(false);
    },
  );

  it.each(['apps/api', 'apps/worker'])('%s exposes a build:debug script', (app) => {
    const pkg = readJson(`${app}/package.json`) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['build:debug']).toBe('tsc -p tsconfig.debug.json');
  });

  it('root package.json and turbo.json wire the build:debug task', () => {
    const rootPkg = readJson('package.json') as { scripts: Record<string, string> };
    expect(rootPkg.scripts['build:debug']).toBe('turbo run build:debug');

    const turbo = readJson('turbo.json') as {
      tasks: Record<string, { dependsOn?: string[]; outputs?: string[] }>;
    };
    expect(turbo.tasks['build:debug']).toBeDefined();
    expect(turbo.tasks['build:debug']?.outputs).toContain('dist-debug/**');
    // The debug build depends on the production build of its workspace deps so
    // the referenced `.d.ts` files exist before the app compiles.
    expect(turbo.tasks['build:debug']?.dependsOn).toContain('^build');
  });

  it('.gitignore excludes the debug build output', () => {
    const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
    expect(ignore.split('\n')).toContain('dist-debug/');
  });

  it('eslint ignores the debug build output', () => {
    const eslintConfig = readFileSync(join(ROOT, 'eslint.config.js'), 'utf8');
    expect(eslintConfig).toContain('**/dist-debug/**');
  });
});
