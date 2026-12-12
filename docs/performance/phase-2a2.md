# Manna POS — Phase 2A.2

PR [#132](https://github.com/mpb-ui/Manna-POS/pull/132) bertumpuk pada `perf/phase-2a1-startup-write-memory` di `3a5432f8e89abc3f5f576a16adbf955491a87b81`. PR #131 dan #130 masih terbuka ketika cabang dibuat. `main` pada `737e37de3d43af0f900a921d0a8160cd848422aa` identik dengan basis yang diverifikasi. Seluruh aktivitas tulis dan load test menggunakan fixture sintetis terisolasi.

## 1. Executive Summary

**NO-GO untuk deployment produksi.** Pada 10.000 order historis sintetis, workload inti menyelesaikan 174 operasi dengan peak cgroup aplikasi 243,4 MiB, dibanding 512,0 MiB pada pengulangan Phase 2A.1. Workload diperluas menyelesaikan 435 operasi, tetapi peak 448,6 MiB dan sejumlah p95 tulis melewati target. Pada 20.000, workload inti selesai satu kali setelah proyeksi board. Workload diperluas mengalami OOM pada 512 MiB dan melewatkan slot transaksi pada 1 GiB. Pada 5.000 order, soak satu jam dan tiga jam menyelesaikan 2.248 dan 6.736 operasi tanpa error. Peak soak tiga jam 412,4 MiB melewati ambang 409,6 MiB dan p95 payment, PIC serta status item masih melewati target.

## 2. Baseline Findings

| Histori | Phase 2A.1 historis | Peak cgroup | Bukti operasional |
| ---: | --- | ---: | --- |
| 1.000 | Success | 221,7 MiB | Workload inti selesai |
| 5.000 | Success | 394,4 MiB | Workload inti selesai |
| 5.000 | Soak 15 menit Success | 407,5 MiB | 854 sukses, nol error |
| 10.000 | Failed | 504,1 MiB | Satu slot create terlewat |
| 20.000 | Failed | 512,0 MiB | OOM ketika mixed workload |
| 25.000 | Failed | 502,6 MiB | OOM saat setup Master Data |
| 50.000 | Failed | 481,8 MiB | OOM saat startup |
| 100.000 | Not Measured | — | Tahap sebelumnya gagal |

Angka p50 historis pada workload gagal menggambarkan permintaan yang sempat berhasil. Peak sebelum OOM merupakan high-water mark yang berhasil disampel. Pengulangan terkontrol 10.000 berhasil pada Phase 2A.1 dan menyentuh limit 512 MiB. Perhitungan kapasitas menggunakan peak, error, cakupan workload, dan konsistensi bersama. [Laporan Phase 2A.1](./phase-2a1.md) · [Pengulangan baseline A–E](https://github.com/mpb-ui/Manna-POS/actions/runs/48810821636)

## 3. Production Aggregate Audit

Read-only metadata Render memverifikasi layanan `manna-pos`, Singapore, satu instance, 512 MiB dan 0,5 vCPU, Node v26.15.0, serta Auto Deploy untuk `main`. Commit live yang terlihat `737e37de3d43af0f900a921d0a8160cd848422aa`. PostgreSQL 18 berada pada batas terpisah yang dilaporkan 256 MiB dan 0,1 vCPU. Benchmark membatasi kontainer aplikasi. PostgreSQL runner menggunakan service terpisah dan memiliki karakteristik CPU, memori dan I/O sendiri. [Deploy produksi](https://dashboard.render.com/web/srv-dbcnj6mi0phs73fe1rpg/deploys)

| Agregat | Hasil |
| --- | --- |
| Total, aktif dan selesai | Tidak tersedia |
| Produk, inventory dan pelanggan | Tidak tersedia |
| Mutasi stok, aktivitas dan audit | Tidak tersedia |
| Ukuran logis JSON dan ukuran tersimpan PostgreSQL | Tidak tersedia |
| Percobaan audit | 11 Desember 2026, 23.02.54 WITA |
| Akses | Render menolak satu probe ukuran read-only karena ACL eksternal kosong |
| Validasi production-equivalent | Incomplete |

Probe hanya meminta timestamp dan `pg_column_size(data)`. Tidak ada baris produksi yang dikembalikan. Seluruh angka berikut berasal dari data sintetis. Estimasi bisnis sekitar 20.000 transaksi selama 2,5 tahun membantu menentukan skala eksplorasi.

## 4. Storage Composition

| Fixture histori | Order tersimpan termasuk aktif | JSON logis PostgreSQL | Nilai JSONB tersimpan | Sumber ukuran |
| ---: | ---: | ---: | ---: | --- |
| 5.000 | 5.064 | 17,85 MiB | 3,96 MiB | Orders 14,77 MiB, stok 1,54 MiB, audit 0,97 MiB |
| 10.000 | 10.064 | 35,09 MiB | 7,79 MiB | Orders 29,39 MiB, stok 3,09 MiB, audit 1,94 MiB |
| 20.000 | 20.064 | 69,69 MiB | 15,65 MiB | Orders 58,68 MiB, stok 6,21 MiB, audit 3,88 MiB |

Ukuran logis berasal dari `octet_length(data::text)`. Ukuran nilai tersimpan berasal dari `pg_column_size(data)` dan berbeda dari total relasi/TOAST, indeks, serta WAL. Pada 10.000, orders menyumbang sekitar 84% ukuran logis. Produk, pelanggan, inventory, aktivitas, penerimaan, ledger dan konfigurasi dicatat sebagai byte per section di artefak. Fixtures inti memiliki aktivitas dan ledger kosong pada seed serta tanpa representasi ukuran lampiran PO atau gambar promo produksi. Kode menyimpan gambar WebP sebagai Data URL di produk promosi beranda dan lampiran PO pada order. Kontribusi embedded Base64 produksi berstatus Incomplete. R2 dapat mengurangi beban bila aset terbukti dominan, sementara lock dan rewrite histori tetap harus ditangani. [Sumber artefak komposisi](https://github.com/mpb-ui/Manna-POS/actions/runs/48813770144)

## 5. Root Cause Analysis

Jalur umum meminta dokumen `app_state` di bawah lock, membuka JSONB, menormalisasi katalog dan seluruh order, membentuk before-image, membandingkan section, menulis patch, lalu menyiarkan perubahan Project Management. Mutasi pada model ini berbagi satu row lock. Proyeksi mengurangi banyak data yang masuk dan ditahan Node.js. PostgreSQL tetap membaca histori saat mencari record dan membuat ulang nilai JSONB ketika satu order berubah. Pada 20.000, waktu hydrate/pembandingan sekitar milidetik dalam sampel sukses, sedangkan waktu baca terkunci, antrean dan penulisan mencapai beberapa detik.

Chromium Windows mengulang kegagalan pada head #131, sementara tiga percobaan Phase 2A dan tiga di `main` lulus. Pada head #131 satu percobaan mengakhiri input dengan enam dari dua belas digit. Trace menunjukkan listener pencarian memanggil `focus()` dari notifikasi `close` dialog yang terlambat. Reproduksi deterministik mengirim notifikasi setelah enam digit, gagal pada #131, lalu lulus sesudah guard fokus. Test mempertahankan assertion lengkap, menguji fokus dan mengetik cepat, serta memakai clipboard Chromium. [Reproduksi tiga commit](https://github.com/mpb-ui/Manna-POS/actions/runs/48809491239) · [Trace fokus](https://github.com/mpb-ui/Manna-POS/actions/runs/48810688142) · [Regresi deterministik](https://github.com/mpb-ui/Manna-POS/actions/runs/48811503618)

## 6. Dependency Matrix

| Operasi | Data yang diperlukan | Pembacaan pada Phase 2A.1 | Data ditulis | Dependensi atomik | Peluang |
|---|---|---|---|---|---|
| POS bootstrap | Katalog, konfigurasi, order aktif dan reservasi | Proyeksi dengan cache versi baris | — | Snapshot katalog dengan revision | Pertahankan cache dan validasi versi |
| Master Data bootstrap | Katalog, mesin, PIC, bahan, aset, izin, order aktif, ringkasan mutasi dan audit | Seluruh state, normalisasi semua order | — | Data dan revision dari snapshot yang sama | Proyeksi histori aktif, jumlah mutasi dan entri terbaru |
| Product edit | Katalog, bahan, finishing, mesin, tipe produk dan stok SKU | Seluruh state | Produk, stok, urutan, barcode, audit, revision | Versi record, konflik SKU, saldo yang sudah ada | Tulis domain katalog dalam lock yang sama |
| Price edit | Produk, harga, tier, varian, promo dan versi | Seluruh state, melalui product edit | Produk, audit, revision | Pricing dan invalidasi cache | Gunakan jalur katalog yang sama |
| Create order | Katalog, profil pelanggan, nomor nota, quote, stok dan reservasi | Seluruh state | Nota, relasi pelanggan, aktivitas, audit, revision | Idempotensi, penomoran dan quote di bawah lock | Cari retry, reservasi aktif dan profil terpilih |
| Edit order | Satu draft, snapshot item lama, pelanggan, katalog dan reservasi | Seluruh state | Draft, aktivitas, audit, revision | Status bayar dan hold, identitas pelanggan, pricing dan stok | Ganti satu order dengan posisi yang dibaca di dalam lock |
| Confirm payment | Satu order, pembayaran, profil, saldo terkait, referensi, stok dan reservasi | Seluruh state | Pembayaran, nota, penerimaan, stok, Deposit, audit, revision | Idempotensi global dan konsistensi keuangan | Batasi pembayaran tunai dengan dependensi yang bisa diproyeksikan |
| Deposit usage | Profil beserta alias, ledger terhubung, order, operasi, stok | Seluruh state | Order, saldo, ledger, penerimaan | Satu transaksi dengan pembayaran dan stok | Pertahankan transaksi penuh sampai proyeksi alias dan ledger tervalidasi |
| Deposit refund | Profil dan alias, saldo, operasi dan bukti penerimaan terkait | Seluruh state | Ledger, penerimaan, audit, revision | Saldo terakhir dan idempotensi | Kandidat proyeksi ledger per profil setelah validasi |
| Order cancellation | Order, antrian persetujuan, pembayaran, stok, Deposit dan riwayat request | Seluruh state | Order, pembayaran balik, saldo, stok, audit | Otorisasi pembatalan, uang dan stok harus atomik | Pertahankan transaksi penuh |
| Goods return | Nota asal, retur sebelumnya, pembayaran, pengganti dan stok | Seluruh state | Retur, stok, Deposit/penerimaan, audit | Batas kuantitas dan uang | Pertahankan transaksi penuh |
| PIC update | Order, PIC aktif, principal, timeline | Satu order dan sebagian audit, board pascaperubahan | Order, aktivitas, audit, revision | Cek stale dan SSE setelah commit | Ukur biaya board, jaga urutan commit |
| Item status update | Satu order, izin dan hold, stok fisik | Seluruh state | Order, stok, mutasi, aktivitas dan audit | Status, stock commitment dan revision | Persempit update item dalam satu lock |
| Order status update | Satu order, item dan stok | Seluruh state | Order, stok, mutasi, aktivitas dan audit | Status, stock commitment dan revision | Profil jalur lama, jaga aturan role |
| Production stock commitment | Item target, sumber bahan, saldo unit/roll | Seluruh state saat perubahan status | Flag order/item, saldo dan mutasi | Perubahan status dan commit stok | Gunakan proyeksi bersama jalur item |
| Manual stock mutation | SKU, unit, metode, mode inventori, request dan reservasi DTF | Seluruh state | Saldo, bahan, mutasi, audit | Idempotensi, freeze inventori, saldo dan reservasi | Pilih retry yang diperlukan, prepend mutasi |
| Scan Stok | Staff, barcode, stok, reservasi dan histori idempotensi | Sudah proyeksi, memuat histori mutasi | Saldo, mutasi, audit | Lock yang sama dengan POS dan stok manual | Audit pemakaian histori dan read-after-lock |
| Customer update | Profil, identitas, alias, ledger dan order terkait | Seluruh state untuk mutasi lintas data | Profil dan tautan order saat merge | Identitas dan saldo saat penggabungan | Tunda proyeksi sampai alias teruji |
| Report generation | Histori untuk rentang laporan dan relasi keuangan | Histori/rekening yang luas sesuai laporan | — | Konsistensi snapshot laporan | Kandidat date filter dan agregasi sesuai aturan WITA |
| Backup capture | State lengkap, barcode dan metadata | Snapshot dan checksum di PostgreSQL, baca bertahap | Backup dan metadata | Database snapshot yang konsisten | Ukur saat workload |
| Backup verification | State backup lengkap dan checksum | Pembacaan JSONB bertahap | Tidak pada verifikasi | Checksum, enkripsi dan kompatibilitas | Ukur pemakaian memori dan batas restore |


## 7. Implementation Details

- Tambahkan proyeksi Master Data dan helper proyeksi operasional. PostgreSQL tetap memegang satu transaksi. Query target baru dijalankan setelah pernyataan pengunci selesai.
- Jalur terpilih mengirim perubahan bagian katalog, record order, atau penambahan riwayat. SQL mempertahankan posisi order dan urutan riwayat. Audit tetap memakai batas 2.000 ketika transaksi menambahkan entri.
- Pertahankan pemeriksaan session version, record version, pricing server, reservasi, transisi stok dan metadata revisi. SSE dihitung dalam transaksi yang sama dan dipublikasikan sesudah commit melalui antrean existing.
- Guard dialog mempertahankan fokus yang telah dipilih kasir. ID input WhatsApp memungkinkan pemulihan fokus pada perenderan ulang tanpa mengubah tampilan form.
- Perluasan benchmark memakai PostgreSQL dan fixture baru per skenario. Driver melacak cache, cgroup, GC, PostgreSQL, jadwal transaksi, response bytes dan rekonsiliasi.

## 8. Bounded Read Paths

Master Data membaca katalog, izin/konfigurasi, aset, order aktif, calon reservasi DTF, 15 mutasi teratas dan 100 entri audit. Total mutasi dihitung di PostgreSQL. Referensi nota historis untuk mutasi lama disertakan saat dibutuhkan sehingga tautan invoice tetap benar. Marker yang hilang, invoice MP, stok legacy atau konfigurasi PIC tidak lengkap memakai pembacaan normalisasi penuh.

POS quote dan bootstrap mempertahankan proyeksi serta cache revision-aware Phase 2A. Owner/Admin melihat informasi biaya sesuai izin. Pengambilan detail order berbasis ID, pembacaan Project Management, dan `/api/stock-balances` sudah punya jalur selektif di baseline. Endpoint customer history, Status Order, dan Laporan masih dapat membaca bagian histori besar. Perubahan struktur query ketiganya memerlukan bukti parity semantik dan profiling terpisah.

## 9. Bounded Write Paths

| Jalur | Proyeksi dan perubahan | Fallback yang dipertahankan |
| --- | --- | --- |
| Buat dan edit order | Profil terpilih, kandidat retry, katalog, order target dan reservasi yang relevan. Buat di depan atau ganti satu record. | Pemilihan identitas tanpa profil eksplisit, migrasi legacy dan Saldo Awal Operasional |
| Pembayaran tunai | Nota target, profil dan alias, saldo terkait, idempotency key, stok, aktivitas, penerimaan dan audit dalam satu transaksi | PO, pembayaran non-tunai atau berreferensi, pemakaian Deposit, kredit ke Deposit dan kasus legacy |
| Stok manual | Barang/bahan, saldo, idempotensi dan reservasi. Pertahankan unit, metode, audit serta period tagging. | Retur, saldo awal dan histori legacy |
| Katalog | Edit produk, harga, grosir dan urutan melalui mutator existing, metadata revisi, registri barcode dan stok terkait | Perubahan kategori, finishing, promo terpisah, dan set konfigurasi lain yang belum dipersempit |
| Project Management | Target item/order, izin, PIC, status, deadline, hold dan commit stok tetap atomik. Board dipublikasikan setelah commit. | Order-level status di router umum dan transisi legacy |
| Operasi keuangan dan stok lainnya | Jalur existing | Pembatalan, retur, refund, Deposit dan operasi Scan Stok yang perlu histori tetap memakai kontrak transaksional sebelumnya |

Satu statement `FOR UPDATE` mengambil lock, lalu statement berikutnya membaca versi terkini. Cara ini menutup pemakaian proyeksi lama sesudah menunggu commit instance lain. Satu lock tetap mencakup order, stok, penerimaan dan revisi. Body pembayaran, pajak, pricing, foto PO, nomor invoice, pembatalan, stok roll dan workflow pengguna tetap mengikuti aturan aplikasi.

## 10. Transaction Correctness

Suite PostgreSQL menguji dua instance dengan create/retry, invoice berbeda, pembayaran identik serentak, edit saat pembayaran, retry stok, pencabutan permission di bawah lock, dan kegagalan update revision setelah perubahan state diterbitkan pada transaksi. Rollback meninggalkan nota, penerimaan, Deposit, stok dan metadata pada nilai awal. Tes rekonsiliasi menguji receipting ganda, jumlah pembayaran dan stok retail serta stok manual. Tes existing juga menjalankan penggunaan Deposit serentak, approval pembatalan, retur, validasi stok, permissions, SSE, backup dan restart. Injeksi timeout lock dan putus koneksi PostgreSQL menguji transaksi tidak lengkap dan tidak menulis sequence atau ledger secara parsial. Simulasi hilangnya respons COMMIT menguji transaksi yang tersimpan walaupun API mengembalikan 503. Retry pada instance kedua mengembalikan pembayaran yang sama dan satu cash receipt. Pembayaran dan pembatalan draft serentak menghasilkan satu urutan commit yang sah. Dua kasir yang memakai request ID identik dapat menerbitkan nomor invoice berbeda karena idempotensi create dipisah per pembuat. Pembatalan request dari client dan terminasi proses tepat ketika commit belum diuji. Rencana produksi perlu menilai outcomes tersebut dengan korelasi request ID dan pembacaan hasil yang telah commit.

## 11. Memory Allocation Analysis

| Fixture/profil | Peak cgroup | Headroom | Steady cgroup | Peak RSS | Heap / external steady | OOM / restart |
| --- | --- | --- | --- | --- | --- | --- |
| 5064 / inti · 3a5432f | 383,5 | 128,5 | 248,1 | 447,3 | — / — | 0 / 0 |
| 5064 / inti · 9042094 | 189,7 | 322,4 | 169,5 | 253,3 | 27,7 / 5,3 | 0 / 0 |
| 10064 / inti · 3a5432f | 512,0 | 0,0 | 312,2 | 576,0 | — / — | 0 / 0 |
| 10064 / inti · b67b989 | 243,4 | 268,6 | 166,4 | 301,0 | 30,1 / 5,2 | 0 / 0 |
| 10104 / diperluas · 3a5432f | 501,9 | 10,1 | — | 564,8 | — / — | 1 / 0 |
| 10104 / diperluas · b67b989 | 448,6 | 63,4 | 265,6 | 512,3 | 30,3 / 5,4 | 0 / 0 |
| 20064 / inti · 4be20b7 | 408,6 | 103,4 | 187,0 | 469,2 | 30,4 / 5,8 | 0 / 0 |
| 20104 / diperluas 512 MiB · 3cdd1c2 | 482,5 | 29,5 | — | 510,4 | — / — | 1 / 0 |
| 20104 / diperluas 1 GiB · 3cdd1c2 | 830,1 | 193,9 | 334,8 | 888,0 | 32,8 / 6,3 | 0 / 0 |
| 25064 / inti · 3cdd1c2 | 500,8 | 11,2 | 174,8 | 560,4 | 31,0 / 7,2 | 0 / 0 |

Seluruh angka memori tabel memakai MiB. Target 512 MiB memakai steady ≤358,4 MiB, peak ≤409,6 MiB dan headroom ≥102,4 MiB.

Pada 10.000 inti sesudah proyeksi board, cgroup median sebelum/sesudah invalidasi 170,2 → 171,8 MiB. Median recovery 147,6 MiB. Peak heap, external dan ArrayBuffer masing-masing 118,4, 60,5 dan 56,1 MiB. Heap alami di recovery 22,0 MiB. Perbedaan steady heap dan peak external mendukung pola alokasi sementara saat transfer/decoding atau startup. Sampel ini belum menetapkan durasi retensi jangka panjang.

Pada fixture yang diperluas, customer history, laporan, Deposit, dan backup tetap membawa fase dengan alokasi yang lebih besar. Nilai CPU cgroup berdiri sendiri untuk aplikasi dan PostgreSQL. Raw report mencatat sampel GC mayor/minor, RSS, heap, external, ArrayBuffer, file/cgroup, warm dan recovery. [Trace 10.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48816739702)

Peak RSS, heap, external, ArrayBuffer dan cgroup ada pada raw report. Cgroup mengukur pemakaian terhadap hard limit. RSS Node, batas V8 dan file/kernel memory memiliki cakupan berbeda. Retensi jangka pendek dievaluasi dari sepertiga awal/akhir workload dan jendela recovery alami. Forced GC hanya dipakai sebagai diagnostik setelah recovery. Hasil belum membuktikan stabilitas selama satu shift.

## 12. PostgreSQL Performance

| Skenario | Workload | Lock tunggu p50 ms | Kerja terkunci p50 ms | Tulis/revisi bayar p50 ms | Temp GiB | WAL GiB | Waiters / koneksi teramati |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 512 MiB inti 10.000 | Success | 1.898,6 | 2.009,0 | 1.525,0 | 11,75 | 0,70 | 2 / 5 |
| 512 MiB diperluas 10.000 | Success | 1.931,6 | 2.117,4 | 1.581,9 | 28,45 | 1,74 | 2 / 5 |
| 512 MiB inti 20.000 | Success | 1292,3 | 3276,7 | 2690,0 | 26,5 | 1,73 | 2 / 5 |
| 1 GiB inti 20.000, sebelum board | Success | 1971,4 | 3295,6 | 2697,8 | 30,1 | 1,79 | 3 / 6 |
| 2 GiB inti 20.000, sebelum board | Failed | 5985,9 | 4052,6 | 3298,7 | 25,1 | 1,44 | 3 / 6 |

Sampel database interval 5 detik mencakup startup, mixed dan recovery. Temp bytes kumulatif menghitung semua write sementara dan berbeda dari ruang puncak di disk. Di `EXPLAIN (ANALYZE, BUFFERS, WAL)` sintetis 20.000, board lama menulis 8.357 blok sementara (sekitar 65,3 MiB) per query dengan 178,5–220,4 ms. Prototipe JSONPath memberi board setara, 118,8–154,6 ms, dan nol blok sementara. Ini mendasari proyeksi board yang diimplementasikan. Lookup satu order lama 153,2–194,1 ms versus 104,7–139,8 ms pada prototipe JSONPath, dengan output fixture sama. Lookup titik belum diganti karena format ID legacy memerlukan parity terpisah. Mengubah satu timestamp JSONB memerlukan sekitar 17,1 MiB WAL dan 1,26–1,69 detik pada pekerjaan terisolasi. Query write profil digulung balik pada database sintetis. [EXPLAIN, lock dan WAL](https://github.com/mpb-ui/Manna-POS/actions/runs/48815366916)

Backpressure aplikasi dievaluasi sebagai cara menahan alokasi. Serialisasi PostgreSQL sudah mengoordinasikan semua instance. Proyeksi menurunkan tekanan Node tanpa menahan request ringan di antrean aplikasi baru. Tambahan antrean akan memindahkan waktu tunggu dan belum menyelesaikan rewrite, spill atau urutan transaksi lintas instance.

Pada sensitivitas database, PostgreSQL 18 standar pada 256 MiB dan 0,1 vCPU menghasilkan satu `oom_kill` di cgroup dan backend dihentikan dengan sinyal 9. Pengulangan berakhir `ECONNREFUSED` saat setup. Workload aplikasi berstatus Incomplete. Kontrol PostgreSQL tanpa kuota runner menyelesaikan 235 operasi pada aplikasi 512 MiB, dengan peak cgroup PostgreSQL 455,4 MiB dan sekitar 26,1 detik CPU kumulatif. Cgroup database juga mencakup cache file. Distribusi default PostgreSQL runner berbeda dari layanan terkelola Render, sehingga hasil ini membatasi representativitas benchmark dan tidak mengukur kapasitas produksi. [Cgroup PostgreSQL dan OOM setup](https://github.com/mpb-ui/Manna-POS/actions/runs/48819729051) · [Pengulangan kuota database](https://github.com/mpb-ui/Manna-POS/actions/runs/48821089531)

## 13. Resource Configuration Comparison

| 10.000 inti | Peak baseline → kandidat MiB | Headroom kandidat MiB | Steady kandidat MiB | p95 gabungan baseline → kandidat ms | Sukses kandidat | OOM / restart kandidat |
| --- | --- | --- | --- | --- | --- | --- |
| A · 512 MiB / 0.5 | 512,0 → 237,4 | 274,6 | 167,9 | 5259,1 → 4266,3 | 174/174 | 0 / 0 |
| B · 1024 MiB / 0.5 | 513,8 → 241,2 | 782,8 | 177,0 | 6028,4 → 4607,6 | 174/174 | 0 / 0 |
| C · 1024 MiB / 1 | 519,3 → 241,5 | 782,5 | 177,1 | 4657,1 → 5608,6 | 174/174 | 0 / 0 |
| D · 2048 MiB / 1 | 544,2 → 351,1 | 1696,9 | 193,4 | 6518,2 → 4152,7 | 174/174 | 0 / 0 |
| E · 2048 MiB / 2 | 561,1 → 350,9 | 1697,1 | 190,7 | 3740,2 → 3711,3 | 174/174 | 0 / 0 |

Matriks A–E di atas memakai kandidat `9042094` sebelum proyeksi board, sehingga perbandingan antar resource memakai sumber yang konsisten. Peningkatan 512 → 1024 MiB memberi headroom tetapi p95 gabungan pada 10.000 inti tetap sekitar 4–5 detik. Pengaruh CPU lebih terlihat pada konfigurasi E, dengan variasi CPU host dan PostgreSQL. Pada 20.000 inti sebelum proyeksi board, B selesai 174 operasi dan E melewatkan empat slot. Keduanya bebas OOM. Ini mendukung bottleneck SQL/lock dan belum mendukung upgrade sebagai solusi tunggal. Workload diperluas pada E 10.000 menyelesaikan 435 operasi dan tetap memiliki p95 gabungan 5289,0 ms.

Setiap konfigurasi merupakan batas aplikasi eksperimental. B membandingkan tambahan RAM pada CPU yang sama, C menambah CPU pada B, D menambah RAM pada C, E menambah CPU pada D. Runner terpisah dan PostgreSQL host memberi variansi pengukuran. Paket Render aktual untuk layanan ini adalah 512 MiB dan 0,5 vCPU, sedangkan kombinasi sintetis menguji sensitivitas. Belum ada dasar memilih upgrade RAM saja. [Baseline A–E](https://github.com/mpb-ui/Manna-POS/actions/runs/48810821636) · [Kandidat A–E](https://github.com/mpb-ui/Manna-POS/actions/runs/48813770144)

## 14. Startup Benchmark

| Histori/profil | Startup sebelumnya | Startup kandidat | Peak startup kandidat | Master pertama ms dan byte |
| --- | --- | --- | --- | --- |
| 1.000 inti | 2,7 s Phase 2A.1 historis | 4,0 s | 75,2 | 146,0 / 1013010 |
| 5.000 inti | 8,6 s | 8,6 s | 147,2 | 249,1 / 1013057 |
| 10.000 inti | 13,2 s | 12,3 s | 217,1 | 438,0 / 1013078 |
| 20.000 inti | 25,7 s Phase 2A.1 historis | 18,5 s | 351,3 | 388,5 / 1013118 |
| 25.000 inti | 25,2 s Phase 2A.1 historis | 33,2 s | 419,6 | 1.313,1 / 1013126 |

Isolasi Master Data pada 10.000 dengan 20 permintaan per versi memberi p50 1217,3 → 382,8 ms dan p95 1290,4 → 438,1 ms. Payload keduanya 1.013.078 byte. Pengukuran isolated memenuhi target bootstrap Master Data ≤1.000 ms. p95 Master Data di bawah workload campuran masih Not Measured. [Master Data terisolasi](https://github.com/mpb-ui/Manna-POS/actions/runs/48817667235)

Startup masih memakai jalur normalisasi lengkap saat marker belum valid atau menemukan invoice legacy. Versi schema startup, pemulihan inventory/barcode, Owner/PIN, pemeriksaan revisi dan kompatibilitas backup tetap mengikuti urutan existing. Backup sebelum migrasi menggunakan state lengkap ketika formatnya perlu diperbarui. Restart terukur melalui kasus startup dan pemulihan backup. Uji startup yang terputus mendadak selama migrasi berstatus Incomplete.

## 15. Mixed Workload Benchmark

| Histori dan versi | Status | Cart p50 / p95 ms | POS bootstrap p50 / p95 ms | Sukses / gagal | Error rate | Sukses/detik | Peak MiB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10.000 Phase 0 · historis | Failed, OOM | 1.235,4 / — | 2.208,2 / — | 6 / 128 | 95,52% | 0,033 | 507,5 |
| 10.000 Phase 2A · historis | Failed | 696,3 / 2.420,7 | 1.004,6 / 2.530,0 | 154 / 4 | 2,53% | 0,828 | 463,8 |
| 10.000 Phase 2A.1 · historis | Failed | 369,9 / 1.871,4 | 472,1 / 2.188,8 | 169 / 1 | 0,59% | 0,896 | 504,1 |
| 1.000 kandidat inti | Success | 17,6 / 44,6 | 48,8 / 156,2 | 235 / 0 | 0,00% | 0,979 | 180,1 |
| 5.000 baseline inti | Success | 131,8 / 1157,8 | 260,2 / 784,6 | 235 / 0 | 0,00% | 0,966 | 383,5 |
| 5.000 kandidat inti | Success | 13,4 / 194,6 | 91,2 / 124,2 | 235 / 0 | 0,00% | 0,977 | 189,7 |
| 10.000 baseline inti ulangan | Success | 163,5 / 1378,6 | 212,2 / 1118,3 | 174 / 0 | 0,00% | 0,967 | 512,0 |
| 10.000 kandidat inti final runtime | Success | 174,5 / 216,9 | 168,2 / 221,4 | 174 / 0 | 0,00% | 0,967 | 243,4 |
| 10.000 baseline diperluas | Failed, OOM | 691,8 / — | 473,6 / — | 44 / 301 | 87,25% | 0,105 | 501,9 |
| 10.000 kandidat diperluas final runtime | Success | 191,9 / 302,3 | 194,6 / 310,7 | 435 / 0 | 0,00% | 1,025 | 448,6 |
| 10.000 kandidat diperluas E | Success | 242,2 / 274,9 | 232,2 / 281,7 | 435 / 0 | 0,00% | 1,021 | 449,7 |
| 20.000 kandidat inti awal | Failed | 361,4 / 469,6 | 393,5 / 578,3 | 154 / 4 | 2,53% | 0,833 | 405,4 |
| 20.000 kandidat inti pascaproyeksi | Success | 304,7 / 389,6 | 329,4 / 388,7 | 174 / 0 | 0,00% | 0,947 | 408,6 |
| 20.000 kandidat diperluas 512 MiB | Failed, OOM | 317,9 / — | 382,5 / — | 25 / 316 | 92,67% | 0,060 | 482,5 |
| 20.000 kandidat diperluas 1 GiB | Failed | 1.685,0 / 7.317,5 | 2.282,6 / 8.999,4 | 349 / 22 | 5,93% | 0,802 | 830,1 |
| 25.000 kandidat inti | Failed | 526,5 / 2.919,9 | 585,7 / 6.606,7 | 141 / 9 | 6,00% | 0,679 | 500,8 |

| Operasi | 10.000 inti baseline → kandidat p50 ms | Workload diperluas p50 / p95 ms | Target p95 ms |
| --- | --- | --- | --- |
| Cart mixed | 163,5 → 242,5 | 252,6 / 423,7 | 200 warm |
| POS bootstrap | 212,2 → 230,8 | 277,6 / 658,0 | 750 |
| Create order | 2381,8 → 2497,1 | 2455,4 / 3703,5 | 2.000 |
| Edit order | 4752,2 → 4557,1 | 4510,5 / 6417,5 | 2.000 |
| Payment | 3987,5 → 4569,7 | 4513,6 / 5801,3 | 2.000 |
| Mutasi stok | 5253,0 → 5550,6 | 5497,2 / 5975,9 | 2.000 |
| PIC | 3879,8 → 4252,9 | 4354,1 / 6377,3 | 1.000 |
| Status item | 2608,7 → 2516,7 | 2644,5 / 4975,3 | 2.000 |
| Master Data update | 1648,6 → 1210,1 | 2421,3 / — | 2.000 |

| Operation warm, 10.000 | p50 Phase 2A.1 → Phase 2A.2 | p95 Phase 2A.1 → Phase 2A.2 | DB p50 kandidat | Payload |
| --- | --- | --- | --- | --- |
| cart:quote:1:warm | 5,49 → 5,09 | 5,98 → 5,59 | 0,264 | 1481 |
| bootstrap:pos:warm | 14,67 → 14,65 | 19,92 → 19,40 | 0,258 | 419378 |

Replay cold/warm juga mencatat respons invalid dan konkurensi selama perubahan harga. Bukti parity mengecualikan token generasi, last-login dan asset version dari hash, setelah asset version masing-masing diverifikasi terhadap file checkout. Percobaan awal berbeda pada token asset revision karena perubahan fokus browser. Harga, stok, respons invalid, revision counters dan katalog lulus perbandingan pada replay perbaikan. [Replay cold/warm](https://github.com/mpb-ui/Manna-POS/actions/runs/48815610869)

Pada pasangan inti 10.000, hit quote baseline dan kandidat proyeksi board masing-masing 30/73 dengan 41 fill invalidasi. Pada kedua run, POS bootstrap mencatat 1/30 hit dan 29 fill invalidasi. Sesi kandidat membaca 113 snapshot user, memperoleh 54 hit dan melakukan 57 fill invalidasi. Setiap percobaan mengamati versi baris. Frekuensi fill tergantung kapan mutasi beradu dengan pembacaan, termasuk mutasi yang tidak mengubah harga. Cache correctness didahulukan dan aturan invalidasi incumbent tidak dipersempit. Angka p50 DB/hydrate dan ukuran response tiap operasi disimpan pada laporan mentah.

Pada 20.000 dengan 512 MiB, profil diperluas mendapat OOM setelah 25 operasi sukses. Probe izin yang gagal setelah proses berhenti tidak dapat memberi hasil validasi permission. Pada 1 GiB, 349 operasi sukses, 22 gagal atau melewatkan slot, dan 16 dari 24 create tidak mulai. Pada 25.000 inti, 141 sukses dan 9 gagal termasuk enam slot create. Peak 500,8 MiB memberi headroom 11,2 MiB. Tahap 50.000 dan 100.000 workload operasional berstatus Incomplete setelah batas 25.000 gagal. Uji 50.000 yang terpisah hanya mengukur backup dan restore. [Batas pertumbuhan](https://github.com/mpb-ui/Manna-POS/actions/runs/48818053197) · [Uji runtime final 10.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48818443896)

Ukuran produk, inventory, histori, jadwal dan seed disamakan untuk pasangan yang dibandingkan. p95 memerlukan 20 sampel sukses dan p99 100. Persentil berasal dari operasi sukses. Baris Failed mempertahankan slot yang terlewat dalam denominator dan tidak mengklaim kapasitas. Error yang diharapkan, termasuk permission denial terverifikasi, tidak masuk kegagalan workload utama. Hasil warm/isolated dipisahkan dari mixed. [Artefak workload dan konfigurasi](https://github.com/mpb-ui/Manna-POS/actions/runs/48813770144)

## 16. Soak Test Results

| Durasi dan profil | Status | Sukses / gagal | Peak cgroup | Heap steady / recovery | Catatan |
| --- | --- | --- | --- | --- | --- |
| 15 mnt · 5.000 Phase 2A.1 historis | Success | 854 / 0 | 407,5 MiB | 52,7 / 23,0 MiB | Workload inti |
| 15 mnt · 5.000 Phase 2A.1 diperluas | Success | 919 / 0 | 417,5 MiB | 52,7 / 23,3 MiB | Pasangan 208 order aktif |
| 15 mnt · 5.000 Phase 2A.2 diperluas | Success | 919 / 0 | 400,1 MiB | 30,0 / 23,7 MiB | Login, laporan, customer, Deposit dan backup |
| 1 jam · 5.000 Phase 2A.2 | Success | 2.248 / 0 | 353,6 MiB | 30,4 / 30,4 MiB | 48 create dan payment terekonsiliasi, 208 order aktif, nol OOM dan restart |
| 3 jam · 5.000 Phase 2A.2 | Success | 6.736 / 0 | 412,4 MiB | 31,7 / 27,8 MiB | 144 pembayaran terekonsiliasi, 600 order aktif, nol OOM dan restart. [Run kontinu](https://github.com/mpb-ui/Manna-POS/actions/runs/48913022634) |
| 10 jam, satu shift | Incomplete | — | — | — | Runner GitHub-hosted maksimal enam jam per job, belum ada runner yang sesuai |

Soak satu jam menyelesaikan seluruh slot pada 0,5 vCPU dan 512 MiB. Median cgroup pada awal dan akhir mixed adalah 222,3 dan 228,5 MiB. Margin peak 158,4 MiB. p95 payment 3.106,4 ms, PIC 2.742,3 ms, dan status item 2.958,2 ms masih melewati target. Urutan akhir cek izin, invoice, cash receipt, Deposit dan stok terverifikasi. Soak tiga jam mempertahankan jumlah klien dan interval tulis 75 detik, dengan 600 order aktif untuk menyediakan cukup job bagi semua transisi. Perbedaan jumlah order aktif membatasi perbandingan langsung dengan satu jam.

Soak tiga jam selesai di `b974bced688a040083d42714d17d4a3ce72b3a36` dengan batas 512 MiB dan 0,5 vCPU. Throughput 0,624 operasi/detik. Margin peak 99,6 MiB berada di bawah target 102,4 MiB. Median cgroup awal/akhir 296,5 / 304,2 MiB dan heap recovery 27,8 MiB. p95 create 1.459,3 ms, edit 1.462,3 ms, payment 2.923,6 ms, PIC 2.254,3 ms, status item 2.064,9 ms, dan stok manual 848,4 ms. Seluruh rekonsiliasi invoice, uang tunai, Deposit, stok dan izin lulus. PostgreSQL terpisah mencatat sekitar 90,8 GiB temp kumulatif, 5,4 GiB WAL, 1 waiter dan 4 koneksi maksimum teramati. Bukti ini berlaku untuk beban dan durasi tersebut. [Log dan trace soak tiga jam](https://github.com/mpb-ui/Manna-POS/actions/runs/48913022634/job/150432959741)

Uji berdurasi panjang berlangsung dalam satu proses per skenario. Interval 75 detik pada soak 1 jam menjaga cakupan status yang dapat diselesaikan fixture 208 aktif tanpa mengganti cara transaksi dihitung. Cadence itu berbeda dari soak 15 menit interval 18 detik, sehingga persentil keduanya bukan pasangan langsung. [Soak 15 menit](https://github.com/mpb-ui/Manna-POS/actions/runs/48813770144) · [Soak 1 jam](https://github.com/mpb-ui/Manna-POS/actions/runs/48817255463) · [Batas GitHub Actions](https://docs.github.com/en/actions/reference/limits)

## 17. Regression Test Results

Node/PostgreSQL pada runtime dengan penanganan putus koneksi lulus 590, gagal 0 dan skip 57. Injeksi koneksi awal mengungkap event error pg yang bisa menghentikan worker. Listener pada koneksi terpakai, penghentian reuse, dan rollback yang aman menutup regresi tersebut. Permintaan setelah kasus fault masih dapat membaca database. [Uji perbaikan PostgreSQL](https://github.com/mpb-ui/Manna-POS/actions/runs/48818456702)

Windows Chromium lulus 23, gagal 0, skip 1. macOS WebKit lulus 21, gagal 0, skip 1. Pada run sebelumnya di sekitar 00.00 WITA, briefing harian menutupi navigasi laporan sesudah fixture menandai briefing hari sebelumnya. Fixture laporan sekarang memakai profil tanpa briefing otomatis. Assertion navigasi, pajak dan isi laporan tetap dijalankan. Skip browser pada kedua platform adalah perbandingan lintas checkout yang dijalankan tersendiri. [Log rollover WITA](https://github.com/mpb-ui/Manna-POS/actions/runs/48819378935/job/150103743261) · [CI browser setelah perbaikan](https://github.com/mpb-ui/Manna-POS/actions/runs/48820844001)

Perbandingan checkout sesudah `b67b989` menunjukkan runtime identik. Tambahan pada branch berisi alat benchmark, fixture dan tes. `git diff --check` dan pemeriksaan sintaks JavaScript lulus di kedua job rehearsal rollback. Hasil standard Node/PostgreSQL dan browser pada commit kandidat terverifikasi tersedia bersama status final head di PR. [Pemeriksaan terakhir](https://github.com/mpb-ui/Manna-POS/pull/132/checks) · [Validasi PostgreSQL](https://github.com/mpb-ui/Manna-POS/actions/runs/48914089010) · [Browser Windows dan macOS](https://github.com/mpb-ui/Manna-POS/actions/runs/48914088966) · [Sintaks dan rollback](https://github.com/mpb-ui/Manna-POS/actions/runs/48914083655)

Suite PostgreSQL terarah 22 lulus dan parity payload keuangan, CSV, serta cetak 1 lulus. Tiga skip integrasi pembatalan, identitas, dan outbox di suite Node ditutup oleh kasus PostgreSQL terarah dengan skema terisolasi. Perbandingan baseline/kandidat lintas checkout diaktifkan pada job financial-parity. Browser khusus lainnya memakai flag per suite. Checks browser standar mencakup produk, POS, stok, laporan, pembatalan, barcode, informasi produk dan test fokus. Posisi tes tambahan yang tidak dipanggil tetap terbuka pada lampiran. Proyek memakai npm ci, test dan audit dependency tanpa script build, lint atau typecheck terpisah. Startup Node memverifikasi entry point produksi pada fixture sintetis. [Paritas dan PostgreSQL terarah](https://github.com/mpb-ui/Manna-POS/actions/runs/48815610869)

<details>
<summary>Nama tes yang dilewati job Node standar</summary>

- Chromium POS rolls changed digits, retargets rapid cart changes and preserves checkout
- Chromium menguji pengajuan, badge, lock produksi, approval dan hasil di tiga sesi
- pengaturan menangani tiga kondisi izin dan tampilan counter 99+ di Chromium
- Approval identitas PostgreSQL menyimpan Rp100.000 sekali dan rollback pengaitan saat gagal
- approval PostgreSQL atomik dan indeks pulih setelah server baru
- Review pembatalan responsif, mempertahankan pilihan, dan retry transaksi hanya mengkredit sekali
- perangkat dan outbox PostgreSQL bertahan restart dengan retry terbatas, pencabutan dan deduplikasi
- Owner dan Kasir meninjau perubahan harga tanpa menghapus keranjang, mengulang polling, atau menimpa draft
- List dan Kanban menyinkronkan Antrian Design serta Layout tanpa reload
- Chromium mengelola bahan DTF di Master Data dan memisahkan dua produk di POS
- POS and server agree on package tiers, mixed XXL and separate products in desktop and mobile Chromium
- Harga grosir Finishing mengikuti tingkat tersimpan dan memakai tampilan harga Produk
- Master Data mengurutkan tiga tipe, pratinjau langsung, dan katalog Kasir mengikuti refresh
- katalog legacy menampilkan kedua record dan menyimpan kode dari versi saat form dibuka
- klik ganda Status Order membuka Detail yang sama tanpa mengganti pilihan dan filter
- Chromium menuntaskan Testing Mode, Stock Scan saldo aktual, dan Go-Live
- POS LF menampilkan roll, rotasi, area dan harga yang sama dengan kalkulasi server
- Lebar 80 px pada Sumber Bahan dan spinner native tetap mendukung bahan desimal
- pickup from List, Kanban and Status Order uses one per-item flow on desktop and mobile
- Validasi pembayaran melalui form native di Chromium
- Chromium Barcode POS: registrasi saat OFF, HID global, repricing, dialog, dan cetak A4/A3+
- Informasi Produk covers POS configurations, scrolling, cart and catalog refresh
- Sidebar dan Searchbar sesuai Figma pada tujuh viewport dan mempertahankan navigasi, barcode, dan akses kategori
- POS anchors the committed cart row and retains one successful scan highlight through rapid work and checkout
- POS menyamakan Laminating HVS dan AP150 dari Master Data, serta menandai tarif grosir yang berlaku
- Outdoor dan Large Format menjaga pilihan kaidah khusus, jumlah manual, dan hasil ukuran
- Edit Pesanan memulihkan beberapa Laminating lama dan menjaga snapshot cetak hingga pengguna memilih pengganti
- Status Order mencetak Tanda Terima dengan ringkasan pembayaran aktual
- dimensi, tipografi, dan interaksi seluruh kartu POS konsisten pada enam viewport
- Informasi Produk dan POS mengikuti pilihan Design di desktop, mobile, dan sesi kasir lain
- Urutan Produk Terlaris tampil lintas sesi, pulih setelah promo WITA dan mempertahankan keranjang
- Owner mengurutkan kartu di desktop dan mobile, Kasir memuat ulang tanpa kehilangan Ringkasan Pesanan
- urutan A3 mengatur dropdown dan Sering Dipilih dengan anggota dan varian yang sama
- dua kartu dengan ID legacy yang sama tetap terlihat dan pengurutan ambigu ditolak
- Chromium menyimpan perubahan nama Varian Bahan dan membacanya kembali di Edit Produk serta POS
- Chromium memisahkan katalog A3 dan menyediakan finishing Bontak berdasarkan kategori
- Chromium menampilkan harga setiap pilihan produk satu tingkat dan mempertahankan harga Produk Satuan
- Grosir jumlah tetap satu baris dan mempertahankan angka ribuan serta perhitungan POS
- Salin rentang grosir mempertahankan jumlah dan harga terpisah untuk varian dan kombinasi
- Grosir m² dan meter lari menjaga presisi desimal dan draft saat dasar berganti
- Project Management synchronizes three browser sessions with focused edits, recovery and per-item pickup
- Laporan memakai workspace responsif, label Pajak sebaris, dan header tetap sejajar saat scroll
- pilihan, pembatalan, DP, PO, filter, pagination dan izin Laporan terjaga
- baseline dan kandidat memiliki payload finansial, CSV, dan konten Print yang identik
- label eceran mendukung preset, ukuran desimal, validasi batch dan cetak skala fisik
- POS roll prices, sticky footer, cart edit and draft review agree with the API on desktop and mobile
- POS Sticker A3+ memakai media tetap di desktop dan mobile serta memulihkan edit keranjang dan draft
- 247 SKU terurut, filter dan scroll bertahan saat saldo serta pengaturan stok disimpan
- saldo awal mempertahankan pencarian, kategori, anchor terdekat, dan akses per akun
- sinkronisasi dua tab mengabaikan respons lama dan menunda refresh selama form opname terbuka
- refresh gagal setelah simpan dapat dimuat ulang tanpa mengirim ulang mutasi
- header mengikuti scroll vertikal dan horizontal pada laptop serta mobile
- Mutasi Stok memuat hasil dan mempertahankan ketiga filter tanpa menimpa Daftar Bahan
- Chromium Stock Scan: HID, pointer review, timeout retry, cross-tab stock, and print
- Stock Scan langsung aktif dan memindahkan daftar yang sama setelah enam SKU
- Stock Scan menyelesaikan antrean HID tanpa menggandakan pembacaan atau mengubah stok sebelum konfirmasi
- Chromium global toast, native dialog layering and transaction feedback

</details>

## 18. Backup and Restore Verification

| Histori | Capture + verifikasi/snapshot | Export terenkripsi | Restore CLI pada batas yang tercantum | Verifikasi dan startup ulang | Kesimpulan |
| --- | --- | --- | --- | --- | --- |
| 1.000 | 0,45 s | 0,27 s | 2,58 s | 1,04 s | Success, nol OOM |
| 10.000 · 512 MiB | 3,45 s | 2,01 s | 10,41 s | 9,73 s | Success, nol OOM |
| 20.000 · 512 MiB | 5,58 s | 2,85 s | 7,19 s | — | Failed, OOM pada restore |
| 20.000 · 1 GiB | 5,47 s | 2,77 s | 15,70 s | 16,54 s | Success, nol OOM |
| 50.000 · 512 MiB | 13,24 s | 6,95 s | 1,80 s | — | Failed, archive ditolak sebelum pemulihan |

Checksum dokumen di database kosong identik sebelum inisialisasi. Setelah startup verifikasi berlaku untuk invoice unik, tautan customer, total dan pembayaran setiap nota, saldo Deposit dan stok, registry barcode, audit, users, serta metadata revisi valid. Restore 20.000 berhasil di CLI pada 1 GiB dan 0,5 vCPU. Hasil tersebut memberi opsi pemulihan terisolasi untuk ukuran yang diuji.

Archive versi 1 masih memakai AES-GCM, scrypt, checksum canonical JSON dan batas dekompresi 100 MiB. Pada fixture 50.000, payload JSON kompak sekitar 160,1 MiB melewati batas. Archive valid berukuran sekitar 11,5 MiB ditolak oleh CLI tanpa OOM dan sebelum pemulihan. Ukuran archive terkompresi tidak menentukan ukuran data hasil dekompresi. Export dan verification diukur di driver, sedangkan CLI restore dibatasi di kontainer. Proposal untuk archive yang lebih besar perlu autentikasi isi dan verifikasi checksum sebelum promosi data, pembacaan/dekompresi bertahap dengan batas total dan ukuran record, ruang staging terisolasi, dan kompatibilitas pembaca versi 1. Uji penolakan data rusak dan verifikasi restore existing tetap dijalankan. [Restore 1.000/10.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48814653966) · [Batas restore 20.000/50.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48819729338) · [Restore 20.000 pada 1 GiB](https://github.com/mpb-ui/Manna-POS/actions/runs/48820182577)

## 19. Remaining Bottlenecks

1. Rewrite satu dokumen dan lock row tetap tumbuh bersama volume data. Perbaikan proyeksi telah mengurangi alokasi aplikasi pada hot path.
2. Fallback pembayaran/Deposit, pembatalan, retur, laporan dan riwayat pelanggan dapat memuat histori besar. Optimasi selanjutnya perlu parity keuangan dan stok sebelum menutup fallback.
3. Cache quote dan bootstrap masih mengamati versi baris global. Invalidasi ketika ada perubahan lain tetap aman. Penyempitan cache membutuhkan cakupan penulis dan proof untuk harga, stok, katalog, revisi, expiry promo dan permission.
4. Snapshot legacy dan backup besar masih memiliki batas memori yang tumbuh bersama data. Ukuran produksi dan kontribusi media belum diketahui.

## 20. Architecture Recommendation

| Opsi | Performa, memori dan biaya | Integritas dan migrasi | Risiko operasi dan rollback |
| --- | --- | --- | --- |
| A. Pertahankan JSONB satu dokumen | Kecil untuk dilanjutkan. Node lebih ringan. SQL spill, WAL, lock dan backup tetap tumbuh. | Satu boundary transaksi. Risiko schema kecil. | Mudah rollback kode pada format lama. Bertambah kompleks setiap domain yang dipersempit. |
| B. Pisahkan operasional dan histori di PostgreSQL yang sama | Mengurangi volume kerja operasional dan memungkinkan indeks nota, pelanggan dan waktu. Memerlukan fitur akses histori yang konsisten. | Perlu ADR rinci untuk referensi order–pembayaran–retur, aturan arsip, backfill idempotent dan rekonsiliasi. | Usulkan dual-read atau shadow validation, staging dan rollback yang teruji sebelum perubahan produksi. |
| C. Migrasi relasional bertahap | Memberi query dan lock per domain serta kontrol indeks. Waktu implementasi dan observasi paling tinggi. | Perlu desain transaksi lintas domain, verifikasi penuh nota/Deposit/stok dan migrasi berversi. | Rollback paling kompleks saat ada penulisan ganda atau perubahan schema. |

Keputusan arsitektur yang diusulkan tersedia dalam [ADR kapasitas JSONB](./adr-phase-2a2-jsonb-capacity.md). Rekomendasi teknis adalah gunakan proyeksi untuk basis pengujian sambil menyiapkan desain opsi B untuk Owner. Kebutuhan memisahkan data perlu didasarkan pada skala produksi yang sah, p95 transaksi, WAL/lock, dan biaya menjalankan workload sampai stabil. Opsi C layak dievaluasi jika opsi B belum memberi kapasitas atau pemeliharaan yang cukup. Perubahan database memerlukan persetujuan tersendiri.

## 21. Rollback Strategy

- Commit produksi dan rujukan deploy sehat yang terlihat saat audit `737e37de3d43af0f900a921d0a8160cd848422aa`. Verifikasi ulang SHA live sebelum release mendatang.
- Commit benchmark dan kandidat dicatat di bawah. Model JSONB, backup versi 1, revision storage dan startup marker tetap kompatibel. Validasi sebelum migration, restore dan kembali ke versi sebelumnya perlu tetap menjadi bagian dari release yang diotorisasi.
- Rehearsal rollback sintetis menyalakan runtime Phase 2A.1 `3a5432f` dan runtime live `737e37d` setelah kandidat menulis state. Keduanya berhasil memeriksa nota, penerimaan pembayaran dan saldo stok, lalu menerbitkan invoice baru. [Rehearsal rollback aplikasi](https://github.com/mpb-ui/Manna-POS/actions/runs/48914083655)
- Setelah persetujuan Owner, hentikan rollout pada OOM, restart tak terduga, antrian transaksi terus naik, dugaan nota/pembayaran ganda, selisih stok atau pelanggaran izin. Simpan diagnostics agregat dan status transaksi sebelum mengambil tindakan recovery.
- Pada rollback aplikasi yang disetujui, pilih deploy sehat di dashboard Render. Dashboard menonaktifkan Auto Deploy ketika rollback. Selaraskan `main` dengan revert PR agar build berikutnya memakai kode yang sama.
- Data yang telah commit memerlukan rekonsiliasi sendiri. Verifikasi tag backup dan checksum di DB kosong terisolasi. Untuk recovery, cocokkan invoice, pengguna, pembayaran, Deposit, stok dan audit dengan checkpoint. Persetujuan Owner diperlukan sebelum pemulihan state produksi. [Rollback Render](https://render.com/docs/rollbacks)

## 22. Production Readiness Decision

**NO-GO.** Kandidat mengurangi peak memori dan tail latency pada workload inti. Workload diperluas 10.000 masih melewati target peak dan p95 transaksi. Pada 20.000, konfigurasi 512 MiB OOM dan 1 GiB tidak menyelesaikan seluruh slot. Kuota PostgreSQL sintetis memblokir reproduksi sumber daya penuh. Skala produksi dan soak satu shift berstatus Incomplete. Jalur keuangan yang berdependensi luas tetap melalui transaksi penuh.

| Gate | Status |
| --- | --- |
| Implementasi | Candidate tersedia untuk review |
| Automated Testing | Node/PostgreSQL 590 lulus dan 57 skip, Windows Chromium 23 lulus, macOS WebKit 21 lulus. Bukti [CI final](https://github.com/mpb-ui/Manna-POS/pull/132/checks) |
| Performance Benchmark | Workload inti hingga 25.000 dan workload diperluas hingga 20.000 diuji. Matriks A–E berjalan. Soak satu dan tiga jam selesai pada 5.000. Hasil lulus dan gagal tercatat di tabel |
| Production-equivalent / staging | Incomplete, agregat produksi tidak tersedia |
| Pull Request | Stacked #132 ke branch PR #131 |
| Owner Review | Pending |
| Merge | Pending persetujuan Owner |
| Deployment / production verification | Pending persetujuan Owner dan gate teknis |

### Untuk Owner

Manna POS lebih cepat saat menghitung cart dan membuka POS pada uji 10.000. RAM aplikasi turun tajam. Dengan 512 MiB, skenario inti 10.000 berjalan dengan margin sekitar 269 MiB. Workload diperluas pada skala itu hanya menyisakan sekitar 63 MiB, di bawah target 102,4 MiB. Pada 20.000, hasil berbeda antarulangan dan latensi tulis masih melampaui target. Kecepatan bayar, stok dan status masih dipengaruhi antrean PostgreSQL. Naik ke 1 GiB memungkinkan restore sintetis 20.000, tetapi workload 20.000 yang diperluas masih gagal pada batas itu. Upgrade layanan produksi belum direkomendasikan berdasarkan pengujian ini. Runner sintetis dan database Render memakai konfigurasi yang berbeda. Histori transaksi masih membebani penulisan dan beberapa pembacaan. Pemisahan operasional dan histori layak dikaji. R2 baru relevan jika ukuran media Base64 aktual cukup besar. Langkah berikutnya adalah memperoleh agregat yang sah, memvalidasi query yang mengurangi rewrite/lock, lalu mengulang gate pada fixture dan runner yang mendukung satu shift.

### Bukti dan reproduksi

Runtime yang dipakai untuk konfirmasi 10.000 adalah `b67b9893d5411ff3603486ff640c2b18798a60b3`. Proyeksi board, batas 20.000/25.000, dan soak pendek direkam pada SHA masing-masing di hasil mentah. File yang berubah setelah runtime tersebut berada pada pemeriksaan sintetis dan dokumentasi, termasuk profil test briefing. Soak satu jam memakai runtime sebelum perbaikan penanganan putus koneksi; raw report mencatat nol kegagalan koneksi pada skenario itu. Perbaikan diuji dengan injeksi putus koneksi dan workload inti/diperluas terpisah.

[Langkah reproduksi](../../scripts/performance/README.md) · [Matriks kapasitas](https://github.com/mpb-ui/Manna-POS/actions/runs/48813770144) · [Trace pertumbuhan](https://github.com/mpb-ui/Manna-POS/actions/runs/48818053197) · [Soak tiga jam](https://github.com/mpb-ui/Manna-POS/actions/runs/48913022634) · [CI final](https://github.com/mpb-ui/Manna-POS/pull/132/checks)

Workflow eksperimen pada branch ini disimpan di riwayat commit dan dikeluarkan dari diff akhir. Run GitHub Actions di atas menyimpan log, bukti dan data benchmark mentah. Fixture seed, konfigurasi CPU/RAM, timeline, trace, jadwal, versi PostgreSQL dan SHA runtime tercantum di file JSON. Retensi artefak job ditetapkan 90 hari.
