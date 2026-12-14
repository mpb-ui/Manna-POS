# Manna POS · Validasi akhir Phase 2A.6
14 Desember 2026 · WITA · [PR #136](https://github.com/mpb-ui/Manna-POS/pull/136)

**NO-GO untuk produksi. UAT perangkat dapat dimulai.** Kandidat aplikasi tetap `a3f08f8`. Commit sesudahnya menambahkan bukti, perlengkapan staging dan instruksi pengujian. Tidak ada perubahan main, Auto Deploy, skema, data atau paket produksi.

## Keputusan per pemeriksaan

| Pemeriksaan | Status dan bukti |
| --- | --- |
| Agregat produksi | **PASS**. [Kueri internal](evidence/phase-2a6/production-aggregates.json) pukul 08.53.31 mengembalikan read-only aktif. Database 33.691.327 byte, tabel app_state 6.144.000 byte, nilai JSONB utama 1.342.408 byte. |
| Migrasi dan fallback terisolasi | **PASS**. [Pengujian terkendali](evidence/phase-2a6/a3f08f8/README.md) mencakup 25.096 pesanan, 96 pekerjaan, pembayaran legacy, 50,506 detik sampai pembayaran pertama setelah penutupan, dan tiga pesanan terbaca dari build fallback. PostgreSQL 2.559,61 MiB, operator 1.077,28 MiB. Disk tersampel 900,68 MiB tanpa kuota disk keras. |
| Regresi kandidat | **PASS**. [617 lulus, 0 gagal, 57 dilewati](https://github.com/mpb-ui/Manna-POS/actions/runs/49157661682). Hasil historis tetap terpisah. |
| TLS dan cutover Render | **BLOCKED**. Sertifikat privat ditolak dengan DEPTH_ZERO_SELF_SIGNED_CERT. Verifikator berhenti sebelum SQL. Akses eksternal tertutup. Perlu endpoint dengan rantai dan nama host tepercaya, role operator terbatas serta tiga role runtime. Belum ada cutover atau fallback pada konfigurasi terkelola. |
| PITR Render | **BLOCKED pada rekonsiliasi**. [Log pemulihan](evidence/phase-2a6/render-pitr.json) menunjukkan PostgreSQL menerima koneksi setelah 38,988 detik sejak permintaan. Commit terakhir sesuai waktu penanda kedua. Kelompok pesanan, pembayaran dan stok harus diperiksa sebelum menerima hasil. Waktu ini belum membuktikan RTO operasional. |
| Backup V2 dan R2 | **PASS terbatas**. Restore lokal 9,060 detik. [Restore R2 sebelumnya](evidence/phase-2a6/r2-staging-rehearsal.json) 19,075 detik untuk 76 record. Kedua objek terbaca kembali dan SHA-256 cocok pada 14 Desember. Akses publik R2 nonaktif. Satu pesanan dan pembayaran setelah snapshot berada di luar arsip. |
| Kunci dan pemulihan terkelola | **BLOCKED**. Rotasi sintetis lulus pada kandidat, termasuk kunci lama, salah dan hilang. Belum ada bukti pemisahan penjaga kunci, pengambilan ulang versi lama dari penyimpanan rahasia atau hak S3 terpisah pada operator hosted. RPO dan RTO maksimum 60 menit belum terbukti. |
| Uji satu shift | **BLOCKED, belum dimulai**. [Validasi data](https://github.com/mpb-ui/Manna-POS/actions/runs/49188781106) lulus. Belum ada host Linux terisolasi dengan Docker, systemd, cgroup v2 dan akses 10 jam terus-menerus. [Batas job GitHub-hosted](https://docs.github.com/en/actions/reference/limits) enam jam. |
| UAT perangkat | **Staging siap, penerimaan menunggu tim**. Login, pencarian barcode dan saldo awal terverifikasi. [54 tes Helper](https://github.com/mpb-ui/Manna-POS/actions/runs/49187196292) lulus. Pengujian fisik hanya membuktikan alur perangkat di staging legacy. |
| Rilis produksi | **BLOCKED**. [Manifest](../operations/phase-2a6-release.json) menyimpan digest indeks OCI lokal. Digest registry untuk deployment, pembuktian maintenance, hasil managed dan persetujuan eksekusi belum tersedia. |

## Kesesuaian data

| Metrik | Produksi | Simulasi offline yang lulus | Data yang disiapkan untuk satu shift |
| --- | ---: | ---: | ---: |
| Pesanan | 90 | 25.096 | 25.096 |
| Pesanan aktif / pekerjaan uji | 65 | 96 | 96 |
| Produk | 361 | 280 | 460 |
| Bahan | 180 | 100 | 230 |
| Inventori | 293 | 178 | 488 |
| Pelanggan | 53 | 3.572 | 3.572 |
| Mutasi stok | 422 | 24.520 | 24.520 |

Pesanan aktif mengikuti aturan direktori pelanggan. Jumlah pekerjaan sintetis merupakan parameter beban. Angka 90 merupakan isi aplikasi pada saat kueri. Estimasi histori bisnis 20.000 transaksi belum terwakili oleh database aktif. Profil simulasi lama kurang mewakili ukuran katalog. Uji baru mempertahankan 96 order aktif dengan 84 baris per order di dua tahap produksi untuk menyediakan cukup item unik. Beban ini memperberat antrian dan tidak mengukur distribusi item riil.

## Biaya dan tindak lanjut

[Render Billing](https://dashboard.render.com/billing) menampilkan USD 0,37 untuk sumber dan USD 0,02 untuk salinan setelah keduanya dijeda. Dua web service dan database UAT tercatat USD 0,00. **Subtotal teramati USD 0,39**. Tagihan final dan alokasi biaya GitHub Actions serta R2 belum terpisah. Jangan menganggap selisih terhadap batas USD 20 sebagai saldo pasti. Estimasi produksi tetap USD 81,50 per bulan sebelum pajak, workspace dan pemakaian tambahan. Operator sementara dihitung terpisah.

Sumber, salinan dan layanan verifikasi dijeda. Pertahankan UAT hingga tim selesai. Setelah rekonsiliasi dan arsip bukti, hapus hanya resource sementara yang terdaftar. Pertahankan bucket yang sudah ada, bukti pemulihan dan semua resource produksi.

[Checklist perangkat](../operations/manna-pos-device-acceptance.md) · [Tindakan Owner](../operations/phase-2a6-owner-approval.md) · [Cutover dan rollback](../operations/production-cutover-runbook.md)
