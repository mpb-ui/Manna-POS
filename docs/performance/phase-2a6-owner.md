# Phase 2A.6 — Ringkasan Owner Manna Print

**Rekomendasi No-Go untuk produksi.** Pada data sintetis 25.096 order, migrasi offline sampai order dan pembayaran pertama di split storage tercatat **65,05 detik**. Restore Backup V2 dari arsip lokal lulus setelah database sumber dihapus. Arsip yang diuji tidak memuat satu order dan pembayarannya yang masuk setelah snapshot. Waktu dan batas ini penting untuk menentukan jadwal, paket Render, dan cara pemulihan data.

| Pertanyaan | Jawaban |
| --- | --- |
| 1. Berapa jumlah order di Manna POS? | Belum terverifikasi. Akses read-only dari konektor terblokir allowlist PostgreSQL. Perkiraan 20.000 transaksi adalah histori bisnis Manna Print. |
| 2. Berapa besar database produksi? | Render menampilkan 14% terpakai dari disk 1 GB. Ukuran dokumen JSON, ukuran tiap tabel dan porsi lampiran belum terukur. |
| 3. Apakah split storage siap digunakan? | Runtime dan pemindahan data lulus di lingkungan sintetis. Validasi Render staging dan gerbang rilis produksi masih terbuka. |
| 4. Apakah histori lama tetap tersedia? | Nota lama dapat dibaca setelah simulasi cutover dan restore. Data produksi sendiri belum diuji. |
| 5. Apakah harga, pembayaran, Deposit dan stok tetap identik? | Nilai transaksi yang diuji cocok. Pengujian juga mencocokkan tanda terima, saldo Deposit, stok dan izin pengguna. |
| 6. Apakah aplikasi responsif selama 10 jam? | Belum terbukti. Uji campuran 36 detik menyelesaikan 54 permintaan tanpa gagal atau terlewat. |
| 7. Apakah seluruh resource punya headroom? | Terukur selama 180 detik. Profil 25.096 order lulus pada aplikasi 2 GiB dan PostgreSQL 4 GiB. Profil PostgreSQL 256 MiB gagal ambang headroom. |
| 8. Apakah web 512 MiB cukup? | Web 512 MiB lolos pada 1.096 order dengan PostgreSQL 1 GiB. Pada konfigurasi produksi saat ini, PostgreSQL 256 MiB mencapai 96,3% walau seluruh request selesai. Kapasitas satu shift belum terverifikasi. |
| 9. PostgreSQL mana yang direkomendasikan? | Gunakan 1 vCPU / 4 GiB untuk uji satu shift. Profil tersebut sudah lulus uji pendek 25.096 order. Paket akhir mengikuti bukti data dan beban aktual. |
| 10. Berapa disk yang direkomendasikan? | 5 GB untuk skenario uji, ditambah kapasitas pemulihan yang dihitung terpisah. Uji cgroup 25.096 order mencatat puncak PGDATA 1.192,55 MiB, termasuk WAL. |
| 11. Perlu temporary upgrade? | Belum diputuskan. Ukur profil operator dan restore dahulu. Render mendukung perubahan compute, sementara disk yang dinaikkan tetap bertambah. |
| 12. Berapa estimasi biaya bulanan? | Skenario uji aplikasi 2 GiB, PostgreSQL 4 GiB dan disk 5 GB berjumlah US$81,50 per bulan untuk compute dan disk. |
| 13. Berapa tambahan biaya? | Tambahan US$68,20 per bulan dibanding estimasi list price saat ini US$13,30, di luar workspace dan biaya lain. |
| 14. Berapa waktu migrasi yang terukur? | 25,92 detik pada 10.096 order dengan transaksi legacy sebelum penutupan, dan 65,05 detik pada 25.096 order dengan histori legacy yang sudah ada. |
| 15. Berapa waktu perlu disiapkan? | Cadangkan 30–60 menit setelah 18.00 WITA atau hari Minggu. Ini waktu persiapan untuk verifikasi dan rollback, termasuk jika pemeriksaan melambat. |
| 16. Apakah kasir berhenti melayani? | Penulisan order, pembayaran dan perubahan stok dihentikan sementara selama cutover offline. Tim perlu jadwal dan arahan operasional yang disetujui. |
| 17. Apakah transaksi sebelum cutover konsisten? | Pada rehearsal, transaksi yang sudah dikonfirmasi tetap tersedia setelah switch dan lolos rekonsiliasi. Produksi masih membutuhkan uji tersendiri. |
| 18. Apakah rollback aman setelah transaksi baru? | Rehearsal mempertahankan transaksi dengan runtime split yang kompatibel dan database split yang sama. Jangan pilih binary produksi legacy setelah cutover. |
| 19. Release mana untuk fallback? | Commit 5aeafcb sudah diuji pada database split yang sama dan mencakup perbaikan backup terjadwal. Staging masih harus memvalidasi artefak rilis yang akan dipasang. |
| 20. Apakah Backup V2 sudah independen? | Emulator S3 lulus restore tanpa database sumber dan tanpa arsip lokal awal. Akses S3 terisolasi dan restore dari bucket R2 staging masih harus diverifikasi. |
| 21. Apakah Backup V1 lama tetap bisa pulih? | Ya di pengujian sintetis. Format lama dan batas dekompresinya dipertahankan. |
| 22. Berapa waktu pemulihan? | Restore lokal 25.096 order **12,99 detik**, di luar pengambilan arsip dari storage eksternal, penyediaan server dan persetujuan. |
| 23. Berapa recovery gap? | Archive-only menyisakan satu order dan pembayarannya setelah snapshot. Replay WAL lokal memulihkan keduanya sampai titik yang diminta. RPO dan RTO Render belum terukur. |
| 24. Apakah PITR tersedia? | Recovery Render pada database produksi menampilkan jendela PITR 3 hari. Waktu restore dan keberhasilan pemulihan pada staging masih harus diukur. |
| 25. Apakah printer fisik sudah diuji? | Belum. Checklist mencakup iWare J82BT 80 mm, native ESC/POS, dan fallback. |
| 26. Apakah scanner sudah diuji? | Workflow sintetis ada. Perangkat scanner fisik masih memerlukan uji Owner dan staf. |
| 27. Apakah Manna Print Helper diuji di perangkat nyata? | Belum pada fase ini. Nota, Tanda Terima dan SPK tercakup dalam checklist staging. |
| 28. Apakah seluruh PR siap diintegrasikan? | PR #136 sudah terbuka sebagai draft bertumpuk di atas #135. Integrasi produksi menunggu hasil seluruh gerbang dan persetujuan terpisah. |
| 29. Apa risiko terbesar? | Jumlah data aktual, headroom selama satu shift, dan waktu recovery pada layanan staging belum terukur. |
| 30. Apakah migrasi boleh disetujui sekarang? | **Belum.** Lengkapi pengukuran dan uji produksi-terwakili, bukti recovery independen, CI final dan penerimaan perangkat sebelum keputusan Owner. |

Keputusan terpisah yang masih diperlukan meliputi upgrade, staging, storage backup, kunci, RPO/RTO, penerimaan perangkat, strategi penggabungan PR, konfigurasi deployment, jadwal maintenance, migrasi database produksi dan deployment produksi.

[Laporan teknis](phase-2a6.md) · [Matriks kesiapan](../operations/production-readiness-matrix.md) · [Estimasi biaya](../operations/production-infrastructure-sizing.md) · [Paket persetujuan Owner](../operations/phase-2a6-owner-approval.md)
