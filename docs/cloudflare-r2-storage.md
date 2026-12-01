# Penyimpanan berkas Cloudflare R2

## Cakupan

Audit dimulai dari `main` pada commit `b7eefb2`. Unggahan yang ditemukan adalah gambar PO pada `orders[].payments[].poAttachment` dan thumbnail promo pada `homeCampaign.items[]`. Keduanya menyimpan base64 dalam `app_state` PostgreSQL. Gambar produk yang ada di direktori aplikasi mengikuti deployment aset aplikasi. Perubahan ini menggunakan kolom JSONB yang sama untuk metadata dan referensi unggahan baru.

Render menjalankan layanan `manna-pos` dan PostgreSQL `manna-pos-db` di Singapore. Branch `main` memicu deploy production secara otomatis. Pemeriksaan resource menemukan satu web service dan satu database tersebut. Gunakan database terisolasi untuk staging dan jalankan branch PR tanpa menghubungkannya ke basis data production.

## Bucket dan kredensial

| Bucket | Penggunaan | Akses |
| --- | --- | --- |
| `manna-pos-production` | Unggahan production setelah disetujui | Private |
| `manna-pos-staging` | Uji R2 dengan data fiktif | Private |
| `manna-pos-backups` | Backup offsite terenkripsi pada fase berikutnya | Private |

