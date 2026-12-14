# Manna POS · Cutover dan rollback produksi
14 Desember 2026 · **NO-GO** · Dilarang menjalankan langkah produksi sebelum persetujuan eksekusi final.

## Syarat buka jendela

- Periksa [laporan](../performance/phase-2a6-owner.md) dan [manifest](phase-2a6-release.json). Semua pemeriksaan wajib harus lulus termasuk uji managed, UAT fisik, RPO/RTO, kunci dan satu shift. Catat nama operator, pemeriksa independen dan Owner yang berwenang membuka layanan.
- Pastikan SHA main dan PR #130–#135 sesuai snapshot. Periksa perubahan setelah kandidat a3f08f8. Jangan memakai image buatan ulang dari tip dokumentasi. Verifikasi checksum ZIP dengan [skrip](../performance/evidence/phase-2a6/a3f08f8/verify.sh), kedua image dan digest registry yang benar-benar dapat ditarik dari Render. Hentikan jika ada perbedaan atau digest registry belum tercatat.
- Setelah izin eksplisit, jadwalkan 60 menit sesudah 18.00 WITA atau Minggu. Verifikasi biaya, compute aplikasi dan operator masing-masing 2 GiB / 1 vCPU, PostgreSQL 4 GiB / 1 vCPU dan disk 5 GB termasuk ruang WAL, sebelum dan sesudah migrasi. Pertahankan ruang untuk pemulihan. Jangan mengandalkan pengecilan disk sebagai rollback.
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
| COMPLETED atau RECOVERY_FENCED, termasuk ketika split_writes nol | Sesudah reopen, jangan menjalankan rollback-no-writes. Pertahankan database split yang sama. Gunakan `admission closed` dan `fence-recovery`, periksa status, pasang fallback 5aeafcb yang sudah dipin. Setelah memastikan aman, lakukan `reopen`, `admission validation`, cocokkan semua ACK dan minta persetujuan sebelum `admission open`. Binary main lama tidak mendukung layout ini. |
| Database hilang atau korup | Ikuti [prosedur DR](disaster-recovery-plan.md). Pulihkan ke target berbeda, validasi identitas dan role baru, hitung gap serta rekonsiliasi. Bila ada transaksi yang belum terjelaskan, pertahankan maintenance. |

Jangan menghapus jurnal, snapshot, kunci lama atau before-image hingga ada dua arsip independen yang telah diuji, restore baru, siklus operasional stabil, ketentuan retensi dan persetujuan cleanup produksi yang terpisah.
