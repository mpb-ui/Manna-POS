# Aktivasi cetak transaksi Native ESC/POS

Manna Print Helper 1.0.9 memakai pilihan engine lokal untuk Nota Penjualan,
Nota Ulang, bukti DP, bukti pelunasan, bukti pembayaran historis, dan Work Order.
Ketiganya diterima dari Print Job API sebagai `invoice`, `payment`, atau
`work-order`. Browser Printing, Tanda Terima Pesanan, dan label barcode memakai
jalur yang sudah tersedia.

## Jalur cetak

- Helper mengambil dokumen dari origin POS yang sudah ditetapkan, menggunakan
  kapabilitas yang hanya dapat dipakai sekali. Klaim, otorisasi, revisi pesanan,
  masa berlaku, dan status API mengikuti mekanisme sebelumnya.
- Native ESC/POS membuat satu layout dan satu stream dari dokumen yang diklaim.
  Pratinjau menggunakan raster logo, Grand Total, status pembayaran, dan nama
  customer SPK yang sama dengan stream. Teks native pada layar menggunakan
  simulasi Font A atau B sesuai kalibrasi. Tampilan fisik mengikuti firmware.
- Print memeriksa kembali settings dan antrean yang dipilih. Setelah validasi,
  pengiriman melalui Windows RAW berlangsung di background. Jika antrean hilang,
  pengguna dapat memilih printer kembali di Printer Settings dan membuka ulang
  dokumen. Pengiriman yang diterima spooler ditampilkan sebagai status spooler.
- Pengiriman sebagian atau status tidak pasti mengakhiri upaya cetak di
  pratinjau itu. Periksa perangkat dan antrean sebelum membuka ulang dokumen
  untuk mencetak lagi. Pembukaan JasperViewer dapat diminta secara eksplisit
  apabila transport memastikan belum ada data yang dikirim.
- JasperReports tetap menggunakan JasperViewer, Roboto Mono, dan Windows Print
  Dialog. Pengaturan kosong atau rusak memakai default JasperReports. Mengubah
  pengaturan saat pratinjau terbuka meminta dokumen dibuka kembali.
- Status API `opened` dikirim setelah pratinjau muncul. Klik Print dan hasil
  spooler tidak mengubah arti status tersebut.

File `%LOCALAPPDATA%\\MannaPrintHelper\\printer-settings.json` mempertahankan
schema, antrean, engine, font, profil, dan cutter. Pengaturan Native ESC/POS
yang disimpan pada versi diagnostik kini berlaku untuk cetak transaksi.
Pemasangan pertama tetap menggunakan JasperReports.

## Pengujian fisik 1.0.9

Unduh installer Windows x64, ZIP POS staging, dan checksum dari run yang sama.
Ikuti `PANDUAN-STAGING.txt` pada ZIP staging. Jalankan `Install.cmd` setelah
menutup Helper lama. `Start-Staging.cmd` menjalankan POS yang sama pada
loopback dengan data sintetis dalam memori, membuka browser khusus, dan
meneruskan kapabilitas dari tombol POS ke helper melalui alur klaim yang sama.
Adapter ini hanya tersedia pada kit uji.

| Dokumen | Pemeriksaan pada iware J82BT |
| --- | --- |
| Nota Lunas | Rp1.250.000, biaya Rp6.000 dan Rp20.000, Lunas |
| Bukti DP | Bayar Rp500.000, Sisa saat transaksi Rp750.000, Belum Lunas |
| Nota Ulang | Sudah Bayar Rp500.000, Bayar Rp750.000, Lunas |
| SPK | Customer, deadline, jumlah, detail dan catatan produksi lengkap |

Pastikan satu keluaran per klik, ukuran dan jarak sesuai cetakan yang disetujui,
serta cutter bekerja sesuai pilihan. Uji JasperReports dan Windows Print Dialog.
Setelah restart Windows, periksa pengaturan tersimpan. Laporkan hasil fisik
keempat dokumen sebelum PR #118 masuk `main`.

## Rilis dan rollback

1. Setelah uji fisik diterima, verifikasi lagi head PR #118, perubahan terbaru
   di `main`, dan CI pada calon commit merge. Squash merge PR #118 ke `main`.
2. Jalankan workflow **Manna Print Helper** pada commit hasil merge dengan
   input `publish`. Verifikasi tag `print-helper-v1.0.9`, aset unduhan dan
   checksum.
3. Setelah aset dapat diunduh, perbarui versi dan URL di
   `lib/print-helper-routes.js` melalui PR terpisah. Verifikasi auto-deploy di
   Render, endpoint kesehatan, konfigurasi unduhan, dan kompatibilitas Helper
   lama. Gunakan nota yang sudah ada dan telah diizinkan untuk smoke production.
4. Untuk instalasi kasir, tutup Helper, jalankan installer baru, buka Nota Ulang
   melalui POS, lalu periksa Printer Settings. Gunakan Font A dan profil 80 mm
   yang sudah diuji untuk iware J82BT. Simpan, buka ulang nota, dan tekan Print.
5. Jika satu perangkat bermasalah, pilih JasperReports dan buka dokumen ulang.
   Jika installer bermasalah, tahan rollout dan gunakan installer stabil
   sebelumnya. Bila web mengalami regresi, evaluasi dampak lalu gunakan
   deployment Render terakhir yang sehat sebagai referensi rollback.