Ketiga bucket dibuat sebagai Standard dengan lokasi APAC. Pemeriksaan API menunjukkan `r2.dev` nonaktif dan tidak ada custom domain. Aturan lifecycle bawaan production hanya membatalkan multipart upload yang belum tuntas. Penyimpanan berkas menggunakan endpoint S3 milik akun, seperti `https://<account-id>.r2.cloudflarestorage.com`, dengan region `auto`. [Dokumentasi S3 Cloudflare](https://developers.cloudflare.com/r2/get-started/s3/)

Akses Cloudflare yang dipakai untuk membuat dan memeriksa bucket menerima HTTP 403 pada API pengelolaan token akun. Pada tahap ini Owner dapat membuat token melalui **R2 → Overview → API Tokens → Manage → Create Account API token**. Pilih **Object Read & Write**, lalu **Apply to specific buckets only** dan pilih `manna-pos-staging`. Masukkan Access Key ID dan Secret Access Key langsung ke secret manager lingkungan staging. [Pengaturan R2](https://dash.cloudflare.com/4f46cbcb9ba0eac5b3f230ad42162cd0/r2/overview) · [Panduan kredensial](https://developers.cloudflare.com/r2/api/tokens/)

Gunakan token yang berbeda untuk masing-masing bucket. Saat production disetujui, token aplikasi memberi Object Read & Write hanya pada `manna-pos-production`. Fase backup memakai kredensial writer terpisah untuk `manna-pos-backups`. Kredensial recovery memakai Object Read only. Simpan setiap Secret Access Key di secret manager dan hindari menyalinnya ke repo, chat, atau log.

## Konfigurasi aplikasi

| Variabel | Nilai awal atau fungsi |
| --- | --- |
| `STORAGE_PROVIDER` | `database` secara default. Gunakan `r2` bersama flag aktif untuk unggahan R2. |
| `R2_STORAGE_ENABLED` | `false` secara default. Nilai `true` mengaktifkan unggahan baru ke R2. |
| `R2_STORAGE_ENVIRONMENT` | `staging` atau `production`. Memilih bucket yang diizinkan. |
| `R2_ACCOUNT_ID` | ID akun Cloudflare, 32 digit heksadesimal. |
| `R2_ENDPOINT` | Opsional. Default dibentuk dari ID akun. |
| `R2_BUCKET_NAME` | Harus sesuai lingkungan. |
| `R2_ACCESS_KEY_ID` | Secret manager, dengan akses hanya ke bucket yang dipilih. |
| `R2_SECRET_ACCESS_KEY` | Secret manager. |

Aplikasi memvalidasi konfigurasi saat startup. Nama layanan Render `manna-pos` mengambil konfigurasi production. Layanan Render lain dan pengembangan lokal dapat memakai staging. Endpoint loopback hanya berlaku dalam `NODE_ENV=test` untuk pengujian terisolasi. Konfigurasi aktif yang tidak valid menolak unggahan berkas dengan pesan aman, sementara POS tetap dapat melayani fungsi lain. Pembacaan referensi R2 yang sudah disimpan tetap tersedia dengan kredensial valid saat flag unggahan dinonaktifkan.

## Upload, akses, dan integritas

- Dekoder yang sama memeriksa base64, MIME, ukuran, jumlah frame, dan batas piksel. Gambar dinormalisasi menjadi WebP tanpa metadata sumber. PO dibatasi 2,5 MiB. Thumbnail promo dibatasi 1 MiB sebelum optimasi dan 96 KB setelahnya.
- Objek memakai UUID di `tenants/manna-print/purchase-orders/` dan `tenants/manna-print/promotions/`. PostgreSQL menyimpan metadata, key, ukuran, dan SHA-256. Buat key secara kondisional dan baca kembali objek untuk memverifikasi SHA-256 sebelum mencatat referensi.
- Backend melayani gambar melalui URL origin Manna POS. Sesi serta hak akses pesanan, cakupan laporan, atau visibilitas promo diperiksa pada setiap permintaan. Respons gambar bersifat private dengan `no-store`. Ukuran dan checksum diperiksa sebelum byte dikirim ke browser.
- Upload dilakukan sebelum transaksi perubahan data POS. Jika perubahan database gagal sebelum commit, aplikasi mencoba membersihkan objek baru yang belum dipakai. Jika status commit tidak pasti, objek dipertahankan dan dicatat sebagai `R2_COMMIT_UNCERTAIN`. Retry pencatatan PO tetap memakai identitas permintaan yang sudah ada. Promo memakai pemeriksaan revision yang sama dan dapat mempertahankan referensi gambar kartu yang sudah tersimpan.
- Log `R2_CONFIGURATION`, `R2_UPLOAD_FAILED`, `R2_MISSING`, `R2_INTEGRITY`, `R2_UNAVAILABLE`, dan `R2_CLEANUP_FAILED` membantu menelusuri kegagalan. Operasi S3 memakai paling banyak dua percobaan dengan batas waktu delapan detik per operasi. Key yang dicatat pada kegagalan cleanup memakai UUID. Jika upload gagal atau hasil commit belum pasti, operator dapat menelusuri key dari log sebelum melakukan tindakan apa pun pada objek.

## Backup dan rollback

Snapshot internal tetap memakai jadwal dan retensi existing. Snapshot menyimpan referensi R2 untuk berkas baru. Saat Owner mengekspor backup terenkripsi, aplikasi mengambil dan memverifikasi berkas yang dirujuk, lalu memasukkan byte ke arsip yang sama agar restore ke database kosong dapat dibuka dengan penyimpanan database. Jika objek hilang atau integritasnya gagal, ekspor berakhir dengan pesan kesalahan. Ukuran arsip mengikuti batas verifikasi backup existing. Restore dan verifikasi arsip tetap memakai [prosedur pemulihan](security-and-recovery.md#verify-and-restore).

Untuk rollback penulisan, set `R2_STORAGE_ENABLED=false` dan `STORAGE_PROVIDER=database`. Jalankan versi yang mendukung referensi R2 dan pertahankan kredensial baca yang sesuai untuk dokumen yang sudah disimpan. Kode yang hanya memahami base64 memerlukan ekspor yang sudah memuat berkas dan prosedur pemulihan yang disetujui sebelum dipakai kembali. Pengosongan bucket, pemindahan berkas lama, scheduler backup offsite, dan retensinya berada pada fase lanjutan.

## Verifikasi staging

1. Jalankan branch PR dengan database kosong yang terisolasi dari production. Gunakan token staging dan set `STORAGE_PROVIDER=r2`, `R2_STORAGE_ENABLED=true`, `R2_STORAGE_ENVIRONMENT=staging`, serta `R2_BUCKET_NAME=manna-pos-staging`.
2. Buat pesanan fiktif, unggah gambar PO, dan tambahkan produk promo dengan thumbnail. Periksa objek pada bucket staging dan periksa metadata serta SHA-256 di database uji.
3. Buka gambar dari detail pesanan dan Laporan. Unduh gambar serta Nota + PO. Masuk sebagai akun yang tidak berhak melihat pesanan atau promo dan periksa bahwa akses ditolak.
4. Ekspor backup terenkripsi, verifikasi, dan pulihkan ke database kosong kedua. Buka gambar PO dan thumbnail dalam POS hasil restore. Uji mode database dengan flag unggahan nonaktif sebelum mengajukan review production.

Pengujian otomatis menggunakan SDK S3 melalui endpoint loopback, PostgreSQL terisolasi, dan Chromium untuk preview serta PDF PO. Pemeriksaan langsung melalui Cloudflare REST API juga mengunggah dan membaca kembali fixture WebP 68 byte pada prefix `verification/pr-a/` di bucket staging. Byte yang dibaca cocok dengan referensi fixture. Uji aplikasi melalui S3 pada bucket tersebut memerlukan token terisolasi yang dibuat melalui dashboard.
