# Smart Refresh dan revisi data Manna POS

## Alur sinkronisasi

Sebelumnya, **Muat ulang data** memanggil bootstrap. Kasir dapat melihat penawaran lama sampai memuat data kembali, sementara server menghitung checkout menggunakan katalog terkini. Project Management sudah memiliki SSE untuk perubahan pekerjaan produksi.

| Halaman | Sumber pembaruan |
| --- | --- |
| POS | Snackbar persisten untuk katalog. Pratinjau harga dan konfigurasi sebelum menerapkan perubahan pada keranjang. Refresh stok kaos dan saldo Deposit pelanggan terpilih saat aman. |
| Master Data | Snackbar untuk katalog dan konfigurasi. Refresh saldo bahan, daftar pelanggan, dan daftar akun pada bagian yang berwenang. Konflik edit produk, bahan, finishing, mesin, PIC, dan pelanggan diperiksa ketika menyimpan. |
| Status Order | Refresh daftar pesanan dengan pencarian, filter, pilihan, dan posisi tabel yang sedang digunakan. |
| Stok Bahan | Refresh saldo, konfigurasi, dan daftar mutasi pada tanggal yang dipilih. Sinyal satu browser dari Stock Scan tetap tersedia untuk pembaruan cepat. |
| Project Management | SSE untuk perubahan pesanan dan produksi. Pemeriksaan periodik hanya menangani sesi dan versi aplikasi di halaman ini. |
| Laporan | Refresh manual mengikuti laporan dan filter yang sedang digunakan. |

Pengecekan revisi berjalan setiap 30 detik dengan jitter ±15%, satu request aktif per tab, dan backoff hingga 120 detik sebelum jitter. Pembatasan interval dimulai saat sesi aktif, tab terlihat, dan browser online. Pengecekan segera dilakukan saat pengguna kembali ke tab atau kembali online. Perubahan sesi mengosongkan status sinkronisasi lokal. Beberapa jendela yang sama-sama terlihat tetap melakukan pengecekan masing-masing.

Snackbar digabung berdasarkan kelompok revisi yang tertinggal. Menutup snackbar menjaga titik oranye sampai snapshot terbaru berhasil diterapkan. Pekerjaan dalam dialog tetap dipertahankan. Jika pengguna meminta Refresh saat dialog terbuka, penerapan menunggu dialog ditutup.

## PostgreSQL dan kontrak API

Migrasi menambahkan satu baris `main` pada tabel `app_data_revisions`. Sebelum inisialisasi pertama, snapshot `app_state_backups` dengan tag `data-revisions-v1` disimpan dan diverifikasi. Tabel menyimpan UUID generasi, sembilan counter, metadata permission minimum untuk sesi, dan batas waktu promo. Penulisan status dan kenaikan counter berlangsung dalam transaksi yang sama melalui satu statement PostgreSQL. Counter aktif untuk kelompok yang berubah. Perubahan sesi login saja, mutation tanpa perubahan relevan, atau rollback tidak meningkatkan counter terkait. Restart mempertahankan generasi dan counter.

`GET /api/data-revisions?view=pos` memerlukan sesi aktif. Jalur PostgreSQL membaca sesi dan satu baris metadata dalam satu kueri dengan pool yang sama. Contoh respons untuk kasir berikut memuat kelompok yang relevan dengan POS.

```json
{
  "generation": "915733d7-ccdc-4b79-a894-ea82d21e0a18",
  "counters": {
    "products": 105,
    "pricing": 42,
    "finishings": 18,
    "promotions": 7,
    "production": 12,
    "inventory": 328,
    "customers": 87
  },
  "promoPhase": 3,
  "appVersion": "git-commit-sha"
}
```

`orders` dan `permissions` tersedia pada view dan akun yang berhak. `promoPhase` menandai batas waktu promo yang terlewati berdasarkan jam server. Pemulihan backup ke PostgreSQL tujuan yang bersih menginisialisasi generasi baru. Klien juga melakukan sinkronisasi ulang bila dua pemeriksaan berturut-turut menerima counter lebih rendah dalam generasi yang sama.

