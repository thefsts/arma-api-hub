// ARMA API Hub — QA evidence manifest (Chat 4).
//
// A deterministic, redacted manifest that binds a certification run to its
// exact provenance so it can be exchanged with an external QA authority
// (QUALIVANTA) without leaking secrets. This is the API Hub side of the
// "evidence manifest and hashes" + "repository and exact commit identity" +
// "deployment and environment identity" integration requirements documented in
// `docs/qa/QUALIVANTA-INTEGRATION-REQUIREMENTS.md`.
//
// The manifest carries hashes and identities only — never secret values. The
// caller supplies the already-redacted evidence file path; this module hashes
// the bytes on disk so the hash attests to exactly what was written.

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

export const EVIDENCE_MANIFEST_VERSION = '1.0.0';

export interface EvidenceManifestInput {
  readonly runId: string;
  /** Repository the evidence was produced from (e.g. `thefsts/arma-api-hub`). */
  readonly repository: string;
  /** Exact commit SHA under test. */
  readonly commit: string;
  /** Logical environment (e.g. `DEVELOPMENT`). Never `PRODUCTION` for QA runs. */
  readonly environment: string;
  /** Approved deployment identity (e.g. `merry-mockingbird-631`). */
  readonly deployment: string;
  /** Path to the redacted JSONL evidence file written by the collector. */
  readonly evidenceFile: string;
  /** ISO timestamp the manifest was generated (injected for determinism). */
  readonly generatedAt: string;
  /** Number of secret VALUES that were applied to redaction (count only). */
  readonly redactionSecretCount: number;
}

export interface EvidenceManifest {
  readonly manifestVersion: string;
  readonly runId: string;
  readonly repository: string;
  readonly commit: string;
  readonly environment: string;
  readonly deployment: string;
  readonly generatedAt: string;
  readonly evidence: {
    readonly file: string;
    readonly sha256: string;
    readonly bytes: number;
    readonly recordCount: number;
  };
  readonly redaction: {
    readonly secretCount: number;
    /** Redaction is value-based; only the count is disclosed, never the values. */
    readonly valuesDisclosed: false;
  };
}

/** SHA-256 of a file's exact bytes, lowercase hex. */
export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** SHA-256 of a UTF-8 string, lowercase hex. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Build a deterministic evidence manifest for a redacted JSONL evidence file.
 * The hash is computed over the exact bytes on disk; the record count is the
 * number of non-empty lines. Throws if the evidence file is missing.
 */
export function buildEvidenceManifest(input: EvidenceManifestInput): EvidenceManifest {
  const bytes = statSync(input.evidenceFile).size;
  const raw = readFileSync(input.evidenceFile, 'utf8');
  const recordCount = raw.split('\n').filter((line) => line.trim().length > 0).length;
  return Object.freeze({
    manifestVersion: EVIDENCE_MANIFEST_VERSION,
    runId: input.runId,
    repository: input.repository,
    commit: input.commit,
    environment: input.environment,
    deployment: input.deployment,
    generatedAt: input.generatedAt,
    evidence: Object.freeze({
      file: input.evidenceFile,
      sha256: sha256File(input.evidenceFile),
      bytes,
      recordCount,
    }),
    redaction: Object.freeze({
      secretCount: input.redactionSecretCount,
      valuesDisclosed: false as const,
    }),
  });
}

/** Deterministic SHA-256 of a manifest's canonical JSON (sorted top-level keys). */
export function manifestDigest(manifest: EvidenceManifest): string {
  const sortValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortValue);
    if (value && typeof value === 'object') {
      const src = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(src).sort()) out[key] = sortValue(src[key]);
      return out;
    }
    return value;
  };
  return sha256Text(JSON.stringify(sortValue(manifest)));
}
