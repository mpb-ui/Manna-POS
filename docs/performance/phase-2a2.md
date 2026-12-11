# Phase 2A.2 — Bounded Write Paths, Memory Headroom & Production Readiness

## Audit awal

| Referensi | Hasil |
| --- | --- |
| Baseline pengembangan dan head PR #131 | `3a5432f8e89abc3f5f576a16adbf955491a87b81` |
| Target stacked PR | `perf/phase-2a1-startup-write-memory` |
| PR #130 | Terbuka, `fce62571e8f1de1e604853a3d23bdacaca5f192b` |
| `main` dan deployment live | `737e37de3d43af0f900a921d0a8160cd848422aa` |
| Aplikasi Render | 512 MiB, 0,5 vCPU, satu instance, Singapore, Node v26.15.0 dari log build |
| PostgreSQL Render | Major 18, 256 MiB, 0,1 vCPU, Singapore |

PR #130 dan #131 masih terbuka. Perbandingan GitHub menunjukkan `main` identik dengan Phase 0 yang live. Branch Phase 2A.2 dimulai dari commit laporan Phase 2A.1 yang direferensikan. [Baseline Phase 2A.1](./phase-2a1.md)

## Audit agregat produksi

Pada 11 Desember 2026 pukul 23.02.54 WITA, konektor PostgreSQL menolak probe read-only yang hanya meminta timestamp server dan `pg_column_size(data)` pada row `main`. ACL eksternal PostgreSQL kosong. Belum ada angka yang dapat diverifikasi untuk order total/aktif/selesai, produk, persediaan, pelanggan, mutasi stok, aktivitas, audit, ukuran logis, ukuran fisik, dan kontribusi section individual. Tidak ada data pelanggan atau isi dokumen yang ditransfer. Validasi kesetaraan skala produksi berstatus Incomplete.

Ukuran logis fixture dihitung dari representasi JSON UTF-8. Ukuran tersimpan di PostgreSQL diukur lewat `pg_column_size` pada fixture terisolasi. Dua ukuran ini berbeda karena representasi JSONB dan kompresi. Estimasi 20.000 transaksi bisnis selama 2,5 tahun memberi konteks pertumbuhan, sementara order dan komposisi produksi belum diketahui.

## Reproduksi Chromium Windows

Run diagnostik mengeksekusi tes produk yang gagal pada tiga checkout ber-SHA tetap, yaitu Phase 0 pada `main`, Phase 2A, dan Phase 2A.1. Semua memakai Windows, Node 22, dan versi Playwright yang sama dengan job browser permanen. Tiap checkout menjalankan kasus input nomor telepon dan pengurutan kartu tiga kali. Bukti awal Phase 2A.1 melaporkan digit yang terpotong sebelum operasi pengurutan. [Percobaan head awal](https://github.com/mpb-ui/Manna-POS/actions/runs/48740526375)

## Audit dependensi sebelum implementasi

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
