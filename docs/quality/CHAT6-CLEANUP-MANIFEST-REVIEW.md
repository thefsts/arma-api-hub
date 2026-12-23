# Chat 6 — Cleanup Manifest Review (P0 Expanded Authority)

**Date:** 2026-12-23 (UTC)
**Repository:** `thefsts/arma-api-hub`
**Convergence head reviewed:** `4b08926`
**Tracked files at review:** 517

This review refreshes the Chat 6 cleanup manifest against the convergence
candidate. Per the standing directive, **no tracked file was deleted without PM
approval.** The items below are candidates surfaced for a decision.

## Scope checks (all clean)

| Check | Result |
| --- | --- |
| Tracked media/binary files (`png/jpg/gif/webp/mp4/zip/pdf/svg/ico/...`) | **0** |
| Tracked generated artifacts (`dist/`, `node_modules/`, `.turbo/`) | **0** (all git-ignored) |
| Tracked scratch/temp files (`*.log`, `*.tmp`, `*.bak`, `*.orig`, `~`, `wip`, `draft`) | **0** |
| `.gitignore` covers `node_modules/`, `dist/`, `.turbo/` | **YES** |
| Source-map artifacts in runtime `dist/` | **0** (removed in `bac7380`; see performance section) |

No junk, media, or generated artifacts are tracked, and none enter the runtime
deployment package (the build emits JS + `.d.ts` only after `bac7380`).

## Cleanup candidates requiring PM approval

| ID | Path | Size | Nature | Recommendation | Status |
| --- | --- | --- | --- | --- | --- |
| C-1 | `todo.md` (repo root) | 72 lines | Phase 8 "PM HOLD Corrections" scratch checklist; unreferenced anywhere in the repo | **DELETE** — obsolete scratch note; all content superseded by `docs/quality/*` | **AWAITING PM APPROVAL** |
| C-2 | `.nvmrc` (`24`) | 3 bytes | Duplicate Node pin alongside `.node-version` (`24.21.0`) | **DELETE one pin** — keep the precise `.node-version`; CI pins Node 24 independently | **AWAITING PM APPROVAL** |

### Notes

- **C-1 `todo.md`:** a grep across `*.md`, `*.json`, `*.ts`, `*.mjs` (excluding
  `node_modules`) finds no reference to the root `todo.md`. It is a Phase 8
  working scratch note, not a deliverable. It is safe to delete, but it is a
  tracked file, so it is held pending approval.
- **C-2 duplicate Node pins:** `.nvmrc` = `24` and `.node-version` = `24.21.0`
  are both consistent with `engines.node: ">=24.0.0 <25.0.0"`. They serve
  different version-manager conventions (`nvm` vs `nodenv`/`asdf`). They are
  redundant but harmless; two pins can drift. Recommendation: keep the more
  precise `.node-version` and remove `.nvmrc`, or vice-versa — PM's choice.
- **No dependency removals outstanding:** the six unused workspace dependencies
  were already removed in the repair lane (`cdb8c5f`, DEF-012/013 area) and
  `dependency-check.mjs` reports clean across all 19 workspace packages.

## Deployment-package hygiene

- `bac7380` disabled `sourceMap` and `declarationMap` in `tsconfig.base.json`.
  Runtime `dist/` now contains **0 `.map` files** (previously 156 `.map` files,
  531,865 bytes = 31% of total dist). No runtime behavior change; stack traces
  lose source mapping but production bundles are smaller.
- `pnpm sbom` emits `dist/sbom/arma-api-hub.cdx.json` (CycloneDX 1.5, 320
  components) — a build artifact, git-ignored, not part of the runtime package.

## Constraints honoured

- No tracked file deleted without approval.
- No branch deleted.
- No change to licensing, contracts, security specs, QA evidence, or audit
  history.
