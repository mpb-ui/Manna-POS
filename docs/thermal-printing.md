# Struk Nota dan Work Order 80 mm

Nota Ulang dan Cetak Bukti pada Riwayat Pembayaran memakai satu template struk.
Print SPK menghasilkan Work Order berisi item produksi pada invoice, tanpa nominal atau
informasi pembayaran. Print Tanda Terima, bukti mutasi deposit, bukti penerimaan /
pengembalian uang, PO PDF, laporan, dan slip gaji tetap dokumen terpisah.

## Komputer kasir

Target perangkat: iWare J82BT, Windows 11, USB, driver sudah terpasang.

1. Unduh paket Windows Manna Print Helper, ekstrak seluruh ZIP, lalu jalankan
   `Install.cmd` satu kali pada akun Windows kasir. Panduan lengkap ada pada
   [print-helper.md](print-helper.md).
2. Buka Nota Ulang / Cetak Bukti / Print SPK dari aplikasi. Izinkan browser
   membuka Manna Print Helper. JasperViewer terbuka dengan dokumen yang sudah
   memiliki ukuran panjang sesuai seluruh isi.
3. Klik Print di JasperViewer, pilih printer iWare, kertas **80 mm**, skala
   **100%**, lalu cetak. Dokumen menggunakan area isi sekitar 72 mm.
4. Lakukan satu tes fisik nota dan Work Order. Periksa lebar, keterbacaan huruf,
   jarak potong, panjang feed dan nominal sebelum pemakaian rutin. Dukungan
   panjang kertas / cutter tetap mengikuti driver dan printer yang digunakan.

Helper menyertakan Java, JasperReports, JasperViewer, font dan logo. Tidak perlu
memasang Java atau font secara terpisah. Helper aktif saat ada permintaan cetak,
tanpa layanan permanen atau port HTTP lokal, lalu menampilkan JasperViewer.

Grand Total memakai teks hitam tebal di latar putih. Helper **1.0.3** memakai
Roboto Mono dan tabel tiga kolom. Refresh POS untuk jalur browser. Pasang
paket Helper baru pada akun Windows kasir setelah versi tersebut dirilis.
Bersihkan antrean cetak yang gagal sebelum menguji pembaruan.

Jika memakai pilihan **Cetak melalui browser** pada dialog peluncuran, pilih
roll 80 mm, skala 100%, matikan header/footer browser dan aktifkan grafis latar.
Fallback HTML tetap mengikuti ukuran kertas driver; jalur utama memakai ukuran
halaman JasperPrint yang dihitung berdasarkan isi. QZ Tray / ESC-POS dan cetak
fisik tanpa dialog belum menjadi bagian alur ini.

## Isi dan sumber data

- Logo menggunakan file PNG yang diberikan pengguna, `manna-receipt-logo.png`.
  CSS cetak mengubahnya menjadi hitam untuk thermal monokrom.
