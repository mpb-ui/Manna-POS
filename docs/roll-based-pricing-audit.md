# Audit harga produk meteran Manna POS

Basis audit adalah `ae1b16245e7d81fd1286f213be8f566d5850b669`, commit `main` yang terlihat live pada Render saat pemeriksaan. Angka katalog di bawah berasal dari katalog bawaan yang sudah dinormalisasi oleh aplikasi, termasuk inisialisasi SKU roll. Akses SQL read-only Render terblokir karena jaringan database membatasi koneksi eksternal. Konfigurasi Master Data, stok aktual, dan jumlah transaksi terdampak di production masih perlu diverifikasi melalui koneksi internal yang berwenang.

## FL 280 Glossy

Versi kalkulasi 2 menerapkan batas panjang tagih 3 m pada semua penempatan FL 280 di roll fisik 320 cm. Batas itu diterapkan setelah pembulatan panjang. Pada ukuran 460 × 246 cm dengan lebihan 5 cm per sisi, kedua versi memilih rotasi 90° dan roll 320 cm. Lebar tagih nominalnya 3 m.

| Ukuran atau nilai | Sebelum | Sesudah |
| --- | ---: | ---: |
| Gambar sebelum lebihan, posisi pada roll | 246 × 460 cm | 246 × 460 cm |
| Gambar fisik termasuk lebihan | 256 × 470 cm | 256 × 470 cm |
| Luas gambar asli | 11,316 m² | 11,316 m² |
| Luas gambar termasuk lebihan | 12,032 m² | 12,032 m² |
| Panjang dasar tagihan | 4,6 m | 4,6 m |
| Panjang tertagih | 3 m | 5 m |
| Luas tertagih | 9 m² | 15 m² |
| Estimasi luas roll fisik | 15,04 m² | 15,04 m² |
| Harga dasar | Rp30.000/m² | Rp30.000/m² |
| Harga per lembar | Rp270.000 | Rp450.000 |
| Harga dua lembar | Rp540.000 | Rp900.000 |

Versi kalkulasi 4 memakai kapasitas fisik untuk uji lebar, lebar nominal untuk harga m², dan panjang sejajar roll untuk pembulatan tagihan. Lebihan hingga 5 cm per sisi diperhitungkan pada footprint. Saat lebihan melebihi 5 cm, kedua sisi juga masuk panjang dasar tagihan. Ukuran 460 × 246 cm dengan lebihan 6 cm menghasilkan footprint 258 × 472 cm dan panjang dasar 4,72 m, dengan panjang tertagih 5 m.

Toleransi harga nominal 3 × 3 m berlaku saat roll fisik 320 cm setara dengan lebar nominal 3 m, lebihan maksimal 5 cm per sisi, dan kedua dimensi fisik termasuk lebihan muat dalam 320 × 320 cm. Aturan ini meneruskan kasus 310 × 310 cm yang disetujui. Interpretasi untuk ukuran batas di bawah tersedia untuk ditinjau Owner sebelum rilis.

| Dimensi | Lebihan per sisi | Hasil |
| --- | ---: | --- |
| 310 × 310 cm | 0 atau 5 cm | Rp270.000 |
| 310 × 310 cm | 6 cm | Tidak muat |
| 315 × 315 cm | 0 atau 2,5 cm | Rp270.000 |
| 315 × 315 cm | 3 cm | Tidak muat |
| 320 × 320 cm | 0 cm | Rp270.000 |
| 320,01 × 310 cm | 0 cm | Rp315.000 |
| 310,01 × 310 cm | 5 cm | Rp315.000, muat setelah rotasi |
| 300 × 305 cm | 5,01 cm | Rp315.000 |
| 350 × 250 cm | 5 cm | Rp315.000 |
| 400 × 250 cm | 5 cm | Rp360.000 |
| 500 × 250 cm | 5 cm | Rp450.000 |
| 600 × 300 cm | 5 cm | Rp540.000 |
| 1.000 × 300 cm | 5 cm | Rp900.000 |
| 2.000 × 300 cm | 5 cm | Rp1.800.000 |
| 5.000 × 300 cm | 5 cm | Rp4.500.000 |
| 350 × 350 cm | 0 cm | Tidak muat |

## Katalog roll yang diaudit

Kapasitas berikut adalah kapasitas efektif POS pada fixture. Kolom sampel Outdoor memakai 460 × 246 cm dan lebihan 5 cm per sisi. Sampel LF memakai 80 × 460 cm. Semua harga memakai kuantitas 1, tanpa biaya tambahan.

