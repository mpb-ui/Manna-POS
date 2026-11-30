# Manna Stock Scan V2

## Audit bahan dan alur kerja

Baseline adalah `main` pada commit `1b66e91`. Stock Scan V1 memvalidasi lebar, kuantitas, alasan, dan koreksi sebagai roll. V2 membaca metode dan satuan dari Master Data Bahan dan saldo inventory yang sama dengan POS. Bahan aktif dapat dipindai setelah memiliki relasi inventory yang valid, identitas unik, dan saldo awal yang ditetapkan. Bahan Per Roll juga harus memiliki lebar yang valid.

Audit data seed pada PostgreSQL lokal menghasilkan 55 dari 70 bahan yang siap dipindai. Sebanyak 15 bahan masih memerlukan Stok Opname pada data uji.

| Metode / satuan | Bahan siap dipindai |
| --- | ---: |
| Per Roll | 16 |
| Per Satuan · pcs | 18 |
| Per Satuan · lbr | 19 |
| Per Satuan · set | 1 |
| Per Satuan · m² | 1 |

Ada 78 produk jual pada registrasi barcode POS di data seed. Registrasi itu tetap dikelola pada halaman produk dan dapat menunjuk SKU atau varian secara mandiri. Produk jual bisa muncul di Stock Scan apabila memiliki identitas bahan yang memenuhi syarat di Master Data Bahan. Angka audit ini berasal dari data uji, sehingga daftar bahan dan kebutuhan opname produksi perlu diperiksa saat persiapan rilis.

Buka **Stock Scan** dari Stok Bahan atau melalui `/stock/scan`. Scan badge Staff atau Owner, pilih **Stok Masuk** atau **Stok Keluar**, lalu scan label bahan. Barcode jumlah menetapkan jumlah bahan aktif. Input dan stepper juga mengikuti satuannya. Jumlah roll dan satuan diskret harus bulat positif. Satuan ukur yang didukung mengikuti presisi stock engine hingga empat desimal.

Stok Keluar Per Roll memakai **Buka Roll Baru**. Untuk bahan Per Satuan, scan barcode alasan pada bahan aktif atau pilih alasan di dialog review. **Terapkan ke bahan satuan** mengisi alasan yang sama pada baris yang relevan. **Lainnya** mewajibkan catatan. Jumlah untuk transaksi campuran tetap ditampilkan per satuan, misalnya `2 roll · 50 lbr · 5 pcs`.

Pindai **Selesai Scan** untuk melihat saldo sebelum, perubahan, dan saldo sesudah setiap bahan. Klik atau tap **Konfirmasi** untuk menyimpan. Bila respons terputus, opsi **Cek & ulangi** memakai ID dan payload yang sama. Perubahan saldo atau konfigurasi bahan memerlukan pemeriksaan ulang.

Per Satuan tetap dikurangi otomatis pada tahap pesanan atau pembayaran yang berlaku. Gunakan Stock Scan untuk penerimaan, kerusakan, waste tambahan, sampel, pemakaian internal, dan pengeluaran lain yang belum dicatat POS. Peringatan di scanner mengingatkan staf agar tidak mencatat pemakaian yang sudah dikurangi POS. Perlindungan saldo tersedia untuk reservasi kaos DTF. Alasan dan audit membantu penelusuran manual karena scanner tidak memiliki referensi SPK atau invoice.

Mutasi Stok mencatat setiap bahan dengan metode, satuan, perubahan, saldo sebelum/sesudah, alasan, catatan, waktu server, sumber, dan aktor. Owner atau Manager dapat mencatat satu koreksi kompensasi per mutasi scan, untuk Per Roll dan Per Satuan. Mutasi awal tetap tercatat.

## Registri dan akses

`stockScanBarcodes` disimpan dalam JSONB `app_state` dengan versi, indeks kode → identitas, indeks identitas → kode, penghitung, dan daftar kode kontrol. Migrasi startup menulis serta memeriksa salinan sebelum migrasi dengan penanda `stock-scan-barcodes-v2` di `app_state_backups`, di bawah kunci baris yang sama. Migrasi dapat dijalankan ulang. Penambahan identitas baru dan registrasi barcode POS memakai kunci yang sama untuk mencegah benturan lintas fitur. Kode disimpan sebagai string, tetap setelah perubahan nama atau SKU, dan dipertahankan untuk identitas arsip agar tidak dialokasikan kembali. Label arsip ditolak saat dipindai.

| Label | Bentuk kode |
| --- | --- |
| Bahan | 8 digit dengan awalan `81` |
| Staff | 6 digit dengan awalan `82` |
| Owner | 6 digit dengan awalan `83` |
| Stok Masuk, Stok Keluar, Selesai Scan, Batal Scan | `11`–`14` secara default |
| Alasan pengeluaran Per Satuan | `41`–`45` secara default |
| Jumlah ×1, ×2, ×3, ×5, ×10, ×25, ×50, ×100, ×200, ×250, ×500, ×1.000 | Kode 4 digit, default `2000 + jumlah` |

