// ARMA API Hub — durable operational outbox HTTP boundary client (Phase 9, Chat 3).
//
// The worker holds NO outbox state in memory. Every outbox transition
// (enqueue / claim / attempt / ack / get) is a durable server call against the
// bearer-authenticated `/operations/outbox/*` routes in `convex/http.ts`. A
// worker restart therefore loses nothing: the next claim re-reads the durable
// rows and resumes from the persisted attempt count and lease state.
//
// LEAST PRIVILEGE: the outbox routes are gated by the OPERATIONS bearer token
// (`ARMA_OPERATIONS_AUTH_TOKEN`), which is NOT the queue token, NOT the
// routing-gate token and NOT the receipts token. A compromised outbox token
// cannot mutate the job queue or read onboarding authority.
//
// FAIL CLOSED: when the outbox is not explicitly enabled, or the operations
// endpoint/token is unset, the loader returns `null` and the worker runs no
// outbox driver at all. There is no default URL and no unauthenticated path.

import type { ApiHubConfig } from '@arma/config';
import { isDevelopmentBoundaryEnabled } from '@arma/config';
import type {
  DeliveryAttemptOutcome,
  OperationalExportAckResult,
  OperationalOutboxEntry,
  OperationalOutboxStatus,
} from '@arma/contracts';

/** The outbox environment partition. Mirrors the Convex environment validator. */
export type OutboxEnvironment = 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';

/** A claimed outbox entry as returned by the server (durable row shape). */
export interface ClaimedOutboxEntry {
  readonly outboxId: string;
  readonly exportId: string;
  readonly eventType: string;
  readonly schemaVersion: string;
  readonly environment: OutboxEnvironment;
  readonly serviceId: string;
  readonly tenantId?: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly idempotencyKey: string;
  readonly payloadJson: string;
  readonly payloadDigest: string;
  readonly status: OperationalOutboxStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly nextAttemptAt?: number;
  readonly lastAttemptAt?: number;
  readonly lastErrorCode?: string;
  readonly leaseOwner?: string;
  readonly leaseExpiresAt?: number;
  readonly ackReference?: string;
  readonly acknowledgedBy?: string;
  readonly acknowledgedAt?: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly expiresAt?: number;
}

export interface OutboxEnqueueRequest {
  readonly outboxId: string;
  readonly exportId: string;
  readonly eventType: string;
  readonly schemaVersion: string;
  readonly environment: OutboxEnvironment;
  readonly serviceId: string;
  readonly tenantId?: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly idempotencyKey: string;
  readonly payloadJson: string;
  readonly payloadDigest: string;
  readonly maxAttempts?: number;
  readonly expiresAt?: number;
}

export interface OutboxClaimRequest {
  readonly serviceId: string;
  readonly environment: OutboxEnvironment;
  readonly leaseOwner: string;
  readonly limit?: number;
  readonly leaseMs?: number;
  readonly now?: number;
}

export interface OutboxAttemptRequest {
  readonly attemptId: string;
  readonly outboxId: string;
  readonly attemptNumber: number;
  readonly outcome: DeliveryAttemptOutcome;
  readonly errorCode?: string;
  /** When true, an UNCERTAIN outcome fails closed instead of retrying. */
  readonly retryBlocked?: boolean;
  readonly leaseOwner: string;
  readonly startedAt: number;
  readonly finishedAt: number;
}

export interface OutboxAttemptResult {
  readonly status: OperationalOutboxStatus;
  readonly attempts: number;
  readonly nextAttemptAt?: number;
  readonly terminal: boolean;
}

export interface OutboxAckRequest {
  readonly ackId: string;
  readonly exportId: string;
  readonly idempotencyKey: string;
  readonly acknowledgedBy: string;
  readonly ackReference: string;
  readonly acknowledgedAt: number;
  readonly environment: OutboxEnvironment;
  readonly correlationId: string;
  readonly replayDigest: string;
  /** Detached HMAC-SHA256 signature over the ack identity fields. */
  readonly signature?: {
    readonly algorithm: string;
    readonly keyId: string;
    readonly value: string;
  };
}

