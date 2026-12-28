// Phase 9 · Chat 2 — governed client disposition preservation (PM correction #2).
//
// Proves the shared client result preserves AMBIGUOUS and HELD outcomes end to
// end: an uncertain outcome is never downgraded to a blind retry, a governance
// hold is never flattened to TERMINAL, an ambiguous failure is dispatched once
// (no duplicate charge), and correlation/idempotency identifiers are preserved.

import { describe, expect, it } from 'vitest';
import { baseManifest, makeHarness } from '@fsts/governed-product-conformance';
import type { GovernedRequest, HubResponse } from '@fsts/governed-product-client';
import { planRetry } from '@fsts/governed-product-client';

const SUBJECT = {
  manifest: baseManifest(),
  environment: 'PRODUCTION' as const,
  tenantId: 'tenant-conformance',
  credentialReference: 'hub-keyid:conformance-subject',
};

const INPUT = { resourceId: 'ev-000001', payload: { reference: 'ref-0001' } };

function scripted(response: HubResponse | ((req: GovernedRequest) => HubResponse)) {
  return makeHarness({
    ...SUBJECT,
    script: (req) => (typeof response === 'function' ? response(req) : response),
  });
}

describe('governed client — AMBIGUOUS / HELD disposition preservation', () => {
  it('never downgrades a transport AMBIGUOUS to a blind CLEAN_RETRYABLE retry', async () => {
    const { client, transport } = scripted({
      ok: false,
      code: 'RATE_LIMITED',
      correlationId: 'corr-0001',
      disposition: 'AMBIGUOUS',
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.ambiguous).toBe(true);
      expect(result.retryable).toBe(false);
    }
    expect(transport.sent).toHaveLength(1);
  });

  it('preserves HELD for a governance hold even when the transport reports TERMINAL', async () => {
    const { client } = scripted({
      ok: false,
      code: 'INTEGRATION_INACTIVE',
      correlationId: 'corr-0002',
      disposition: 'TERMINAL',
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INTEGRATION_INACTIVE');
      expect(result.disposition).toBe('HELD');
      expect(result.retryable).toBe(false);
    }
  });

  it('keeps AMBIGUOUS ahead of HELD when the transport reports AMBIGUOUS', async () => {
    const { client } = scripted({
      ok: false,
      code: 'INTEGRATION_INACTIVE',
      correlationId: 'corr-0003',
      disposition: 'AMBIGUOUS',
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.disposition).toBe('AMBIGUOUS');
  });

  it('never retries a terminal denial even if a transport claims CLEAN_RETRYABLE', async () => {
    const { client } = scripted({
      ok: false,
      code: 'VALIDATION_FAILED',
      correlationId: 'corr-0004',
      disposition: 'CLEAN_RETRYABLE',
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.disposition).toBe('TERMINAL');
      expect(result.retryable).toBe(false);
    }
  });

  it('quarantines a transport throw as AMBIGUOUS with a single dispatch', async () => {
    const { client, transport } = makeHarness({
      ...SUBJECT,
      script: () => {
        throw new Error('socket hang up');
      },
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.disposition).toBe('AMBIGUOUS');
      expect(result.ambiguous).toBe(true);
      expect(result.retryable).toBe(false);
      expect(result.cause).toBe('TRANSPORT_THREW');
    }
    expect(transport.sent).toHaveLength(1);
  });

  it('preserves correlationId and requestId across an ambiguous outcome', async () => {
    const { client, transport } = scripted((req) => ({
      ok: false,
      code: 'DEPENDENCY_UNAVAILABLE',
      correlationId: req.correlationId,
      disposition: 'AMBIGUOUS',
    }));
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.correlationId).toBe(transport.sent[0]?.correlationId);
      expect(result.requestId).toBe(transport.sent[0]?.requestId);
      expect(result.correlationId).not.toBe(result.requestId);
    }
  });

  it('does not plan an automatic retry for AMBIGUOUS or HELD dispositions', () => {
    const schedule = [1000, 5000, 30000, 120000, 600000];
    expect(planRetry('AMBIGUOUS', schedule, 5).maxAttempts).toBe(0);
    expect(planRetry('HELD', schedule, 5).maxAttempts).toBe(0);
    expect(planRetry('HELD', schedule, 5).scheduleMs).toEqual([]);
    expect(planRetry('CLEAN_RETRYABLE', schedule, 5).maxAttempts).toBe(5);
  });
});

describe('governed client — acceptance state preserved (PM follow-up)', () => {
  it('preserves accepted + receiptStatus ACCEPTED on success', async () => {
    const { client } = scripted({
      ok: true,
      body: '{"accepted":true}',
      correlationId: 'corr-acc-1',
      accepted: true,
      receiptStatus: 'ACCEPTED',
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.accepted).toBe(true);
      expect(result.receiptStatus).toBe('ACCEPTED');
      // Acceptance is NOT completion and never a verdict.
      expect(Object.keys(result)).not.toContain('completed');
      expect(Object.keys(result)).not.toContain('verdict');
      expect(Object.keys(result)).not.toContain('compliant');
    }
  });

  it('preserves DUPLICATE receipt status without claiming completion', async () => {
    const { client } = scripted({
      ok: true,
      body: '{}',
      correlationId: 'corr-acc-2',
      accepted: true,
      receiptStatus: 'DUPLICATE',
    });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.accepted).toBe(true);
      expect(result.receiptStatus).toBe('DUPLICATE');
    }
  });

  it('stays backwards-compatible when a scripted transport omits acceptance state', async () => {
    const { client } = scripted({ ok: true, body: '{}', correlationId: 'corr-acc-3' });
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.accepted).toBeUndefined();
      expect(result.receiptStatus).toBeUndefined();
    }
  });

  it('preserves correlationId/requestId alongside acceptance state', async () => {
    const { client, transport } = scripted((req) => ({
      ok: true,
      body: '{}',
      correlationId: req.correlationId,
      accepted: true,
      receiptStatus: 'ACCEPTED',
    }));
    const result = await client.call('evidence.record', INPUT);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.correlationId).toBe(transport.sent[0]?.correlationId);
      expect(result.requestId).toBe(transport.sent[0]?.requestId);
    }
  });
});