`GET /api/data-refresh` mengambil bagian katalog, stok, atau daftar pengguna sesuai view dan permission. Snapshotnya menyertakan metadata yang dibaca dalam statement yang sama. Status Order, daftar pelanggan, dan saldo Deposit terpilih memakai endpoint masing-masing. Route transaksi tetap menggunakan pemeriksaan permission dan sesi existing. Pencabutan akses membatalkan sesi lama. Sinkronisasi mengembalikan pengguna ke login sehingga menu dan stream ditampilkan berdasarkan akses baru saat masuk kembali.

## Checkout dan versi aplikasi

`POST /api/orders/check` memanfaatkan pricing engine yang sama untuk meninjau harga, varian, finishing, jumlah, roll, dan sumber bahan. Keranjang mempertahankan harga yang sudah dilihat sampai kasir memilih **Perbarui Harga**. Produk atau pilihan yang tidak berlaku tetap memiliki baris dan alasan perbaikan. Dua kalkulasi yang menghasilkan nominal sama masih dapat berbeda pada konfigurasi. Fingerprint penawaran menangkap perubahan tersebut tanpa menambahkan field pada snapshot invoice. Pembacaan historis standar tetap memakai bentuk respons existing.

Saat simpan draft atau checkout, perbandingan penawaran dan penerbitan pesanan berlangsung di dalam lock transaksi yang sama. Stok DTF dan barang dagangan diperiksa sesuai pengaturan existing. Harga tagihan dan pelunasan invoice yang sudah terbit memakai snapshot transaksi. Formula harga, pemotongan stok, dan penghitungan saldo Deposit memakai alur existing.

Identitas rilis menggunakan `RENDER_GIT_COMMIT` saat tersedia. HTML memberi versi pada entry asset. Saat menerima versi berbeda, pengguna dapat memilih **Update** atau menunda. Update memeriksa perubahan yang belum disimpan, permintaan aktif, dan proses pembayaran. Penyegaran katalog memakai HTTP fetch untuk bagian terkait. Pemuatan ulang browser hanya digunakan saat Update aplikasi disetujui.

Sesi yang dibuka sebelum fitur ini tersedia mulai mendeteksi rilis setelah memuat build yang sudah memuat fitur.

## Pengujian dan benchmark

Pengujian memakai PostgreSQL terisolasi, data fixture, dan Chromium. Dua konteks browser login sebagai Owner dan Kasir. Perubahan Rp10.000 menjadi Rp12.000 melewati snackbar, pilihan **Nanti**, dan persetujuan harga. Uji backend menggunakan 10 unit dan memverifikasi penolakan checkout lama Rp100.000, checkout baru Rp130.000 setelah harga berubah lagi, dan pelunasan invoice awal tetap Rp100.000. Pengujian juga mencakup kegagalan Refresh, dua tab dengan salah satu tab tersembunyi, online dan offline, konflik edit, rollback, saldo Deposit, akses dicabut, dan SSE Project Management. Pengujian restart terpisah mempertahankan generasi pada build yang sama dan memuat asset beridentitas build baru saat Update.

Benchmark membandingkan `main` pada `c90f198` dan fitur baru pada data fixture ekuivalen. Setiap skenario berjalan sekitar 35 detik. Simulasi menggunakan sesi Chromium terlihat, 12 rangkaian quote, checkout, pembayaran dan perubahan PIC, satu perubahan katalog, dan satu refresh manual. CPU dan memori diukur pada proses Node, ukuran jaringan mencakup body respons sinkronisasi yang diamati, dan latensi SSE diukur sampai event diterima. Angka p50/p95 dalam milidetik.

