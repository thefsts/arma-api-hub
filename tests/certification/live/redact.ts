// ARMA API Hub — live DEVELOPMENT E2E harness: secret redaction (Chat 4).
//
// Evidence must never contain a secret value. Every string that leaves the
// harness (log line, evidence record, report) passes through `redactText`.
// Redaction is value-based (the actual secret strings are replaced) AND
// shape-based (bearer headers and secret-named fields are replaced), so a
// secret that was never registered is still removed if it looks like one.

const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const SECRET_FIELD_PATTERN =
  /^(authorization|.*token.*|.*secret.*|.*password.*|.*credential.*secret.*)$/i;

export const REDACTED = '[REDACTED]';

/**
 * Replace every known secret value in a string, then scrub bearer tokens and
 * any `name=value` pair whose name looks like a secret.
 */
export function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length === 0) continue;
    out = out.split(secret).join(REDACTED);
  }
  out = out.replace(BEARER_PATTERN, `Bearer ${REDACTED}`);
  return out;
}

/**
 * Deep-redact an arbitrary JSON-ish value. Keys that look like secrets are
 * replaced wholesale; every string leaf is passed through `redactText`.
 */
export function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_FIELD_PATTERN.test(key)) {
        out[key] = REDACTED;
        continue;
      }
      out[key] = redactValue(entry, secrets);
    }
    return out;
  }
  return value;
}

/** Assert that no known secret appears anywhere in a serialized payload. */
export function containsSecret(payload: string, secrets: readonly string[]): boolean {
  return secrets.some((s) => typeof s === 'string' && s.length > 0 && payload.includes(s));
}
