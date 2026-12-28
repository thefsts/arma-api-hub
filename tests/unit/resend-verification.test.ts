// Unit tests for the pure Resend/Svix verification helpers.
//
// These cover the deterministic parts of the centralized Resend webhook
// receiver: the event-type allowlist, the exact From-domain allowlist, Svix
// header parsing, timestamp freshness, the signed-content construction, strict
// event-shape validation, recipient-domain reduction, and the HTTPS destination
// guard. All fixtures are synthetic.

import { describe, expect, it } from 'vitest';
import {
  buildSvixSignedContent,
  extractRecipientDomain,
  extractSenderDomain,
  isAllowedHttpsDestination,
  isOpaqueId,
  isResendSystem,
  isSha256Hex,
  isSupportedResendEventType,
  isSvixTimestampFresh,
  parseResendEventPayload,
  parseSvixSignatureHeader,
  parseSvixTimestamp,
  productMatchesSystemSlug,
  RESEND_MAX_BODY_BYTES,
  RESEND_MAX_SIGNATURE_HEADER_LENGTH,
  RESEND_SENDER_DOMAIN_TO_SYSTEM,
  RESEND_SIGNATURE_TOLERANCE_SECONDS,
  RESEND_SUPPORTED_EVENT_TYPES,
  RESEND_SYSTEMS,
  systemForSenderDomain,
} from '../../convex/lib/resendVerification.js';

const NOW_MS = 1_750_000_000_000;
const NOW_SECONDS = Math.floor(NOW_MS / 1000);

function eventPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'email.delivered',
    created_at: new Date(NOW_MS).toISOString(),
    data: {
      email_id: 'em_00000000000000000000000001',
      from: 'notifications@qualivanta.tech',
      to: ['recipient@example.com'],
      subject: 'never retained',
      text: 'never retained',
    },
    ...overrides,
  };
}

describe('Resend event type allowlist', () => {
  it('accepts exactly the five supported events', () => {
    expect(RESEND_SUPPORTED_EVENT_TYPES).toEqual([
      'email.delivered',
      'email.bounced',
      'email.complained',
      'email.failed',
      'email.delivery_delayed',
    ]);
    for (const type of RESEND_SUPPORTED_EVENT_TYPES) {
      expect(isSupportedResendEventType(type)).toBe(true);
    }
  });

  it('rejects unsupported and malformed event types', () => {
    expect(isSupportedResendEventType('email.sent')).toBe(false);
    expect(isSupportedResendEventType('email.opened')).toBe(false);
    expect(isSupportedResendEventType('email.delivered ')).toBe(false);
    expect(isSupportedResendEventType('')).toBe(false);
    expect(isSupportedResendEventType(null)).toBe(false);
    expect(isSupportedResendEventType(42)).toBe(false);
  });
});

describe('Resend sender domain allowlist', () => {
  it('maps exactly the three product domains', () => {
    expect(RESEND_SENDER_DOMAIN_TO_SYSTEM).toEqual({
      'qualivanta.tech': 'QUALIVANTA',
      'regivanta.com': 'REGIVANTA',
      'operoncrm.com': 'OPERON_CRM',
    });
    expect(systemForSenderDomain('qualivanta.tech')).toBe('QUALIVANTA');
    expect(systemForSenderDomain('regivanta.com')).toBe('REGIVANTA');
    expect(systemForSenderDomain('operoncrm.com')).toBe('OPERON_CRM');
  });

  it('rejects subdomains and lookalike domains', () => {
    expect(systemForSenderDomain('mail.qualivanta.tech')).toBeNull();
    expect(systemForSenderDomain('qualivanta.tech.evil.com')).toBeNull();
    expect(systemForSenderDomain('qualivanta.com')).toBeNull();
    expect(systemForSenderDomain('regivanta.com.br')).toBeNull();
    expect(systemForSenderDomain('')).toBeNull();
  });

  it('normalizes case and whitespace only', () => {
    expect(systemForSenderDomain('  QUALIVANTA.TECH ')).toBe('QUALIVANTA');
  });

  it('recognizes the three systems', () => {
    expect(RESEND_SYSTEMS).toEqual(['QUALIVANTA', 'REGIVANTA', 'OPERON_CRM']);
    for (const system of RESEND_SYSTEMS) {
      expect(isResendSystem(system)).toBe(true);
    }
    expect(isResendSystem('qualivanta')).toBe(false);
    expect(isResendSystem('OTHER')).toBe(false);
  });
});

