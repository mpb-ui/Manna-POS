# Manna POS — Phase 2A.3

**Arah desain B. Produksi NO-GO.** Pemisahan order dan histori mengurangi biaya rewrite dan lock PostgreSQL. Prototipe menyelesaikan workload repository sampai 100.000 histori sintetis dan berhasil memulihkan arsip pada skala yang sama. Routing aplikasi, validasi skala live dan rollback dengan binary yang membaca split storage masih menjadi gate sebelum pengajuan perubahan produksi. [Ringkasan untuk Owner](./phase-2a3-owner.md)

## Baseline dan batas studi

Phase 2A.3 mengevaluasi bagaimana histori memengaruhi biaya transaksi PostgreSQL. Studi ini menggunakan database sintetis dan entry point eksperimen yang terpisah dari aplikasi. [PR #132](https://github.com/mpb-ui/Manna-POS/pull/132) terbuka pada `11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd`, sama dengan commit acuan. Rantai induknya adalah [PR #131](https://github.com/mpb-ui/Manna-POS/pull/131) (`3a5432f8e89abc3f5f576a16adbf955491a87b81`), [PR #130](https://github.com/mpb-ui/Manna-POS/pull/130) (`fce62571e8f1de1e604853a3d23bdacaca5f192b`), dan `main` (`737e37de3d43af0f900a921d0a8160cd848422aa`, squash merge Phase 0). Ketiga PR induk masih terbuka saat baseline diverifikasi.

Phase 0 menemukan degradasi cart dan bootstrap saat histori meluas dari 1.000 ke 10.000 order. Phase 2A menurunkan biaya baca warm-cache. Phase 2A.1 mengurangi hydrasi startup dan biaya sebagian write, lalu melewati batas memori saat workload campuran tumbuh. Phase 2A.2 menurunkan peak cgroup pada workload inti 10.000 order dari 512 menjadi 243,4 MiB. Workload lebih luas pada 20.000 order mengalami OOM pada 512 MiB dan masih memiliki 22 operasi gagal atau terlewat pada 1 GiB. Satu perubahan timestamp pada fixture 20.000 order menghasilkan sekitar 17,1 MiB WAL. Soak tiga jam menghasilkan sekitar 90,8 GiB temp writes dan 5,4 GiB WAL. Format restore yang ada memiliki guard dekompresi 100 MiB. [Phase 0](./baseline.md) · [Phase 2A](./phase-2a.md) · [Phase 2A.1](./phase-2a1.md) · [Phase 2A.2](./phase-2a2.md) · [ADR Phase 2A.2](./adr-phase-2a2-jsonb-capacity.md)

## Audit komposisi produksi

Pada 12 Desember 2026 pukul 16.19 WITA, metadata Render menunjukkan satu instance Node di Singapore pada `0.5c-512mb`, Auto Deploy dari `main`, serta PostgreSQL 18 `0.1c-256mb` di Singapore dengan disk 1 GB. Deployment live yang dikonfirmasi adalah `737e37de3d43af0f900a921d0a8160cd848422aa`. External ACL memiliki nol entri. Probe read-only yang hanya meminta timestamp dan versi server ditolak. Seluruh count, ukuran logis, ukuran tersimpan, kontribusi media, dan kesetaraan fixture dengan skala produksi berstatus **Unverified**. Perkiraan 20.000 transaksi usaha dalam 2,5 tahun digunakan sebagai konteks kapasitas.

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

## Metode dan hasil benchmark

Seed `90127`, PostgreSQL 18.7 dan Node.js 26.15.0. Kedua layout menerima urutan, input, seed, batas empat koneksi dan window yang sama. Jadwal 70 detik membuka 437 slot dengan interval 160 ms dan plafon sekitar 6,26 operasi/detik. PostgreSQL memakai cluster baru per layout. Profil utama memakai worker 512 MiB/0,5 vCPU tanpa swap serta PostgreSQL 4 GiB/1 vCPU dengan `work_mem=4MB` dan `shared_buffers=128MB`. Pemfilteran dan pembuatan payload mengukur jalur repository. Nilainya berstatus **Not Comparable** terhadap latency HTTP end-to-end Phase 0 sampai 2A.2. B memuat fixture langsung dalam batch. Rehearsal memakai konversi JSONB nyata. [Matrix `dca1efc`](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093) · [Pengulangan dengan recovery driver `22c7fae`](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611238)

Ambang p95 adalah 20 sampel berhasil dan p99 100 sampel berhasil per operasi. Angka keberhasilan keseluruhan menghitung slot terlewat. Peak dan late median di bawah adalah cgroup worker setelah seed dan migrasi berada di luar window. Peak PostgreSQL mencakup seed, workload dan pengumpulan profil. Kegagalan bootstrap atau fixture dapat menghentikan pengukuran sebelum statistik per operasi tersedia.

Checkout model menghitung basket dan menyimpan snapshot. Edit record mengubah catatan, sementara pengukuran item mengubah deadline tanpa transisi stok. Payment dan pemakaian atau refund Deposit memakai helper bisnis dengan nominal Rp1 pada satu pelanggan uji agar outstanding masih tersedia sepanjang window. Stok bertambah satu unit per slot mutasi. Fixture historis memuat nominal, item dan metode pembayaran yang bervariasi. Coverage operasi repository ini membantu mengisolasi biaya storage. Pengukuran transaksi utuh memerlukan HTTP, sesi, aturan status, pembatalan, retur, stok produksi dan laporan lengkap dalam workload yang sama.

| Histori awal | A sukses / gagal / terlewat dan hasil | B sukses / gagal / terlewat dan hasil | B peak / late worker MiB | B peak PostgreSQL MiB |
| ---: | --- | --- | ---: | ---: |
| 1.000 | 437 / 0 / 0 Passed | 437 / 0 / 0 Passed | 63 / 59 | 147 |
| 5.000 | 146 / 0 / 291 Failed | 437 / 0 / 0 Passed | 61 / 57 | 206 |
| 10.000 | 72 / 0 / 365 Failed | 437 / 0 / 0 Passed | 64 / 59 | 257 |
| 10.000 urutan B lalu A | 75 / 0 / 362 Failed | 437 / 0 / 0 Passed | 64 / 58 | 277 |
| 20.000 | 46 / 8 / 383 Failed, OOM PostgreSQL | 437 / 0 / 0 Passed | 67 / 59 | 449 |
| 25.000 | 43 / 15 / 379 Failed, OOM PostgreSQL | 437 / 0 / 0 Passed | 69 / 63 | 463 |
| 50.000 | Failed, OOM PostgreSQL sebelum statistik lengkap | 437 / 0 / 0 Passed | 84 / 75 | 718 |
| 100.000 | Incomplete, fixture ditolak PostgreSQL dengan `54000` | 437 / 0 / 0 Passed | 119 / 102 | 1.221 |
| 250.000 eksplorasi | Incomplete, generator monolitik dibatasi 100.000 | 436 / 0 / 1 Failed | 216 / 154 | 2.776 |

Pada 100.000, PostgreSQL melaporkan bahwa total ukuran elemen array `orders` melewati 268.435.455 byte pada percobaan memuat dokumen. Ini merupakan batas representasi untuk bentuk data yang diuji. Tambahan RAM aplikasi tidak membuat dokumen itu dapat dimuat. Pada 250.000, B melewatkan satu bootstrap ketika empat slot masih in-flight. p95 board sekitar 1.000 ms, peak PostgreSQL 2.776 MiB, temp writes sekitar 1,72 GiB, dan error rate termasuk missed 0,23%. Ukuran database sintetis B setelah workload sekitar 884 MiB. [Rincian 100.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987492) · [Rincian 250.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987406)

Pengulangan pada `22c7fae` menghasilkan 437/437 pada B untuk 10.000, 50.000 dan 100.000. Pada 250.000, satu pengulangan lulus 437/437 sesudah percobaan awal 436/437. Status kapasitas 250.000 tetap eksploratif. PostgreSQL 256 MiB/0,1 CPU pada 10.000 memberi 435/437 di pengulangan, dengan p95 bootstrap 471,1 ms. Hasil ini menunjukkan risiko margin database walaupun percobaan pertama selesai. [Pengulangan 250.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611238/job/150569545338) · [Pengulangan PostgreSQL 256 MiB](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611238/job/150569545317)

| Operasi p95 repository, ms | 1.000 A | 1.000 B | 10.000 B | 100.000 B |
| --- | ---: | ---: | ---: | ---: |
| Quote saat mixed | 53,1 | 34,5 | 26,7 | 88,2 |
| Bootstrap POS | 44,7 | 35,3 | 33,1 | 28,2 |
| Create dan simpan snapshot | 246,9 | 25,7 | 23,5 | 39,1 |
| Edit record | 284,5 | 3,9 | 3,2 | 3,2 |
| Payment | 381,5 | 10,4 | 13,3 | 129,7 |
| Mutasi stok | 131,5 | 14,6 | 16,5 | 33,4 |
| PIC | 228,0 | 4,6 | 3,6 | 3,6 |
| Perubahan deadline item | 277,0 | 3,6 | 3,2 | 3,0 |
| Project board | 20,0 | 11,5 | 27,8 | 203,3 |

Pada 1.000, dengan 437 operasi selesai pada setiap layout, WAL turun dari 200,1 ke 4,4 MiB dan temp writes turun dari 2.197 MiB ke nol. Waktu p95 pengambilan lock payment, termasuk round trip ke database, turun dari 124,7 ms ke 1,0 ms. Pencarian invoice pada 10.000 menjalankan sequential JSON array scan sekitar 101 ms pada A dan index scan sekitar 0,016 ms pada B dalam sampel `EXPLAIN ANALYZE` terpisah. Pada window yang sama A hanya menyelesaikan 72 slot dengan error rate 83,52% termasuk missed, sedangkan B menyelesaikan 437. Total WAL window gagal A harus dibaca bersama jumlah slot tersebut. [Pair 1.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987301) · [Plan dan trace 10.000 A](./evidence/phase-2a3/raw-10000-a.json) · [Plan dan trace 10.000 B](./evidence/phase-2a3/raw-10000-b.json)

Pada fixture 20.000, `EXPLAIN (ANALYZE, BUFFERS, WAL)` dalam transaksi yang di-rollback mengubah satu timestamp order. A memerlukan 1.533,157 ms, 17.957.211 byte WAL dan 8.357 blok temp yang ditulis. B memerlukan 0,259 ms, 2.467 byte WAL dan nol blok temp. Profil tersebut mengisolasi rewrite SQL dari API, pricing dan autentikasi. Rehearsal migrasi B pada fixture yang sama menyalin 59.738 row dalam 117 batch. Capture stage memerlukan 1,53 detik, backfill 2,77 detik, dan cutover sintetis 0,76 detik. Ukuran database sebelum cutover sekitar 163 MiB. Angka ini belum memasukkan drain writer, penerapan delta atau smoke aplikasi. [Log profil dan rehearsal 20.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48955165546/job/150571374350) · [Execution plan](./evidence/phase-2a3/write-profile-20000.json)

Pertumbuhan p95 10.000 → 100.000 pada B tetap di bawah 2× untuk bootstrap, create, edit, PIC dan perubahan deadline. Quote naik 3,30×, payment 9,74×, board 7,30× dan stock 2,02×. Payment masih memuat bagian pelanggan bersama dan menelusuri root/alias. Query board tetap mengikuti kegiatan aktif dan approval, yang bertambah pada fixture. Pada 10.000, konfigurasi 64/200/600 job memberi bootstrap p95 33,1/48,1/79,5 ms dan peak worker 64/59/85 MiB. Jumlah yang diberi label operasional berdasarkan dependency pada fixture 64 job naik dari 1.047 pada 10.000 menjadi 9.852 pada 100.000 karena histori PO, pembayaran belum lunas, atau status terkait. Pengukuran tersebut memisahkan jumlah job awal dan menunjukkan sisa pengaruh komposisi histori. [Trace 100.000](./evidence/phase-2a3/raw-100000-b.json) · [Trace 250.000](./evidence/phase-2a3/raw-250000-b.json)

Pada fixture 100.000, ukuran JSON ringkas sekitar 319,8 MiB. Bagian `orders` sekitar 270 MiB, `stockMovements` 29 MiB, `auditLogs` 18,2 MiB dan `customers` 2,2 MiB. Ini adalah ukuran logis fixture sintetis. Ukuran database B sekitar 365,6 MiB mencakup tabel, indeks, TOAST serta overhead PostgreSQL. Keduanya berbeda metrik. Fixture meliputi PO dan promo dengan media sintetis yang terbatas. Kontribusi lampiran nyata serta potensi penghematan R2 masih **Unverified**.

Pada 100.000, peak worker 119 MiB menyisakan sekitar 393 MiB dari limit 512 MiB. Late median worker 102 MiB dan peak PostgreSQL 1.221 MiB. Headroom ini berlaku pada worker dan window tersebut. Perbedaan jadwal serta kerja HTTP perlu dipertimbangkan ketika membandingkannya dengan Phase 2A.2. [Agregat lengkap](./evidence/phase-2a3/aggregate.json)

## Cache, revisi, dan batas dependensi

B menggunakan `PosSnapshotCache` Phase 2A.2 dengan satu snapshot dan satu fill aktif per view. Pada window 100.000 tercatat 104 pembacaan melalui cache dan 76 fill. Selisihnya mencakup reuse dan permintaan yang berbagi fill. Versi snapshot masih memadukan identitas row, timestamp dan metadata revisi. Write order dapat memicu refresh quote meskipun perubahan hanya pada PIC. Lookup histori bersifat baca dan tidak menambah counter. [Implementasi cache](../../lib/pos-state.js) · [Bukti 100.000](./evidence/phase-2a3/raw-100000-b.json)

| View atau mutasi | Dependensi untuk desain lanjutan |
| --- | --- |
| Session Users dan permissions | Status akun, session version, active/deleted, effective permissions dan principal lintas instance. Cek sebelum operasi dan sesudah menunggu lock yang mengubah hak mutasi. |
| Katalog, cart dan bootstrap | Katalog, varian, finishing, konversi stok, reservation, order yang diedit, dan promosi yang berganti berdasarkan waktu. Version check harus sesuai snapshot yang digunakan kalkulasi. |
| Inventory dan Project Management | Saldo, mutasi, reservasi, PIC, status, approval, role visibility dan event sesudah commit. Koneksi SSE yang pulih memerlukan full board yang konsisten. |
| Orders, customer dan payment | `customerId` dan alias, customer operation, ledger, receipt, outstanding, report date dan invoice history. Harga dan status pembayaran lama mengikuti snapshot historis. |

Sebelum memperkenalkan token yang lebih sempit, petakan seluruh writer dari route sampai SQL dan uji pola admin mengubah harga atau promo saat kasir aktif. Revision ledger dan stock tetap perlu dipublikasikan sesudah commit bersama perubahan transaksi. [Revision writer](../../lib/data-revisions.js) · [Project events](../../lib/project-events.js)

## Sensitivitas resource

Pada 10.000, seluruh profil aplikasi menyelesaikan 437 operasi pada B dengan PostgreSQL 4 GiB/1 CPU. Layout A tetap melewatkan slot pada semua profil. Pengaturan CPU/RAM aplikasi sendiri mempunyai pengaruh lebih kecil daripada perubahan layout pada workload eksperimen. [Matrix resource](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093)

| Profil aplikasi | RAM / CPU | B peak worker MiB | Quote warm p95 ms | Quote mixed p95 ms | A slot berhasil |
| --- | --- | ---: | ---: | ---: | ---: |
| A | 512 MiB / 0,5 | 64,0 | 64,3 | 26,7 | 72 |
| B | 1 GiB / 0,5 | 71,2 | 58,4 | 24,7 | 103 |
| C | 1 GiB / 1 | 71,0 | 8,9 | 25,3 | 98 |
| D | 2 GiB / 1 | 92,6 | 6,6 | 26,7 | 77 |
| E | 2 GiB / 2 | 95,6 | 6,9 | 23,1 | 86 |
| F | 4 GiB / 2 | Not Measured | Not Measured | Not Measured | Not Measured |

| PostgreSQL, worker A pada 10.000 | A hasil | B hasil | B peak PostgreSQL MiB | B quote / bootstrap mixed p95 ms |
| --- | --- | --- | ---: | ---: |
| 4 GiB / 1 CPU | Failed 72/437 | Passed 437/437 | 257 | 26,7 / 33,1 |
| 1 GiB / 0,5 CPU | Failed, OOM | Passed 437/437 | 263 | 34,6 / 42,1 |
| 256 MiB / 0,1 CPU | Incomplete, OOM saat fixture | 437/437 awal, 435/437 pengulangan | 239 pada percobaan awal | 237,4 / 294,9 awal, 246,8 / 471,1 pengulangan |

Profil PostgreSQL 256 MiB meninggalkan sekitar 17 MiB margin, dengan tail latency lebih tinggi. Setting server, I/O, cache, jaringan, backup aktif, dan skala live masih belum terverifikasi. Mengganti paket aplikasi saja mungkin memberi headroom bagi runtime lama, sedangkan limit JSONB, lock dan ditumpuknya biaya di PostgreSQL tetap memerlukan desain penyimpanan. Paket PG yang tepat memerlukan pengujian end-to-end dengan profil target. [PostgreSQL 1 GiB](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987361) · [PostgreSQL 256 MiB](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987478)

## Hubungan dengan benchmark sebelumnya

| Pengukuran 10.000 histori | Phase 0 | Phase 2A | Phase 2A.1 | Phase 2A.2 | Phase 2A.3 |
| --- | ---: | ---: | ---: | ---: | --- |
| Cart HTTP p50 ms pada baseline masing-masing | 615,2 | 7,1 warm | 5,49 warm | 5,09 warm | Not Comparable, repository |
| POS HTTP p50 ms pada baseline masing-masing | 927,5 | 19,2 warm | 14,67 warm | 14,65 warm | Not Comparable, repository |
| Startup layanan dan peak | Not Comparable | Not Comparable | 13,2 s dalam pair 2A.2 | 12,3 s / 217,1 MiB | Not Measured, boot worker dan first bootstrap dicatat terpisah |
| Mixed app peak / late MiB | Not Comparable | Not Comparable | 512,0 / 312,2 | 243,4 / 166,4 | Not Comparable, B peak 64,0 / 58,8 |
| Mixed throughput dan error | Not Comparable | Not Comparable | 174 sukses, 0 gagal pada pengulangan inti | 0,967 operasi/detik, 0 error pada inti | Not Comparable, B 6,26 operasi/detik, 0 error pada repo |
| Master Data dan transaksi, payment/stock/PIC/status | Not Measured | Not Comparable | Lihat jalur tulis Phase 2A.1 | Lihat p95 HTTP dan Master Data terisolasi Phase 2A.2 | Model write dan pembacaan repo, bootstrap Master diuji pada parity setelah restore |

Sumber historis dan definisi workload tersedia pada laporan tiap fase. [Phase 0](./baseline.md) · [Phase 2A](./phase-2a.md) · [Phase 2A.1](./phase-2a1.md) · [Phase 2A.2](./phase-2a2.md)

## Correctness, backup dan rollback

Pada rehearsal 1.000 histori, backfill dengan checkpoint kembali melanjutkan setelah transaksi batch dibatalkan. Cutover menolak shadow yang sudah stale. Perbandingan seluruh payload kanonik dan tujuh operasi baca A/B lulus. Dua koneksi independen membuat nomor invoice unik dan mengulang request pembayaran yang sama tanpa duplikasi. Injeksi rollback sebelum commit dan terminasi koneksi PostgreSQL tidak meninggalkan payment parsial. Deposit, refund, receipt, stok, PIC dan referensi invoice direkonsiliasi. Rekonstruksi `app_state` mempertahankan dua order baru dan transaksi setelah cutover. Rollback mengunci layout sebelum mengganti state sehingga writer split lama tertahan.

Setelah restore dan kembali ke format lama, 12 kontrak HTTP dibandingkan dengan runtime lama sebelum migrasi. Hasilnya sama untuk bootstrap POS/Master, quote, Status Order, invoice detail, riwayat/receipt pembayaran, customer, laporan, Project Management, konfigurasi Print Helper dan penolakan akses quote bagi role Print. Projection Nota, Tanda Terima dan SPK identik pada sampel. Hash bootstrap mengecualikan timestamp login baru. Hash Project Management mengecualikan timestamp login dan epoch proses yang baru. Isi bisnis, pengenal, angka dan counter revisi tetap dibandingkan. [Log rehearsal](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987012)

Mekanisme v2 sintetis menangkap core, barcode, revisi dan record dalam satu snapshot. Pengujian kecil lulus untuk v1 → split, v2 → split, part hilang, ciphertext rusak, manifest/checksum berubah, backup terputus, restore terputus serta rollback setelah write baru. Restore skala lebih besar memverifikasi arsip, count dan hubungan antardomain pada PostgreSQL terisolasi dengan worker 512 MiB dan PostgreSQL 4 GiB/1 CPU. Waktu restore mencakup database staging dan pemeriksaan referensi.

| Histori | Backup v2, detik | Ukuran arsip MiB | Restore, detik | Row tersimpan kembali | Peak cgroup gabungan MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 25.000 | 5,5 | 6,0 | 7,5 | 74.645 | 70,3 |
| 50.000 | 8,6 | 11,9 | 11,7 | 149.173 | 93,6 |
| 100.000 | 22,6 | 23,7 | 23,7 | 298.230 | 124,9 |

Peak mencakup workload pendek, backup dan restore. Gate RTO produksi membutuhkan ukuran media, storage, kapasitas DB dan rekonsiliasi penuh pada data representatif. Rollback ke aplikasi lama melalui dokumen tunggal telah diuji pada 1.000 dan masih dibatasi format JSONB lama. Pada 100.000, rollback langsung ke dokumen tunggal tidak layak untuk bentuk fixture yang ditolak oleh PostgreSQL. Diperlukan binary cadangan yang memahami schema split dan rehearsal sebelum cutover. [Backup dan restore](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611335) · [Proposal recovery](../architecture/backup-restore-scalability.md)

## Soak dan cakupan pengujian

Progressive soak menanam 10.000 histori, menjalankan satu slot per detik pada profil worker 512 MiB/0,5 CPU, menangkap backup saat window berjalan, membandingkan count/nominal ledger dan receipt serta referensi, lalu memulihkan backup. Setiap durasi dijalankan secara kontinu dan terpisah. Soak satu shift 10 jam berstatus **Incomplete** karena batas job GitHub-hosted adalah enam jam dan belum tersedia runner lain yang diotorisasi. [Run soak](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611335) · [Batas GitHub Actions](https://docs.github.com/en/actions/reference/limits)


| Durasi kontinu | Operasi berhasil / gagal / terlewat | Peak / late median worker MiB | Headroom peak MiB | Quote / bootstrap / payment p95 ms | Backup / restore |
| --- | ---: | ---: | ---: | ---: | --- |
| 15 menit | 900 / 0 / 0 | 68,8 / 61,8 | 443,2 | 26,5 / 32,2 / 14,1 | Lulus / lulus |
| 1 jam | 3.600 / 0 / 0 | 92,4 / 77,7 | 419,6 | 25,2 / 43,4 / 16,9 | Lulus / lulus |
| 3 jam | 10.800 / 0 / 0 | 116,8 / 93,2 | 395,2 | 24,9 / 99,4 / 27,9 | Lulus / lulus |

Ketiga window mencapai sekitar satu operasi per detik dengan 0% error, tanpa OOM atau restart teramati. Uji tiga jam merekonsiliasi 636 order baru, masing-masing 635 pembayaran, pemakaian Deposit, refund dan mutasi stok, serta 1.270 cash receipt baru. Backup di tengah window memerlukan 1,81 detik dan restore ke database baru 2,18 detik. PostgreSQL 4 GiB/1 CPU mencapai peak gabungan sekitar 403,7 MiB pada keseluruhan job. Pada window tiga jam, WAL sekitar 310,3 MiB dan temp writes nol. Persentil p99 quote, bootstrap dan payment masing-masing 25,8, 102,5 dan 29,3 ms.

Median cgroup per menit pada window tiga jam naik dari 56,3 MiB pada menit 1–15 menjadi 95,6 MiB pada menit 150–179. Median heap meningkat dari 13,5 menjadi 20,3 MiB, dengan jumlah order yang bertambah selama pengujian. Headroom memenuhi target pada window ini. Untuk menilai retensi jangka panjang, diperlukan pengujian satu shift dengan backlog aktif terkontrol dan workload aplikasi utuh. Profil ini memakai PostgreSQL yang lebih besar daripada produksi. [Log soak](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611335/job/150569545469) · [Ringkasan dan trace per menit](./evidence/phase-2a3/soak-summary.json)

| Pemeriksaan | Status dan bukti |
| --- | --- |
| Node/PostgreSQL dan dependency audit | 590 lulus, 0 gagal, 57 skip pada job default. Audit dependency 0 vulnerability. Pada `db8c996`, satu percobaan membatalkan tes `product-pricing-api` dengan promise pending saat event loop habis. Pengulangan head yang sama lulus. [Matrix CI](https://github.com/mpb-ui/Manna-POS/actions/runs/48954128381) · [Pengulangan CI](https://github.com/mpb-ui/Manna-POS/actions/runs/48956433130) |
| Windows Chromium dan macOS WebKit | Kedua job lulus pada commit matrix dan commit pengujian `db8c996`. [Browser pada `db8c996`](https://github.com/mpb-ui/Manna-POS/actions/runs/48956430254) |
| PostgreSQL opt-in | 10 lulus, 0 gagal, 0 skip, termasuk skenario approval/cancellation identity dan push-outbox yang dilewati job default. [Actions](https://github.com/mpb-ui/Manna-POS/actions/runs/48956430249/job/150575406701) |
| Linux Chromium opt-in | 35 lulus, 3 gagal berdasarkan TAP, 0 skip. Dua subtest print gagal dan induknya gagal. Kegagalan yang sama muncul pada checkout Phase 2A.2 persis. Uji parity laporan keuangan, CSV dan isi print lulus. [Kandidat dan reproduksi baseline](https://github.com/mpb-ui/Manna-POS/actions/runs/48956430249/job/150575406391) |
| Rehearsal migrasi/parity/recovery | 3 lulus, 0 gagal, 0 skip pada commit matrix dan recovery. [Actions](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987012) |
| Injeksi kegagalan dan replay write | 2 lulus, 0 gagal, 0 skip. Uji lock timeout dan write ke order independen, duplicate record, transisi historis gagal, proses dihentikan sebelum/sesudah commit, restart PostgreSQL dan reconciliation tiga pembayaran. Acknowledgment yang hilang disimulasikan di batas client sesudah commit. Replay A/B membandingkan nominal, relasi, saldo, invoice, stok dan revision delta. [Actions](https://github.com/mpb-ui/Manna-POS/actions/runs/48956430242/job/150575406648) |
| Runtime split end-to-end | Incomplete. Prototype repository belum menjadi routing aplikasi. Coverage termasuk rekonsiliasi data, model transaksi dan perbandingan runtime lama setelah restore. |

Kegagalan print muncul setelah permintaan SPK saat fallback browser. Modal Print Helper menghalangi klik order yang dibatalkan pada subtest berikutnya. Reproduksi pada commit Phase 2A.2 memastikan masalah ada di baseline. Jalur perangkat Windows dan driver native memerlukan pengujian terpisah.

Pada head dokumentasi `7914f1c`, Windows Chromium mencatat 23 lulus dan 1 skip, macOS WebKit 21 lulus dan 1 skip, serta Node/PostgreSQL 590 lulus dan 57 skip. Kedua browser melewati tes perbandingan laporan yang memerlukan checkout baseline khusus. Tes tersebut dijalankan dan lulus pada job Linux opt-in. [CI Node/PostgreSQL](https://github.com/mpb-ui/Manna-POS/actions/runs/48961035934) · [Browser](https://github.com/mpb-ui/Manna-POS/actions/runs/48961031443)

Lihat [daftar 57 skip dan indeks artefak](./evidence/phase-2a3/README.md) untuk membedakan tes yang memerlukan browser dan PostgreSQL opt-in.

## Biaya dan kapasitas Render

Harga daftar dalam USD per bulan pada 12 Desember 2026. Tagihan aktual juga bergantung pada workspace, bandwidth, pajak, backup tambahan dan volume disk. Kolom biaya berikut menggunakan satu aplikasi, satu database dan 1 GB disk. [Harga Render](https://render.com/pricing) · [Profil sumber daya Render](https://render.com/docs/compute-plans)

| Konfigurasi publik | Aplikasi | PostgreSQL | Disk PostgreSQL | Subtotal |
| --- | ---: | ---: | ---: | ---: |
| Profil saat ini, aplikasi 0,5 CPU/512 MB dan PG 0,1 CPU/256 MB | 7 | 6 | 0,30 | 13,30 |
| Aplikasi 1 CPU/2 GB, PG saat ini | 25 | 6 | 0,30 | 31,30 |
| Aplikasi saat ini, PG 0,5 CPU/1 GB | 7 | 19 | 0,30 | 26,30 |
| Aplikasi 1 CPU/2 GB, PG 0,5 CPU/1 GB | 25 | 19 | 0,30 | 44,30 |
| Aplikasi saat ini, PG 1 CPU/4 GB | 7 | 55 | 0,30 | 62,30 |

Model TCO A memiliki biaya perubahan kode dan downtime awal terendah, dengan paparan kenaikan resource dan batas backup saat histori bertambah. B membutuhkan kapasitas disk sementara untuk shadow, pengembangan routing dan rekonsiliasi, serta drill cutover. C menambah pemodelan skema, constraint, maintenance per domain, serta biaya pengujian dan migrasi. Biaya backup eksternal dan R2 opsional bergantung pada ukuran, frekuensi snapshot, retensi dan operasi baca/tulis. Proyeksi harga yang layak untuk 25.000, 50.000 dan 100.000 histori memerlukan bukti kapasitas pada workload aplikasi utuh dan komposisi yang representatif. [Harga Cloudflare R2](https://developers.cloudflare.com/r2/pricing/)