- Nota, bukti pembayaran, dan SPK memakai Roboto Mono 3.001. Browser memuat
  WOFF2 lokal. Helper membundel tiga TTF statis dengan nama PostScript
  `RobotoMono-Medium`, `RobotoMono-SemiBold`, dan `RobotoMono-Bold`.
  Ketiganya berasal dari weight asli 500, 600, dan 700 pada font resmi yang sama.
  [Sumber font](https://github.com/googlefonts/RobotoMono/tree/7bf0b33178844cc7d0c9915b746ece1be7f46bea/fonts) · [Lisensi SIL OFL](../public/fonts/roboto-mono/OFL.txt)
- Ketiga weight dan logo harus selesai dimuat sebelum dialog cetak browser
  dibuka. Kegagalan aset menghentikan cetak dan menampilkan pesan.
- Tanggal kedua dokumen mengikuti tanggal pesanan, dalam WITA. Bukti pembayaran
  historis tetap memakai tanggal pesanan sesuai keputusan produk.
- Nota menampilkan nama produk, varian dan ukuran yang relevan untuk pelanggan,
  finishing, biaya tambahan yang perlu dirinci, serta catatan produksi bila ada.
- Work Order memakai ukuran gambar/akhir dan penempatan fisik. Panjang tertagih
  yang dibulatkan tidak dijadikan ukuran gambar. Jika deadline berbeda, metadata
  menampilkan “Lihat per item” dan masing-masing item mencetak deadline-nya.
- Work Order pada browser dan Helper 1.0.4 menampilkan jumlah di kanan heading
  produk dan menyediakan lebar penuh untuk spesifikasi. Garis vertikal mengikuti
  tinggi catatan. Finishing memakai jumlah dan satuan yang tersimpan. Total objek
  dicetak saat snapshot kalkulator memuat jumlah objek yang dipesan.
- Nota Ulang menampilkan total dan saldo terkini. Bukti pembayaran memakai
  total, diskon, saldo sebelum/sesudah, serta petugas dari transaksi yang dipilih.
  Entri deposit dan uang masuk dengan `transactionId` sama menjadi satu nomor
  bukti. Kedua ID ledger lama tetap dapat dipakai pada endpoint bukti.
- `Bayar` adalah alokasi pembayaran invoice pada konfirmasi tersebut; `Uang
  diterima` adalah tender baru, `Kembali` kembalian tunai aktual, dan `Disimpan
  ke deposit` kelebihan yang dikreditkan. Penggunaan deposit tidak menjadi uang
  masuk baru. Jika tender lama tidak tercatat, nilainya tidak ditebak.
- DP / belum membayar: Belum Lunas dan sisa tagihan. PO bukan penerimaan uang.
  Diskon penuh menjadi Lunas hanya setelah konfirmasi, tanpa nomor pembayaran
  atau uang masuk palsu. Draft / pembatalan diberi penanda yang jelas.
- Membuka dan mencetak dokumen tidak menulis pesanan, stok atau saldo deposit.
  Bukti pembayaran tetap hanya untuk Owner, Manager, dan Kasir yang memiliki
  izin orders.view serta projects.money.

## Sumber dan rekonsiliasi harga item

| Data snapshot | Pemakaian pada nota |
| --- | --- |
| `baseTotal`, `unitPrice`, `originalUnitPrice`, `priceBasis` | `baseTotal` memuat harga jual hasil pilihan varian, ukuran, sisi, opsi, grosir dan diskon produk yang sudah diterapkan. Harga tarif `unitPrice` bisa berlaku per m² atau meter lari. |
| `quantity`, `unitName`, `saleUnit`, `shirtVariantSubtotals` | Bagi subtotal komponen per unit dengan jumlah fisik terjual. Tampilkan `—` apabila harga per kombinasi kaos berbeda. |
| `finishing[].subtotal`, `unitPrice`, `units`, `unitsPerProduct`, `quantitySource`, `rule` | Finishing otomatis per jumlah atau ukuran yang melekat per unit masuk harga satuan. Finishing manual tampil terpisah dengan tarif, jumlah dan satuan yang tersimpan. `rule` ditambahkan untuk snapshot baru agar unit manual tetap terbaca setelah katalog berubah. |
| `fileServiceTotal`, `fileService`, `templateDesignTotal`, `templateDesignQuantity` | Biaya Design dan Design Template tampil sebagai biaya terpisah. Total item hanya dicetak jika ada biaya tambahan. |
| `subtotal`, `invoiceDiscount`, snapshot pembayaran | Cek komponen terhadap subtotal yang tercatat. Diskon invoice dan pajak tetap di ringkasan pembayaran. |

Browser dan Helper memakai `public/receipt-item.js`. Saat subtotal komponen
tidak dapat direkonsiliasi atau basis finishing lama ambigu, nota tetap mencetak
nama produk, finishing yang diketahui, jumlah, subtotal asli dan tanda `—` di
kolom harga. Untuk angka pecahan, `≈` menandai harga satuan yang ditampilkan
dengan maksimal empat desimal. Tanda itu tidak memengaruhi subtotal. Cetak ulang
membaca snapshot invoice, tanpa mengambil harga, nama, atau status produk dari
katalog terkini. Field snapshot baru dicatat pada item yang dibuat atau dikutip ulang.

## Skala driver dan batas verifikasi digital

Jasper menyimpan halaman 227 pt (~80 mm) dengan konten 204 pt (~72 mm).
Driver menentukan lebar dan posisi area cetak. Helper memakai skala maksimal
100% terhadap **lebar konten** dan meletakkannya di dalam margin driver. Lebar
ink dibatasi oleh seluruh elemen halaman. Panjang roll yang dibatasi driver
tetap ditangani dengan potongan halaman berurutan dan satu kali pengiriman.

| Lebar area cetak driver (simulasi) | Skala 1.0.2 | Skala 1.0.3 | Ukuran efektif isi 9 pt pada 1.0.3 |
| --- | ---: | ---: | ---: |
| 204 pt | 89,87% | 100% | 9,00 pt |
| 190 pt | 83,70% | 93,14% | 8,38 pt |
| 183 pt | 80,62% | 89,71% | 8,07 pt |

Uji fisik iware J82BT perlu memakai kertas, density dan speed yang sama untuk
membandingkan spesimen IBM Plex Sans 400 dan Roboto Mono 500/600/700. Periksa
angka `0123456789`, bentuk `O0 I1 lL 5S 8B`, nominal besar, tepi kanan, nota
panjang, footer, jarak potong, dua jalur cetak dan kelengkapan informasi SPK.
Preview dan simulasi driver belum mengukur ketajaman, feed, atau cutter printer.

## Verifikasi implementasi

Tes Node mencakup pengelompokan pembayaran, DP historis, diskon, deposit,
kembalian, data lama, varian, ukuran produksi, escaping teks, dan kesiapan aset.
Verifikasi browser memakai tombol asli aplikasi, cetak 80 mm, PDF font tertanam,
kasus nama / nominal panjang, invoice banyak item, mobile, serta konfirmasi
pesanan dan stok tidak berubah setelah cetak. Uji fisik printer perlu dilakukan
di komputer kasir karena printer USB tidak terhubung ke lingkungan pengembangan.
