# Tipe finishing

Master Data → Finishing → Tambah/Edit Finishing memiliki pilihan wajib Cutting, Laminating, atau Finishing (`type`: `CUTTING`, `LAMINATING`, `FINISHING`). Daftar master menampilkan kolom Tipe dan filter Semua tipe yang dapat digabung dengan pencarian dan filter kategori.

Pada Tambah/Edit Produk, Finishing / Add-on ditampilkan dalam kelompok Cutting → Laminating → Finishing. Hanya kelompok yang memiliki pilihan ditampilkan. Pilihan berupa checkbox independen untuk setiap finishing yang aktif dan sesuai dengan kategori produk.

Di **Master Data → Finishing**, **Kategori yang sesuai** menentukan produk mana yang dapat memakai finishing. Untuk menambahkan **Cutting Putus** ke Bontak, centang **Sticker A3+** pada finishing tersebut, lalu pilih finishing itu di **Edit Produk → Kebutuhan Produksi**. Centang **Print A3+** dan **Sticker A3+** jika finishing dipakai pada kedua kategori. POS menampilkan finishing aktif yang dipilih pada produk dan sesuai dengan kategori.

Di POS, Cutting dan Laminating memakai radio dan masing-masing memiliki pilihan Tanpa Cutting atau Tanpa Laminating. Kelompok Finishing memakai checkbox dan dapat direset dengan Tanpa Finishing. Pada pesanan lama dengan beberapa pilihan Cutting atau Laminating, pilihan Pertahankan pilihan tersimpan memulihkan seluruh pilihan dalam kelompok. Memilih radio lain mengganti pilihan lama pada kelompok itu.

Sumber jumlah mengatur kontrol di POS. Ikuti Jumlah Produk memakai jumlah produk, Hitung dari Ukuran menampilkan hasil hitung, dan Input Manual menyediakan kontrol jumlah. Finishing berbayar menampilkan tarif satuan aktual. Lihat semua muncul jika ada tingkat grosir. Finishing gratis masih bisa memakai jumlah dan catatan sesuai konfigurasinya.

Jika sumber jumlah belum ditetapkan, POS memakai aturan historis. SKU cetak A3 lama memakai jumlah produk untuk tarif unit atau lembar, dan editor dropdown lama memakai jumlah manual per item pesanan. Tarif luas otomatis pada alur lama menggunakan luas tagihan. Cutting Manual LF tetap menerima luas manual sesuai alurnya. Pilih sumber jumlah secara eksplisit pada Master Data untuk menyamakan perilaku di semua produk yang memakai finishing yang sama. Permintaan API memakai sumber otomatis yang eksplisit. Jumlah total pada item historis tetap dapat dipertahankan selama ukuran, jumlah produk, dan jumlah finishing tersimpan sama.

Pembaruan katalog menerjemahkan cakupan lama **Kertas**, **Sticker**, dan **Keduanya** menjadi kategori. Pilihan tanpa cakupan eksplisit mengikuti kategori lama, dengan kategori Sticker A3+ ditambahkan untuk pilihan bawaan sticker dan finishing yang sudah dipakai produk pada tab Sticker lama. Pengaturan finishing baru berlaku pada penawaran berikutnya. Riwayat pesanan membaca snapshot transaksi asli.

Kartu memakai outline, nama dan harga seperti referensi, dengan tiga kolom pada ruang desktop yang cukup, dua kolom pada ruang lebih sempit dan satu kolom pada ponsel kecil. Nama dan harga menggunakan data asli; nominal dalam gambar referensi tidak mengganti harga katalog.

Data lama yang belum memiliki tipe mendapat klasifikasi awal dari nama/ID: cutting/potong/pisau/rounded/sudut bulat → Cutting; laminasi/laminating → Laminating; lainnya → Finishing. Pengelola dapat mengoreksi melalui Edit Finishing. Tipe yang sudah tersimpan eksplisit selalu diutamakan, termasuk setelah nama diganti. Kompatibilitas API lama dipertahankan: POST tanpa type memakai klasifikasi awal; PUT tanpa type mempertahankan tipe lama. Nilai tipe lain ditolak.

Klasifikasi dinormalisasi pada katalog yang sudah ada dan disimpan melalui transaksi Store biasa; tidak memerlukan migrasi harga atau konversi stok. Snapshot invoice lama berada di luar normalisasi ini. Tipe tidak menjadi dasar biaya, tarif grosir, kuantitas bahan, pemotongan stok, atau tahap produksi. `rule`, `price`, `priceTiers`, sumber bahan, dan waktu pengurangan stok tetap independen.

Validasi mencakup klasifikasi awal dan override, urutan/pengelompokan, input API tidak valid beserta rollback, akses Kasir, perubahan tipe pada produk terkait, kesamaan hasil quote, serta snapshot invoice lama. Browser QA memeriksa Tambah/Edit Finishing, filter tipe, pilihan produk lintas kelompok dan keyboard, penyimpanan pilihan, kategori, serta ukuran layar 1440/390/320 px.
