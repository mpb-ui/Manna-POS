# Phase 2A.6 — NO-GO

Use the [release decision](../performance/phase-2a6-owner.md) and the [manifest](phase-2a6-release.json). Keep operational evidence private. Production changes require a separate Owner decision.

## Managed operator staging gate

Use isolated synthetic staging separate from device acceptance. Record the original ACL and restrict access to the verifier for the duration of the check. Restore the ACL on failure as well as success. Keep certificate and hostname checks enabled. Require an authenticated client, a read-only transaction and exact agreement on included and excluded groups before accepting recovery. Measure recovery through application reconciliation.

Use a dedicated non-admin object owner and separate legacy, split and validation logins. Run the candidate operator's read-only `verify-tls` before enrollment. Stop on role mismatch, untrusted chain, unexpected database or uncertain writer state. Follow the [cutover and rollback sequence](production-cutover-runbook.md) in staging. Verify a private read, a post-open synthetic write and a compatible fallback against the same database.

## Continuous staging test

Follow the [two-hour gate and seven-day monitoring plan](phase-2a6-render.md). The original host scripts are historical only.

## Image acceptance

The [registry job](https://github.com/mpb-ui/Manna-POS/actions/runs/50192227047) verified archived revisions, pushed both images without rebuilding and pulled them by digest. Render pulled both immutable digests successfully. Recheck only on image or access changes. Keep credentials outside the release record.

## Backup and recovery

Use the [object storage procedure](backup-v2-object-storage-runbook.md) with separate scoped writer and reader credentials. Have an independent custodian retrieve each retained key version and restore its matching archive on an empty target. Verify the pre-rotation archive again after rotation. Retain old keys until every dependent backup expires. Record only non-secret outcomes.
