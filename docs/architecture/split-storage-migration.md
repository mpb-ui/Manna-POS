# Legacy JSONB to split storage

Phase 2A.5 adds version 1 of the migration framework. It uses the existing split layout version 1 from PR #134. The only supported target is a fresh, attested synthetic fixture. Legacy remains the application default.

## Mapping

| Source | Destination and verification |
| --- | --- |
| `app_state` catalog, customers and aliases, materials, machines, inventory, payroll, users, permissions, assets and normalization markers | Existing core row. Key values remain JSONB and compare by exact equality. |
| `orders`, `cashReceipts`, `depositLedger`, `customerOperations`, `stockMovements`, `activities`, `auditLogs`, `goodsReturns` | `manna_runtime_records`. The legacy array ordinal becomes the physical position. Business IDs, nested records and original history stay in the payload. Target constraints enforce order IDs and invoice uniqueness. |
| `app_data_revisions`, `pos_product_barcodes`, `pos_security`, `pos_security_events`, notification devices and outbox | Existing tables remain in place. Snapshots and deltas include their canonical rows, keyed by the original primary key. |
| Existing V1, daily and migration backups | Existing objects remain in place at cutover. The snapshot records aggregate backup provenance. Backup V2 has a separate recovery policy for backup catalogs. |

The operator compares the eight history collections, operational core and auxiliary rows by composite key, position and JSONB payload. This preserves original payment snapshots, unit costs, taxes, discounts, order items, cancellation and return references, stock reservations, barcode links and permission sets. The fenced reconciliation also reports invoice and receipt totals, paid and outstanding amounts, a Deposit-balance digest by recorded customer ID, and an inventory/movement digest. Exact payload checks protect individual records even when totals agree. The digest of recorded Deposit IDs supplements the existing customer-alias rules used by the HTTP runtime.

Preflight rejects incompatible normalization versions, obsolete invoice format, duplicate order IDs or invoice numbers, malformed history arrays and rows, absent required tables, and an invalid stock-scan registry. Optional missing history arrays represent zero rows. Unknown core keys and nullable historical fields survive the copy. Preflight does not repair references, renumber invoices, attach customers, or infer missing legacy fields. Those require a deliberate compatibility review.

## Authority and checkpoints

| Checkpoint | Authority and next action |
| --- | --- |
| `CAPTURING` | Legacy is authoritative. A transactional install activates the journal and guards. Offline rehearsal starts with a fence. |
| `SNAPSHOT_CAPTURED` | The legacy before-image, auxiliary rows, generation, backup provenance and journal watermark share a repeatable-read snapshot. Legacy can continue writing in online mode. |
| `BACKFILL_IN_PROGRESS` → `BACKFILL_COMPLETE` | The shadow receives rows after the ordered cursor. Record and byte budgets govern each batch. Writes, counts, cursor and checkpoint commit together. |
| `DELTA_REPLAY` → `READY_FOR_CUTOVER` | Replay updates the shadow in whole source transactions. Continue replay after fencing to cover any newer commits. |
| `WRITES_FENCED` | In-flight writers that reached the guard finish before the fence commits. Later protected writes fail. Final reconciliation requires the full fenced watermark. |
| `CUTOVER_COMPLETE` | Split is authoritative. The writer fence remains active while layout and installed-state checks run. |
| `COMPLETED` | The compatible split process can write. Smoke-test behind the service maintenance boundary before opening access. |
| `RECOVERY_FENCED` | Split remains authoritative during a compatible binary restart. The rollback branch retains later committed records. |
| `ROLLED_BACK` | Legacy is authoritative following a pre-cutover abort or an exact before-image rollback while the first split fence is still closed. |

The state machine keeps committed progress and authority in separate tables. Operators serialize on the progress row. The guard serializes protected DML on the authority row. A capture trigger increments the watermark within the same transaction as the business write. A rollback rolls back the sequence advance as well. PostgreSQL transaction IDs group adjacent entries and provide no ordering assumption. Replay rejects missing sequences, changes to event envelopes, changed payloads, inconsistent before hashes, and sequence numbers beyond the visible committed watermark.

Snapshot materialization and reconciliation use PostgreSQL server-side extraction. The operator receives counters and summaries. The initial legacy JSONB before-image itself is retained in PostgreSQL with its timestamp for forensic comparison. When the snapshot's next record exceeds the byte budget, the operator halts before advancing. The rehearsal allows an explicit per-batch budget up to 64 MiB. PostgreSQL still needs enough resources to decode the source document and write shadow rows. The online journal compares changed sections by ordinal. A head insertion can generate a change for every shifted position. Measure its WAL, lock and latency cost at the required scale.

## Writer guard and cutover

The guard covers app state, revisions, barcode mappings, authentication state and events, notification devices and outbox, existing daily/migration backup tables, and split runtime/backup writes. It rejects runtime truncation. The cutover uses a transaction-bound operator marker for its own writes. The legacy startup guard refuses a split layout. The compatible split runtime identifies its PostgreSQL connections as `manna-split-v1` and continues to validate the layout and normalization versions. A legacy instance with an already-open connection is still stopped by the database at the next write. Scheduled writers share the same authority. Synthetic services have no working push credentials.

After the fence, catch up and compare against a fresh fenced source projection. The same database transaction captures the final legacy before-image, strips history from core, installs the existing split tables and indexes, inserts the checked rows, and switches authority. A failed DDL or commit rolls that unit back. Verify the installed split snapshot and current Store startup before reopening the database fence to split connections. Keep access behind a maintenance boundary until an authenticated runtime smoke and first write complete.

The rehearsal uses a shared synthetic database owner. Application names express the chosen runtime mode. A future privileged production operator would also need distinct roles, grants, deployment routing control and independent durable before-images. The database guard's current threat model covers ordinary runtime statements and stale instances. It provides no isolation from a PostgreSQL owner that can alter triggers.

## Compatible release sequence

1. Keep legacy in service while a compatible release is rehearsed on isolated PostgreSQL.
2. Verify backup recoverability, storage and WAL capacity, side-table dependencies, and the exact compatible fallback binary.
3. Rehearse the migration to a closed split layout and verify the fallback using new committed writes.
4. Agree on resource limits and service maintenance control before seeking production authorization.

The exact Phase 2A.4 binary can read this split schema when configured with the guarded split mode and the writer application name. Before reopening split the operator can restore the final legacy JSONB image. After reopening, recovery stays split-compatible to preserve the current authoritative data. The unique synthetic fixture prevents production activation of these tools.
