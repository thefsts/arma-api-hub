# Reconciliation note — design set preserved from PR #7

These twelve files are the complete, verbatim design documentation originally
delivered in PR #7 (`phase9/chat3-integration-factory-design`, DESIGN ONLY).
They are preserved here, inside PR #8, so that closing PR #7 as superseded does
not lose any unique design record.

**They are a historical design record, not the current contract.**

The implementation that supersedes them lives in this same branch:

| Design artefact (this folder) | Authoritative implementation (PR #8) |
| --- | --- |
| `manifest.schema.json` | `contracts/governed-product/manifest.schema.json` |
| `reference-adapters/*.manifest.json` | `contracts/governed-product/reference-adapters/*.manifest.json` |
| `01-PACKAGE-API-DESIGN.md` | `packages/governed-product-client/` |
| `02-ONBOARDING-MANIFEST-SCHEMA.md` | `contracts/governed-product/AMENDMENTS.md` |
| `03-REFERENCE-ADAPTERS.md` | `packages/governed-product-adapters/` |
| `04-CONFORMANCE-TEST-KIT.md` | `packages/governed-product-conformance/` |
| `05-MIGRATION-ONBOARDING-GUIDE.md` | `docs/` onboarding material in this branch |
| `06-FUTURE-PRODUCTS.md` | unchanged — still forward-looking design |

## Where the design set and the implementation differ

The implementation deliberately diverges from the design set in two places,
both recorded as amendments in `contracts/governed-product/AMENDMENTS.md`:

1. **Kill-switch scope vocabulary.** The design set allows
   `GLOBAL | PRODUCT | SERVICE | TENANT`. The implementation uses Core's
   authoritative vocabulary verbatim — `GLOBAL | PRODUCT | TENANT | ENVIRONMENT`
   — and requires an explicit `scopeRef` for every non-`GLOBAL` scope while
   forbidding one for `GLOBAL`. `SERVICE` is rejected.
2. **Version dimensions.** The design set binds `apiVersion` and
   `apiHubContractVersion`. The implementation additionally requires
   `apiHubVersion` and `coreVersion`, and treats the three version dimensions
   as distinct and non-interchangeable.

Where this folder and `contracts/governed-product/` disagree, the contracts
folder and its `AMENDMENTS.md` win. The design files are kept unmodified on
purpose: they are the record of what was proposed, and the amendments are the
record of what was approved.
