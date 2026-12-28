// ARMA API Hub — pure Resend/Svix verification and normalization helpers.
//
// These helpers are deliberately free of Node built-ins so they can run in the
// Convex V8 runtime (queries/mutations) as well as in the `"use node"` verifier
// action. The HMAC-SHA256 verification itself lives in `convex/resendVerifier.ts`
// because it needs `node:crypto`.
//
// Everything here is a pure function over untrusted input: Svix header parsing,
// timestamp freshness, the exact From-domain allowlist, strict event-shape
// validation, recipient-domain reduction, and the HTTPS destination guard.
// Nothing here ever retains a subject, body, raw recipient, or secret.

/** The exact Resend event subscriptions the receiver accepts. */
export const RESEND_SUPPORTED_EVENT_TYPES = [
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.failed',
  'email.delivery_delayed',
] as const;

export type ResendEventType = (typeof RESEND_SUPPORTED_EVENT_TYPES)[number];

export const RESEND_SYSTEMS = ['QUALIVANTA', 'REGIVANTA', 'OPERON_CRM'] as const;
export type ResendSystem = (typeof RESEND_SYSTEMS)[number];

/** Exact normalized From-domain allowlist (a consistency check only). */
export const RESEND_SENDER_DOMAIN_TO_SYSTEM: Readonly<Record<string, ResendSystem>> = Object.freeze(
  {
    'qualivanta.tech': 'QUALIVANTA',
    'regivanta.com': 'REGIVANTA',
    'operoncrm.com': 'OPERON_CRM',
  },
);

/**
 * Product slugs that may legitimately own a Resend system. A service's system
 * slug must match one of these for the declared system, otherwise registration
 * is rejected.
 */
export const RESEND_PRODUCT_SLUGS: Readonly<Record<ResendSystem, readonly string[]>> =
  Object.freeze({
    QUALIVANTA: ['qualivanta'],
    REGIVANTA: ['regivanta'],
    OPERON_CRM: ['operon-crm', 'operoncrm', 'operon_crm'],
  });

/** Maximum clock skew accepted for `svix-timestamp`, in seconds. */
export const RESEND_SIGNATURE_TOLERANCE_SECONDS = 300;

/** Maximum accepted webhook body size, in bytes. */
export const RESEND_MAX_BODY_BYTES = 65_536;

/** Maximum accepted `svix-signature` header length, in characters. */
export const RESEND_MAX_SIGNATURE_HEADER_LENGTH = 4_096;

const OPAQUE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const DOMAIN_PATTERN =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** True for a valid opaque identifier (matches the shared contract pattern). */
export function isOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && OPAQUE_ID_PATTERN.test(value);
}

/** True for a lowercase SHA-256 hex digest. */
export function isSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_PATTERN.test(value);
}

/** True for one of the five supported Resend event types. */
export function isSupportedResendEventType(value: unknown): value is ResendEventType {
  return (
    typeof value === 'string' && (RESEND_SUPPORTED_EVENT_TYPES as readonly string[]).includes(value)
  );
}

/** True for one of the three FSTS product systems. */
export function isResendSystem(value: unknown): value is ResendSystem {
  return typeof value === 'string' && (RESEND_SYSTEMS as readonly string[]).includes(value);
}

/** Resolve the system for an exact allowlisted sender domain, or null. */
export function systemForSenderDomain(domain: string): ResendSystem | null {
  if (typeof domain !== 'string') return null;
  const normalized = domain.trim().toLowerCase();
  const system = RESEND_SENDER_DOMAIN_TO_SYSTEM[normalized];
  return system ?? null;
}

/** True when a system's slug matches the declared product system. */
export function productMatchesSystemSlug(product: ResendSystem, slug: string): boolean {
  if (typeof slug !== 'string') return false;
  const slugs = RESEND_PRODUCT_SLUGS[product];
  return slugs.includes(slug.toLowerCase());
}

/**
 * Extract the lowercased domain from a From header value. Accepts either a bare
 * address (`a@b.com`) or a display-name form (`Acme <a@b.com>`). Returns null
 * when no valid domain can be extracted.
 */
export function extractSenderDomain(from: string): string | null {
  if (typeof from !== 'string') return null;
  const trimmed = from.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return null;
  let address = trimmed;
  const angle = /<([^<>]+)>\s*$/.exec(trimmed);
  if (angle !== null) {
    address = angle[1] ?? '';
  }
  const at = address.lastIndexOf('@');
  if (at < 0) return null;
  const local = address.slice(0, at).trim();
  // A malformed From (empty local part, multiple @, or whitespace in the local
  // part) is rejected rather than silently normalized.
  if (local.length === 0 || local.includes('@') || /\s/.test(local)) return null;
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  if (!DOMAIN_PATTERN.test(domain)) return null;
  return domain;
}

/** Extract the lowercased domain from a single recipient address (never stored raw). */
export function extractRecipientDomain(to: unknown): string | undefined {
  let address: string | null = null;
  if (typeof to === 'string') {
    address = to;
  } else if (Array.isArray(to)) {
    const first = to.find((entry) => typeof entry === 'string');
    if (typeof first === 'string') address = first;
  }
  if (address === null) return undefined;
  const at = address.lastIndexOf('@');
  if (at < 0) return undefined;
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  return DOMAIN_PATTERN.test(domain) ? domain : undefined;
}

// --- Svix signature header parsing ------------------------------------------

export interface ParsedSvixSignature {
  readonly version: string;
  readonly signature: string;
}

