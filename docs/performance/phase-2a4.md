# Phase 2A.4 — Split storage runtime

## Ringkasan

Split storage terhubung ke server Manna POS, termasuk checkout, pembayaran, Deposit, stok, Project Management, histori, laporan, dan pencetakan. Default tetap legacy. Mode split membutuhkan PostgreSQL sintetis yang disiapkan khusus. PR [#134](https://github.com/mpb-ui/Manna-POS/pull/134) bertumpuk di atas PR [#133](https://github.com/mpb-ui/Manna-POS/pull/133) dengan base `259350b0f6582c90cb12d16420ee44a19b17b1f4`.

Pada workload 1.000 histori yang selesai pada kedua mode, p50 create turun dari 553,3 ke 89,8 ms dan payment dari 589,7 ke 104,1 ms. Peak cgroup aplikasi turun dari 213,8 ke 159,3 MiB. Profil aplikasi 512 MiB dan database 4 GiB menyelesaikan 6.154 operasi pada soak tiga jam di 25.000 histori, dengan peak aplikasi 391,5 MiB. Pada 10.000 dengan profil database produksi yang tercatat, PostgreSQL mencapai 256 MiB dan beberapa p95 melewati target. **Go untuk migration engineering setelah persetujuan Owner. No-Go untuk deployment produksi.**

## Baseline dan batas verifikasi produksi

Read-only metadata Render pada 12 Desember 2026 WITA menunjukkan layanan Singapore 512 MiB, 0,5 vCPU, satu instance dan PostgreSQL 18 256 MiB, 0,1 vCPU. Commit production dan `main` yang tercatat saat audit adalah `737e37de3d43af0f900a921d0a8160cd848422aa`. Akses PostgreSQL read-only dibatasi ACL, termasuk query timestamp. Hitungan order, komposisi byte, pola pengguna dan kesetaraan produksi berstatus **Unverified**. Perkiraan bisnis 20.000 transaksi selama 2,5 tahun digunakan sebagai konteks skala.

| 10.000 histori | Phase 0 | Phase 2A | Phase 2A.1 | Phase 2A.2 | Phase 2A.3 |
| --- | --- | --- | --- | --- | --- |
| Pengukuran utama | HTTP baseline | HTTP warm | HTTP campuran | HTTP campuran | Prototipe repository |
| Cart / Bootstrap | 615 / 928 ms p50 | 7,1 / 19,2 ms p50 warm | 369,9 / 472,1 ms p50 pada run Failed | 174,5 / 168,2 ms p50 workload inti pada 512 MiB | Not Comparable |
| Peak cgroup app / worker | Not Measured | Not Comparable | 504,1 MiB pada run Failed | 243,4 MiB workload inti pada 512 MiB | 64 MiB worker pada profil prototipe |

Perbandingan resmi Phase 2A.4 memakai runtime Phase 2A.2 pada `11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd`, dengan fixture dan jadwal yang sama. Profil, route, dan sampling laporan historis berbeda. [Phase 0](./baseline.md) · [Phase 2A](./phase-2a.md) · [Phase 2A.1](./phase-2a1.md) · [Phase 2A.2](./phase-2a2.md) · [Phase 2A.3](./phase-2a3.md)

## Arsitektur dan alur transaksi

Pada legacy, jalur tulis generik memuat JSONB besar, mendekode domain, menjalankan aturan bisnis, membandingkan bagian, lalu menulis kembali dokumen. Split menyimpan katalog, saldo stok, akun, customer root dan counter di `app_state`. Delapan histori berada di `manna_runtime_records`, dengan posisi stabil dan indeks parsial. Pembaca lama yang meminta semua histori memakai rekonstruksi eksplisit. Handler tetap menggunakan kalkulasi dan kontrak yang sama di kedua mode. [Runtime architecture](../architecture/split-storage-runtime.md) · [Endpoint and writer inventory](./phase-2a4-endpoints.md)

Checkout, pembayaran, Deposit, retur dan mutasi stok mengunci core sebelum memilih record dan memeriksa ulang akun. Order, jurnal, stok, audit dan revisi yang terkait commit dalam satu transaksi. Idempotency dan posisi histori dipertahankan. PostgreSQL menyampaikan notifikasi view setelah commit. Cache POS tetap memakai revisi dan batas waktu promo. Mode yang salah, schema belum disiapkan, marker belum lengkap, atau konfigurasi production membuat startup split gagal.

## Metode perbandingan HTTP

Baseline dan kandidat memakai masing-masing database sintetis baru dengan seed `90127`, 96 job aktif pada workload pendek, 280 produk, 178 baris inventory dan customer fixture yang bertambah bersama histori. Runtime memakai Node 26.15.0, PostgreSQL 18.7, aplikasi 512 MiB/0,5 vCPU tanpa swap, login untuk kasir, Owner, staf produksi dan gudang. Profil PostgreSQL kecil 256 MiB/0,1 vCPU, menengah 1 GiB/0,5 vCPU dan lebar 4 GiB/1 vCPU memakai `shared_buffers` 32, 64 dan 128 MiB. Perubahan profil database mengukur gabungan RAM, CPU dan buffer. Angka tersebut berlaku pada lingkungan sintetis dengan batas yang terukur.

Window 120 atau 380 detik diuji dengan jadwal yang sama pada ketiga profil sesuai matriks. Hasil mencakup cart parallel, edit draft, checkout banyak item, pelanggan baru, pembayaran kasir, PO, pajak, pembatalan, Deposit, retur, PIC, status produksi, stok, Master Data, laporan, lookup historis, dan backup. Stock Scan, check-in pickup dan print claim diuji lewat parity dan browser. p95 membutuhkan 20 sampel sukses dan p99 membutuhkan 100. Jumlah gagal dihitung terpisah dari slot tulis terlewat. Peak PostgreSQL mencakup setup dan operasi. Peak cgroup aplikasi mulai ketika container dibuat. RSS, heap, external dan ArrayBuffer bersifat diagnostik. Perbandingan throughput dibatasi jadwal yang ditentukan, sehingga angka yang sama berarti kedua mode mengikuti tingkat trafik yang sama.

Forced GC diagnostik berjalan setelah window workload dan recovery alaminya berakhir. Sampel steady memakai sepertiga akhir window mixed. Jadwal backup menggunakan tanggal sintetis berganti untuk mengulang capture dan verifikasi penuh. [Probe](../../scripts/performance/readiness-probe.js)

Kandidat yang diukur adalah `880cbd3a271e2eb6eb2b327396dab0d32b627065`. Log dan docs-only/test-only commits berikutnya dilacak di bagian verifikasi. Runner menulis data walaupun workload gagal. Status diambil dari report workload, slot, rekonsiliasi dan container. [Round 1](https://github.com/mpb-ui/Manna-POS/actions/runs/48993888367) · [Round 2](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808)

<!-- Runtime results -->

## Hasil sumber daya dan kapasitas

Sukses, gagal, dan terlewat dihitung di window mixed. Peak/late di bawah memakai MiB. Late adalah median sepertiga akhir window. PG peak mencakup seed dan workload.

| Histori / PostgreSQL RAM dan vCPU | Legacy status, operasi S/G/T | Split status, operasi S/G/T | Legacy app peak / late / PG peak | Split app peak / late / PG peak | Bukti |
| --- | --- | --- | ---: | ---: | --- |
| 1.000 · 1 GiB / 0,5 | Success · 155 / 0 / 0 | Success · 155 / 0 / 0 | 213,8 / 187,0 / 487,2 | 159,3 / 149,8 / 199,0 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650155534) |
| 5.000 · 1 GiB / 0,5 | Failed, DB OOM · 124 / 19 / 12 | Success · 155 / 0 / 0 | 362,7 / 241,6 / 1.024,0 | 185,1 / 171,8 / 315,4 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16649389886) |
| 10.000 · 256 MiB / 0,1 | Incomplete, DB OOM · — | Success · 474 / 0 / 0 | — / — / 256,0 | 267,2 / 233,6 / 256,0 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16649414369) |
| 10.000 · 1 GiB / 0,5 | Incomplete, DB OOM · — | Success · 474 / 0 / 0 | — / — / — | 244,7 / 198,6 / 702,2 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16649614607) |
| 10.000 · 4 GiB / 1 | Failed, app OOM · 132 / 228 / 111 | Success · 474 / 0 / 0 | 512,0 / — / 3.340,2 | 256,1 / 200,5 / 782,8 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650610655) |
| 20.000 · 1 GiB / 0,5 | Failed, app OOM, DB OOM · 19 / 90 / 43 | Success · 155 / 0 / 0 | 512,0 / — / 1.024,0 | 303,8 / 247,5 / 697,5 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16649538595) |
| 25.000 · 1 GiB / 0,5 | Incomplete, DB OOM · — | Success · 474 / 0 / 0 | — / — / 1.024,0 | 348,9 / 276,9 / 1.024,0 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650395565) |
| 25.000 · 4 GiB / 1 | Failed, app OOM, DB OOM · 59 / 284 / 128 | Success · 474 / 0 / 0 | 511,9 / — / 4.096,0 | 356,9 / 279,6 / 1.203,6 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16649868524) |
| 50.000 · 4 GiB / 1 | Failed, app OOM, DB OOM · 15 / 94 / 43 | Success · 155 / 0 / 0 | 447,4 / — / 4.096,0 | 495,8 / 454,5 / 1.548,2 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650528692) |
| 100.000 · 4 GiB / 1 | Incomplete · — | Failed, app OOM · 47 / 74 / 31 | — / — / 3.299,1 | 509,3 / — / 2.063,5 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650566873) |

