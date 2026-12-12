# Proposal migrasi penyimpanan Manna POS

Status desain dan rehearsal sintetis. Reviewer menetapkan target kapasitas dan jendela cutover sesudah pengujian parity runtime.

## Target kandidat

| Domain | Bentuk kandidat | Kunci dan rekonsiliasi |
| --- | --- | --- |
| Order dan item/payment snapshots | Satu row per order dengan payload JSONB, posisi stabil, `created_at` bertipe, dan field filter operasional yang tervalidasi | `order_id` unik dan immutable, `invoice_code` unik sesuai aturan WITA, indeks `(customer_id,created_at,order_id)` serta tanggal/status. Pertahankan teks, ID, item, pembayaran, tax, nilai grosir, finishing, dan PO lama. |
| State aktif | Katalog, harga/promo, izin, ID sequence invoice, konfigurasi, saldo stok, registry dan profil/alias pelanggan | Pertahankan revision principal dan aturan role. Hitung ukuran dan lock shared pada skala sebelum memecah atau memindahkan katalog/saldo. |
| Receipt dan Deposit | Row berdasarkan ID, root/alias customer, transaction ID dan `orderId` bila tersedia | Verifikasi sum per invoice, nominal bruto/neto, tax withholding, perubahan saldo, receipt, refund, dan idempotency fingerprint. Pemetaan legacy `NULL` perlu didokumentasikan sebelum constraint baru. |
| Stock, audit, dan aktivitas | Row berdasarkan movement/event ID dengan timestamp dan urutan legacy | Verifikasi saldo SKU/roll, urutan reversal, referensi invoice/item, status produksi, aktivitas dan audit. Pertahankan kebijakan retensi Owner yang berlaku. |
| Approval, retur, dokumen, dan keamanan | Payload/relasi order dan metadata yang dibutuhkan per fitur | Uji kasus yang mengubah histori. Pisahkan sesi keamanan dari arsip transaksi. Pertahankan barcode, izin, print payload, backup before-image dan counter revisi. |

## Lifecycle

`DIAMBIL` hanya salah satu syarat awal. Tahan sebagai operasional bila masih ada saldo, PO yang belum bisa dibuktikan lunas, persetujuan pembatalan, stock commitment tertunda, hold, atau metadata legacy yang tidak lengkap. Tetapkan finalitas outstanding dan stock reservation berdasarkan aturan domain yang ada. Transaksi Deposit yang telah selesai tetap menyimpan link ke ledger. Persetujuan pembatalan, refund dan retur setelah pengambilan memakai order yang sama, mengunci dependensi saldo/stock dan menghitung kembali klasifikasi setelah commit. Repeat order membaca snapshot lama lalu membuat quotation baru dengan aturan produk saat ini. Pencetakan ulang mempertahankan nilai dan tanggal historis nota. Koreksi legacy menjaga hak akses, identitas, relasi dan trace audit.

Prototipe menggunakan label konservatif untuk record yang `DIAMBIL`, paid, committed dan bebas PO atau request pembatalan yang belum final. Semua lookup bisa membaca kedua label. POS, reservasi dan board tetap memiliki predikat visibility tersendiri. Perlu gate tambahan untuk alias, reversal dan hutang PO pada writer produksi.

## Strategi

| Strategi | Biaya dan risiko |
| --- | --- |
| Maintenance window | Bekukan tulis, backup, salin, rekonsiliasi, validasi lalu buka kembali. Model paling mudah diverifikasi. Durasi salin, upgrade/skema, cek dan warm-up seluruhnya menjadi downtime tulis. |
| Backfill inkremental dan cutover singkat | Paling sesuai untuk diuji selanjutnya. Ambil snapshot konsisten, buat checkpoint origin, salin berdasarkan key/range, verifikasi per batch. Tangkap delta yang commit setelah snapshot dengan identitas dan urutan stabil sebelum maintenance window. Kompleksitas ada pada replay idempotent, delete atau koreksi legacy, dan pemulihan saat delta tertinggal. |
| Shadow validation | Satu sumber tulis di format lama. Jalankan query pembanding read-only terhadap salinan sintetis atau staging terotorisasi dengan snapshot timestamp setara. Eksperimen saat ini menolak promosi jika sumber berubah. Shadow memberi bukti tanpa mutasi produksi. |

Usulkan shadow terlebih dahulu dan gunakan incremental backfill setelah atomic catch-up tervalidasi. Jika memakai outbox, event perubahan dan write sumber harus ada pada transaksi yang sama. Replay idempotent menggunakan `(source_generation, sequence, operation_id)`, memeriksa fingerprint dan urutan, serta dapat diulang dari checkpoint. Write simultan ke dua sumber independen memiliki risiko partial commit. Hanya satu penyimpanan authoritative selama setiap fase. Konflik, gap, log salah urut, perubahan permission serta invoice ganda menghentikan cutover sampai rekonsiliasi tuntas.

