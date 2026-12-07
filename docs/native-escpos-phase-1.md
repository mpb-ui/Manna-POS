# Native ESC/POS Phase 1

Windows x64 test package for the cashier's iware J82BT. Start with 80 mm paper.

## Audit

The baseline is `main` at `38a4046`. Its Java Helper is 1.0.4. GitHub Releases and the production download endpoint still advertise 1.0.2. The 1.0.5 package is a GitHub Actions test artifact.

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

The encoder selects native fonts with `ESC M`, bold with `ESC E`, and height or width with `GS !`. It resets style after each block. It strips control input, encodes printable single-byte text using PC437 or PC850, and checks alignment against encoded cell capacity. Unsupported multiplication signs use `x`, Unicode minus uses `-`, and unsupported text without a safe replacement stops encoding before submission. The actual Manna logo is the one raster element, converted to 1-bit monochrome on white at a size that fits the profile. The test uses centered `GS v 0`, then restores left alignment. The cutter option adds a partial-cut command `GS V 1` after a six-line feed. It defaults off. [ESC/POS commands](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/commands.html)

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

## Phase 2 setelah persetujuan Owner

1. Bekukan profil J82BT yang sudah diuji. Pilih font dan spacing dari hasil kertas, termasuk cara membedakan body, Grand Total dan status pembayaran.
2. Tambahkan renderer nota dan Work Order yang mengonsumsi proyeksi server yang sama. Pertahankan tabel hybrid, additional charges Option B, total item kondisional, label pembayaran dan subjudul SPK. Jalankan validasi encoding dan layout sebelum membuat job RAW.
3. Uji snapshot DP, pelunasan, transaksi batal, Deposit, QRIS, Transfer, Tunai, pajak dan diskon terhadap Browser dan JasperReports. Verifikasi detail produksi, deadline dan catatan panjang pada SPK.
4. Setelah uji fisik dokumen dan approval, izinkan Print menggunakan engine lokal yang dipilih. Pertahankan dialog JasperReports, Browser Printing, kompatibilitas Helper lama dan pengiriman eksplisit per klik.
