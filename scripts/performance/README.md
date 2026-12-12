# Benchmark performa Manna POS

Gunakan PostgreSQL lokal yang dikhususkan untuk benchmark, direktori data kosong, dan role `manna_perf` dengan hak membuat database pada klaster pengujian tersebut. Harness membuat database beridentitas acak, membuka server sendiri, lalu menutup server dan menghapus database itu. Operasi load menolak host selain `127.0.0.1`, URL dengan opsi tambahan, dan lingkungan production atau Render.

```sh
npm ci
export MANNA_PERF_ISOLATED=1
export PERF_DATABASE_URL=postgresql://manna_perf@127.0.0.1:54931/postgres
export PERF_PLAYWRIGHT=playwright
# Jika Chromium tersedia terpisah dari instalasi Playwright.
# export PERF_CHROMIUM=/path/to/chromium
```

Untuk klaster lokal sekali pakai, jalankan `initdb -D "$PGDATA" -U manna_perf` dengan `PGDATA` menunjuk direktori kosong pada lingkungan pengujian. Jalankan PostgreSQL dengan `pg_ctl -D "$PGDATA" -l "$PGDATA/server.log" -o "-h 127.0.0.1 -p 54931" start` dan gunakan autentikasi yang sesuai untuk klaster itu. Browser menggunakan tooling Playwright dan Chromium secara opsional di luar dependency aplikasi. Install/pilih Playwright yang tersedia sebelum menjalankan browser benchmark.

Gunakan nama file baru untuk `--output`. Alat mencatat metadata benchmark, termasuk commit dan apakah working tree berisi perubahan.

| Skenario | Contoh |
| --- | --- |
| Seed reproducible | `npm run perf:fixtures -- --orders 1000 --jobs 25 --seed 90127 --output /tmp/manna-fixture.json` |
| API Scan Stok skala katalog | `npm run perf:api -- --mode stock-scan --orders 1000 --materials 2000 --output /tmp/manna-stock-scan.json` |
| Seluruh API | `npm run perf:api -- --orders 1000 --samples 20 --output /tmp/manna-api.json` |
| Fokus cart 1–100 baris | `npm run perf:cart -- --orders 10000 --samples 20 --output /tmp/manna-cart.json` |
| Phase 2A dengan restart dan lima kasir | `node scripts/performance/benchmark-pos.js --orders 10000 --samples 20 --cold 2 --coordination yes --output /tmp/manna-pos-phase2a.json` |
| Histori besar, API inti | `npm run perf:api -- --mode scale --orders 10000 --samples 20 --output /tmp/manna-api-10k.json` |
| Proyeksi dan lock PostgreSQL | `npm run perf:database -- --orders 1000 --lock yes --output /tmp/manna-db.json` |
| Overhead profiling | `npm run perf:api -- --mode overhead --orders 1000 --samples 30 --repetitions 3 --output /tmp/manna-overhead.json` |
| Initial load tiga profil | `npm run perf:browser -- --mode load --cold 5 --output /tmp/manna-load.json` |
| POS, navigasi, scanner dan trace | `npm run perf:browser -- --mode all --profiles local --samples 20 --trace /tmp/manna-cashier.json.gz --output /tmp/manna-browser.json` |
| Fokus kasir pada jaringan normal | `npm run perf:browser -- --mode cashier --profiles normal --samples 20 --output /tmp/manna-cashier-normal.json` |
| Trace initial POS | `npm run perf:browser -- --mode trace --profiles local --trace /tmp/manna-startup.json.gz --output /tmp/manna-startup.json` |
| Coverage sampai POS siap | `npm run perf:browser -- --mode coverage --profiles local --output /tmp/manna-coverage.json` |
| Project dan stock scaling | `npm run perf:browser -- --mode views --profiles local --jobs 250 --materials 1000 --output /tmp/manna-views.json` |
| Search katalog besar | `npm run perf:browser -- --mode search --profiles local --products 2500 --output /tmp/manna-search.json` |
| Tim sintetis | `npm run perf:concurrency -- --orders 1000 --concurrency 1,3,5,10,20 --rounds 5 --output /tmp/manna-team.json` |
| Soak lokal | `npm run perf:browser -- --mode soak --profiles local --seconds 1800 --output /tmp/manna-soak.json` |
| Aset lokal | `npm run perf:assets -- --output /tmp/manna-assets.json` |
| Pemeriksaan publik terbatas | `npm run perf:assets -- --production yes --output /tmp/manna-static.json` |
| Bandingkan kandidat | `npm run perf:report -- --baseline /tmp/manna-before.json --candidate /tmp/manna-after.json` |

