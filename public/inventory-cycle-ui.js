import { ACTUAL_STOCK_SETUP, inventoryNotice, TESTING_STOCK_BALANCE } from './inventory-cycle.js';
import { scanQuantityStep, stockAmount, stockNumber } from './stock-scan-rules.js';

const base = '/api/stock/inventory-cycle';
const actions = {
  NORMAL: ['activate', 'Aktifkan Inventory Testing Mode', 'Aktifkan Testing Mode'],
  TESTING: ['reset', 'Finalisasi Stok Testing', 'Reset Stok Testing'],
  [ACTUAL_STOCK_SETUP]: ['live', 'Aktifkan Stok Operasional', 'Aktifkan Stok Operasional']
};

export function inventoryCycleHtml(cycle, isOwner, date, h) {
  const status = cycle?.status || 'NORMAL';
  if (!isOwner && !inventoryNotice(status)) return '';
  const action = actions[status];
  const progress = cycle?.progress;
  return `<section class="panel inventory-cycle" aria-label="Pengaturan persediaan">
    <div><h2>${status === ACTUAL_STOCK_SETUP ? 'Saldo Awal Operasional' : 'Inventory Testing Mode'}</h2>
      <p>${status === 'LIVE' ? `Stok operasional aktif sejak ${h(date(cycle.liveAt))} WITA.` : h(inventoryNotice(status) || `Nonaktif · Saldo testing ${stockNumber(TESTING_STOCK_BALANCE)} per SKU fisik.`)}</p>
      ${status === 'TESTING' ? `<p>Mulai ${h(date(cycle.startedAt))} WITA · ${cycle.skuCount} SKU saat aktivasi · Rencana 30 hari sampai ${h(date(cycle.plannedEndAt))} WITA.</p>` : ''}
      ${progress ? `<p><strong>${progress.counted} dari ${progress.total} SKU sudah dihitung</strong> · ${progress.total - progress.counted} belum dihitung</p>
        <progress aria-label="Progres saldo awal" value="${progress.counted}" max="${progress.total}"></progress>` : ''}
    </div>
    ${isOwner && action ? `<button type="button" class="${status === 'TESTING' ? 'secondary' : 'primary'}" data-inventory-transition>${action[1]}</button>` : ''}
  </section>`;
}