export interface OutboxAckResult {
  readonly result: OperationalExportAckResult;
  readonly ackId?: string;
}

/** The durable outbox boundary the delivery driver depends on. */
export interface OperationalOutboxBoundary {
  enqueue(
    request: OutboxEnqueueRequest,
  ): Promise<{ result: 'ENQUEUED' | 'EXISTING'; outboxId: string }>;
  claim(request: OutboxClaimRequest): Promise<ClaimedOutboxEntry[]>;
  recordAttempt(request: OutboxAttemptRequest): Promise<OutboxAttemptResult>;
  acknowledge(request: OutboxAckRequest): Promise<OutboxAckResult>;
  get(request: {
    serviceId: string;
    environment: OutboxEnvironment;
    outboxId?: string;
    exportId?: string;
  }): Promise<ClaimedOutboxEntry | null>;
}

export interface HttpOutboxBoundaryDeps {
  readonly operationsUrl: string;
  readonly operationsAuthToken: string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * HTTP client for the durable `/operations/outbox/*` routes. Every call is
 * bearer-authenticated with the OPERATIONS token. A non-2xx response is a hard
 * error (never silently treated as success): the driver must not record a
 * delivery it could not durably record.
 */
export class HttpOperationalOutboxBoundary implements OperationalOutboxBoundary {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: HttpOutboxBoundaryDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  private async call(path: string, body: unknown): Promise<unknown> {
    const response = await fetchWithTimeout(
      this.fetchImpl,
      `${this.deps.operationsUrl}${path}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.deps.operationsAuthToken}`,
        },
        body: JSON.stringify(body),
      },
      this.deps.timeoutMs,
    );
    if (!response.ok) {
      throw new Error(`OUTBOX_BOUNDARY_HTTP_${response.status}`);
    }
    return await response.json();
  }

  async enqueue(
    request: OutboxEnqueueRequest,
  ): Promise<{ result: 'ENQUEUED' | 'EXISTING'; outboxId: string }> {
    const raw = await this.call('/operations/outbox/enqueue', request);
    const record = (raw ?? {}) as Record<string, unknown>;
    return {
      result: record['result'] === 'EXISTING' ? 'EXISTING' : 'ENQUEUED',
      outboxId: typeof record['outboxId'] === 'string' ? record['outboxId'] : request.outboxId,
    };
  }

  async claim(request: OutboxClaimRequest): Promise<ClaimedOutboxEntry[]> {
    const raw = await this.call('/operations/outbox/claim', request);
    const record = (raw ?? {}) as Record<string, unknown>;
    const claimed = record['claimed'];
    if (!Array.isArray(claimed)) return [];
    return claimed as ClaimedOutboxEntry[];
  }

  async recordAttempt(request: OutboxAttemptRequest): Promise<OutboxAttemptResult> {
    const raw = await this.call('/operations/outbox/attempt', request);
    const record = (raw ?? {}) as Record<string, unknown>;
    return {
      status: (typeof record['status'] === 'string'
        ? record['status']
        : 'PENDING') as OperationalOutboxStatus,
      attempts: typeof record['attempts'] === 'number' ? record['attempts'] : request.attemptNumber,
      ...(typeof record['nextAttemptAt'] === 'number'
        ? { nextAttemptAt: record['nextAttemptAt'] }
        : {}),
      terminal: record['terminal'] === true,
    };
  }

  async acknowledge(request: OutboxAckRequest): Promise<OutboxAckResult> {
    const raw = await this.call('/operations/outbox/ack', request);
    const record = (raw ?? {}) as Record<string, unknown>;
    return {
      result: (typeof record['result'] === 'string'
        ? record['result']
        : 'CONFLICT') as OperationalExportAckResult,
      ...(typeof record['ackId'] === 'string' ? { ackId: record['ackId'] } : {}),
    };
  }

  async get(request: {
    serviceId: string;
    environment: OutboxEnvironment;
    outboxId?: string;
    exportId?: string;
  }): Promise<ClaimedOutboxEntry | null> {
    const raw = await this.call('/operations/outbox/get', request);
    const record = (raw ?? {}) as Record<string, unknown>;
    const entry = record['entry'];
    if (entry === undefined || entry === null) return null;
    return entry as ClaimedOutboxEntry;
  }
}

