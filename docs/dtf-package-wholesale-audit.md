# Audit harga grosir paket DTF Manna POS

Audit memakai `395aa26b7155cac0ddc16835aa4ed01c1941f298`. Render melaporkan commit tersebut live saat pemeriksaan. Empat aset POS yang diperiksa, yaitu `app.js`, `dtf-variants.js`, `dtf-product-editor.js`, dan `dtf-stock-selection.js`, cocok byte per byte dengan commit itu. Pengujian berikut memakai katalog dan transaksi sintetis.

## Penyebab yang direproduksi

- Server sudah mengelompokkan varian valid menurut pasangan `productId` dan `dtfPackageId`. Tarif grosir tersimpan ikut dalam payload POS dan diterapkan kembali pada seluruh baris yang cocok. Fixture 25 kaos menghasilkan Rp2.575.000 pada kuotasi satu konfigurator, kuotasi beberapa baris, dan subtotal POS sebelum perubahan.
- Kartu pilihan paket di konfigurator lama selalu menampilkan harga normal. Pada contoh yang sama, kartu Logo + A4 menunjukkan Rp120.000/kaos, sedangkan tarif Rp100.000/kaos hanya terlihat di teks footer. Tidak ada tabel untuk menunjukkan rentang aktif atau memisahkan harga paket dari tambahan ukuran.
- Preview lama ikut menghitung jumlah pada baris yang belum punya warna dan ukuran. Dengan 24 kaos valid seharga Rp2.640.000, angka 1 pada baris kosong mengubah preview menjadi Rp2.500.000 seolah-olah 25 kaos memenuhi tier. Validasi stok tetap memblokir tombol tambah saat pilihan belum lengkap. Preview sekarang menghitung 24 kaos yang sudah memiliki warna, ukuran, dan jumlah bulat positif.
- Tier grosir tanpa tarif untuk paket terpilih memakai harga normal. Tampilan terbaru hanya menandai grosir aktif jika tier tersebut benar-benar menyuplai tarif paket.

Database production menutup koneksi SQL eksternal dan sesi POS production tidak tersedia untuk pemeriksaan Master Data. Nilai `dtfWholesaleTiers` yang tersimpan di production, tarif tambahan XXL lengan panjang, dan penyebab pada pesanan spesifik Owner belum terkonfirmasi. Pada katalog bawaan, kaos pendek memiliki fallback XXL Rp15.000 dan produk lengan panjang memakai tambahan ukuran yang tersimpan. Fixture menguji Rp15.000 pada kedua produk dan tarif alternatif yang tersimpan pada lengan panjang. Harga Master Data production tidak dipakai sebagai fixture.

## Harga dan kuantitas

Pilihan paket dan header konfigurator menunjukkan tarif dasar efektif. Tabel grosir membaca rentang Master Data, menandai tarif aktif, dan menunjukkan jumlah yang diperlukan untuk tier berikutnya. Saat ada baris lain dalam kelompok yang sama, konfigurator membedakan jumlah saat ini dari jumlah yang sudah ada di pesanan. Footer memuat subtotal kombinasi yang sedang dikonfigurasi.

| Skenario fixture | Total kelompok | Tarif efektif | Tambahan ukuran | Subtotal |
| --- | ---: | ---: | ---: | ---: |
| Warna/ukuran reguler, 3 S + 5 M + 4 L + 8 M + 5 XL | 25 | Rp100.000 | Rp0 | Rp2.500.000 |
| 10 Hitam M + 10 Putih L + 5 Hitam XXL | 25 | Rp100.000 | Rp75.000 | Rp2.575.000 |
| Edit XXL menjadi 4 | 24 | Rp110.000 | Rp60.000 | Rp2.700.000 |
| Tambah 1 kaos reguler melalui baris kedua | 25 | Rp100.000 | Rp60.000 | Rp2.560.000 |
| Tambah paket Logo + A3 dalam baris tersendiri | 5 paket A3 | Rp135.000 | Rp0 | Rp675.000 |
| Tambah 10 lengan panjang pada paket Logo + A4 | 10 lengan panjang | Rp110.000 | Rp0 | Rp1.100.000 |
| Awalnya 8 kaos pada satu baris | 8 | Rp120.000 | Rp0 | Rp960.000 |
| Tambah 17 kaos, termasuk 10 XXL, melalui baris lain | 25 | Rp100.000 | Rp150.000 | Rp2.650.000 |

Pada baris 8 + 17, Rp2.650.000 terdiri dari Rp800.000 pada baris pertama dan Rp1.850.000 pada baris kedua. Saat kaos dipindahkan ke paket lain atau dihapus, kuotasi ulang memeriksa tiap kelompok dengan anggota yang masih ada. Cart ID, Item ID, opsi bahan, dan catatan tetap mengikuti baris masing-masing. Edit mengecualikan jumlah lama dari baris yang sedang diubah.

Dua produk diuji pada 1, 9, 10, 11, 24, 25, 26, 49, 50, 51, dan 100 pcs. Test mencakup satu varian, campuran warna, campuran ukuran, beberapa baris, serta XXL. Pada tingkat 1/10/25/50 pcs, harga akhir XXL pada fixture adalah Rp135.000/Rp125.000/Rp115.000/Rp110.000, yaitu tarif paket efektif ditambah Rp15.000. Test juga meliputi tier kosong, rentang yang terlewat, tarif paket yang hilang, paket tidak valid, dan total di luar batas bilangan bulat aman.

## Kuotasi, stok, dan dokumen

- Kalkulator POS dan server memakai pengelompokan yang sama dan menggunakan tarif dari `dtfLinePrice()`. Input harga, subtotal, tier, dan jumlah kelompok dari klien tidak menentukan kuotasi. Draft memakai mekanisme `PRICE_CHANGED` saat harga tersimpan perlu ditinjau. Pesanan baru dari Repeat Order meminta tarif berlaku.
- Uji API memverifikasi bahwa setelah pembayaran, 10 Hitam M, 10 Putih L, dan 5 Hitam XXL teralokasi ke sumber bahan masing-masing. Bahan lengan panjang yang terpisah tetap tersedia. Perpindahan tahap produksi mencatat pengurangan pada tiga SKU yang sesuai. Skenario stok 150 pcs menolak pesanan 151 pcs.
- `unitPrice` tetap berarti tarif dasar paket. Dokumen pelanggan menggunakan subtotal varian yang tersimpan jika jumlahnya dapat direkonsiliasi, misalnya Hitam XXL 5 pcs sebesar Rp575.000. Nota Ulang dan data Digital Preview mengambil nominal dari snapshot. Nota Rp2.575.000 dan HPP fixture Rp745.000 terverifikasi setelah perubahan harga Master Data. Repeat Order simulasi menghasilkan Rp3.085.000 dari tarif terkini. SPK tetap berisi paket, warna, ukuran, jumlah, dan catatan tanpa rincian harga.
- Browser Chromium pada 1440 dan 390 px memeriksa harga Master Data, subtotal Rp2.575.000 → Rp2.700.000 → Rp2.560.000, serta penambahan, perubahan paket, dan penghapusan dari keranjang. Kuotasi yang diterima sama dengan harga yang ditampilkan pada konfigurator dan Ringkasan Pesanan.
