# Runbook — Backup, Restore and Disaster Recovery

**Owner:** FSTS owner (infrastructure authority) with ARMA API Hub engineering
**Applies to:** approved DEVELOPMENT deployment `merry-mockingbird-631`
**Status:** procedure prepared; **restore drill NOT executed** (see §7)

This runbook defines how the ARMA API Hub backs up its Convex data, how to
restore it, and what the disaster-recovery posture is. It complements
`docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4 (non-destructive
rollback), which covers reverting a deployment without a data restore. This
document covers the case rollback cannot: data loss or corruption.

Nothing in this runbook authorises a deployment, a restore, or the creation of
a new hosted deployment. Every destructive or state-changing step is an owner
action. The commands below are written for the operator who holds Convex
credentials; they are not run by the CI lane.

---

## 1. What is backed up

All data lives in the Convex deployment `merry-mockingbird-631`. The schema
declares **52 tables**. They fall into five groups:

| Group | Tables | Notes |
| --- | --- | --- |
| Identity and authorization | `systems`, `services`, `serviceIdentities`, `principalAuthorizations`, `capabilityGrants`, `externalIntegrations`, `connectionPolicies` | `principalAuthorizations` is the single source of truth for access; a restore must preserve it exactly. |
| Credentials and contracts | `credentialVersions`, `contractDefinitions`, `contractVersions`, `webhookEndpoints`, `webhookDeliveries`, `deliveryAttempts` | `credentialVersions` stores **metadata only** (`serviceId`, `keyId`, `version`, `state`, `algorithm`, timestamps) — **no secret material**. Secret material is supplied from the runtime environment and is never persisted. |
| Governance and audit | `idempotencyRecords`, `nonceRecords`, `eventRecords`, `receiptRecords`, `auditEvents`, `killSwitches`, `connectorHealth`, `connectorIncidents` | Append-oriented; a restore must not rewrite history. |
| Cost and vendor | `apiVendors`, `vendorPriceVersions`, `connectorSubscriptions`, `apiUsageRecords`, `apiCostEvents`, `rateLimitWindows`, `quotaAllocations`, `usageBudgets`, `spendingLimits`, `costAnomalies`, `optimizationDecisions`, `cacheUsageRecords`, `batchUsageRecords`, `retryWasteRecords`, `vendorShutdownControls`, `costExportReceipts`, `costReconciliations` | Financial and usage records; treat as sensitive. |
| Runtime and operations | `productOnboardings`, `transportObservations`, `dependencyHealthSnapshots`, `sloWindows`, `operationalEvents`, `componentHealthSnapshots`, `operationalMetricsWindows`, `operationalOutbox`, `operationalOutboxAttempts`, `operationalExportAcks`, `jobQueue`, `providerMessageOwnership`, `resendWebhookEvents`, `resendWebhookQuarantine` | `jobQueue` and `operationalOutbox` carry in-flight work; a restore must not duplicate or drop queued work silently. |

**Sensitivity.** A backup contains audit records, authorization bindings,
credential *references* (key ids and states, not secrets), cost data and
synthetic tenant identifiers. It does **not** contain secret material. A backup
file must still be handled as confidential: restrict access, never commit it,
never attach it to a ticket, and delete local copies after the retention window.

---

## 2. Backup procedure

Convex exposes a first-class export/import CLI. The verified command surface
(Convex CLI 1.52.0) is:

```
convex export [options]
  --path <zipFilePath>       Download the export to a ZIP file at this path.
  --include-file-storage     Include stored files (in a _storage folder).
  --deployment <deployment>  Target deployment (name or reference).
  --prod                     Export from the project's default production deployment.
```

### 2.1 Logical export (operator, holds credentials)

```bash
# Export the approved DEVELOPMENT deployment to a local ZIP.
npx convex@1.52.0 export \
  --deployment merry-mockingbird-631 \
  --include-file-storage \
  --path ./backups/arma-api-hub-$(date -u +%Y%m%dT%H%M%SZ).zip
```

The export is a ZIP containing one directory per table with
`<table>/documents.jsonl` (the format `convex import` accepts). Verify the
export before trusting it:

```bash
unzip -l ./backups/arma-api-hub-<timestamp>.zip | head -40   # table directories present
unzip -l ./backups/arma-api-hub-<timestamp>.zip | grep -c 'documents.jsonl'   # expect 52
```

### 2.2 What is NOT in the export

- **Environment variables.** `convex export` exports data, not deployment
  environment. The 15 deployment env vars (`ARMA_*`, `RESEND_WEBHOOK_SECRET`)
  must be backed up separately in the approved secret store. **Never** paste
  their values into a ticket or a repository.
- **Deployed functions and schema.** The code is in git; the deployed revision
  is identified by the build id (`GET https://merry-mockingbird-631.convex.cloud/version`
  → e.g. `20261221T010119Z-bbaa04ba5dc8`). Record the build id alongside each
  backup so a restore can be paired with the matching code revision.
