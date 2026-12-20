# Manna POS disaster recovery

**14 December 2026 · NO-GO.** The [current decision and blockers](../performance/phase-2a6-owner.md) and [release manifest](phase-2a6-release.json) supersede earlier checkpoints. The 38.988 s PostgreSQL startup measurement excludes application recovery and row verification. Before a retry, resume only the copy and verifier, confirm an approved trust chain and hostname and require the exact two order/receipt/stock groups. Verify the third group is absent. Record application readiness separately.

| Incident | Target | Evidence |
| --- | --- | --- |
| Same-database migration or application incident | Preserve every acknowledged commit across authority switch or compatible binary restart | Isolated controller and fallback rehearsal |
| Full database loss with Backup V2 | Recover through the authenticated archive snapshot | Fresh synthetic database restored after deleting source fixture. One order and its payment after the snapshot were absent. |
| Managed PostgreSQL point-in-time recovery | Recover to an independently inspected, acknowledged point | Local WAL rehearsal recovered a later committed Manna POS payment. The Render dashboard confirms its three-day window. Render restored to the requested point. See the [WAL evidence](../performance/evidence/phase-2a6/render-pitr.json). Verified SQL reconciliation and end-to-end RPO/RTO remain blocked. |

Proposed site-disaster RPO and RTO are each 60 minutes, subject to Owner approval and measurement. Archive-only recovery includes the snapshot interval, publication time and failed backups. Keep the zero-loss goal for same-database maintenance separate. The Owner has made no acceptance decision about a nonzero disaster-recovery gap.

## Archive and keys

A Backup V2 manifest should become visible independently only after every encrypted segment is durably stored and verified. The local run used a separate archive directory, restored after losing access to the source database and verified the result. The source and archive share the runner failure domain. The accelerated drill below adds an external staging R2 restore. Managed PITR replay completed. TLS verification blocked inspection of the recovered rows. PR #89 uses the S3 SDK and bucket-scoped staging configuration for PO and promotional media. It conditionally writes immutable keys and verifies metadata and SHA-256 on retrieval. Its tenant media keyspace, private credential scope and cleanup rules do not implement segmented Backup V2 publication or restore. This phase requires a separate authorized archive location and credential scope.

Keep V1 readable using its original guard. Retain old archive keys under the matching retention policy. Future production key generation should use 32 random bytes in an approved secret manager, a nonsecret versioned ID, independent recoverable custody and distinct backup-writer and restore-reader access. Before rotating, verify a new archive and an old archive with its retained key. Document lost-key escalation, recover another eligible snapshot and revalidate after compromise. Test local incorrect, missing, rotated and retained keys and reject corrupt or incomplete archives. No production keys have been created or changed.

## Recovery sequence

1. Fence writers and establish the last independently confirmed acknowledged transaction, ownership and recovery point.
2. Authenticate the candidate archive and keys or identify an approved managed recovery timestamp. Compute the expected gap and keep the original cluster isolated.
3. Restore onto a separate target. Verify counts, IDs, canonical financial, Deposit, inventory, barcodes, permissions and revisions. Rebind the controlled release to the new database identity and use separate roles. Archive recovery expires previous sessions and holds pending notifications for review.
4. Recover later transactions only from an independently verifiable and idempotent ordered source. If no source exists, publish the measured gap and hold the authority decision for the Owner.
5. Privately test old and new invoices, receipts, roles and runtime operations. Reopen only on approved reconciliation and authority.

Paid Render PostgreSQL offers PITR to a new instance. Its docs list three days on Hobby, seven days on Pro or higher and no recoverable selection within the most recent ten minutes. On 13 December 2026 WITA the live manna-pos-db Recovery page offered a three-day window. Measure restoration and reconciliation on staging before relying on it. [Render recovery documentation](https://render.com/docs/postgresql-backups.md)

Daily verified independent archives plus pre- and post-migration points are the starting proposal. Daily scheduling permits up to 24 hours between snapshots before publication delay or retries. An archive-only 60-minute objective requires shorter cadence, for example an initial staging trial at 30 minutes with bounded verification time. Add higher frequency only after cost, CPU, I/O, restore duration and the agreed RPO justify it. Keep production archive activation, keys, PITR tests and retention as separate approvals.

[Object storage runbook](backup-v2-object-storage-runbook.md) · [Owner decisions](phase-2a6-owner-approval.md)

## Accelerated release verification and proposed policy

The authenticated Cloudflare R2 staging object API stored and returned a 516,981-byte Backup V2 archive. The drill removed the source database and local archive before downloading from R2. The fresh target reconciled all snapshot records and the earlier paid invoice. The simulated failure was 148 ms after the snapshot point and left one later committed order and payment outside the archive. Verified private runtime was reached 19.075 seconds after the measured download attempt began. This drill used three initial synthetic orders and a local recovery target. Deployment S3 credentials, the production-sized recovery target and Render-managed PITR remain open. [Evidence](../performance/evidence/phase-2a6/r2-staging-rehearsal.json)

For staging, propose verified archives every 30 minutes, retain half-hour points for 7 days and daily points for 30 days. Keep the final pre-cutover checkpoint separately until the Owner approves expiry and split fallback is proven. Store the active encryption key and retained versions in an approved secret manager with audited access, independent recovery custody and a second designated custodian. A new key version must restore a new archive, and a retained key must still restore the older archive. Operators should verify published manifests and integrity after each job. Alert on a failed job, auth or integrity error, or a latest verified recovery point older than 45 minutes. Escalate at 60 minutes and keep the previous verified archive while retrying under the single-job lock. Confirm backup load and retention costs before scheduling managed jobs.

For the managed PITR rehearsal, use a paid isolated Render source containing only synthetic data. Record a paid order and its timestamp, wait for the provider's eligible window, then restore that point to a separately named isolated instance. Confirm that the in-boundary payment and stock reconcile, that a later committed sentinel is outside the requested point, and that no application was repointed. Record incident acknowledgement time, recovery point lag, target startup and verified runtime time. Accept disaster recovery only with measured RPO and RTO at or below 60 minutes for the agreed incident profile. The same-database cutover and binary fallback acceptance remains preservation of every acknowledged committed transaction.
