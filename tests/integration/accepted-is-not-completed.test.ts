// Accepted is never completed (P0 Chat 2, item 10).
//
// A signed acceptance receipt acknowledges that a delivery was RECEIVED and
// bound to a request. It is never a completion, an execution outcome, or a
// compliance verdict. This suite pins that invariant at the contract level:
//
//   1. RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION is true;
//   2. a verified ACCEPTED receipt is `accepted: true` and carries NO completion
//      field (the receipt schema is strict and has no completed/executed field);
//   3. the receipt status vocabulary has no COMPLETED value;
//   4. a DUPLICATE receipt is accepted but is not a new execution;
//   5. both cross-system contracts state ACCEPTED != COMPLETED.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { signedReceiptSchema } from '@arma/contracts';
import {
  RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION,
  buildSignedReceipt,
  sha256Hex,
  verifySignedReceipt,
} from '@arma/compliance-core-client';

const SECRET = 'test-only-receipt-secret-00000001';
const ISSUER = 'compliance-core';
const KEY_ID = 'core-receipt-key-0001';
const BODY = '{"example":"body"}';
const BODY_HASH = sha256Hex(BODY);
const NOW = 1_700_000_000_000;

const readJson = <T>(rel: string): T =>
  JSON.parse(readFileSync(join(process.cwd(), rel), 'utf8')) as T;

function receipt(status: 'ACCEPTED' | 'DUPLICATE') {
  return buildSignedReceipt({
    receiptId: 'receipt-00000001',
    subjectId: 'request-00000001',
    subjectType: 'SERVICE_REQUEST',
    status,
    accepted: true,
    receivedBodyHash: BODY_HASH,
    acceptedAt: String(NOW),
    issuer: ISSUER,
    keyId: KEY_ID,
    correlationId: 'corr-00000001',
    secret: SECRET,
  });
}

describe('accepted is never completed', () => {
  it('the acceptance-is-not-completion constant is true', () => {
    expect(RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION).toBe(true);
  });

  it('an ACCEPTED receipt verifies but carries no completion field', () => {
    const r = receipt('ACCEPTED');
    const result = verifySignedReceipt(
      JSON.stringify(r),
      {
        expectedRequestId: 'request-00000001',
        expectedCorrelationId: 'corr-00000001',
        expectedBodyHash: BODY_HASH,
      },
      {
        expectedIssuer: ISSUER,
        expectedKeyId: KEY_ID,
        secret: SECRET,
        now: () => NOW,
      },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.status).toBe('ACCEPTED');
      expect(result.receipt.accepted).toBe(true);
    }

    // No completion/execution outcome is represented on a receipt.
    const keys = Object.keys(r);
    expect(keys).not.toContain('completed');
    expect(keys).not.toContain('completion');
    expect(keys).not.toContain('executed');
    expect(keys).not.toContain('outcome');
  });

  it('the receipt schema is strict and rejects a smuggled completion field', () => {
    const r = receipt('ACCEPTED');
    const parsed = signedReceiptSchema.safeParse({ ...r, completed: true });
    expect(parsed.success).toBe(false);
  });

  it('the receipt status vocabulary contains no COMPLETED value', () => {
    const statusEnum = (signedReceiptSchema.shape as { status: { options: readonly string[] } })
      .status.options;
    expect(statusEnum).toEqual(['ACCEPTED', 'REJECTED', 'DUPLICATE', 'DEAD_LETTERED']);
    expect(statusEnum).not.toContain('COMPLETED');
  });

  it('a DUPLICATE receipt is accepted but is not a new execution', () => {
    const r = receipt('DUPLICATE');
    const result = verifySignedReceipt(
      JSON.stringify(r),
      {
        expectedRequestId: 'request-00000001',
        expectedCorrelationId: 'corr-00000001',
        expectedBodyHash: BODY_HASH,
      },
      {
        expectedIssuer: ISSUER,
        expectedKeyId: KEY_ID,
        secret: SECRET,
        now: () => NOW,
      },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.status).toBe('DUPLICATE');
      expect(result.receipt.accepted).toBe(true);
    }
  });

  it('both cross-system contracts state ACCEPTED != COMPLETED', () => {
    const core = readJson<{ honestyInvariants: readonly string[] }>(
      'contracts/compliance-core/core-invocation-contract.json',
    );
    const aiHub = readJson<{
      acceptedVersusCompleted: { invariant: string };
      honestyInvariants?: readonly string[];
    }>('contracts/ai-hub/ai-hub-connector-contract.json');
    expect(core.honestyInvariants).toContain('ACCEPTED != COMPLETED');
    expect(aiHub.acceptedVersusCompleted.invariant).toBe('RECEIPT_ACCEPTANCE_IS_NOT_COMPLETION');
  });
});