| Kategori | Produk | Kapasitas POS (cm) | Satuan | Tarif fixture | Hasil sampel |
| --- | --- | --- | --- | ---: | ---: |
| Outdoor | FL 280 Glossy | 110 / 220 / 320 | m² | Rp30.000 | Rp450.000 |
| Outdoor | FL 380 Matte | 110 / 220 / 320 | m² | Rp55.000 | Rp825.000 |
| Outdoor | FL 410 Glossy | 220 | m² | Rp55.000 | Tidak muat |
| Outdoor | FL 440 Matte | 320 | m² | Rp65.000 | Rp975.000 |
| Outdoor | NB Backlite 510 | 320 | m lari | Rp135.000 | Rp675.000 |
| Outdoor | Cloth Banner | 100 / 150 | m lari | Rp75.000 | Tidak muat |
| LF Poster | Albatros | 90 / 125 / 152 | m² | Rp150.000 | Rp621.000 |
| LF Poster | Luster | 90 / 125 / 152 | m² | Rp180.000 | Rp745.200 |
| LF Poster | Canvas | 125 | m² | Rp350.000 | Rp1.932.000 |
| LF Sticker | White Glossy | 102 / 152 | m² | Rp165.000 | Rp759.000 |
| LF Sticker | White Matte | 105 / 152 | m² | Rp165.000 | Rp759.000 |
| LF Sticker | Transparant | 152 | m² | Rp165.000 | Rp1.138.500 |
| LF Sticker | Sandblast Cetak | 102 / 152 | m² | Rp135.000 | Rp621.000 |
| LF Sticker | Sandblast Tanpa Cetak | 102 / 152 | m² | Rp95.000 | Rp437.000 |
| LF Sticker | Oneway Outdoor | 102 / 152 | m² | Rp150.000 | Rp690.000 |
| LF Sticker | Oneway HI-RES | 102 / 152 | m² | Rp225.000 | Rp1.035.000 |

- Katalog fixture tidak memuat record terpisah yang terverifikasi sebagai Sticker Vinyl Meteran. Audit data internal perlu mengidentifikasinya melalui SKU, satuan, kapasitas, dan sumber bahan. White Matte memakai ID dan binding tersendiri.
- Produk sintetis dengan ID baru dan kapasitas atau increment tersimpan mencakup Outdoor dan LF Sticker. Pada kode saat ini, produk LF Poster baru di luar Albatros, Luster, dan Canvas belum otomatis memakai jalur pembanding dua orientasi. Perlu keputusan terpisah tentang perluasan dukungan ke kategori LF Poster.
- Pembanding sebelum dan sesudah menguji 3.600 sampel pada 15 produk roll selain FL 280. Panjang tertagih, nominal, estimasi bahan, kuantitas bahan, dan hasil penolakan ukuran cocok. Pengujian juga meliputi Spanduk Template, ukuran A1 Albatros, Luster dan sticker, serta Backlite Film A4/A3/A2/A1.
- Outdoor memakai pembulatan standar 50 cm, sedangkan LF memakai 10 cm. Test memakai increment dari konfigurasi, memeriksa panjang sampai 50 m, dua orientasi, setiap kapasitas, batas inklusif, desimal, lebihan 0/3/5/5,01/6/10 cm, dan kuantitas 1/2/5/10. Penempatan Outdoor memprioritaskan luas bahan. LF memprioritaskan roll terkecil yang muat, lalu luas tagih dan pemakaian bahan. Validasi juga menolak total rupiah yang melewati batas bilangan bulat aman.

## Harga grosir, biaya produksi, dan histori

