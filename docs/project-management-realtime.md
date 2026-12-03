# Sinkronisasi Project Management Manna POS

## Arsitektur

Sebelumnya Project Management meminta `/api/bootstrap?view=projects` setiap 60 detik dan saat tab kembali aktif. Bootstrap membaca dokumen aplikasi JSONB, menyertakan data di luar papan, dan menggambar ulang daftar. Pembaruan terjadwal dilewati saat input atau dialog sedang aktif.

Aplikasi production memakai satu instance Render. Broadcaster dalam proses Node berlangganan perubahan dari `Store.mutate()`. Antrean yang dibentuk saat transaksi memegang row lock menjaga urutan publikasi sesuai urutan penyimpanan. Broadcaster menyiapkan delta setelah konfirmasi `COMMIT` PostgreSQL atau setelah draft berhasil diterapkan pada penyimpanan memori. Audit, kalkulasi, stok, pembayaran, dan status invoice diproses oleh jalur mutasi yang sudah digunakan POS dan Status Order.

Saat proses mulai, PostgreSQL mengembalikan pesanan aktif, katalog PIC, dan akun yang diperlukan untuk menginisialisasi papan. Broadcaster membandingkan proyeksi pekerjaan aktif saat bagian pesanan berubah, menggunakan `orderId` dan `itemId`. Snapshot dan delta dibentuk dari proyeksi tersebut. Perubahan yang gagal, no-op, atau hanya menyentuh bagian lain tidak menghasilkan event pekerjaan.

| Endpoint | Penggunaan |
| --- | --- |
| `GET /api/projects/events` | Satu `EventSource` per tab Project Management. Cookie sesi dan izin Project Management diperiksa ketika koneksi dibuka. |
| `GET /api/projects/sync` | Snapshot papan sesuai izin untuk pembukaan, reconnect, atau fallback. Snapshot disajikan dari cache hasil transaksi. |
| `GET /api/orders/:id/items/:itemId/production-details` | Detail produksi sesuai izin. PostgreSQL mengambil satu pesanan ketika dialog dibuka. |
| API mutasi yang sudah ada | Perubahan data dari Project Management, POS, Status Order, dan Master Data. |

## Event dan tampilan

| Event | Data |
| --- | --- |
| `project.ready` | `epoch` proses dan `revision` aktivitas papan pada saat stream dibuka. |
| `project.changed` | `eventId`, `sequence` stream dan `delta` dengan `type`, `epoch`, `revision`, `occurredAt`, perubahan pesanan, dan daftar PIC jika berubah. |
| `project.heartbeat` | Keepalive 20 detik. |
| `project.resync` | Permintaan untuk membuka ulang stream dan mengambil snapshot saat delta melampaui batas 64 kB. |

Contoh payload yang disingkat.

```json
{
  "eventId": "epoch-id:128",
  "sequence": 12,
  "delta": {
    "type": "project.changed",
    "epoch": "epoch-id",
    "revision": 128,
    "occurredAt": "2026-12-03T02:00:00.000Z",
    "changes": [
      {
        "id": "order-id",
        "items": [{ "itemId": "item-id", "status": "CETAK", "designPic": "Qori" }]
      }
    ]
  }
}
```

Pembaruan Order dapat membawa metadata header, item yang berubah, `removedItems`, atau `removed: true`. Browser menahan delta saat mengambil snapshot, membuang revisi yang telah tercakup, dan memulihkan papan lewat snapshot ketika urutan stream terputus. Delta yang tiba berdekatan digabung dalam satu frame browser. List dan Kanban mempertahankan node kelompok dan baris yang sama untuk identitas yang sama. Bagian yang berubah diperbarui sekaligus dengan hitungan dan urutan baris. Kontrol yang sedang diedit dipertahankan sampai selesai, sementara pekerjaan lain tetap diperbarui. Deadline WITA diperbarui secara lokal setiap 30 detik.

PATCH PIC dan deadline menerima nilai awal untuk deteksi konflik. Status, catatan, link, dan hold mempertahankan pemeriksaan konkurensi yang sudah digunakan. Dialog detail menyediakan **Muat data terbaru** untuk menyelaraskan revisi server sambil mempertahankan input yang telah diedit.

## Koneksi dan akses

Indikator **Live** baru muncul setelah handshake dan snapshot berhasil. Stream berhenti ketika tab berpindah halaman, sesi berakhir, akses berubah, atau aplikasi berhenti. Browser mencoba lagi dengan exponential backoff dan jitter. Saat server dapat diakses tetapi stream terputus, fallback meminta snapshot papan setiap 60 detik. Browser offline menunggu sinyal jaringan. Koneksi yang lambat diputus saat buffer keluaran mencapai ambang, kemudian klien dapat memulihkan data lewat snapshot. Header SSE menyetel `no-store, no-transform` dan meminta proxy menonaktifkan buffering.

Broadcaster menerapkan aturan visibilitas pesanan untuk masing-masing izin. Proyeksi hanya menyertakan informasi produksi yang digunakan papan. Simulasi Operator Cetak memeriksa bahwa nominal, HPP, pembayaran, dan saldo Deposit tidak dikirim. Login memakai cookie HttpOnly yang sudah digunakan aplikasi. Penghapusan sesi memutus stream setelah transaksi keamanan tersimpan. Kedaluwarsa sesi memakai timer dan verifikasi sebelum broadcast.

## Hasil pengujian

