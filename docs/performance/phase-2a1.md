# Phase 2A.1 — Startup, Write Path, and Memory

**Rekomendasi No-Go untuk produksi.**

## Executive summary

Phase 2A.1 memindahkan pemeriksaan startup dan mutasi PIC/login ke proyeksi yang lebih kecil. Pembacaan startup yang masih memerlukan dokumen lengkap memakai kursor JSONB. Backup harian menyalin state dan registry barcode secara atomik di PostgreSQL, lalu memverifikasi checksum kanonis dalam batch. Format arsip dan mekanisme rollback tetap kompatibel dengan Phase 2A.

Produksi memakai 512 MiB, 0,5 vCPU, satu instance, dan Node v26.15.0. Jumlah 20.000 transaksi toko selama sekitar 2,5 tahun memberi konteks pertumbuhan sekitar 8.000 transaksi per tahun. Jumlah order, order aktif, produk, inventory, dan ukuran state produksi belum terukur karena ACL PostgreSQL menolak akses read-only yang tersedia. Semua hasil kapasitas di bawah memakai data sintetis.

## Root cause dan alur setelah perubahan

| Jalur | Phase 2A | Phase 2A.1 |
| --- | --- | --- |
| Startup | Kunci `app_state`, ambil dan decode dokumen lengkap, periksa migrasi. Ambil state lengkap lagi saat menyiapkan akun dan katalog. | Kunci row sebelum proyeksi marker dan dependensi migrasi. Pertahankan jalur migrasi dan backup yang diperlukan. Normalisasi one-time membaca section JSONB bertahap. Restart yang sudah lengkap memeriksa marker, akun, dan invoice legacy. |
| Backup dan pemulihan | Baca state dan barcode ke Node, serialisasi untuk simpan, lalu baca ulang snapshot penuh untuk verifikasi. | Salin state dan barcode dengan satu statement di transaksi backup. Verifikasi checksum JSON kanonis yang sama melalui kursor. Verifikasi ulang snapshot lama dan retensi harian tetap berjalan. |
| Kebijakan PIN | Baca state lengkap di bawah lock setiap startup. | Periksa versi dan hasil pemulihan lebih dulu. Migrasi membutuhkan akun, audit, dan backup pemulihan yang terverifikasi. Before-image disalin di PostgreSQL dalam transaksi yang sama. |
| Login | Validasi PIN, ambil state penuh di bawah lock, ubah waktu login, simpan patch. | Setelah verifikasi PIN, kunci row dan baca akun terkait. Validasi ulang status, hash PIN, dan versi sesi sebelum mengubah waktu login. |
| PIC | Decode state penuh, normalisasi, perbarui order dan aktivitas, lalu bandingkan semua section. | Kunci row sebelum mengambil order dan konfigurasi terkait. Simpan order pada posisi semula beserta aktivitas/audit dan revision counter. Project Management menerima snapshot board sesuai urutan commit. Format lama kembali memakai jalur umum. |
| Write dengan banyak dependensi | Normalisasi, serialisasi before-image seluruh section, lalu tulis bagian yang berubah. | Gunakan digest per elemen untuk membandingkan array histori besar. Edit order, pembayaran, stok manual, produksi yang mengonsumsi stok, dan edit Master Data tetap memakai aturan transaksional lengkap. |

Kursor membatasi jumlah elemen yang diterima driver di setiap fetch. PostgreSQL tetap harus membaca JSONB, dan proses aplikasi tetap merakit state penuh ketika normalisasi membutuhkan seluruh histori. Penggunaan memori berikutnya juga dipengaruhi serialisasi patch dan GC. Trace 25.000/50.000 memisahkan batas-batas tersebut. Pada tes PIC lintas instance, proyeksi yang dihitung sebelum memperoleh lock sempat memakai nilai lama. Jalur final menjalankan SELECT proyeksi pada statement berikutnya setelah lock dipegang. Uji simultan memastikan satu update berhasil dan update dengan nilai lama ditolak.

## Metode pengukuran

Perbandingan menggunakan Phase 0 `737e37d` pada 1.000 dan 10.000, Phase 2A `fce6257`, dan Phase 2A.1. Setiap pasangan memakai seed, volume, 64 order aktif tambahan, runner, node, durasi, jeda, dan urutan aktivitas yang sama. Ulangan 1.000 membalik urutan versi. Semua eksperimen kapasitas menggunakan Docker cgroup v2 dengan batas keras 512 MiB, swap 0, 0,5 vCPU, Node v26.15.0, dan PostgreSQL sintetis 18.7 di luar cgroup aplikasi. Ini menyetarakan batas aplikasi. Latensi dan kapasitas database Render belum disimulasikan.

