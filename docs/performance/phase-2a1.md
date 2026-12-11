# Phase 2A.1 — Startup, Write Path, and Memory

## Audit sebelum implementasi

Basis pengujian Phase 2A adalah `fce62571e8f1de1e604853a3d23bdacaca5f192b`. Phase 0 memakai `737e37de3d43af0f900a921d0a8160cd848422aa`. Benchmark memakai data sintetis dan cgroup aplikasi 512 MiB / 0,5 vCPU.

| Jalur | Alokasi dan dependensi pada Phase 2A | Arah perubahan |
| --- | --- | --- |
| `Store.init` | `SELECT data FOR UPDATE` mengirim seluruh JSONB untuk mengecek marker migrasi, barcode, akses dan revisi. | Baca proyeksi persiapan. Jalankan jalur lama dan backup migrasi apabila versi atau data pendukung belum lengkap. |
| Startup Owner dan katalog | `Store.mutate` mengambil state lagi, menyimpan perbandingan JSON, dan menormalkan histori sebelum pemeriksaan akun. | Simpan bukti bahwa normalisasi startup sudah selesai secara atomik. Aktifkan jalur restart setelah marker dan akun terverifikasi. |
| Backup harian | Baca dokumen lengkap, hitung SHA-256 JSON kanonis, serialisasikan kembali, lalu decode hasil simpan untuk verifikasi. Jalur ini berjalan saat startup dan setiap jam. | Salin snapshot konsisten di dalam PostgreSQL dan hitung checksum yang kompatibel dengan membaca elemen dalam batch terbatas. |
| Kebijakan PIN Owner | Pemeriksaan versi dan backup sebelum migrasi membaca seluruh state. | Ambil versi, akun, dan audit yang relevan. Pertahankan verifikasi backup pemulihan dan tulis before-image dengan SQL. |
| Login | Sesudah verifikasi PIN, seluruh state dikunci, didekode dan diserialisasi untuk `lastLoginAt`. | Pertahankan revalidasi akun dan lock transaksi dengan proyeksi akun. |
| PIC | Mutasi memerlukan order tertentu, PIC, aktivitas, dan otorisasi. Jalur umum juga memuat order lain, stok, pembayaran dan audit. | Tulis order dan aktivitas terkait di bawah lock yang sama. Verifikasi versi revisi dan pengiriman event Project Management. |
| Status, Master Data, stok dan pembayaran | Jalur umum memanggil normalisasi, snapshot perbandingan per bagian, mutasi, lalu commit. Transisi produksi bisa mengonsumsi stok. Simpan/pembayaran memakai reservasi, invoice, dan ledger. | Pertahankan akses penuh untuk operasi dengan dependensi silang. Ukur waktu baca di bawah lock, perbandingan, tulis, dan commit. |
| Cache POS | Versi row dipakai untuk quote, katalog, bootstrap, dan akun sesi. Versi menangkap perubahan HPP, SKU, stok, dan izin di luar counter publik. | Pertahankan token konservatif bagi dependensi yang belum dapat dibuktikan aman. |

Pada trace 25K, pembacaan pertama `Store.init` menaikkan RSS kandidat sekitar 106,9 → 499,9 MiB dan external 5,3 → 202,8 MiB. Proses gugur saat mutasi startup berikutnya. Snapshot POS belum terisi. Pada 10K, kandidat mencapai peak cgroup 457,8 MiB, peak RSS 522,0 MiB, dan external maksimum 160,9 MiB. PIC p50 8.755,1 ms, status 5.525,8 ms, dan stok 9.328,6 ms pada workload yang kehilangan satu slot create. Angka memberi batas alokasi sejak awal. Timing GC dan memori cgroup memerlukan observasi sendiri.

`structuredClone` utama pada jalur PostgreSQL berada pada konfigurasi default, snapshot cache yang dipakai request, serta pembanding inventory dalam mode penyiapan saldo aktual. Mutasi umum PostgreSQL menggunakan object hasil decoding sebagai draft dan menyimpan JSON sebelum/sesudah untuk mendeteksi patch. Mode memory-dev menyalin state. Alokasi saat baca dan serialisasi lock berbeda dari retensi cache.

Akses agregat produksi sebelumnya ditolak ACL. Skala sintetis dipakai sampai metadata read-only tersedia. Perkiraan 20.000 transaksi toko bukan jumlah order di database. [Readiness Phase 2A](./phase-2a.md)