describe('product slug matching', () => {
  it('matches the approved slugs per system', () => {
    expect(productMatchesSystemSlug('QUALIVANTA', 'qualivanta')).toBe(true);
    expect(productMatchesSystemSlug('REGIVANTA', 'regivanta')).toBe(true);
    expect(productMatchesSystemSlug('OPERON_CRM', 'operon-crm')).toBe(true);
    expect(productMatchesSystemSlug('OPERON_CRM', 'operoncrm')).toBe(true);
    expect(productMatchesSystemSlug('OPERON_CRM', 'operon_crm')).toBe(true);
  });

  it('rejects mismatched slugs', () => {
    expect(productMatchesSystemSlug('QUALIVANTA', 'regivanta')).toBe(false);
    expect(productMatchesSystemSlug('OPERON_CRM', 'qualivanta')).toBe(false);
    expect(productMatchesSystemSlug('REGIVANTA', '')).toBe(false);
  });
});

describe('sender and recipient extraction', () => {
  it('extracts domains from bare and display-name From values', () => {
    expect(extractSenderDomain('notifications@qualivanta.tech')).toBe('qualivanta.tech');
    expect(extractSenderDomain('QUALIVANTA <NoReply@Qualivanta.Tech>')).toBe('qualivanta.tech');
    expect(extractSenderDomain('a@regivanta.com.')).toBe('regivanta.com');
  });

  it('rejects malformed From values', () => {
    expect(extractSenderDomain('@qualivanta.tech')).toBeNull();
    expect(extractSenderDomain('no-at-sign')).toBeNull();
    expect(extractSenderDomain('a@@qualivanta.tech')).toBeNull();
    expect(extractSenderDomain('bad space@qualivanta.tech')).toBeNull();
    expect(extractSenderDomain('')).toBeNull();
  });

  it('reduces recipients to a domain only', () => {
    expect(extractRecipientDomain('person@example.com')).toBe('example.com');
    expect(extractRecipientDomain(['first@example.com', 'second@other.com'])).toBe('example.com');
    expect(extractRecipientDomain('not-an-address')).toBeUndefined();
    expect(extractRecipientDomain(undefined)).toBeUndefined();
    expect(extractRecipientDomain(123)).toBeUndefined();
  });
});

describe('Svix header parsing', () => {
  it('parses space-separated v1 signatures for rotation safety', () => {
    const parsed = parseSvixSignatureHeader('v1,AAAA v1,BBBB v2,CCCC');
    expect(parsed).toEqual([
      { version: 'v1', signature: 'AAAA' },
      { version: 'v1', signature: 'BBBB' },
      { version: 'v2', signature: 'CCCC' },
    ]);
  });

  it('drops malformed entries and oversized headers', () => {
    expect(parseSvixSignatureHeader('garbage v1,AAAA ,nope v1,')).toEqual([
      { version: 'v1', signature: 'AAAA' },
    ]);
    expect(parseSvixSignatureHeader('')).toEqual([]);
    expect(
      parseSvixSignatureHeader('v1,' + 'A'.repeat(RESEND_MAX_SIGNATURE_HEADER_LENGTH)),
    ).toEqual([]);
  });

  it('parses timestamps and enforces freshness', () => {
    expect(parseSvixTimestamp(String(NOW_SECONDS))).toBe(NOW_SECONDS);
    expect(parseSvixTimestamp('abc')).toBeNull();
    expect(parseSvixTimestamp('')).toBeNull();

    expect(isSvixTimestampFresh(String(NOW_SECONDS), NOW_MS)).toBe(true);
    expect(
      isSvixTimestampFresh(String(NOW_SECONDS - RESEND_SIGNATURE_TOLERANCE_SECONDS), NOW_MS),
    ).toBe(true);
    expect(
      isSvixTimestampFresh(String(NOW_SECONDS - RESEND_SIGNATURE_TOLERANCE_SECONDS - 1), NOW_MS),
    ).toBe(false);
    expect(
      isSvixTimestampFresh(String(NOW_SECONDS + RESEND_SIGNATURE_TOLERANCE_SECONDS + 1), NOW_MS),
    ).toBe(false);
    expect(isSvixTimestampFresh('not-a-number', NOW_MS)).toBe(false);
  });

  it('builds the exact signed content', () => {
    expect(buildSvixSignedContent('msg_1', '123', '{"a":1}')).toBe('msg_1.123.{"a":1}');
  });
});