Jadwal mencakup quote dan edit cart oleh tiga kasir, login beberapa role, pembuatan dan edit order, pembayaran, status Project Management, PIC, mutasi stok, dan edit harga oleh Owner. Fase campuran berlangsung 240 detik untuk 1.000/5.000 dan 180 detik pada ukuran lebih besar. Probe merekam RSS, heap, external, memori cgroup, GC, cache, span transaksi, health, restart, dan OOM. Setelah jadwal campuran ada perubahan PIC terisolasi dan jendela pemulihan alami. GC eksplisit hanya dilakukan setelah jendela alami sebagai diagnostik.

Persentil hanya mencakup operasi berhasil. p95 membutuhkan setidaknya 20 sampel. Throughput memakai request sukses per detik pada durasi campuran aktual. Karena langkah edit dan bayar didahului create, jumlah operasi tahap lanjutan turun saat permintaan sebelumnya gagal. `locked_read` menggabungkan pembacaan, antrean lock bila ada, transfer, dan decoding. Pada kandidat, `locked_work` mencatat bagian lock yang teramati setelah SELECT pengunci kembali, sampai aplikasi menerbitkan COMMIT. Angka itu batas bawah waktu lock dan durasi lock yang tepat untuk Phase 0/2A belum terukur. Threshold memori berkelanjutan adalah 409,6 MiB atau 80% dari limit. Peak dan OOM dinilai terpisah.


| Histori sintetis | Total order | Order aktif | Produk | Baris inventory | JSON logis (MiB) |
| --- | --- | --- | --- | --- | --- |
| 1.000 | 1.064 | 64 | 280 | 178 | 3,7 |
| 5.000 | 5.064 | 64 | 280 | 178 | 16,5 |
| 10.000 | 10.064 | 64 | 280 | 178 | 32,4 |
| 20.000 | 20.064 | 64 | 280 | 178 | 64,3 |
| 25.000 | 25.064 | 64 | 280 | 178 | 80,3 |
| 50.000 | 50.064 | 64 | 280 | 178 | 160,1 |
| Soak 5.000 | 5.208 | 208 | 280 | 178 | 16,8 |

### Warm Phase 2A → Phase 2A.1

Replay memakai Node v26.15.0, PostgreSQL sintetis, dan runner yang sama untuk tiap pasangan. Protokol warm mengukur jalur baca. Kompatibilitas resource diuji terpisah melalui cgroup. Kedua versi menyelesaikan 193 request per sisi tanpa error dan sidik jari respons cocok. Pada kandidat, pertumbuhan p50 warm 1.000–10.000 sekitar 1,04× untuk cart dan 1,00× untuk bootstrap.

| Histori | Operasi | p50 (ms) | p95 (ms) | Payload kedua versi (B) |
| --- | --- | --- | --- | --- |
| 1.000 | Cart | 5,18 → 5,08 | 5,58 → 5,90 | 1.481 |
| 1.000 | Bootstrap | 13,63 → 13,97 | 20,19 → 19,15 | 419.378 |
| 10.000 | Cart | 5,20 → 5,31 | 5,67 → 5,88 | 1.481 |
| 10.000 | Bootstrap | 14,44 → 13,96 | 20,31 → 19,80 | 419.378 |

[Replay warm Node 26](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600/job/149821778730)

### Perbandingan workload campuran

| Histori | Versi | Cart p50 / p95 (ms) | Bootstrap p50 / p95 (ms) | Sukses/gagal | Error atau slot terlewat | RPS sukses | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1.000 | Phase 0 | 142,5 / 236,7 | 163,3 / 332,1 | 235/0 | 0,00% | 0,979 | Success |
| 1.000 | Phase 2A | 26,5 / 88,8 | 74,0 / 485,6 | 235/0 | 0,00% | 0,979 | Success |
| 1.000 | Phase 2A.1 | 22,5 / 52,5 | 97,9 / 412,7 | 235/0 | 0,00% | 0,979 | Success |
| 1.000 ulangan | Phase 2A | 21,8 / 89,0 | 73,1 / 483,8 | 235/0 | 0,00% | 0,979 | Success |
| 1.000 ulangan | Phase 2A.1 | 23,0 / 51,1 | 64,8 / 781,8 | 235/0 | 0,00% | 0,979 | Success |
| 5.000 | Phase 2A | 120,8 / 1.290,2 | 810,4 / 1.202,3 | 235/0 | 0,00% | 0,960 | Success |
| 5.000 | Phase 2A.1 | 134,9 / 1.192,2 | 298,9 / 883,8 | 235/0 | 0,00% | 0,966 | Success |
| 10.000 | Phase 0 | 1.235,4 / — | 2.208,2 / — | 6/128 | 95,52% | 0,033 | Mixed Failed, OOM |
| 10.000 | Phase 2A | 696,3 / 2.420,7 | 1.004,6 / 2.530,0 | 154/4 | 2,53% | 0,828 | Failed |
| 10.000 | Phase 2A.1 | 369,9 / 1.871,4 | 472,1 / 2.188,8 | 169/1 | 0,59% | 0,896 | Failed |
| 20.000 | Phase 2A | — | — | 0/0 | — | — | Startup Failed, mixed Incomplete |
| 20.000 | Phase 2A.1 | 27,3 / — | 600,1 / — | 3/129 | 97,73% | 0,017 | Mixed Failed, OOM |
| 25.000 | Phase 2A | — | — | 0/0 | — | — | Startup Failed, mixed Incomplete |
| 25.000 | Phase 2A.1 | — | — | 0/0 | — | — | Setup Failed, mixed Incomplete |
| 50.000 | Phase 2A | — | — | 0/0 | — | — | Startup Failed, mixed Incomplete |
| 50.000 | Phase 2A.1 | — | — | 0/0 | — | — | Startup Failed, mixed Incomplete |
| Soak 5.000 | Phase 2A.1 | 79,9 / 110,0 | 110,6 / 308,3 | 854/0 | 0,00% | 0,949 | Success |

