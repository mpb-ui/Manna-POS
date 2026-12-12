# Indeks bukti Phase 2A.3

- `aggregate.json` memuat hasil mentah per case dari log Actions, termasuk statistik PostgreSQL, keterbatasan fixture, latency per operasi dan hasil recovery.
- `raw-10000-a.json`, `raw-10000-b.json`, `raw-100000-b.json`, dan `raw-250000-b.json` memuat slot individual, trace cgroup/RSS/heap, ringkasan dan execution plan dari artefak.
- `repeat-summary.json` memuat pengulangan penting, termasuk PostgreSQL 256 MiB dan eksplorasi 250.000. `write-profile-20000.json` memuat execution plan, WAL, temp blocks dan durasi synthetic shadow/cutover.
- Seed historis `90127`, database dan data sintetis. Seluruh ukuran pada JSON menggunakan byte.
- Lihat sumber kode benchmark dan perintah di [README](../../../../scripts/performance/history/README.md).

Reproduksi pengukuran tambahan pada cluster sintetis yang disiapkan seperti di README.

```sh
node scripts/performance/history/run.js --layout B --orders 10000 --jobs 64 --profile A --seconds 900 --interval 1000 --backup on --output /tmp/manna-history-soak
node scripts/performance/benchmark-history-write.js --orders 20000 --output /tmp/manna-history-write.json
node scripts/performance/verify-history-failures.js
```

`soak-summary.json` menyimpan status dan metrik ketiga window kontinu, rekonsiliasi, statistik backup/restore, serta median dan peak sampel per menit. Sampel tiap operasi dan trace lengkap tersedia dalam artefak `history-progressive-soak` selama masa retensi Actions. [Artefak dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611335)

## Tes opt-in yang dilewati oleh job default

Run Node/PostgreSQL default memakai Node 22 dan cluster PostgreSQL sintetis. Tes browser opt-in memerlukan browser/flag khusus. Tes PostgreSQL approval dan Web Push membutuhkan URL database sintetis tambahan. Suite terpilih dijalankan terpisah dan hasilnya dicatat pada laporan. [Log default](https://github.com/mpb-ui/Manna-POS/actions/runs/48954128381/job/150568001609)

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
