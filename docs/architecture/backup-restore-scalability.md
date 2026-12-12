# Proposal backup dan restore dengan pemrosesan bertahap

## Batas yang ada

Backup harian menangkap `app_state` dan barcode di satu snapshot PostgreSQL dan menghitung SHA-256 kanonik. Ekspor v1 memakai scrypt, gzip dan AES-256-GCM. Restore v1 mematerialisasi payload dengan batas hasil dekompresi 100 MiB dan guard ukuran arsip terenkripsi. Pada Phase 2A.2, 20.000 order dapat dipulihkan di 1 GiB dalam pengujian sintetis. Ukuran fixture 50.000 melewati batas v1. Pertahankan guard dan reader v1. [Kode backup](../../lib/backups.js) · [Hasil Phase 2A.2](../performance/phase-2a2.md)

## Kandidat format

Ambil satu snapshot `REPEATABLE READ` dan stream serangkaian segmen domain menurut kunci dan posisi yang stabil. Sertakan order, saldo, receipt, ledger, stock, audit, metadata, barcode, konfigurasi, dan revisi dari snapshot yang sama. Sesi aktif tetap mengikuti kebijakan autentikasi sistem. Segmentasi juga perlu berlaku pada section konfigurasi besar dan file lampiran saat ukuran record melampaui limit.

Manifest berversi memuat snapshot ID, versi schema, urutan part, count record, byte logis dan tersimpan, hash, dan recovery watermark. Autentikasi manifest. Enkripsi setiap segmen dengan AEAD, nonce unik dan associated data berisi domain, snapshot ID dan nomor segmen. Verifikasi skema dan ciphertext sebelum dekompresi, batasi ukuran per record/segmen dan total, dan toleransi kompresi hanya dalam limit. Prototipe menggunakan key sintetis sementara, HKDF terpisah untuk manifest/segmen, gzip per part, AES-256-GCM, SHA-256 dan HMAC. Batas eksperimen adalah 64 row, 4 MiB logis per chunk dan 768 MiB per arsip. Header core masih memiliki limit yang sama. Integrasi key management dan durability arsip merupakan pekerjaan desain berikutnya.

## Restore, kompatibilitas dan kapasitas

| Sumber → tujuan | Jalur |
| --- | --- |
| v1 → format lama | Reader dan dekompresi v1 yang ada, dengan limit kompatibilitas. |
| v1 → prototipe split | Validasi/dekripsi v1, materialisasi di database sintetis sementara, lalu staging dan batched backfill. Batas v1 tetap berlaku. |
| v2 sintetis → split | Verifikasi manifest, baca segmen sesuai urutan, insert ke staging terisolasi, periksa cross-references dan promosikan dengan transaksi atomik. Limit dan kinerja ditelusuri di laporan. |
| v2 → aplikasi runtime lama | Restore split dahulu, rekonstruksi `app_state` dan barcode dengan fence/stop-writes, verifikasi canonical hash, perubahan setelah cutover, saldo dan versi startup, lalu pakai binary yang kompatibel. Ukur kapasitas dan downtime sebelum menerima strategi ini. |

Publikasikan manifest lengkap secara atomik setelah seluruh part durable dan snapshot sukses. Arsip terputus, part hilang, ukuran invalid, ciphertext/authentication failure dan checksum salah harus gagal sebelum pembukaan traffic. Restore yang terputus membatalkan promosi. Kandidat produksi dapat menambahkan staging dengan checkpoint segmen terautentikasi jika restore penuh memerlukan waktu yang tidak sesuai RTO. Ukur WAL, waktu transaksi panjang, temp, connection pool, dan tekanan vacuum selama snapshot berlangsung.

RPO cutover yang diusulkan adalah nol transaksi terkonfirmasi. RPO backup reguler memerlukan analisis jadwal snapshot, frekuensi operasi dan pemulihan titik waktu. RTO perlu memasukkan unduh, dekripsi, restore, validasi, rekonstruksi format lama jika diperlukan, serta smoke test kasir. Tidak ada RTO produksi terverifikasi. Ukur pada ukuran sasaran 25.000, 50.000 dan 100.000 dengan shape pembayaran, item, users, customer alias dan lampiran yang representatif.

## Media dan object storage

PO dapat menyimpan `payments[].poAttachment.dataUrl`. Thumbnail Home disimpan pada `homeCampaign.items[].thumbnail`. Periksa konfigurasi promo dan gambar katalog saat audit byte. Base64 menambah ukuran logis; kompresi dan TOAST membuat ukuran fisik berbeda. Mengeluarkan objek besar dari payload dapat membantu backup dan write amplification, sedangkan row lock transaksi memerlukan perbaikan penyimpanan terpisah. [Payment](../../server.js) · [Home Campaign](../../lib/home-campaign.js)

Jika ukuran media signifikan, proposal terpisah dapat mempertahankan URL aplikasi dengan authorization per invoice, signed URL singkat untuk objek privat, dan metadata digest, content type serta byte count. Backup harus mencatat manifest objek dan recovery watermark; ilustrasikan objek hilang, upload sebelum commit, retention, cleanup orphan tertunda, dan rollback ke data URL yang dapat diverifikasi. Harga storage dan operasi harus mengikuti ukuran dan volume akses terukur. [Harga Cloudflare R2](https://developers.cloudflare.com/r2/pricing/)
