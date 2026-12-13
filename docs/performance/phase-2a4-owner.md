# Manna POS Phase 2A.4 — Ringkasan untuk Owner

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
| Apakah 25.000, 50.000 dan 100.000 histori tertangani? | Lihat status kapasitas dan durasi workload di bawah. Restore 50.000 memverifikasi pemulihan data. Kapasitas operasional diukur pada workload terpisah. |
| Apakah RAM aplikasi 512 MiB cukup? | Pada 1.000 histori RAM peak turun 214 → 159 MiB. Pada 25.000 dengan DB 1 GiB, aplikasi menggunakan peak sekitar 349 MiB dan database menyentuh batasnya. Rollout perlu bukti gabungan aplikasi dan database. |
| Apakah PostgreSQL perlu resource tambahan? | PostgreSQL 256 MiB/0,1 vCPU mencapai limit pada 10.000 dan p95 cart, bootstrap, pembayaran dan PIC melewati target. Gunakan hasil profil database di laporan teknis untuk menentukan tahap pengujian berikut. |
| Apakah shared lock tersisa? | Ya. Invoice, stok dan transaksi keuangan masih berbagi lock. Benchmark mencatat waktu tunggu dan durasi kerja setelah lock. |
| Apakah backup dapat dipulihkan? | Restore ke database sintetis kosong memverifikasi 100.097 order, 98.106 mutasi stok, checksum, saldo stok dan Deposit setelah login. Ekspor V1 masih dibatasi 100 MiB. |
| Apa risiko tersisa? | Volume dan komposisi database produksi belum terverifikasi. Laporan luas, backup besar, batas resource PostgreSQL dan kompatibilitas rollback perlu bukti tambahan. |
| Apa pekerjaan yang disiapkan untuk Phase 2A.5? | Pemetaan hasil normalisasi lama, backfill, rekaman perubahan sesudah snapshot, fencing ketika cutover, Backup V2 terverifikasi, dan rollback yang menjaga transaksi yang sudah commit. |
| Apakah siap masuk migration engineering? | Lihat keputusan berikut. Tahap migrasi memerlukan review dan persetujuan Owner. |

<!-- Owner decision -->

## Kapasitas dan keputusan sementara

Fase ini menurunkan waktu kasir dan kebutuhan RAM pada aktivitas rutin yang diuji. Pada 25.000 histori, 474 operasi selesai dengan aplikasi 512 MiB dan PostgreSQL 4 GiB. Peak aplikasi 356,9 MiB dan peak database sekitar 1,18 GiB. Profil database 1 GiB mencapai batas. Soak 15 menit pada profil 4 GiB lulus. Soak berikutnya masih berjalan.

Pada 50.000, profil aplikasi 1 GiB/1 vCPU menuntaskan 474 operasi dengan peak 576,4 MiB dan p95 cart 51 ms. Pada 100.000, profil 512 MiB mengalami OOM dan kedua profil 1 GiB melewati target RAM. Profil 2 GiB/1 vCPU menyelesaikan 474 operasi, dengan p95 POS bootstrap 901 ms dan p95 PIC 3.217 ms masih melewati target. Pengujian tersebut menetapkan batas untuk workload sintetis yang diukur. Kesetaraan produksi belum terverifikasi.

**No-Go sementara untuk migration engineering.** Split storage adalah arah arsitektur yang didukung hasil sementara. Kapasitas produksi, printer fisik, dan rollback lintas format masih perlu bukti. Migrasi serta deployment production berstatus **Not Authorized**.

<!-- End owner decision -->

[Angka lengkap dan bukti](./phase-2a4.md) · [Kebutuhan migrasi dan rollback](../architecture/split-storage-migration-readiness.md)
