# Phase 2A.3 untuk Owner Manna Print

**Arah yang disarankan adalah menyimpan order per transaksi dalam PostgreSQL yang sama. Keputusan deployment produksi tetap NO-GO.** [Studi teknis](./phase-2a3.md) · [PR #133](https://github.com/mpb-ui/Manna-POS/pull/133)

## Kecepatan dan kapasitas

| Histori awal | Bukti dari pengujian sintetis |
| ---: | --- |
| 25.000 | Prototipe menyelesaikan 437 operasi. Backup dan restore berhasil. |
| 50.000 | Prototipe menyelesaikan 437 operasi. Backup dan restore berhasil. |
| 100.000 | Prototipe menyelesaikan 437 operasi pada dua pengujian. Backup dan restore berhasil. |
| 250.000 | Satu pengujian melewatkan satu bootstrap. Pengulangan menyelesaikan 437 operasi. Kapasitas stabil masih perlu dibuktikan. |

**Apakah sistem menjadi lebih cepat?** Ya untuk jalur penyimpanan yang diuji. Pada 20.000 histori, perubahan satu timestamp memerlukan sekitar 1,53 detik pada dokumen tunggal dan 0,26 milidetik pada record terpisah. Pada saat yang sama, jurnal tulis database turun dari 17,1 MiB menjadi sekitar 2,4 KiB. Pengalaman satu shift pada aplikasi lengkap masih menjadi gate. [Profil SQL](https://github.com/mpb-ui/Manna-POS/actions/runs/48955165546)

**Apakah histori masih memperlambat sistem?** Beban tulis tunggal dan pencarian invoice jauh lebih kecil setelah pemisahan. Saat histori dan pelanggan bertambah, pembayaran, board proyek, dan pengisian ulang data quote masih melambat. Dokumen tunggal mencapai batas ukuran PostgreSQL pada bentuk fixture 100.000. Ini memberi alasan kuat untuk merapikan penyimpanan sebelum mengandalkan upgrade berkala. [Matrix benchmark](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093)

## RAM, CPU dan biaya

**Apakah penggunaan RAM berkurang?** Pada 1.000 histori, kedua layout menyelesaikan 437 operasi. Peak PostgreSQL turun dari sekitar 729 ke 147 MiB, sementara peak worker berubah dari 63 ke 62 MiB. Pengurangan terbesar terlihat pada database. RAM aplikasi lengkap masih memerlukan uji end-to-end. [Pasangan 1.000 histori](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987301)

**Apakah 512 MiB masih cukup?** Worker prototipe dengan 512 MiB dan 0,5 vCPU memakai peak sekitar 119 MiB pada 100.000 histori dengan PostgreSQL 4 GiB dan 1 vCPU. Ini membuktikan kapasitas jalur penyimpanan pada profil itu. Kebutuhan seluruh aplikasi kasir dan database live masih perlu diukur.

**Perlukah upgrade Render atau PostgreSQL?** PostgreSQL 256 MiB mencapai 239 MiB pada percobaan 10.000 dan menyisakan sekitar 17 MiB. Pengulangan pada batas yang sama melewatkan dua operasi. PostgreSQL 1 GiB dan 0,5 CPU menyelesaikan profil 10.000 pada percobaan yang diukur. Upgrade dapat memberi ruang sementara, terutama untuk database. Batas representasi JSONB dan lock bersama tetap memerlukan perubahan desain penyimpanan. [Uji PostgreSQL 256 MiB](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611238/job/150569545317) · [Uji 1 GiB](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987361)

**Berapa estimasi biaya?** Harga daftar Render untuk profil saat ini sekitar **US$13,30/bulan** untuk aplikasi, PostgreSQL, dan 1 GB disk. Kombinasi aplikasi saat ini dengan PostgreSQL 1 GiB sekitar **US$26,30/bulan**. Kombinasi aplikasi saat ini dengan PostgreSQL 4 GB dan 1 CPU sekitar **US$62,30/bulan** pada asumsi disk yang sama. Biaya 25.000, 50.000 dan 100.000 histori di produksi harus mengikuti hasil uji aplikasi utuh dan kebutuhan disk sebenarnya. [Harga Render](https://render.com/pricing) · [Rincian biaya](./phase-2a3.md#biaya-dan-kapasitas-render)

## Data kasir, pemulihan dan risiko

**Apakah histori, nota, Deposit, retur dan laporan dapat tetap sama?** Pada rehearsal 1.000 histori, semua record kembali dengan hash yang sama, termasuk relasi invoice dan contoh retur. Perbandingan Nota, SPK, Tanda Terima, laporan dan kode izin lulus setelah restore. Replay transaksi A/B memverifikasi saldo, pembayaran, receipt, stok dan nomor invoice. Linux Chromium menemukan masalah fallback cetak SPK yang juga muncul pada Phase 2A.2. Jalur nyata dari kasir sampai printer perlu lulus sebelum rilis. [Rehearsal](https://github.com/mpb-ui/Manna-POS/actions/runs/48954124093/job/150567987012) · [Replay transaksi](https://github.com/mpb-ui/Manna-POS/actions/runs/48956430242) · [Reproduksi print](https://github.com/mpb-ui/Manna-POS/actions/runs/48956430249)

**Apakah backup dapat dipulihkan dan rollback sudah dicoba?** Arsip B untuk 100.000 histori dipulihkan dalam 23,7 detik pada worker sintetis. Rollback setelah write baru lulus pada 1.000. Di atas batas dokumen JSONB lama, rollback perlu binary cadangan yang membaca format terpisah agar order baru tetap dapat digunakan. [Pemulihan](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611335) · [Proposal pemulihan](../architecture/backup-restore-scalability.md)

**Apakah R2 membantu?** Penyimpanan objek bisa membantu bila lampiran PO dan gambar kampanye memakan porsi besar. Kontribusi media produksi belum terukur. Pemindahan media dan pemisahan order menyelesaikan biaya yang berbeda. [Audit media](../architecture/backup-restore-scalability.md#media-dan-object-storage)

**Seberapa tahan prosesnya?** Uji 15 menit, satu jam dan tiga jam lulus dengan backup dan restore di tiap window. Uji tiga jam menyelesaikan 10.800 operasi dan peak worker 116,8 MiB tanpa OOM atau restart. Soak satu shift penuh 10 jam berstatus Incomplete. Pengujian ini memakai PostgreSQL 4 GiB/1 CPU dan fixture sintetis 10.000 histori. [Uji ketahanan](https://github.com/mpb-ui/Manna-POS/actions/runs/48954611335/job/150569545469)

## Perubahan dan persetujuan yang diperlukan

**Apakah schema perlu berubah dan seberapa kompleks?** Opsi B memerlukan tabel baru dan perubahan cara aplikasi membaca atau menyimpan order, receipt, Deposit dan histori stok. Format isi nota dan pajak dapat dipertahankan. Pekerjaan terbesarnya adalah memastikan seluruh jalur pembayaran, perubahan stok, permission, realtime dan backup memakai batas transaksi yang tepat. Pendekatan C dengan migrasi relasional per domain membutuhkan usaha lebih besar. [ADR](../architecture/adr-operational-historical-separation.md)

**Berapa lama downtime?** Cutover sintetis 20.000 berlangsung sekitar 0,76 detik setelah capture dan backfill. Downtime produksi juga mencakup penghentian transaksi masuk, rekonsiliasi perubahan terakhir, pengecekan kasir dan perpindahan routing. Estimasi durasi aktual perlu rehearsal pada komposisi yang mewakili produksi. Jendela yang diusulkan berada di luar 08.00–18.00 WITA Senin–Sabtu. [Rencana migrasi](../architecture/database-migration-proposal.md)

**Apakah aman digunakan harian dan apa langkah berikutnya?** Hasil mendukung pemisahan pada tahap desain dan validasi staging. Lanjutkan dengan persetujuan Owner untuk prototipe aplikasi utuh, uji dengan fixture sintetis yang disusun dari ukuran agregat terverifikasi, selesaikan masalah cetak, ukur PostgreSQL, dan buktikan rollback serta pemulihan satu shift. Perubahan produksi mengikuti persetujuan tersendiri.
