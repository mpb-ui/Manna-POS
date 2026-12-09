# Native ESC/POS Phase 1

Windows x64 test package for the cashier's iware J82BT. Start with 80 mm paper.

## Audit

The baseline is `main` at `38a4046`. Its Java Helper is 1.0.4. GitHub Releases and the production download endpoint advertise 1.0.2. The 1.0.5 calibration build and the 1.0.6 Grand Total build are GitHub Actions test artifacts.

| Path | Baseline behavior |
| --- | --- |
| `lib/print-helper-routes.js` | Authenticated print job creation checks document kind, order visibility and permissions. A three-minute capability is redeemed once for the current session and matching order revision. |
| `lib/print-document.js` | Schema 1 contains a structured document. A Helper opts into hybrid receipt layout 2. Historical payments use their stored total and balance. Work Order includes production details and deadline metadata. |
| `public/print-helper-ui.js` | Opens the fixed `mannaprint://` protocol and displays job status. Browser Printing is available from the same workflow. |
| `public/thermal-documents.js`, `thermal-documents.css`, `thermal-print.js` | Renders and prints with browser layout and bundled Roboto Mono. |
| `Main.java` | Accepts a strict protocol URI, locks concurrent opens, claims only at the fixed HTTPS origin and acknowledges opening. Acknowledgement confirms the viewer opened. Physical output is assessed on the printer. |
| `ReceiptRenderer.java`, `ThermalViewer.java`, `ThermalPrinter.java` | Builds the measured Jasper page with bundled static Roboto Mono and the Manna logo. Print opens the Windows dialog and fits the existing page to the selected driver's printable area. |
| `windows/Install.ps1`, `.github/workflows/print-helper.yml` | Packages a Java 17 app-image for x64, installs per user, registers the protocol under HKCU and verifies ShellExecute. Production publication is an explicit dispatch on `main`. |

## Implementation

The transaction path still opens JasperViewer and prints through the Windows Print Dialog. Printer Settings is beside Print and is also available when the Helper is opened from Windows Start. The status bar shows the transaction path and the separately saved diagnostic preference.

