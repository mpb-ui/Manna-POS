# Albatros — penempatan otomatis dan konfigurasi Figma

Referensi visual rilis awal adalah ekspor Figma `Pasted text(8).txt` pada 16 Oktober 2026. Albatros Meteran memakai [algoritme penempatan LF bersama](lf-auto-placement.md). Outdoor memakai algoritmenya sendiri.

## Aturan

Untuk Meteran dengan ukuran gambar asli, frontend dan backend menggunakan modul bersama `public/albatros-sizing.js`:

1. Bandingkan kedua arah gambar terhadap seluruh pilihan lebar Albatros yang terkonfigurasi; kapasitas aktual saat ini 90/125/152 cm untuk lebar nominal 0,9/1,2/1,5 m.
2. Ambil roll fisik terkecil yang memuat salah satu orientasi. Pada roll itu, dahulukan luas tagihan terkecil, lalu luas bahan fisik terpakai terkecil. Lebar nominal dan dimensi penempatan memecahkan seri.
3. Harga/HPP tetap memakai lebar nominal × panjang ditagihkan × jumlah. Panjang mengikuti kelipatan produk (saat ini 10 cm) dan minimum 1 m yang sudah berlaku. Harga produk, grosir, promo, finishing, biaya design, dan BOM tidak diubah.
4. Memutar urutan input menghasilkan harga/roll/pemakaian yang sama. Urutan ukuran asli tetap disimpan. Lebihan tidak diperkenalkan pada LF Albatros, mengikuti perilaku LF existing.
5. Jika kedua arah tidak muat, tampilkan pesan dan blokir penambahan; API juga menolak. Tidak otomatis membuat sambungan atau mengubah produk.
6. A1 tetap memakai varian dan harga per lembar dari Master Data. A1 tidak diubah menjadi tagihan meteran dan tidak diberi asumsi dimensi baru pada data produksi.

Ukuran 70 × 100 cm memakai roll 90 cm dengan tagihan 0,9 m². Pada tarif Rp150.000/m², total satu lembar Rp135.000. Ukuran 91 × 200 cm beralih ke roll 125 cm, dan 126 × 200 cm beralih ke roll 152 cm. Jika lebar input melebihi kapasitas, gambar masih dapat diputar ketika sisi lain muat melintang.

## Penyimpanan dan kompatibilitas

Backend menghitung penempatan dari ukuran asli. Item baru menyimpan `rollCalculationVersion: 3` dan bentuk snapshot `rollPlacement` versi 1. Ukuran asli tersimpan terpisah dari `acrossCm` dan `alongCm`. Panjang aktual dan tertagih mengikuti orientasi yang dipilih.

Kapasitas 91 dan 127 cm tersedia untuk membaca dan membandingkan snapshot versi 2. Draft lama menggunakan penempatan, harga dan sumber bahan tersimpan selama input yang menentukan harga sama. Perubahan konfigurasi yang memengaruhi harga memakai versi 3. Repeat Order memakai versi 3 saat ukuran asli tersedia. Dokumen historis memakai snapshot invoice.

A1 pernah masuk jalur adaptasi lebar roll saat dikonversi ke keranjang edit/repeat. Kondisi ini diperbaiki: varian ukuran tetap dikecualikan dari adaptasi meteran.

SKU bahan mengikuti roll yang terpilih; HPP tetap dari sumber kalkulasi existing. Penyelesaian dan pembayaran tidak mengurangi stok fisik roll. Tidak ada perubahan izin akses atau nominal yang ditampilkan kepada operator. Snapshot penempatan hanya berisi geometri/luas, tanpa nilai uang.

## UI

CSS dibatasi `.albatros-dialog`; modul konfigurasi terpisah. Modal650px, border#D7DFE9, radius12, header16×24px, judul24px/800, harga15px, paddingbody24px. Section memakai nomor20px dan judul13px. Meteran/A1 memakai radio18px sesuai referensi terbaru khusus Albatros; pilihan produk lain tetap menggunakan style existing.

Lebar dan panjang masing-masing144px di desktop, input44px/16px. Stepper144×40px. Detail perhitungan tertutup default; di dalamnya tersedia arah/roll, panjang tagihan, estimasi bahan, pratinjau, dan perbandingan. Kasir dapat mengabaikan detail. Finishing, catatan finishing, varian/sub-varian/opsi bahan, biaya design beserta jumlah/catatan, dan catatan produksi tetap memakai kontrol serta handler existing.