- Pasangan 1.000, ulangan 1.000, dan 5.000 selesai dengan 235 operasi per sisi. Sidik jari quote serta katalog dan rekonsiliasi order cocok dengan Phase 2A. Phase 0 pada 1.000 juga cocok. Seluruh pasangan sukses menyelesaikan dan merekonsiliasi 14 siklus order, edit, dan pembayaran serta pemeriksaan stok manual/retail dan penolakan akses.
- Pada 10.000, Phase 0 gugur karena OOM. Phase 2A kehilangan 4 slot dan Phase 2A.1 kehilangan 1 slot create order walau 169 operasi dan 9 siklus pembayaran selesai. Status kandidat tetap **Failed**. Satu run pengembangan `60f61b8` menuntaskan 174 operasi dengan peak 510,7 MiB. Hasil itu mendahului perbaikan race PIC.
- Pada 20.000 kandidat siap, lalu OOM saat workload penuh mulai. Pada 25.000 kandidat siap, lalu OOM saat setup Master Data membaca state penuh. Pada 50.000 kandidat OOM sebelum siap. Workload yang tidak sempat berjalan berstatus Incomplete. Eksplorasi 100.000 berstatus Skipped karena 50.000 belum bisa startup secara andal.

[Matriks dan artefak per skala](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037)

### Jalur tulis dan waktu lock

Angka dalam milidetik, berdasarkan request sukses. Satu master edit dijadwalkan per run. Hasil 10.000 menggambarkan sampel yang berhasil dari skenario yang secara keseluruhan Failed.

| Histori | Versi | Create p50 | Edit p50 | Bayar p50 | PIC p50 | Status p50 | Stok p50 | Master Data p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5.000 | Phase 2A | 2.015,0 | 1.936,8 | 4.019,8 | 5.389,8 | 3.690,0 | 4.295,4 | 1.869,0 |
| 5.000 | Phase 2A.1 | 1.831,5 | 1.777,6 | 3.610,9 | 3.501,2 | 3.239,1 | 2.277,6 | 1.375,8 |
| 10.000 | Phase 2A | 10.278,0 | 7.823,1 | 10.516,5 | 11.100,9 | 7.978,0 | 12.868,9 | 9.686,5 |
| 10.000 | Phase 2A.1 | 7.237,4 | 7.294,4 | 6.136,1 | 7.739,1 | 5.710,5 | 9.278,9 | 6.308,7 |
| Soak 5.000 | Phase 2A.1 | 1.140,5 | 1.113,5 | 1.180,8 | 668,1 | 2.266,4 | 701,9 | 749,6 |

| Histori | Versi | Operasi | Locked read p50 (ms) | Locked work p50 (ms) | Transaksi p50 (ms) |
| --- | --- | --- | --- | --- | --- |
| 5.000 | Phase 2A | pic | 3.144,5 | — | 4.697,0 |
| 5.000 | Phase 2A | stock | 3.268,0 | — | 4.167,6 |
| 5.000 | Phase 2A | order-create | 448,2 | — | 1.991,6 |
| 5.000 | Phase 2A.1 | pic | 2.487,9 | 1.065,2 | 3.412,9 |
| 5.000 | Phase 2A.1 | stock | 1.463,4 | 775,6 | 2.257,7 |
| 5.000 | Phase 2A.1 | order-create | 440,2 | 1.305,6 | 1.811,4 |
| 10.000 | Phase 2A | pic | 6.357,8 | — | 9.457,4 |
| 10.000 | Phase 2A | stock | 10.021,2 | — | 11.714,8 |
| 10.000 | Phase 2A | order-create | 5.097,9 | — | 10.175,4 |
| 10.000 | Phase 2A.1 | pic | 5.213,0 | 1.803,6 | 6.807,9 |
| 10.000 | Phase 2A.1 | stock | 7.406,5 | 1.514,0 | 8.994,2 |
| 10.000 | Phase 2A.1 | order-create | 4.490,6 | 2.581,0 | 7.190,3 |
| Soak 5.000 | Phase 2A.1 | pic | 79,8 | 637,3 | 653,6 |
| Soak 5.000 | Phase 2A.1 | stock | 176,8 | 494,0 | 688,3 |
| Soak 5.000 | Phase 2A.1 | order-create | 180,8 | 872,2 | 1.126,7 |

