# Manna POS Phase 2A.4 — Ringkasan untuk Owner

**Go untuk desain dan rehearsal migrasi terisolasi setelah persetujuan Owner. No-Go untuk deployment produksi.** Soak tiga jam pada 25.000 histori menyelesaikan 6.154 operasi dan 15 backup, dengan nol kegagalan, OOM dan restart. Profilnya memakai aplikasi 512 MiB/0,5 vCPU dan PostgreSQL 4 GiB/1 vCPU. Peak aplikasi 391,5 MiB menyisakan 120,5 MiB. [Jejak soak](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16660205967)

## Apa yang sudah diuji

Penyimpanan terpisah sudah dipasang di server Manna POS untuk pengujian sintetis. Kasir menggunakan alur yang sama untuk membuat pesanan, membayar, mengelola stok, dan menyinkronkan produksi. Default aplikasi tetap memakai penyimpanan lama. [PR #134](https://github.com/mpb-ui/Manna-POS/pull/134)

| Pertanyaan | Jawaban berdasarkan pengujian |
| --- | --- |
| Apakah sudah terhubung ke aplikasi lengkap? | Ya. Pengujian menggunakan server dan endpoint HTTP yang sesungguhnya dengan dua mode penyimpanan. Beberapa akses histori yang luas tetap menggunakan jalur kompatibilitas. |
| Apakah tampilan dan workflow tetap sama? | UI tidak didesain ulang. Jalur checkout, Project Management dan pencetakan diuji menggunakan handler lama. Perbaikan kecil membuat dialog Print Helper dibersihkan sebelum mencetak lewat browser. |
| Apakah harga tetap sama? | Harga dan aturan yang tercakup pada parity menghasilkan nilai yang sama, termasuk produk, varian, kuantitas, konfigurasi, finishing dan diskon yang diuji. Cakupan otomatis legacy dan split dicatat dalam laporan teknis. |
| Apakah nota lama dan histori tersedia? | Lookup nota historis, pesanan berulang, histori pelanggan, laporan dan dokumen dari record target lulus pada fixture. Rollback schema baru ke biner lama masih memerlukan rehearsal. |
| Bagaimana pembayaran, Deposit, pembatalan dan retur? | Nilai dan relasi yang diuji cocok. Retry pembayaran mengembalikan satu pembayaran dan satu tanda terima. Injeksi kegagalan diperiksa sebelum dan sesudah commit. |
| Bagaimana stok dan produksi? | Rekonsiliasi stok, Stock Scan, status item, PIC, dan reservasi lulus pada skenario sintetis yang selesai. Database menjaga order dan perubahan stok dalam transaksi yang sama. |
| Apakah Nota, Tanda Terima, SPK dan Print Helper bekerja? | Isi dokumen dan handoff Helper diuji. Printer fisik dan perangkat kasir produksi masih perlu diverifikasi. |
| Seberapa cepat perubahannya? | Pada 1.000 histori, median create 553 → 90 ms dan pembayaran 590 → 104 ms. Cart p95 turun 179 → 86 ms dan bootstrap 304 → 90 ms pada beban campuran yang sama. |
| Apakah 25.000, 50.000 dan 100.000 histori tertangani? | 25.000 lulus tiga jam. Pada 50.000, profil 1 GiB/1 vCPU menyelesaikan 474 operasi dalam sekitar enam menit. Pada 100.000, profil 2 GiB/2 vCPU juga menyelesaikan 474 operasi. p95 PIC 1,56 detik masih melewati target satu detik, dengan durasi pembuktian sekitar 6,6 menit. |
| Apakah RAM aplikasi 512 MiB cukup? | Cukup pada soak sintetis 25.000 dengan PostgreSQL 4 GiB. Pada 50.000, peak mencapai 495,8 MiB dalam uji pendek. Pada 100.000, profil ini mengalami OOM saat laporan berjalan. |
| Apakah PostgreSQL perlu resource tambahan? | Profil 256 MiB/0,1 vCPU mencapai limit pada 10.000 dan p95 beberapa jalur melewati target. Profil 1 GiB mencapai limit di 25.000. PostgreSQL 4 GiB/1 vCPU adalah profil yang terbukti pada soak 25.000. |
| Apakah shared lock tersisa? | Ya. Invoice, stok dan transaksi keuangan masih berbagi lock. Benchmark mencatat waktu tunggu dan durasi kerja setelah lock. |
| Apakah backup dapat dipulihkan? | Restore ke database sintetis kosong memverifikasi 100.097 order, 98.106 mutasi stok, checksum, saldo stok dan Deposit setelah login. Ekspor V1 masih dibatasi 100 MiB. |
| Apa risiko tersisa? | Volume dan komposisi database produksi, satu shift penuh, dan perangkat cetak fisik belum terverifikasi. Histori besar menambah kerja laporan dan query customer. Menerapkan split pada produksi memerlukan cutover dan rollback lintas format yang menjaga transaksi. |
| Apa pekerjaan yang disiapkan untuk Phase 2A.5? | Pemetaan hasil normalisasi lama, backfill, rekaman perubahan sesudah snapshot, fencing ketika cutover, Backup V2 terverifikasi, dan rollback yang menjaga transaksi yang sudah commit. |
| Apakah siap masuk migration engineering? | Ya untuk desain dan rehearsal terisolasi setelah persetujuan Owner. Angka kapasitas produksi dan kriteria rilis masih perlu diverifikasi. |

<!-- Owner decision -->

## Rekomendasi resource untuk pengujian lanjutan

Untuk rehearsal 25.000, gunakan profil aplikasi 512 MiB dan PostgreSQL 4 GiB yang lulus soak. Pada 50.000, menambah CPU dari 0,5 ke 1 vCPU dengan RAM aplikasi tetap 1 GiB menurunkan p95 cart dari 822 ke 51 ms. Pada 100.000, 2 GiB menyediakan headroom, dan 2 vCPU menurunkan p95 bootstrap dari 901 ke 310 ms. Efek pertumbuhan histori masih terlihat pada PIC, report dan query customer.

Rekomendasi resource tersebut berlaku untuk lingkungan uji. Status production migration dan deployment **Not Authorized**.

<!-- End owner decision -->

[Angka lengkap dan bukti](./phase-2a4.md) · [Kebutuhan migrasi dan rollback](../architecture/split-storage-migration-readiness.md)