describe('event payload validation', () => {
  it('accepts each of the five supported events', () => {
    for (const type of RESEND_SUPPORTED_EVENT_TYPES) {
      const result = parseResendEventPayload(eventPayload({ type }));
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.event.eventType).toBe(type);
        expect(result.event.providerMessageId).toBe('em_00000000000000000000000001');
        expect(result.event.senderDomain).toBe('qualivanta.tech');
        expect(result.event.recipientDomain).toBe('example.com');
      }
    }
  });

  it('keeps only routing fields and never retains subject/body', () => {
    const result = parseResendEventPayload(eventPayload());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.event).sort()).toEqual([
        'eventType',
        'occurredAt',
        'providerMessageId',
        'recipientDomain',
        'senderDomain',
      ]);
      expect(JSON.stringify(result.event)).not.toContain('never retained');
    }
  });

  it('rejects unsupported event types', () => {
    const result = parseResendEventPayload(eventPayload({ type: 'email.sent' }));
    expect(result).toEqual({ ok: false, reason: 'UNSUPPORTED_EVENT_TYPE' });
  });

  it('rejects missing or invalid occurrence times', () => {
    expect(parseResendEventPayload(eventPayload({ created_at: undefined }))).toEqual({
      ok: false,
      reason: 'MISSING_OCCURRENCE_TIME',
    });
    expect(parseResendEventPayload(eventPayload({ created_at: 'not-a-date' }))).toEqual({
      ok: false,
      reason: 'INVALID_OCCURRENCE_TIME',
    });
    expect(parseResendEventPayload(eventPayload({ created_at: '1999-01-01T00:00:00Z' }))).toEqual({
      ok: false,
      reason: 'INVALID_OCCURRENCE_TIME',
    });
  });

  it('rejects missing data, message id, or sender', () => {
    expect(parseResendEventPayload(eventPayload({ data: undefined }))).toEqual({
      ok: false,
      reason: 'MISSING_EVENT_DATA',
    });
    expect(
      parseResendEventPayload(
        eventPayload({ data: { email_id: 'bad id!', from: 'a@qualivanta.tech' } }),
      ),
    ).toEqual({ ok: false, reason: 'INVALID_PROVIDER_MESSAGE_ID' });
    expect(parseResendEventPayload(eventPayload({ data: { email_id: 'em_0001' } }))).toEqual({
      ok: false,
      reason: 'MISSING_SENDER',
    });
    expect(
      parseResendEventPayload(
        eventPayload({ data: { email_id: 'em_0001', from: 'not-an-email' } }),
      ),
    ).toEqual({ ok: false, reason: 'INVALID_SENDER_DOMAIN' });
  });

  it('rejects non-object bodies', () => {
    expect(parseResendEventPayload(null)).toEqual({ ok: false, reason: 'BODY_NOT_OBJECT' });
    expect(parseResendEventPayload([])).toEqual({ ok: false, reason: 'BODY_NOT_OBJECT' });
    expect(parseResendEventPayload('string')).toEqual({ ok: false, reason: 'BODY_NOT_OBJECT' });
  });
});

describe('destination guard', () => {
  it('allows exact HTTPS destinations', () => {
    expect(isAllowedHttpsDestination('https://api.qualivanta.tech/webhooks/resend')).toBe(true);
    expect(isAllowedHttpsDestination('https://hooks.regivanta.com/inbound')).toBe(true);
  });

  it('rejects non-HTTPS, credentialed, fragment, and private destinations', () => {
    expect(isAllowedHttpsDestination('http://api.qualivanta.tech/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://user:pass@api.qualivanta.tech/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://api.qualivanta.tech/webhooks#frag')).toBe(false);
    expect(isAllowedHttpsDestination('https://localhost/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://127.0.0.1/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://10.0.0.5/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://192.168.1.10/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedHttpsDestination('https://172.16.0.1/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('https://[::1]/webhooks')).toBe(false);
    expect(isAllowedHttpsDestination('not a url')).toBe(false);
    expect(isAllowedHttpsDestination('')).toBe(false);
  });
});

describe('identifier and digest predicates', () => {
  it('validates opaque ids', () => {
    expect(isOpaqueId('em_00000000000000000000000001')).toBe(true);
    expect(isOpaqueId('ab')).toBe(false);
    expect(isOpaqueId(' bad')).toBe(false);
    expect(isOpaqueId('')).toBe(false);
    expect(isOpaqueId(123)).toBe(false);
  });

  it('validates lowercase sha256 hex digests', () => {
    expect(isSha256Hex('a'.repeat(64))).toBe(true);
    expect(isSha256Hex('A'.repeat(64))).toBe(false);
    expect(isSha256Hex('a'.repeat(63))).toBe(false);
    expect(isSha256Hex('g'.repeat(64))).toBe(false);
  });

  it('bounds the accepted body size', () => {
    expect(RESEND_MAX_BODY_BYTES).toBe(65_536);
  });
});