Pada 10.000, p50 stock masih 9.278,9 ms dan span baca terkunci 7.406,5 ms pada kandidat. Transaksi penuh yang bersaing untuk row tunggal masih membatasi jadwal checkout. Perubahan PIC mengurangi data yang ditransfer dan menghindari perbandingan state penuh sambil mempertahankan pemeriksaan order dan pemicu revisi.

### Cache dan p95 bootstrap 1.000

Isi sel cache memuat hit/read (hit rate), fill/menunggu fill bersama, dan fill setelah versi berubah. Angka yang diukur per scope dapat menghitung satu perubahan pada beberapa scope. Katalog dicek sebelum dan setelah workload.

| Histori | Versi | Akun sesi | Quote | Bootstrap |
| --- | --- | --- | --- | --- |
| 1.000 | Phase 2A | 82/151 (54,3%) · 68/1 · 68 | 55/97 (56,7%) · 41/1 · 41 | 0/40 (0,0%) · 40/0 · 40 |
| 1.000 | Phase 2A.1 | 95/151 (62,9%) · 55/1 · 55 | 54/97 (55,7%) · 41/2 · 41 | 0/40 (0,0%) · 40/0 · 40 |
| 5.000 | Phase 2A | 76/151 (50,3%) · 72/3 · 72 | 33/97 (34,0%) · 62/2 · 62 | 13/40 (32,5%) · 27/0 · 27 |
| 5.000 | Phase 2A.1 | 81/151 (53,6%) · 67/3 · 67 | 41/97 (42,3%) · 54/2 · 54 | 14/40 (35,0%) · 26/0 · 26 |
| 10.000 | Phase 2A | 51/105 (48,6%) · 46/8 · 46 | 20/69 (29,0%) · 46/3 · 46 | 2/30 (6,7%) · 28/0 · 28 |
| 10.000 | Phase 2A.1 | 52/110 (47,3%) · 53/5 · 53 | 18/72 (25,0%) · 51/3 · 51 | 1/30 (3,3%) · 29/0 · 29 |
| Soak 5.000 | Phase 2A.1 | 350/553 (63,3%) · 201/2 · 201 | 175/353 (49,6%) · 175/3 · 175 | 49/150 (32,7%) · 101/0 · 101 |

Pada pasangan 1.000, bootstrap p95 turun 485,6 → 412,7 ms dengan p95 DB 50,1 → 51,0 ms. Pada ulangan dengan kandidat dijalankan lebih dulu, bootstrap p95 naik 483,8 → 781,8 ms dan p95 DB 76,7 → 298,2 ms. Dalam keempat sisi, semua 40 bootstrap mengisi snapshot. Di ulangan, p95 auth kandidat turun menjadi 1,7 ms sementara span proyeksi katalog naik menjadi 78,2 ms. Tail berkorelasi dengan baca DB dan proyeksi saat snapshot diisi, serta bervariasi walau tingkat cache hit sama. Data belum menempatkan p95 yang lebih tinggi pada satu penyebab tunggal.

Perubahan PIC terisolasi menyebabkan satu fill baru pada masing-masing cache akun, quote, bootstrap, dan katalog pada skala yang mencapai rangkaian invalidasi. PIC relevan untuk beberapa tampilan dan termasuk perubahan yang dapat memicu fill tambahan bagi profil sesi. Kaidah cache konservatif dibutuhkan karena counter permission mengecualikan `lastLoginAt`, counter publik produk dapat mengecualikan HPP dan konfigurasi internal, dan quote/bootstrap bergantung pada SKU, reservasi, order aktif, kategori, finishing, serta promo berdasarkan waktu. Penyempitan token memerlukan bukti untuk seluruh jalur tulis dan interleaving antar-instance. Versi row masih digunakan.

### Memori, GC, dan batas startup

Peak cgroup berasal dari nilai high-water terakhir yang dibaca. Saat proses dibunuh, sampel terakhir bisa berada di bawah limit aktual. Flag Docker `OOMKilled` dan exit 137 mengonfirmasi penghentian. Semua angka memori dalam MiB. Steady adalah median sepertiga akhir mixed.

