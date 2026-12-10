# Roadmap optimasi Manna POS

Prioritas menggabungkan dampak, frekuensi, kompleksitas, dan risiko transaksi. Untuk setiap PR kandidat, ulangi benchmark pada dataset, jaringan, dan runner yang setara, lalu bandingkan p50/p95 dan hasil regresi. Angka target di bawah adalah budget internal sementara.

| Urutan | Fase dan PR | Bukti | Acceptance dan target ukur | Risiko dan rollback |
| --- | --- | --- | --- | --- |
| 1 | **Fase 2A — Retrieval cart dan bootstrap POS.** Profilkan proyeksi kebutuhan katalog serta stok/reservasi aktif, lalu pisahkan biaya histori dari operasi yang tidak membutuhkannya. | Cart p50 65 → 615 ms dan POS bootstrap 93 → 928 ms dari 1K → 10K. | Uji turunnya p95 server secara material pada 10K, mulai ≥30% dalam runner yang sama. Arahkan cart/scan terverifikasi p95 ≤500 ms di profil kasir. Buktikan roll, DTF campuran, XXL, finishing, revisi, draft, reservasi dan quote setara. | Risiko tinggi dari data yang tertinggal. Pertahankan kontrak API dan jalur lama sebagai rollback saat verifikasi. |
| 2 | **Fase 1 — Asset delivery.** Trace graph awal, uji fingerprint dan cache immutable aset publik. Uji lazy loading view yang jarang dipakai dan minifikasi. | Coverage awal rendah, normal cold dan warm melewati budget, dan kompresi sudah teramati di production. | ≥25% penurunan transfer JS/CSS kritis pada fixture yang sama. Arahkan POS ready p95 ≤2 s di hardware kasir. Uji reload setelah deploy, font, permission, dialog, laporan, serta print. | Import dan data revisi bisa memakai versi berbeda. Rollback ke manifest dan revalidation sebelumnya. |
| 3 | **Fase 2B — Status Order dan laporan.** Bandingkan retrieval dan pagination data yang diperlukan serta report aggregation per tanggal event. | Status Order p50 1,22 s dan bulanan p50 917 ms pada 10K. | Status Order p95 ≤1 s dan laporan bulanan p95 ≤1,5 s. Cakup permission, nama/WA/invoice/total, DP, PO, pelunasan, pajak, HPP, deposit, koreksi, dan retur. | Risiko tinggi pada angka dan pencarian. Bandingkan snapshot, CSV, rincian laporan. Rollback query sebelum deploy lanjutan. |
| 4 | **Fase 3 — UI responsif.** Uji targeted render untuk search, dialog, cart, stok dan board dengan workload aktual. | DOM bertambah pada daftar besar. Penyebab per view dapat dipisah dari waktu server. | Feedback p95 ≤100 ms, search ≤100 ms, modal ≤200 ms, dan navigasi hangat ≤300 ms setelah baseline hardware kasir tersedia. Uji fokus, keyboard, label, animasi, scroll, SSE dan verified cart. | Uji per view dan sisakan jalur renderer lama sebagai rollback. Optimistic UI tidak mendahului validasi harga dan stok. |
| 5 | **Fase 4 — Storage lebih granular bila perlu.** Pertimbangkan pemecahan bagian JSONB setelah menurunkan biaya retrieval dan lama transaksi. | Ada contention row lokal. Tingkat lock production belum terverifikasi. | Lanjutkan bila telemetry dan benchmark menunjukkan biaya TOAST atau lock masih melampaui budget. Siapkan reconciliation, pengujian histori, migrasi gradual dan rollback. | Risiko tertinggi. Jangan menjadikan perubahan storage prasyarat optimasi frontend atau API ringan. |

Ukur jaringan dan perangkat kasir sebelum mengunci budget p50/p95 produksi. Untuk sementara, pertahankan plan Render saat ini. Evaluasi ulang compute, memory, disk, dan pool bila pengukuran sesudah optimasi menunjukkan batas yang spesifik.

## Budget untuk kandidat pada profil normal

Gunakan distribusi dengan setidaknya 20 sampel per interaksi dan laporkan error bersama percentiles. Angka ini berlaku sebagai sasaran pengujian pada workstation yang representatif. Ukur perangkat kasir sebelum memakainya sebagai target produksi.

| Operasi | p50 sementara | p95 sementara |
| --- | ---: | ---: |
| Feedback visual setelah klik | 50 ms | 100 ms |
| Search lokal | 60 ms | 100 ms |
| Configurator siap | 120 ms | 200 ms |
| Navigasi hangat | 180 ms | 300 ms |
| Cart terverifikasi | 300 ms | 500 ms |
| Scan terverifikasi | 300 ms | 500 ms |
| POS siap dengan sesi valid | 1,5 s | 2 s |
| Status Order siap | 650 ms | 1 s |
| Laporan bulanan standar | 1 s | 1,5 s |

Catat waktu feedback terpisah dari durasi server dan status terverifikasi. Jika p95 noisy pada shared runner, tambah sampel dan ulangi kelompok baseline/kandidat pada runner yang sama.