Kandidat PostgreSQL 256 MiB menyelesaikan 10.000 dengan peak database sama dengan batas hard. Cart p95 607,4 ms, bootstrap 993,5 ms, payment 2.089,4 ms, dan PIC 1.794,3 ms melampaui ambang. Profil database 1 GiB menuntaskan 25.000, dengan peak mencapai 1.024 MiB dan PIC p95 masih 1.475,6 ms.

## Latensi operasi HTTP

Kolom berisi p50 / p95 dalam ms. Tanda — menunjukkan sampel yang belum cukup atau endpoint yang belum terukur. Angka 1.000 adalah perbandingan penuh ketika kedua mode menyelesaikan workload.

| Operasi mixed | 1.000 legacy PG 1 GiB | 1.000 split PG 1 GiB | 10.000 split PG 1 GiB | 10.000 split PG 4 GiB | 25.000 split PG 1 GiB | 25.000 split PG 4 GiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cart | 40,9 / 179,4 | 27,4 / 85,7 | 26,5 / 101,0 | 26,0 / 87,9 | 40,5 / 372,1 | 32,8 / 281,2 |
| POS bootstrap | 56,9 / 304,3 | 41,4 / 89,8 | 101,4 / 205,5 | 90,4 / 110,1 | 91,3 / 686,7 | 71,6 / 286,7 |
| Create | 553,3 / — | 89,8 / — | 104,4 / 366,9 | 101,6 / 262,9 | 269,1 / 585,9 | 231,1 / 493,3 |
| Edit | 550,3 / — | 83,6 / — | 149,4 / 300,0 | 125,4 / 183,5 | 274,7 / 763,4 | 222,8 / 688,5 |
| Payment | 589,7 / — | 104,1 / — | 181,0 / 309,9 | 180,9 / 259,6 | 410,3 / 686,8 | 324,4 / 1.895,3 |
| Stok manual | 263,5 / — | 37,6 / — | 45,7 / 123,9 | 45,3 / 108,7 | 68,6 / 507,9 | 57,2 / 168,0 |
| PIC | 407,8 / — | 50,7 / — | 101,9 / 147,4 | 108,6 / 130,7 | 203,2 / 1.475,6 | 156,8 / 569,1 |
| Status item | 499,9 / — | 52,0 / — | 67,7 / 143,4 | 76,3 / 133,5 | 203,4 / 781,4 | 168,3 / 1.800,4 |
| Nota historis | 192,3 / — | 13,4 / — | 14,2 / — | 14,1 / — | 103,0 / — | 145,7 / — |
| Customer detail | 128,4 / — | 7,1 / — | 44,5 / — | 22,6 / — | 157,1 / — | 50,2 / — |
| Laporan | 208,0 / — | 130,3 / — | 1.490,3 / — | 1.515,8 / — | 7.100,3 / — | 5.225,3 / — |
| Master Data update | 383,4 / — | 182,0 / — | 44,1 / — | 107,7 / — | 79,6 / — | 52,5 / — |
| Backup | 888,2 / — | 113,5 / — | 1.852,9 / — | 1.253,6 / — | 3.774,5 / — | 2.055,9 / — |