| Histori | Versi | Startup (s) | Cgroup startup max | Peak cgroup / RSS | Steady cgroup / RSS | Steady heap / external | OOM | Restart |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1.000 | Phase 0 | 5,4 siap | 104,1 | 217,0 / 280,7 | 183,8 / 249,3 | 27,8 / 14,4 | 0 | 0 |
| 1.000 | Phase 2A | 3,5 siap | 105,6 | 230,4 / 294,8 | 206,3 / 271,1 | 41,1 / 5,3 | 0 | 0 |
| 1.000 | Phase 2A.1 | 2,7 siap | 76,4 | 221,7 / 285,7 | 211,5 / 277,5 | 33,5 / 12,7 | 0 | 0 |
| 1.000 ulangan | Phase 2A | 3,5 siap | 107,8 | 228,4 / 293,5 | 211,8 / 277,0 | 40,8 / 5,4 | 0 | 0 |
| 1.000 ulangan | Phase 2A.1 | 4,4 siap | 73,2 | 216,0 / 277,6 | 204,7 / 269,6 | 35,1 / 10,9 | 0 | 0 |
| 5.000 | Phase 2A | 12,4 siap | 284,2 | 391,2 / 456,1 | 285,4 / 324,0 | 102,8 / 9,1 | 0 | 0 |
| 5.000 | Phase 2A.1 | 7,3 siap | 149,9 | 394,4 / 458,7 | 266,2 / 331,0 | 50,8 / 10,4 | 0 | 0 |
| 10.000 | Phase 0 | 22,1 siap | 426,5 | 507,5 / 571,1 | — / — | — / — | Ya | 0 |
| 10.000 | Phase 2A | 20,7 siap | 421,7 | 463,8 / 527,7 | 380,9 / 446,6 | 180,3 / 38,1 | 0 | 0 |
| 10.000 | Phase 2A.1 | 13,5 siap | 213,3 | 504,1 / 567,9 | 327,4 / 390,0 | 126,8 / 46,2 | 0 | 0 |
| 20.000 | Phase 2A | 13,0 gagal | 449,0 | 512,0 / 452,4 | — / — | — / — | Ya | 0 |
| 20.000 | Phase 2A.1 | 25,7 siap | 408,0 | 512,0 / 539,4 | — / — | — / — | Ya | 0 |
| 25.000 | Phase 2A | 12,2 gagal | 500,6 | 506,4 / 565,8 | — / — | — / — | Ya | 0 |
| 25.000 | Phase 2A.1 | 25,2 siap | 423,3 | 502,6 / 555,9 | — / — | — / — | Ya | 0 |
| 50.000 | Phase 2A | 4,2 gagal | 360,1 | 360,3 / 146,9 | — / — | — / — | Ya | 0 |
| 50.000 | Phase 2A.1 | 21,6 gagal | 481,8 | 481,8 / 305,1 | — / — | — / — | Ya | 0 |
| Soak 5.000 | Phase 2A.1 | 8,6 siap | 139,3 | 407,5 / 472,2 | 275,8 / 340,6 | 52,7 / 5,6 | 0 | 0 |

| Histori | Versi | Cgroup awal → akhir mixed | Cgroup sebelum PIC → sesudah PIC → recovery | Recovery RSS / heap / external | Major GC mixed |
| --- | --- | --- | --- | --- | --- |
| 1.000 | Phase 0 | 181,6 → 183,8 | 200,4 → 188,2 → 128,9 | 195,3 / 18,2 / 4,8 | 276 |
| 1.000 | Phase 2A | 203,1 → 206,3 | 199,0 → 205,0 → 174,4 | 240,3 / 20,9 / 4,7 | 162 |
| 1.000 | Phase 2A.1 | 182,8 → 211,5 | 210,4 → 210,4 → 181,9 | 248,5 / 21,0 / 4,7 | 141 |
| 1.000 ulangan | Phase 2A | 192,8 → 211,8 | 182,0 → 202,3 → 167,3 | 233,2 / 20,9 / 4,7 | 165 |
| 1.000 ulangan | Phase 2A.1 | 185,6 → 204,7 | 203,1 → 207,6 → 173,2 | 239,4 / 21,0 / 4,7 | 144 |
| 5.000 | Phase 2A | 273,7 → 285,4 | 315,8 → 333,1 → 191,1 | 257,2 / 21,0 / 4,7 | 318 |
| 5.000 | Phase 2A.1 | 259,3 → 266,2 | 194,0 → 196,9 → 146,6 | 213,2 / 21,3 / 4,7 | 194 |
| 10.000 | Phase 2A | 355,9 → 380,9 | 284,5 → 400,7 → 212,8 | 279,3 / 21,4 / 4,7 | 229 |
| 10.000 | Phase 2A.1 | 307,9 → 327,4 | 216,1 → 217,6 → 151,0 | 217,4 / 21,6 / 4,7 | 187 |
| Soak 5.000 | Phase 2A.1 | 267,0 → 275,8 | 240,7 → 240,9 → 191,6 | 258,4 / 23,0 / 4,7 | 738 |

