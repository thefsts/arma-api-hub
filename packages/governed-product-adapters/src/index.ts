// FSTS Governed Product — reference adapters (public surface).
//
// Reference implementations of the governed integration contract for the four
// first-wave products, plus the P0 cross-system interoperability modules that
// reconcile the governed SDK with FSTS Compliance Core, QUALIVANTA, REGIVANTA
// and FSTS AI Hub. They exist to prove the contract is consumable and to serve
// as the pattern every future product follows. They are not product source and
// carry no authority.

export * from './manifests.generated.js';
export * from './adapters.js';
export * from './interop-contracts.js';
export * from './qualivanta-integration.js';
export * from './regivanta-integration.js';
export * from './ai-hub-integration.js';
