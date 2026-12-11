# Phase 2A — Cart dan bootstrap POS

## Audit sebelum implementasi

Basis audit adalah Phase 0 yang tersedia di `main` pada `737e37d`. Profiling pada 1.000 dan 10.000 order menunjukkan p50 quote satu baris 64,6 → 615,2 ms dan bootstrap POS 93,5 → 927,5 ms. Kalkulasi harga quote memakai 0,6–0,7 ms. Span baca dan decode state mencapai 518,0 ms untuk quote dan 757,9 ms untuk bootstrap pada 10.000 order.

| Jalur | Alur saat ini | Data yang dibutuhkan | Alur kandidat |
| --- | --- | --- | --- |
| `POST /api/orders/check` | Ambil seluruh `app_state`, decode JSONB, jalankan normalisasi, hitung quote dan kesiapan stok. Mode review sudah punya proyeksi katalog. | Produk aktif, varian, harga grosir, promo, finishing, profil kalkulator, aturan ukuran dan jumlah, sumber bahan, inventory, order yang bisa mereservasi stok, serta snapshot invoice yang diedit. | Proyeksikan katalog kalkulasi, inventory, dan order yang relevan di PostgreSQL. Ambil invoice edit berdasarkan ID. Gunakan kalkulator, SKU, pemeriksaan izin, dan aturan reservasi existing. |
| `GET /api/bootstrap?view=pos` | Ambil dan normalisasi seluruh state. Proyeksikan katalog, order yang terlihat, dan stok DTF. | Identitas, izin dan revisi, kategori, katalog, promo, urutan kartu, kode barcode sesuai peran, order aktif untuk kontrak respons dan indikator header, serta ketersediaan DTF. | Proyeksikan dependensi POS dan ambil order yang masuk kontrak respons atau dapat memengaruhi stok. Pertahankan normalisasi dan penyaringan per pengguna. |
| Review cart dan refresh katalog POS | Proyeksikan JSONB per key lalu hydrate definisi produk. | Katalog, metadata revisi, dan satu invoice untuk review dalam mode edit. | Gunakan proyeksi katalog yang sama pada tiap cache hit yang versinya sesuai. Evaluasi promo saat quote atau proyeksi respons. |
| Penyimpanan draft dan pembayaran | Mutasi mengambil row lock lalu memakai kalkulasi dan validasi server. | Harga, kondisi stok, transaksi, dan kontrol idempotensi dalam snapshot transaksi yang dikunci. | Tetap memakai jalur mutasi dengan row lock untuk validasi akhir. |

Reservasi stok umum berasal dari order terkonfirmasi yang belum melakukan commit stok pada tahap produksi aktif. Item kaos DTF juga dapat mereservasi di luar tahap tersebut, termasuk snapshot lama berdasarkan ID produk. Item dan invoice yang melakukan commit stok, order batal, dan invoice yang sedang diedit ditangani oleh aturan existing. Inventaris material dan SKU retail memengaruhi hasil hidrasi. Harga pelanggan khusus tidak terpakai pada endpoint quote ini. Data pelanggan diakses oleh endpoint tersendiri, termasuk repeat order.

### Bootstrap POS

- **Kritis** meliputi field respons di atas untuk konfigurator, kartu Produk Pilihan dan promo, Sering Dipilih A3+, scan barcode, edit cart, serta kondisi loading dan error.
- **Dimuat sesuai kebutuhan** meliputi direktori pelanggan, saldo deposit, repeat order, detail riwayat, dan briefing melalui request terpisah.
- **Di luar bootstrap POS** meliputi histori transaksi tertutup yang tidak mereservasi stok, ledger pembayaran dan deposit, audit log, payroll, laporan, dan histori mutasi stok. Respons tetap memakai nilai default bagi field kontrak yang tidak dipakai view ini.

Beranda pada basis audit merender Produk Sedang Promo dan Produk Pilihan melalui `public/pos-home.js`. Sering Dipilih A3+ berasal dari konfigurasi katalog, dan pencarian produk dari katalog lokal. Ranking Produk Terlaris berbasis transaksi tidak ditemukan pada basis ini.

### Cache dan konsistensi

Gunakan versi snapshot PostgreSQL yang dibaca dari database bersama pada setiap request, dengan metadata Data Revision Tracking dan identitas versi row `app_state`. Gabungan ini menangkap perubahan internal seperti HPP dan SKU stok yang bisa dikecualikan dari revisi yang dilihat kasir. Snapshot dikaitkan dengan versi row yang sama dengan data yang dibaca. Revalidasi ini juga berlaku pada setiap instance aplikasi. Invalidasi konservatif setelah perubahan row dapat menyebabkan cold read saat transaksi sering ditulis.

Cache menyimpan proyeksi internal berukuran terbatas dengan satu pembacaan bersama untuk pengisian pada tiap jenis snapshot. Penyaringan peran dan hasil akhir quote dibentuk per request. Waktu promo dan penanda fase promo dihitung dari jam saat request, sehingga perpindahan jadwal tetap terdeteksi tanpa pertambahan revision. Seed atau data lama yang masih memerlukan migrasi lintas invoice memakai jalur kompatibilitas.

`app_state` tetap berupa satu dokumen JSONB. Pengisian cache masih dapat membayar detoast dan pemindaian array order di PostgreSQL. Pisahkan angka cold dan warm untuk mengukur dampaknya. Status Order, Reports, dan jalur tulis di luar optimasi ini.