| Operasi / tahap | 1.000 legacy PG 1 GiB | 1.000 split PG 1 GiB | 10.000 split PG 1 GiB | 25.000 split PG 1 GiB | 25.000 split PG 4 GiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Startup s / peak MiB | 1,61 / 52,7 | 1,06 / 47,6 | 2,65 / 53,3 | 7,31 / 59,8 | 4,32 / 60,7 |
| Cart warm p50 / p95 ms | 8,1 / 85,0 | 8,4 / 84,8 | 9,8 / 76,1 | 11,3 / 79,8 | 8,9 / 82,9 |
| Bootstrap warm p50 / p95 ms | 63,3 / 159,3 | 22,4 / 153,6 | 61,0 / 92,1 | 84,3 / 164,1 | 67,6 / 157,0 |
| Master Data bootstrap isolated p50 / p95 ms | 96,1 / 186,1 | 102,6 / 189,0 | 103,4 / 186,4 | 112,6 / 217,4 | 100,7 / 194,8 |
| Throughput sukses req/s | 1,292 | 1,292 | 1,246 | 1,214 | 1,228 |
| Error rate mixed | 0,00% | 0,00% | 0,00% | 0,00% | 0,00% |
| Bootstrap mixed payload median KiB | 592,8 | 591,3 | 598,7 | 598,7 | 598,7 |