export function bindInventoryCycle(c, bindSave, refreshSavedStock) {
  const h = c.escapeHtml;
  const owner = () => c.state.currentUser?.role === 'OWNER' && c.state.view === 'stock';
  const transition = c.root.querySelector('[data-inventory-transition]');
  if (transition) transition.onclick = async () => {
    if (!owner() || c.dialog.open || transition.disabled) return;
    transition.disabled = true;
    const [action, title, submitLabel] = actions[c.state.inventoryCycle?.status || 'NORMAL'];
    try {
      const preview = await c.api(`${base}/preview/${action}`);
      if (!owner() || !transition.isConnected || c.dialog.open) return;
      const { totals, orders, pendingScans, excluded, blockers, sample } = preview;
      const target = action === 'activate' ? 'Tetapkan saldo fisik setiap SKU ke 100.000 sesuai satuannya.'
        : action === 'reset' ? 'Tetapkan saldo fisik ke 0 dan jeda mutasi biasa hingga penghitungan selesai.'
        : 'Selesaikan penghitungan awal dan buka kembali mutasi stok biasa.';
      const detail = c.showMasterDialog(title, `<form id="inventory-cycle-form" class="master-form" data-compact-master-form>
        <p>${target} Harga, harga grosir, HPP, Master Data, barcode, pesanan, pembayaran, dan riwayat akan dipertahankan.</p>
        <dl class="inventory-preview-totals"><div><dt>SKU fisik</dt><dd>${totals.total}</dd></div><div><dt>Per Roll</dt><dd>${totals.roll}</dd></div>
          <div><dt>Per Satuan</dt><dd>${totals.unit}</dd></div><div><dt>Barang dagangan</dt><dd>${totals.retail}</dd></div></dl>
        <p class="product-note">Backup ${preview.durableBackup ? 'PostgreSQL akan dibuat dan diverifikasi saat konfirmasi.' : 'diverifikasi dalam memori pada lingkungan uji.'}</p>
        ${preview.cycle.startedAt ? `<p>Testing mulai ${h(c.dateFormat.format(new Date(preview.cycle.startedAt)))} WITA.</p>` : ''}
        ${action !== 'live' ? `<details ${action === 'activate' && !blockers.length ? 'open' : ''}><summary>Contoh perubahan saldo</summary><div class="inventory-preview-rows">
          ${sample.map(row => `<div><span>${h(row.name)} <small>${h(row.sku)}</small></span><strong>${h(stockNumber(row.before))} → ${h(stockAmount(row.after, row.unit))}</strong></div>`).join('')}
        </div></details>` : ''}
        <details ${action !== 'activate' ? 'open' : ''}><summary>Pemeriksaan pesanan dan Stock Scan</summary>
          <p>${orders.open} pesanan terbuka · ${orders.printing} cetak · ${orders.finishing} finishing</p>
          <p>${orders.committed} item sudah memotong stok · ${orders.uncommitted} belum (${orders.paidUncommitted} sudah konfirmasi pembayaran)</p>
          <p>${orders.reservations} SKU reservasi DTF · ${orders.returns} retur dalam periode · ${pendingScans.length} draft Stock Scan</p>
          ${pendingScans.map(draft => `<p>${h(draft.actorName)} · ${h(c.dateFormat.format(new Date(draft.createdAt)))} WITA</p>`).join('')}
        </details>
        ${excluded.length ? `<details><summary>${excluded.length} saldo roll lama dikecualikan</summary><p>Saldo di bawah ini masih tercatat sebagai saldo historis sebelum pencatatan roll fisik.</p><ul>
          ${excluded.map(row => `<li>${h(row.name)} · ${h(row.sku)} · ${h(stockAmount(row.balance, row.unit))}</li>`).join('')}</ul></details>` : ''}
        ${blockers.length ? `<div class="inventory-blockers" role="alert"><strong>Perlu diselesaikan</strong><ul>${blockers.map(message => `<li>${h(message)}</li>`).join('')}</ul></div>` : `
          ${action === 'reset' ? '<label class="field"><span>Ketik RESET STOK SAJA</span><input name="phrase" required pattern="RESET STOK SAJA" autocomplete="off"></label>' : ''}
          <label class="field"><span>PIN Owner</span><input type="password" name="pin" autocomplete="current-password" inputmode="numeric" required maxlength="128"></label>`}
        <p class="stock-form-error" data-stock-form-error hidden></p>
        <div class="form-footer sticky-form-footer"><button type="button" class="secondary" data-close-stock>Batalkan</button>
          <button type="submit" class="primary" ${blockers.length ? 'disabled' : ''}>${submitLabel}</button></div></form>`, 'Stok Bahan');
      const form = detail.querySelector('form');
      const requestId = crypto.randomUUID();
      bindSave(form, async values => {
        try {
          await c.api(`${base}/transition/${action}`, { method: 'POST', body: JSON.stringify({ ...values, requestId, revision: preview.revision }) });
          return refreshSavedStock(action === 'reset' ? 'Stok testing difinalisasi. Saldo aktual siap dihitung.' : `${title} berhasil.`);
        } finally { if (form.elements.pin) form.elements.pin.value = ''; }
      });
    } catch (error) { if (owner() && transition.isConnected) c.toast(error.message, 'error'); }
    finally { transition.disabled = false; }
  };

  return async (key, button) => {
    const path = `${base}/opening/${encodeURIComponent(key)}`;
    const current = await c.api(path);
    if (!owner() || !button.isConnected || c.dialog.open) return;
    const detail = c.showMasterDialog(current.counted ? 'Koreksi Saldo Awal Operasional' : 'Tetapkan Saldo Awal Operasional', `
      <form class="master-form" data-compact-master-form><p><strong>${h(current.name)}</strong> · ${h(current.sku)}</p>
        <p>Saldo tercatat ${h(stockAmount(current.balance, current.unit))}</p>
        <label class="field"><span>Hasil hitung fisik (${h(current.unit)})</span><input type="number" name="quantity" min="0" step="${scanQuantityStep(current)}" required></label>
        ${current.counted ? '<label class="field"><span>Alasan koreksi</span><input name="reason" required maxlength="250"></label>' : ''}
        <p class="stock-form-error" data-stock-form-error hidden></p>
        <div class="form-footer sticky-form-footer"><button type="button" class="secondary" data-close-stock>Batalkan</button>
          <button type="submit" class="primary">Simpan Saldo</button></div></form>`, 'Stok Bahan');
    const requestId = crypto.randomUUID();
    bindSave(detail.querySelector('form'), async ({ quantity, reason }) => {
      await c.api(path, { method: 'POST', body: JSON.stringify({ requestId, version: current.version, quantity: Number(quantity), correction: current.counted, reason }) });
      return refreshSavedStock(current.counted ? 'Koreksi saldo awal berhasil dicatat.' : 'Saldo awal operasional tercatat.', key);
    }, `stock:opening:${key}`);
  };
}
