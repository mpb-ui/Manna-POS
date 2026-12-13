# Opt-in cases in Node/PostgreSQL CI

Head pengujian `84253e9a9d639ea86abbd3d22c0c403ae0a3f8a5` mencatat 590 pass, 0 fail, 64 skip. Job terpisah menjalankan parity PostgreSQL split, Windows Chromium, macOS WebKit, Linux Chromium untuk pencetakan, dan Windows Print Helper. Laporan utama mencatat hasil dan cakupan alternatif. [Node CI](https://github.com/mpb-ui/Manna-POS/actions/runs/49053505111/job/150887868872)

| Test | Alasan skip di workflow Node |
| --- | --- |
| Chromium POS rolls changed digits, retargets rapid cart changes and preserves checkout | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium menguji pengajuan, badge, lock produksi, approval dan hasil di tiga sesi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| pengaturan menangani tiga kondisi izin dan tampilan counter 99+ di Chromium | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Approval identitas PostgreSQL menyimpan Rp100.000 sekali dan rollback pengaitan saat gagal | Membutuhkan `TEST_CANCELLATION_IDENTITY_DATABASE_URL`. Workflow Node hanya menyediakan `TEST_SECURITY_DATABASE_URL`. |
| approval PostgreSQL atomik dan indeks pulih setelah server baru | Membutuhkan `TEST_CANCELLATION_DATABASE_URL`. Workflow Node hanya menyediakan `TEST_SECURITY_DATABASE_URL`. |
| Review pembatalan responsif, mempertahankan pilihan, dan retry transaksi hanya mengkredit sekali | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| perangkat dan outbox PostgreSQL bertahan restart dengan retry terbatas, pencabutan dan deduplikasi | Membutuhkan `TEST_CANCELLATION_PUSH_DATABASE_URL`. Workflow Node hanya menyediakan `TEST_SECURITY_DATABASE_URL`. |
| Owner dan Kasir meninjau perubahan harga tanpa menghapus keranjang, mengulang polling, atau menimpa draft | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| List dan Kanban menyinkronkan Antrian Design serta Layout tanpa reload | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium mengelola bahan DTF di Master Data dan memisahkan dua produk di POS | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| POS and server agree on package tiers, mixed XXL and separate products in desktop and mobile Chromium | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Harga grosir Finishing mengikuti tingkat tersimpan dan memakai tampilan harga Produk | Membutuhkan `TEST_FINISHING_WHOLESALE_DATABASE_URL`. Workflow Node hanya menyediakan `TEST_SECURITY_DATABASE_URL`. |
| Master Data mengurutkan tiga tipe, pratinjau langsung, dan katalog Kasir mengikuti refresh | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| katalog legacy menampilkan kedua record dan menyimpan kode dari versi saat form dibuka | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| klik ganda Status Order membuka Detail yang sama tanpa mengganti pilihan dan filter | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium menuntaskan Testing Mode, Stock Scan saldo aktual, dan Go-Live | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| POS LF menampilkan roll, rotasi, area dan harga yang sama dengan kalkulasi server | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Lebar 80 px pada Sumber Bahan dan spinner native tetap mendukung bahan desimal | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| pickup from List, Kanban and Status Order uses one per-item flow on desktop and mobile | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Validasi pembayaran melalui form native di Chromium | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium Barcode POS: registrasi saat OFF, HID global, repricing, dialog, dan cetak A4/A3+ | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Informasi Produk covers POS configurations, scrolling, cart and catalog refresh | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Sidebar dan Searchbar sesuai Figma pada tujuh viewport dan mempertahankan navigasi, barcode, dan akses kategori | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| POS anchors the committed cart row and retains one successful scan highlight through rapid work and checkout | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| POS menyamakan Laminating HVS dan AP150 dari Master Data, serta menandai tarif grosir yang berlaku | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Outdoor dan Large Format menjaga pilihan kaidah khusus, jumlah manual, dan hasil ukuran | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Edit Pesanan memulihkan beberapa Laminating lama dan menjaga snapshot cetak hingga pengguna memilih pengganti | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Status Order mencetak Tanda Terima dengan ringkasan pembayaran aktual | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| dimensi, tipografi, dan interaksi seluruh kartu POS konsisten pada enam viewport | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Informasi Produk dan POS mengikuti pilihan Design di desktop, mobile, dan sesi kasir lain | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Urutan Produk Terlaris tampil lintas sesi, pulih setelah promo WITA dan mempertahankan keranjang | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Owner mengurutkan kartu di desktop dan mobile, Kasir memuat ulang tanpa kehilangan Ringkasan Pesanan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| urutan A3 mengatur dropdown dan Sering Dipilih dengan anggota dan varian yang sama | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| dua kartu dengan ID legacy yang sama tetap terlihat dan pengurutan ambigu ditolak | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium menyimpan perubahan nama Varian Bahan dan membacanya kembali di Edit Produk serta POS | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium memisahkan katalog A3 dan menyediakan finishing Bontak berdasarkan kategori | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium menampilkan harga setiap pilihan produk satu tingkat dan mempertahankan harga Produk Satuan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Grosir jumlah tetap satu baris dan mempertahankan angka ribuan serta perhitungan POS | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Salin rentang grosir mempertahankan jumlah dan harga terpisah untuk varian dan kombinasi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Grosir m² dan meter lari menjaga presisi desimal dan draft saat dasar berganti | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Project Management synchronizes three browser sessions with focused edits, recovery and per-item pickup | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Laporan memakai workspace responsif, label Pajak sebaris, dan header tetap sejajar saat scroll | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| pilihan, pembatalan, DP, PO, filter, pagination dan izin Laporan terjaga | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| baseline dan kandidat memiliki payload finansial, CSV, dan konten Print yang identik | Membutuhkan browser dan checkout pembanding `TEST_REPORTS_BASELINE`. |
| label eceran mendukung preset, ukuran desimal, validasi batch dan cetak skala fisik | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| POS roll prices, sticky footer, cart edit and draft review agree with the API on desktop and mobile | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| legacy and split HTTP parity for POS, Deposit, approval, inventory, reports and print documents | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| split runtime fails closed and restores payments, inventory and revisions after injected rollback | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| two split instances publish committed Project Management updates over SSE and deduplicate payments | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| actual split worker loss before and after commit, lost acknowledgement and retry | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| locked split mutation revalidates permissions and rolls back on database connection loss | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| split payments remain atomic on lock timeout, deadlock, request timeout and client disconnect | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| split HTTP payment state and project synchronization recover after a PostgreSQL service restart | Fixture PostgreSQL loopback Phase 2A.4. Semua skenario ini dijalankan pada job parity. |
| POS Sticker A3+ memakai media tetap di desktop dan mobile serta memulihkan edit keranjang dan draft | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| 247 SKU terurut, filter dan scroll bertahan saat saldo serta pengaturan stok disimpan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| saldo awal mempertahankan pencarian, kategori, anchor terdekat, dan akses per akun | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| sinkronisasi dua tab mengabaikan respons lama dan menunda refresh selama form opname terbuka | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| refresh gagal setelah simpan dapat dimuat ulang tanpa mengirim ulang mutasi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| header mengikuti scroll vertikal dan horizontal pada laptop serta mobile | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Mutasi Stok memuat hasil dan mempertahankan ketiga filter tanpa menimpa Daftar Bahan | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium Stock Scan: HID, pointer review, timeout retry, cross-tab stock, and print | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Stock Scan langsung aktif dan memindahkan daftar yang sama setelah enam SKU | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Stock Scan menyelesaikan antrean HID tanpa menggandakan pembacaan atau mengubah stok sebelum konfirmasi | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
| Chromium global toast, native dialog layering and transaction feedback | Membutuhkan opt-in browser dan konfigurasi suite terkait. Workflow Node berjalan tanpa browser. |
