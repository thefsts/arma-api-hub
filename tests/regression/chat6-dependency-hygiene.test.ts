// Chat 6 regression suite — dependency hygiene and documentation integrity.
//
// Newly discovered during the P0 repository audit: five declared workspace
// dependencies were never imported by their package (dead dependency edges),
// and two operational docs referenced Convex modules that do not exist in the
// repository. These tests lock in the corrections so the defects cannot return.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function workspacePackageDirs(): string[] {
  const dirs: string[] = [];
  for (const top of ['apps', 'packages']) {
    const base = join(ROOT, top);
    for (const entry of readdirSync(base)) {
      const dir = join(base, entry);
      if (statSync(dir).isDirectory()) dirs.push(dir);
    }
  }
  return dirs;
}

function sourceText(dir: string): string {
  let text = '';
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.turbo'].includes(entry.name)) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) {
        text += readFileSync(full, 'utf8');
      }
    }
  };
  for (const sub of ['src', 'scripts']) {
    const full = join(dir, sub);
    try {
      if (statSync(full).isDirectory()) visit(full);
    } catch {
      // package has no src/ or scripts/ directory
    }
  }
  return text;
}

describe('CHAT6-DEP-001 no declared workspace dependency is unused', () => {
  it('every @arma/* or @fsts/* dependency is imported by its package', () => {
    const offenders: string[] = [];
    for (const dir of workspacePackageDirs()) {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name?: string;
        dependencies?: Record<string, string>;
      };
      const text = sourceText(dir);
      for (const dep of Object.keys(pkg.dependencies ?? {})) {
        if (!dep.startsWith('@arma/') && !dep.startsWith('@fsts/')) continue;
        if (!text.includes(dep)) offenders.push(`${pkg.name ?? dir} -> ${dep}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('CHAT6-DOC-001 operational docs reference existing Convex modules', () => {
  it('the incident-response runbook points at costControls.ts, not a missing rateLimits.ts', () => {
    const doc = readFileSync(join(ROOT, 'docs/runbooks/OPERATIONS-INCIDENT-RESPONSE.md'), 'utf8');
    expect(doc).toContain('convex/costControls.ts');
    expect(doc).not.toContain('convex/rateLimits.ts');
  });

  it('the dependency reconciliation doc points at jobQueue.ts, not a missing queue.ts', () => {
    const doc = readFileSync(join(ROOT, 'docs/operations/DEPENDENCY-RECONCILIATION.md'), 'utf8');
    expect(doc).toContain('convex/jobQueue.ts');
    expect(doc).not.toContain('convex/queue.ts');
  });

  // DEF-014: three architecture docs referenced Compliance Core modules
  // (convex/apiService.ts, convex/lib/apiPipeline.ts, convex/onboardingControlPlane.ts)
  // that do not exist in this repository. They belong to the sibling Compliance
  // Core repo; each reference is now qualified as "Compliance Core" so a reader
  // cannot mistake it for a missing API Hub module.
  it('every reference to a Compliance Core-only module is qualified as Compliance Core', () => {
    const externalModules = [
      'convex/apiService.ts',
      'convex/lib/apiPipeline.ts',
      'convex/onboardingControlPlane.ts',
    ];
    const docs = [
      'docs/architecture/COMPLIANCE-CORE-INTEGRATION.md',
      'docs/architecture/COMPLIANCE-CORE-FAILURE-MATRIX.md',
      'docs/design/phase9-cross-system-interop/CONTRACT-RECONCILIATION.md',
      'docs/architecture/PHASE9-CORE-REBASELINE.md',
    ];
    for (const rel of docs) {
      const text = readFileSync(join(ROOT, rel), 'utf8');
      if (!externalModules.some((m) => text.includes(m))) continue;
      expect(text).toContain('Compliance Core');
    }
  });
});
