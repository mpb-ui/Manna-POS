# Phase 2A.4 endpoint integration matrix

Unless shown outside the API, paths are relative to `/api`. Grouped paths share the stated read, write and transaction dependencies. Legacy endpoints retain the existing business handlers. The [technical report](./phase-2a4.md) records measured latency, source commits and any incomplete coverage.

| Request | Legacy data | Split read/write and transaction | Coverage or remaining cost |
| --- | --- | --- | --- |
| GET `/health` | Startup/migration markers | Verified layout and existing backup tags, no write | Start and restart tests |
| GET `/bootstrap?view=pos` | Phase 2A catalog, inventory and orders projection | Core catalog plus indexed visible and reserving records, committed revisions in same snapshot | Cart/bootstrap parity and mixed timings |
| GET `/bootstrap?view=master` | Catalog, projected orders, audit and movement headers | Indexed relevant orders, core data and recent audit/stock with legacy invoice lookup | Master Data parity, mixed and isolated measurements |
| GET `/bootstrap?view=projects`, `stock`, `reports`, `order-history`, `employees` | Full state filtered by view | Core and relevant orders, stock slice when needed, existing permissions | Split API and browser workflow subsets |
| GET `/bootstrap` full | Entire legacy state | Compatibility reconstruction for clients requesting full history | Unbounded response by existing contract |
| GET `/pos/shirt-stock` · POST `/orders/check` | Catalog + active reservation and edited order context | Indexed order/reservations and quote revision snapshot, existing server-side price and stock validation | Quote/DTF parity and full HTTP metrics |
| POST `/orders` · PUT `/orders/:id` | Order array, core inventory/counter, customer links and catalog | Canonical order and idempotency lookup, customer matching and stock. Write counter, snapshot, journals and revision in one transaction | Create/edit/parity and mixed metrics |
| POST `/orders/:id/payments` | Legacy selective cash or full state | Order/receipt reference, related ledger, available stock and request fingerprint. Keep receipt, Deposit, stock, audit and order atomic | PO, DP, transfer, tax, cash and Deposit tests and commit fault replay |
| GET `/orders/:id/cash-receipts` | Full state and order/receipts | Lookup order and associated receipts, role-filtered | Receipts parity |
| POST `/orders/:id/cancel` and `/reports/orders/:id/cancel` | Order, approval and financial/stock evidence | Target and request plus related ledger, receipts and physical/audit checks. Same atomic reversal | Cancellation suite. Administrative correction still uses the historical scope |
| POST `/orders/:id/cancellation-requests`, `/cancellations/:requestId/decision` | Cancellation evidence, money and outbox | Scoped order, stock/audit and customer relationships, settlement and outbox on commit | Approval and cancellation parity |
| GET `/cancellations`, `/cancellations/:requestId`, `/cancellations/:requestId/push-state` | Committed approval index | Compact approval index and target order detail | Approval parity. History lookup scales with approvals |
| GET/POST `/orders/:id/returns` | Order, stock and returns | Target order, relevant return records and stock. Journal and audit update atomically | HTTP return parity and workload |
| PATCH `/orders/:id/deadline`, `/orders/:id/design-pic`, `/orders/:id/status` | Legacy full or PIC-specific mutation | Target order plus required stock. Same stale checks and audit, with SSE after commit | Mixed PIC and workflow checks |
| GET/PATCH `/orders/:id/items/:itemId/production-details` · PATCH `/hold`, `/project-status`, `/design-pic`, `/deadline` and `/status` under the same item · POST `/pickup` | Item snapshot in order array, inventory on transition | Target order, relevant movements and required stock before commit | Actual transition, stock timing and pickup parity |
| GET `/projects/sync` and `/projects/events` | Committed board and sessions | Indexed compact board and transactional view refresh, role-filtered SSE | Two-instance committed board convergence and reconnect. Sustained reconnect stress remains unverified |
| GET `/briefing` · POST `/briefing/open` and `/briefing/read` | Current work, user preference, full state | Current orders and core, scoped user mutations | Existing briefing tests and split query coverage |
| GET `/repeat-order` · POST `/orders/:id/repeat` | Broad name/phone history or target full order | Indexed name candidates plus Unicode compatibility or order ID and reservation context | Both repeat paths in parity |
| GET `/orders/:id/assistance` · PATCH `/orders/:id/hold`, `/orders/:id/file-readiness`, `/orders/:id/checklist` | Full document for order and stock dependencies | Target and required reservations. Order writes commit before notification | Assistance and project regression suite |
| GET `/order-history`, `/order-history/:id`, `/order-history/:id/payments/:paymentId` | All orders and receipts in single JSONB | Date candidates for list, with indexed ID and receipts for detail. Existing filters and ordering | Dated search / invoice / receipt parity. Unfiltered listing remains broad |
| GET `/customers` | All directory stats and history | Core identities and order/ledger rows, unchanged JS aggregate | Broad listing retains historical cost |
| GET `/customers/suggestions`, `/customers/:id` and `/customers/:id/balance` | Core and order/ledger stats | Selected root and aliases, related orders, Deposit and targeted refund receipts | HTTP parity and workload |
| POST `/customers` · PUT `/customers/:id` | Directory and idempotency | Scoped core, request record and related ledger | Profile tests and checkout matching |
| POST `/customers/:id/merge-preview`, `/customers/:id/merge` · DELETE `/customers/:id` | Bulk identity and historical rewrites | Explicit compatibility query and transactional diffs across linked records | Existing directory tests. Split bulk performance remains unmeasured |
| POST `/customers/:id/deposit` | Customer balance, ledger and receipt | Root/aliases, matching request/reversal and single ledger/receipt/audit commit | Deposit opening, use, refund and retry |
| GET `/stock-balances`, `/stock-movements` | Core and full history | Core balances, date-scoped movements, target invoice references | Stock parity and movement filters |
| POST `/inventory/:sku/count` · PATCH `/inventory/:sku` | Stock config, all movements and reservations | Required stock/reservations and movement request/reversal. Atomic core, history and revision | Mixed stock transactions, unit and valuation regression tests |
| GET `/stock/scan/controls`, `/stock/scan/catalog`, `/stock/scan/catalog/:barcode`, `/stock/scan/staff`, `/stock/scan/staff/:barcode` | Catalog/staff/barcode projections | Same core and registry projections | Stock Scan browser and API coverage |
| GET `/stock/scan/history` · POST `/stock/scan/commit` · GET/POST `/stock/scan/movements/:id/correction` | Movement array, staff and reserve data | Indexed actor/page, request or reversal and DTF context. Business records and audit commit together | Scanner commit/retry parity and legacy correction tests |
| GET `/stock/inventory-cycle/preview/:action` · POST `/stock/inventory-cycle/transition/:action` | Raw before-image and inventory-period rules | Deliberate full compatibility read and before-image. Atomic transition | Existing period regression. Large split before-images remain unverified |
| GET/POST `/stock/inventory-cycle/opening/:key` · GET `/stock/scan/inventory-cycle`, `/stock/scan/opening/:barcode` · POST `/stock/scan/opening` and `/stock/scan/draft` | Stock period, staff code and draft/replay | Scoped core and opening movement request, same authorization/stock transaction | Existing cycle and scanner coverage |
| POST `/catalog-options/:kind`, `/categories/:kind` · PUT `/category-order`, `/categories/:kind/:name` · DELETE `/categories/:kind/:name` | Catalog and legacy mutation | Scope core and audit, update revisions with changes | Catalog/display tests |
| POST `/products` · PUT `/products/:id`, `/products/:id/dtf-packages`, `/products/display-order` · DELETE `/products/:id` | Product rules and retail stock | Catalog and stock only when relevant. Pricing snapshots remain on orders | Master update and pricing parity |
| POST `/materials` · PUT/DELETE `/materials/:id` | Materials, balances, validation/usage | Scoped core and selected unsettled orders for material deletion | Legacy material tests. Deletion performance remains unmeasured |
| POST `/finishings`, `/machines`, `/pics` · PUT/DELETE `/finishings/:id`, `/machines/:id`, `/pics/:id` · PUT `/finishings/display-order` and `/sheet-profiles/:id` | Catalog, finishing and format fields | Scoped core with same stale/version/revision rules | Catalog/browser suites |
| GET/PUT `/home-campaign` | Catalog and media | Core campaign read, scoped write | Promotion schedule and POS catalog parity |
| GET/POST `/employees` · PUT/DELETE `/employees/:id` · GET `/payrolls` · POST `/payrolls/period`, `/payrolls/preview` and `/payrolls/period/finalize` · PUT `/payrolls/:id` · PATCH `/payrolls/:id/status` | Core employee/payroll records and staff barcodes | Target core sections and scoped mutations | Existing employee and payroll tests |
| GET/POST `/assets` · GET/PUT/DELETE `/assets/:id` · POST `/assets/:id/estimate` and `/assets/:id/disposal` | Asset and machine state | Core asset projection and audit | Existing asset tests |
| GET `/pos-barcodes/catalog` and `/pos-barcodes/lookup` · POST `/pos-barcodes/prepare-product`, `/pos-barcodes/register`, `/pos-barcodes/generate` · PUT `/pos-barcodes/settings` · DELETE `/pos-barcodes/register` | Barcode mapping and catalog/stock | Same registry, scoped product mutation and revision | Barcode suites and restored registry |
| GET `/reports` | Full document and chronological report functions | Cursor batches and compact older snapshots, dated receipts/returns, Deposit through period end | Full payload comparisons. Broad report ranges still scale with history |
| GET `/data-revisions` and `/data-refresh` | Revisions and baseline core projections | Committed revision and indexed stock reservations | Parity and repricing test |
| GET `/session`, `/security/sessions`, `/security/overview` · POST `/login`, `/logout`, `/security/unblock` · DELETE `/security/sessions/:id` | Security table and user core | Same security dispatcher, committed session and account revisions | Security suite and multi-instance login |
| POST `/security/pin`, `/security/lock`, `/security/unlock`, `/security/activity` | Disabled legacy endpoints | Same rejection contract | Security suite |
| POST `/users` · PUT/DELETE `/users/:id` | Full legacy state | Scoped user core, session version, principal and event on commit | Security/permission suite |
| GET `/security/backups` · POST `/security/backups/check` and `/security/backups/export` | Postgres JSONB snapshots / encrypted V1 | Segmented synthetic capture, limited V1 export and original authorization | Recovery tests, mixed backup timing |
| GET `/print-helper`, `/print-jobs/:id` · POST `/print-jobs` · POST outside API `/print-helper/claim` and `/print-helper/status` | Live user/session and full order on create/claim | Target order plus linked receipts, existing one-use token and version check | SPK, Nota and payment document parity |
| GET/POST `/notifications/devices`, DELETE `/notifications/devices/:id`, POST `/notifications/test` | Existing subscription/auth writer | Same registry and committed view, opt-in dispatch | Existing push suite. Split delivery remains unverified |
| GET outside API `/`, `/index.html`, `/stock/scan`, `/stock/scan/print`, `/vendor/pdf-lib.min.js`, `/vendor/jsbarcode-retail.min.js`, `/vendor/jsbarcode-code128.min.js` and static/fallback | Public assets | Unchanged read-only routes | Browser regressions |

## Startup and background

| Activity | Storage and transaction |
| --- | --- |
| Startup migrations, barcode seed and Owner PIN | Legacy keeps existing before-images. Split checks the prepared marker and normalized versions before startup and uses initialized configuration. |
| Security and session cleanup | Independent PostgreSQL row and events. Session changes notify subscribers on commit. |
| Hourly backup, automatic retention, authorized export | PostgreSQL capture across core/records and registry. Byte-bounded synthetic restore and retained V1 reader. |
| Cancellation outbox processing and device deactivation | Existing durable tables, eligibility rules and claim/dispatch lifecycle. External split delivery remains unverified. |
| Real-time refresh and listener reconnect | Read committed project/session snapshots. Refresh releases transaction connections before waiting for readers. |
| Restore tools | Legacy V1 compatibility. Synthetic split restore targets a separate, empty layout. Production write fencing and reverse conversion remain pending. |
