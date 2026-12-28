/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import type * as audit from "../audit.js";
import type * as capabilities from "../capabilities.js";
import type * as connectors from "../connectors.js";
import type * as contracts from "../contracts.js";
import type * as costControls from "../costControls.js";
import type * as costEvents from "../costEvents.js";
import type * as costGuard from "../costGuard.js";
import type * as costOptimization from "../costOptimization.js";
import type * as costVendors from "../costVendors.js";
import type * as credentials from "../credentials.js";
import type * as crons from "../crons.js";
import type * as events from "../events.js";
import type * as externalIntegrations from "../externalIntegrations.js";
import type * as http from "../http.js";
import type * as idempotency from "../idempotency.js";
import type * as jobQueue from "../jobQueue.js";
import type * as killSwitches from "../killSwitches.js";
import type * as lib_ackSignature from "../lib/ackSignature.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_authz from "../lib/authz.js";
import type * as lib_cost from "../lib/cost.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_ids from "../lib/ids.js";
import type * as lib_maintenance from "../lib/maintenance.js";
import type * as lib_operationalEmit from "../lib/operationalEmit.js";
import type * as lib_productRouting from "../lib/productRouting.js";
import type * as lib_redaction from "../lib/redaction.js";
import type * as lib_resendVerification from "../lib/resendVerification.js";
import type * as lib_returns from "../lib/returns.js";
import type * as lib_sloCompute from "../lib/sloCompute.js";
import type * as lib_validators from "../lib/validators.js";
import type * as nonces from "../nonces.js";
import type * as observability from "../observability.js";
import type * as policies from "../policies.js";
import type * as productOnboardings from "../productOnboardings.js";
import type * as receipts from "../receipts.js";
import type * as resendVerifier from "../resendVerifier.js";
import type * as resendWebhooks from "../resendWebhooks.js";
import type * as routingGate from "../routingGate.js";
import type * as scheduler from "../scheduler.js";
import type * as serviceIdentities from "../serviceIdentities.js";
import type * as services from "../services.js";
import type * as systems from "../systems.js";
import type * as webhooks from "../webhooks.js";

/**
 * A utility for referencing Convex functions in your app's API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
declare const fullApi: ApiFromModules<{
  audit: typeof audit;
  capabilities: typeof capabilities;
  connectors: typeof connectors;
  contracts: typeof contracts;
  costControls: typeof costControls;
  costEvents: typeof costEvents;
  costGuard: typeof costGuard;
  costOptimization: typeof costOptimization;
  costVendors: typeof costVendors;
  credentials: typeof credentials;
  crons: typeof crons;
  events: typeof events;
  externalIntegrations: typeof externalIntegrations;
  http: typeof http;
  idempotency: typeof idempotency;
  jobQueue: typeof jobQueue;
  killSwitches: typeof killSwitches;
  "lib/ackSignature": typeof lib_ackSignature;
  "lib/audit": typeof lib_audit;
  "lib/authz": typeof lib_authz;
  "lib/cost": typeof lib_cost;
  "lib/errors": typeof lib_errors;
  "lib/ids": typeof lib_ids;
  "lib/maintenance": typeof lib_maintenance;
  "lib/operationalEmit": typeof lib_operationalEmit;
  "lib/productRouting": typeof lib_productRouting;
  "lib/redaction": typeof lib_redaction;
  "lib/resendVerification": typeof lib_resendVerification;
  "lib/returns": typeof lib_returns;
  "lib/sloCompute": typeof lib_sloCompute;
  "lib/validators": typeof lib_validators;
  nonces: typeof nonces;
  observability: typeof observability;
  policies: typeof policies;
  productOnboardings: typeof productOnboardings;
  receipts: typeof receipts;
  resendVerifier: typeof resendVerifier;
  resendWebhooks: typeof resendWebhooks;
  routingGate: typeof routingGate;
  scheduler: typeof scheduler;
  serviceIdentities: typeof serviceIdentities;
  services: typeof services;
  systems: typeof systems;
  webhooks: typeof webhooks;
}>;
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
