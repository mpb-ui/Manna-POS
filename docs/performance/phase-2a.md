# Manna POS — Phase 2A

## Production Readiness Gate — 11 Desember 2026

**Rekomendasi: No-Go untuk deploy produksi.** Phase 2A memenuhi target warm pada kode kandidat terbaru. Workload campuran selesai pada 1.000 dan 5.000 histori sintetis dengan perbaikan p50 cart dan bootstrap. Ukuran state produksi belum terverifikasi. Pada 10.000 histori kandidat melampaui ambang peringatan memori saat peak dan melewatkan satu slot order, sementara baseline mengalami OOM. Pada 25.000 dan 50.000 histori, kedua versi mengalami OOM sebelum aplikasi siap.

### Kompatibilitas Render dan skala produksi

Layanan produksi di workspace `mpb` menjalankan Phase 0 `737e37de3d43af0f900a921d0a8160cd848422aa` dengan satu instance, 512 MiB, 0,5 vCPU, region Singapore, Node v26.15.0, dan Auto Deploy dari `main` per commit. Telemetri versi live yang tersedia untuk 10 Des 14.00 hingga 11 Des 14.00 WITA memiliki 98 sampel pada resolusi 15 menit. Sampel memori memiliki median 103,8 MiB, p95 129,4 MiB, dan maksimum 131,9 MiB. Agregat ini menggambarkan periode pemantauan versi yang berjalan. Resolusi sampel dan cakupan waktunya membatasi penilaian peak sesaat dan headroom kandidat.

Pada **11 Des 2026, 14.28.09 WITA**, percobaan SQL agregat dalam transaksi read-only ditolak. ACL eksternal PostgreSQL produksi tidak mengizinkan koneksi konektor. Ringkasan backup aplikasi memerlukan sesi Owner. Hasilnya, total order, order aktif, produk, baris inventory, dan ukuran dokumen produksi berstatus **Unavailable**. Query hanya meminta hitungan, `pg_column_size(data)`, dan timestamp. Order aktif untuk sizing POS mengikuti inklusi bootstrap, yaitu order yang statusnya di luar `DIAMBIL`, `BATAL`, `CANCELLED`, dan `CANCELED`. Seluruh beban dan data pengujian berasal dari fixture sintetis.