| Sesi aktif | Pengecekan revisi | Revisi p50/p95 | Kueri SQL sebelum → sesudah | SQL p50/p95 sebelum → sesudah | Body sinkronisasi sebelum → sesudah | CPU sebelum → sesudah | RSS akhir sebelum → sesudah |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 13,4 / 13,4 | 288 → 289 | 0,6 / 16,9 → 0,6 / 16,7 | 370.298 → 324.246 B | 2,93% → 1,69% | 322,2 → 344,3 MiB |
| 5 | 5 | 3,3 / 12,5 | 288 → 296 | 0,7 / 21,7 → 0,7 / 22,4 | 414.330 → 325.106 B | 2,71% → 2,63% | 365,9 → 384,5 MiB |
| 10 | 10 | 2,9 / 11,9 | 288 → 300 | 0,7 / 23,2 → 0,7 / 23,9 | 458.383 → 326.181 B | 2,22% → 4,10% | 404,7 → 411,8 MiB |
| 20 | 20 | 3,2 / 7,7 | 294 → 308 | 0,8 / 25,2 → 0,8 / 24,5 | 502.434 → 328.331 B | 3,22% → 3,69% | 421,8 → 430,5 MiB |

| Sesi aktif | Quote konfigurasi p50/p95 | Checkout p50/p95 | Pembayaran p50/p95 | SSE p50/p95 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 15,0 / 29,0 → 12,9 / 19,1 | 38,7 / 57,1 → 37,9 / 101,2 | 35,3 / 54,3 → 37,0 / 58,9 | 35,2 / 56,4 → 36,6 / 53,4 |
| 5 | 14,0 / 22,4 → 15,9 / 48,5 | 42,4 / 55,4 → 45,1 / 92,7 | 43,8 / 70,8 → 52,5 / 77,3 | 41,9 / 68,6 → 42,7 / 58,0 |
| 10 | 14,2 / 22,8 → 14,7 / 24,7 | 47,4 / 60,6 → 51,3 / 82,2 | 43,3 / 80,5 → 54,2 / 67,7 | 42,9 / 105,3 → 54,2 / 95,0 |
| 20 | 14,7 / 30,4 → 15,6 / 28,2 | 45,7 / 130,6 → 51,7 / 59,7 | 45,1 / 52,5 → 49,6 / 58,5 | 44,1 / 65,4 → 50,2 / 52,9 |

Satu respons revisi POS sebesar 215 B. Setiap polling mencapai satu kueri revisi pada semua skenario. Refresh manual menghasilkan satu bootstrap pada baseline dan nol pada fitur baru. Pada 20 sesi, pool mencapai lima koneksi pada kedua versi, lalu turun ke satu koneksi idle pada fitur baru. Pada jendela 20 sesi, RSS fitur bermula dari 443,2 MiB dan berakhir pada 430,5 MiB. Pengamatan singkat ini mencakup pertumbuhan koneksi dan memori sepanjang benchmark, dengan variasi alokasi dan garbage collection selama aktivitas transaksi.

Pada pengulangan khusus 5 sesi dengan 36 rangkaian transaksi, p50/p95 checkout berubah dari 42,3/57,0 menjadi 43,8/59,4 ms, pembayaran dari 41,2/60,7 menjadi 44,6/61,6 ms, dan SSE dari 40,3/62,2 menjadi 43,8/57,7 ms. Pemindahan kenaikan counter ke statement penulisan status membuat selisih total 5 kueri dari 840 menjadi 845, sesuai lima polling. Angka p95 skenario 1 sesi masih dipengaruhi sampel kecil. Hasil alat ukur lokal terutama menggambarkan perilaku fixture dan perlu verifikasi dengan beban Render, browser Windows/macOS, dan pengamatan memori jangka panjang sebelum rilis.

## Rollback

Kembalikan aplikasi ke commit stabil sebelumnya melalui revert perubahan bila diperlukan. Tabel metadata dan backup tambahan dapat dipertahankan. Data transaksi, inventaris, dan pelanggan tetap berada di penyimpanan yang sama. Jika versi lama sempat menerima mutation setelah rollback, siapkan generasi revisi baru dari status terkini sebelum mengaktifkan kembali fitur. Ini menyegarkan counter, batas promo, dan daftar akses tanpa mengembalikan data bisnis ke snapshot yang lebih lama.