- Suite penuh Node dengan PostgreSQL dan Chromium menjalankan 509 tes. Seluruhnya lulus.
- Tiga akun di tiga konteks Chromium menguji perubahan PIC dan nama PIC dari Master Data, perpindahan Design ke Cetak dan langsung ke Siap Diambil, link, catatan, hold, deadline, order baru, pembatalan, counter, dan pengambilan per item. Sesi pengamat memeriksa filter, sorting, collapse, scroll, fokus input, draft, replay event, dan pergantian koneksi.
- API memory dan PostgreSQL memeriksa rollback, no-op, konflik PIC dan deadline, akses, dan logout. Pengujian sesi pendek memeriksa stream berhenti saat kedaluwarsa. Suite juga menjalankan regresi pembayaran, stok, workflow produksi, per-item pickup, dan audit.
- Dalam pengujian restart proses dengan database uji yang sama, tab pulih ke epoch baru. Perubahan PIC yang terjadi saat koneksi putus muncul setelah reconnect, dan status Siap Diambil tetap tersimpan.

## Benchmark lokal terisolasi

Pembanding memakai `main` pada `0a2b631`. Kedua versi menjalankan Node 24, PostgreSQL lokal, dan Chromium headless. Setiap baris memakai akun dan konteks browser terpisah, delapan invoice berisi total 16 pekerjaan, dua mutasi PIC berurutan dan dua bersamaan, serta jendela sekitar 62 detik. Koneksi di semua browser diputus dan dipulihkan bersamaan setelah pengukuran utama. Nilai commit memakai waktu respons `COMMIT` PostgreSQL. Waktu tampil diukur sampai nilai baru teramati di DOM. Waktu paint layar fisik tidak diukur.

| Pengguna | Commit → DOM sebelum p50 / p95 | Commit → DOM SSE p50 / p95 | Commit → event SSE p50 / p95 | Event → DOM p50 / p95 | Query sebelum → SSE |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 59.095 / 59.684 ms | 6 / 8 ms | 1 / 1 ms | 2 / 7 ms | 27 → 24 |
| 5 | 58.408 / 59.052 ms | 7 / 12 ms | 2 / 7 ms | 5 / 10 ms | 44 → 24 |
| 10 | 58.275 / 59.153 ms | 4 / 13 ms | 2 / 2 ms | 2 / 12 ms | 57 → 24 |
| 20 | 57.268 / 57.986 ms | 7 / 13 ms | 2 / 3 ms | 5 / 10 ms | 84 → 24 |

| Pengguna | API mutasi p50 / p95 sebelum → SSE | Query p50 / p95 sebelum → SSE | CPU proses sebelum → SSE | RSS akhir sebelum → SSE | Bootstrap selama pengamatan | Stream SSE |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 44 / 133 → 46,6 / 84 ms | 1,3 / 23,8 → 0,7 / 47 ms | 0,35% → 0,33% | 344,5 → 350,1 MiB | 1 → 0 | 1 |
| 5 | 103,7 / 146 → 80,2 / 111,6 ms | 3,8 / 60,8 → 1,3 / 43,2 ms | 0,86% → 0,63% | 351,8 → 349,2 MiB | 5 → 0 | 5 |
| 10 | 97,1 / 236,1 → 48,6 / 98,7 ms | 1,8 / 56,3 → 0,8 / 31,5 ms | 0,81% → 0,40% | 385,2 → 359,6 MiB | 10 → 0 | 10 |
| 20 | 48,6 / 87,4 → 42,9 / 85,8 ms | 1,1 / 22,5 → 0,6 / 20,6 ms | 1,23% → 0,47% | 400,3 → 409,9 MiB | 20 → 0 | 20 |

- Pada 20 pengguna ada 80 observasi commit → DOM. Polling menghasilkan sekitar 7,50 MB isi respons bootstrap. Setiap delta SSE memuat sekitar 759 byte JSON. Empat mutasi menghasilkan sekitar 61 kB isi JSON untuk 20 browser, di luar header, heartbeat, dan snapshot reconnect.
- Semua 20 koneksi kembali **Live** dalam 659 ms setelah jaringan dipulihkan pada percobaan tersebut. Satu gelombang reconnect melibatkan autentikasi dan satu snapshot per browser. Mutasi selama stream aktif memakai broadcaster bersama tanpa query tambahan per penerima.
- Uji terpisah melakukan 300 pembukaan stream dalam 15 gelombang. Koneksi server kembali ke nol setiap gelombang. Heap terpakai setelah GC beranjak dari 17,16 ke 17,71 MiB, dengan RSS dari 128,3 ke 148,4 MiB. Pengamatan ini mencakup durasi pengujian pendek.
- Angka berasal dari staging lokal dan belum mengukur jaringan kasir atau proxy Render. Browser HTTP/1.1 dapat membatasi koneksi origin saat banyak tab dibuka dalam profil yang sama. Benchmark 20 akun menggunakan konteks terpisah untuk meniru koneksi komputer kasir yang terpisah.

## Operasional dan rollback

Cocokkan p95 dan koneksi aktif setelah rilis yang disetujui, terutama jika volume pekerjaan siap diambil lebih besar dari fixture. Jika Render ditambah menjadi beberapa instance, diperlukan distribusi event antarproses seperti PostgreSQL LISTEN/NOTIFY. Setelah pemulihan database di luar proses aplikasi, restart layanan agar snapshot dibaca dari data yang dipulihkan.

Rollback melalui revert commit squash dan deploy hasil revert di Render setelah persetujuan Owner. Versi lama menggunakan refresh 60 detik. Rollback kode dapat dilakukan menggunakan skema database saat ini.