Footer putih sticky, bayangan sesuai referensi, nominal24px, tombol utama50px di kanan. Pada layar kecil tombol turun satu baris agar tetap terbaca. Tinggi804px pada Figma bukan tinggi tetap; isi berkembang dan menggulir sesuai viewport.

Ukuran asli dan penempatan tampil di keranjang, detail, nota/SPK, serta PDF PO. Harga total tetap satu per invoice.

## Validasi rilis awal

- Seluruh197 automated tests lulus (191 existing + 5 unit tests baru + 1 API integration test).
- 126 kombinasi ukuran/dimensi terbalik, batas kapasitas, desimal, pembulatan, seri pilihan, nol/invalid/no-fit, pilihan bahan vs harga, A1, grosir/promo/finishing/design, draft lama, repeat, HPP, serta stok fisik roll.
- API: snapshot dihitung server, manipulasi client diabaikan, dua request pembuatan yang sama tidak menggandakan pesanan, DP retry tidak menggandakan pembayaran, Meteran+A1, edit draft, operator tidak dapat membuat pesanan/melihat nominal, seluruh item selesai tanpa mengurangi roll.
- Chromium dengan server memory terisolasi:1440×1100,1280×800,1024×768,768×1024,390×844,320×640,844×390. Tidak ada error browser atau overflow horizontal. Emulasi mobile sentuh390×844 juga lulus untuk radio A1, detail, dan preview.
- Browser: header/modal/field/radio/stepper diukur; detail keyboard, preview, invalid/blocked add, A1 saat ukuran Meteran invalid, tutup/buka konfigurasi, finishing area, design2x, blinking, save/edit draft, DP, SPK, ukuran asli/penempatan, dan produk lain.

Tidak ada transaksi QA pada production. Versi awal fitur ini sudah dideploy pada commit `0b9b7c6a0a479d2ccfc5d7d5ff559e115f26b536`.

## Revisi UI 17 Oktober 2026

Referensi terbaru: CSS ekspor Figma `Pasted text(10).txt`. Revisi ini merupakan batch terpisah; status push/deploy mengikuti catatan rilis GitHub dan Railway.

- Khusus Albatros: Finishing tampil satu baris pada desktop (pilihan, stepper128×40px, Catatan73×40px, hapus40×40px). Harga/satuan dan catatan32px berada di bawahnya. Layar kecil membagi kontrol menjadi dua baris.
- Biaya Design: empat chip dengan judul Design A–D dan harga dalam satu baris desktop; dua kolom pada mobile. Stepper dan tombol Catatan tampil di bawah pilihan, dengan satu kontrol aktif. Pergantian opsi/switch tidak menghapus input sementara.
- Catatan produksi langsung berupa textarea berwarna#F7F9FC, minimum40px, membesar sesuai isi dan menyusut kembali. Tidak ada disclosure/kolom catatan tambahan. ResizeObserver dibersihkan ketika dialog ditutup/diganti.
- Cutting Manual LF/Cutting LF Manual: jumlah awal1, minimum1, tombol ±0,1. Jumlah manual tidak berubah ketika ukuran atau jumlah produk berubah. Helper bersama frontend/backend mengenali ID master/legacy dan kedua nama. Kebijakan berlaku pada finishing tersebut di produk LF lain juga; layout baru tetap khusus Albatros.
- Harga finishing memakai jumlah manual × tarif/grosir yang berlaku; harga print/HPP/roll, A1, dan finishing otomatis lainnya tidak berubah. Nilai jumlah lama yang lebih presisi tetap diterima backend tanpa pembulatan paksa. Tidak ada migrasi atau penulisan ulang histori.
- 199 automated tests lulus; tambahan cakupan identitas finishing, jumlah desimal, grosir, dan penyimpanan/edit draft beserta semua catatan. Test area otomatis lama dialihkan ke Transfer Sticker karena Cutting Manual LF kini memang manual.

- Browser revisi: 9 ukuran viewport desktop/mobile (320–1440px), interaksi sentuh finishing/design/catatan, total preview vs API, tutup/buka dialog, simpan/edit draft, DP/SPK, dan stok roll; seluruhnya lulus tanpa error/overflow.