Kode kontrol yang berbenturan dengan barcode penjualan existing mendapat kode pengganti 4 digit dari registri. Generator dan scanner memakai daftar kode dari server. Kandidat label bahan yang merupakan EAN-8 valid dilewati agar ruang nomor baru tetap terpisah dari barcode penjualan standar. Label V1 ditolak untuk scan operasional. Permintaan lama yang telah tercatat dapat dikembalikan sebagai bukti yang sama saat sidik payload dan akun cocok.

Hak akses tetap diperiksa di server. Staf membutuhkan `stock.view` serta `stock.scan` untuk mencatat, atau `stock.scan.print` untuk mencetak. Owner/Manager dengan `stock.view` dan `stock.adjust` dapat memindai, mencetak, dan mengoreksi. Kode badge hanya mengisi identitas penanggung jawab. Sesi login, izin, CSRF, limit batch, saldo, relasi bahan, dan validitas barcode diperiksa secara independen dari badge.

| Endpoint di bawah `/api/stock/scan` | Perubahan |
| --- | --- |
| `GET /controls` | Endpoint baru untuk bootstrap perintah, jumlah, dan alasan saja |
| `GET /catalog` | Katalog cetak bahan yang memenuhi syarat, alias, satuan, dan kontrol |
| `GET /catalog/:barcode` | Lookup satu bahan melalui alias numerik |
| `GET /staff`, `GET /staff/:barcode` | Label staf/Owner untuk cetak dan lookup satu badge |
| `GET /history` | Riwayat barcode akun aktif, dipaginasi, dengan satuan transaksi |
| `POST /commit` | Perubahan saldo, mutasi, dan audit atomik untuk maksimal 50 jenis bahan |
| `GET` / `POST /movements/:id/correction` | Detail atau koreksi pemakaian Roll dan Per Satuan |

## Audit label cetak

Setiap lebar diukur dari posisi vektor PDF Chromium pada skala 100%, termasuk quiet zone di kedua sisi barcode. Hasil ukuran sama pada A4 dan A3+. Label AP150 V1 disimulasikan dengan generator lama dan ID bahan yang sama karena V1 belum mencetak bahan Per Satuan.

| Label | V1 | V2 | Pengurangan |
| --- | ---: | ---: | ---: |
| FL 280 | 81,16 mm | 33,99 mm | 58,1% |
| AP150 · simulasi V1 | 70,28 mm | 33,99 mm | 51,6% |
| Staff | 117,46 mm | 29,70 mm | 74,7% |
| Owner | 117,46 mm | 29,70 mm | 74,7% |
| Stok Masuk | 41,24 mm | 22,44 mm | 45,6% |
| Stok Keluar | 44,87 mm | 22,44 mm | 50,0% |
| Selesai Scan | 55,76 mm | 22,44 mm | 59,8% |
| Jumlah ×1 | 37,61 mm | 26,07 mm | 30,7% |

Label Code 128 Set C memakai modul 0,33 mm dan batang setinggi 17,82 mm. Quiet zone di setiap sisi adalah 3,96 mm pada label bahan dan 3,63 mm pada label badge serta kontrol. Pratinjau mencetak 4 kolom pada A4 dan 6 kolom pada A3+. ZXing membaca 25 simbol dengan payload yang tepat pada setiap kombinasi format kertas dan raster 203/300 DPI, total 100 percobaan. Ukuran dan decode ini mengukur PDF. Untuk memastikan hasil cetak di printer gudang, jalankan checklist perangkat di bawah.

## Verifikasi

Suite lengkap berjalan dengan Chromium dan PostgreSQL terisolasi. Hasilnya 437 lulus, 0 gagal, dan 0 dilewati. Audit dependensi produksi menemukan 0 kerentanan. Gunakan `TEST_SECURITY_DATABASE_URL` untuk database uji, `TEST_STOCK_SCAN_CHROME` untuk Chromium, serta `TEST_STOCK_SCAN_PLAYWRIGHT` untuk modul Playwright. `TEST_STOCK_SCAN_ARTIFACTS` menyimpan screenshot dan PDF uji.

| Pengujian | Cakupan |
| --- | --- |
| Aturan dan HTTP | Izin, CSRF, label arsip, kuantitas diskret/pecahan, saldo, alasan, review, retry, dan koreksi |
| PostgreSQL | Backup migrasi, mapping stabil dan tanpa benturan, penulisan konkuren, batch atomik, satu koreksi per mutasi, serta reservasi DTF |
| Chromium | Keyboard HID, Staff dan Owner, klik/tap konfirmasi, mixed-unit, jumlah ×1.000, timeout dan retry, desktop/tablet, Mutasi Stok, cetak A4 dan A3+ |
| Regresi | POS dan barcode penjualan, pesanan, pembayaran, retur, stok manual, laporan, serta backup/restore |

## Performa

Benchmark membandingkan V1 dan V2 pada PostgreSQL lokal lewat loopback. Skenario menambahkan 100, 500, atau 1.000 SKU aktif di atas seed, 20.000 riwayat mutasi sintetis, serta 1.000 pesanan nonaktif. Waktu buka halaman dan pratinjau memakai median 3 pengukuran browser. Lookup memakai 9 pengukuran dan simpan memakai 7 pengukuran setelah pemanasan. Waktu dalam ms.