| Histori sintetis | Total order fixture | Order aktif | Produk | Baris inventory | JSON logis (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1.000 | 1.064 | 64 | 280 | 178 | 3,7 |
| 5.000 | 5.064 | 64 | 280 | 178 | 16,5 |
| 10.000 | 10.064 | 64 | 280 | 178 | 32,4 |
| 25.000 | 25.064 | 64 | 280 | 178 | 80,3 |
| 50.000 | 50.064 | 64 | 280 | 178 | 160,1 |

Penambahan histori merupakan proyeksi kapasitas pada komposisi fixture tetap, dengan variasi order, item, mutasi, dan pembayaran dari generator Phase 0. Angka JSON logis dihitung sebelum penyimpanan PostgreSQL. Ukuran itu memiliki basis pengukuran berbeda dari ukuran tersimpan `pg_column_size`. Jumlah order saja juga tidak cukup untuk menyetarakan ukuran state. Benchmark ini menetapkan rentang sintetis yang berhasil dan gagal. Pemetaan rentang itu ke skala produksi masih terbuka.

### Metode benchmark campuran

Kedua versi memakai fixture dan seed yang sama, satu proses Node v26.15.0 di container Docker, cgroup v2 512 MiB dengan swap nonaktif, kuota 0,5 vCPU, dan PostgreSQL sintetis 18.7 di luar cgroup aplikasi. Setiap pasangan diukur berurutan pada runner yang sama. Workload memakai tiga sesi kasir, Owner, operator cetak, dan gudang. Jadwal mencakup quote dan edit cart, bootstrap, simpan dan edit order terjaga, konfirmasi pembayaran, perubahan status Project Management, PIC, mutasi stok, dan edit harga Master Data. Skenario memakai warm-up, idle 15 detik, jadwal campuran 240 detik pada 1.000–5.000 atau 180 detik pada 10.000–50.000, satu perubahan PIC terisolasi, dan pemulihan alami 30 detik. GC eksplisit hanya dijalankan setelah jendela tersebut.

Batas aplikasi dan versi Node cocok dengan layanan live. PostgreSQL sintetis berada di runner yang sama sehingga latensi jaringan, profil database, dan lalu lintas Render sesungguhnya dapat berbeda. Setiap skala memiliki satu pasangan dan durasi pendek. Profiling berlaku untuk kedua versi. Periksa distribusi sesuai skala, terutama ketika jumlah sampel kecil.

[Lima hasil Docker, log JSON, dan artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48727127900) · [Cara menjalankan ulang](../../scripts/performance/README.md#uji-kapasitas-pos)

### Hasil workload campuran

Semua nilai berpasangan ditulis Phase 0 → kandidat. Latensi dalam milidetik dihitung dari request berhasil, dengan minimal 20 sampel untuk p95. Kolom RPS menghitung penyelesaian sukses per detik selama jendela campuran aktual, termasuk waktu menyelesaikan request yang masih berjalan. Persentase gagal mencakup slot terjadwal yang tidak mulai. Langkah lanjutan seperti edit dan bayar hanya terjadi jika create berhasil. Gate menilai satu skenario dari seluruh jadwal, ekspektasi harga, izin, dan kesetaraan hasil tersimpan.

| Histori | Cart p50 / p95 | Bootstrap p50 / p95 | Sukses/gagal | Error | RPS sukses | Status |
| ---: | --- | --- | --- | --- | --- | --- |
| 1.000 | 215,4 → 54,5 / 316,6 → 192,6 | 235,6 → 86,4 / 340,8 → 687,5 | 235/0 → 235/0 | 0,00% → 0,00% | 0,978 → 0,979 | Success, kontrak setara |
| 5.000 | 771,3 → 124,8 / 1.879,0 → 1.305,5 | 1.070,6 → 783,4 / 2.084,4 → 1.112,9 | 235/0 → 235/0 | 0,00% → 0,00% | 0,957 → 0,960 | Success, kontrak setara |
| 10.000 | 1.970,3 → 392,5 / — → 1.945,9 | 1.781,0 → 526,7 / — → 2.001,0 | 6/127 → 169/1 | 95,49% → 0,59% | 0,033 → 0,911 | Failed pada kedua sisi |
| 25.000 | — / — | — / — | 0/0 → 0/0 | — → — | — | Startup Failed, workload Incomplete |
| 50.000 | — / — | — / — | 0/0 → 0/0 | — → — | — | Startup Failed, workload Incomplete |

- **1.000 dan 5.000** menyelesaikan 235 operasi per sisi, termasuk 14 order dengan edit dan pembayaran. Perhitungan, saldo fisik, penolakan akses, dan sidik jari hasil cocok. Cart p50 membaik 75% dan 84%. Bootstrap p50 membaik 63% dan 27%. Throughput pada laju yang dijadwalkan setara.
- **1.000 memiliki regresi p95 bootstrap** dari 340,8 ke 687,5 ms, disertai naiknya p95 span baca database dari 183,1 ke 383,8 ms. Semua 40 bootstrap kandidat mengisi snapshot versi baru dalam jadwal uji ini. Pada 5.000, p95 bootstrap kandidat membaik dari 2.084,4 ke 1.112,9 ms. Data mengaitkan p95 yang memburuk dengan pengisian yang lebih sering dan tail baca database pada pasangan 1.000. Satu pasangan per skala membatasi atribusi ke satu faktor.
- **10.000** menandai kedua sisi Failed. Baseline mati karena OOM setelah siap, lalu request melalui koneksi yang putus gagal. Kandidat menuntaskan 169 operasi dan 9 siklus create/edit/pay tanpa OOM. Satu slot create belum sempat dimulai sebelum jendela berakhir. Rekonsiliasi sembilan transaksi yang selesai, saldo stok, izin, dan tiga quote setelah edit Master Data lulus. Kesetaraan workload penuh di skala ini belum tervalidasi.
- **25.000 dan 50.000** dihentikan oleh cgroup saat startup, tanpa request workload yang dapat diukur. Kolom error dan latensi kosong karena workload Incomplete.

| Histori | DB cart p50 / p95 | DB bootstrap p50 / p95 | Kandidat auth cart / bootstrap p50 |
| ---: | --- | --- | --- |
| 1.000 | 100,6 → 1,2 / 186,9 → 36,5 | 100,5 → 30,3 / 183,1 → 383,8 | 3,6 / 1,0 |
| 5.000 | 484,8 → 80,6 / 1.696,7 → 138,3 | 516,1 → 92,2 / 1.786,9 → 104,9 | 0,5 / 17,9 |
| 10.000 | 805,5 → 129,0 / — → 231,5 | 858,0 → 170,7 / — → 265,2 | 25,8 / 1,2 |

Span `db_read` mengukur waktu dari aplikasi, termasuk antrean, transfer, dan decoding. Span cart meliputi quote dan kalkulasi ulang yang memakai handler sama. Kandidat mengukur span `auth_users` secara terpisah. Request yang gagal dan startup yang terhenti tidak menghasilkan angka latensi sukses untuk dibandingkan.

### Cache dan invalidasi

Probe membedakan hit, pengisian baru, dan permintaan yang menunggu pengisian snapshot bersama. Miss mencakup dua kategori terakhir. Hit rate memakai jumlah pengamatan per scope. Pengisian versi baru adalah proksi frekuensi invalidasi yang diamati, sehingga satu commit dapat terhitung pada beberapa scope. Skenario ini memakai endpoint katalog pada warm-up dan pemeriksaan PIC terisolasi. Katalog tidak dipolling selama fase campuran. Phase 0 belum memakai cache snapshot POS sehingga baseline untuk hit rate tidak berlaku.

| Histori | Scope kandidat | Read | Hit | Miss | Fill / menunggu bersama | Fill setelah versi berubah |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1.000 | `session-users` | 151 | 81 (53,6%) | 70 | 69 / 1 | 69 (17,3/menit) |
| 1.000 | `quote` | 97 | 54 (55,7%) | 43 | 41 / 2 | 41 (10,3/menit) |
| 1.000 | `bootstrap` | 40 | 0 (0,0%) | 40 | 40 / 0 | 40 (10,0/menit) |
| 5.000 | `session-users` | 151 | 72 (47,7%) | 79 | 73 / 6 | 73 (18,3/menit) |
| 5.000 | `quote` | 97 | 31 (32,0%) | 66 | 64 / 2 | 64 (16,0/menit) |
| 5.000 | `bootstrap` | 40 | 13 (32,5%) | 27 | 27 / 0 | 27 (6,8/menit) |
| 10.000 | `session-users` | 111 | 54 (48,6%) | 57 | 51 / 6 | 51 (17,0/menit) |
| 10.000 | `quote` | 72 | 18 (25,0%) | 54 | 51 / 3 | 51 (17,0/menit) |
| 10.000 | `bootstrap` | 30 | 1 (3,3%) | 29 | 29 / 0 | 29 (9,7/menit) |

Pada warm-up 5.000, quote dan bootstrap masing-masing 4 hit dari 5 read setelah satu fill. Saat mutasi berjalan, keduanya turun menjadi sekitar 32%. Perubahan PIC saja memicu satu fill untuk masing-masing scope `session-users`, `quote`, `bootstrap`, dan `catalog` pada 1.000, 5.000, dan 10.000. PIC memang relevan bagi tampilan yang menyertakannya. Fill sesi setelah perubahan PIC memperlihatkan biaya tambahan pada proyeksi yang profil dan izinnya tidak berubah. Token cache mencakup versi PostgreSQL dari seluruh row `app_state`, termasuk perubahan yang berada di luar counter domain publik. Mekanisme ini menjaga visibilitas harga, stok, dan perubahan izin lintas instance. Penyempitan token per domain memerlukan bukti seluruh dependensi dan uji overlap yang setara.

### Memori, GC, dan penyebab batas kapasitas

Angka memori dalam MiB. Startup melaporkan durasi observasi, median RSS proses, dan maksimum sampel cgroup di fase itu. Steady melaporkan median sepertiga akhir jendela campuran. Peak RSS berasal dari high-water mark proses Node. Peak container memakai `memory.peak` cgroup terakhir yang teramati. Itu merupakan batas bawah jika container gugur sebelum sampel berikutnya. Flag `OOMKilled` Docker dan exit 137 mengonfirmasi penghentian. Restart otomatis dimatikan agar penghentian proses terlihat langsung.

| Histori | Versi | Startup s / RSS p50 / cgroup max | Peak RSS / cgroup | Steady RSS / cgroup p50 | Steady heap / external p50 | Proses / restart tak terduga |
| ---: | --- | --- | --- | --- | --- | --- |
| 1.000 | Phase 0 | 5,5 / 125,7 / 112,0 | 282,4 / 218,5 | 261,0 / 195,0 | 27,8 / 14,6 | Siap / 0 |
| 1.000 | Kandidat | 3,8 / 116,6 / 116,5 | 291,9 / 227,6 | 266,6 / 201,3 | 39,5 / 12,8 | Siap / 0 |
| 5.000 | Phase 0 | 12,8 / 243,0 / 294,9 | 546,8 / 483,1 | 430,7 / 356,3 | 96,7 / 43,0 | Siap / 0 |
| 5.000 | Kandidat | 11,2 / 244,3 / 276,9 | 472,3 / 408,2 | 388,8 / 325,1 | 82,3 / 9,1 | Siap / 0 |
| 10.000 | Phase 0 | 20,7 / 310,7 / 424,1 | 569,3 / 512,0 | — / — | — / — | OOM, exit 137 / 0 |
| 10.000 | Kandidat | 16,8 / 309,5 / 397,5 | 522,0 / 457,8 | 444,3 / 366,5 | 180,1 / 36,2 | Siap / 0 |
| 25.000 | Phase 0 | 11,2 / 494,7 / 460,3 | 524,0 / 464,9 | — / — | — / — | OOM, exit 137 / 0 |
| 25.000 | Kandidat | 9,8 / 491,3 / 495,3 | 491,5 / 495,5 | — / — | — / — | OOM, exit 137 / 0 |
| 50.000 | Phase 0 | 3,8 / 106,7 / 350,8 | 107,1 / 350,8 | — / — | — / — | OOM, exit 137 / 0 |
| 50.000 | Kandidat | 4,0 / 106,8 / 416,9 | 403,0 / 416,9 | — / — | — / — | OOM, exit 137 / 0 |

Ambang peringatan untuk penggunaan berkelanjutan adalah 80% atau 409,6 MiB. Peak tetap dinilai sendiri terhadap batas keras dan dampak workload. Kandidat pada 1.000 mencapai peak cgroup 227,6 MiB. Kandidat 5.000 mencapai peak 408,2 MiB, dengan steady 325,1 MiB dan selisih 103,8 MiB dari batas keras pada peak. Kandidat 10.000 memiliki steady 366,5 MiB, peak 457,8 MiB dan selisih 54,2 MiB dari batas keras pada peak. Kandidat 10.000 melampaui ambang peringatan saat peak dan workload belum selesai. RSS proses dan memori cgroup memakai perhitungan berbeda, termasuk penghitungan halaman bersama.

| Histori | Versi | Cgroup p50 awal → akhir mixed | Cgroup p50 sebelum PIC → sesudah PIC/refill → recovery | Recovery p50 RSS / heap / external | Jumlah major GC selama mixed |
| ---: | --- | --- | --- | --- | ---: |
| 1.000 | Phase 0 | 193,8 → 195,0 | 200,4 → 201,1 → 167,9 | 235,2 / 18,2 / 4,8 | 269 |
| 1.000 | Kandidat | 182,7 → 201,3 | 169,9 → 197,9 → 162,6 | 228,7 / 20,9 / 4,7 | 160 |
| 5.000 | Phase 0 | 336,5 → 356,3 | 342,4 → 339,5 → 240,8 | 307,7 / 18,5 / 4,8 | 506 |
| 5.000 | Kandidat | 313,5 → 325,1 | 273,6 → 360,5 → 223,8 | 289,7 / 21,0 / 4,7 | 307 |
| 10.000 | Phase 0 | 349,7 → — | — → — → — | — / — / — | 22 |
| 10.000 | Kandidat | 356,6 → 366,5 | 226,2 → 397,3 → 207,3 | 274,1 / 21,3 / 4,7 | 273 |

Median cgroup naik antara sepertiga awal dan akhir pada kandidat, sementara median heap 1.000 bergerak 39,6 → 39,5 MiB dan 5.000 bergerak 85,4 → 82,3 MiB. Sesudah invalidasi PIC dan pengisian ulang, cgroup kandidat 5.000 turun dari median 360,5 ke 223,8 MiB dalam pemulihan alami. Median heap pemulihan kandidat berada sekitar 21 MiB dan external sekitar 4,7 MiB di semua ukuran yang mencapai fase tersebut. GC eksplisit setelah pemulihan mengurangi heap sekitar 0,1 MiB pada kandidat tanpa penurunan RSS yang berarti. Window tersebut menunjukkan beban temporer dan pemulihan pasca-GC. Durasi 3–4 menit dan komposisi fixture membatasi kesimpulan tentang retensi progresif selama operasional yang lebih panjang.

Trace startup terpisah pada 25.000 histori menempatkan lonjakan pertama ketika `Store.init` membaca dan mendekode baris `app_state` penuh. Pada baseline, RSS berubah 106,3 → 500,4 MiB dan external 5,3 → 202,8 MiB. Kandidat bergerak sekitar 106,9 → 499,9 MiB dan external 5,3 → 202,8 MiB. Kedua proses selesai dari `Store.init`, lalu dihentikan selama mutasi startup dengan pembacaan state penuh berikutnya, sebelum request bisa masuk. Pada ukuran ini, cache snapshot POS dan clone request belum berperan. Pada ukuran yang berjalan, snapshot cache memiliki batas 2 MiB JSON per scope yang ditahan. Angka itu mengukur ukuran serial dan heap objek dapat berbeda. Profil ini tidak mengatribusikan sisa RSS ke snapshot atau clone tertentu. Perbedaan RSS benchmark awal saja belum membuktikan kebocoran memori. [Trace startup terisolasi](https://github.com/mpb-ui/Manna-POS/actions/runs/48727803345/job/149789511168)

### Audit proyeksi dan regresi

- Snapshot quote/bootstrap membawa produk, bahan, finishing, opsi katalog, stok, order yang menyumbang reservasi, dan marker migrasi yang diperlukan normalisasi `syncCatalog`. Snapshot katalog menghidrasi produk dan finishing untuk tampilan. Bootstrap lama dengan `pics` yang belum tersimpan atau versi invoice lama masih menggunakan pembacaan lengkap agar derivasi PIC dan alias invoice memakai konteks yang diperlukan. Edit historis memasukkan order yang diminta secara eksplisit.
- Uji reproduksi menunjukkan marker `a3CategorySplitVersion` hilang dari proyeksi quote/bootstrap. Pada state yang sudah dimigrasi, `syncCatalog` menerapkan ulang split dan dapat memindahkan finishing yang sengaja dibatasi ke Print A3+ ke Sticker A3+. Perbaikan membawa marker ini di proyeksi SQL dan fallback memory. Uji baru membandingkan konfigurasi dengan marker dan state lama yang belum di-split serta menguji stock, visibilitas order aktif, konfigurasi tampilan, dan edit invoice lama di PostgreSQL.
- Suite PostgreSQL membandingkan projected read dengan full read untuk quote, stok dan reservasi, pending order, serta edit historis. Uji pricing, varian, grosir, jenis finishing, kuantitas, dimensi, promosi pada batas WITA, serta keluaran katalog lulus. Uji revision/cache mencakup fill bersama, versi yang datang bersamaan dengan mutasi, perubahan harga lintas instance, penolakan keranjang dengan versi lama, dan pencabutan sesi. Promo dievaluasi pada waktu request walau revision belum berubah.
- Pada pasangan campuran yang lengkap, proof tersimpan cocok untuk hasil harga, tampilan, pembayaran, stok manual dan stok retail. Tiga sesi kasir memverifikasi harga Owner setelah commit. Role operator cetak ditolak saat memanggil cart. Playwright Chromium dengan PostgreSQL membuktikan Owner dan Kasir dapat meninjau perubahan harga lewat Snackbar Refresh tanpa kehilangan keranjang maupun draft. Suite SSE PostgreSQL juga lulus untuk peristiwa commit, filter scope, dan stream yang izinnya dicabut.

### Verifikasi kandidat dan CI

Runtime workload terbatas diuji pada `9c6fae7fc8c0af02e09127d2708a4db6b36bdf3f`. Replay warm Phase 0, trace startup, dan tes browser khusus diuji pada `b5d566241b48c774fb23b780d9d8a1b13356dbef`. Selisih kedua commit hanya berada di alat dan petunjuk benchmark serta workflow sementara. Commit laporan menambah dokumentasi dan membuang workflow sementara. Pohon kode runtime, manifest, dan lockfile sama dengan yang diuji; log dan artefak eksperimen tetap dapat ditinjau melalui run yang tercantum. [Perbandingan commit pengujian](https://github.com/mpb-ui/Manna-POS/compare/9c6fae7fc8c0af02e09127d2708a4db6b36bdf3f...b5d566241b48c774fb23b780d9d8a1b13356dbef) · [Checks PR](https://github.com/mpb-ui/Manna-POS/pull/130/checks)

Replay warm memakai protokol Phase 0, Node v22.23.5, dan paired runner yang sama untuk 1.000 dan 10.000 histori. Protokol ini menguji latensi warm dan kesetaraan kontrak. Pengukuran kompatibilitas resource memakai eksperimen Docker terpisah di atas. Semua skenario replay mencatat 193 request sukses per sisi, 0 gagal, dan sidik jari kontrak yang cocok.

| Histori | Operasi warm | p50 ms | p95 ms | Sukses/gagal | RPS | Payload kedua versi (B) |
| ---: | --- | --- | --- | --- | --- | ---: |
| 1.000 | Cart | 55,1 → 6,1 | 59,1 → 6,9 | 20/0 → 20/0 | 17,8 → 158,4 | 1.481 |
| 1.000 | Bootstrap | 74,1 → 18,8 | 86,6 → 28,3 | 20/0 → 20/0 | 13,3 → 48,0 | 419.378 |
| 10.000 | Cart | 517,2 → 7,1 | 534,2 → 8,4 | 20/0 → 20/0 | 1,9 → 134,9 | 1.481 |
| 10.000 | Bootstrap | 542,6 → 19,6 | 560,1 → 23,4 | 20/0 → 20/0 | 1,8 → 48,7 | 419.378 |

Pada kandidat, pertumbuhan p50 warm 1.000–10.000 mencapai 1,15× untuk cart dan 1,04× untuk bootstrap. Angka tersebut dan p50 absolut 10.000 memenuhi target Phase 2A. [Replay warm](https://github.com/mpb-ui/Manna-POS/actions/runs/48727803345/job/149789511025)

| Pemeriksaan | Lulus | Gagal | Skipped |
| --- | ---: | ---: | ---: |
| Node + PostgreSQL | 583 | 0 | 57 |
| Browser standar Windows Chromium | 23 | 0 | 1 |
| Browser standar macOS WebKit | 21 | 0 | 1 |
| Chromium + PostgreSQL khusus Snackbar/review | 1 | 0 | 0 |

Audit dependency production melaporkan 0 kerentanan moderate atau lebih tinggi. Dari 57 skip Node, 22 lulus di browser standar dan satu lulus di pemeriksaan Chromium khusus. Sebanyak 34 belum dijalankan di gate ini, meliputi browser khusus, tiga integrasi PostgreSQL pembatalan/push, dan satu perbandingan lintas checkout untuk payload finansial, CSV, dan cetak. Perbandingan lintas checkout itu merupakan satu skip yang juga tercatat pada masing-masing browser standar. Unit dan API terkait memiliki cakupan tersendiri. Staging Render dan soak satu shift berstatus Incomplete. [Regresi Node](https://github.com/mpb-ui/Manna-POS/actions/runs/48727808477) · [Browser standar](https://github.com/mpb-ui/Manna-POS/actions/runs/48727808585) · [Browser PostgreSQL khusus](https://github.com/mpb-ui/Manna-POS/actions/runs/48727803345/job/149789510745)

<details>
<summary>Daftar 57 skip Node dan cakupan di job lain</summary>

| # | Nama tes | Cakupan di gate |
| ---: | --- | --- |
| 1 | Chromium POS rolls changed digits, retargets rapid cart changes and preserves checkout | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 2 | Chromium menguji pengajuan, badge, lock produksi, approval dan hasil di tiga sesi | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 3 | pengaturan menangani tiga kondisi izin dan tampilan counter 99+ di Chromium | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 4 | Approval identitas PostgreSQL menyimpan Rp100.000 sekali dan rollback pengaitan saat gagal | Belum dijalankan, memerlukan `TEST_CANCELLATION_IDENTITY_DATABASE_URL` |
| 5 | approval PostgreSQL atomik dan indeks pulih setelah server baru | Belum dijalankan, memerlukan `TEST_CANCELLATION_DATABASE_URL` |
| 6 | Review pembatalan responsif, mempertahankan pilihan, dan retry transaksi hanya mengkredit sekali | Lulus Chromium dan WebKit |
| 7 | perangkat dan outbox PostgreSQL bertahan restart dengan retry terbatas, pencabutan dan deduplikasi | Belum dijalankan, memerlukan `TEST_CANCELLATION_PUSH_DATABASE_URL` |
| 8 | Owner dan Kasir meninjau perubahan harga tanpa menghapus keranjang, mengulang polling, atau menimpa draft | Lulus Chromium + PostgreSQL khusus |
| 9 | List dan Kanban menyinkronkan Antrian Design serta Layout tanpa reload | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 10 | Chromium mengelola bahan DTF di Master Data dan memisahkan dua produk di POS | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 11 | POS and server agree on package tiers, mixed XXL and separate products in desktop and mobile Chromium | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 12 | Harga grosir Finishing mengikuti tingkat tersimpan dan memakai tampilan harga Produk | Lulus Chromium dan WebKit |
| 13 | Master Data mengurutkan tiga tipe, pratinjau langsung, dan katalog Kasir mengikuti refresh | Lulus Chromium dan WebKit |
| 14 | katalog legacy menampilkan kedua record dan menyimpan kode dari versi saat form dibuka | Lulus Chromium dan WebKit |
| 15 | klik ganda Status Order membuka Detail yang sama tanpa mengganti pilihan dan filter | Lulus Chromium dan WebKit |
| 16 | Chromium menuntaskan Testing Mode, Stock Scan saldo aktual, dan Go-Live | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 17 | POS LF menampilkan roll, rotasi, area dan harga yang sama dengan kalkulasi server | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 18 | Lebar 80 px pada Sumber Bahan dan spinner native tetap mendukung bahan desimal | Lulus Chromium dan WebKit |
| 19 | pickup from List, Kanban and Status Order uses one per-item flow on desktop and mobile | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 20 | Validasi pembayaran melalui form native di Chromium | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 21 | Chromium Barcode POS: registrasi saat OFF, HID global, repricing, dialog, dan cetak A4/A3+ | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 22 | Informasi Produk covers POS configurations, scrolling, cart and catalog refresh | Lulus Chromium dan WebKit |
| 23 | Sidebar dan Searchbar sesuai Figma pada tujuh viewport dan mempertahankan navigasi, barcode, dan akses kategori | Lulus Chromium dan WebKit |
| 24 | POS anchors the committed cart row and retains one successful scan highlight through rapid work and checkout | Lulus Chromium |
| 25 | POS menyamakan Laminating HVS dan AP150 dari Master Data, serta menandai tarif grosir yang berlaku | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 26 | Outdoor dan Large Format menjaga pilihan kaidah khusus, jumlah manual, dan hasil ukuran | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 27 | Edit Pesanan memulihkan beberapa Laminating lama dan menjaga snapshot cetak hingga pengguna memilih pengganti | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 28 | Status Order mencetak Tanda Terima dengan ringkasan pembayaran aktual | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 29 | dimensi, tipografi, dan interaksi seluruh kartu POS konsisten pada enam viewport | Lulus Chromium dan WebKit |
| 30 | Informasi Produk dan POS mengikuti pilihan Design di desktop, mobile, dan sesi kasir lain | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 31 | Urutan Produk Terlaris tampil lintas sesi, pulih setelah promo WITA dan mempertahankan keranjang | Lulus Chromium dan WebKit |
| 32 | Owner mengurutkan kartu di desktop dan mobile, Kasir memuat ulang tanpa kehilangan Ringkasan Pesanan | Lulus Chromium dan WebKit |
| 33 | urutan A3 mengatur dropdown dan Sering Dipilih dengan anggota dan varian yang sama | Lulus Chromium dan WebKit |
| 34 | dua kartu dengan ID legacy yang sama tetap terlihat dan pengurutan ambigu ditolak | Lulus Chromium dan WebKit |
| 35 | Chromium menyimpan perubahan nama Varian Bahan dan membacanya kembali di Edit Produk serta POS | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 36 | Chromium memisahkan katalog A3 dan menyediakan finishing Bontak berdasarkan kategori | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 37 | Chromium menampilkan harga setiap pilihan produk satu tingkat dan mempertahankan harga Produk Satuan | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 38 | Grosir jumlah tetap satu baris dan mempertahankan angka ribuan serta perhitungan POS | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 39 | Salin rentang grosir mempertahankan jumlah dan harga terpisah untuk varian dan kombinasi | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 40 | Grosir m² dan meter lari menjaga presisi desimal dan draft saat dasar berganti | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 41 | Project Management synchronizes three browser sessions with focused edits, recovery and per-item pickup | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 42 | Laporan memakai workspace responsif, label Pajak sebaris, dan header tetap sejajar saat scroll | Lulus Chromium dan WebKit |
| 43 | pilihan, pembatalan, DP, PO, filter, pagination dan izin Laporan terjaga | Lulus Chromium dan WebKit |
| 44 | baseline dan kandidat memiliki payload finansial, CSV, dan konten Print yang identik | Belum dijalankan, memerlukan browser dan `TEST_REPORTS_BASELINE` |
| 45 | label eceran mendukung preset, ukuran desimal, validasi batch dan cetak skala fisik | Lulus Chromium dan WebKit |
| 46 | POS roll prices, sticky footer, cart edit and draft review agree with the API on desktop and mobile | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 47 | POS Sticker A3+ memakai media tetap di desktop dan mobile serta memulihkan edit keranjang dan draft | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 48 | 247 SKU terurut, filter dan scroll bertahan saat saldo serta pengaturan stok disimpan | Lulus Chromium dan WebKit |
| 49 | saldo awal mempertahankan pencarian, kategori, anchor terdekat, dan akses per akun | Lulus Chromium dan WebKit |
| 50 | sinkronisasi dua tab mengabaikan respons lama dan menunda refresh selama form opname terbuka | Lulus Chromium dan WebKit |
| 51 | refresh gagal setelah simpan dapat dimuat ulang tanpa mengirim ulang mutasi | Lulus Chromium dan WebKit |
| 52 | header mengikuti scroll vertikal dan horizontal pada laptop serta mobile | Lulus Chromium dan WebKit |
| 53 | Mutasi Stok memuat hasil dan mempertahankan ketiga filter tanpa menimpa Daftar Bahan | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 54 | Chromium Stock Scan: HID, pointer review, timeout retry, cross-tab stock, and print | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 55 | Stock Scan langsung aktif dan memindahkan daftar yang sama setelah enam SKU | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 56 | Stock Scan menyelesaikan antrean HID tanpa menggandakan pembacaan atau mengubah stok sebelum konfirmasi | Belum dijalankan, memerlukan browser yang dikonfigurasi |
| 57 | Chromium global toast, native dialog layering and transaction feedback | Belum dijalankan, memerlukan browser yang dikonfigurasi |

</details>

### Keputusan rilis dan rollback

**No-Go** sampai fixture yang mewakili produksi dapat disusun dari metadata agregat dan menyelesaikan startup serta workload campuran yang lebih panjang di bawah batas yang sama. Uji ulang perlu mencatat margin peak, retensi memori antarsiklus, dan pengulangan p95 bootstrap. Bukti saat ini mencakup skala sintetis sampai 5.000 histori untuk workload lengkap. Pada batas 10.000–50.000, biaya hidrasi dan mutasi state penuh membatasi kapasitas. Pekerjaan lanjutan yang terpisah dapat memprofilkan dan membatasi alokasi di startup serta write, kemudian menilai invalidasi per domain dengan bukti konsistensi. Rekomendasi ini memakai plan 512 MiB yang berlaku.

Setelah ada persetujuan deployment di kemudian hari, verifikasi deploy terakhir yang sehat dan artefaknya sebelum menyentuh `main`, karena merge memicu Auto Deploy. Pantau startup, health, OOM/restart, latensi, dan headroom selama operasi normal. Jika ada regresi, gunakan Rollback dari Render Dashboard ke deploy sehat yang telah diverifikasi, `737e37d` pada saat gate ini. Periksa status Auto Deploy sesudah rollback Dashboard. Selaraskan kembali `main` dengan revert perubahan aplikasi melalui PR dan ulangi smoke test untuk cart, harga, stok, dan sesi sebelum mengaktifkan Auto Deploy. Phase 2A hanya memerlukan rollback kode aplikasi. [Dokumentasi rollback Render](https://render.com/docs/rollbacks)

| Tahap | Status |
| --- | --- |
| Implementasi | Siap review di PR #130, dengan perbaikan proyeksi A3 |
| Automated Testing | CI lulus pada runtime yang diuji, dengan skip tercatat |
| Performance Benchmark | Warm lulus. Mixed lulus 1.000 dan 5.000. Skala 10.000, 25.000, dan 50.000 Failed |
| Skala produksi dan soak | Incomplete |
| Staging Render | Incomplete |
| Owner Review | Menunggu keputusan akhir |
| Merge | Pending |
| Production Deployment | No-Go |
| Production Verification | Pending |

## Laporan implementasi awal

Bagian setelah ini merekam hasil implementasi dan benchmark awal. Keputusan rilis memakai Production Readiness Gate di atas.

## Executive Summary

Phase 2A memperpendek jalur baca Cart / Order Check, review cart, refresh katalog, dan bootstrap POS. PostgreSQL mengirim proyeksi katalog, stok, dan order yang dibutuhkan. Request dengan versi snapshot yang sama memakai cache tervalidasi. Server tetap memeriksa izin, menghitung harga, dan memvalidasi stok. Penyimpanan draft dan pembayaran tetap memvalidasi transaksi di bawah row lock.

## Root Cause

Sebelumnya quote dan bootstrap memanggil pembacaan dan normalisasi seluruh dokumen JSONB. Ukuran histori memperbesar biaya detoast di PostgreSQL, transfer, decoding driver, dan normalisasi aplikasi. Profiling kandidat awal menemukan pembacaan kedua yang ikut membesar. Middleware sesi mengambil daftar pengguna melalui `app_state.data->'users'` pada setiap request. Jalur POS kini memeriksa versi row sebelum memakai snapshot profil sesi yang sudah disanitasi.

## Architecture Comparison

| Tahap | Sebelum | Sesudah |
| --- | --- | --- |
| Sesi | Baca sesi lalu ekstrak pengguna dari JSONB tiap request. | Validasi sesi dengan data sesi terkini. Periksa versi row database sebelum memakai profil pengguna. Bandingkan ID pengguna, masa berlaku, dan versi sesi pada setiap request. |
| Quote dan review | Decode state penuh untuk quote. Mode review mengambil proyeksi katalog per key. | Quote mengambil katalog kalkulasi, inventory dan reservasi yang relevan. Review mengambil katalog dan satu invoice jika sedang diedit. |
| Bootstrap POS | Normalisasi semua order, lalu pilih order dan field yang boleh dilihat pengguna. | Proyeksikan katalog, order nonterminal untuk kontrak respons, dan order yang memenuhi kriteria reservasi. Filter peran dan algoritme tampilan tetap berjalan per request. |
| Penjadwalan promo | Kalkulasi mengevaluasi waktu sekarang. | Cache menyimpan definisi promo. Kalkulasi dan proyeksi campaign mengevaluasi waktu saat digunakan, termasuk ketika counter revisi tetap sama. |
| Perubahan Master Data dan stok | Mutasi menyimpan state dan revisi yang terlihat pengguna dalam satu transaksi. | Cache diperiksa terhadap metadata revisi dan identitas row database yang sama dengan proyeksi saat cache diisi. Token row juga menangkap HPP, SKU, saldo stok, dan perubahan lain yang tidak menambah counter publik. |

Cache menyimpan maksimal satu entri 2 MiB JSON per jalur terdaftar per proses, dengan pengisian bersama untuk request yang menunggu jalur sama. Batas mengukur ukuran JSON serial, sementara ukuran object dalam heap dan clone request bergantung pada runtime. Informasi session yang memuat PIN salt dan hash hanya melewati pembacaan sumber saat pengisian. Snapshot yang ditahan berisi field profil publik dan versi sesi. Barcode dibaca dari registry seperti sebelumnya. Respons khusus pengguna dibangun setelah filter izin.

## Performance Comparison

Benchmark berpasangan memakai Phase 0 `737e37d` dan kode kandidat `cca0466`, dengan fixture dan PostgreSQL loopback terisolasi. Ukuran dataset menyatakan histori dan setiap dataset menambahkan 25 order aktif. Setiap pasangan memakai mesin yang sama. Dataset 1.000 dan 10.000 dijalankan pada satu runner untuk mengukur pertumbuhan. Lingkungan memakai Node v22.23.5 dan PostgreSQL 18.7. Angka baseline berpasangan berbeda dari angka Phase 0 di awal audit karena runner pengujian berbeda.

| Target warm | Baseline berpasangan | Kandidat | Sasaran | Hasil |
| --- | ---: | ---: | ---: | --- |
| Cart p50, 10.000 | 550,3 ms | 7,1 ms | ≤150 ms | Tercapai |
| Bootstrap p50, 10.000 | 574,5 ms | 19,2 ms | ≤300 ms | Tercapai |
| Pertumbuhan p50 cart, 1.000 → 10.000 | 9,47× | 1,01× | ≤1,50× | Tercapai |
| Pertumbuhan p50 bootstrap, 1.000 → 10.000 | 8,07× | 1,03× | ≤2,00× | Tercapai |

Pada 10.000 histori, p50 warm turun 98,7% untuk cart dan 96,7% untuk bootstrap. Payload HTTP berpasangan identik. `db_read` mencakup antrean pool, query, transfer, dan decoding PostgreSQL pada jalur data. `auth_users` mencatat query profil sesi pada kandidat sebagai span terpisah. Throughput menunjukkan request per detik pada jendela sampel.

### Warm

Sebanyak 445 request terukur per sisi selesai tanpa error, mencakup warm, cold, invalidasi, dan sesi paralel. Setiap skenario warm memakai 20 request terukur setelah tiga warmup. Nilai ditampilkan sebagai baseline → kandidat. S/G menyatakan jumlah sukses/gagal.

| Histori | Skenario | Status | p50 ms | p95 ms | db_read p50 ms | Req/s | S/G | Error rate | Respons B |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.000 | Cart 1 baris | Success | 58,1 → 7,0 | 65,3 → 7,9 | 42,64 → 0,43 | 16,9 → 139,6 | 20/0 → 20/0 | 0,0% → 0,0% | 1.481 → 1.481 |
| 1.000 | Bootstrap POS | Success | 71,2 → 18,7 | 76,1 → 23,5 | 43,22 → 0,41 | 14,0 → 49,0 | 20/0 → 20/0 | 0,0% → 0,0% | 419.378 → 419.378 |
| 1.000 | Cart campuran 5 baris | Success | 56,0 → 6,7 | 59,7 → 7,4 | 41,05 → 0,30 | 17,7 → 145,5 | 20/0 → 20/0 | 0,0% → 0,0% | 7.059 → 7.059 |
| 1.000 | Review cart 5 baris | Success | 55,2 → 6,0 | 59,7 → 6,8 | 44,47 → 0,28 | 17,8 → 162,7 | 20/0 → 20/0 | 0,0% → 0,0% | 5.935 → 5.935 |
| 5.000 | Cart 1 baris | Success | 233,0 → 6,8 | 249,3 → 11,2 | 196,39 → 0,35 | 4,3 → 128,0 | 20/0 → 20/0 | 0,0% → 0,0% | 1.481 → 1.481 |
| 5.000 | Bootstrap POS | Success | 256,9 → 20,0 | 283,1 → 24,1 | 198,38 → 0,35 | 3,9 → 47,7 | 20/0 → 20/0 | 0,0% → 0,0% | 419.378 → 419.378 |
| 5.000 | Cart campuran 5 baris | Success | 231,3 → 7,4 | 252,0 → 8,3 | 198,35 → 0,32 | 4,3 → 133,3 | 20/0 → 20/0 | 0,0% → 0,0% | 7.059 → 7.059 |
| 5.000 | Review cart 5 baris | Success | 173,3 → 5,6 | 175,5 → 6,5 | 144,06 → 0,29 | 5,8 → 171,2 | 20/0 → 20/0 | 0,0% → 0,0% | 5.935 → 5.935 |
| 10.000 | Cart 1 baris | Success | 550,3 → 7,1 | 559,4 → 8,3 | 477,77 → 0,43 | 1,8 → 138,7 | 20/0 → 20/0 | 0,0% → 0,0% | 1.481 → 1.481 |
| 10.000 | Bootstrap POS | Success | 574,5 → 19,2 | 589,5 → 24,2 | 482,85 → 0,39 | 1,7 → 49,3 | 20/0 → 20/0 | 0,0% → 0,0% | 419.378 → 419.378 |
| 10.000 | Cart campuran 5 baris | Success | 551,3 → 6,9 | 561,6 → 8,2 | 478,05 → 0,40 | 1,8 → 138,0 | 20/0 → 20/0 | 0,0% → 0,0% | 7.059 → 7.059 |
| 10.000 | Review cart 5 baris | Success | 525,9 → 6,0 | 539,0 → 8,0 | 468,47 → 0,39 | 1,9 → 157,2 | 20/0 → 20/0 | 0,0% → 0,0% | 5.935 → 5.935 |
| 25.000 | Cart 1 baris | Success | 1.314,3 → 6,2 | 1.348,3 → 7,8 | 1.158,39 → 0,31 | 0,8 → 150,4 | 20/0 → 20/0 | 0,0% → 0,0% | 1.481 → 1.481 |
| 25.000 | Bootstrap POS | Success | 1.342,8 → 18,9 | 1.383,5 → 20,8 | 1.157,53 → 0,38 | 0,7 → 51,8 | 20/0 → 20/0 | 0,0% → 0,0% | 419.378 → 419.378 |
| 25.000 | Cart campuran 5 baris | Success | 1.315,4 → 6,7 | 1.351,2 → 7,0 | 1.155,62 → 0,40 | 0,8 → 148,5 | 20/0 → 20/0 | 0,0% → 0,0% | 7.059 → 7.059 |
| 25.000 | Review cart 5 baris | Success | 1.275,4 → 5,7 | 1.298,4 → 6,2 | 1.151,54 → 0,37 | 0,8 → 170,8 | 20/0 → 20/0 | 0,0% → 0,0% | 5.935 → 5.935 |
| 50.000 | Cart 1 baris | Success | 2.408,9 → 6,1 | 2.478,9 → 9,7 | 2.076,13 → 0,33 | 0,4 → 142,8 | 20/0 → 20/0 | 0,0% → 0,0% | 1.481 → 1.481 |
| 50.000 | Bootstrap POS | Success | 2.479,7 → 18,5 | 2.554,2 → 20,9 | 2.093,08 → 0,31 | 0,4 → 52,3 | 20/0 → 20/0 | 0,0% → 0,0% | 419.378 → 419.378 |
| 50.000 | Cart campuran 5 baris | Success | 2.403,6 → 5,9 | 2.473,4 → 6,9 | 2.064,01 → 0,31 | 0,4 → 162,7 | 20/0 → 20/0 | 0,0% → 0,0% | 7.059 → 7.059 |
| 50.000 | Review cart 5 baris | Success | 2.465,3 → 5,3 | 2.502,5 → 5,7 | 2.230,13 → 0,28 | 0,4 → 185,2 | 20/0 → 20/0 | 0,0% → 0,0% | 5.935 → 5.935 |

### Restart, invalidasi dan sesi bersamaan

Cold mengukur request pertama setelah restart aplikasi dan login, dengan dua sampel per sisi. Invalidation mengukur lima request setelah commit perubahan harga Owner. p95 tersedia mulai 20 sampel sukses. Throughput dihitung pada workload yang memiliki jendela batch terukur.

| Histori | Skenario | Status | p50 ms | p95 ms | db_read p50 ms | auth_users kandidat p50 ms | Req/s | S/G | Error rate |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.000 | Cart 1 baris | Success | 66,1 → 49,6 | — → — | 43,34 → 21,91 | 5,03 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 1.000 | Bootstrap POS | Success | 81,8 → 67,1 | — → — | 41,37 → 23,96 | 5,50 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 5.000 | Cart 1 baris | Success | 219,0 → 115,9 | — → — | 173,87 → 72,45 | 20,36 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 5.000 | Bootstrap POS | Success | 263,2 → 146,6 | — → — | 186,80 → 86,38 | 20,87 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 10.000 | Cart 1 baris | Success | 542,1 → 179,7 | — → — | 453,86 → 111,82 | 36,13 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 10.000 | Bootstrap POS | Success | 592,8 → 258,6 | — → — | 472,90 → 164,74 | 48,94 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 25.000 | Cart 1 baris | Success | 1.253,8 → 384,3 | — → — | 1.087,89 → 274,55 | 84,67 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 25.000 | Bootstrap POS | Success | 1.381,7 → 548,3 | — → — | 1.170,08 → 384,70 | 118,91 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 50.000 | Cart 1 baris | Success | 2.135,1 → 689,6 | — → — | 1.868,15 → 534,80 | 122,89 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 50.000 | Bootstrap POS | Success | 2.466,0 → 1.153,5 | — → — | 2.055,71 → 882,87 | 219,22 | — → — | 2/0 → 2/0 | 0,0% → 0,0% |
| 10.000 | Quote sesudah perubahan harga, 5 sesi | Success | 1.479,9 → 258,1 | — → — | 1.386,51 → 1,13 | 0,55 | — → — | 5/0 → 5/0 | 0,0% → 0,0% |
| 10.000 | Cart campuran, 5 sesi bersamaan | Success | 1.682,3 → 28,7 | 1.744,8 → 36,2 | 1.315,79 → 4,66 | 5,19 | 2,8 → 165,0 | 20/0 → 20/0 | 0,0% → 0,0% |


### Memori aplikasi

Pengukuran RSS dan heap adalah sampel proses aplikasi sebelum dan sesudah rangkaian warm. Angka ditampilkan sebagai baseline → kandidat dalam MiB.

| Histori | RSS awal | RSS akhir | Heap terpakai akhir | CPU runner |
| ---: | ---: | ---: | ---: | --- |
| 1.000 | 191,46 → 195,14 | 216,37 → 209,71 | 59,75 → 62,97 | INTEL(R) XEON(R) PLATINUM 8573C |
| 5.000 | 278,74 → 382,13 | 343,26 → 370,59 | 80,27 → 106,73 | AMD EPYC 9V74 80-Core Processor |
| 10.000 | 452,89 → 453,61 | 466,38 → 503,87 | 137,07 → 168,40 | INTEL(R) XEON(R) PLATINUM 8573C |
| 25.000 | 892,68 → 909,58 | 557,22 → 838,03 | 292,78 → 373,13 | INTEL(R) XEON(R) PLATINUM 8573C |
| 50.000 | 1.612,30 → 1.618,11 | 930,96 → 1.467,60 | 546,84 → 714,71 | AMD EPYC 9V74 80-Core Processor |

[Job benchmark dan artefak JSON berpasangan](https://github.com/mpb-ui/Manna-POS/actions/runs/48705849922)

## Regression Test Results

| Pengujian terverifikasi | Lulus | Gagal | Dilewati | Incomplete |
| --- | ---: | ---: | ---: | ---: |
| Node dan PostgreSQL melalui job regresi | 581 | 0 | 57 | 0 |
| Snackbar Refresh di Chromium dan PostgreSQL | 1 | 0 | 0 | 0 |
| Suite Maven Print Helper dengan resource build | 54 | 0 | 0 | 0 |

Workflow browser standar lulus pada Windows Chromium dan macOS WebKit. Sejumlah tes browser yang memerlukan runtime khusus dilewati oleh job Node, lalu skenario sinkronisasi POS dijalankan terpisah. Percobaan awal Maven menemui aset font dan logo yang belum dihasilkan. Rerun menjalankan tahap resource build yang dipakai Print Helper dan lulus 54/54.

[Node dan audit dependency](https://github.com/mpb-ui/Manna-POS/actions/runs/48705856103) · [Browser standar](https://github.com/mpb-ui/Manna-POS/actions/runs/48705856047) · [Sandbox browser POS dan benchmark](https://github.com/mpb-ui/Manna-POS/actions/runs/48705849922/job/149716703059) · [Print Helper](https://github.com/mpb-ui/Manna-POS/actions/runs/48705989626)

## Data Consistency Validation

- Tes PostgreSQL membandingkan quote, order aktif dan konteks edit dengan pembacaan state penuh. Uji stok mencakup reservasi DTF lama, stok fisik yang berubah, dan order yang sudah melakukan commit stok.
- Dua instance aplikasi dengan dua sesi kasir melihat harga baru setelah perubahan Owner. Draft dengan quote lama ditolak dengan `PRICE_CHANGED`. Cache katalog memperbarui HPP walaupun counter pricing publik sama.
- Pengujian membandingkan bootstrap dengan profil sesi dan memeriksa pemisahan HPP Owner dan kasir. Perubahan izin menolak sesi lama pada bootstrap dan cart.
- Suite Chromium memakai sesi Owner dan kasir serta PostgreSQL terisolasi. Skenario memeriksa Snackbar Refresh, review harga, keranjang, dan data draft yang tetap dapat dilanjutkan.
- Benchmark membandingkan sidik jari respons quote, review, bootstrap, error jumlah, dan error ukuran. Identitas generasi database dan waktu login dikeluarkan dari hash. Waktu login diperiksa dalam tes integrasi tersendiri.

## Remaining Bottlenecks

Cold read setelah restart atau mutasi masih mengekstrak dokumen JSONB dan memindai array order di PostgreSQL. Mutasi yang mengganti row, termasuk aktivitas di luar katalog, menyebabkan cache diisi ulang. Jalur login dan briefing terpisah, startup, penulisan draft, Status Order, dan Reports masih dapat membayar biaya histori. Data ukuran produksi dan contention lock tetap menjadi pekerjaan profiling terpisah.

## Risks & Limitations

- Cache cold quote pada 10.000 histori tercatat 179,7 ms. Pengisian awal masih membaca JSONB untuk proyeksi POS dan pengguna sesi. Pada sampel yang sama, p50 span `db_read` adalah 111,8 ms dan p50 `auth_users` 36,1 ms.
- RSS kandidat bergantung pada ukuran state, startup, login, backup, jadwal GC, dan fixture. Skala puluhan ribu order memakai runner sintetis. Pada 50.000 histori, RSS awal berpasangan adalah 1.612,30 → 1.618,11 MiB dan RSS akhir 930,96 → 1.467,60 MiB. Baseline dan kandidat mencapai RSS awal yang serupa. Sampel akhir diambil setelah jumlah request yang sama dan pada durasi run yang berbeda. Pengukuran kapasitas produksi memerlukan fixture dan jendela observasi yang mewakili Render.
- Staging yang tersedia untuk fase ini berupa PostgreSQL dan browser terisolasi di CI. Workspace Render hanya menunjukkan service utama. Latensi jaringan Labuan Bajo, perangkat kasir, scanner fisik dan printer fisik berada di luar hasil lab.

## Deployment & Rollback Plan

Setelah Owner menyetujui PR, validasi dengan fixture staging yang mewakili ukuran histori dan beberapa sesi kasir. Cocokkan total quote, validasi stok setelah mutasi, barcode, sync revisi, dan flow keranjang ketika harga berubah. Gunakan jalur deploy Render dari `main` pada waktu operasional yang disepakati. Pantau health, status rollout, error API, dan latensi operasional dari aktivitas normal.

Jika ada regresi harga, stok, izin, respons realtime, atau error API, rollback kode ke commit Phase 0 `737e37d` atau revert merge Phase 2A. Verifikasi health dan lakukan pemeriksaan operasional ringan setelah rollback. Perubahan ini memakai tabel, konfigurasi, dan penyimpanan transaksi yang sudah tersedia sehingga rollback cukup mengganti kode aplikasi.

## Final Status

| Tahap | Status |
| --- | --- |
| Implementation | Selesai di branch `perf/phase-2a-pos-data-retrieval`. |
| Automated Testing | Lulus pada job regresi dan browser, serta tes Print Helper. |
| Performance Benchmark | Selesai untuk 1.000, 5.000, 10.000, 25.000, dan 50.000 histori. |
| Staging Validation | Lulus pada PostgreSQL dan Chromium terisolasi di CI. |
| Pull Request | [PR #130 terbuka untuk review](https://github.com/mpb-ui/Manna-POS/pull/130). |
| Owner Review | Menunggu keputusan Owner. |
| Merge | Phase 2A menunggu approval. Phase 0 tersedia di `main` pada `737e37d`. |
| Production Deployment | Phase 2A menunggu approval dan merge. |
| Production Verification | Menunggu deployment Phase 2A. |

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
