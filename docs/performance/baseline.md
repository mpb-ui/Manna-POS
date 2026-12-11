# Baseline performa Manna POS

## Ringkasan eksekutif

1. **Cart dan scan terverifikasi paling layak diprioritaskan.** Pada dataset 10.000 histori, quote satu item mencapai p50 615 ms. Sekitar 518 ms berada pada span baca PostgreSQL. Kalkulasi harga tetap di bawah 1 ms pada quote satu item di dua dataset.
2. **Bootstrap dan Status Order membawa histori yang jauh lebih besar dari proyeksi akhirnya.** Bootstrap POS p50 naik 93 → 928 ms dan halaman 25 order naik 118 → 1.224 ms. Respons keduanya hampir sama pada dua ukuran histori.
3. **Lock satu row memengaruhi write yang tumpang tindih.** Workload campuran lokal lima sesi mencapai p95 2.703 ms dengan empat koneksi terblokir pada sampel tertinggi. Pembatasan transaksi tetap diperlukan untuk menjaga data.
4. **Graph awal dan revalidation terasa pada jaringan lebih lambat.** Authenticated cold/warm pada profil normal mencapai p50 sekitar 2,92/2,59 s. Production sudah mengirim Gzip/Brotli dan mendukung 304.
5. **Pertahankan plan Render yang aktif.** Sampel jam operasional empat hari tidak menunjukkan saturasi compute. Penambahan compute belum ditopang telemetry saat ini. Fokus pada retrieval dan profil dari komputer kasir, lalu ukur ulang.

## Lingkungan dan metode

| Dimensi | Nilai |
| --- | --- |
| GitHub main menggunakan | `fae682b084d8a21868b2492e7c3ae27b0ecba05e` |
| Production Render terverifikasi | Commit sama pada deployment live, HTML menyajikan version token yang sama, API health OK dengan PostgreSQL |
| Reference build | Checkout main dengan instrumentation Phase 0. Beberapa run mencatat working tree yang berubah saat instrumentation dikembangkan |
| Node / PostgreSQL | Node v24.22.3 / PostgreSQL 18.7 pada environment uji. Production Render melaporkan PostgreSQL major 18 |
| OS dan CPU uji | Linux 6.18.64 x64, Intel Xeon Platinum 8573C, 9 logical CPU dan 9,73 GiB terlihat oleh runner. Limit cgroup tidak tersedia dari probe |
| Browser | Headless Chromium 158.0.8127.0, desktop 1440×900. Uji 390 px dilaporkan terpisah bila tersedia |
| Jaringan | Loopback. Normal memakai latency CDP 80 ms dan 20/5 Mbps. Constrained memakai 200 ms dan 4/1 Mbps. Komputer dan jaringan toko belum direkam |
| Fixture | Seed 90127. Histori tersebar selama sekitar tiga tahun, pekerjaan aktif terpisah, 1–2 baris mayoritas transaksi dengan PO, pembayaran lintas hari, DTF, koreksi dan retur |
| Warm-up | API dan DB 3 warm-ups lalu 20 sampel pada 1K/10K. Browser load memakai context baru dan navigasi ulang, 5 pengulangan per profil. Jumlah sampel interaksi dilaporkan per baris |
| Statistik | Nearest-rank. P95 ditampilkan jika ada ≥20 sampel sukses, p99 jika ≥100. Min, max, jumlah sampel dan error ada di bukti |
| Batas perbandingan | Angka lab memakai environment bersama dan ada variasi antar run. Waktu Render production dan benchmark lokal tidak dianggap ekuivalen. Tidak ada gate CI berdasar durasi |

API diukur sampai klien selesai membaca dan parsing respons. `db_read` meliputi query, antrian pool implisit, transfer lokal PostgreSQL, dan decoding oleh driver. Server-Timing `app` berhenti sebelum body dikirim dan berbeda dengan durasi finish pada log. Angka logical result bytes menghitung representasi teks pada probe terpisah dan bukan bytes socket PostgreSQL. Span yang bersarang tidak boleh dijumlahkan.

## Kapasitas Render

Workspace `mpb`, service `manna-pos` satu instance di Singapore dengan 0,5 CPU dan 512 MiB. PostgreSQL berada di region sama dengan 0,1 CPU, 256 MiB, serta storage teralokasi 1 GB. Tabel memakai maksimum dari sampel 15 menit pada pukul 08.00–18.00 WITA. Beberapa seri CPU web memiliki sampel yang hilang. Nilai CPU ditampilkan relatif terhadap alokasi.