Native Test Print renders only a synthetic fixture inside the Helper. It asks the user to confirm the named queue, rechecks that queue, and passes ESC/POS bytes through JNA to Winspool using datatype `RAW`. The print sequence opens a handle, starts the job and page, writes once, and completes the page and job. Incomplete jobs are aborted where possible and handles are closed. A partial or ambiguous submission never triggers a retry or another engine. Queue status is useful when the driver reports paper out, a jam, or offline status. A successful submission confirms spooler acceptance. [Windows RAW printing reference](https://learn.microsoft.com/en-us/windows/win32/printdocs/sending-data-directly-to-a-printer)

The encoder selects native fonts with `ESC M`, bold with `ESC E`, and height or width with `GS !`. It resets style after each block. It strips control input, encodes printable single-byte text using PC437 or PC850, and checks alignment against encoded cell capacity. Unsupported multiplication signs use `x`, Unicode minus uses `-`, and unsupported text without a safe replacement stops encoding before submission. In the calibration test, the original Manna logo is the raster element. The encoder sends it in monochrome using centered `GS v 0`, then restores left alignment. The cutter option adds a partial-cut command `GS V 1` after a six-line feed. It defaults off. [ESC/POS commands](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/commands.html)

The starting profile is 80 mm paper, 576 printable dots, 12-dot Font A pitch, 9-dot Font B pitch, and PC437. Those pitches yield 48 and 64 columns with zero configured margins. The listing is a starting estimate. Actual capacity, character height, margins, code-page assignments, raster support, cutter behavior and feed depend on the physical unit, firmware and queue. Calibration can adjust printable dots, margins, font pitches and code page. The 58 mm option is disabled during this test. [Published J82BT specifications](https://www.blibli.com/p/iware-printer-kasir-thermal-iw-j82bt-80mm-autocutter-usb-bluetooth/ps--RAI-70025-01364)

`%LOCALAPPDATA%\MannaPrintHelper\printer-settings.json` stores schema version, confirmed queue name, diagnostic engine, native font, paper size, cutter and profile. Saves use a temporary file and atomic replacement. Test Print uses the current draft. Batal leaves the saved file intact. A missing saved queue requires a new selection. A corrupt or unsupported settings file shows a warning and can be replaced through Simpan Pengaturan. Upgrades replace files in `app` and preserve the settings file.

## Physical test on the cashier workstation

1. Verify the supplied Windows x64 ZIP against SHA-256, extract it and run `Install.cmd` under the cashier's Windows account. Close a running Helper before an update.
2. Open **Manna Print Helper** from Start, then **Printer Settings**. Select the actual 80 mm iware J82BT queue. Record the connection, queue and driver, and use the same printer, paper, density and speed for each comparison.
3. Choose **JasperReports**, click **Test Print**, and confirm that queue in Windows Print Dialog. Keep the synthetic Roboto Mono receipt.
4. Choose **Native ESC/POS**, **Font A**, **80 mm** and leave the cutter off. Click **Test Print**, check the queue shown in the preview, then click **Kirim Uji Cetak** once. Check the queue and paper before any manual repeat.
5. Compare the labelled Font A and Font B modes on the same roll. Record the best mode for body text, the legibility of digits and punctuation, and the length and time of each test. Include Font B Double Height in the comparison.
6. Check both ends of each ruler and measure printed width and margins. Check line spacing, wrapping and alignment of long names and large amounts. Test the alternate PC850 setting if the PC437 glyphs differ from the samples. Check `Rp`, `×` or `x`, `m²`, `-`, `é`, `°` and the original centered Manna logo.
7. Confirm that the feed leaves the footer clear. Enable the cutter for one explicit test if the unit has a compatible cutter. Check the cut on paper, then leave it off if the unit does not cut reliably.
8. Save the tested settings. Close and reopen the Helper, then confirm the queue and diagnostic preference. Use Batal after a temporary change to confirm the saved preference. Browser POS documents still use JasperViewer and Windows Print Dialog during Phase 1.

| Catat di hasil uji | Isian |
| --- | --- |
| Model, firmware, driver, queue dan koneksi | |
| Lebar cetak atau dot, margin kiri/kanan, kolom Font A/B | |
| Mode Font A/B yang benar-benar berubah pada kertas | |
| Pilihan body, heading dan nominal besar | |
| Code page dan karakter yang perlu fallback | |
| Logo, waktu cetak, panjang, clipping, feed dan cutter | |

Simpan foto atau scan kedua hasil uji. Catat status printer jika Windows menerima job tetapi kertas belum tercetak. PDF pembanding dan pratinjau diagnostik membantu menyiapkan tes ini. Bentuk karakter final ditentukan oleh hasil pada kertas.

## Uji Grand Total 1.0.6

**Jenis Uji Cetak** tersedia pada mode Native ESC/POS. Pilihan awal **Native Font & Kalibrasi** membuka uji Font A/B, karakter, ruler, logo, dan cutter seperti pada 1.0.5. **Grand Total — Font Size** mengirim satu struk sintetis dengan nominal yang sama pada A sampai D. Semua teks biasa dan varian A memakai Font A ukuran native 1×1. B sampai D memakai raster satu bit pada baris Grand Total. Logo memakai encoder raster yang sama dengan uji kalibrasi. Cutter mengikuti pilihan pada draft dan memotong sekali di akhir struk.

### Profil ukuran

Spesifikasi J82BT mencantumkan area 72 mm, 576 dot per baris, dan sel Font A 12 × 24 dot. Rasio 576 ÷ 72 menghasilkan 8 dot/mm atau 203,2 dpi. Renderer memakai profil **203 dpi**. Lebar konten, margin, lebar sel, dan code page tetap dibaca dari pengaturan printer yang sedang dipilih. [Spesifikasi iware J82BT](https://www.blibli.com/p/iware-printer-kasir-thermal-iw-j82bt-80mm-autocutter-usb-bluetooth/ps--RAI-70025-01364)

Font pembanding menggunakan outline **Roboto Mono Bold** yang dibundel bersama Helper. Lebar advance angka Roboto Mono sekitar 0,6 em, sehingga pitch 12 dot memberi acuan sekitar 20 em dot atau **7,09 pt**. Renderer menghitung em dot dengan `point × DPI ÷ 72` dan meraster langsung pada ukuran tersebut. Font raster memakai hinting tanpa antialias teks dan tanpa dithering. Pratinjau menampilkan raster yang sama dengan data ESC/POS.

| Variasi untuk Rp1.250.000 | Ukuran | Em dot | Tinggi tinta digital | Raster pada profil 576 dot |
| --- | ---: | ---: | ---: | ---: |
| A · Native Font A Bold | Native 1×1 | — | 19 dot pada raster proksi 7,09 pt | — |
| B · Bitmap Bold +2 pt | 9,09 pt | 25,64 | 24 dot | 576 × 26 |
| C · Bitmap Bold +3 pt | 10,09 pt | 28,46 | 27 dot | 576 × 29 |
| D · Bitmap Bold +4 pt | 11,09 pt | 31,28 | 29 dot | 576 × 31 |

Tinggi tinta mengukur rentang piksel hitam pada label dan nominal, termasuk bagian huruf yang turun di bawah baseline. Sel 12 × 24 dot memberikan pitch dan ruang karakter. Bentuk dan tinggi tinta **Font A fisik** masih perlu diukur dari varian A di kertas. Pratinjau menandai A sebagai simulasi.

### Lebar dan nominal besar

Raster mengikuti lebar konten setelah margin. Lebar raster dibulatkan ke bawah ke kelipatan delapan dot. Nominal diratakan kanan ke ujung kolom native yang masih berada dalam bitmap, dengan sela satu dot. Label dan nominal memakai font dan baseline yang sama pada layout satu baris.

Pada profil 576 dot, Rp284.000, Rp12.500.000, Rp125.000.000, dan Rp1.250.000.000 muat satu baris pada B, C, dan D. Uji otomatis juga memakai profil 509 dot dengan margin 13 dan 19 dot. Lebar konten 477 dot menghasilkan raster 472 dot. Nominal panjang pada ukuran yang kurang lebar memakai dua baris dengan penanda **Tata letak 2 baris**. Jika label atau nominal sendiri lebih lebar dari raster, struk menandai **Fallback - Native A Bold** secara eksplisit. Formulir **Test Print** memakai draft dan pengaturan lokal tetap memakai skema 1.

### Pengujian di Printer Kasir

1. Tutup Manna Print Helper 1.0.5.
2. Cocokkan SHA-256 ZIP, ekstrak paket 1.0.6, dan jalankan `Install.cmd`.
3. Buka **Manna Print Helper** dari Start.
4. Buka **Printer Settings**.
5. Pilih antrean **Printer Kasir** yang menuju iware J82BT.
6. Pilih **Native ESC/POS**.
7. Pilih **Font A — Standard**.
8. Pertahankan **Kalibrasi 80 mm** dan pilihan Auto Cutter yang sudah diuji.
9. Pilih **Grand Total — Font Size**.
10. Klik **Test Print**.
11. Periksa nama printer pada pratinjau, lalu klik **Kirim Uji Cetak** sekali.
12. Bandingkan A, B, C, dan D pada kertas dengan kecepatan dan density yang sama.

Catat varian yang paling mudah dibaca, ketajaman dan ketebalan garis huruf, proporsi angka, rata kanan, jarak label ke nominal, serta hierarki terhadap Subtotal dan Bayar. Sertakan foto atau scan seluruh struk. Ukur tinggi tinta angka dari varian A dan B–D dengan penggaris kecil atau scan 600 dpi yang menyertakan ukuran acuan. Periksa feed dan posisi potong setelah footer. Jika status pengiriman tidak jelas, periksa antrean dan kertas sebelum mengirim ulang secara eksplisit.

## Uji layout final 1.0.7

Owner memilih Font A Standard dan Option C setelah uji fisik 1.0.6. Renderer dokumen memakai Native Font A 1×1. Grand Total dan nama customer SPK berbagi raster 1-bit Roboto Mono Bold +3 pt. Pada profil 203 dpi, Option C setara **10,09 pt** atau **28,46 em dot**. Baris Grand Total Rp1.250.000 menghasilkan area tinta **27 dot** pada profil uji 576 dot.

| Bagian | Bentuk pada paket uji |
| --- | --- |
| Nota | Logo asli, nama toko satu kali, alamat, dan `WA: 0822 4729 9578` dengan rata tengah. Metadata rata kiri dengan titik dua sejajar dan tanggal `D MMM YYYY, HH:mm` dalam zona Asia/Makassar. |
| Tabel nota | Harga satuan dan jumlah normal. Subtotal bold pada baris yang sama. Additional Charges tetap memakai indentasi dan Total item mengikuti payload. |
| Grand Total | Label kiri dan nominal kanan. Profil sempit memakai dua baris Option C bila perlu. Native Bold menjadi fallback bila satu elemen pun tidak muat pada ukuran bitmap. |
| Work Order | Nama customer memakai raster kiri dan wrap menurut metrik font. Deadline, judul SPK, nama produk, jumlah, dan label Catatan bold. Ukuran, roll, finishing, deadline per item, dan catatan berasal dari payload produksi. |

### Bitmap dan feed

Komando raster membawa dimensi gambar aktual dalam mode 1×1. Setelah raster, Helper mengembalikan alignment kiri dan mengirim `ESC J` sebanyak 12 unit vertikal setelah logo atau 6 unit setelah raster teks. Ini menambah sela pendek setelah feed yang dilakukan oleh komando raster. Spasi baris kembali ke standar sebelum teks berikutnya. Pada 203 dpi, perkiraan sela tambahannya sekitar 1,5 mm dan 0,75 mm. Ukur sela tersebut pada J82BT saat uji fisik. [Referensi raster](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/gs_lv_0.html) · [Referensi feed](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/esc_cj.html)

### Pengujian dengan printer kasir

1. Tutup Helper 1.0.6. Cocokkan SHA-256 ZIP 1.0.7 lalu ekstrak dan jalankan `Install.cmd`.
2. Buka **Manna Print Helper** dari Start. Di **Printer Settings**, periksa antrean dan kalibrasi lokal yang terbawa dari versi lama.
3. Pilih **Native ESC/POS**, **Font A — Standard** dan **80 mm** pada antrean printer yang menuju J82BT. Pertahankan paper, density, speed, dan profil sebelumnya.
4. Pada **Jenis Uji Cetak**, pilih **Nota Penjualan — Layout Final**, periksa antrean melalui **Test Print**, lalu tekan **Kirim Uji Cetak** sekali.
5. Ulangi untuk **Nota Penjualan — Nominal Besar**, **Work Order — Layout Final**, dan **Work Order — Nama Panjang**. Semua contoh menggunakan data sintetis lokal.
6. Bandingkan Grand Total dengan hasil Option C. Periksa jarak logo, ketepatan titik dua, nominal besar, nama dan catatan panjang SPK, deadline, serta jumlah dan finishing pada kertas.
7. Periksa feed dan lakukan satu uji cutter eksplisit jika didukung. Foto atau scan hasilnya bersama pengaturan printer. Periksa antrean dan hasil cetak sebelum mengulang job yang statusnya tidak pasti.

Bentuk tinta Font A, sela raster, lebar aktual, cutter, dan kualitas nama multiline masih menunggu verifikasi fisik dokumen final. Pratinjau memakai raster aktual dan simulasi teks native. Helper uji menjaga Print transaksi memakai JasperReports dengan Windows Print Dialog. Browser Printing tetap tersedia, dan rilis berikutnya menunggu persetujuan Owner.

## Refinement Nota dan Bukti Pembayaran 1.0.8

Paket 1.0.8 mengikuti hasil uji fisik 1.0.7 pada iware J82BT. Nota dan bukti pembayaran memakai divider tipis seragam dan jarak putih antarproduk sesudah komponen biaya terakhir. Finishing, tanda +, dan detail biaya dimulai dari tepi kiri. Nominal biaya tetap rata kanan. Baris Total item dihilangkan pada tampilan cetak. Field itemTotal dan seluruh nominal tetap tersedia di proyeksi dokumen.

Grand Total mempertahankan Option C. Lunas dan Belum Lunas memakai raster kiri 1-bit melalui renderer Roboto Mono Bold +3 pt yang sama. Dibatalkan memakai teks native. JasperReports dan Browser Printing menampilkan hierarki yang setara dengan Roboto Mono.

| Sela tambahan | Target | Profil 203 dpi |
| --- | ---: | ---: |
| Logo ke nama toko | 2 mm | 16 dot |
| Antarproduk | 2 mm | 16 dot |
| Grand Total ke pembayaran | 1,5 mm | 12 dot |
| Blok status ke footer | 2 mm | 16 dot |
| Footer ke tagline | 1,5 mm | 12 dot |

Feed ESC/POS dihitung dari DPI profil. Setelah raster, encoder memulihkan alignment kiri dan jarak baris standar. Pada bukti DP, referensi historis tetap mengikuti status, kemudian sela 2 mm menuju footer. Feed akhir dan pengaturan Auto Cutter memakai jalur sebelumnya.

1. Tutup Helper 1.0.7, cocokkan SHA-256 paket 1.0.8, ekstrak ZIP, lalu jalankan Install.cmd.
2. Di Printer Settings, periksa antrean, kalibrasi, dan pengaturan cutter yang tersimpan. Gunakan Native ESC/POS, Font A Standard, dan thermal 80 mm.
3. Di Jenis Uji Cetak, pilih **Nota Penjualan — Layout Final**, lalu **Test Print** dan konfirmasi **Kirim Uji Cetak** sekali. Periksa dua produk, biaya tambahan, dan Grand Total Rp1.250.000.
4. Ulangi dengan **Nota Penjualan — Nominal Besar** dan **Bukti Pembayaran — DP / Belum Lunas**. Sampel DP menampilkan Bayar Rp500.000 dan Sisa saat transaksi Rp750.000.
5. Cocokkan sela, divider, penjajaran biaya, ketajaman status, panjang struk, dan hasil cutter pada kertas. Pertahankan speed dan density selama perbandingan.

Ketiga contoh menggunakan data sintetis. Tampilan digital memadukan raster aktual dengan simulasi teks Font A. Jarak, tebal tinta, dan hasil pemotongan memerlukan pemeriksaan pada cetakan fisik. Selama validasi ini cetak transaksi tetap melalui JasperReports atau Browser Printing.
