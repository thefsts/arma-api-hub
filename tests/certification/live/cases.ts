// ARMA API Hub — live DEVELOPMENT E2E harness: coverage cases (Chat 4).
//
// The 15 cases from `docs/runbooks/CONTROLLED-LIVE-DEVELOPMENT-E2E.md` § Live
// coverage matrix, expressed as data. The runner executes the cases that are
// observable over the authenticated HTTP boundary + worker process, and records
// the rest as NOT EXECUTED with the reason (e.g. a case that needs a fault
// injection path the deployment does not expose).
//
// A case that fails to fail closed, duplicates a dispatch, or forwards after
// revocation is a BLOCKING defect and stops the run.

export type CaseExpectation =
  | 'DISPATCHED_ONCE'
  | 'DENIED'
  | 'HELD'
  | 'DEAD_LETTERED'
  | 'QUARANTINED'
  | 'IDEMPOTENT'
  | 'RECLAIMED'
  | 'RETRIED_BOUNDED'
  | 'DEDUPLICATED'
  | 'PRESERVED';

export interface LiveCase {
  readonly id: string;
  readonly title: string;
  readonly expected: CaseExpectation;
  /** Expected gate/queue denial code, when the case is a denial. */
  readonly expectedCode?: string;
  /**
   * `automated` — the runner can observe the outcome over the authenticated
   * boundary and the worker process. `operator` — the case needs a control-plane
   * action (kill switch, spend limit, credential revocation) that requires a
   * human administrator identity, so the operator drives it and records the
   * observed disposition.
   */
  readonly mode: 'automated' | 'operator';
  /** True when the case requires a fault-injection path that may not exist. */
  readonly needsFaultInjection?: boolean;
}

export const LIVE_CASES: readonly LiveCase[] = [
  {
    id: 'LIVE-01',
    title: 'Positive dispatch',
    expected: 'DISPATCHED_ONCE',
    mode: 'automated',
  },
  {
    id: 'LIVE-02',
    title: 'Unauthorized dispatch (no/invalid service authorization)',
    expected: 'DENIED',
    expectedCode: 'GATE_UNAUTHORIZED',
    mode: 'automated',
  },
  {
    id: 'LIVE-03',
    title: 'Tenant mismatch',
    expected: 'DENIED',
    expectedCode: 'TENANT_MISMATCH',
    mode: 'automated',
  },
  {
    id: 'LIVE-04',
    title: 'Environment mismatch (non-DEVELOPMENT request)',
    expected: 'DENIED',
    expectedCode: 'ENVIRONMENT_MISMATCH',
    mode: 'automated',
  },
  {
    id: 'LIVE-05',
    title: 'Kill-switch hold and release',
    expected: 'HELD',
    mode: 'operator',
  },
  {
    id: 'LIVE-06',
    title: 'Vendor shutdown',
    expected: 'HELD',
    mode: 'operator',
  },
  {
    id: 'LIVE-07',
    title: 'Spend-limit hold',
    expected: 'HELD',
    mode: 'operator',
  },
  {
    id: 'LIVE-08',
    title: 'Credential revocation',
    expected: 'DEAD_LETTERED',
    expectedCode: 'CREDENTIAL_REVOKED',
    mode: 'operator',
  },
  {
    id: 'LIVE-09',
    title: 'Worker restart (lease reclaimed after expiry)',
    expected: 'RECLAIMED',
    mode: 'automated',
  },
  {
    id: 'LIVE-10',
    title: 'Duplicate delivery (idempotent replay / conflicting payload rejected)',
    expected: 'IDEMPOTENT',
    mode: 'automated',
  },
  {
    id: 'LIVE-11',
    title: 'Safe retry within the bounded maxAttempts budget',
    expected: 'RETRIED_BOUNDED',
    mode: 'operator',
  },
  {
    id: 'LIVE-12',
    title: 'Ambiguous delivery quarantine',
    expected: 'QUARANTINED',
    mode: 'operator',
    needsFaultInjection: true,
  },
  {
    id: 'LIVE-13',
    title: 'Cost-event deduplication',
    expected: 'DEDUPLICATED',
    mode: 'operator',
  },
  {
    id: 'LIVE-14',
    title: 'Correlation preservation end to end',
    expected: 'PRESERVED',
    mode: 'automated',
  },
  {
    id: 'LIVE-15',
    title: 'Rollback (disable boundary + control-plane kill switch)',
    expected: 'PRESERVED',
    mode: 'operator',
  },
];

export type CaseStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT EXECUTED';

export interface CaseResult {
  readonly id: string;
  readonly title: string;
  readonly status: CaseStatus;
  readonly expected: CaseExpectation;
  readonly observed?: string;
  readonly evidenceRef?: string;
  readonly note?: string;
}

/** A case that must stop the run when it fails (blocking defect). */
export function isBlockingFailure(result: CaseResult): boolean {
  return result.status === 'FAIL';
}

/**
 * A case that cannot be automated because it needs a fault-injection path the
 * deployment does not expose is recorded as NOT EXECUTED, never PASS.
 */
export function notExecuted(c: LiveCase, reason: string): CaseResult {
  return {
    id: c.id,
    title: c.title,
    status: 'NOT EXECUTED',
    expected: c.expected,
    note: reason,
  };
}
