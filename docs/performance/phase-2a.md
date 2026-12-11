# Manna POS — Phase 2A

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
