# Paket keputusan Owner Phase 2A.6

**Produksi NO-GO.** Conditional Approval mencakup validasi, staging yang sudah diotorisasi, dan penyelesaian PR #136. Gunakan profil Render yang telah dipilih. Review ini membuka akses pengujian yang tersisa sebelum keputusan eksekusi terpisah.

| Satu paket tindakan Owner | Batas dan bukti |
| --- | --- |
| Delegasikan agregat produksi | Dari koneksi internal read-only yang sudah diotorisasi, jalankan SQL di bawah. Tambahkan total order, order aktif, produk dan inventory dari ringkasan yang berizin. Kirim angka agregat dan timestamp WITA. |
| Sediakan akses staging | Tunjuk PostgreSQL Render berbayar yang terisolasi, target restore terpisah, dan kredensial S3 yang dibatasi ke bucket staging melalui kanal rahasia. Bila harus membuat instance berbayar untuk drill PITR, setujui budget staging terpisah. Verifikasi TLS, R2, PITR, rekonsiliasi, serta key custody dan rotasi. |
| Sediakan satu runner 10 jam | Tunjuk host Linux terisolasi berkapasitas 16 GiB, 4+ vCPU, dan ruang kosong 20 GB dengan Docker, systemd, dan cgroup v2. Alternatifnya setujui satu VM sementara. Contoh 12 jam untuk 10 jam soak ditambah persiapan sekitar USD 1,71 biaya compute. |
| Tunjuk kasir untuk smoke test | Satu PC Windows, scanner, J82BT, Manna Print Helper dan dokumen sintetis. Tandatangani hasil cetak, scan dan retry selama uji staging yang sama. |

Gunakan profil Render aplikasi 2 GiB/1 vCPU, PostgreSQL 4 GiB/1 vCPU, disk 5 GB, operator 2 GiB/1 vCPU. Estimasi compute dan disk **USD 81,50 per bulan**. Terima target disaster recovery RPO dan RTO masing-masing paling lama 60 menit setelah kedua drill membuktikannya. Untuk migrasi dan rollback pada database yang sama, seluruh transaksi yang sudah dikonfirmasi harus tetap tersedia.

## Agregat read-only

Jalankan dari checkout PR melalui profil psql internal read-only yang sudah diotorisasi.

~~~sh
PGSERVICE=nama_profil_read_only psql -X -v ON_ERROR_STOP=1 -f scripts/operations/production-sizing-light.sql
~~~

Hasil SQL berupa ukuran database, tabel, indeks, versi dan timestamp. Catat persentase disk dari dashboard. Ambil jumlah record dari tampilan agregat yang sudah diizinkan. Tandai angka yang belum tersedia sebagai Incomplete. Hentikan saat timeout dan bagikan hanya ukuran dan hitungan.

[Urutan rilis dan biaya](phase-2a6-accelerated-release.md) · [PITR dan Backup V2](disaster-recovery-plan.md) · [Smoke test perangkat](manna-pos-device-acceptance.md)
