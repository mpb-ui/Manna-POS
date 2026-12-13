# Manna POS controlled offline cutover

**Production decision is No-Go.** The managed operator requires an explicit target, verified TLS and a dedicated bound authority. Verify its managed staging environment before scheduling. [Accelerated release and approval](phase-2a6-accelerated-release.md)

## Rehearsal

Use Node 26.15.0 and an isolated PostgreSQL 18 cluster on loopback. Use a dedicated synthetic postgres or manna_perf_admin database with the manna_perf fixture account. Supply PERF_DATABASE_URL only in process environment.

```sh
npm ci
export MANNA_PERF_ISOLATED=1 MANNA_MIGRATION_REHEARSAL=1
node --test --test-concurrency=1 test/release-control-postgres.test.js test/split-migration-postgres.test.js
node scripts/performance/rehearse-release.js --orders 10000 --mixed-seconds 36 --output /tmp/release-10k.json
node scripts/performance/rehearse-release.js --orders 25000 --legacy-writes no --output /tmp/release-25k.json
```

Pass the separately checked out immutable fallback via --fallback. The 25k run verifies a legacy invoice and a fenced V1 recovery point, then migrates the legacy document. It omits new pre-fence writes because Phase 2A.5's 25k legacy workload encountered OOM. It measures from requesting closed admission to acknowledgement of the first paid split order. A hard-limited production-equivalent run remains a separate gate. On an authorized runner, use the controlled benchmark with separate app, PostgreSQL and operator cgroups and explicit profile quotas. Set --seconds 36000 for one continuous 10-hour workload and keep the same fixture, clocks and proof across the entire interval. A shortened run cannot close the soak gate.

Run the [metadata-only SQL](../../scripts/operations/production-sizing-light.sql) with an existing authorized read-only connection. It returns catalog sizes and PostgreSQL version. Use existing authorized aggregate dashboards for counts and the Render dashboard for filesystem headroom. Keep unverified aggregates blank. Stop after a timeout. Keep raw records, JSON state, credentials and connection strings out of the evidence.

## Before a future approved window

1. Record live commit, candidate digest, exact fallback digest, data sizes, space/WAL reserve, resource tests, continuous soak, physical UAT and named operators.
2. Test the standalone archive, recovery keys and separate target. Document possible post-archive gap and the Owner's accepted RPO/RTO.
3. Approve network and service boundaries, roles and TLS verification, integration strategy, Auto Deploy handling and staff notification.
4. Reserve 30–60 minutes after 18.00 WITA or on Sunday. This is a contingency window. Record Owner approval of execution and separate approval to reopen.

## Execution sequence after approval

| Step | Action and checkpoint |
| --- | --- |
| 1 | Close public admission for every app and existing browser tab. Confirm private validation credentials are separate. Pause new scheduled jobs and verify in-flight backup and notification dispatch have drained. |
| 2 | Drain in-flight transactions, then establish the DB writer fence. Verify that stale or legacy credentials cannot commit to the future split layout. |
| 3 | Create a final durable, independently verified encrypted recovery point and preserve the exact legacy before-image. Verify identity, archive, key access, disk and watermarks. |
| 4 | Run the approved read-only preflight, offline snapshot, bounded backfill, canonical comparison and atomic cutover. Record checkpoints. If acknowledgement is lost, read durable state before retry. |
| 5 | Verify product, customer, finance, Deposit, inventory, permissions, barcode and historical state. Start the release on the verified layout with public admission closed. |
| 6 | Begin private Owner validation. Inspect oldest/newest invoices, stock, revisions, SSE and printer-helper paths. Use approved non-destructive smoke steps. |
| 7 | Require Owner and operator acceptance before opening public admission. Verify first real transaction, receipts, stock and independent post-cutover archive after the approved release. |

Abort on unexpected schema/credentials, any unknown writer or authority, failed canonical parity, missing recovery point, unavailable compatible fallback or resource exhaustion. Investigate before reopening even if the window ends. Follow the compatible rollback path. Retain before-images and journal until at least two verified independent archives, a fresh restore, accepted retention and a stable operating cycle. Cleanup requires separate approval. [Release and rollback plan](split-storage-release-plan.md)
