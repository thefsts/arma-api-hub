// ARMA API Hub — live DEVELOPMENT E2E harness: evidence collection (Chat 4).
//
// Evidence is written as JSONL (one redacted record per line) under a run
// directory. Nothing is written until a record is added, so a preflight-only
// dry run leaves no artifacts. Every record is redacted before it is written
// and re-checked so a secret can never reach disk.

import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { containsSecret, redactValue } from './redact.js';

export type EvidenceKind =
  | 'run.start'
  | 'preflight'
  | 'seed.plan'
  | 'case.start'
  | 'case.result'
  | 'queue.observation'
  | 'gate.decision'
  | 'transport.outcome'
  | 'worker.log'
  | 'rollback'
  | 'run.end';

export interface EvidenceRecord {
  readonly at: string;
  readonly kind: EvidenceKind;
  readonly caseId?: string;
  readonly data: unknown;
}

export interface EvidenceCollectorOptions {
  readonly runId: string;
  readonly directory: string;
  readonly secrets: readonly string[];
  /** Commit under test, recorded on every run. */
  readonly commit: string;
}

export class EvidenceCollector {
  private readonly records: EvidenceRecord[] = [];
  private readonly file: string;
  private readonly startedAt = new Date().toISOString();

  constructor(private readonly options: EvidenceCollectorOptions) {
    mkdirSync(options.directory, { recursive: true });
    this.file = join(options.directory, `${options.runId}.jsonl`);
  }

  get path(): string {
    return this.file;
  }

  record(kind: EvidenceKind, data: unknown, caseId?: string): void {
    const redacted = redactValue(data, this.options.secrets);
    const serialized = JSON.stringify(redacted);
    if (containsSecret(serialized, this.options.secrets)) {
      // Defence in depth: a value-based redaction failure must never persist.
      throw new Error('EVIDENCE_REDACTION_FAILED: a secret survived redaction');
    }
    const entry: EvidenceRecord = {
      at: new Date().toISOString(),
      kind,
      ...(caseId !== undefined ? { caseId } : {}),
      data: redacted,
    };
    this.records.push(entry);
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  /** Write the run summary (counts, per-case status) as a separate JSON file. */
  writeSummary(summary: unknown): string {
    const redacted = redactValue(summary, this.options.secrets);
    const path = join(this.options.directory, `${this.options.runId}.summary.json`);
    writeFileSync(path, `${JSON.stringify(redacted, null, 2)}\n`, 'utf8');
    return path;
  }

  get all(): readonly EvidenceRecord[] {
    return this.records;
  }

  get runStartedAt(): string {
    return this.startedAt;
  }
}
