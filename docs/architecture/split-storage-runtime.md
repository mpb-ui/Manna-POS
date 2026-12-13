# Manna POS split storage runtime

Phase 2A.4 develops from PR #133 at `259350b0f6582c90cb12d16420ee44a19b17b1f4`. Application comparisons use PR #132 at `11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd`. The layout is application-owned and is installed only by the synthetic fixture loader.

## Canonical storage

| Storage | Authority | Queries and consistency |
| --- | --- | --- |
| `app_state` | Core catalog, promotions, inventories, accounts, customer identities/aliases, invoice and return counters, configuration and version markers | Core row lock protects the shared operational fields. A check forbids copies of the eight record sections. |
| `manna_runtime_records` | Orders, receipts, Deposit ledger, customer operations, stock movements, activities, audit logs and goods returns | Generated ID, invoice, customer, order, request, timestamp-text and eligibility fields derive from each payload. Primary ordering is section and original position. Partial indexes serve ID, invoice, POS, board, stock reservations, scan/reversal requests and receipt references. |
| `app_data_revisions` | Generation, group counters, permission principals and promotion time boundaries | Changes commit atomically with the affected core or record rows. |
| `pos_product_barcodes` | Barcode to product/variant mappings | Existing registry and validation. Update with the corresponding catalog transaction. |
| `pos_security` and `pos_security_events` | Sessions and limits, plus independent security audit | Login uses a separate lock. Mutation authorization checks the locked account version. Project/browser revocation uses committed security state. |
| `notification_push_devices` and `notification_push_outbox` | Subscription and delivery status | Keep the existing cancellation outbox transaction and dispatch rules. |
| `manna_runtime_backups` and `manna_runtime_backup_records` | Synthetic snapshots | Same repeatable-read snapshot for core, records, revisions, registry and security audit. Byte-bounded restore and verified manifest. |

Order payload remains canonical for pricing, payment, timeline, status and documents. Normalized synthetic seeding rejects missing order IDs and colliding nonempty invoice codes explicitly. New positions are allocated at the appropriate end of each collection while holding the core lock. Deletes and replacements preserve the semantics of existing callers. New audit entries follow the existing 2,000-entry rule. Archived records remain addressable.

Board visibility, POS visibility, and stock reservation eligibility use separate predicates. Approval Center still projects resolved requests for history and notification replay. Financial lifecycle obligations follow the existing rules at the operational/report cutoff. Status filtering is kept out of the canonical payload derivation.

## Repository methods

| Interface | Split behavior |
| --- | --- |
| `Store.readPosSnapshot`, `readMasterSnapshot` and `readSplitBootstrap` | Select requested core fields, indexed active/reserving orders, and recent stock/audit rows as needed. Preserve visibility of a linked invoice for legacy stock movements. |
| `Store.readProjectState`, `readProjectOrder` and `readOrderState` | Indexed board and complete target order; order-linked evidence or receipts only when required. Strip large unrelated fields from approval-history projections. |
| `Store.readCustomerState` and `readRepeatCustomerState` | Resolve aliases with existing logic. Fetch targeted orders and ledger. Retain unlinked/Unicode candidates where necessary for identity or ambiguous phone matches. |
| `Store.readOrderHistoryState` and `readStockMovementState` | Select candidates by date with a legacy date fallback. Existing JS validation, ordering and pagination remain authoritative. |
| `Store.readReportState` | Read orders through the as-of cutoff in cursor batches. Retain full item snapshots for sales, discounts, cancellations and in-period PO documents. Older orders retain fields required for status, allocation, category, machine, receivable and receipt history. |
| `Store.mutateScoped`, `mutateOperational` and `mutateProjectPic` | Select after acquiring the lock. Preserve the existing business mutator. Write changed records, core, audit, stock and revisions in one transaction. |
| `Store.read` and `Store.mutate` | Compatibility access for the full bootstrap, broad administration queries and inventory period transitions. These callers are listed in the endpoint matrix. |

## Lock order, revisions and synchronization

```mermaid
sequenceDiagram
    participant API
    participant Core
    participant Records
    participant Subscribers
    API->>Core: Acquire row lock
    API->>Records: Read authoritative dependencies
    API->>API: Validate account, pricing and stock
    API->>Records: Write order and journals
    API->>Core: Write changed core and revisions
    Core-->>API: Commit
    Core-->>Subscribers: Notify affected view
    Subscribers->>Records: Read committed snapshot
```

Checkout, payment, Deposit, stock, return and cancellation operations keep atomic writes. The shared core lock protects invoice sequencing, stock and record positions and establishes deterministic order before touching revisions or barcode/outbox rows. The released transaction connection is available before a subscriber refresh. Consider finer-grained locks only after profiling shared counter, revision and stock dependencies.

The bounded POS snapshot cache uses core row metadata and group revisions, including promotion boundaries. After commit, PostgreSQL notifies a project or session view, and readers refresh from a committed snapshot. The notification carries only a view name. Existing SSE authorization and reconnect behavior remain in use.

## Compatibility and recovery

| Application and mode | Database | Result |
| --- | --- | --- |
| Existing Legacy app | Legacy | Supported. |
| Updated default | Legacy or memory development | Supported through existing adapter. |
| Updated explicit split | Prepared synthetic PostgreSQL | Requires loopback URL, isolated flag, dedicated role/database, valid layout and fully normalized marker. |
| Legacy runtime | Split | Refused by the new runtime marker check, or rejected by the split core constraint on old seed inserts. |
| Split runtime | Production, legacy, unprepared or incompatible | Fails startup. |

V1 reader/export keeps its size limit. Synthetic snapshots capture order, Deposit, receipts, stock, returns, permissions, security audit, barcode and revisions. Restore requires a fresh split target and preserves positions. Active sessions are re-established after recovery. Durable production key management, restartable archival, migration before-images, and notification delivery recovery need a separate rehearsal.

[Endpoint inventory](../performance/phase-2a4-endpoints.md) · [Migration requirements](./split-storage-migration-readiness.md)
