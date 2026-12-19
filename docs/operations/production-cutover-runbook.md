# Manna POS · Cutover dan rollback produksi
19 Desember 2026 · **NO-GO** · Dilarang menjalankan langkah produksi sebelum persetujuan eksekusi final.

## Syarat buka jendela

- Periksa [laporan](../performance/phase-2a6-owner.md) dan [manifest](phase-2a6-release.json). Semua pemeriksaan wajib harus lulus termasuk uji managed, UAT fisik, RPO/RTO, kunci dan continuous soak sesuai deviasi Owner (2 jam + monitoring intensif 7 hari). Catat nama operator, pemeriksa independen dan Owner yang berwenang membuka layanan.
- Pastikan SHA main dan PR #130–#135 sesuai snapshot. Periksa perubahan setelah kandidat eksekutabel b980302c; head dokumentasi tidak mengganti digest kandidat. Jangan memakai image buatan ulang dari tip dokumentasi. Verifikasi checksum ZIP dengan [skrip](verify-release.sh), kedua image dan digest registry yang benar-benar dapat ditarik dari Render. Hentikan jika ada perbedaan atau digest registry belum tercatat.
- Setelah izin eksplisit, periksa jadwal, anggaran, batas sumber daya dan kapasitas pemulihan sesuai catatan privat Owner.
- Setelah persetujuan perubahan, tahan Auto Deploy, pastikan antrean deploy kosong, integrasikan berurutan dari #130 melalui #136 dan cocokkan pohon runtime dengan kandidat. Tolak build perantara. Pastikan maintenance mencakup semua instance dan klien lama.
- Jalankan dahulu seluruh prosedur pada staging managed dengan role dan target terpisah sesuai [konfigurasi operator](phase-2a6-accelerated-release.md#managed-operator-staging-gate). Gunakan endpoint yang lolos verifikasi CA dan nama host. Hak CREATEROLE pada login bawaan tidak cocok untuk operator. Rahasia hanya tersedia pada proses yang memerlukannya.

## Urutan dalam jendela yang disetujui

Setiap nama perintah berikut merupakan argumen untuk `node scripts/operations/managed-release.js` dari checkout kandidat. Simpan hasil tanpa rahasia dan jam WITA. Operator memeriksa target, identitas database, role dan layout. Jangan mengulang perintah mutasi bila ACK hilang. Periksa state persisten dan hentikan bila tidak pasti.

1. Aktifkan maintenance sebelum mengubah otoritas. Tolak penulisan baru, tunggu transaksi, backup dan lease notifikasi selesai. Hentikan seluruh penulis lama. Catat invoice, pembayaran, stok, Deposit, watermark dan revisi terakhir yang telah diakui.
2. Jalankan `verify-tls`. Bila belum terdaftar, jalankan `enrol <legacy> <split> <validation>` satu kali dengan tiga nama role sah. Jalankan `admission closed` dan verifikasi mode legacy serta admission tertutup pada hasilnya. Perintah `status` memerlukan tabel migrasi setelah instalasi. Pastikan sesi lama tidak bisa menulis. Pertahankan akses pemulihan independen.
3. Buat titik pemulihan legacy terakhir yang terenkripsi, salinan di luar database dan before-image. Uji baca menggunakan kunci terpisah. Catat hash, waktu dan identitas target. Hentikan bila ada penulisan sesudah titik tersebut atau bukti tidak lengkap.
4. Jalankan `preflight` dan pastikan tidak ada blocker. Jalankan `install` offline, periksa `status`, lalu `snapshot`. Jalankan `backfill` per batch sampai done bernilai true. Periksa progres setiap batch. Jalankan `replay` dan pastikan selesai tanpa selisih watermark. Jalankan `fence`, `cutover` dan periksa rekonsiliasi kanonis serta `status`. Jalankan `reopen` untuk layout split sambil tetap memblokir publik.
5. Jalankan `admission validation` dengan aplikasi privat di loopback dan role validation. Cocokkan transaksi terakhir, histori pertama dan terakhir, tanda terima, Deposit, pembatalan, pelanggan, stok, barcode, hak akses, revisi dan SSE. Hindari transaksi uji di produksi. Pastikan layout, UUID, role dan backup sesuai.
6. Setelah penerimaan privat oleh Owner dan operator, jalankan `admission open`, arahkan hanya image split terverifikasi dan buka akses. Periksa transaksi riil pertama beserta pembayaran dan stok tepat sekali. Uji arsip independen baru. Catat p95, error HTTP, memori, disk dan restart. Auto Deploy tetap ditahan hingga ada persetujuan pengaktifan kembali.

## Penghentian dan rollback

Bila fase tidak pasti, periksa status sebelum tindakan berikutnya dan jangan kembali ke legacy bila mungkin sudah ada commit split. Tutup akses bila ada mismatch, penulis tak dikenal, anomali biaya atau pembayaran, sertifikat ditolak, OOM, restart, sumber daya melampaui batas atau waktu tidak cukup. Jangan membuka layanan hanya karena waktu habis.

| Titik kegagalan | Tindakan |
| --- | --- |
| Sebelum otoritas split | Pertahankan legacy, periksa status dan checkpoint. Hanya pulihkan akses legacy bila otoritas tunggal, hash, saldo, izin dan kompatibilitas terbukti. |
| CUTOVER_COMPLETE sebelum reopen | Tutup admission dan hentikan penulis. Hanya jika mode split masih fenced, split_writes nol dan guard mengizinkan, gunakan `rollback-no-writes`. Verifikasi before-image, layout dan seluruh ACK sebelum membuka legacy dengan persetujuan. Bila guard menolak, ikuti baris berikutnya. |
| COMPLETED atau RECOVERY_FENCED, termasuk ketika split_writes nol | Sesudah reopen, jangan menjalankan rollback-no-writes. Pertahankan database split yang sama. Gunakan `admission closed` dan `fence-recovery`, periksa status, pasang fallback c7c8fc4 yang sudah dipin. Setelah memastikan aman, lakukan `reopen`, `admission validation`, cocokkan semua ACK dan minta persetujuan sebelum `admission open`. Binary main lama tidak mendukung layout ini. |
| Database hilang atau korup | Ikuti [prosedur DR](disaster-recovery-plan.md). Pulihkan ke target berbeda, validasi identitas dan role baru, hitung gap serta rekonsiliasi. Bila ada transaksi yang belum terjelaskan, pertahankan maintenance. |

**Checkpoint hosted terkini (19 Desember 2026, 16:06:48 WITA):** cutover, private validation, corrected soak dan hosted same-database fallback lulus. Pemeriksaan read-only membuktikan state persisten `RECOVERY_FENCED`, 400 ACK pembayaran + sentinel kandidat utuh, 6 release guard aktif dan counter journal legacy digantikan sesuai desain. Fallback immutable memvalidasi privat tanpa mengubah 53.022 business record sebelumnya, kemudian mencatat satu paid ACK, merekonsiliasi seluruh ACK dan kembali `closed`/`RECOVERY_FENCED`. Tidak ada rollback ke legacy. Recovery point pasca-ACK terakhir belum tersedia pada provider; RPO/RTO masing-masing ≤60 menit pada target terpisah masih wajib dibuktikan. Fresh R2 custody A/B: Owner menyimpan kedua key secara independen, inject terpisah di environment Writer dan Reader branch validation yang dibatasi; jangan melemahkan guard loopback disposable. Tidak ada klaim restore arsip historis. Owner belum mengotorisasi langkah produksi.