- **File storage** unless `--include-file-storage` is passed.

### 2.3 Backup record

For each backup, record in the operations log (no secret values):

| Field | Example |
| --- | --- |
| Taken at (UTC) | `2026-12-28T15:00:00Z` |
| Deployment | `merry-mockingbird-631` |
| Deployed build id | `20261221T010119Z-bbaa04ba5dc8` |
| Git revision of the deployed code | commit SHA |
| Export file name | `arma-api-hub-20261228T150000Z.zip` |
| Table directories in ZIP | 52 |
| Storage location | approved secret/backup store (not the repository) |
| Checksum | SHA-256 of the ZIP |

### 2.4 Cadence and retention (proposed)

These are proposed defaults for owner approval; they are not yet contractual.

| Parameter | Proposed value |
| --- | --- |
| Backup cadence | Daily logical export while the DEVELOPMENT deployment holds data worth keeping; before every deploy and before every restore. |
| Retention | 14 daily + 4 weekly + 1 pre-deploy snapshot per deploy. |
| Storage | Approved FSTS backup location, access restricted to the FSTS owner and one delegate. |
| Encryption at rest | Required by the storage location; the ZIP itself is not encrypted by Convex. |
| Verification | Table-directory count + checksum recorded on every backup; a full restore drill (§7) at least quarterly. |

---

## 3. Restore procedure

`convex import` accepts the ZIP format that `convex export` produces
(one directory per table, `documents.jsonl` inside).

```
convex import [options] <path>
  --table <table>            Import into a single table.
  --format <format>          csv | jsonLines | jsonArray | zip
  --deployment <deployment>  Target deployment.
```

### 3.1 Pre-restore gates (all must hold)

1. **Owner authorisation.** A restore is a state-changing, potentially
   destructive operation. The FSTS owner authorises it explicitly and records
   the reason.
2. **Target is not production.** Restore first into a **non-production**
   deployment (the approved DEVELOPMENT deployment, or a scratch deployment the
   owner already owns). Never restore straight into a deployment that serves
   live traffic.
3. **Take a pre-restore export** of the target (§2.1). If the restore is wrong,
   the pre-restore export is the way back.
4. **Match the code revision.** Deploy the code revision recorded with the
   backup (or a later compatible revision) before importing, so the schema
   accepts the documents. The schema is additive across the convergence
   candidate (38 → 52 tables, no removals), so a newer schema accepts an older
   export.
5. **Quiesce writers.** Disable the worker boundary
   (`API_HUB_DEV_BOUNDARY_ENABLED=false`) and stop the API server so no new
   writes race the import.

### 3.2 Restore into a non-production deployment

```bash
# 1. Pre-restore safety export of the target.
npx convex@1.52.0 export --deployment merry-mockingbird-631 \
  --path ./backups/pre-restore-$(date -u +%Y%m%dT%H%M%SZ).zip

# 2. Import the chosen backup (ZIP format is auto-detected).
npx convex@1.52.0 import --deployment merry-mockingbird-631 \
  --format zip ./backups/arma-api-hub-<timestamp>.zip
```

`convex import` is additive per document id: documents with the same `_id` are
replaced, new documents are inserted. It does not delete documents that exist
in the target but not in the backup. If a true point-in-time replacement is
required, the owner must first clear the affected tables deliberately — that is
a separate, explicitly authorised step and is out of scope for this runbook.

### 3.3 Post-restore verification

1. Row counts per table match the backup's `documents.jsonl` line counts.
2. `principalAuthorizations` contains the expected `ACTIVE` admin bindings.
3. `GET https://merry-mockingbird-631.convex.cloud/version` returns the
   expected build id.
4. Authenticated smoke checks pass (see `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md`
   §3): `POST /queue/size` with the queue token → 200; unauthenticated → 401.
5. Re-enable the worker boundary only inside an authorised window and confirm
   it logs `queue: durable-http` and processes a synthetic job.

---

## 4. Rollback versus restore

| Situation | Use | Reference |
| --- | --- | --- |
| A deploy introduced a bad function or schema change, data is intact | **Rollback** — configuration-first, revert functions, additive schema left in place | `docs/operations/CONVERGENCE-DEPLOYMENT-PACKAGE.md` §4 |
| Data was lost, corrupted, or a bad migration rewrote rows | **Restore** — import a verified export | This runbook §3 |
| A credential may have leaked | **Rotate** — revoke and reissue; revocation is permanent | `docs/runbooks/CREDENTIAL-REVOCATION.md` |
| Outbound dispatch must stop now | **Kill switch** — held work is preserved, never discarded | `docs/runbooks/CONNECTOR-KILL-SWITCH.md`, `docs/runbooks/EMERGENCY-VENDOR-SHUTDOWN.md` |

Rollback never requires a data restore because the convergence deployment is
additive (14 new tables, 0 removals, no row rewrites). Restore is the fallback
for data loss only.

---

## 5. Disaster recovery posture

### 5.1 Recovery objectives (proposed, owner to ratify)

