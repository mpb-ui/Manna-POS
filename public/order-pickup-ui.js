import { bindBackdropClose } from './dialog-dismiss.js';
import { itemQuantityLabel } from './item-workflow.js';
import { productionDetail } from './project-item.js';
import { PICKUP_NAME_MAX_LENGTH, normalizePickupName } from './order-pickup.js';

export function closePickupDialogs() {
  document.querySelectorAll('.pickup-unpaid-dialog[open], .pickup-dialog[open]').forEach(dialog => dialog.close());
}

function confirmUnpaidPickup(outstanding, rupiah, h) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'delete-confirm unpaid-confirm pickup-unpaid-dialog';
    dialog.setAttribute('aria-labelledby', 'pickup-unpaid-title');
    const balance = Number.isFinite(outstanding)
      ? `<p class="assist-payment-reminder">Masih ada sisa pembayaran <strong>${h(rupiah.format(outstanding))}</strong></p>` : '';
    dialog.innerHTML = `<div class="delete-confirm-body"><h3 id="pickup-unpaid-title">Pesanan belum lunas</h3>${balance}<p>Barang akan ditandai diambil. Sisa tagihan tetap tercatat. Lanjutkan?</p><div class="delete-confirm-actions"><button type="button" class="primary" data-confirm>Ya, Pesanan Diambil</button><button type="button" class="secondary" data-cancel autofocus>Cek Kembali</button></div></div>`;
    dialog.querySelector('[data-confirm]').onclick = () => dialog.close('confirm');
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'confirm');
    }, { once: true });
    document.body.append(dialog);
    bindBackdropClose(dialog);
    dialog.showModal();
  });
}

export function openPickupDialog({ order, item, source, api, escapeHtml: h, rupiah, toast, currentUser, onSaved }) {
  if (document.querySelector('.pickup-dialog[open]')) return;
  const userId = currentUser()?.id;
  const dialog = document.createElement('dialog');
  dialog.className = 'project-item-dialog pickup-dialog';
  dialog.setAttribute('aria-labelledby', 'pickup-title');
  const { item: detail } = productionDetail(order, item);
  const specs = [detail.variantSummary, ...detail.details].filter(Boolean);
  if (!specs.length && detail.specification) specs.push(detail.specification);
  dialog.innerHTML = `<form class="project-item-form">
    <header class="project-item-head"><h2 id="pickup-title">Pesanan Diambil</h2><button type="button" class="project-item-close" aria-label="Tutup pengambilan"><img src="/project-assets/close.svg" alt=""></button></header>
    <div class="project-item-body">
      <section class="project-item-card pickup-item-card">
        <p>${h(order.code)} · ${h(order.customerName)}</p><h3>${h(item.productName)}</h3>
        ${specs.map(spec => `<p>${h(spec)}</p>`).join('')}<strong>${h(itemQuantityLabel(item))}</strong>
      </section>
      <label class="project-item-note"><span>Nama Pengambil *</span><textarea name="pickedUpBy" rows="2" maxlength="${PICKUP_NAME_MAX_LENGTH}" placeholder="Masukkan nama pengambil..." aria-describedby="pickup-help" required autofocus></textarea><small id="pickup-help">Nama pengambil wajib diisi.</small></label>
      <p class="project-item-feedback" role="alert"></p>
    </div>
    <footer class="project-item-footer"><button type="button" class="secondary" data-cancel>Batal</button><button type="submit" class="primary" disabled>Konfirmasi Pengambilan</button></footer>
  </form>`;
  const form = dialog.querySelector('form');
  const name = form.elements.pickedUpBy;
  const submit = form.querySelector('[type=submit]');
  const dismiss = [...form.querySelectorAll('[type=button]')];
  const errorText = form.querySelector('[role=alert]');
  const live = () => dialog.open && currentUser()?.id === userId;
  let saving = false;
  const syncControls = () => {
    submit.disabled = saving || !normalizePickupName(name.value);
    submit.textContent = saving ? 'Menyimpan…' : 'Konfirmasi Pengambilan';
    name.readOnly = saving;
    dismiss.forEach(button => { button.disabled = saving; });
  };
  for (const button of dismiss) button.onclick = () => { if (!saving) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  bindBackdropClose(dialog, { canClose: () => !saving });
  name.oninput = () => { errorText.textContent = ''; syncControls(); };
  form.onsubmit = async event => {
    event.preventDefault();
    const pickedUpBy = normalizePickupName(name.value);
    if (saving || !pickedUpBy || !live()) return;
    saving = true;
    errorText.textContent = '';
    syncControls();
    const save = confirmUnpaid => api(`/api/orders/${encodeURIComponent(order.id)}/items/${encodeURIComponent(item.itemId)}/pickup`, {
      method: 'POST', body: JSON.stringify({ source, pickedUpBy, expectedStatusEnteredAt: item.statusEnteredAt ?? null, confirmUnpaid })
    });
    let updated;
    try {
      try { updated = await save(false); }
      catch (error) {
        if (error.code !== 'UNPAID_PICKUP_CONFIRMATION') throw error;
        if (!live() || !await confirmUnpaidPickup(error.outstanding, rupiah, h) || !live()) return;
        updated = await save(true);
      }
    } catch (error) {
      if (live()) { errorText.textContent = error.message; toast(error.message, 'error'); }
      return;
    } finally {
      saving = false;
      syncControls();
    }
    if (!live()) return;
    dialog.close();
    onSaved(updated);
    toast('Pesanan berhasil ditandai diambil.');
  };
  document.body.append(dialog);
  dialog.showModal();
}
