// FSTS Governed Product Client — the transport seam.
//
// The ONLY egress a governed product client has is the injected HubTransport.
// There is no `fetchCore`, no Convex client, no database handle. A product can
// reach the Compliance Core ONLY through the ARMA API Hub. This module defines
// the seam and a deterministic in-memory double for tests and conformance.

import type { DeliveryDisposition, GovernedRequest } from '@arma/compliance-core-client';

/**
 * Verified receipt status for an accepted governed request.
 *
 * `ACCEPTED` means the Hub accepted the request for processing.
 * `DUPLICATE` means an earlier request with the same idempotency key was already
 * accepted. Neither means completed execution and neither is a compliance verdict.
 */
export type HubReceiptStatus = 'ACCEPTED' | 'DUPLICATE';

/**
 * A bounded Hub response. `ok:false` carries exactly one bounded denial code.
 *
 * A successful (`ok:true`) response is an ACCEPTANCE acknowledgement, never
 * completed execution and never a compliance verdict. `accepted`/`receiptStatus`
 * are populated by transports that verify a signed receipt (the HTTP transport);
 * `ACCEPTED` means the Hub accepted the request for processing.
 */
export type HubResponse =
  | {
      readonly ok: true;
      readonly body: string;
      readonly correlationId: string;
      /** True when a verified receipt acknowledged acceptance. Acceptance != completion. */
      readonly accepted?: boolean;
      /** Verified receipt status. Acceptance != completion. */
      readonly receiptStatus?: HubReceiptStatus;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly correlationId: string;
      readonly retryable?: boolean;
      /**
       * Explicit delivery disposition. A transport that cannot prove the request
       * was rejected before acceptance reports AMBIGUOUS (quarantine), never a
       * blind retry. Optional so scripted test transports stay simple.
       */
      readonly disposition?: DeliveryDisposition;
      /** Optional bounded, non-sensitive reason (e.g. a receipt failure reason). */
      readonly reason?: string;
    };

/** The single egress seam. Implementations MUST speak only to the API Hub. */
export interface HubTransport {
  send(signed: GovernedRequest, governedBody: string): Promise<HubResponse>;
  /** Observational health of the Hub connection. Never a compliance verdict. */
  health(): Promise<{ readonly available: boolean; readonly killSwitchEngaged: boolean }>;
}

/** Deterministic scripted transport for tests / conformance. No network. */
export function createFakeHubTransport(
  script: (req: GovernedRequest, body: string) => HubResponse | Promise<HubResponse>,
): HubTransport & { readonly sent: GovernedRequest[] } {
  const sent: GovernedRequest[] = [];
  return {
    sent,
    async send(req: GovernedRequest, body: string): Promise<HubResponse> {
      sent.push(req);
      return script(req, body);
    },
    async health(): Promise<{ available: boolean; killSwitchEngaged: boolean }> {
      return { available: true, killSwitchEngaged: false };
    },
  };
}