| Objective | Proposed target | Basis |
| --- | --- | --- |
| **RPO** (max acceptable data loss) | 24 hours | Daily logical export; a pre-deploy export tightens RPO to the deploy boundary. |
| **RTO** (max acceptable time to restore service) | 4 hours for the DEVELOPMENT deployment | Export/import of a development-sized dataset plus verification. |
| **Backup integrity** | Every backup verified by table count + checksum | §2.3. |

These targets are **proposed**. They must be ratified by the FSTS owner and
validated by a restore drill (§7) before they are claimed as a capability.

### 5.2 Disaster scenarios

| Scenario | Response |
| --- | --- |
| Convex deployment unavailable (provider incident) | No Hub-side action can restore the provider. Engage the kill switch to hold work, wait for provider recovery, then verify the deployment with `/version` and the smoke checks. The Hub is a transport layer; products fail closed while it is down. |
| Data corruption from a bad write or migration | Restore from the most recent verified export into a non-production deployment, verify, then promote per §3. |
| Accidental table clear | Restore from the pre-change export; row counts confirm completeness. |
| Region/provider loss | Convex is a managed platform; there is no self-hosted replica. Recovery depends on Convex's own durability plus the logical exports held in the approved backup store. **No production deployment exists**, so there is no production DR obligation in this phase. |
| Loss of the backup store | The backup store is the recovery point; losing it loses the ability to restore. It must be access-restricted and replicated per the FSTS backup policy. |

### 5.3 What DR does not cover

- **Secret material.** Secrets are not in the export; they live in the runtime
  environment / secret store and must be recoverable from there.
- **Production.** Production is deliberately not selected
  (`docs/operations/RUNTIME-HOSTING-PLAN.md`); there is no production DR plan
  because there is no production deployment.
- **Other FSTS systems.** This runbook covers the ARMA API Hub deployment only.

---

## 6. Security of backups

- A backup is confidential: it contains audit records, authorization bindings
  and cost data. Restrict access to the FSTS owner and one named delegate.
- Never commit a backup, never attach it to an issue or PR, never paste its
  contents into chat.
- Delete local copies after upload to the approved store and after the
  retention window.
- The restore path is itself auditable: record who restored, when, from which
  export, into which deployment, and why.
- `credentialVersions` in a backup holds key ids and states, **not** secrets;
  nevertheless treat the file as sensitive because it reveals the credential
  inventory.

---

## 7. Restore drill (not yet executed)

**Status: NOT EXECUTED.** No restore drill has been performed. Until a drill
passes, the recovery capability is **documented, not demonstrated**, and must
not be claimed as verified.

### 7.1 Why it has not been executed

The drill requires two things this lane does not have:

1. **Convex credentials.** The sandbox has no Convex access token. The
   observed failure is:

   ```
   $ npx convex@1.52.0 export --deployment merry-mockingbird-631 --path /tmp/hub-backup.zip
   ✖ Error fetching GET https://api.convex.dev/api/deployment/merry-mockingbird-631/team_and_project
     401 Unauthorized: MissingAccessToken: An access token is required for this command.
   ```

2. **An authorised non-production restore target.** Creating a new deployment is
   prohibited for this lane. The drill must target a deployment the owner
   already owns and authorises.

### 7.2 Drill procedure (owner-authorised)

1. Take an export of `merry-mockingbird-631` (§2.1) and record its checksum and
   table count.
2. Import it into the authorised non-production target (§3.2).
3. Verify row counts per table and the post-restore checks (§3.3).
4. Record: time to export, time to import, time to verify, discrepancies found,
   and whether RPO/RTO targets were met.
5. Destroy the drill target's data (or leave it as the owner directs) and record
   the outcome in the operations log.

### 7.3 Drill acceptance criteria

- All 52 table directories present in the export.
- Import completes without error.
- Row counts match per table.
- `principalAuthorizations` admin bindings intact.
- Smoke checks pass against the restored deployment.
- Total elapsed time within the ratified RTO.

---

## 8. Verification commands (quick reference)

| Purpose | Command | Requires credential |
| --- | --- | --- |
| Deployment build id | `curl -s https://merry-mockingbird-631.convex.cloud/version` | no |
| HTTP actions live | `curl -s -o /dev/null -w '%{http_code}' https://merry-mockingbird-631.convex.site/version` (200 = live, 404 = router absent) | no |
| Export data | `npx convex@1.52.0 export --deployment merry-mockingbird-631 --path <file>.zip` | **yes** |
| Import data | `npx convex@1.52.0 import --deployment <target> --format zip <file>.zip` | **yes** |
| List env var names | `npx convex@1.52.0 env list --deployment merry-mockingbird-631` (prints values — handle output as secret) | **yes** |
| Deployed function inventory | `npx convex@1.52.0 function-spec --deployment merry-mockingbird-631` | **yes** |
| Deployed table data | `npx convex@1.52.0 data --deployment merry-mockingbird-631 <table>` | **yes** |

---

*End of runbook.*
