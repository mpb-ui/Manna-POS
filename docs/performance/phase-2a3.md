# Manna POS — Phase 2A.3

## Baseline dan batas studi

Phase 2A.3 mengevaluasi bagaimana histori memengaruhi biaya transaksi PostgreSQL. Studi ini menggunakan database sintetis dan entry point eksperimen yang terpisah dari aplikasi. [PR #132](https://github.com/mpb-ui/Manna-POS/pull/132) terbuka pada `11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd`, sama dengan commit acuan. Rantai induknya adalah [PR #131](https://github.com/mpb-ui/Manna-POS/pull/131) (`3a5432f8e89abc3f5f576a16adbf955491a87b81`), [PR #130](https://github.com/mpb-ui/Manna-POS/pull/130) (`fce62571e8f1de1e604853a3d23bdacaca5f192b`), dan `main` (`737e37de3d43af0f900a921d0a8160cd848422aa`, squash merge Phase 0). Ketiga PR induk masih terbuka saat baseline diverifikasi.

Phase 0 menemukan degradasi cart dan bootstrap saat histori meluas dari 1.000 ke 10.000 order. Phase 2A menurunkan biaya baca warm-cache. Phase 2A.1 mengurangi hydrasi startup dan biaya sebagian write, lalu melewati batas memori saat workload campuran tumbuh. Phase 2A.2 menurunkan peak cgroup pada workload inti 10.000 order dari 512 menjadi 243,4 MiB. Workload lebih luas pada 20.000 order mengalami OOM pada 512 MiB dan masih memiliki 22 operasi gagal atau terlewat pada 1 GiB. Satu perubahan timestamp pada fixture 20.000 order menghasilkan sekitar 17,1 MiB WAL. Soak tiga jam menghasilkan sekitar 90,8 GiB temp writes dan 5,4 GiB WAL. Format restore yang ada memiliki guard dekompresi 100 MiB. [Phase 0](./baseline.md) · [Phase 2A](./phase-2a.md) · [Phase 2A.1](./phase-2a1.md) · [Phase 2A.2](./phase-2a2.md) · [ADR Phase 2A.2](./adr-phase-2a2-jsonb-capacity.md)

## Audit komposisi produksi

Pada 12 Desember 2026 pukul 16.19 WITA, metadata Render menunjukkan satu instance Node di Singapore pada `0.5c-512mb`, Auto Deploy dari `main`, serta PostgreSQL 18 `0.1c-256mb` di Singapore dengan disk 1 GB. External ACL memiliki nol entri. Probe read-only yang hanya meminta timestamp dan versi server ditolak. Seluruh count, ukuran logis, ukuran tersimpan, kontribusi media, dan kesetaraan fixture dengan skala produksi berstatus **Unverified**. Perkiraan 20.000 transaksi usaha dalam 2,5 tahun digunakan sebagai konteks kapasitas.

## Peta penyimpanan dan dependensi

`app_state.data` pada baris `main` memuat domain berikut. Frekuensi bersifat kualitatif berdasarkan jalur panggilan. Satu write pada jalur Phase 2A.2 tetap mengambil lock baris tersebut. Proyeksi dapat mengurangi decoding dan transfer Node, sedangkan pencarian dan penulisan JSONB masih dilakukan PostgreSQL. [Store](../../lib/store.js) · [Proyeksi operasional](../../lib/operational-state.js) · [Writer dan revision](../../lib/data-revisions.js)

| Domain dan lokasi | Baca / tulis / pertumbuhan | Identitas, transaksi atomik, konsumen dan opsi |
| --- | --- | --- |
| `orders`, `orders[].items` | Sangat sering / sering / historis | `id`, `code`, `itemId`, `nextOrderNumber`, `customerId`. Checkout, edit, POS quote, Status Order, proyek, Nota, SPK, Print Helper, repeat order dan laporan. Simpan payload dan snapshot harga per order. Indeks invoice, pelanggan, waktu, dan kriteria kerja. |
| `orders[].payments`, `cashReceipts` | Sering / sering / historis | ID pembayaran, `requestId`, `transactionId`, `cashReceiptId`, order, customer dan ledger. Pembayaran, bukti penerimaan, refund, PO dan laporan. Kunci order, ledger terkait dan idempotency dalam commit yang sama. |
| `customers` dan relasi alias/merge | Sering / berkala / historis | `customerId` dan root kanonik. Pencarian, repeat order, riwayat, Deposit. Nama/WA lama pada nota harus tetap sesuai snapshot. Lookup histori mengikutsertakan ID alias. |
| `depositLedger`, `customerOperations` | Sering / berkala / historis | ID movement, saldo dan relasi alias, fingerprint serta hasil idempotency. Deposit, penggunaan, refund, pembatalan dan receipt terkait harus atomik. Baca berdasarkan root dan semua alias. |
| `orders[].cancellationRequests`, `cancellationRevision`, `goodsReturns`, `nextGoodsReturnNumber` | Sering saat kasus / berkala / historis | ID approval, order/item/source stock movement, refund, revisi dan jurnal. Koreksi dapat menyentuh order lama. Approval Center, return dan laporan profit. |
| `inventory`, `inventoryCycle`, `stockScanBarcodes`, `stockMovements` | Sangat sering / sering / saldo dan log | SKU, material, roll/unit, barcode, reserva, order/item, request dan movement IDs. Checkout, cutover produksi, stock scan/opname, retur, rekonsiliasi. Pertahankan reversal dan correction pada transaksi terkait. |
| `products`, `finishings`, `materials`, `machines`, `catalogOptions`, `productDisplayOrder`, `finishingDisplayOrder`, `homeCampaign`, `posBarcodeEnabled`, `pics` | Sangat sering / berkala / katalog aktif | IDs katalog/varian/finishing dan promosi. POS, master, stock, penjadwalan promo, assignment. Historis memakai snapshot invoice. `syncCatalog` membaca marker dan bisa membutuhkan data luas pada state legacy. |
| `orders[].timeline`, `activities`, `auditLogs` | Sering / sering / log | Timestamp WITA di tampilan, actor, order/item dan metadata. Proyek, audit, sinkronisasi, investigasi perubahan. Pertahankan identitas dan urutan; kebijakan retensi yang berlaku perlu dipetakan per writer. |
| `users`, `employees`, `payrolls`, `ownerPinPolicyVersion`, `ownerPinRecovery`, versi akses | Sangat sering untuk auth / berkala / terbatas | `userId`, session version, peran, PIC, hak akses dan data sensitif akun. Pemeriksaan actor sesudah lock, revocation, pembatasan laporan dan tanggung jawab karyawan. |
| `assets` dan file yang tertanam | Sesuai akses / jarang / berpotensi besar | `assets` berisi aset bisnis dan penyusutan. Data URL PO ada pada `orders[].payments[].poAttachment` dan thumbnail Home pada `homeCampaign.items[]`. Audit tiap jenis media per byte sebelum mengusulkan object storage. |
| Marker migrasi | Saat startup dan fallback / rilis / kecil | `startupNormalizationVersion`, `stockSchemaVersion`, `printStockVersion`, `lfRollWidthVersion`, `invoiceNumberVersion`/`invoiceNumberMigration`, `customerSchemaVersion`, `customerDirectoryVersion`/`customerDirectoryMigration`, `customerAccessVersion`, `orderHistoryAccessVersion`, `cancellationAccessVersion`, `cancellationAccessRepairVersion`, `goodsReturnAccessVersion`, `saleUnitPricingVersion`/`saleUnitPricingMigration`, `dtfMerchandiseVersion`, `dtfLongSleeveVersion`, `a3CategorySplitVersion`, `a3QuickPicksVersion`, `paperDisplayOrderVersion` dan `catalogVersion`. Nilai atau bentuk legacy dapat memicu pemindaian lengkap dan backup before-image. |

| Tabel lain | Konsumen dan batas transaksi |
| --- | --- |
| `app_data_revisions` | Generation, counter, principals dan batas waktu promo. Writer harus commit bersama data yang diubah. POS snapshot juga memeriksa identitas versi baris `app_state`. [Revision](../../lib/data-revisions.js) · [Cache POS](../../lib/pos-state.js) |
| `pos_security`, `pos_security_events` | Sesi dan rate limits, event keamanan, pemeriksaan principal dan pencabutan hak akses. [Security](../../lib/security-store.js) |
| `pos_product_barcodes` | Kode dan target/SKU unik, transaksi katalog, lookup POS serta snapshot backup. `posBarcodeRegistry` adalah bentuk legacy/arsip. [Registry](../../lib/pos-barcode-store.js) |
| `notification_push_devices`, `notification_push_outbox` | Subscription dan delivery untuk Approval Center. Pengiriman eksternal perlu mengikuti hasil commit yang berhasil. [Push](../../lib/notification-push.js) |
| `app_state_backups`, `pos_daily_backups` | Before-image migrasi dan snapshot harian dengan checksum. Restore menggunakan state dan barcode yang konsisten. [Backups](../../lib/backups.js) |

Pemisahan harus memenuhi lookup, koreksi, laporan, pembayaran dan pengembalian untuk order lama. Status `DIAMBIL` masih dapat memiliki PO, saldo tagihan, atau kewajiban terkait stok. Kriteria operasional perlu dipetakan terpisah dari aturan tampilan Project Management, POS dan permission. [Order History](../../lib/order-history-routes.js) · [Pembayaran dan Deposit](../../lib/customer-deposits.js) · [Pembatalan](../../lib/cancellation-requests.js) · [Retur](../../lib/goods-returns.js)

## Prototipe

Layout A memakai proyeksi POS, pencarian JSONB, pemilihan state di bawah lock, dan `writeOperationalChanges` dari Phase 2A.2. Layout B menyimpan `orders`, `cashReceipts`, `depositLedger`, `customerOperations`, `stockMovements`, `activities`, dan `auditLogs` secara terpisah pada row `perf_history.records`. Payload kanonik, identity asli, relasi, dan urutan tetap dapat direkonstruksi. Indeks mencakup nomor invoice, ID, interval waktu, customer dan predicate operasional. Revisi tetap atomik dengan perubahan. Jurnal keuangan dan saldo masih menggunakan batas lock bisnis yang dibutuhkan, sedangkan perubahan order nonstok bisa mengunci order terkait.

Entry point membatasi koneksi ke PostgreSQL loopback dengan role benchmark dan database yang dinamai oleh harness. Perintah berjalan pada database fana terpisah. API produksi dan startup tetap memakai `Store` dari #132. [Cara reproduksi](../../scripts/performance/history/README.md) · [ADR](../architecture/adr-operational-historical-separation.md) · [Proposal migrasi](../architecture/database-migration-proposal.md) · [Proposal backup](../architecture/backup-restore-scalability.md)

## Biaya dan kapasitas Render

Harga daftar dalam USD per bulan pada 12 Desember 2026. Workspace, bandwidth, pajak, backup tambahan dan volume disk adalah komponen terpisah. Kolom biaya berikut menggunakan satu aplikasi, satu database dan 1 GB disk. Angka bukan tagihan aktual. [Harga Render](https://render.com/pricing) · [Profil sumber daya Render](https://render.com/docs/compute-plans)

| Konfigurasi publik | Aplikasi | PostgreSQL | Disk PostgreSQL | Subtotal |
| --- | ---: | ---: | ---: | ---: |
| Profil saat ini, aplikasi 0,5 CPU/512 MB dan PG 0,1 CPU/256 MB | 7 | 6 | 0,30 | 13,30 |
| Aplikasi 1 CPU/2 GB, PG saat ini | 25 | 6 | 0,30 | 31,30 |
| Aplikasi saat ini, PG 0,5 CPU/1 GB | 7 | 19 | 0,30 | 26,30 |
| Aplikasi 1 CPU/2 GB, PG 0,5 CPU/1 GB | 25 | 19 | 0,30 | 44,30 |
| Aplikasi saat ini, PG 1 CPU/4 GB | 7 | 55 | 0,30 | 62,30 |

Model TCO A memiliki biaya perubahan kode dan downtime awal terendah, dengan paparan kenaikan resource dan batas backup saat histori bertambah. B membutuhkan kapasitas disk sementara untuk shadow, pengembangan routing dan rekonsiliasi, serta drill cutover. C menambah pemodelan skema, constraint, maintenance per domain, serta biaya pengujian dan migrasi. Biaya backup eksternal dan R2 opsional bergantung pada ukuran, frekuensi snapshot, retensi dan operasi baca/tulis. Proyeksi harga yang layak untuk 25.000, 50.000 dan 100.000 histori memerlukan bukti kapasitas pada workload aplikasi utuh dan komposisi yang representatif. [Harga Cloudflare R2](https://developers.cloudflare.com/r2/pricing/)