| Tanggal 2026 (WITA) | Web CPU | Web RAM | DB CPU | DB RAM | Maks koneksi aktif |
| --- | ---: | ---: | ---: | ---: | ---: |
| 7 Desember | 4,41% | 235,9 MiB | 18,13% | 91,5 MiB | 2 |
| 8 Desember | 1,82% | 193,5 MiB | 10,15% | 77,3 MiB | 2 |
| 9 Desember | 2,95% | 178,1 MiB | 16,39% | 66,2 MiB | 2 |
| 10 Desember | 2,49% | 160,9 MiB | 12,53% | 128,0 MiB | 2 |

Agregat status yang dikembalikan untuk 10 Desember berjumlah 3.306 request dengan 2.512 status 200, 39 status 201, 749 status 304, 3 status 401, 2 status 409, dan 1 status 499. Seri yang tersedia tidak menampilkan 5xx. Metrik HTTP latency p95 tidak mengembalikan sampel pada rentang ini. Deployment terbaru selesai live dan health merespons. Filter log terbatas menemukan 16 pesan pola startup dan 4 pola gangguan koneksi. Tidak terlihat pola OOM pada hasil filter tersebut. Startup yang berdekatan dengan deploy relevan, tetapi probe ini tidak menghitung restart di luar deploy.

Akses SQL eksternal diblokir pada PostgreSQL production, sehingga occupancy aktual storage, query latency dan lock wait production belum terukur. [SQL read-only](../../scripts/performance/diagnostics.sql) siap dijalankan pada jalur privat yang diizinkan. Tidak ada perubahan firewall, plan, environment, data, atau deployment. Sampel yang rendah dapat melewatkan lonjakan singkat. Evaluasi upgrade ulang setelah mengetahui storage aktual dan mengukur latency kasir pada beban riil.

## Frontend dan pengantaran aset

Login cold diukur sebagai tampilan login guest. POS cold/warm memakai sesi yang valid dan menunggu search control dapat digunakan, lalu dua animation frames. Cache hangat memakai ulang context. Metrik browser ini berasal dari server Express lokal, yang tidak meniru kompresi proxy production.

