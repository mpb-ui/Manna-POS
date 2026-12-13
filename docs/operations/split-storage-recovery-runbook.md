# Split storage rollback and disaster recovery

## Decide from committed authority

| Incident | Recovery procedure in the synthetic rehearsal |
| --- | --- |
| Before cutover, with failed or interrupted prep | Read `status`. Resume the last committed batch or use `rollback-no-writes` to release legacy authority. |
| DDL or comparison fails during cutover | PostgreSQL rolls back the cutover transaction. Inspect the still-fenced legacy state and replay watermark. Repair only the rehearsal issue and retry cutover or release legacy authority. |
| Cutover committed and the first split fence is still closed | `rollback-no-writes` verifies split has made zero commits, restores the exact final legacy JSONB image and drops the split layout atomically. |
| Split received new writes or previously reopened | Keep split data. Use `fence-recovery`, put the service behind maintenance, and start a verified compatible split binary on the same database. Reopen split authority, inspect privately, and then permit traffic. |
| Damaged or lost database | Make an unused split recovery fixture and restore a verified V2 archive. Reconcile the recovery point and replay later transactions only when an independently verified source of those changes is available. |

For the tested fallback binary use Phase 2A.4 commit `57213d67f2c8192bf66363055e1dc80ef65773a1`, isolated split mode and `PGAPPNAME=manna-split-v1`. Preserve the correct session signing configuration when switching the binary on the same data. Restoring a backup intentionally invalidates pre-restore sessions. The current legacy production binary does not implement the split layout. A generic Render rollback or Git revert leaves the current database and committed split transactions in place, so the selected binary must support that layout.

## Backup recovery

```sh
# Provide the rehearsal URL and the synthetic archive key through process environment.
# Use a private local directory for the encrypted backup.
node scripts/split-rehearsal.js backup /tmp/manna-rehearsal-archives
node scripts/split-rehearsal.js restore /tmp/manna-rehearsal-archives/ARCHIVE_ID
node scripts/performance/rehearse-migration.js --type recovery --orders 50000 --output /tmp/manna-50k-recovery.json
```

Restore requires a fixture made with `{ orders: 0, jobs: 0, storage: 'split', emptyRecoveryTarget: true, rehearsal: 'recovery' }`. The allocator installs a closed writer fence. No completed restore is reported until the target transaction commits a verified destination. An incomplete archive, failed authentication or target discrepancy leaves the fixture closed. An interrupted restore restarts from the archive. Following a lost acknowledgement use the same archive on that target to inspect the previous restore result.

Authenticate privately after restore. Check the oldest/newest invoices, payment and receipt totals, Deposit balances, inventory quantities and reservations, barcode state, revision data, Owner and restricted role responses, reporting and deployment smoke. Confirm security sessions were cleared, device relationships remain and the pending outbox holds approval events without delivery. Re-enable notifications individually only after future recovery policy approval and user reauthorization. A separate physical printer test is still necessary for a real deployment.

## Recovery point and time

The in-place protocol targets zero loss of committed legacy writes at the fenced watermark. The same-data compatible fallback preserves post-cutover writes. A standalone Backup V2 archive has its own snapshot time and does not claim the intervening source activity. Compare the latest eligible archives and establish whether point-in-time recovery or ordered replay can cover that gap before considering production recovery.

Use the measured restore and startup times in the [Phase 2A.5 report](../performance/phase-2a5.md). Actual recovery time also includes finding keys, acquiring and verifying the archive, provisioning PostgreSQL, validating the runtime and rerouting service. A missing or suspect backup, lost key, unknown archive gap, unmatched financial or stock result, or writer fence breach requires operator intervention before service promotion.
