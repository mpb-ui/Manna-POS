# Manna POS physical acceptance

**Pending Owner-assisted testing.** Run on authorized synthetic staging. Record tester, time WITA, staging URL, candidate commit, Windows/browser revision, scanner and input mode, printer/driver and Print Helper version. Attach only synthetic invoice identifiers or print samples. Record each cashier station separately.

| # | Test | Expected result | Actual result, evidence and Pass/Fail |
| --- | --- | --- | --- |
| 1 | Login as cashier, open POS, select product, change quantity, finishing and variant | Preview and committed checkout agree | |
| 2 | USB barcode scan, repeat scan and invalid barcode | Correct item appears automatically, repeat increments, invalid code adds nothing | |
| 3 | Test Tunai and QRIS, DP and completion on separate synthetic orders | Totals, change, outstanding amounts and receipts agree | |
| 4 | iWare J82BT over USB, 80 mm thermal, native ESC/POS font A/B and Auto Cutter | Alignment, legibility, barcode reading and cutter operate correctly | |
| 5 | Print Nota, Tanda Terima and Work Order/SPK via installed Manna Print Helper | Correct business contents and layout. SPK excludes sales totals. | |
| 6 | Reprint historical invoice and attempt duplicate print | Original ID and totals. No additional invoice or payment. | |
| 7 | Try JasperReports and browser fallback and disconnect/reconnect printer | Failure visible, retry prints existing document, correct fallback contents | |
| 8 | Warehouse repeated Stock Scan and invalid barcode | Intended quantities and movement ledger agree after commit | |
| 9 | Reopen existing cashier tab during synthetic maintenance, try checkout | Public API denies without recording the transaction | |

**Owner confirmation** ____________________  **Date WITA** ____________________  **Open findings** ____________________
