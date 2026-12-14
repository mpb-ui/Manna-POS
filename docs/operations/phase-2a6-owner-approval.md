# Keputusan Owner · 14 Desember 2026

**NO-GO**. Profil dan anggaran pengujian sudah disetujui. Agregat produksi sudah diperoleh. Tidak perlu mengirim ulang data atau PIN.

1. Owner membuka [pengaturan UAT](https://dashboard.render.com/web/srv-dcfflj0473hc73ah19c0/env), memasukkan APP_PIN untuk admin dan mendampingi tim menjalankan [checklist perangkat](manna-pos-device-acceptance.md). Simpan PIN di kanal rahasia.
2. Jika memakai endpoint eksternal untuk salinan PITR, konfirmasi perubahan jaringan sementara hanya pada salinan. Alternatifnya administrator penyedia dapat memberikan CA tepercaya dan nama host yang cocok. Tidak ada perubahan ACL produksi. Konfirmasi penghapusan permanen resource simulasi setelah bukti disimpan.
3. Sediakan akses melalui administrator ke runner Linux terisolasi dan tempat penyimpanan rahasia yang disetujui bila belum tersedia. Penjaga kunci perlu membuktikan pemulihan versi lama dan baru. Jangan mengirim rahasia lewat PR atau chat.
4. Setelah semua pemeriksaan wajib lulus, tinjau biaya final, RPO/RTO dan jadwal. Berikan keputusan eksekusi terpisah untuk perubahan infrastruktur, Auto Deploy, integrasi, deployment dan migrasi. Buka akses publik hanya sesudah pemeriksaan privat disetujui.

[Laporan dan bukti](../performance/phase-2a6-owner.md) · [Runbook](production-cutover-runbook.md)