| Profil, kondisi | n | Ready p50 (ms) | FCP p50 (ms) | LCP p50 (ms) | CLS p50 | Request p50 | JS / CSS / font transfer (KiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| local · login:cold | 5 | 601,3 | 556,0 | 556,0 | 0,001 | 143 | 999 / 388 / 334 |
| local · pos-ready:cold | 5 | 874,2 | 820,0 | 820,0 | 0,001 | 163 | 999 / 388 / 446 |
| local · pos-ready:warm | 5 | 475,1 | 420,0 | 420,0 | 0,001 | 163 | 32 / 8 / 1 |
| normal · login:cold | 5 | 2.509,0 | 2.492,0 | 2.492,0 | 0,000 | 143 | 999 / 388 / 334 |
| normal · pos-ready:cold | 5 | 2.917,3 | 2.900,0 | 2.900,0 | 0,001 | 157 | 999 / 388 / 446 |
| normal · pos-ready:warm | 5 | 2.585,2 | 2.524,0 | 2.524,0 | 0,001 | 163 | 32 / 8 / 1 |
| constrained · login:cold | 5 | 7.040,9 | 7.044,0 | 7.044,0 | 0,000 | 141 | 999 / 388 / 109 |
| constrained · pos-ready:cold | 5 | 8.303,5 | 8.228,0 | 8.228,0 | 0,000 | 149 | 999 / 388 / 109 |
| constrained · pos-ready:warm | 5 | 6.672,0 | 6.640,0 | 6.640,0 | 0,000 | 149 | 32 / 8 / 0 |

### Kasir pada profil normal

| Operasi | n | p50 (ms) | p95 (ms) | Hasil verifikasi |
| --- | ---: | ---: | ---: | ---: |
| search:name | 20 | 45,7 | 96,8 | 0 error |
| search:many | 20 | 99,5 | 177,7 | 0 error |
| configurator:dtf-tier | 20 | 101,0 | 186,8 | 0 error |
| cart:visible-verified-add | 20 | 274,2 | 650,4 | 0 error |
| barcode:first | 20 | 292,2 | 481,9 | 0 error |
| barcode:repeated | 20 | 223,1 | 331,4 | 0 error |
| barcode:rapid-10 | 1 | 2.243,8 | — | 0 error |
| barcode:distinct-20 | 20 | 244,3 | 518,7 | 0 error |
| barcode:unknown-code | 1 | 427,3 | — | HTTP 404 · cart tetap kosong |
| barcode:insufficient-stock | 1 | 217,6 | — | HTTP 409 · cart tetap kosong |

Skenario diterima ketika ringkasan menampilkan cart terverifikasi. Batch 10 scan menambah 10 item dan menunggu antrean selesai. Pengukuran kode tidak dikenal dan stok habis masing-masing memakai satu sampel.

Pada viewport 390 px di profil normal, login cold, POS cold, dan POS warm memiliki p50 2.833,3 ms, 3.391,6 ms, 2.883,3 ms dari tiga pengulangan per kondisi.

### Interaksi desktop

| Operasi | n | p50 (ms) | p95 (ms) | Node DOM median | Error |
| --- | ---: | ---: | ---: | ---: | ---: |
| search:name | 20 | 39,9 | 76,9 | 291 | 0 |
| search:sku | 20 | 42,6 | 51,8 | 291 | 0 |
| search:many | 20 | 69,4 | 116,5 | 1.611 | 0 |
| search:none | 20 | 39,6 | 46,8 | 287 | 0 |
| search:clear | 20 | 46,4 | 58,9 | 286 | 0 |
| configurator:qty-roll | 20 | 91,6 | 169,8 | 681 | 0 |
| configurator:dtf-tier | 20 | 90,9 | 208,8 | 467 | 0 |
| cart:visible-verified-add | 20 | 253,4 | 539,5 | 298 | 0 |
| barcode:first | 20 | 168,0 | 263,8 | 296 | 0 |
| barcode:repeated | 20 | 173,3 | 265,8 | 292 | 0 |
| barcode:rapid-10 | 1 | 1.397,0 | — | 431 | 0 |
| barcode:distinct-10 | 10 | 154,4 | — | 361 | 0 |
| barcode:distinct-20 | 20 | 197,6 | 400,1 | 430 | 0 |
| project-render:kanban | 20 | 54,9 | 79,7 | 1.075 | 0 |
| status-order:search | 20 | 458,5 | 571,7 | 595 | 0 |
| stock:material-search | 20 | 40,7 | 57,5 | 257 | 0 |
| navigation:projects | 6 | 183,1 | — | 1.501 | 0 |
| navigation:stock | 6 | 529,8 | — | 2.980 | 0 |
| navigation:order-history | 6 | 496,3 | — | 595 | 0 |
| navigation:reports | 6 | 294,4 | — | 620 | 0 |
| navigation:master | 6 | 840,2 | — | 4.119 | 0 |

Modal dibuka dari hasil search. Karena aplikasi juga memilih kategori dalam jalur tersebut, angka ini mencakup render katalog yang terkait.

| Produk fixture | n | Buka p50 (ms) | HTML + DOM p50 (ms) | Error |
| --- | ---: | ---: | ---: | ---: |
| fl-280-glossy | 4 | 222,9 | 2,4 | 0 |
| poster-albatros | 4 | 169,4 | 2,6 | 0 |
| poster-luster | 4 | 137,1 | 1,5 | 0 |
| lf-sticker-matte | 4 | 159,0 | 1,4 | 0 |
| a3-paper-art-paper-ap-ap-120-a3-1s | 4 | 143,0 | 1,7 | 0 |
| a3-sticker-white-matte-white-matte-a3-single | 4 | 130,1 | 1,2 | 0 |
| a3-ready-kartu-nama-ap260-1s | 4 | 108,8 | 0,8 | 0 |
| display-x-banner | 4 | 113,8 | 0,6 | 0 |
| display-roll-banner | 4 | 109,5 | 0,5 | 0 |
| perf-mug | 4 | 110,7 | 0,5 | 0 |
| dtf-sablon-kaos | 4 | 131,8 | 0,5 | 0 |
| dtf-sablon-kaos-lp | 4 | 128,7 | 0,4 | 0 |
| direct-stempel-pp-10x27 | 4 | 139,5 | 0,2 | 0 |
| atk-bolpen-snowman-v5-biru | 4 | 206,8 | 0,1 | 0 |
| direct-akrilik-display-7x4 | 4 | 124,2 | 0,2 | 0 |

- **cart:visible-verified-add** mencatat median komponen `cart-queue` 0,0 ms, `cart-proposal` 0,1 ms, `cart-encode` 0,0 ms, `cart-request` 109,0 ms, `cart-response-body` 0,7 ms, `cart-commit` 12,5 ms, `cart-render` 11,6 ms.

- **barcode:first** mencatat median komponen `cart-queue` 0,1 ms, `barcode-lookup-request` 41,3 ms, `cart-proposal` 41,4 ms, `cart-encode` 0,0 ms, `cart-request` 82,7 ms, `cart-response-body` 0,5 ms, `cart-commit` 4,1 ms, `cart-render` 4,1 ms.

- **barcode:rapid-10** mencatat median komponen `cart-queue` 6.555,5 ms, `barcode-lookup-request` 511,2 ms, `cart-proposal` 513,3 ms, `cart-encode` 0,4 ms, `cart-request` 758,4 ms, `cart-response-body` 19,3 ms, `cart-commit` 73,5 ms, `cart-render` 71,8 ms. Durasi antrean tersebut menjumlahkan wait 10 mutasi. Waktu dinding batch terukur terpisah. Antrean maksimum yang teramati 10.

- **search:many** mencatat median komponen `search-filter` 0,0 ms, `search-dom` 28,2 ms.

- **configurator:dtf-tier** mencatat median komponen `configurator-calculate` 0,1 ms.

### Sinkronisasi

| Tab | Visibility | Jendela (s) | Request revisi | SSE baru | Body teramati (B) |
| --- | ---: | ---: | ---: | ---: | ---: |
| idle | visible | 65 | 1 | 0 | 233 |
| background | visible | 65 | 2 | 0 | 466 |

SSE yang sudah terbuka sebelum jendela tidak terlihat sebagai request baru. Headless dapat melaporkan tab sebagai visible walaupun tab lain difokuskan. Perilaku hidden diperiksa di source, dan angka foreground kedua tab tidak digunakan untuk menyimpulkan byte saat tab tersembunyi.

### Skala job aktif, stok, dan katalog

| Job / material | Stok rows | Project ready p50 (ms) | Kanban p50 (ms) | Stok ready p50 (ms) | Node DOM stok median |
| --- | ---: | ---: | ---: | ---: | ---: |
| 25 / 100 | 178 | 183,1 | 54,9 | 529,8 | 2.980 |
| 100 / 500 | 578 | 443,5 | 126,8 | 512,9 | 8.980 |
| 250 / 1000 | 1078 | 721,6 | 204,8 | 1.093,6 | 16.480 |
| 500 / 2000 | 2078 | 867,7 | 322,5 | 1.578,3 | 31.480 |

| Produk | Search nama p50 (ms) | Query banyak p50 / p95 (ms) | Filter / DOM p50 (ms) |
| --- | ---: | ---: | ---: |
| 280 | 39,9 | 69,4 / 116,5 | 0,000 / 28,200 |
| 1000 | 38,9 | 149,4 / 231,6 | 0,100 / 89,200 |
| 2500 | 37,5 | 264,2 / 530,5 | 0,200 / 195,400 |

### Timeline inisialisasi

Pada satu trace cold loopback, 27 event parse CSS berjumlah 7,55 ms, parse HTML 5,21 ms, dan event Layout 55,04 ms. Durasi event dapat bersarang dan tidak mewakili waktu siap sebagai penjumlahan.
CDP ScriptDuration dan TaskDuration masuk ke data pengukuran load. Pemisahan CPU parse dan eksekusi JavaScript per modul belum terukur stabil.

Data aset lokal pada checkout profiling mencakup 117 file JS dengan 1.099.272 byte raw, 29 CSS dengan 404.016 byte, dan 13 WOFF2 dengan 1.197.992 byte. Static graph dari HTML berisi 108 modul JS (990.071 byte) dan 27 stylesheet (388.780 byte). Resource Timing mencatat resource yang benar-benar dipakai sehingga WOFF2 yang ada di repo tidak seluruhnya ditransfer pada satu view.

| Aset | Raw | Gzip simulasi | Brotli simulasi | Minified + Brotli simulasi |
| --- | ---: | ---: | ---: | ---: |
| JS awal | 990.071 B | 312.115 B | 291.754 B | 243.002 B |
| CSS dari index | 388.780 B | 86.345 B | 80.850 B | 75.620 B |

Probe GET production melalui HTTP/2 melihat `app.js` 249.105 byte tanpa kompresi, 64.538 byte saat meminta Gzip dan 66.342 byte pada sampel Brotli. `styles.css` ditransfer sebagai 25.104 byte Brotli. HTML menggunakan `no-store`, JS/CSS `no-cache` dengan ETag/Last-Modified, dan conditional GET `app.js` menghasilkan 304 tanpa body. Contoh font Inter memiliki `public, max-age=0`. Header `Vary: Accept-Encoding` ada pada aset terkompresi. Ini adalah observasi end-to-end, sehingga angka tidak digunakan untuk mengasumsikan level kompresi pada proxy. Angka minifikasi dari esbuild adalah simulasi file statis, tanpa perubahan pada build atau production.

Coverage Chromium sampai POS siap mencatat sekitar 106.414 / 989.341 unit UTF-16 JS dan 26.349 / 388.772 CSS. Ini mengarahkan verifikasi lazy load pada laporan, pelanggan, admin barcode dan preview berikutnya. Stock UI sudah menggunakan dynamic import. Tidak ada indikasi cukup dari coverage ini untuk menghapus font, aturan modal, efek sticky, atau animasi.

## Backend dan pertumbuhan histori

### API lokal

Perbandingan ini mengukur pertumbuhan histori pada Phase 0. Bukti 1K memuat 33 skenario API umum dan bukti 10K memuat 10 skenario mode `scale`. Sebanyak 23 skenario 1K di luar mode `scale` berstatus **Incomplete** pada 10K. Tanda — untuk jumlah atau error rate berarti pengamatan tidak tersedia. Empat skenario Scan Stok dicatat pada run terpisah di bawah.

| Operasi | 1K status | 1K p50 / p95 (ms) | 1K sukses / gagal | 1K error rate | 1K body (KiB) | 10K status | 10K p50 / p95 (ms) | 10K sukses / gagal | 10K error rate | 10K body (KiB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bootstrap:pos | Success | 93,5 / 131,1 | 20 / 0 | 0,0% | 408,5 | Success | 927,5 / 1.072,0 | 20 / 0 | 0,0% | 408,5 |
| bootstrap:order-history | Success | 87,2 / 102,8 | 20 / 0 | 0,0% | 408,2 | Incomplete | — | — | — | — |
| bootstrap:projects | Success | 83,3 / 89,5 | 20 / 0 | 0,0% | 408,2 | Success | 667,3 / 920,4 | 20 / 0 | 0,0% | 408,2 |
| bootstrap:stock | Success | 89,4 / 121,7 | 20 / 0 | 0,0% | 491,7 | Success | 686,2 / 804,9 | 20 / 0 | 0,0% | 491,7 |
| bootstrap:master | Success | 124,5 / 162,7 | 20 / 0 | 0,0% | 885,3 | Incomplete | — | — | — | — |
| bootstrap:reports | Success | 86,7 / 96,5 | 20 / 0 | 0,0% | 408,2 | Incomplete | — | — | — | — |
| bootstrap:employees | Success | 83,1 / 90,5 | 20 / 0 | 0,0% | 408,2 | Incomplete | — | — | — | — |
| refresh:catalog | Success | 100,6 / 113,2 | 20 / 0 | 0,0% | 328,9 | Success | 630,4 / 732,1 | 20 / 0 | 0,0% | 328,9 |
| revisions:pos | Success | 1,9 / 2,8 | 20 / 0 | 0,0% | 0,2 | Incomplete | — | — | — | — |
| history:page | Success | 117,9 / 150,6 | 20 / 0 | 0,0% | 15,5 | Success | 1.224,2 / 1.435,7 | 20 / 0 | 0,0% | 15,5 |
| history:date | Success | 114,8 / 125,6 | 20 / 0 | 0,0% | 15,5 | Incomplete | — | — | — | — |
| history:name | Success | 115,3 / 136,4 | 20 / 0 | 0,0% | 14,4 | Incomplete | — | — | — | — |
| history:invoice | Success | 114,1 / 198,7 | 20 / 0 | 0,0% | 15,5 | Incomplete | — | — | — | — |
| history:phone | Success | 185,1 / 255,3 | 20 / 0 | 0,0% | 4,9 | Incomplete | — | — | — | — |
| history:total | Success | 110,7 / 127,7 | 20 / 0 | 0,0% | 0,2 | Incomplete | — | — | — | — |
| history:status | Success | 118,5 / 181,5 | 20 / 0 | 0,0% | 14,7 | Incomplete | — | — | — | — |
| history:second-page | Success | 121,4 / 205,5 | 20 / 0 | 0,0% | 14,3 | Incomplete | — | — | — | — |
| history:detail | Success | 67,2 / 88,1 | 20 / 0 | 0,0% | 2,6 | Incomplete | — | — | — | — |
| stock:balances | Success | 32,7 / 34,4 | 20 / 0 | 0,0% | 49,8 | Incomplete | — | — | — | — |
| stock:movement | Success | 154,0 / 220,7 | 20 / 0 | 0,0% | 0,5 | Incomplete | — | — | — | — |
| barcode:lookup | Success | 25,8 / 37,8 | 20 / 0 | 0,0% | 0,1 | Incomplete | — | — | — | — |
| report:day | Success | 90,6 / 124,6 | 20 / 0 | 0,0% | 88,6 | Incomplete | — | — | — | — |
| report:week | Success | 94,8 / 122,9 | 20 / 0 | 0,0% | 103,7 | Incomplete | — | — | — | — |
| report:month | Success | 96,3 / 111,3 | 20 / 0 | 0,0% | 103,8 | Success | 917,1 / 1.448,2 | 20 / 0 | 0,0% | 271,8 |
| report:year | Success | 140,9 / 160,7 | 20 / 0 | 0,0% | 358,5 | Incomplete | — | — | — | — |
| report:custom | Success | 169,9 / 196,8 | 20 / 0 | 0,0% | 534,7 | Incomplete | — | — | — | — |
| cart:quote:1 | Success | 64,6 / 76,5 | 20 / 0 | 0,0% | 1,4 | Success | 615,2 / 827,8 | 20 / 0 | 0,0% | 1,4 |
| cart:quote:5 | Success | 65,1 / 75,4 | 20 / 0 | 0,0% | 6,9 | Incomplete | — | — | — | — |
| cart:quote:10 | Success | 66,0 / 108,1 | 20 / 0 | 0,0% | 12,4 | Incomplete | — | — | — | — |
| cart:quote:25 | Success | 67,6 / 78,8 | 20 / 0 | 0,0% | 29,0 | Success | 597,4 / 686,4 | 20 / 0 | 0,0% | 29,0 |
| cart:quote:50 | Success | 67,8 / 72,8 | 20 / 0 | 0,0% | 56,7 | Incomplete | — | — | — | — |
| cart:quote:100 | Success | 67,4 / 71,2 | 20 / 0 | 0,0% | 112,0 | Success | 647,2 / 833,0 | 20 / 0 | 0,0% | 112,0 |
| cart:review:catalog-only:25 | Success | 83,5 / 91,9 | 20 / 0 | 0,0% | 27,9 | Success | 632,7 / 780,4 | 20 / 0 | 0,0% | 27,9 |

| Bagian terukur p50 (ms) | Cart 1K | Cart 10K | Bootstrap POS 1K | Bootstrap POS 10K |
| --- | ---: | ---: | ---: | ---: |
| Total sebelum kirim | 62,8 | 611,9 | 85,8 | 913,1 |
| Baca dan decode state | 45,0 | 518,0 | 49,5 | 757,9 |
| Hydration | 8,1 | 29,8 | 9,8 | 49,1 |
| Normalisasi order | — | — | 0,7 | 10,1 |
| Proyeksi katalog | — | — | 10,4 | 13,2 |
| Visibilitas dan proyeksi order | — | — | 1,7 | 4,0 |
| Kalkulasi harga | 0,6 | 0,7 | — | — |
| Validasi stok | 0,2 | 0,7 | — | — |
| Serialisasi JSON | 0,0 | 0,0 | 2,5 | 3,2 |

Dataset 1K berisi 1.025 order (25 job tambahan) dan 1.119 pembayaran. Dataset 10K berisi 10.025 order dan 10.947 pembayaran. Run awal memakai katalog 279 produk. Sebagian run berikutnya memakai 280 ketika fixture Mug ditambahkan, dan count lengkap ada pada data bukti. API memproses seluruh cart saat mutasi. Jalur review selektif mengembalikan proyeksi katalog sesuai kontrak review dan tidak mewakili validasi stok penuh saat menambah item.

### API Scan Stok

| Operasi | 100 material p50 / p95 (ms) | Sukses / gagal | Error rate | 2.000 material p50 / p95 (ms) | Sukses / gagal | Error rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stock-scan:controls | 14,8 / 18,3 | 20 / 0 | 0,0% | 14,7 / 21,7 | 20 / 0 | 0,0% |
| stock-scan:catalog | 34,5 / 40,4 | 20 / 0 | 0,0% | 71,7 / 97,7 | 20 / 0 | 0,0% |
| stock-scan:lookup | 25,3 / 29,3 | 20 / 0 | 0,0% | 28,9 / 57,9 | 20 / 0 | 0,0% |
| stock-scan:history | 14,2 / 15,8 | 20 / 0 | 0,0% | 15,3 / 55,2 | 20 / 0 | 0,0% |

Kedua run Scan Stok memakai 1K histori. Lookup menggunakan kode material dari katalog sintetis. Rute commit scanner dicakup tes fungsional. Benchmark write campuran memakai mutasi Stok Masuk pada database uji.

### PostgreSQL lokal

Skenario lock terkontrol dijalankan pada 1K. Run 10K hanya menyertakan enam skenario baca. Kolom sukses dan gagal di bagian ini menghitung eksekusi probe.

| Operasi | 1K status | 1K p50 / p95 (ms) | 1K sukses / gagal | 1K error rate | 1K hasil logis (KiB) | 10K status | 10K p50 / p95 (ms) | 10K sukses / gagal | 10K error rate | 10K hasil logis (KiB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| full-state-query | Success | 51,6 / 71,8 | 20 / 0 | 0,0% | 4.037,1 | Success | 755,3 / 1.159,4 | 20 / 0 | 0,0% | 35.823,3 |
| full-store-read | Success | 61,7 / 80,6 | 20 / 0 | 0,0% | 4.037,1 | Success | 688,7 / 904,2 | 20 / 0 | 0,0% | 35.823,3 |
| orders-section | Success | 105,1 / 127,1 | 20 / 0 | 0,0% | 3.042,4 | Success | 1.311,2 / 1.991,6 | 20 / 0 | 0,0% | 29.988,8 |
| catalog-sections | Success | 77,4 / 126,2 | 20 / 0 | 0,0% | 385,7 | Success | 750,7 / 841,3 | 20 / 0 | 0,0% | 386,1 |
| inventory-sections | Success | 18,1 / 22,4 | 20 / 0 | 0,0% | 84,1 | Success | 216,2 / 309,4 | 20 / 0 | 0,0% | 84,1 |
| single-order-projection | Success | 6,9 / 14,7 | 20 / 0 | 0,0% | 2,6 | Success | 121,1 / 162,7 | 20 / 0 | 0,0% | 2,7 |
| controlled-app-state-lock | Success | 40,9 / 48,2 | 20 / 0 | 0,0% | — | Incomplete | — | — | — | — |

| Ukuran berbeda, dalam MiB | 1K | 10K |
| --- | ---: | ---: |
| Database keseluruhan | 9,162 | 16,459 |
| app_state termasuk index/TOAST | 1,125 | 8,336 |
| TOAST termasuk index | 1,102 | 8,312 |
| Index app_state | 0,016 | 0,016 |
| JSONB tersimpan | 0,839 | 7,789 |
| Dokumen JSON logis | 3,942 | 34,984 |

Pada pengujian lock terkontrol, query waiter selesai pada p50 40,9 ms saat lock ditahan selama kurang lebih 40 ms setelah observer melihat blocker.

Pada `EXPLAIN ANALYZE` sampel 10K, full row fetch tanpa serialisasi output memakai sekitar 0,03 ms di executor, sementara proyeksi katalog sekitar 683 ms, orders section sekitar 996 ms, dan proyeksi satu order sekitar 116 ms. Ini menjelaskan mengapa ukuran output kecil tidak membuktikan query murah. Periksa row locator dan bagian ekspansi JSONB secara terpisah. Proyeksi satu order sudah tersedia untuk detail produksi, sedangkan riwayat detail yang memerlukan cancellation view masih memakai state penuh.

| Run | Status | p50 / p95 (ms) | Sukses / gagal | Error rate | Bukti |
| --- | --- | --- | --- | --- | --- |
| API 50.000 histori | Incomplete | — | — | — | Runner berhenti dengan exit 137 sebelum laporan tersimpan. |
| PostgreSQL 50.000 histori | Incomplete | — | — | — | Run berhenti. PostgreSQL mengembalikan 57P03 saat cleanup klaster uji. |
| API dan PostgreSQL 100.000 histori | Incomplete | — | — | — | Pengukuran ditunda setelah runner mencapai batas pada 50.000 histori. |

## Mutasi bersamaan dan overhead

Concurrent benchmark memakai 1.000 histori dan tambahan 100 job. Masing-masing worker menjalankan role asli dan putaran operasi yang sama dalam tahap tersebut. Login di luar time window. Workload memakai read API, simpan draft, ubah status/PIC, mutasi stok, dan edit master, dengan peran yang berbeda. Latency berikut mencampur operasi baca dan tulis.

| Sesi worker | Sukses / gagal | Req/s | p50 (ms) | p95 (ms) | p99 (ms) | Error rate | Sesi lock maks | Draft / mutasi stok direkonsiliasi |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 11 / 0 | 4,17 | 152,9 | — | — | 0,0% | 0 | 1 / 0 |
| 3 | 30 / 0 | 5,91 | 161,9 | 1.970,1 | — | 0,0% | 2 | 1 / 3 |
| 5 | 52 / 0 | 6,30 | 270,4 | 2.703,1 | — | 0,0% | 4 | 2 / 3 |
| 10 | 103 / 0 | 7,71 | 607,1 | 3.727,2 | 5.447,6 | 0,0% | 4 | 3 / 6 |
| 20 | 201 / 0 | 8,34 | 1.669,3 | 5.413,1 | 7.250,5 | 0,0% | 4 | 5 / 15 |

Tahap dengan ≥5 sesi mencakup satu edit Master Data oleh salah satu worker berperan Owner. Observer lock melakukan sampling sekitar 25 ms. Ini menunjukkan contention yang teramati, tanpa mengestimasi durasi tunggu setiap transaksi dari jumlah sampel. Byte respons, span acquire/locked-read/write/commit, dan runtime RSS/CPU/event-loop per tahap ada di bukti.

Overhead memakai tiga putaran per kondisi, masing-masing 30 quote sepuluh item. Kandidat menghasilkan payload quote identik pada ketiga perlakuan. Server-Timing diatur off pada eksperimen ini agar volume log dapat dibandingkan secara terpisah.

| Sampling | Median dari p50 per putaran (ms) | Rentang p95 (ms) | Sukses / gagal | Error rate | CPU median per 30 (ms) | Log per putaran (B) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Disabled | 80,9 | 81,3–248,2 | 90 / 0 | 0,0% | 2.498,0 | 0 |
| 5% | 83,0 | 124,4–341,0 | 90 / 0 | 0,0% | 2.619,1 | 247–731–732 |
| 100% | 79,6 | 104,1–266,0 | 90 / 0 | 0,0% | 2.668,9 | 7318–7322–7331 |

RSS dan event-loop delay juga tercatat dalam data bukti. Variasi antar putaran besar dan p95 tumpang tindih. Eksperimen tidak mengisolasi satu estimasi overhead yang stabil. Tetap gunakan default off dan ulangi pengukuran 5% pada runner tenang sebelum meminta aktivasi production.

### Soak browser

| Counter setelah GC | Awal | Akhir | Maks sampel |
| --- | ---: | ---: | ---: |
| Heap JavaScript (B) | 3.221.336 | 4.559.424 | 4.559.424 |
| DOM nodes | 706 | 820 | 820 |
| Dokumen | 16 | 26 | 26 |
| Event listeners | 136 | 150 | 150 |

Run 30 menit berstatus **Incomplete** karena runner tidak mengembalikan laporan. Rerun 3 menit mencatat 17 siklus selama sekitar 2,8 menit antarsampel awal dan akhir. Skenario membuka dan menutup konfigurator, berpindah POS/Project, dan memvalidasi scan sintetis lewat cart. Kesimpulan dari counter setelah GC terbatas pada durasi observasi ini.

## Tes, bukti, dan batas

- Suite Node dengan profiling off, Chromium, PostgreSQL, serta perbandingan laporan dari HEAD baseline mencatat 656 lulus, 0 gagal, dan 0 dilewati pada 656 tes.
- Suite dengan profiling 5% mencatat 655 lulus, 1 gagal, dan 0 dilewati pada 656 tes. Tes Smart Cart yang timeout pada run tersebut lulus saat diulang sendiri dengan sampling 5%.
- Pada percobaan suite enabled 100% ada tiga kegagalan browser pada skenario timing saat beban runner bersamaan. Ketiga file itu lulus saat diulang serial dengan profiling 100% (7/7). Perbandingan keuangan/CSV/print memakai source main baseline dan source kandidat.
- Diagnostik SQL berhasil dijalankan pada PostgreSQL 18.7 sintetis dan menghasilkan lima result set agregat/metadata.
- npm audit dependency produksi menemukan 0 kerentanan pada saat pengujian.
- Maven dan JDK 17 menjalankan 54 tes Print Helper di Linux dengan 0 failure, 0 error dan 0 dilewati. Runtime Windows serta printer fisik berada di luar environment ini.
- [Data pengukuran dalam JSON terkompresi](evidence/baseline-results.json.gz) dan [trace interaksi Chromium](evidence/cashier-trace.json.gz) serta [trace cold POS](evidence/initial-pos-trace.json.gz).

- Browser benchmark memakai input sintetis, termasuk frame scanner menyerupai HID. Waktu decode scanner fisik, performa komputer kasir, native Windows spooler, dan kualitas hasil cetak memerlukan perangkat target. Profil JVM pada Windows belum dilakukan.
- Coverage dan trace tidak membuktikan sumber leak atau biaya setiap selector. Server/profile tidak mengirim data ke analytics. Trace yang disimpan menghilangkan argumen dan isi request.
- Harga, pajak, HPP, stok, pembayaran, revisi, hak akses, dan snapshot menjalankan jalur normal. Phase 0 menambahkan probe, generator, benchmark dan dokumentasi. Default profiling production tetap off.

Lihat [inventaris](inventory.md), [bottleneck register](findings.md), [roadmap](optimization-roadmap.md), dan [cara menjalankan benchmark](../../scripts/performance/README.md).