/**
 * Load the durable outbox boundary for the DEVELOPMENT governed boundary.
 *
 * Returns `null` (no driver, no delivery) unless the outbox is EXPLICITLY
 * enabled. Fails closed (throws) when enabled but misconfigured, or when
 * enabled outside DEVELOPMENT.
 */
export function loadOperationalOutboxBoundary(
  config: ApiHubConfig,
): OperationalOutboxBoundary | null {
  if (config.API_HUB_DEV_OUTBOX_ENABLED !== true) return null;
  if (!isDevelopmentBoundaryEnabled(config)) {
    throw new Error(
      `CONFIG_INVALID: API_HUB_DEV_OUTBOX_ENABLED requires the DEVELOPMENT boundary (API_HUB_ENV=${config.API_HUB_ENV})`,
    );
  }
  const operationsUrl = config.API_HUB_DEV_OPERATIONS_URL;
  if (typeof operationsUrl !== 'string' || operationsUrl.length === 0) {
    throw new Error('CONFIG_INVALID: API_HUB_DEV_OPERATIONS_URL is required for the outbox driver');
  }
  const token = config.API_HUB_DEV_OPERATIONS_AUTH_TOKEN;
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error(
      'CONFIG_INVALID: API_HUB_DEV_OPERATIONS_AUTH_TOKEN is required for the outbox driver',
    );
  }
  return new HttpOperationalOutboxBoundary({
    operationsUrl: operationsUrl.replace(/\/$/, ''),
    operationsAuthToken: token,
    timeoutMs: config.API_HUB_DEV_REQUEST_TIMEOUT_MS,
  });
}

/** Type guard: is this entry still eligible for delivery? */
export function isDeliverableEntry(entry: ClaimedOutboxEntry): boolean {
  return entry.status === 'IN_FLIGHT';
}

/**
 * Narrow an outbox entry to the public contract shape (drops server-only ids).
 * The contract represents timestamps as epoch-millisecond decimal strings; the
 * durable row stores them as numbers, so they are converted here.
 */
export function toContractEntry(entry: ClaimedOutboxEntry): OperationalOutboxEntry {
  const ts = (value: number): string => String(value);
  return {
    outboxId: entry.outboxId,
    exportId: entry.exportId,
    eventType: entry.eventType as OperationalOutboxEntry['eventType'],
    schemaVersion: entry.schemaVersion,
    environment: entry.environment,
    correlationId: entry.correlationId,
    ...(entry.causationId !== undefined ? { causationId: entry.causationId } : {}),
    idempotencyKey: entry.idempotencyKey,
    payloadJson: entry.payloadJson,
    payloadDigest: entry.payloadDigest,
    status: entry.status,
    attempts: entry.attempts,
    maxAttempts: entry.maxAttempts,
    ...(entry.nextAttemptAt !== undefined ? { nextAttemptAt: ts(entry.nextAttemptAt) } : {}),
    ...(entry.lastAttemptAt !== undefined ? { lastAttemptAt: ts(entry.lastAttemptAt) } : {}),
    ...(entry.lastErrorCode !== undefined ? { lastErrorCode: entry.lastErrorCode } : {}),
    ...(entry.leaseOwner !== undefined ? { leaseOwner: entry.leaseOwner } : {}),
    ...(entry.leaseExpiresAt !== undefined ? { leaseExpiresAt: ts(entry.leaseExpiresAt) } : {}),
    ...(entry.ackReference !== undefined ? { ackReference: entry.ackReference } : {}),
    ...(entry.acknowledgedBy !== undefined ? { acknowledgedBy: entry.acknowledgedBy } : {}),
    ...(entry.acknowledgedAt !== undefined ? { acknowledgedAt: ts(entry.acknowledgedAt) } : {}),
    createdAt: ts(entry.createdAt),
    updatedAt: ts(entry.updatedAt),
    ...(entry.expiresAt !== undefined ? { expiresAt: ts(entry.expiresAt) } : {}),
    complianceClaim: 'NONE',
    certificationClaim: 'NONE',
  };
}
