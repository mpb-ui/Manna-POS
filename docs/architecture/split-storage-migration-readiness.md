# Split storage migration requirements

Phase 2A.4 proves a runtime adapter with synthetic data. The live schema is outside this PR's scope. The previous production binary at `737e37de3d43af0f900a921d0a8160cd848422aa` expects legacy JSONB. [Runtime architecture](./split-storage-runtime.md)

| Gate | Required decision or evidence |
| --- | --- |
| Target mapping | Preserve order/item IDs, invoice aliases, timestamps, payments, Deposit, customer links, organizations of stock/reversal records, approvals, and original array order. Identify malformed, duplicate and nullable legacy fields before strengthening any constraint. |
| Normalization | Capture a complete before-image. Finish existing migrations in a consistency-checked snapshot before relying on projected reads. Review old tax/payment/resource snapshots, PIC, SKU and barcode dependencies. |
| Backfill | Plan ordered batches, an initial source watermark and delta replay. Capture approved edits, customer merge, refund, return, security and inventory updates transactionally. |
| Cutover | Fence writers. Reconcile counts, hashes and reference relationships, invoices, financial totals, stock, stock reservations, revisions and barcode. Move authority once and preserve acknowledged transactions. |
| Rollback | Keep the last healthy binary and its compatible storage. After split writes, prepare verified reverse conversion or a rollback release that reads split data. A binary revert alone cannot recover split writes. Phase 2A.3 hit PostgreSQL JSONB size error `54000` at 100,000 fixture orders. |
| Backup V2 | Durable encrypted storage, authenticated manifests, byte-aware chunks, resumable restore, keys, retained before-images, regulatory retention, and an explicit session invalidation policy. |
| Capacity | The 10,000-order synthetic fixture used 16.88 MiB for the legacy database and 45.57 MiB for the split database after seeding. About 62.5 MiB covers those two measured allocations before WAL, snapshots, migration overhead and reserve. The 50,000 snapshot held 163.7 MiB of logical record bytes. PostgreSQL physical size, retained WAL and peak temporary bytes need separate rehearsal. Production composition was unavailable under the read-only ACL. |

Current recommendation and scope are in [the Phase 2A.4 report](../performance/phase-2a4.md).
