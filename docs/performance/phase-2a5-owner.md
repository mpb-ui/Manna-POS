# Manna POS — Ringkasan Owner Phase 2A.5

**Rekomendasi.** Ajukan [PR #135](https://github.com/mpb-ui/Manna-POS/pull/135) untuk review. Phase 2A.6 bisa dipertimbangkan untuk kesiapan dan pengujian terisolasi setelah persetujuan Owner. **Migrasi dan deployment production tetap No-Go.**

Pengujian sintetis menggunakan PostgreSQL 4 GiB dan 1 vCPU. Di 25.096 order, jalur offline berhenti menerima write selama 34,04 detik hingga order dan pembayaran pertama selesai di split storage. Di 20.096 dan 25.096 order, jalur online gagal karena PostgreSQL kehabisan memori saat masih memakai jalur transaksi legacy. Akses agregat PostgreSQL production diblokir oleh allowlist eksternal. Skala dan komposisi data toko belum terverifikasi.

| Pertanyaan Owner | Jawaban berdasarkan hasil |
| --- | --- |
| 1. Apakah seluruh data bisa dipindahkan tanpa kehilangan transaksi? | Ya pada data sintetis yang diuji. Salinan diperiksa per record, termasuk urutan, nota, pembayaran, Deposit, stok, file, dan hak akses. Kesetaraan data production belum diuji. |
| 2. Apakah kasir tetap bisa melayani selama persiapan? | Jalur online menyelesaikan transaksi saat jurnal, backfill dan replay berjalan pada 10.096 order. Biaya transaksi naik. Untuk skala yang lebih besar, hasil uji mendukung penyiapan jadwal offline. |
| 3. Berapa lama backfill? | Pada 25.096 order offline, backfill 2,38 detik dan snapshot 8,31 detik. Pada 10.096 order online, tahap backfill sekaligus aktivitas kasir 23,22 detik. |
| 4. Berapa lama toko harus berhenti menerima transaksi? | Jeda uji offline 27,88 detik pada 20.096 order dan 34,04 detik pada 25.096 order. Waktu toko sesungguhnya belum diukur. |
| 5. Apakah downtime dalam hitungan menit sudah terbukti? | Ya pada profil sintetis. Waktu 34,04 detik di bawah target uji lima menit. Jendela produksi juga harus menampung verifikasi, pengalihan trafik dan cadangan waktu pemulihan. |
| 6. Apakah bisa dilanjutkan setelah server crash? | Ya pada uji restart PostgreSQL dan putus koneksi. Operator melanjutkan dari transaksi terakhir yang sudah menyimpan data dan checkpoint. |
| 7. Apakah transaksi selama migrasi tetap tercatat? | Ya pada skenario online yang lulus. Order dan pembayaran yang diterima sebelum fence tertangkap di jurnal dan diverifikasi di split storage. |
| 8. Apakah rollback tetap bisa setelah transaksi baru? | Ya dengan binary Phase 2A.4 yang kompatibel dengan split storage, dengan tetap memakai database split yang sama. Transaksi baru yang sudah tercatat tetap ada. |
| 9. Apakah tombol rollback Render biasa cukup? | Rollback layanan hanya aman jika binary yang dipilih mendukung layout database saat itu. Binary production legacy tidak mendukung split. Pilih dan uji versi kompatibel terlebih dahulu. |
| 10. Apakah Backup V1 lama masih bisa dipulihkan? | Ya. Pemulihan legacy dengan alat lama dan migrasi berikutnya ke split lulus. Batas dekompresi 100 MiB tetap berlaku. |
| 11. Apakah Backup V2 menangani 100.000 order? | Ya. Uji split-native memulihkan 100.096 order dan 298.353 record, lalu menjalankan POS dan membaca nota lama. |
| 12. Apakah Backup V2 tersimpan durable dan terenkripsi? | Ya pada penyimpanan lokal terisolasi. Segmen terenkripsi diverifikasi sebelum manifest diterbitkan secara atomik. R2, penyimpanan di lokasi lain, rotasi kunci, dan pengambilan dari lokasi cadangan belum diuji. |
| 13. Berapa lama recovery? | Pada 100.096 order, restore dan verifikasi database 52,63 detik, lalu startup dan smoke test 27,49 detik. Waktu mencari kunci, mengambil arsip dan menyiapkan database perlu dihitung untuk recovery production. |
| 14. Apakah nota lama, pembayaran, Deposit dan stok tetap identik? | Pada dataset sintetis yang lulus, pemeriksaan per record cocok. Pengujian V2 tambahan mencakup saldo Deposit positif, tanda terima pembayaran, hasil stok dan barcode. |
| 15. Berapa RAM aplikasi yang diperlukan? | Minimum belum terbukti. RSS aplikasi yang tersampel mencapai 582,0 MiB di skenario offline 25.096 order dan 2.037,8 MiB saat smoke recovery 100.096 order. Angka ini bukan kebutuhan RAM harian POS. |
| 16. Berapa RAM PostgreSQL yang diperlukan? | Profil 4 GiB lulus untuk jalur offline 25.096 order dan recovery 100.096 order. Puncaknya masing-masing sekitar 1,25 GiB dan 3,01 GiB. Plan production PostgreSQL 256 MiB terlalu kecil untuk mengulang kedua profil uji tersebut. |
| 17. Berapa disk tambahan selama migrasi? | Database uji offline 25.096 order naik dari 29,2 MiB sebelum legacy startup menjadi 351,9 MiB setelah cutover. WAL dan penulisan sementara terukur terpisah. Peak filesystem dan kebutuhan disk production masih perlu diukur. |
| 18. Apakah perlu upgrade Render sebelum cutover? | Konfigurasi sekarang belum terbukti cukup. Prioritaskan validasi kapasitas PostgreSQL, disk, dan memori aplikasi pada data yang mewakili production sebelum menentukan paket. |
| 19. Apa risiko terbesar yang tersisa? | Transaksi legacy pada histori besar dapat menghentikan PostgreSQL. Jumlah dan ukuran data production belum diketahui. Arsip mandiri hanya melindungi sampai waktu snapshot, jadi recovery setelah kehilangan penuh database memerlukan bukti untuk transaksi yang lebih baru. |
| 20. Apakah siap masuk Phase 2A.6? | **Go untuk perencanaan dan uji kesiapan terisolasi setelah review Owner.** Tetap No-Go untuk production. Mulai dari validasi data dan kapasitas, jendela offline, backup independen, validasi rollback dan mekanisme pemulihan transaksi setelah snapshot. |

Penyimpanan file tertanam di luar JSONB seperti R2 berpotensi membantu jika pengukuran menunjukkan media mengambil porsi besar. Belum ada angka komposisi data production yang mendukung estimasi penghematannya. Beban PostgreSQL pada transaksi legacy tetap perlu ditangani tersendiri. Bukti angka, batas uji, prosedur pemulihan, dan keputusan per kontrol ada di [laporan teknis](phase-2a5.md).
