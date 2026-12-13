# Database migration runbook

The commands here target PostgreSQL synthetic fixtures allocated by `withRuntimeFixture`. They require a loopback bench cluster, `manna_perf`, an allocator-issued fixture attestation, `MANNA_PERF_ISOLATED=1` and `MANNA_MIGRATION_REHEARSAL=1`. The CLI takes a database URL from `MANNA_REHEARSAL_DATABASE_URL`. Keep it within the local process and use the script's aggregate output for checklists.

## Preflight

1. Record the exact candidate, the split-compatible fallback, the fixture seed and PostgreSQL limits. The benchmark baseline is Phase 2A.4 commit `57213d67f2c8192bf66363055e1dc80ef65773a1`.
2. Verify an independent backup and its recovery. Confirm an empty diagnosis blocker list in `preflight`. Record the normalization markers, revision generation, approximate JSON and database sizes, and backup availability.
3. Check available disk on the PostgreSQL host. Include source and destination storage, TOAST, the raw before-images, journal, shadow, indexes, temporary files and peak WAL. The CLI cannot determine provisioned disk from PostgreSQL metadata alone.
4. Confirm each runtime and scheduled writer uses the same PostgreSQL authority. Prepare service-level maintenance routing and the independent binary used for recovery.

## Reproduce the rehearsal

```sh
export MANNA_PERF_ISOLATED=1 MANNA_MIGRATION_REHEARSAL=1
# Set PERF_DATABASE_URL to the dedicated loopback postgres/manna_perf_admin test cluster.
npm ci
node --test --test-concurrency=1 test/split-migration-postgres.test.js
node scripts/performance/rehearse-migration.js --type migration --orders 10000 --mode online --output /tmp/manna-10k-migration.json
node scripts/performance/rehearse-migration.js --type migration --orders 1000 --mode offline --output /tmp/manna-offline.json
```

For a manually inspected fixture run `withRuntimeFixture({ orders: 1000, rehearsal: 'migration' }, work)` from `scripts/performance/split-fixture.js`. In its callback pass the allocated URL to the CLI or `SplitMigration`. The allocator keeps the database until the callback completes and then drops the test fixture. This supports interruption of an individual operator process while the allocator keeps its test database.

## Operator sequence

| Step | CLI command after `node scripts/split-rehearsal.js` | Success condition |
| --- | --- | --- |
| Read-only inspection | `preflight` | No blockers. Required versions and filesystem capacity checked. |
| Capture installation | `install` or `install offline` | One migration ID and committed journal activation. Offline installation starts the writer fence. |
| Snapshot | `snapshot` | One repeatable-read source snapshot and journal watermark. |
| Backfill | Repeat `backfill` | Progress advances in bounded batches to `BACKFILL_COMPLETE`. |
| Catch up | Repeat `replay` | Replay reaches the current watermark. |
| Maintenance | Route operational writers to maintenance and run `fence` | Active DML drains, and the final legacy watermark is fixed. |
| Final replay | Repeat `replay` | Source and replay watermarks match under the fence. |
| Reconcile and switch | `cutover` | Fenced source and shadow match. The split layout commits while fenced. |
| Private validation | `reopen` | Store startup and installed split state verify. Keep the service maintenance boundary through authenticated checks. |
| Runtime verification | Private HTTP smoke | Validate a historical invoice, quote and bootstrap. Confirm a new invoice and payment with a unique request ID, one receipt and expected stock. Then allow synthetic workload access. |

Use `status` after process loss or an unknown commit result. Re-running a completed snapshot/backfill step or a catch-up step reads the committed checkpoint. A failed backfill statement leaves its cursor and data unchanged. Configure `MANNA_REHEARSAL_BATCH_RECORDS` and `MANNA_REHEARSAL_BATCH_BYTES` for CLI backfill sizing. Stop when diagnostics report an incompatible source, an unrepresentable record, lost/corrupt delta, drift, a conflicting layout, or limited disk. Use the recovery runbook during maintenance if the check cannot be resolved safely.

## Future production gate

Production would require separate approval, a verified test of the actual data composition, sufficient measured PostgreSQL resources, an independently stored and restored backup, compatible roles and runtime, explicitly controlled maintenance routing and an agreed recovery point objective. Capture and replay add WAL volume and lock work to legacy writes. Use offline rehearsal data to evaluate a scheduled maintenance window where online overhead is operationally unacceptable.
