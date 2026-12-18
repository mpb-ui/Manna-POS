# Phase 2A.6 — NO-GO

Use the [release decision](../performance/phase-2a6-owner.md) and the [manifest](phase-2a6-release.json). Keep operational evidence private. Production changes require a separate Owner decision.

## Managed operator staging gate

Use isolated synthetic staging separate from device acceptance. Record the original ACL and restrict access to the verifier for the duration of the check. Restore the ACL on failure as well as success. Keep certificate and hostname checks enabled. Require an authenticated client, a read-only transaction and exact agreement on included and excluded groups before accepting recovery. Measure recovery through application reconciliation.

Use a dedicated non-admin object owner and separate legacy, split and validation logins. Run the candidate operator's read-only `verify-tls` before enrollment. Stop on role mismatch, untrusted chain, unexpected database or uncertain writer state. Follow the [cutover and rollback sequence](production-cutover-runbook.md) in staging. Verify a private read, a post-open synthetic write and a compatible fallback against the same database.

## Single 10-hour run

Use one fresh Linux x86-64 host with systemd, cgroup v2, Docker Engine with the containerd image store, passwordless sudo, git, tar, npm, openssl and unzip. No inbound application ports or production credentials are needed. Transfer the [original ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/50191812511/artifacts/17180865026) over a secure channel. Do not repackage the ZIP. Use a clean checkout of the PR including candidate history. The preparation script installs the pinned Node runtime locally when needed. From the repository root, supply absolute paths to the ZIP and a new evidence directory with an existing parent outside the checkout.

```sh
bash docs/operations/prepare-shift.sh "$archive" "$evidence"
systemctl show manna-validation-shift.service -p ActiveState -p SubState -p Result -p ExecMainStatus
journalctl -u manna-validation-shift.service --no-pager
```

The unit survives logout. Do not restart after interruption or concatenate reports. Require a successful exit, the finish marker, matching report checksums and review of elapsed time, workload, resources and errors. Copy evidence to independent private storage before disposal.

## Image acceptance

The [registry job](https://github.com/mpb-ui/Manna-POS/actions/runs/50192227047) verified archived revisions, pushed both images without rebuilding and pulled them by digest. Confirm the intended deployer can pull both immutable digests using read-only credentials before release. Keep credentials outside the release record.

## Backup and recovery

Use the [object storage procedure](backup-v2-object-storage-runbook.md) with separate scoped writer and reader credentials. Have an independent custodian retrieve each retained key version and restore its matching archive on an empty target. Verify the pre-rotation archive again after rotation. Retain old keys until every dependent backup expires. Record only non-secret outcomes.
