# Pengajuan pembatalan, Approval Center, dan Web Push

## Alur produksi dan keuangan

Pembatalan invoice terkonfirmasi diajukan melalui Detail Pesanan. Server menerima pengajuan seluruh invoice apabila semua item masih di Antrian Design atau Antrian Layout. Pemeriksaan mencakup status, histori perpindahan, pickup, checklist produksi fisik, dan bukti pemakaian stok. Server menolak invoice campuran jika satu item sudah diproduksi atau diserahkan. Perpindahan kembali ke tahap sebelumnya tetap memperhitungkan histori produksi.

Pengajuan tersimpan di riwayat invoice dengan status PENDING, APPROVED, REJECTED, atau WITHDRAWN. Status produksi tetap tersimpan selama PENDING. Lock berjalan di dalam transaksi yang juga mengunci pembayaran, perpindahan tahap, PIC, detail produksi, pickup, dan pembatalan langsung. Penolakan atau penarikan membuka pekerjaan dengan status sebelumnya. Pembatalan draft yang belum dibayar tetap tersedia. Koreksi administratif Owner tetap tersedia melalui Laporan dengan validasi snapshot dan audit yang sudah ada.

Owner melihat estimasi sebelum konfirmasi akhir. Approval memakai `cancelCustomerOrder()` dengan disposition `DEPOSIT`. Kredit mencakup pembayaran yang dialokasikan dan pengembalian Deposit yang digunakan. Potongan pajak aktual dibalik pada histori pembayaran. Piutang PO, uang kembalian, kelebihan yang sudah menjadi Deposit, dan diskon tidak dihitung sebagai dana baru. Invoice dengan penerimaan nol menghasilkan kredit nol. Profil pelanggan yang valid diwajibkan untuk kredit positif. Pemilihan profil untuk invoice umum diaudit dan snapshot nama serta WhatsApp tetap dipertahankan.

Approval, reversal, mutasi Deposit, jejak keputusan, dan penutupan outbox berada di satu transaksi. Invoice dan item berstatus BATAL. Alokasi bahan yang belum digunakan dilepas melalui status existing. Pengurangan atau pengembalian fisik tidak terjadi di alur approval. Format nota historis tetap memakai snapshot, termasuk penanda pembatalan. Koreksi omzet tetap dicatat pada tanggal pembatalan dan transaksi pengganti menggunakan saldo pelanggan melalui checkout existing.

## Akses dan sinkronisasi

Hak mengajukan, menarik, mereview, menyetujui, menolak, membaca notifikasi, dan mengelola perangkat terpisah. Kasir melihat pengajuannya sendiri. Owner menerima hak approval dan Notification Bell. Phase 2 dapat memperluas aturan role yang memenuhi syarat dan memberi izin review, approve, atau reject secara terbatas. Hak pengelolaan Deposit dan koreksi Laporan mempunyai izin sendiri.