- FL 280 versi 4 memakai luas gambar asli per lembar untuk menentukan tier, sama dengan versi 2. Contohnya 460 × 246 cm dinilai pada 11,316 m² per lembar, sementara tarif terpilih dikenakan pada 15 m² tertagih. Albatros dan White Matte juga memakai luas asli per lembar pada versi aktif. Untuk produk lainnya, basis Master Data dapat berupa jumlah, luas tertagih, atau panjang tertagih. Basis ukur yang dikonfigurasi dapat terakumulasi pada baris dengan produk dan pilihan varian yang sesuai. Uji batas tier, varian, promo, dan pembanding detail mencakup kedua kebijakan. Harga dasar pada kartu, Panduan Penawaran, dan konfigurator mengikuti satuan jual. Detail memakai tarif efektif per meter lari dari lebar nominal, misalnya Rp90.000/m lari pada roll nominal 3 m.
- Perhitungan BOM dan HPP tetap mengikuti panjang dasar yang dibulatkan sebelum toleransi, lebar nominal, dan persentase waste tersimpan. Untuk fixture FL 280 panjang tagih standar 5 m, BOM 1× dengan waste 5% tetap menghasilkan 15,75 m² per lembar. Tarif HPP sintetis Rp1.000 menghasilkan biaya dasar Rp15.000 pada kedua versi. Estimasi fisik 15,04 m² dipisahkan dari BOM. Stok Per Roll tetap dicatat manual. Finishing dan desain memakai rumus, tarif dan jumlah dari konfigurasi tersimpan.
- Tampilan POS, detail perhitungan, kuotasi, checkout, dan Repeat Order memakai fungsi penempatan yang sama. Server memakai versi aktif pada input ukuran baru, termasuk versi lama yang dikirim klien. Kontrak lama berupa lebar nominal dan panjang eksplisit tetap memakai pembulatan panjang biasa. Draft v1 asli dengan ukuran dan jumlah yang sama mempertahankan kebijakan v1. Pada draft v2 yang terdampak, kasir melihat nominal sebelum dan sesudah melalui dialog **Perubahan Harga Produk**. Penyimpanan dan pembayaran pertama draft yang belum dikonfirmasi meminta peninjauan dulu. Nota yang sudah diterbitkan, riwayat bayar, SPK, dan laporan membaca snapshot order. Repeat Order memakai ukuran asli untuk meminta harga saat ini.

## Temuan untuk Owner

| Temuan | Bukti pada fixture | Keputusan yang diperlukan |
| --- | --- | --- |
| Toleransi FL 280 di batas | 315 dan 320 cm mengikuti footprint 320 × 320 cm pada tabel | Setujui batas sebelum rilis |
| Identitas roll White Matte | POS 105 cm pada nominal 1 m terhubung ke `mat-lf-sticker-matte-102` · `BHN-LF-STICKER-MATTE-102` · LF Sticker Matte 1 meter (102 cm). Lebar Master Data 102 cm dan saldo fixture 0 roll. Jalur 152 cm memakai `mat-lf-sticker-matte-152`. | Cocokkan lebar bahan fisik, SKU, dan saldo production |
| Informasi minimum LF | Teks “Minimum 1×1 m” menyertai minimum panjang tagih 1 m. Ukuran 50 × 50 cm menghasilkan 0,9 m² pada Albatros/Luster, 1,2 m² pada Canvas, dan 1 m² pada sticker roll nominal 1 m yang muat. | Setujui teks “Minimum panjang tagih 1 meter. Panjang dibulatkan ke atas per 10 cm. Harga mengikuti lebar nominal roll.” |
| LF Poster baru | Jalur generik belum membandingkan orientasi seperti tiga produk bawaan | Tentukan cakupan perbaikan terpisah |

## Audit histori read-only

Jalankan `node scripts/audit-roll-pricing.js` dari lingkungan dengan `DATABASE_URL` yang sudah tersedia dan akses internal yang sah. Query memakai transaksi PostgreSQL read-only. Simpan hasil secara internal karena laporan berisi nomor invoice.

Skrip memilih snapshot FL 280 versi 2 pada roll 320 cm dengan panjang tagih 3 m dan mengecualikan kasus yang sah memakai toleransi. Simulasi harga dasar cetak menggunakan tarif efektif yang tersimpan, jumlah, lebar nominal, dan panjang pembulatan bahan dari snapshot. Diskon tingkat invoice ditampilkan terpisah. Laporan mengelompokkan Draft, Belum Lunas, Lunas, dan Dibatalkan. Jika panjang atau tarif historis tidak tercatat, nilai simulasi kosong. Pada fixture PostgreSQL, audit menemukan empat sampel terdampak dengan selisih Rp180.000 per sampel, mengecualikan satu kasus 310 × 310 cm, dan hash data sebelum dan sesudah query identik.

## Bukti pengujian

Chromium pada 1440 dan 390 px memeriksa roll terpilih, total Rp450.000 dan Rp900.000, sticky footer, detail 5 m tertagih, kuotasi API dan edit item, review draft, serta perbandingan produk Outdoor dan LF. Test integrasi checkout memeriksa bahwa versi yang dikirim klien tidak menentukan harga, Nota dan SPK membaca snapshot, pembayaran invoice lama mempertahankan nilainya, serta draft lama menunggu peninjauan sebelum pembayaran pertama. Semua transaksi uji memakai data sintetis lokal.