Trace 25.000 pada Phase 2A menunjukkan RSS 106,9 → 503,0 MiB dan external 5,3 → 202,8 MiB dari baca penuh pertama di `Store.init`. Pada kandidat, startup mengawali mutasi one-time di sekitar RSS 108,4 MiB. RSS mencapai 478,8 MiB setelah normalisasi dan simpan, lalu turun ke 212,0 MiB sesudah backup terverifikasi. Setelah siap, pembacaan penuh Master Data memicu OOM. Pada 50.000, kursor menekan external awal, tetapi proses dihentikan saat mutasi startup. Sampel terakhir menunjukkan heap sekitar 188 MiB dengan external sekitar 6 MiB. State hidup yang dibentuk untuk normalisasi dan serialisasi tetap menekan kapasitas. Peak sepanjang run 10.000 sebesar 504,1 MiB menyisakan 7,9 MiB walau steady kandidat turun dari 380,9 ke 327,4 MiB. [Trace startup 25.000 dan 50.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600/job/149821779143)

### Soak sintetis

Satu proses kandidat berjalan 15 menit pada 5.000 histori dan 208 order aktif. Sebanyak 854 operasi berhasil, 0 gagal, dan 50 order serta pembayaran direkonsiliasi. Peak cgroup 407,5 MiB dengan margin 104,5 MiB. Median cgroup awal → akhir mixed 267,0 → 275,8 MiB, median heap 52,2 → 52,7 MiB, dan median heap recovery 23,0 MiB. Tidak terdeteksi OOM atau restart. Quote dan bootstrap tetap dapat dilayani sambil melakukan mutasi serta pergantian versi snapshot.

