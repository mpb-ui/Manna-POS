# Antrian Design dan Antrian Layout

## Alur produksi

Sebelumnya, konfirmasi pembayaran menempatkan semua item produksi suatu invoice di `DESAIN`. Status itu tampil sebagai Operator Design pada kelompok List View dan Design pada dropdown. Project Management sudah memakai `orderId` dan `itemId` sebagai identitas pekerjaan, dengan sinkronisasi SSE per item.

| Status internal | Label Project Management | Warna |
| --- | --- | --- |
| `ANTRIAN_DESAIN` | Antrian Design | Merah `#FF291B`, selang baris `#FFF6F6` |
| `DESAIN` | Antrian Layout | Hijau existing |
| `CETAK` | Proses Cetak | Biru existing |
| `FINISHING` | Finishing | Ungu existing |
| `SELESAI` | Siap Diambil | Abu-abu gelap existing |
| `DIAMBIL` | Pesanan Diambil | Existing |

Pada konfirmasi pertama melalui DP, lunas, Deposit, atau PO, server membaca snapshot setiap item. Kode `DESIGN_A` sampai `DESIGN_D` dan konfigurasi atau snapshot Spanduk Template menuju **Antrian Design**. File siap cetak menuju **Antrian Layout**. Barang dagangan mengikuti alur penjualan existing. Item yang belum dikonfirmasi mengikuti **Menunggu Pembayaran**.

Invoice campuran tetap memiliki satu nomor invoice. Setiap item punya tahap, PIC, deadline, dan riwayatnya sendiri. Status agregat memakai tahap paling awal dan navbar menghitung invoice aktif satu kali. Dua baris produk identik dengan kebutuhan file berbeda tetap terpisah. Kunci penggabungan membandingkan jenis jasa, catatan, konfigurasi jumlah per produk, rasio jumlah design manual terhadap jumlah cetak, dan kode template. Kuantitas dan tarif tetap dihitung oleh pricing engine existing.

## Tampilan dan sinkronisasi

List View dan Kanban memakai urutan tahap yang sama. Ribbon, border, nomor urut, dan dot baru mengikuti palet Figma. Dropdown desktop 140 px menjaga label dan chevron dalam satu baris. Pada List View, **Pesanan Diambil** berada di sebelah dropdown. Jenis design dan kode template tampil inline pada spesifikasi, termasuk setelah item pindah tahap. [Referensi Figma](https://www.figma.com/design/cZLMEUGM2E1IfwdW67zr11/Manna-POS?node-id=101-3420&t=1w5Mh1Eb9j7NSr6n-11)

PIC dapat ditetapkan selama pekerjaan berada pada Antrian Design. Validasi PIC, permission, perpindahan langsung, dan Penanda Tertahan memakai alur existing. Operator Design tetap menjadi nama role staf. SSE memakai koneksi, pengurutan revisi, dan pemulihan existing. PostgreSQL menyertakan status baru pada snapshot Project Management, termasuk saat proses server dimulai kembali.

## Perlindungan data dan pengujian

Status `DESAIN` pada transaksi lama tampil sebagai **Antrian Layout**. Kode status, timestamp, serta catatan audit lama dipertahankan melalui pembacaan biasa. Saldo stok tetap sama selama pekerjaan di kedua antrian. Reservasi tetap berlaku dan pemakaian stok berjalan saat memasuki tahap fisik yang sama seperti sebelumnya. Pelunasan DP mempertahankan status dan timestamp tahap item. Pickup tetap dicatat per item dengan nama pengambil.

Pengujian di staging lokal memakai data fixture, PostgreSQL, dan Chromium. Tes API mencakup Design A–D, Spanduk Template, DP dan pelunasan, Deposit, PO, barang dagangan, draft, reservasi, perpindahan langsung, pickup, dan pembacaan persisten setelah server dimulai kembali. Dua sesi browser terpisah sebagai Owner dan Operator Design menguji kemunculan invoice, penetapan PIC, perpindahan status, dan filter. Pengukuran browser memastikan satu koneksi SSE per sesi, satu snapshot awal, serta kontrol yang muat pada lebar 1422, 1050, dan 390 px. Pengujian native Windows dan macOS berada di luar cakupan lingkungan ini.

## Rollback

Status disimpan sebagai nilai JSONB sehingga rilis ini memakai skema PostgreSQL existing. Bila rollback diperlukan sebelum ada pekerjaan berstatus `ANTRIAN_DESAIN`, deploy ulang commit stabil sebelumnya dapat dipakai. Setelah status tersebut tercatat, gunakan commit pemulihan yang mengembalikan routing konfirmasi baru ke tahap Layout sambil mempertahankan pembacaan dan perpindahan `ANTRIAN_DESAIN` untuk pekerjaan yang sudah ada. Ini memastikan pekerjaan tetap muncul di Project Management. Perpindahan pekerjaan yang tersisa dicatat melalui alur operasi biasa dengan persetujuan Owner sebelum kembali sepenuhnya ke build lama.