`perf:assets` membaca file lokal secara default. `--production yes` menambahkan GET publik pada HTML dan contoh aset, termasuk conditional GET. Simulasi Gzip level 6 dan Brotli kualitas 5 berjalan secara lokal. Set `PERF_ESBUILD` ke path modul esbuild dari instalasi alat terpisah untuk simulasi minifikasi. Jalankan [diagnostics.sql](diagnostics.sql) melalui psql pada koneksi privat yang diizinkan. Blok logis mendekompresi dokumen dan sebaiknya dijalankan di staging atau pada periode sepi jika ukuran diketahui aman.

## Definisi pengukuran

- HTTP dimulai saat encoding proposal dan selesai setelah body JSON diproses oleh klien. `headersMs` mencakup round trip dan server. `app` pada Server-Timing berhenti sebelum respons ditulis, sedangkan log HTTP berakhir saat Express menyelesaikan respons. `db_read` mencakup round trip, pembacaan dan decoding driver, serta antrean pool ketika operasi memakai `Pool.query`. Span `db_acquire` tersedia untuk mutasi yang secara eksplisit memperoleh koneksi.
- Browser login mengukur navigasi hingga input login terlihat. POS ready menunggu search control dapat digunakan tanpa modal penghalang. Interaksi diukur sejak klik/input/Enter diterima, kemudian menunggu DOM dan dua animation frames. Cart dan barcode menunggu jumlah baris atau kuantitas yang telah diverifikasi server. Input scanner memakai keydown seperti HID dalam satu task per frame. Waktu decode perangkat fisik berada di luar pengukuran.
- Local memakai loopback. Normal memakai latency CDP 80 ms dan 20/5 Mbps. Constrained memakai 200 ms dan 4/1 Mbps. FCP, LCP, CLS, long task, dan transfer browser adalah observasi lab. Encoded size dari cache bisa berbeda dengan transfer. Coverage dipisahkan dari pengukuran latensi dan dihitung dalam unit UTF-16. Trace hanya menyimpan metadata timeline durasi.
- Histori berukuran sesuai `--orders`, dengan pekerjaan aktif tambahan lewat `--jobs`. Pengujian memakai snapshot kalkulasi, pembayaran lintas hari, PO, koreksi, DTF, finishing, stok, dan retur. Jumlah material diatur dengan `--materials`. Total inventory juga mencakup SKU barang dagangan.
- Persentil nearest rank. P95 tersedia mulai 20 sampel sukses dan p99 mulai 100. Benchmark memakai warm-up terpisah dan error dicatat di luar distribusi sukses. Bandingkan kandidat dengan kondisi yang sama. Benchmark tidak menjadi gate latensi CI fungsional.

## Membandingkan hasil