Soak satu shift (sekitar 10 jam) berstatus **Incomplete**. GitHub-hosted runner menghentikan job setelah 6 jam dan lingkungan yang tersedia tidak memiliki runner Linux terisolasi dengan durasi satu shift. Prosedur uji shift ada di petunjuk benchmark. [Soak 15 menit](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/job/149820372378) · [Batas runner GitHub](https://docs.github.com/en/actions/reference/limits) · [Prosedur soak](#reproduksi-uji-sintetis)

## Bukti commit

Matriks dan soak menjalankan runtime pada `a0d7003b27f2a5953dad8721c82c7f7ba6fd078d`. Replay warm, pemeriksaan legacy, tes finansial, dan trace dijalankan pada `0444d420ea8f04625a59ebc5ca3ed8c339393a5f`. Perbedaan antara kedua commit adalah fixture tes untuk kontrak SQL dan konfigurasi pengujian sementara. Sumber runtime, manifest, dan lockfile identik. Commit laporan menghapus workflow sementara. [Diff commit validasi](https://github.com/mpb-ui/Manna-POS/compare/a0d7003b27f2a5953dad8721c82c7f7ba6fd078d...0444d420ea8f04625a59ebc5ca3ed8c339393a5f) · [Checks PR #131](https://github.com/mpb-ui/Manna-POS/pull/131/checks)

## Konsistensi dan cakupan tes

| Verifikasi | Lulus | Gagal | Skipped |
| --- | ---: | ---: | ---: |
| Node dan PostgreSQL, termasuk kontrak SQL legacy | 586 | 0 | 57 |
| Browser standar Windows Chromium | 23 | 0 | 1 |
| Browser standar macOS WebKit | 21 | 0 | 1 |
| Suite khusus PostgreSQL pembatalan, backup, A3, startup dan revisi | 20 | 0 | 0 |
| Perbandingan Chromium finansial, CSV, dan cetak lintas checkout | 1 | 0 | 0 |

Suite standard Node melewati 57 judul yang sama dengan [lampiran daftar skip Phase 2A](./phase-2a.md#verifikasi-kandidat-dan-ci). Suite khusus menyelesaikan tiga tes integrasi PostgreSQL yang sebelumnya dilewati, mencakup pengaitan identitas dan Deposit atomik, pemulihan indeks pembatalan setelah restart, dan perangkat/outbox lintas restart. Masing-masing browser standar melewati perbandingan lintas checkout karena environment baseline tidak dipasang pada job standar. Job Chromium khusus menjalankan perbandingan tersebut dan hasilnya cocok. Browser khusus lain yang tidak dipanggil job standar tetap tercatat pada lampiran Phase 2A. Audit dependency pada CI tidak menemukan kerentanan moderate atau lebih tinggi.

Tes baru memastikan jalur startup menghindari decoding penuh setelah normalisasi selesai, tetap migrasi invoice MP yang baru muncul, dua instance membaca PIC terbaru di bawah lock, dan snapshot dengan array bertahap, Unicode, serta barcode memverifikasi dengan checksum lama. Tes restore memulihkan snapshot di skema PostgreSQL terisolasi dan menolak overwrite database target yang terisi. Tes umum menutup harga eceran/grosir, varian, finishing A3, promosi, pembayaran, Deposit, retur, nomor invoice, stok, reservasi, permission, pencabutan sesi, SSE, dan revisi. Permintaan yang selesai pada pasangan campuran yang valid memiliki hasil harga, stok dan izin yang cocok.

[Node PostgreSQL](https://github.com/mpb-ui/Manna-POS/actions/runs/48737619758) · [Chromium dan WebKit](https://github.com/mpb-ui/Manna-POS/actions/runs/48737619765) · [Tes terarah, replay, dan diagnostik](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600)

## Batasan, arsitektur lanjutan, dan rollback

Batas cgroup mengukur proses aplikasi. Cursor menggeser bagian kerja JSONB ke PostgreSQL, termasuk sorting dan potensi disk spill. Penggunaan memori database, WAL, storage sementara, dan durasi lock pada database Render belum terukur. OOM kandidat di skala besar membatasi pembuktian kesiapan. Heap yang turun setelah recovery memberi bukti pemulihan pada jendela yang diukur. Durasi pendek dan variasi cache/GC membatasi kesimpulan retensi jangka panjang.

Prioritas berikutnya adalah proyeksi backend yang terbatas untuk Master Data bootstrap, kemudian profil pembacaan, normalisasi, dan serialisasi payload write besar. Mutasi pembayaran, stok bereservasi, dan invoice tetap membutuhkan validasi lintas domain yang atomik. Jika batas data tetap linear setelah langkah tersebut, usulkan perubahan terkecil untuk memisahkan partisi state operasional dari histori dan minta persetujuan Owner berdasarkan profil kapasitas. Evaluasi token cache internal per domain hanya setelah semua penulis yang mengubah HPP, SKU, harga, stok, dan izin dapat ditelusuri.

**No-Go untuk deployment produksi.** Gate berikutnya memerlukan ukuran agregat yang sah untuk membangun fixture yang setara dengan produksi, soak satu shift, dan headroom peak yang konsisten pada workload tersebut. PR #131 menargetkan branch Phase 2A pada `fce6257`. PR #130 terbuka dan PR #131 diajukan untuk review Owner. Deployment produksi belum dimulai.

Jika nanti disetujui, verifikasi artefak dan commit deploy live sebelum merge karena Auto Deploy mengikuti `main`. Pantau startup, backup harian, OOM/restart, headroom, latensi, harga dan stok dengan lalu lintas normal. Jika terjadi regresi, rollback aplikasi ke deployment sehat yang telah diverifikasi dan selaraskan branch melalui revert PR. Rollback kode mendukung checksum backup yang sama dan metadata persiapan berada di dokumen JSON. Pengembalian data dapat diuji lebih dulu di database terisolasi. [Rollback Render](https://render.com/docs/rollbacks)


## Indeks bukti GitHub Actions

Dua workflow sementara Phase 2A.1 dihapus dari branch. Run dan log tetap dapat ditelusuri dari tautan ini. GitHub menampilkan masa retensi arsip berikut sampai 11 Maret 2027. Reproduksi selanjutnya memakai skrip benchmark yang ada di repository.

| Artefak | Tautan |
| --- | --- |
| a1-readiness-1k | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497508279) |
| a1-readiness-1k-repeat | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497749642) |
| a1-readiness-5k | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497523234) |
| a1-readiness-10k | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497148610) |
| a1-readiness-20k | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16498005910) |
| a1-readiness-25k | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497690930) |
| a1-readiness-50k | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497138419) |
| a1-readiness-soak-15min | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737186037/artifacts/16497209888) |
| phase-2a1-startup-stages | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600/artifacts/16497322587) |
| phase-2a1-warm-head | [Run dan log](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600) · [Artefak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600/artifacts/16497292591) |

