// ARMA API Hub — governed dispatch job handler (Phase 8 hardening).
//
// This is the worker's ACTUAL governed dispatch path. It is the only sanctioned
// way a durable job reaches the Compliance Core transport, and it enforces the
// Hub's onboarding routing gate BEFORE any transport call. A job whose routing
// decision is not an explicit ALLOW is refused and never forwarded.
//
// LOCKED ARCHITECTURE: PRODUCT -> ARMA API HUB -> FSTS COMPLIANCE CORE.
// The Hub transports; the Core decides. A transport outcome is never a verdict.
//
// The routing gate is INJECTED (in production it is the Hub's Convex
// `productOnboardings.route` internal query, which loads the onboarding from
// durable server-side records and enforces the caller's service scope). The
// handler never re-implements the decision.

import type {
  ComplianceCoreTransport,
  ResolvedCredential,
  RoutingGate,
} from '@arma/compliance-core-client';
import { createGovernedDispatcher } from '@arma/compliance-core-client';
import type { Job } from './queue.js';
import type { JobHandler, JobOutcome } from './processor.js';
import type { FailureClass } from './retry.js';

/** The payload a governed-dispatch job carries. */
export interface GovernedDispatchJobPayload {
  readonly request: Parameters<RoutingGate>[0];
  readonly signed: Parameters<ComplianceCoreTransport['forward']>[0];
  readonly governedBody: string;
}

/** The receipt binding recorded after a governed dispatch is acknowledged. */
export interface ReceiptRecordInput {
  readonly eventId: string;
  readonly serviceId: string;
  readonly signatureAlgorithm: string;
  readonly keyId: string;
  readonly bodyHash: string;
}

/**
 * The Hub-side receipt recorder. Receipts store hashes, algorithm metadata and
 * key references only \u2014 never raw signatures, secrets or protected payloads.
 *
 * Injected so the worker never imports Convex directly. In production this is
 * the authenticated Hub-internal `/receipts/*` boundary; in tests it is the
 * real `internal.receipts.*` mutation under convex-test.
 */
export interface ReceiptRecorder {
  record(input: ReceiptRecordInput): Promise<{ readonly receiptId: string }>;
  verify(receiptId: string): Promise<boolean>;
}

/**
 * Build the worker's governed dispatch handler. A routing refusal is a DECISION,
 * not a transient transport failure: it is never forwarded and never retried as
 * a transport failure. But a refusal is NOT blanket-classified as terminal — its
 * disposition comes from the routing authority:
 *
 *   * TERMINAL        → dead-lettered (REVOKED/REJECTED, impersonation, forged
 *                       history, unsupported version, disallowed op/scope).
 *   * HELD            → held (SUSPENDED onboarding, not-yet-ACTIVE, temporary
 *                       gate/dependency failure); no retry budget consumed.
 *   * CLEAN_RETRYABLE → retried (transport failed before a side effect).
 *   * AMBIGUOUS       → quarantined for reconciliation (remote may have
 *                       accepted); never blindly retried.
 *
 * An accepted side effect must never be duplicated.
 */
export function createGovernedJobHandler(deps: {
  readonly gate: RoutingGate;
  readonly transport: ComplianceCoreTransport;
  readonly resolveCredential?: (reference: string) => Promise<ResolvedCredential>;
  /**
   * Record and verify a signed receipt once the transport acknowledges the
   * dispatch. A receipt that cannot be confirmed is an AMBIGUOUS outcome: the
   * work was delivered but its acknowledgement is unproven, so it is
   * quarantined for reconciliation rather than blindly re-delivered.
   */
  readonly receipts?: ReceiptRecorder;
}): JobHandler<GovernedDispatchJobPayload> {
  const dispatcher = createGovernedDispatcher(deps);
  return async (job: Job<GovernedDispatchJobPayload>): Promise<JobOutcome> => {
    const result = await dispatcher.dispatch(job.payload);
    if (!result.dispatched) {
      // The request was refused by the routing gate before any transport call.
      // Carry the routing authority's disposition; default to TERMINAL only when
      // the authority did not supply one.
      const failureClass: FailureClass = result.disposition ?? 'TERMINAL';
      return { ok: false, failureClass, reason: `ROUTING_DENIED:${result.code}` };
    }
    if (result.transport.ok) {
      if (deps.receipts === undefined) return { ok: true };
      // The transport acknowledged the dispatch. Record a receipt bound to the
      // request identity, the resolved credential reference and the dispatched
      // payload hash, then verify it. A failure to confirm the receipt is an
      // AMBIGUOUS outcome — never a silent success and never a blind retry.
      const signed = job.payload.signed;
      try {
        const { receiptId } = await deps.receipts.record({
          eventId: signed.requestId,
          serviceId: signed.serviceIdentityId,
          signatureAlgorithm: result.credential?.algorithm ?? 'HMAC-SHA256',
          keyId: result.credential?.keyId ?? signed.serviceIdentityId,
          bodyHash: signed.payloadHash,
        });
        const verified = await deps.receipts.verify(receiptId);
        if (!verified) {
          return { ok: false, failureClass: 'AMBIGUOUS', reason: 'RECEIPT_UNVERIFIED' };
        }
        return { ok: true, receiptId };
      } catch {
        return { ok: false, failureClass: 'AMBIGUOUS', reason: 'RECEIPT_UNCONFIRMED' };
      }
    }
    // A transport outcome is never a compliance verdict.
    //
    // PM finding 3: the transport's EXPLICIT delivery disposition is consumed
    // first. The contract-backed transport sets `disposition` on every failure
    // (CLEAN_RETRYABLE / AMBIGUOUS / TERMINAL / HELD), so a governance HOLD is
    // preserved as HELD rather than flattened into a terminal denial, and an
    // AMBIGUOUS outcome is quarantined rather than blindly retried.
    //
    // The `ambiguous`/`retryable` flags remain as a FALLBACK only for
    // transports that predate the explicit disposition (e.g. a scripted test
    // double). They can never weaken an explicit disposition.
    const explicit = result.transport.disposition;
    const failureClass: FailureClass =
      explicit !== undefined
        ? explicit
        : result.transport.ambiguous === true
          ? 'AMBIGUOUS'
          : result.transport.retryable
            ? 'CLEAN_RETRYABLE'
            : 'TERMINAL';
    return {
      ok: false,
      failureClass,
      reason: `TRANSPORT_FAILED:${result.transport.error.error}`,
    };
  };
}