Satu Notification Bell memakai vektor Figma 24 px dengan garis putih 2 px. Badge merah `#FF291B` dan angka Inter 10 px mengikuti referensi. Navbar tetap setinggi 56 px. Dropdown dan Approval Center dibuka di atas halaman aktif. Badge menghitung pengajuan PENDING. Membaca item maupun menutup snackbar mempertahankan jumlah tersebut. [Figma Node 101:4254](https://www.figma.com/design/cZLMEUGM2E1IfwdW67zr11/Manna-POS?node-id=101-4254&t=1w5Mh1Eb9j7NSr6n-11)

![Perbandingan Figma, navbar sebelum perubahan, dan dua state Notification Bell](cancellation-notification-bell.png)

Project Management memakai koneksi SSE yang sama untuk tahap produksi dan pengajuan. Halaman lain memakai koneksi SSE dengan scope notifikasi. Proyeksi in-memory diperbarui setelah commit dan menghitung pengajuan aktif tanpa membaca database per koneksi. Event berisi referensi pengajuan, revisi, dan ringkasan yang diizinkan. Event produksi hanya membawa penanda lock. Session expiry, logout, dan perubahan izin diperiksa melalui broadcaster existing. Rekoneksi mengambil snapshot dan keputusan yang terlewat melalui Data Revision Tracking.

## Web Push

Manifest dan service worker menangani pemasangan dan notifikasi. Service worker tidak memasang handler cache untuk aplikasi atau transaksi. Push mengirim ID pengajuan yang stabil dengan pesan umum. Ketika notifikasi diterima, service worker memeriksa bahwa sesi masih berhak dan pengajuan masih aktif. Klik membuka review yang terautentikasi di tab terkait.

Sebelum migrasi aditif, server memverifikasi backup JSONB dengan tag `cancellation-web-push-v1`. Perangkat dan outbox tersimpan di PostgreSQL. Catatan pengajuan dan notifikasi persisten berada di snapshot invoice. Outbox menyimpan ID notifikasi, versi subscription, attempt, waktu retry, lease, dan hasil terakhir. Maksimal empat pengiriman berjalan serentak dengan backoff hingga lima percobaan. Provider 404 atau 410 menonaktifkan perangkat. URL subscription dibatasi ke provider HTTPS yang didukung. Pengiriman dilakukan di luar transaksi kasir.

### Pengaturan di Render

1. Siapkan kunci VAPID terpisah untuk staging dan production melalui CLI `web-push` yang sudah terpasang. Simpan hasil di tempat pribadi dengan akses terbatas.

   ```sh
   umask 077
   manna_vapid_file="$(mktemp /tmp/manna-vapid.XXXXXX)"
   npx --no-install web-push generate-vapid-keys --json > "$manna_vapid_file"
   ```

2. Tambahkan `WEB_PUSH_ENABLED=true`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, dan `VAPID_SUBJECT` pada Environment layanan yang sesuai. Subject memakai `mailto:` operasional atau URL HTTPS. Masukkan kunci privat dari penyimpanan aman dan gunakan kembali pada restart.
3. Setelah rilis yang disetujui, aktifkan perangkat di staging dan jalankan **Kirim Notifikasi Percobaan**. Konfirmasi notifikasi sistem dan tautan review dengan aplikasi tertutup.
4. Saat rotasi kunci, siapkan pasangan baru dan daftarkan ulang perangkat melalui toggle Web Push. Notifikasi dalam aplikasi dan approval tetap tersedia tanpa konfigurasi VAPID.

[Pengaturan environment di Render](https://render.com/docs/configure-environment-variables) · [Dokumentasi Web Push](https://github.com/web-push-libs/web-push)

### Aktivasi perangkat

- Desktop dan Chrome Android. Login Owner melalui HTTPS, buka menu profil → Pengaturan Notifikasi, aktifkan Web Push, beri izin, lalu kirim notifikasi percobaan. Jika izin sebelumnya ditolak, ubah izin situs di browser dan buka pengaturan kembali. [PushManager di MDN](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)
- iPhone dan iPad. Buka Manna POS di Safari, pilih Bagikan → Tambah ke Layar Utama, buka dari ikon tersebut, lalu login dan aktifkan Web Push. [Panduan WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
- Perangkat dapat dicabut dari Pengaturan Notifikasi. Logout menonaktifkan perangkat yang terikat ke sesi itu. Pengiriman memeriksa kembali masa berlaku sesi dan izin approval.

## Verifikasi dan batas pengujian

Staging lokal menggunakan data fixture dan PostgreSQL terisolasi. Tes API memeriksa lock bersamaan dengan produksi dan pembayaran, retry approval, rollback saat kredit gagal, DP, lunas, PO, Deposit, potongan pajak, histori, serta saldo dan laporan invoice pengganti. Tes Chromium menjalankan alur Owner, Kasir, dan Operator pada sesi terpisah. Pengujian outbox mengirim melalui adapter simulasi dan memverifikasi pencabutan, kedaluwarsa, retry, dan pemulihan.

Pengiriman lewat perangkat fisik dan tampilan native Windows atau macOS memerlukan verifikasi staging dengan perangkat yang tersedia. Sesi Chromium lokal dan simulasi pengiriman menguji aplikasi dan dispatcher. Konfigurasi production serta VAPID di Render menunggu persetujuan rilis.

### Benchmark staging lokal

Setiap baris memakai 24 sampel sesudah lima transaksi pemanasan. Angka di setiap sel menunjukkan p50 dan p95. CPU dihitung dari selisih pemakaian proses Node selama request. RSS adalah sampel total memori proses, termasuk heap dan cache yang sudah terisi. Pengukuran pembayaran sebelum dan sesudah menggunakan beban transaksi yang sama. Baris pengajuan dan approval diukur pada invoice dengan riwayat pembatalan yang bertambah.

| Operasi | HTTP (ms) | Query PostgreSQL | CPU (ms) | RSS (MiB) |
| --- | ---: | ---: | ---: | ---: |
| Pembayaran main sebelum fitur | 39,82 / 71,79 | 6 / 6 | 19,08 / 68,10 | 221,92 / 281,08 |
| Pembayaran setelah fitur | 39,92 / 48,34 | 6 / 6 | 19,96 / 37,58 | 237,02 / 290,57 |
| Ajukan pembatalan | 43,95 / 68,41 | 6 / 6 | 19,35 / 46,99 | 280,44 / 305,45 |
| Setujui pembatalan | 45,06 / 72,16 | 7 / 7 | 20,73 / 33,44 | 283,81 / 308,95 |

Uji tiga sesi Chromium mengukur satu koneksi aktif per sesi pemilik, termasuk saat berpindah ke Project Management. Benchmark lokal perubahan badge mengukur p50 3 ms dan p95 7 ms dari publikasi setelah commit ke perubahan DOM pada 24 sampel. Timestamp produksi dan latensi lintas jaringan memerlukan pengukuran terpisah. Dispatcher menggunakan pool existing dan satu klaim per batch hingga empat pekerjaan. Enqueue Web Push yang dikonfigurasi menambah satu statement dalam transaksi pengajuan. Latensi provider fisik belum diukur.

## Pemulihan

Ambil backup sebelum rilis dan verifikasi backup migrasi. `WEB_PUSH_ENABLED=false` menonaktifkan pengiriman sistem sambil mempertahankan pengajuan, SSE, dan Approval Center. Setelah ada pengajuan PENDING, gunakan commit pemulihan yang tetap menghormati lock dan memungkinkan pengajuan aktif diselesaikan. Build sebelum fitur ini belum mengenali lock pengajuan. Pertahankan ledger dan audit permintaan yang telah diputuskan ketika memulihkan aplikasi.
