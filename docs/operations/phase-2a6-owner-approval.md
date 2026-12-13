# Paket review Owner Phase 2A.6

**Keputusan saat ini NO-GO untuk produksi.** PR #136 bertumpuk di atas PR #135. Review ini mencakup persiapan uji dan penetapan target recovery. Produksi tetap menggunakan legacy. Persetujuan untuk cutover atau deployment akan dibahas setelah seluruh bukti tersedia.

| Kebutuhan | Tindakan Owner atau operator yang diotorisasi | Bukti yang dikembalikan |
| --- | --- | --- |
| Agregat produksi | Jalankan SQL ukuran dengan akses read-only internal yang sudah ada. Ambil total order, order aktif, produk, inventory dan jumlah domain lain dari ringkasan agregat aplikasi yang sudah tersedia. Isi hanya data yang dapat diverifikasi. | Waktu pengambilan dalam WITA, jumlah agregat, ukuran database dan tabel, serta disk tersisa dari Render. |
| Render Recovery | Buka halaman Recovery database produksi untuk memeriksa jendela PITR yang ditawarkan. Catat batas awal dan akhir yang terlihat tanpa memulai restore. Otorisasi drill PITR terpisah pada database staging sintetis. | Tier workspace, window aktual, hasil restore dan rekonsiliasi pembayaran, lag, biaya dan durasi pemulihan. |
| Backup V2 dan kunci | Konfirmasi bahwa bucket staging khusus dan tenant pemulihan terpisah dari production. Berikan kredensial S3 yang hanya berlaku untuk bucket staging kepada operator melalui kanal rahasia. Konfirmasi dua petugas yang dapat memulihkan kunci versi aktif dan versi lama. | Satu restore dari R2 staging ke database kosong yang terpisah, bukti integritas, bukti key rotation dan hasil rekonsiliasi. |
| Soak dan kapasitas | Tunjuk runner Linux terisolasi yang sudah tersedia. Jika belum ada, setujui anggaran runner sementara secara terpisah. Gunakan Docker dan cgroup v2, ruang kosong minimal 20 GB, 16 GiB RAM host dan minimal 4 vCPU untuk memisahkan limit. | Satu run 10 jam tanpa putus pada SHA kandidat. Sertakan data cgroup aplikasi, PostgreSQL dan operator, disk, WAL, temp storage, backup, restart, error, latensi dan rekonsiliasi. |
| UAT perangkat | Tunjuk kasir dan operator untuk menguji komputer Windows, iWare J82BT, scanner dan Manna Print Helper pada staging sintetis. | Checklist UAT bertanggal dan hasil nota, tanda terima, SPK, native ESC/POS, fallback, barcode serta retry. |
| Kontrol rilis | Setelah uji kapasitas dan recovery, setujui uji staging untuk role database, fence writer, maintenance, pekerjaan background, private validation, fallback terpin dan rekonsiliasi pasca-cutover. | Bukti staging pada commit final, image/digest fallback, akses operator, verifikasi database dan keputusan kesiapan. |

## Cara mengambil ukuran secara read-only

Jalankan dengan **koneksi internal read-only yang sudah diotorisasi**. Misalnya, jika koneksi tersebut tersedia sebagai profil psql, gunakan perintah berikut dari checkout PR.

~~~sh
PGSERVICE=nama_profil_read_only psql -X -v ON_ERROR_STOP=1 -f scripts/operations/production-sizing-light.sql
~~~

SQL ini membaca metadata katalog PostgreSQL. Ukuran fisik database dan tabel mencakup komponen yang dilaporkan PostgreSQL. Ukuran JSON logis dan total order pada satu dokumen belum dapat didapat dari metadata katalog. Jika angka belum tersedia di ringkasan yang diotorisasi, tandai Incomplete. Hentikan pada timeout. Bagikan angka saja melalui kanal review yang disetujui. Simpan detail pelanggan, isi JSON, URL database dan kredensial di lingkungan asal.

## Biaya untuk keputusan Owner

Mulai uji profil Render pada aplikasi 2 GiB/1 vCPU, PostgreSQL 4 GiB/1 vCPU dan disk 5 GB. List price gabungan sekitar **US$81,50/bulan**, di luar biaya workspace, backup, trafik dan pajak. Produksi tercatat pada estimasi US$13,30/bulan. Angka itu anggaran pembanding untuk pengujian kapasitas.

Gunakan runner internal bila tersedia. Contoh VM dengan 16 GiB RAM dan 8 vCPU berharga US$0,14286/jam. Dua belas jam dengan dua jam persiapan/pengumpulan bukti bernilai sekitar **US$1,71 biaya compute** sebelum biaya lain. Verifikasi region, harga saat pemesanan dan kebijakan akses sebelum memilih. [Harga Render](https://render.com/pricing.md) · [Harga VM pembanding](https://www.digitalocean.com/pricing/droplets)

## Target pemulihan yang diminta untuk direview

Usulan RPO dan RTO bencana masing-masing ≤60 menit. Backup harian memberi titik snapshot dengan interval nominal hingga 24 jam sebelum waktu publikasi atau pengulangan backup yang gagal. Uji interval 30 menit atau lebih rapat bila archive-only harus memenuhi RPO 60 menit. Tetapkan jadwal setelah mengukur beban, verifikasi dan biaya. Render PITR dan archive independen menangani skenario recovery berbeda. Keputusan RPO bergantung pada dua drill terukur dan jenis kegagalan yang disepakati.

[Runbook cutover](production-cutover-runbook.md) · [Runbook Backup V2](backup-v2-object-storage-runbook.md) · [Checklist perangkat](manna-pos-device-acceptance.md)