/**
 * Parse a `svix-signature` header. The header is a space-separated list of
 * `version,signature` entries; multiple `v1` entries are accepted for rotation
 * safety. Malformed entries are dropped.
 */
export function parseSvixSignatureHeader(header: string): ParsedSvixSignature[] {
  if (
    typeof header !== 'string' ||
    header.length === 0 ||
    header.length > RESEND_MAX_SIGNATURE_HEADER_LENGTH
  ) {
    return [];
  }
  const parsed: ParsedSvixSignature[] = [];
  for (const entry of header.split(' ')) {
    const comma = entry.indexOf(',');
    if (comma <= 0) continue;
    const version = entry.slice(0, comma).trim();
    const signature = entry.slice(comma + 1).trim();
    if (version.length === 0 || signature.length === 0) continue;
    parsed.push({ version, signature });
  }
  return parsed;
}

/** Parse a `svix-timestamp` header (seconds since epoch) or return null. */
export function parseSvixTimestamp(header: string): number | null {
  if (typeof header !== 'string') return null;
  const trimmed = header.trim();
  if (!/^\d{1,12}$/.test(trimmed)) return null;
  const seconds = Number(trimmed);
  return Number.isFinite(seconds) ? seconds : null;
}

/** True when the Svix timestamp is within the accepted skew window. */
export function isSvixTimestampFresh(
  header: string,
  nowMs: number,
  toleranceSeconds: number = RESEND_SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  const seconds = parseSvixTimestamp(header);
  if (seconds === null) return false;
  if (!Number.isFinite(nowMs)) return false;
  const skew = Math.abs(Math.floor(nowMs / 1000) - seconds);
  return skew <= toleranceSeconds;
}

/** The exact content Svix signs: `svix-id`.`svix-timestamp`.`rawBody`. */
export function buildSvixSignedContent(
  svixId: string,
  svixTimestamp: string,
  rawBody: string,
): string {
  return `${svixId}.${svixTimestamp}.${rawBody}`;
}

// --- Resend payload shape validation ----------------------------------------

export interface ParsedResendEvent {
  readonly eventType: ResendEventType;
  readonly providerMessageId: string;
  readonly senderDomain: string;
  readonly occurredAt: number;
  readonly recipientDomain?: string;
}

export type ParseResendEventResult =
  | { readonly ok: true; readonly event: ParsedResendEvent }
  | { readonly ok: false; readonly reason: string };

const MIN_OCCURRED_AT_MS = 946_684_800_000; // 2000-01-01T00:00:00Z
const MAX_OCCURRED_AT_MS = 4_102_444_800_000; // 2100-01-01T00:00:00Z

/**
 * Strictly validate the supported Resend event shape. Only the fields needed
 * for routing are read; subject, body, headers, tags, and raw recipients are
 * ignored and never retained.
 */
export function parseResendEventPayload(value: unknown): ParseResendEventResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, reason: 'BODY_NOT_OBJECT' };
  }
  const record = value as Record<string, unknown>;

  const type = record['type'];
  if (!isSupportedResendEventType(type)) {
    return { ok: false, reason: 'UNSUPPORTED_EVENT_TYPE' };
  }

  const createdAt = record['created_at'];
  if (typeof createdAt !== 'string' || createdAt.length > 64) {
    return { ok: false, reason: 'MISSING_OCCURRENCE_TIME' };
  }
  const occurredAt = Date.parse(createdAt);
  if (
    !Number.isFinite(occurredAt) ||
    occurredAt < MIN_OCCURRED_AT_MS ||
    occurredAt > MAX_OCCURRED_AT_MS
  ) {
    return { ok: false, reason: 'INVALID_OCCURRENCE_TIME' };
  }

  const data = record['data'];
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, reason: 'MISSING_EVENT_DATA' };
  }
  const dataRecord = data as Record<string, unknown>;

  const emailId = dataRecord['email_id'];
  if (!isOpaqueId(emailId)) {
    return { ok: false, reason: 'INVALID_PROVIDER_MESSAGE_ID' };
  }

  const from = dataRecord['from'];
  if (typeof from !== 'string') {
    return { ok: false, reason: 'MISSING_SENDER' };
  }
  const senderDomain = extractSenderDomain(from);
  if (senderDomain === null) {
    return { ok: false, reason: 'INVALID_SENDER_DOMAIN' };
  }

  const recipientDomain = extractRecipientDomain(dataRecord['to']);

  return {
    ok: true,
    event: {
      eventType: type,
      providerMessageId: emailId,
      senderDomain,
      occurredAt,
      ...(recipientDomain !== undefined ? { recipientDomain } : {}),
    },
  };
}

// --- Destination guard (no arbitrary redirects / SSRF) ----------------------

const PRIVATE_HOST_PATTERNS: readonly RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fc[0-9a-f]{2}:/i,
  /^\[?fe80:/i,
];

/**
 * True only for an exact, allowlistable HTTPS destination URL: HTTPS scheme,
 * no embedded credentials, no private/loopback host, no fragment. The caller
 * must still confirm the destination is registered, active, and allow-listed
 * for the owning service.
 */
export function isAllowedHttpsDestination(url: string): boolean {
  if (typeof url !== 'string' || url.length === 0 || url.length > 2_048) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username.length > 0 || parsed.password.length > 0) return false;
  if (parsed.hash.length > 0) return false;
  const host = parsed.hostname;
  if (host.length === 0) return false;
  for (const pattern of PRIVATE_HOST_PATTERNS) {
    if (pattern.test(host)) return false;
  }
  return true;
}
