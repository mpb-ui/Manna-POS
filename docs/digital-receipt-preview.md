# Digital Preview dan Salin Gambar

Pada 1.0.9, Native Preview menyimulasikan lebar karakter firmware pada kisi
monospace dan gambar biner. Digital Preview 1.0.10 menyusun ulang teks
proporsional dari payload Print Job API. Perataan kolom dan titik dua memakai
lebar glyph. Renderer digital memakai logo nota Manna 1398 × 223 dari aset yang
sudah dibundel, dengan alpha asli dan tinta hitam.

## Pratinjau dan jalur cetak

Nota Penjualan, Nota Ulang, Bukti DP, Bukti Pelunasan, dan bukti pembayaran
historis dibuka dalam Digital Preview. Selector Thermal Preview memperlihatkan
simulasi Font A/B atau JasperViewer sesuai engine. Kedua mode memakai dokumen
yang sama dalam satu jendela. Zoom digital dan posisi scroll disimpan selama
jendela terbuka.

Tombol Print tetap memakai engine, antrean, profil, dan cutter dari Printer
Settings. Pengaturan baru berlaku saat dokumen dibuka kembali. Jalur Native
tetap menggunakan perintah ESC/POS dan Windows RAW. Jalur JasperReports tetap
menggunakan Windows Print Dialog. SPK memakai pratinjau existing.

Salin Gambar dan Ctrl+Shift+C menyalin nota penuh dari renderer digital.
Lebar awal 380 piksel logis dirender ulang pada 3× untuk gambar RGB lebar
1140 piksel. Zoom dan ukuran jendela berlaku untuk tampilan layar. Layout
diukur sekali per nota. Salinan dihasilkan dalam worker terpisah, secara lokal,
lalu ditulis ke clipboard sebagai gambar Windows.

Untuk nota yang melampaui batas alokasi gambar, Helper meminta konfirmasi
salinan utuh pada 2× atau 1×. Jika seluruh nota masih terlalu besar pada 1×,
Helper menampilkan pesan. Kegagalan digital menyisakan Thermal Preview dan
jalur Print. Gambar dapat dikompres oleh aplikasi penerima.

## Font yang dibundel

IBM Plex Sans diambil dari arsip resmi [IBM Plex Sans @1.3.6](https://github.com/IBM/plex/releases/tag/%40ibm/plex-sans%401.3.6).
Ketiga file berasal dari folder `fonts/complete/ttf` pada rilis.
`OFL.txt` berisi lisensi SIL Open Font License 1.1 asli. Font dirender dari
classpath dengan `Font.createFont()`. Manifest PostScript resmi adalah
`IBMPlexSans`, `IBMPlexSans-SmBld`, dan `IBMPlexSans-Bold`.

| Resource | Weight | SHA-256 |
| --- | ---: | --- |
| IBMPlexSans-Regular.ttf | 400 | `b47ebd72b5ce53b60f909033ff84d6fc12358cc147e2981f8c321ad3f36246b6` |
| IBMPlexSans-SemiBold.ttf | 600 | `c51119b25f4a296da2b66edf3201b9aa1735091ed7efc1fca0313346f3851a4d` |
| IBMPlexSans-Bold.ttf | 700 | `22f59d358e8b9b9fb38ac6ee26a7ea7263ffa1c89a9056c101acff5add91f5d6` |
| OFL.txt | | `91c25c350d3cac39da2736d74f7ba37ef648f5237a4e330a240615bc8d8c4360` |

## Verifikasi

Workflow Windows mengunduh installer 1.0.9 yang dipublikasikan. Sembilan
payload klaim sintetis dibandingkan byte-per-byte untuk Font A dan B,
cutter aktif dan nonaktif, profil J82BT 576 dot pada PC437 dan PC850, serta
dua sampel kalibrasi sempit dan lebar. Bukti disertakan dalam
`digital-preview/escpos-byte-comparison.txt` pada artefak Windows.

Pengujian clipboard menggunakan jendela Windows dan membaca gambar dari
proses Windows terpisah. Fixture mencakup 50 produk, posisi scroll di akhir,
Mode Digital dan Thermal, zoom, resize, tombol serta Ctrl+Shift+C. Hasil
pemeriksaan Microsoft Paint dicatat terpisah dalam bukti Windows.

## Uji penerimaan Owner

1. Unduh **MannaPrintHelper-Windows-x64** dan **MannaPrintHelper-Physical-Smoke**
   dari run PR yang sama. Cocokkan SHA-256 kedua ZIP.
2. Tutup Helper 1.0.9, ekstrak installer, lalu jalankan `Install.cmd`. Buka
   Printer Settings dan periksa antrean, engine, font, profil, dan cutter.
3. Ekstrak ZIP staging terpisah, jalankan `Start-Staging.cmd`, dan ikuti
   `PANDUAN-STAGING.txt`. Gunakan nota Lunas, DP, dan Nota Panjang sintetis.
4. Periksa IBM Plex Sans, alignment, dan hierarki nominal. Salin dari kedua
   mode, termasuk setelah scroll ke bawah pada Nota Panjang. Coba juga
   Ctrl+Shift+C. Tempelkan ke WhatsApp Web atau Desktop dan periksa di ponsel.
5. Lakukan satu smoke print dari nota staging dengan antrean iware J82BT yang
   sudah diuji. Konfirmasi satu keluaran per klik. Untuk jalur JasperReports,
   periksa Windows Print Dialog. Pengujian WhatsApp dan printer fisik ini
   dilakukan pada perangkat Owner.

Setelah kualitas visual dan paste diterima, squash merge, publish 1.0.10,
verifikasi checksum rilis, lalu perbarui URL POS lewat PR terpisah.