## Gate dan urutan eksekusi

1. Verifikasi skala dan komposisi via agregat yang diizinkan. Ukur variasi aset, payment/Deposit, stok, dan jumlah order aktif. Uji volume yang sama di staging terisolasi, termasuk rollback sesudah write baru.
2. Versikan schema target, periksa uniqueness invoice/ID, dan siapkan backup v1 yang dapat diverifikasi atau format chunked yang disetujui. Catat RPO/RTO yang disetujui. RPO cutover yang diusulkan adalah nol transaksi terkonfirmasi hilang. RTO belum ditetapkan sampai rehearsal berskala target.
3. Capture snapshot konsisten dan checkpoint watermark. Isi staging dalam batching record dan byte. Lab menggunakan sampai 512 record per batch pada runner. Setiap insert dan pembaruan checkpoint berada dalam satu transaksi. Periksa jumlah record, hash/bentuk kanonik, SKU/roll, saldo Deposit, tax/receipt, return, audit, izin, revisi dan barcode. Ukur disk staging, TOAST, WAL, temp dan backup secara bersamaan.
4. Putar ulang delta sampai lag mendekati nol dengan writer lama sebagai sumber. Validasi payload Nota, Tanda Terima, SPK, Print Helper, laporan/CSV, POS dan Project Management. Kontrol throttle, lag, dead rows, disk dan timeout agar operasi kasir tetap responsif saat persiapan.
5. Jadwalkan jendela singkat di luar 08.00–18.00 WITA Senin–Sabtu, utamakan sesudah tutup atau Minggu. Hentikan semua writer termasuk background job, selesaikan transaksi in-flight, replay delta final, ulangi rekonsiliasi dan ambil recovery point baru. Aktifkan routing baru dengan fence yang sama pada seluruh instance. Buka kasir sesudah smoke dan cek resolusi invoice, quote, payment, Deposit, stock, izin serta SSE.
6. Pantau p95/p99, missed operations, PostgreSQL CPU dan I/O, lock, WAL, jumlah ID/nota, saldo, receipt link, backlog revision dan backup. Periksa hash semantik dan balance per transaksi merepotkan seperti refund dan retur. Trigger rollback mencakup orphan, duplikasi, selisih nominal/stok, mismatch izin, outage, dan pelampauan SLO atau headroom yang disepakati.

## Pemulihan dan estimasi

Sebelum cutover, hentikan backfill saat terjadi error, biarkan sumber lama melayani dan simpan checkpoint untuk melanjutkan. Saat transaksi batch gagal, record dan checkpoint rollback bersama. Jika schema berubah setelah copy pertama, validasi ulang dengan source version. Setelah cutover, fence semua writer baru, ambil snapshot terbaru, rekonstruksi `app_state` dari sumber target beserta perubahan setelah cutover, cocokkan data dengan snapshot dan jurnal, lalu jalankan aplikasi kompatibel. Rehearsal sintetis menguji rekonstruksi setelah write baru. Kapasitas format lama dan durasi `jsonb_agg` menjadi gate rollback skala besar. Restore titik waktu sebelum cutover memerlukan replay transaksi setelah titik tersebut untuk mencapai RPO nol.

Rollback menggunakan dokumen lama hanya tersedia saat hasil rekonstruksi muat dalam batas PostgreSQL. Fixture 100.000 telah ditolak pada array JSONB lama. Untuk kapasitas di atas batas tersebut, siapkan binary cadangan yang tetap membaca storage split dan dapat menerima kembali writer. Uji rollback setelah data baru, termasuk snapshot nota dan histori yang hanya ada di split storage.

Durasi pengembangan tergolong sedang sampai tinggi karena routing, rekonsiliasi, backup, dan pengujian lintas role. Rehearsal 20.000 histori sintetis memerlukan 1,53 detik capture, 2,77 detik backfill dalam 117 batch dan 0,76 detik cutover terkunci. Waktu itu mencakup SQL eksperimen. Downtime produksi belum terukur. Modelnya adalah drain writer + delta final + rekonsiliasi + smoke + pengaktifan routing. Estimasi byte sementara harus mencakup salinan sumber, target/indeks, staging, WAL, temp, dan recovery point. Disk produksi 1 GB perlu diperiksa dengan data agregat dan hasil drill sebelum mengajukan jadwal. [Pengukuran](../performance/phase-2a3.md) · [Backup](./backup-restore-scalability.md)
