# Phase 2A.2 — Bounded Write Paths, Memory Headroom & Production Readiness

## Audit awal

| Referensi | Hasil |
| --- | --- |
| Baseline pengembangan dan head PR #131 | `3a5432f8e89abc3f5f576a16adbf955491a87b81` |
| Target stacked PR | `perf/phase-2a1-startup-write-memory` |
| PR #130 | Terbuka, `fce62571e8f1de1e604853a3d23bdacaca5f192b` |
| `main` dan deployment live | `737e37de3d43af0f900a921d0a8160cd848422aa` |
| Aplikasi Render | 512 MiB, 0,5 vCPU, satu instance, Singapore, Node v26.15.0 dari log build |
| PostgreSQL Render | Major 18, 256 MiB, 0,1 vCPU, Singapore |

PR #130 dan #131 masih terbuka. Perbandingan GitHub menunjukkan `main` identik dengan Phase 0 yang live. Branch Phase 2A.2 dimulai dari commit laporan Phase 2A.1 yang direferensikan. [Baseline Phase 2A.1](./phase-2a1.md)

## Audit agregat produksi

Pada 11 Desember 2026 pukul 23.02.54 WITA, konektor PostgreSQL menolak probe read-only yang hanya meminta timestamp server dan `pg_column_size(data)` pada row `main`. ACL eksternal PostgreSQL kosong. Belum ada angka yang dapat diverifikasi untuk order total/aktif/selesai, produk, persediaan, pelanggan, mutasi stok, aktivitas, audit, ukuran logis, ukuran fisik, dan kontribusi section individual. Tidak ada data pelanggan atau isi dokumen yang ditransfer. Validasi kesetaraan skala produksi berstatus Incomplete.

Ukuran logis fixture dihitung dari representasi JSON UTF-8. Ukuran tersimpan di PostgreSQL diukur lewat `pg_column_size` pada fixture terisolasi. Dua ukuran ini berbeda karena representasi JSONB dan kompresi. Estimasi 20.000 transaksi bisnis selama 2,5 tahun memberi konteks pertumbuhan, sementara order dan komposisi produksi belum diketahui.

## Reproduksi Chromium Windows

Run diagnostik mengeksekusi tes produk yang gagal pada tiga checkout ber-SHA tetap, yaitu Phase 0 pada `main`, Phase 2A, dan Phase 2A.1. Semua memakai Windows, Node 22, dan versi Playwright yang sama dengan job browser permanen. Tiap checkout menjalankan kasus input nomor telepon dan pengurutan kartu tiga kali. Bukti awal Phase 2A.1 melaporkan digit yang terpotong sebelum operasi pengurutan. [Percobaan head awal](https://github.com/mpb-ui/Manna-POS/actions/runs/48740526375)
