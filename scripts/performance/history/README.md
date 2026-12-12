# Eksperimen penyimpanan histori Phase 2A.3

Entry point eksperimen menggunakan Node 26.15 dan PostgreSQL 18 sintetis yang berjalan pada loopback. Buat cluster fana dengan role `manna_perf` dan database administrasi `manna_perf_admin`. Set `MANNA_PERF_ISOLATED=1` dan isi `PERF_DATABASE_URL` dengan URL loopback cluster itu. Harness membuat dan membersihkan database acak per eksekusi. Jalankan perintah dari root repositori pada checkout bersih.

```sh
npm ci
node scripts/performance/history/rehearse.js
node scripts/performance/history/run.js --orders 10000 --jobs 64 --profile A --seconds 70 --output /tmp/manna-history-study
```

Profil `A` sampai `F` membutuhkan Docker Linux dengan cgroup v2. `A` adalah 512 MiB/0,5 CPU, `B` 1 GiB/0,5 CPU, `C` 1 GiB/1 CPU, `D` 2 GiB/1 CPU, `E` 2 GiB/2 CPU dan `F` 4 GiB/2 CPU. Mode `host` dapat digunakan untuk debugging tanpa batas Docker. Untuk pasangan terkontrol, mulai ulang cluster sintetis di antara `--layout A` dan `--layout B` dengan image dan batas yang sama. CI menjalankan keduanya pada cluster yang baru dibuat per layout. Opsi `--source shadow` menjalankan konversi JSONB dan backfill sebelum benchmark B. Default B menanam fixture Phase 2A langsung dalam batch karena tujuan benchmark adalah steady state setelah cutover. Rehearsal terpisah menguji biaya dan integritas konversi.

Seed `90127` menggunakan generator Phase 2A, termasuk produk dan konfigurasi yang sama serta snapshot pembayaran, PO, gross-up, retur dan histori proyek. Tambahkan satu pendanaan Deposit sintetis sebelum workload. `--orders` adalah histori dan `--jobs` adalah profil pekerjaan aktif. Frontier histori 250.000 adalah eksplorasi layout B dengan generator yang sama. Layout A tetap memakai batas fixture monolitik 100.000. Profil status yang dipakai untuk visibility backlog dan outstanding bisa bertambah bersama histori meskipun jumlah pekerjaan aktif ditetapkan.

`measurements.json` memuat sampel per slot, trace memori cgroup, RSS, heap, external dan ArrayBuffer, plus `EXPLAIN ANALYZE` lookup invoice. `summary.json` memuat p50, p95 mulai 20 sukses, p99 mulai 100 sukses, missed, error rate, throughput, cold bootstrap, memory peak, cache reads/fills dan WAL/temp bytes. Window membuka slot permintaan setiap 160 ms secara default dengan maksimum empat koneksi. Semua slot yang tidak mendapat kesempatan jalan atau tertunda melewati dua tick dicatat sebagai missed. `postgres.txt` memuat limit, peak dan event cgroup pada runner. OOM app yang hanya terindikasi dari exit 137 dipisahkan dari OOM yang terkonfirmasi oleh cgroup.

`run.js` mengukur jalur repository, termasuk proyeksi data POS dan kalkulasi quote, update order, invoice, customer history, ledger, stock dan total pada rentang tanggal. Proyeksi laporan tersebut menangani total agregat sederhana. Perbandingan laporan keuangan lengkap dilakukan lewat fungsi dan endpoint aplikasi yang ada saat rehearsal. Checkout, PIC, stok, dan status pada benchmark merupakan model jalur penyimpanan. Jalur payment dan Deposit memakai helper domain yang tersedia. Angka aplikasi utuh membutuhkan pengujian HTTP, hak akses, locking lintas domain, durable events, dan variasi media setelah routing eksperimen lengkap.

Jalankan CI branch untuk pasangan resource dan browser. Catat baseline `11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd`, kandidat yang benar-benar dikerjakan, nama job dan profile PostgreSQL. Gunakan [laporan studi](../../../docs/performance/phase-2a3.md) dan bukti agregat di repositori untuk keputusan setelah masa retensi artefak Actions.
