# Opt-in cases in Node/PostgreSQL CI

Validasi kode `3743c1440ec30e308fbaf6565548ba7fced7b33f` mencatat 590 pass, 0 fail dan 66 skip. Job split menjalankan sembilan test yang memerlukan fixture loopback. Suite opt-in lokal pada `84253e9` mencakup test browser dan database tambahan. Keputusan dan cakupan ada di laporan utama. [Node CI](https://github.com/mpb-ui/Manna-POS/actions/runs/49077045517/job/150963325702) · [Split parity](https://github.com/mpb-ui/Manna-POS/actions/runs/49077042193/job/150963316971)

| Test | Alasan skip di workflow Node |
| --- | --- |
| Chromium POS rolls changed digits, retargets rapid cart changes and preserves checkout | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium menguji pengajuan, badge, lock produksi, approval dan hasil di tiga sesi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| pengaturan menangani tiga kondisi izin dan tampilan counter 99+ di Chromium | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Approval identitas PostgreSQL menyimpan Rp100.000 sekali dan rollback pengaitan saat gagal | Membutuhkan `TEST_CANCELLATION_IDENTITY_DATABASE_URL`. Suite lokal opt-in menyediakan database sintetis khusus. |
| approval PostgreSQL atomik dan indeks pulih setelah server baru | Membutuhkan `TEST_CANCELLATION_DATABASE_URL`. Suite lokal opt-in menyediakan database sintetis khusus. |
| Review pembatalan responsif, mempertahankan pilihan, dan retry transaksi hanya mengkredit sekali | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| perangkat dan outbox PostgreSQL bertahan restart dengan retry terbatas, pencabutan dan deduplikasi | Membutuhkan `TEST_CANCELLATION_PUSH_DATABASE_URL`. Suite lokal opt-in menyediakan database sintetis khusus. |
| Owner dan Kasir meninjau perubahan harga tanpa menghapus keranjang, mengulang polling, atau menimpa draft | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| List dan Kanban menyinkronkan Antrian Design serta Layout tanpa reload | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium mengelola bahan DTF di Master Data dan memisahkan dua produk di POS | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| POS and server agree on package tiers, mixed XXL and separate products in desktop and mobile Chromium | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Harga grosir Finishing mengikuti tingkat tersimpan dan memakai tampilan harga Produk | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Master Data mengurutkan tiga tipe, pratinjau langsung, dan katalog Kasir mengikuti refresh | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| katalog legacy menampilkan kedua record dan menyimpan kode dari versi saat form dibuka | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| klik ganda Status Order membuka Detail yang sama tanpa mengganti pilihan dan filter | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium menuntaskan Testing Mode, Stock Scan saldo aktual, dan Go-Live | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| POS LF menampilkan roll, rotasi, area dan harga yang sama dengan kalkulasi server | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Lebar 80 px pada Sumber Bahan dan spinner native tetap mendukung bahan desimal | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| pickup from List, Kanban and Status Order uses one per-item flow on desktop and mobile | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Validasi pembayaran melalui form native di Chromium | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium Barcode POS: registrasi saat OFF, HID global, repricing, dialog, dan cetak A4/A3+ | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Informasi Produk covers POS configurations, scrolling, cart and catalog refresh | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Sidebar dan Searchbar sesuai Figma pada tujuh viewport dan mempertahankan navigasi, barcode, dan akses kategori | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| POS anchors the committed cart row and retains one successful scan highlight through rapid work and checkout | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| POS menyamakan Laminating HVS dan AP150 dari Master Data, serta menandai tarif grosir yang berlaku | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Outdoor dan Large Format menjaga pilihan kaidah khusus, jumlah manual, dan hasil ukuran | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Edit Pesanan memulihkan beberapa Laminating lama dan menjaga snapshot cetak hingga pengguna memilih pengganti | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Status Order mencetak Tanda Terima dengan ringkasan pembayaran aktual | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| dimensi, tipografi, dan interaksi seluruh kartu POS konsisten pada enam viewport | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Informasi Produk dan POS mengikuti pilihan Design di desktop, mobile, dan sesi kasir lain | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Urutan Produk Terlaris tampil lintas sesi, pulih setelah promo WITA dan mempertahankan keranjang | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Owner mengurutkan kartu di desktop dan mobile, Kasir memuat ulang tanpa kehilangan Ringkasan Pesanan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| urutan A3 mengatur dropdown dan Sering Dipilih dengan anggota dan varian yang sama | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| dua kartu dengan ID legacy yang sama tetap terlihat dan pengurutan ambigu ditolak | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium menyimpan perubahan nama Varian Bahan dan membacanya kembali di Edit Produk serta POS | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium memisahkan katalog A3 dan menyediakan finishing Bontak berdasarkan kategori | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium menampilkan harga setiap pilihan produk satu tingkat dan mempertahankan harga Produk Satuan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Grosir jumlah tetap satu baris dan mempertahankan angka ribuan serta perhitungan POS | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Salin rentang grosir mempertahankan jumlah dan harga terpisah untuk varian dan kombinasi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Grosir m² dan meter lari menjaga presisi desimal dan draft saat dasar berganti | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Project Management synchronizes three browser sessions with focused edits, recovery and per-item pickup | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Laporan memakai workspace responsif, label Pajak sebaris, dan header tetap sejajar saat scroll | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| pilihan, pembatalan, DP, PO, filter, pagination dan izin Laporan terjaga | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| baseline dan kandidat memiliki payload finansial, CSV, dan konten Print yang identik | Membutuhkan browser dan checkout `TEST_REPORTS_BASELINE`, tersedia pada suite opt-in lokal. |
| label eceran mendukung preset, ukuran desimal, validasi batch dan cetak skala fisik | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| POS roll prices, sticky footer, cart edit and draft review agree with the API on desktop and mobile | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| legacy and split HTTP parity for POS, Deposit, approval, inventory, reports and print documents | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| split runtime fails closed and restores payments, inventory and revisions after injected rollback | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| two split instances publish committed Project Management updates over SSE and deduplicate payments | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| concurrent split checkout, settlement, edit, cancellation and customer merge preserve single commits | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| split Stock Scan, sales, returns, production and repricing stay consistent across instances | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| actual split worker loss before and after commit, lost acknowledgement and retry | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| locked split mutation revalidates permissions and rolls back on database connection loss | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| split payments remain atomic on lock timeout, deadlock, request timeout and client disconnect | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| split HTTP payment state and project synchronization recover after a PostgreSQL service restart | Membutuhkan fixture loopback split. Job parity menjalankan pengujian ini sampai lulus. |
| POS Sticker A3+ memakai media tetap di desktop dan mobile serta memulihkan edit keranjang dan draft | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| 247 SKU terurut, filter dan scroll bertahan saat saldo serta pengaturan stok disimpan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| saldo awal mempertahankan pencarian, kategori, anchor terdekat, dan akses per akun | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| sinkronisasi dua tab mengabaikan respons lama dan menunda refresh selama form opname terbuka | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| refresh gagal setelah simpan dapat dimuat ulang tanpa mengirim ulang mutasi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| header mengikuti scroll vertikal dan horizontal pada laptop serta mobile | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Mutasi Stok memuat hasil dan mempertahankan ketiga filter tanpa menimpa Daftar Bahan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium Stock Scan: HID, pointer review, timeout retry, cross-tab stock, and print | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Stock Scan langsung aktif dan memindahkan daftar yang sama setelah enam SKU | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Stock Scan menyelesaikan antrean HID tanpa menggandakan pembacaan atau mengubah stok sebelum konfirmasi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
| Chromium global toast, native dialog layering and transaction feedback | Membutuhkan opt-in browser dan konfigurasi suite terkait. Suite lokal opt-in mencakup pengujian ini. |
