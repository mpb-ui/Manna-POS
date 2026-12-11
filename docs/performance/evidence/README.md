# Bukti benchmark Phase 0

- **baseline-results.json.gz** menyimpan statistik, jumlah sampel, error, dan metadata tiap run terpilih dari staging sintetis. Angka 1K/10K dapat dibandingkan dengan menjalankan kembali skenario yang sama. Hasil awal yang dipakai untuk debugging harness tidak disertakan.
- **initial-pos-trace.json.gz** berisi timeline Chromium awal dari cold context hingga POS siap pada loopback.
- **cashier-trace.json.gz** berisi timeline interaksi tambah/hapus item dan perpindahan POS/Project Management pada loopback.

Buka trace setelah dekompresi JSON melalui Chrome DevTools Performance atau pembaca trace yang mendukung format Chrome. Tiap event hanya menyimpan nama, kategori, ID process/thread, dan durasi. URL request, argument trace, payload, token, dan data pelanggan tidak disertakan. Fixture pada bukti ini sintetis.
