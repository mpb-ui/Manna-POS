# Manna POS physical smoke tests

**Pending Owner-assisted testing.** Use one designated Windows cashier PC, scanner, iWare J82BT 80 mm printer and installed Manna Print Helper on authorized synthetic staging. Record operator, time WITA, candidate and Helper versions. Save only synthetic invoice references and print samples.

| Check | Expected evidence | Result |
| --- | --- | --- |
| Barcode POS and checkout | Scan one valid item twice and scan an invalid code. Correct item and quantity on the paid synthetic Nota. | |
| Stock Scan | Scan a stocked item twice as a warehouse user. Delta and movement log match the chosen operation. | |
| Native ESC/POS | Print Nota and Tanda Terima via Helper. Verify invoice and receipt totals, legibility, barcode and cutter on J82BT. | |
| SPK and fallback | Print SPK via Helper and reprint one existing document with the supported JasperReports or browser fallback. Verify SPK has no sales totals and reprint creates no transaction. | |
| Printer recovery | Disconnect and reconnect. Retry the existing print job and confirm a clear error and successful retry. | |

**Owner acceptance** ____________________  **Date WITA** ____________________  **Blocking findings** ____________________