Log [tes PostgreSQL terarah](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600/job/149821779029), [paritas finansial, CSV, dan cetak](https://github.com/mpb-ui/Manna-POS/actions/runs/48737612600/job/149821779081), [Node dan audit dependency](https://github.com/mpb-ui/Manna-POS/actions/runs/48737619758), dan [Chromium/WebKit](https://github.com/mpb-ui/Manna-POS/actions/runs/48737619765) tersedia melalui job masing-masing.

## Reproduksi uji sintetis

Gunakan runner Linux terisolasi dengan Docker/cgroup v2 dan PostgreSQL sintetis loopback. Siapkan dependency sesuai [petunjuk benchmark](../../scripts/performance/README.md#uji-kapasitas-pos). Laju tulis default adalah satu siklus setiap 18 detik. Parameter `--write-interval` mengatur jeda dalam detik untuk soak yang lebih panjang. Siapkan sekurangnya empat kali jumlah siklus ditambah empat order aktif untuk jadwal status dan PIC.

```sh
# Soak yang diukur pada Phase 2A.1
node scripts/performance/benchmark-readiness.js --orders 5000 --jobs 208 --seconds 900 --output /tmp/manna-ready-15m.json

# Soak satu shift pada runner terisolasi yang mendukung 10 jam
node scripts/performance/benchmark-readiness.js --orders 5000 --jobs 408 --seconds 36000 --write-interval 360 --output /tmp/manna-ready-shift.json
```

## Audit sebelum implementasi

Basis pengujian Phase 2A adalah `fce62571e8f1de1e604853a3d23bdacaca5f192b`. Phase 0 memakai `737e37de3d43af0f900a921d0a8160cd848422aa`. Benchmark memakai data sintetis dan cgroup aplikasi 512 MiB / 0,5 vCPU.

| Jalur | Alokasi dan dependensi pada Phase 2A | Arah perubahan |
| --- | --- | --- |
| `Store.init` | `SELECT data FOR UPDATE` mengirim seluruh JSONB untuk mengecek marker migrasi, barcode, akses dan revisi. | Baca proyeksi persiapan. Jalankan jalur lama dan backup migrasi apabila versi atau data pendukung belum lengkap. |
| Startup Owner dan katalog | `Store.mutate` mengambil state lagi, menyimpan perbandingan JSON, dan menormalkan histori sebelum pemeriksaan akun. | Simpan bukti bahwa normalisasi startup sudah selesai secara atomik. Aktifkan jalur restart setelah marker dan akun terverifikasi. |
| Backup harian | Baca dokumen lengkap, hitung SHA-256 JSON kanonis, serialisasikan kembali, lalu decode hasil simpan untuk verifikasi. Jalur ini berjalan saat startup dan setiap jam. | Salin snapshot konsisten di dalam PostgreSQL dan hitung checksum yang kompatibel dengan membaca elemen dalam batch terbatas. |
| Kebijakan PIN Owner | Pemeriksaan versi dan backup sebelum migrasi membaca seluruh state. | Ambil versi, akun, dan audit yang relevan. Pertahankan verifikasi backup pemulihan dan tulis before-image dengan SQL. |
| Login | Sesudah verifikasi PIN, seluruh state dikunci, didekode dan diserialisasi untuk `lastLoginAt`. | Pertahankan revalidasi akun dan lock transaksi dengan proyeksi akun. |
| PIC | Mutasi memerlukan order tertentu, PIC, aktivitas, dan otorisasi. Jalur umum juga memuat order lain, stok, pembayaran dan audit. | Tulis order dan aktivitas terkait di bawah lock yang sama. Verifikasi versi revisi dan pengiriman event Project Management. |
| Status, Master Data, stok dan pembayaran | Jalur umum memanggil normalisasi, snapshot perbandingan per bagian, mutasi, lalu commit. Transisi produksi bisa mengonsumsi stok. Simpan/pembayaran memakai reservasi, invoice, dan ledger. | Pertahankan akses penuh untuk operasi dengan dependensi silang. Ukur waktu baca di bawah lock, perbandingan, tulis, dan commit. |
| Cache POS | Versi row dipakai untuk quote, katalog, bootstrap, dan akun sesi. Versi menangkap perubahan HPP, SKU, stok, dan izin di luar counter publik. | Pertahankan token konservatif bagi dependensi yang belum dapat dibuktikan aman. |

Pada trace 25K, pembacaan pertama `Store.init` menaikkan RSS kandidat sekitar 106,9 → 499,9 MiB dan external 5,3 → 202,8 MiB. Proses gugur saat mutasi startup berikutnya. Snapshot POS belum terisi. Pada 10K, kandidat mencapai peak cgroup 457,8 MiB, peak RSS 522,0 MiB, dan external maksimum 160,9 MiB. PIC p50 8.755,1 ms, status 5.525,8 ms, dan stok 9.328,6 ms pada workload yang kehilangan satu slot create. Angka memberi batas alokasi sejak awal. Timing GC dan memori cgroup memerlukan observasi sendiri.

`structuredClone` utama pada jalur PostgreSQL berada pada konfigurasi default, snapshot cache yang dipakai request, serta pembanding inventory dalam mode penyiapan saldo aktual. Mutasi umum PostgreSQL menggunakan object hasil decoding sebagai draft dan menyimpan JSON sebelum/sesudah untuk mendeteksi patch. Mode memory-dev menyalin state. Alokasi saat baca dan serialisasi lock berbeda dari retensi cache.

Akses agregat produksi sebelumnya ditolak ACL. Skala sintetis dipakai sampai metadata read-only tersedia. Perkiraan 20.000 transaksi toko bukan jumlah order di database. [Readiness Phase 2A](./phase-2a.md)
