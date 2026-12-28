# Source-Map Policy — Production Artifact vs. Opt-In Debug Build

**Date:** 2026-12-28 (UTC)
**Scope:** `apps/api`, `apps/worker`, all `packages/*`
**Related commits:** `bac7380` (disable maps), this change (opt-in debug build)

## Decision

The **production build** (`pnpm build`) emits **no source maps** and **no
declaration maps**. `tsconfig.base.json` keeps:

```jsonc
"declaration": true,
"declarationMap": false,
"sourceMap": false
```

The **debug build** (`pnpm build:debug`) is **opt-in** and emits self-contained
source maps into a separate, git-ignored `dist-debug/` directory. It never
touches the production `dist/`.

## Production debugging impact

| Aspect | Effect of removing maps from `dist/` |
| --- | --- |
| Stack traces | Show compiled `.js` line/column, not original `.ts` line/column. |
| Error attribution | Still precise at the module + error-code level: every failure carries a stable `errorCode` (e.g. `CREDENTIAL_EXPIRED`, `OUTBOX_BOUNDARY_HTTP_500`, `VALIDATION_FAILED`) and structured logs carry correlation ids. |
| Local reproduction | Unaffected — developers run the debug build or `tsx`/vitest against sources. |
| Incident forensics | Use the debug build at the same commit SHA to map a production stack trace back to source. |

The runtime code is written to be diagnosable **without** maps: failures are
classified with explicit codes, not opaque throws, and the observability layer
records structured operational events.

## Retaining diagnostic capability without increasing deployed size

`pnpm build:debug` runs `turbo run build:debug`, which builds each runtime app
with `tsconfig.debug.json`:

```jsonc
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "outDir": "dist-debug",
    "sourceMap": true,
    "inlineSources": true,
    "declaration": false,
    "declarationMap": false,
    "composite": false,
    "incremental": false
  }
}
```

- `inlineSources: true` embeds the original TypeScript in each `.map`, so the map
  is self-contained — no need to keep `.ts` sources alongside the deployed JS.
- `outDir: dist-debug` keeps maps out of the deployed `dist/` entirely.
- `dist-debug/` is git-ignored, so it never enters the repository or a release
  package.

**Measured (current head):** production `dist/` = **0 `.map` files**; debug
`dist-debug/` = 22 `.map` files across the two runtime apps (44 files total).

## When to use which

| Situation | Command | Output |
| --- | --- | --- |
| Production / release artifact | `pnpm build` | `dist/` (JS + `.d.ts`, no maps) |
| Debugging a production stack trace | `pnpm build:debug` at the same SHA | `dist-debug/` (JS + self-contained maps) |
| CI / validation | `pnpm validate` (runs `pnpm build`) | `dist/` only |

## Regression coverage

`tests/regression/chat6-sourcemap-debug.test.ts` (7 tests) locks in:

1. `tsconfig.base.json` keeps `sourceMap: false` and `declarationMap: false`.
2. Each runtime app ships a `tsconfig.debug.json` with `sourceMap: true`,
   `inlineSources: true`, `outDir: dist-debug`, `declaration: false`.
3. Each runtime app exposes `build:debug`.
4. Root `package.json` + `turbo.json` wire the `build:debug` task
   (`dependsOn: ["^build"]`, `outputs: ["dist-debug/**"]`).
5. `.gitignore` excludes `dist-debug/`.
