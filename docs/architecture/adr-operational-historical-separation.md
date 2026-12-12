# ADR — Penyimpanan order operasional dan historis

Status usulan untuk Owner. Baseline `11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd`.

## Masalah dan bukti

Phase 2A.2 sudah membatasi data yang dikirim ke aplikasi. PostgreSQL masih membaca, memperbarui, dan mengunci satu baris `app_state` saat histori tumbuh. Satu perubahan timestamp pada fixture 20.000 order menghasilkan sekitar 17,1 MiB WAL. Workload luas 20.000 mengalami OOM pada 512 MiB dan memiliki 22 operasi gagal atau terlewat pada 1 GiB. PostgreSQL juga mendokumentasikan bahwa pengubahan dokumen JSONB mengambil row lock pada seluruh barisnya. [Phase 2A.2](../performance/phase-2a2.md) · [PostgreSQL JSON Types](https://www.postgresql.org/docs/18/datatype-json.html#JSON-DOC-DESIGN)

## Opsi

| Opsi | Baca, ubah, dan skala | Integritas dan implementasi | Downtime, rollback, dan biaya |
| --- | --- | --- | --- |
| A. Pertahankan single JSONB | Proyeksi Phase 2A.2 membantu jalur Node. Pencarian tanpa indeks record, lock bersama, temp writes, dan WAL bertambah pada jalur histori. | Jalur runtime sudah tersedia. Ketergantungan partial mutation dan fallback legacy terus memerlukan pemeliharaan. | Perubahan aplikasi paling kecil. Kenaikan RAM/CPU aplikasi dan database perlu diukur terpisah. Batas restore v1 memerlukan solusi sendiri. |
| B. Pisahkan order dan histori operasional pada PostgreSQL yang sama | Payload per order, query invoice, customer, tanggal, status kerja, dan reservasi berindeks. Periksa biaya sesi, saldo, katalog, invoice counter, serta row lock revision yang masih bersama. | Pertahankan snapshot transaksi dan satu transaksi saat melintasi order, stock, receipt, Deposit dan audit. Backfill bertahap serta porting writer/reader dan revisi masih diperlukan. | Gunakan shadow dan satu sumber tulis, lalu cutover setelah rekonsiliasi. Aplikasi lama menerima hasil rekonstruksi dengan verifikasi kapasitas dan RTO. Pertimbangkan tambahan disk selama backfill. |
| C. Relasional bertahap per domain | Foreign key, indeks eksplisit, row lock per order/pelanggan/SKU dan query laporan lebih terarah. | Biaya pemetaan skema, constraint, legacy alias, invoice dan jurnal paling tinggi. Jika B gagal pada ledger, revision atau stok bersama, uji pemisahan domain yang terbukti memblokir. | Perlu rollback lintas format, rehearsal lebih lama, dan operasional migrasi per domain. Hosting tergantung kapasitas yang terukur. |

## Kandidat B

```mermaid
flowchart TD
    POS["POS dan Project Management"] --> TX["Transaksi PostgreSQL"]
    TX --> Core["Katalog, saldo, dan konfigurasi"]
    TX --> Order["Order berindeks"]
    TX --> Ledger["Receipt, Deposit, dan histori stok"]
    TX --> Revision["Revisi dan audit"]
    TX --> Commit["Commit"]
    Commit --> Events["Sinkronisasi lintas perangkat"]
    History["Invoice, riwayat, dan laporan"] --> Order
```

Satu payload menjadi sumber nilai transaksi dan referensi lama. Simpan `id`, `code`, `customerId`, `createdAt` dan urutan lama. Gunakan indeks untuk pencarian invoice, pilihan pelanggan beserta alias, rentang waktu WITA, serta predikat POS dan Project Management. Pertahankan metadata lifecycle untuk mengelompokkan pekerjaan aktif. Histori menerima koreksi yang diizinkan melalui kunci record yang sama. Perubahan eligibility memindahkan label pada record tersebut. [Proposal migrasi](./database-migration-proposal.md)

Prototipe menempatkan tujuh koleksi pada `perf_history.records` dan menyisakan state konfigurasi, pelanggan, serta saldo. Uji repository memanggil kalkulasi dan operasi domain yang tersedia. Implementasi runtime memerlukan pemetaan izin dan revisi per writer, pemilihan transaksi stock lock, pemrosesan aset, serta routing semua consumer sebelum bentuk ini layak menjadi schema aplikasi.

### Batas transaksi dan cache

| Jalur | Batas transaksi dan pembacaan |
| --- | --- |
| Checkout | Lock counter nota dan saldo terkait. Baca versi katalog dan reservasi sesudah lock, simpan snapshot, kunci idempotency per actor/request, lalu commit revisi dan audit bersama. |
| Payment, Deposit, pembatalan, retur | Ambil kunci order, root pelanggan/alias, receipt dan SKU yang berubah dengan urutan tetap. Pertahankan satu commit untuk snapshot invoice, outstanding, ledger, saldo dan audit. Minta identitas idempotency yang sama saat retry dan verifikasi fingerprint. |
| PIC, status, dan deadline | Kunci order untuk perubahan nonstok. Validasi versi item, hak actor terbaru, dan bisnis yang memerlukan konsumsi stok. Terbitkan event sesudah commit dan pastikan versi terurut lintas instance. |
| Pencarian dan laporan | Prioritaskan indeks dengan tie-breaker urutan lama. Gunakan snapshot konsisten untuk laporan dan riwayat lintas domain. Baca snapshot transaksi saat mencetak nota, tanda terima, SPK dan Print Helper. |
| Katalog dan sesi | Pertahankan `app_data_revisions` dan cek session revocation. State kutipan tetap mengikuti promosi berdasarkan waktu. Audit setiap writer dan invalidasi sebelum memecah token per domain. |

## Keputusan

Usulkan B sebagai arah desain berikutnya. Layout ini menyelesaikan 437 slot penyimpanan sampai 100.000 histori sintetis dan memulihkan arsip sampai skala itu. A mencapai batas representasi JSONB pada bentuk fixture 100.000. Pada B, pertumbuhan p95 payment, quote dan board masih melampaui target 2×, dan satu slot terlewat pada 250.000. A tetap menjadi pembanding. Pertimbangkan C secara bertahap bila pemindahan order saja menyisakan bottleneck di ledger, saldo atau laporan. Routing lengkap, skala produksi, sizing PostgreSQL dan rollback yang kompatibel dengan storage split merupakan gate sebelum persetujuan schema permanen atau rilis. [Bukti dan keputusan](../performance/phase-2a3.md)