Agregat memuat p99 ketika jumlah sampel cukup, timing SQL/lock, cache, ukuran payload, heap, external, ArrayBuffer, GC, WAL, temp writes, cgroup dan sampling per menit. Error rate tabel memakai percobaan request, dan slot terlewat selalu ditampilkan terpisah. [Agregat runtime](./evidence/phase-2a4/runtime-round-2.json)

<!-- End runtime results -->

## Memory, locking dan kerja PostgreSQL

Pada ronde pertama, split `d2336b7c86e82c5e548e319763898b76f8fc2dde` gagal pada 50.000 dengan cgroup OOM saat pembacaan laporan berjalan. Pada 100.000, heap mendekati 247 MiB sebelum fatal V8 sewaktu laporan masuk. Trace menunjukkan aktivitas report saat heap tumbuh. Pengamatan tersebut tidak cukup untuk menyimpulkan kebocoran. Commit `880cbd3` membaca report dengan cursor posisi dan batch 64. Order lama memakai item projection selama histori tidak diperlukan utuh untuk penjualan, diskon, pembatalan dan PO. Pengelompokan kategori, mesin, status dan jumlah tetap dihitung oleh service laporan. [Jejak 50.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48993888367/artifacts/16626212009) · [Jejak 100.000](https://github.com/mpb-ui/Manna-POS/actions/runs/48993888367/artifacts/16626785381)

`EXPLAIN ANALYZE` satu lookup order ID pada database lokal dengan 10.000 histori menjelaskan perbedaan pekerjaan query. Ekspansi array lama memakai nested loop dan 107,196 ms. Split memakai indeks record ID dan 0,035 ms. Ini satu pengukuran query diagnostik pada fixture sintesis, tanpa cgroup aplikasi. [Plans](./evidence/phase-2a4/manna24-plans-final.json)

Pengulangan diagnostik mencatat 94,707 ms dan 0,027 ms. Pada fixture tersebut, `manna_runtime_records` memakai 28,00 MiB tabel dan 8,59 MiB indeks. `app_state` legacy memakai 8,51 MiB tabel, dan core split 0,41 MiB tabel. Ukuran PostgreSQL tersebut mengukur relasi fisik, termasuk alokasi/TOAST sesuai fungsi `pg_table_size`. [Relasi dan plan](./evidence/phase-2a4/manna24-profile-costs.json)

Pada 1.000 histori, delta WAL selama sampel mixed turun dari 69,1 ke 11,6 MiB, temp writes dari 651,6 ke 0 MiB, dan waiter yang terlihat dari 1 ke 0. Ukuran DB sesudah seed justru bertambah dari 9,62 ke 13,04 MiB, termasuk baris dan indeks. WAL adalah selisih LSN sepanjang window yang juga memuat snapshot, login dan aktivitas lain. Nilai ini tidak bisa digunakan sebagai WAL per transaksi individual. Ukuran fisik database mencakup tabel dan indeks fixture. Core JSONB terpisah tercatat 57.756 byte pada fixture yang sama. [Agregat runtime](./evidence/phase-2a4/runtime-round-2.json)

Pengujian lima pembayaran tunai berurutan pada 10.000 histori mencatat median WAL sekitar 8,45 MiB pada legacy dan 0,095 MiB pada split. p50 HTTP masing-masing 2.306 dan 130 ms, dengan p50 `db_mutation` 2.270 dan 91 ms. LSN diambil sebelum dan sesudah tiap request dalam cluster khusus. Hasil mencakup pekerjaan yang terjadi di window request, termasuk aktivitas PostgreSQL yang kebetulan berjalan. Pengujian diagnostik ini tanpa batas container yang terverifikasi dan tidak digabungkan ke hasil mixed. [Sampel pembayaran](./evidence/phase-2a4/manna24-payment-cost.json)

Shared lock masih membatasi write yang overlap. Metrik `lock_wait` mengukur SELECT pengunci, dan `locked_work` mengukur kerja setelah lock hingga COMMIT dikirim. Poll `pg_stat_activity` dapat melewatkan antrean singkat. Cache quote melakukan 24 hit dari 50 read dan 24 fill pada 1.000 dalam mixed. Cache bootstrap melakukan 20 fill pada 20 read karena jadwal memicu perubahan yang relevan. Perbaikan di workload ini tidak mengandalkan bootstrap selalu warm.

Pada pengulangan 100.000, legacy ditolak PostgreSQL dengan `54000` saat penyiapan fixture. Split berhasil menerima traffic, lalu mencapai OOM 45,7 detik setelah mixed dimulai. Satu report sudah berjalan sekitar 25 detik saat HTTP terputus. Heap sampel terakhir sekitar 202 MiB, dan peak cgroup teramati 509,3 MiB sebelum kernel kill. PostgreSQL tetap di bawah limit dengan peak 2.063,5 MiB. Hal ini membatasi klaim kapasitas aplikasi 512 MiB, meskipun p50 beberapa transaksi awal lebih rendah dan database mempertahankan headroom. Selektivitas report mengurangi alokasi awal. Jumlah objek historis dan kerja rekap masih tumbuh dengan rentang yang dihitung. Uji sensitif app 1 GiB memakai PostgreSQL 4 GiB yang sama. [Trace 100.000](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650566873)

Pada 50.000, seluruh 155 operasi selesai dalam mixed 120 detik, dengan peak aplikasi 495,8 MiB, late median 454,5 MiB dan headroom peak 16,2 MiB. Cart p95 1.087 ms dan bootstrap p95 984 ms melampaui target. Report p50 12,39 s dan backup p50 5,51 s masing-masing hanya dua sampel. Hasil tersebut memverifikasi operasi dan integritas pada window itu, dengan kapasitas berkelanjutan yang belum terbukti. [Trace 50.000](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650528692)

<!-- Resource sensitivity -->

## Sensitivitas RAM dan CPU aplikasi

Profil 100.000 memakai PostgreSQL 4 GiB/1 vCPU, 96 job aktif dan jadwal mixed 120 detik yang sama. Tambahan RAM memungkinkan kedua profil 1 GiB menyelesaikan workload. Tambahan CPU menurunkan tail latency. Keduanya melewati target aplikasi untuk peak 80% dan steady 70%.

| RAM/CPU aplikasi | S/G/T | App peak / late (MiB) | PG peak (MiB) | Cart / POS bootstrap p95 (ms) | Report p50 (s) | Hasil |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 512 MiB / 0,5 | 47 / 74 / 31 | 509,3 / — | 2.063,5 | — / — | — | Failed, app OOM |
| 1 GiB / 0,5 | 155 / 0 / 0 | 916,6 / 734,1 | 2.534,8 | 1.484 / 1.692 | 17,03 | Workload selesai. Headroom dan p95 tidak memenuhi target |
| 1 GiB / 1 | 155 / 0 / 0 | 985,9 / 809,3 | 2.361,3 | 302 / 378 | 7,90 | Workload selesai. Headroom tidak memenuhi target |

Pada 100.000, jumlah customer naik bersama histori menjadi 14.286. Core tetap memuat profil customer yang digunakan untuk resolusi alias. Invoice dan ledger memakai record terindeks. Perubahan p95 lintas skala mencakup pengaruh gabungan pertumbuhan customer dan histori. [Resource run](https://github.com/mpb-ui/Manna-POS/actions/runs/49054418740) · [Agregat](./evidence/phase-2a4/runtime-app-sensitivity.json)

Matriks lanjutan memakai PostgreSQL 4 GiB/1 vCPU, window 380 detik dan 96 job aktif. Seluruh profil berikut menyelesaikan 474 request, tanpa slot terlewat, OOM, atau restart.

| Histori | RAM/CPU aplikasi | App peak / akhir MiB | PG peak MiB | Cart / POS / PIC p95 ms | Report p50 ms | Bukti |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 10.000 | 2 GiB / 1 | 303,1 / 243,7 | 756,0 | 40,5 / 97,9 / 101,1 | 860 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49055071636/artifacts/16650743972) |
| 10.000 | 2 GiB / 2 | 333,2 / 244,1 | 756,0 | 30,2 / 49,2 / 77,1 | 529 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49056359229/artifacts/16652136716) |
| 50.000 | 1 GiB / 0,5 | 561,1 / 413,3 | 1.845,9 | 822,4 / 496,9 / 684,3 | 11.224 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49055071636/artifacts/16650539464) |
| 50.000 | 1 GiB / 1 | 576,4 / 431,3 | 1.754,7 | 51,3 / 251,3 / 224,9 | 3.204 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49055071636/artifacts/16650963507) |
| 100.000 | 2 GiB / 1 | 1.030,8 / 694,5 | 2.547,3 | 199,5 / 901,0 / 3.216,7 | 8.821 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49055071636/artifacts/16651144347) |
| 100.000 | 2 GiB / 2 | 1.032,7 / 699,3 | 2.577,8 | 74,9 / 309,7 / 1.562,2 | 7.195 | [ZIP](https://github.com/mpb-ui/Manna-POS/actions/runs/49056359229/artifacts/16651669276) |

Pada resource 2 GiB/1 vCPU, p95 dari 10.000 ke 100.000 tumbuh 4,9× pada cart, 9,2× pada bootstrap, 6,3× pada create, 7,2× pada payment dan 31,8× pada PIC. Target pertumbuhan 2× terlewati. Pada 100.000, p95 create 761 ms, edit 665 ms, payment 796 ms, stok 1.112 ms dan status item 789 ms masih dalam target. Pada 2 vCPU, p95 bootstrap 310 ms memenuhi target, sementara PIC 1.562 ms masih melebihi 1.000 ms. Pemakaian peak aplikasi hampir sama pada kedua profil 2 GiB. Penambahan CPU mendukung beban ini, dengan tail latency dan agregasi histori yang masih perlu dioptimalkan. [Agregat lanjutan](./evidence/phase-2a4/runtime-app-extended.json) · [Agregat 2 vCPU](./evidence/phase-2a4/runtime-app-cpu2.json)

Pada profil 2 GiB/2 vCPU, pertumbuhan p95 10.000 → 100.000 tetap melampaui sasaran, dengan cart 2,5×, bootstrap 6,3×, payment 7,3× dan PIC 20,3×. Workload yang dijadwalkan 380 detik di 100.000 selesai dalam 395,4 detik setelah request terakhir tuntas. Profil 250.000 masih **Incomplete** karena target skalabilitas pada 100.000 belum terpenuhi. Angka 100.000 berlaku untuk pengujian singkat.

<!-- End sensitivity -->

<!-- Soak results -->

## Soak 25.000 histori

Profil 512 MiB/0,5 vCPU dan PostgreSQL 4 GiB/1 vCPU memenuhi gate workload pendek, peak dan steady memory pada 10.000 dan 25.000. Soak memakai 300 job aktif, satu putaran tulis setiap 180 detik, jadwal baca tetap, dan backup periodik. Tiap durasi memakai fixture baru.

| Durasi | Workload | App peak / median awal / median akhir MiB | PG peak MiB | Cart / bootstrap p95 ms | OOM / restart | Bukti |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 15 menit | Success, 527/527, termasuk 2 backup | 348,7 / 258,9 / 265,5 | 790,7 | 50,6 / 196,7 | 0 / 0 | [Trace](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16650889410) |
| Satu jam | Success, 2.054/2.054, termasuk 5 backup | 356,2 / 263,7 / 276,8 | 790,1 | 48,4 / 184,9 | 0 / 0 | [Trace](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16653237301) |
| Tiga jam | Success, 6.154/6.154, termasuk 15 backup | 391,5 / 285,5 / 307,7 | 820,7 | 46,9 / 208,4 | 0 / 0 | [Trace](https://github.com/mpb-ui/Manna-POS/actions/runs/49051506808/artifacts/16660205967) |

Pada soak tiga jam, headroom aplikasi 120,5 MiB, median cgroup akhir 307,7 MiB, median heap 28,8 → 29,5 MiB dan external sekitar 4,9 MiB. Median cgroup naik 22,2 MiB dari sepertiga awal ke akhir. Peak RSS 453,9 MiB dan peak heap 95,5 MiB bersifat diagnostik. Cache hit quote 93,9%, throughput 0,570 req/s dan PostgreSQL teramati memiliki empat koneksi tanpa waiter pada sampel. Delta WAL 2.437,8 MiB dan temp writes 311,5 MiB. p95 create 289 ms, edit 305 ms, pembayaran 583 ms, PIC 223 ms, status 225 ms dan stok 134 ms. Seluruh rekonsiliasi invoice, kas, Deposit, stok dan izin lulus. [Agregat soak](./evidence/phase-2a4/runtime-soak.json)

Uji satu shift 10 jam berstatus **Incomplete** untuk gate produksi Phase 2A.6. Ketiga soak adalah percobaan kontinu terpisah dengan tempo tulis yang sama.

<!-- End soak results -->

## Correctness dan pemulihan

Parity membandingkan 44 skenario HTTP pada fixture dan kontrak yang sama. Skenario yang lulus mencakup pricing dan stock reservation, cash/QRIS/transfer, Deposit, idempotency, invoice, cancellation, goods return, permission, laporan, barcode/Stock Scan, PIC/status dan payload tiga jenis cetak. Uji dua instance memeriksa payment replay, konflik perubahan PIC dan SSE setelah reconnect. Uji kegagalan memasukkan pemutusan koneksi, restart PostgreSQL, revocation saat lock, deadlock, lock timeout, client timeout/disconnect, kegagalan receipt, capture dan restore, terminasi sebelum dan sesudah COMMIT, serta kehilangan acknowledgement. [Parity and exclusions](./phase-2a4-parity.md)

Backup sintetis 50.000 histori memulihkan 50.097 order, 49.049 mutasi stok dan relasi pembayaran ke tanda terima ke database terpisah, dengan saldo Deposit Rp18.000 terverifikasi setelah login. Capture 6,31 s, restore 19,11 s dan hash snapshot cocok. Payload record snapshot 171.653.836 byte. Pengujian lokal Node 26.15.0 dan PostgreSQL 18.7 ini tidak memiliki limit cgroup yang terverifikasi. Pada skala 1.000, pengujian juga membandingkan inventaris, registry barcode, revisions dan record berurutan. [Bukti recovery](./evidence/phase-2a4/manna24-recovery-final.json)

Rehearsal 100.000 histori memulihkan 100.097 order, 98.106 mutasi stok dan 342.796.099 byte payload record. Capture 12,44 s dan restore 35,11 s. Login setelah restore mengonfirmasi saldo stok, pembayaran, tanda terima dan Deposit yang sama. Checksum snapshot juga cocok. Resource lokal tanpa batas cgroup terverifikasi berlaku untuk kedua rehearsal. [Bukti recovery 100.000](./evidence/phase-2a4/manna24-recovery-100k.json)

Backup V1 tetap membatasi ekspor sebesar 100 MiB. Format recovery sintetis membaca batch terbatas, memverifikasi manifest, dan mengisi target kosong. Produksi memerlukan desain Backup V2, enkripsi dan key management, pengujian disk sementara, rehearsal cutover dan strategi reverse conversion. [Migration requirements](../architecture/split-storage-migration-readiness.md)

## CI dan kesetaraan kode yang diukur

Validasi kode menggunakan `3743c1440ec30e308fbaf6565548ba7fced7b33f`. Git diff dengan commit benchmark dan soak `880cbd3` kosong pada `server.js`, `lib`, `public`, manifest, lockfile, `scripts/performance` dan skrip shell workload. Varian resource menjalankan kode aplikasi yang sama. Commit laporan hanya membawa dokumen dan ringkasan bukti. Pemeriksaan Node, browser dan Print Helper pada head PR tercatat di Checks.

| Check | Hasil | Bukti |
| --- | --- | --- |
| Node 22, PostgreSQL 18 dan audit dependencies | 590 pass, 0 fail, 66 skip. Audit melaporkan 0 kerentanan | [Log](https://github.com/mpb-ui/Manna-POS/actions/runs/49077045517/job/150963325702) · [Daftar skip](./evidence/phase-2a4/ci-skipped.md) |
| Node 26.15, PostgreSQL 18, split parity dan faults | 9 pass, 0 fail, 0 skip, termasuk 44 skenario parity | [Log](https://github.com/mpb-ui/Manna-POS/actions/runs/49077042193/job/150963316971) · [Agregat](./evidence/phase-2a4/ci-split.json) |
| Windows Chromium | Success | [Log](https://github.com/mpb-ui/Manna-POS/actions/runs/49077045504/job/150963325968) |
| macOS WebKit | Success | [Log](https://github.com/mpb-ui/Manna-POS/actions/runs/49077045504/job/150963325734) |
| Linux Chromium, legacy dan split print | 11 pass dan 0 fail per mode pada `dddc595`. Runtime, print harness dan workflow print identik dengan checkout validasi | [Legacy](https://github.com/mpb-ui/Manna-POS/actions/runs/49052590236/job/150884910395) · [Split](https://github.com/mpb-ui/Manna-POS/actions/runs/49052590236/job/150884910242) |
| Print Helper Windows | Success. Publish skipped pada PR | [Log](https://github.com/mpb-ui/Manna-POS/actions/runs/49077045532/job/150963325869) |

Versi harness parity sebelumnya membandingkan tanggal cetak yang dibuat pada menit berbeda di runner. Harness kini memeriksa tanggal WITA terhadap timestamp order asli pada kedua mode sebelum canonical comparison. Suite fault test sebelumnya juga mendapat `57P01` ketika teardown fixture menjatuhkan database sementara pool sudah menyelesaikan `end()` dan socket belum tertutup. Harness kini menunggu event `end` setiap client sebelum cleanup. Sembilan test lulus setelah perbaikan. Harness Linux memeriksa job HTTP dan URL handoff yang diproduksi aplikasi, lalu menjalankan fallback cetak tanpa memanggil OS protocol dialog. Printer fisik dan Helper terpasang perlu smoke test perangkat. [Tanggal](https://github.com/mpb-ui/Manna-POS/actions/runs/49052590253/job/150884910132) · [Teardown](https://github.com/mpb-ui/Manna-POS/actions/runs/49056641835/job/150898235856)

<!-- Opt-in validation -->

Suite opt-in lokal pada `84253e9` dengan Node 26.15, Chromium 158, PostgreSQL 18.7 dan database terpisah per URL fixture mencatat 682 pass, 0 fail dan 1 skip. Uji restart service Docker lulus di Actions. Suite lokal menjalankan pengujian database dan browser yang dilewati oleh job Node standar, termasuk perbandingan laporan/CSV/cetak dan rehearsal rollback legacy ke checkout Phase 2A.2. Job parity `3743c14` mencakup juga race keuangan, stok dan concurrent repricing yang ditambahkan sesudah run lokal. [Hasil opt-in](./evidence/phase-2a4/ci-opt-in.json)

<!-- End opt-in validation -->

## Risiko dan tindak lanjut arsitektur

Report rentang luas, histori customer dengan banyak transaksi, daftar tanpa filter, dan peralihan periode inventaris masih membutuhkan bagian histori yang besar. Customer dan ledger tumbuh bersama data sintetis. Ukuran aktivitas, PO attachment dan blob di produksi belum diketahui, sehingga fixture tidak membuktikan efek R2. Layout split menjaga satu sumber tiap record, namun core lock dan write amplification backup memerlukan pemantauan pada skala lebih besar. Tidak ada estimasi poin kapasitas di luar workload terukur.

Rollback untuk kode yang memakai schema legacy dapat menggunakan revert commit sesuai rencana rilis, setelah memverifikasi schema dan backup. Rehearsal dengan 1.096 order sintetis membuktikan aplikasi default terkini dan rilis tercatat `737e37d` sama-sama menolak layout split. Server split kemudian membuka kembali dan melayani nota lama. Pemulihan setelah split menerima write memerlukan restore terverifikasi atau konversi balik yang menjaga seluruh commit. [Uji kompatibilitas](./evidence/phase-2a4/manna24-compatibility.json) · [Rollback gates](../architecture/split-storage-migration-readiness.md)

<!-- Decision -->

## Keputusan Phase 2A.4

| Keputusan | Status |
| --- | --- |
| Split Storage Architecture | Approved direction |
| Runtime Integration | Complete untuk mode sintetis |
| Business Logic Parity | Pass pada 44 skenario |
| Financial Integrity | Pass pada rekonsiliasi workload yang selesai dan fault tests |
| Inventory Integrity | Pass pada rekonsiliasi workload yang selesai dan fault tests |
| End-to-End Performance | Pass pada gate 10.000–25.000 dengan profil kandidat yang direkomendasikan. Target p95 PIC dan pertumbuhan di 100.000 berstatus Fail. |
| Synthetic Recovery | Pass hingga 100.000 histori sintetis pada resource lokal |
| Migration Engineering Readiness | Go untuk desain dan rehearsal terisolasi setelah review dan persetujuan Owner. |
| Production Migration | Not Authorized |
| Production Deployment | Not Authorized |

**No-Go untuk produksi.** Skala produksi belum terverifikasi. Profil PostgreSQL 256 MiB mencapai limit pada uji 10.000. Validasi satu shift, cutover, Backup V2, rollback setelah split menerima write, dan smoke test printer fisik masih menjadi gate rilis.

Gunakan aplikasi 512 MiB/0,5 vCPU dan PostgreSQL 4 GiB/1 vCPU untuk rehearsal 25.000 berikutnya. Profil tersebut memberi headroom pada soak tiga jam. Pada 50.000, profil yang terbukti dalam workload pendek adalah aplikasi 1 GiB/1 vCPU dengan PostgreSQL 4 GiB. Tambahan CPU dan RAM mengurangi tekanan pada 100.000. Agregasi report, direktori customer dan shared lock tetap perlu diprofilkan untuk target jangka panjang.

<!-- End decision -->

## Reproduksi

Gunakan akun dan database sintetis loopback terpisah serta Node 26.15.0 dan PostgreSQL 18.7. `MANNA_PERF_ISOLATED=1` dan `PERF_DATABASE_URL` harus menunjuk role/uji `manna_perf`. CI memasang DB baru dan tidak memerlukan secrets production. Jalankan `node --test test/split-runtime-postgres.test.js` untuk parity. Workflow `phase-2a4-runtime.yml` dan skrip `run-split-runtime.sh` mengunci resource dan menyimpan trace. `reproduce.mjs --mode profile --orders 10000 --jobs 96` menyimpan plan, `--mode recovery --orders 50000 --jobs 96` mengulang recovery, dan `--mode payment-cost --orders 10000 --jobs 96 --reference <checkout-Phase-2A.2>` mengulang pengukuran WAL. `summarize-runtime.py` membentuk agregat dari ZIP Actions. `npm ci` harus sukses pada kedua checkout sebelum workload dimulai. [Workflow](../../.github/workflows/phase-2a4-runtime.yml) · [Skrip bukti](./evidence/phase-2a4/)

[Ringkasan untuk Owner](./phase-2a4-owner.md)