`perf:report` memerlukan dua laporan JSON dengan dataset, jenis workload, dan environment yang cocok. Laporan menampilkan seluruh skenario yang tercatat pada salah satu sisi, termasuk operasi concurrency dan putaran overhead. Jalankan workload identik pada kedua commit untuk perbandingan sebelum dan sesudah. Baseline 1K dan 10K memakai ukuran dan cakupan skenario berbeda. Hasil pertumbuhan itu tercatat di [baseline](../../docs/performance/baseline.md#backend-dan-pertumbuhan-histori).

Untuk membandingkan Phase 2A, salin `benchmark-pos.js` ke `scripts/performance/` pada checkout Phase 0, lalu jalankan skrip yang sama pada kedua checkout dengan konfigurasi dan runner yang sama. Cold mengukur request pertama setelah restart aplikasi dan login. Warm memakai warmup terpisah. Sidik jari respons membandingkan kontrak API dengan mengecualikan identitas generasi database dan waktu login yang berubah antar-run. Aktifkan `--coordination yes` untuk mengukur perubahan harga Owner saat lima sesi kasir memakai POS.

| Status | Kondisi |
| --- | --- |
| Success | Semua sampel yang tercatat sukses, latency tersedia, dan jumlah percobaan sesuai rencana jika diketahui. |
| Failed | Semua percobaan yang tercatat gagal dan jumlah percobaan sesuai rencana jika diketahui. |
| Incomplete | Skenario tidak tercatat, tidak ada percobaan, hanya sebagian sukses, atau data pengukuran kurang. |

Persentil memakai sampel sukses dan error rate memakai seluruh percobaan yang tercatat. Di API, satu sampel adalah satu request. Di browser, satu sampel adalah satu interaksi yang diverifikasi, termasuk penolakan yang sengaja diuji dan diberi label HTTP. Nilai — berarti data tidak tersedia dan angka 0 berarti jumlahnya terukur nol. Δ p50 hanya muncul ketika kedua sisi berstatus Success dan p50 baseline positif. Jika runner berhenti sebelum menulis file, catat run tersebut sebagai Incomplete bersama penyebabnya.

## Profiling opsional

`PERFORMANCE_PROFILING=true` mengaktifkan profiling API. `PERFORMANCE_SAMPLE_RATE` default 0,05 dan menerima nilai 0 hingga 1. `PERFORMANCE_LOGS_PER_MINUTE` default 60 dan dibatasi maksimal 600 admisi per menit per proses. `PERFORMANCE_SERVER_TIMING=true` menambahkan timing pada respons JSON tersampel di non-production. Biarkan production pada default sampai Owner menyetujui sampling log. Browser harness mengaktifkan `__MANNA_PROFILE_UI__` sebelum modul dimuat. Data pengukuran browser tetap di perangkat uji.

`locked_read` mencakup SELECT dan kemungkinan wait. Probe lock terkontrol membedakan durasi SQL gabungan dan interval minimum lock teramati pada cluster sintetis. `db_mutation` adalah span induk, sehingga subspan tidak dijumlahkan lagi. Observer concurrency menghitung sampel sesi terblokir dan koneksi aktif pada interval sekitar 25 ms.

## Uji kapasitas POS

Jalankan `benchmark-readiness.js` pada runner Linux dengan Docker dan cgroup v2. Gunakan PostgreSQL sintetis loopback dan role `manna_perf` yang sama seperti benchmark lain. Siapkan checkout kandidat dan Phase 0 dengan dependency terpasang pada masing-masing direktori. Skrip menjalankan hanya proses aplikasi di container dengan 512 MiB, swap nol, dan 0,5 vCPU. PostgreSQL, generator fixture, dan klien berjalan di luar batas container aplikasi.

```sh
node scripts/performance/benchmark-readiness.js --source /tmp/manna-phase0 --orders 1000 --jobs 64 --seconds 240 --output /tmp/manna-ready-phase0.json
node scripts/performance/benchmark-readiness.js --source . --orders 1000 --jobs 64 --seconds 240 --output /tmp/manna-ready-phase2a.json
```

Laporan merekam status dan kode keluarnya startup, penggunaan memori cgroup, RSS dan heap Node, aktivitas GC, serta jadwal dan hasil request. Probe menjalankan GC eksplisit sesudah jendela pemulihan alami sebagai pengukuran diagnostik terpisah. `--startup-diagnostics yes` menambahkan penanda baca database dan startup pada run diagnosis. Jalankan percobaan diagnosis terpisah dari angka latensi pembanding.

| Status | Kondisi |
| --- | --- |
| Success | Semua sampel yang tercatat sukses, latency tersedia, dan jumlah percobaan sesuai rencana jika diketahui. |
| Failed | Semua percobaan yang tercatat gagal dan jumlah percobaan sesuai rencana jika diketahui. |
| Incomplete | Skenario tidak tercatat, tidak ada percobaan, hanya sebagian sukses, atau data pengukuran kurang. |

Persentil memakai sampel sukses dan error rate memakai seluruh percobaan yang tercatat. Di API, satu sampel adalah satu request. Di browser, satu sampel adalah satu interaksi yang diverifikasi, termasuk penolakan yang sengaja diuji dan diberi label HTTP. Nilai — berarti data tidak tersedia dan angka 0 berarti jumlahnya terukur nol. Δ p50 hanya muncul ketika kedua sisi berstatus Success dan p50 baseline positif. Jika runner berhenti sebelum menulis file, catat run tersebut sebagai Incomplete bersama penyebabnya.

## Phase 2A.2 capacity and recovery

Use the isolated Linux Docker and PostgreSQL engine described above. Use Node 26.15.0 for the benchmark driver and application image. Install dependencies in both clean runtime checkouts with `npm ci`. The driver uses a fresh synthetic database for each scenario. It checks the PostgreSQL host and role and verifies app cgroup v2 CPU, RAM and zero swap before reporting success. Keep all production connection settings out of this environment.

```sh
node scripts/performance/benchmark-readiness.js --source /path/to/phase-2a1 \
  --orders 10000 --jobs 64 --seconds 180 --memory-mib 512 --cpu 0.5 \
  --coverage phase-2a1 --output evidence/baseline-10k.json

node scripts/performance/benchmark-readiness.js --source /path/to/phase-2a2 \
  --orders 10000 --jobs 64 --seconds 180 --memory-mib 512 --cpu 0.5 \
  --coverage phase-2a1 --output evidence/candidate-10k.json

node scripts/performance/readiness-summary.js evidence/candidate-10k.json --gate
```

Run the same seed and schedule with CPU and RAM pairs `0.5/512`, `0.5/1024`, `1/1024`, `1/2048` and `2/2048` to compare resource effects. The `--orders` setting is historical orders. The `--jobs` setting adds active orders. An independent PostgreSQL sampler records aggregate connection, lock, temporary byte and WAL measurements without query payloads. The seed and logical/stored sizes are included in raw reports. Docker memory covers the application container. PostgreSQL is isolated in a separate service.

The paired 5,000-order extended scenario uses `--orders 5000 --jobs 208 --seconds 900 --coverage extended`. It adds login, customer history, reports, Deposit and backup. The synthetic probe advances the backup ID so the application captures a new copy as well as verifying checksums, while its runtime clock and retention use ordinary time. For longer tests, size the active job fixture so it has at least one `CETAK` item per write cycle. Keep concurrency, scheduling and fixture parameters identical for both versions. Keep each soak continuous. `--startup-diagnostics yes` adds startup allocation samples and should be enabled on both runs when comparing startup diagnostics.

```sh
docker pull node:26.15.0-bookworm-slim
node scripts/performance/benchmark-recovery.js --orders 10000 --jobs 64 \
  --output evidence/recovery-10k.json
```

Recovery uses a synthetic source and a separate empty database. The restore CLI runs in a 512 MiB and 0.5 vCPU container. Export and verification stages run in the driver process and report its memory as diagnostics. Archive and passphrase are generated locally for the run. Only aggregate results belong in evidence. Preserve the raw JSON in GitHub Actions and record the app SHA from `appCommit` for capacity or `commit` for the recovery harness.

### Additional Phase 2A.2 scenarios

Run Master Data bootstrap with `--master-samples 20` to record an isolated distribution before the workload. To reproduce the separate PostgreSQL `EXPLAIN` scenario, use the dedicated synthetic PostgreSQL service above.

```sh
node scripts/performance/benchmark-jsonb-profile.js --orders 20000 --jobs 64 \
  --output evidence/jsonb-20k.json
```

The one-hour soak uses `--orders 5000 --jobs 208 --seconds 3600 --write-interval 75 --coverage extended`. For three hours use `--orders 5000 --jobs 600 --seconds 10800 --write-interval 75 --coverage extended`. The larger active fixture provides enough eligible Project Management items for the same write interval. Keep the run continuous on one isolated runner.

The recovery harness accepts `--memory-mib 1024 --cpu 0.5` for a separate resource comparison. Set `PERF_POSTGRES_CONTAINER` to the ID of the isolated PostgreSQL container to include its cgroup in the readiness report. The app and database limits are independent.