| SKU tambahan | Buka scanner | Lookup | Buka generator | Render preview | Simpan batch | Buka POS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 67,6 → 67,1 | 8,0 → 8,7 | 94,9 → 137,9 | 49,4 → 18,9 | 422,4 → 412,6 | 392,2 → 428,9 |
| 500 | 80,5 → 77,5 | 11,2 → 9,6 | 166,7 → 247,7 | 134,1 → 85,6 | 474,2 → 525,9 | 412,5 → 453,5 |
| 1.000 | 136,9 → 58,4 | 14,3 → 10,1 | 248,4 → 218,8 | 218,4 → 145,0 | 500,4 → 478,9 | 630,9 → 442,4 |

| SKU tambahan | Payload awal scanner | Payload generator | Bootstrap POS |
| ---: | ---: | ---: | ---: |
| 100 | 25.479 → 1.373 B | 25.626 → 43.992 B | 329.435 → 329.435 B |
| 500 | 112.679 → 1.373 B | 112.826 → 153.592 B | 329.435 → 329.435 B |
| 1.000 | 221.679 → 1.373 B | 221.826 → 290.592 B | 329.435 → 329.435 B |

Payload diukur sebelum kompresi dan mengecualikan respons sesi yang sama. Jumlah request tetap dua untuk pembukaan scanner, tiga untuk generator, satu per lookup pertama, dan satu per simpan batch. Payload lookup berubah dari 226 ke 282 B, sedangkan respons simpan berubah dari 741 ke 780 B. Scanner menunda lookup katalog sampai bahan dipindai. Generator sekarang meliputi Per Satuan dan menggunakan ulang gambar barcode di pratinjau. Modul scanner dan generator dimuat pada halamannya masing-masing.

Generator dan POS lebih lambat pada dua sampel ukuran kecil. Ukuran katalog yang lebih lengkap memperbesar respons generator. Bootstrap POS tetap sama dan aplikasi kasir melepas pemuatan aturan scanner. Pada seluruh sampel, simpan batch masih sekitar 0,4–0,53 detik. Penulisan saldo dan penambahan histori audit masih diserialisasi melalui dokumen JSONB yang sama. Batas ini perlu dipantau pada beban dan ukuran histori produksi.

## Persiapan rilis dan pengecekan perangkat

1. Hentikan pencatatan scanner dan registrasi barcode penjualan sementara. Periksa **Cek & ulangi** di perangkat dan akun yang dipakai ketika koneksi sempat putus. Cocokkan grup transaksi terakhir dan Mutasi Stok menurut tanggal WITA.
2. Unduh backup produksi terenkripsi melalui akun Owner dan verifikasi dengan `npm run backup:verify`. Lihat [backup dan pemulihan](security-and-recovery.md). Migrasi dan salinan sebelum perubahan telah diuji di PostgreSQL lokal.
3. Setelah rilis disetujui, mulai dari stok aktual yang ada. Periksa keberhasilan startup dan ketersediaan registri, lalu muat ulang halaman scanner dan cetak di setiap perangkat. Tinjau bahan yang perlu opname atau memiliki konflik identitas sebelum mencetak.
4. Cetak ulang label bahan, badge Staff/Owner, perintah, jumlah, dan alasan dari **Cetak Barcode** setelah mapping produksi tersedia. Pilih A4 atau A3+ sesuai kertas dan gunakan **Actual size / 100%**. Ganti label V1 di meja, rak, dan kartu staf. Sampel uji memakai alias dari data sintetis.
5. Uji USB HID, wireless, dan Bluetooth HID jika tersedia. Aktifkan Code 128 dan suffix Enter. Scan setiap panjang 2, 4, 6, dan 8 digit. Nilai harus terbaca utuh pada percobaan berulang.
6. Uji cetakan kertas dan laminasi yang dipakai, pada jarak dekat dan saat label berdekatan. Arahkan ke tiap label dan periksa apakah scanner pernah mengambil label sebelah. Jika barcode 2 digit tidak terbaca, cek panjang minimum Code 128 pada perangkat. Gunakan konfigurasi yang mendukung 2 digit atau tetapkan kode perintah 4 digit yang unik secara konsisten sebelum cetak ulang.
7. Di lingkungan uji, jalankan Stok Masuk Roll, Stok Keluar Per Satuan, transaksi campuran, batal, retry setelah putus koneksi, serta koreksi. Saat pilot, periksa izin staf, konfirmasi klik/tap, saldo dan mutasi, serta satu scan produk jual di POS. Gunakan transaksi nyata untuk setiap perubahan saldo produksi.

Jika hasil fisik belum konsisten, hentikan pemakaian scanner sampai label atau perangkat disesuaikan. Gunakan riwayat dan mutasi koreksi untuk penelusuran. Pemulihan backup dilakukan ke database terpisah agar transaksi yang masuk setelah backup dapat dibandingkan terlebih dahulu. Verifikasi backup produksi dan pengujian perangkat fisik masih perlu dilakukan pada tahap rilis.
