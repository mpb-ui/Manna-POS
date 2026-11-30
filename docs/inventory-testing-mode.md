# Inventory Testing Mode

Owner membuka **Stok Bahan → Inventory Testing Mode**. Pratinjau menampilkan jumlah SKU, contoh saldo, pengecualian, dan pemeriksaan transaksi. Setelah PIN Owner diverifikasi, saldo setiap SKU fisik yang memenuhi syarat ditetapkan ke **100.000** dalam satuannya sendiri. Selama testing, SKU fisik baru mendapat saldo awal yang sama dan mutasinya tercatat. Perkiraan 30 hari tampil sebagai referensi waktu.

SKU fisik terhubung ke baris persediaan untuk bahan atau barang dagangan. Saldo roll lama yang masih menggunakan satuan historis ditampilkan terpisah di pratinjau. Untuk memasukkan roll tersebut ke cakupan fisik, tetapkan identitas dan saldo roll melalui **Stok Opname** sebelum finalisasi. Produk jasa menggunakan persediaan pada sumber bahannya.

## Finalisasi dan penghitungan aktual

1. Buka **Finalisasi Stok Testing** setelah semua draft Stock Scan diselesaikan atau dibatalkan. Pratinjau mencantumkan pesanan berjalan, status pemakaian stok, reservasi DTF, retur, dan konflik yang memerlukan pemeriksaan. Ketik `RESET STOK SAJA` dan masukkan PIN Owner.
2. Sesudah reset, buka **Stock Scan → Saldo Awal Operasional**. Scan label bahan atau barcode POS yang sudah terdaftar pada SKU barang dagangan, isi jumlah fisik, scan barcode staff, lalu konfirmasi. Satu batch mendukung beberapa satuan, termasuk saldo **0**. Barcode yang sudah dihitung menampilkan status penghitungan.
3. **Stok Bahan** menampilkan progres dan filter **Belum dihitung**. Owner dapat menetapkan saldo SKU tanpa label dan mengoreksi hasil hitung dengan alasan. Koreksi menyimpan referensi ke pencatatan sebelumnya. Selama proses ini, transaksi yang mengubah stok, reservasi, atau identitas SKU fisik ditahan.
4. Setelah seluruh SKU dihitung, buka **Aktifkan Stok Operasional** dan masukkan PIN Owner. Aplikasi memeriksa kesesuaian saldo, kebutuhan pesanan aktif, dan draft pemindai sekali lagi sebelum membuka mutasi stok biasa.

Untuk pesanan yang sudah memotong stok, hitung saldo aktual setelah barang yang digunakan dikeluarkan dari persediaan. Untuk pesanan dengan pemakaian yang belum dibukukan, pastikan barang yang masih dicadangkan ikut dihitung. Aplikasi mempertahankan reservasi dan `stockCommitted`. Retur memakai aturan penggantian dan saldo fisik pada waktu retur. Koreksi barcode atas mutasi sebelum reset diarahkan ke penghitungan fisik karena saldo dasar sudah berganti.

Draft Stock Scan di masa testing dan penghitungan diikat ke periode, akun, dan masa berlaku sesi. Selama hasil permintaan belum diketahui, operator menggunakan **Cek & ulangi** pada transaksi yang sama. Server mengembalikan bukti yang sudah tersimpan untuk permintaan berulang. Draft yang ditinggalkan dapat dibatalkan di perangkat asal atau saat scanner dimuat ulang. Draft kedaluwarsa mengikuti masa sesi yang berlaku dan perlu scan ulang.

## Penyimpanan dan pemeriksaan

- Aktivasi, reset, dan Go-Live menyimpan backup logis di `app_state_backups`. Verifikasi membaca snapshot yang baru disimpan pada transaksi yang sama. Referensi backup, jumlah SKU, pelaku, dan hasil pemeriksaan tercatat pada audit.
- Jalur persediaan memakai row lock PostgreSQL yang sama dengan POS dan Stock Scan. Data mentah digunakan untuk operasi ini. Verifikasi membandingkan fingerprint atas seluruh state di luar saldo, waktu pembaruan stok, metadata periode, serta mutasi dan audit baru. Kegagalan membatalkan transaksi. Uji PostgreSQL juga membandingkan registry barcode produk.
- `inventoryCycle` adalah metadata tambahan dalam JSONB existing. Aktivasi mencatat mutasi `TESTING_INITIAL_BALANCE`. Reset mencatat `TESTING_RESET`. Penghitungan mencatat `OPERATIONAL_OPENING_BALANCE` atau `OPERATIONAL_OPENING_CORRECTION`. Mutasi biasa menyimpan sumber asal bersama metadata periode.
- Deployment memasang fiturnya. Aktivasi, reset, dan Go-Live merupakan tindakan Owner yang terpisah. Untuk lingkungan produksi, status backup diverifikasi kembali pada tiap tindakan tersebut.

## Endpoint

| Metode | Endpoint | Akses |
|---|---|---|
| GET | `/api/stock/inventory-cycle/preview/:action` | Owner |
| POST | `/api/stock/inventory-cycle/transition/:action` | Owner dengan PIN |
| GET, POST | `/api/stock/inventory-cycle/opening/:key` | Owner |
| GET | `/api/stock/scan/inventory-cycle` | Izin Stock Scan |
| POST | `/api/stock/scan/draft` | Izin Stock Scan |
| GET | `/api/stock/scan/opening/:barcode` | Izin Stock Scan |
| POST | `/api/stock/scan/opening` | Izin Stock Scan dan barcode staff |
