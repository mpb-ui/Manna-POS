# UAT perangkat Manna Print · 14 Desember 2026

Gunakan [staging legacy](https://manna-136-device-uat-0r78.onrender.com/) dengan akun admin. Owner memasukkan APP_PIN dari [Render khusus UAT](https://dashboard.render.com/web/srv-dcfflj0473hc73ah19c0/env). Staging dibuka kembali secara otomatis setelah idle. Jangan membagikan PIN, menyertakan cookie dalam bukti atau memakai data pelanggan asli.

Unduh [Helper UAT136 untuk Windows x64](https://github.com/mpb-ui/Manna-POS/actions/runs/49187196292/artifacts/16706309440) dengan akses repo. Artefak tersedia selama tujuh hari sejak build. Ekstrak ZIP luar, cocokkan SHA-256 Manna-UAT136.zip dengan [manifest](phase-2a6-release.json), ekstrak ZIP di dalamnya lalu jalankan Install.cmd. Pilih Manna Print Helper UAT136 dari Start, iWare J82BT, kertas 80 mm, Native ESC/POS dan Test Print. Pastikan protokol mannaprintuat136 terpisah dari mannaprint. Jangan mengganti Helper produksi.

1. Scanner mode keyboard dan Enter. Pindai 13600001 dua kali di POS. Pulpen UAT 136 harus menjadi 2 pcs dengan total Rp20.000. Pindai 13609999 sekali. Keranjang harus tetap sama.
2. Pakai Uji Manna 136 dan 081234000136. Bayar tunai pas. Periksa pengurangan dua unit dari stok awal 100 dan tidak ada pekerjaan cetak untuk pulpen.
3. Scan Stok, Stok Keluar. Pindai Owner uji dari lembar barcode lalu Kaki X-Banner 81000035 dua kali. Pilih Sample / Testing, Selesai Scan dan Konfirmasi. Pastikan saldo turun dua dari saldo sebelum uji. Saldo awal 32 pcs.
4. Cetak Nota dan Tanda Terima. Buat order Spanduk terpisah untuk SPK. Periksa nominal, potongan kertas, barcode dan SPK tanpa harga. Ulangi via JasperReports atau browser. Uji saat printer offline, periksa antrean Windows, sambungkan kembali dan ulangi hanya jika diperlukan.
5. Periksa tidak ada duplikasi order, pembayaran dan mutasi akibat cetak ulang. Catat operator, jam WITA, nota, hasil dan foto sintetis. Logout setelah selesai.

| Check | Expected evidence | Result |
| --- | --- | --- |
| Barcode POS and checkout | Scan one valid item twice and scan an invalid code. Correct item and quantity on the paid synthetic Nota. | |
| Stock Scan | Scan a stocked item twice as a warehouse user. Delta and movement log match the chosen operation. | |
| Native ESC/POS | Print Nota and Tanda Terima via Helper. Verify invoice and receipt totals, legibility, barcode and cutter on J82BT. | |
| SPK and fallback | Print SPK via Helper and reprint one existing document with the supported JasperReports or browser fallback. Verify SPK has no sales totals and reprint creates no transaction. | |
| Printer recovery | Disconnect and reconnect. Retry the existing print job and confirm a clear error and successful retry. | |

**Owner acceptance** ____________________  **Date WITA** ____________________  **Blocking findings** ____________________
