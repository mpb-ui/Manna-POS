import { bindDisplayOrderDrag } from './display-order-drag.js';
import {
  duplicateProductIds, manualProductOrderCategories, productDisplayGroups, productDisplayOrderKey,
  PRODUCT_ORDER_PAPER_TABS, sortProductsByDisplayOrder
} from './product-display-order.js';

export function openProductDisplayOrder({
  products, catalogOptions, order, selectedCategoryId, dialog, showDialog, saveOrder, renderCards, escapeHtml: escape, money, toast
}) {
  const categories = manualProductOrderCategories(catalogOptions);
  if (!categories.length) return toast('Belum ada kategori yang memakai kartu produk.', 'error');

  const groups = productDisplayGroups(products, catalogOptions, categories);
  const original = new Map([...groups].map(([key, rows]) => [key, sortProductsByDisplayOrder(rows, order[key])]));
  const drafts = new Map();
  const duplicateIds = duplicateProductIds(products);
  let category = categories.find(item => item.id === selectedCategoryId) || categories[0];
  let saving = false;
  const categoryOptions = categories.map(({ id, label }) => `<option value="${escape(id)}">${escape(label)}</option>`).join('');
  const paperOptions = PRODUCT_ORDER_PAPER_TABS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
  const detail = showDialog('Atur Urutan POS', `
    <form id="product-order-form" class="master-form">
      <div class="product-order-filters">
        <label class="field"><span>Kategori produk</span><select data-product-order-category>${categoryOptions}</select></label>
        <label class="field" data-product-order-paper hidden><span>Sub-tab Produk Kertas</span><select data-product-order-tab>${paperOptions}</select></label>
        <span class="finishing-order-count" data-product-order-count></span>
      </div>
      <div class="finishing-order-layout">
        <div>
          <p class="finishing-order-help">Seret pegangan atau gunakan tombol naik dan turun.</p>
          <p class="form-error" data-product-order-duplicate role="alert" hidden>Kategori atau tab ini memiliki ID produk duplikat. Periksa ID dan SKU sebelum menyimpan urutan.</p>
          <ol class="finishing-order-rows" aria-label="Urutan produk"></ol>
        </div>
        <section class="finishing-order-preview product-order-preview" aria-label="Pratinjau POS">
          <div class="finishing-order-preview-heading"><h3>Pratinjau POS</h3><span class="finishing-order-count" data-product-order-preview-count></span></div>
          <div class="product-grid" data-product-order-preview></div>
        </section>
      </div>
      <p class="visually-hidden" role="status" data-product-order-status></p>
      <p class="form-error" role="alert" data-product-order-error hidden></p>
      <div class="form-footer">
        <button type="button" class="secondary" data-product-order-cancel>Batal</button>
        <button type="submit" class="primary">Simpan Urutan</button>
      </div>
    </form>`);
  const form = detail.querySelector('#product-order-form');
  const categoryInput = form.querySelector('[data-product-order-category]');
  const tabInput = form.querySelector('[data-product-order-tab]');
  const list = form.querySelector('.finishing-order-rows');
  const preview = form.querySelector('[data-product-order-preview]');
  const status = form.querySelector('[data-product-order-status]');
  const error = form.querySelector('[data-product-order-error]');
  const save = form.querySelector('[type=submit]');
  const cancel = form.querySelector('[data-product-order-cancel]');
  categoryInput.value = category.id;
  let key = currentKey();

  function currentKey() {
    return productDisplayOrderKey(category.id, category.mode === 'paper-tabs' ? tabInput.value : null);
  }
  const rowsForCurrentGroup = () => drafts.get(key) || original.get(key);
  const ambiguous = () => rowsForCurrentGroup().some(product => duplicateIds.has(product.id));
  const editable = () => !saving && !ambiguous();

  function draw() {
    const rows = rowsForCurrentGroup();
    const active = rows.filter(product => product.active !== false);
    const locked = !editable();
    form.querySelector('[data-product-order-paper]').hidden = category.mode !== 'paper-tabs';
    form.querySelector('[data-product-order-duplicate]').hidden = !ambiguous();
    form.querySelector('[data-product-order-count]').textContent = `${rows.length.toLocaleString('id-ID')} produk`;
    form.querySelector('[data-product-order-preview-count]').textContent = `${active.length.toLocaleString('id-ID')} aktif`;
    list.innerHTML = rows.map((product, index) => {
      const id = escape(product.id), name = escape(product.name);
      const notes = [product.active === false ? 'Nonaktif' : '', duplicateIds.has(product.id) ? `${escape(product.sku)} · ID duplikat` : ''].filter(Boolean);
      return `<li data-product-order-id="${id}">
        <span class="finishing-order-grip" draggable="${!locked}" data-product-order-grip aria-hidden="true">⠿</span>
        <span class="finishing-order-position">${index + 1}</span>
        <span class="finishing-order-name"><strong>${name}</strong>${notes.length ? `<small>${notes.join(' · ')}</small>` : ''}</span>
        <span class="finishing-order-price">${money(product.price)}</span>
        <div class="finishing-order-move">
          <button type="button" class="secondary" data-product-order-move="-1" aria-label="Naikkan ${name}" ${locked || !index ? 'disabled' : ''}>↑</button>
          <button type="button" class="secondary" data-product-order-move="1" aria-label="Turunkan ${name}" ${locked || index === rows.length - 1 ? 'disabled' : ''}>↓</button>
        </div>
      </li>`;
    }).join('') || '<li class="empty-inline">Belum ada produk pada pilihan ini.</li>';
    preview.innerHTML = active.length ? renderCards(active) : '<p class="empty-inline">Belum ada produk aktif untuk ditampilkan.</p>';
    save.disabled = saving || !drafts.size;
    categoryInput.disabled = tabInput.disabled = cancel.disabled = saving;
  }

  function move(id, index, direction) {
    if (!editable()) return;
    const rows = rowsForCurrentGroup();
    const from = rows.findIndex(product => product.id === id);
    if (from < 0 || from === index || index < 0 || index >= rows.length) return;
    const next = [...rows];
    const [product] = next.splice(from, 1);
    next.splice(index, 0, product);
    if (next.every((row, position) => row === original.get(key)[position])) drafts.delete(key);
    else drafts.set(key, next);
    draw();
    status.textContent = `${product.name} dipindahkan ke urutan ${index + 1}.`;
    if (direction) {
      const row = list.children[index];
      const button = row.querySelector(`[data-product-order-move="${direction}"]:enabled`) || row.querySelector('button:enabled');
      button?.focus();
    }
  }

  const resetDrag = bindDisplayOrderDrag(list, {
    rowSelector: '[data-product-order-id]', gripSelector: '[data-product-order-grip]',
    idFor: row => row.dataset.productOrderId, enabled: editable, touch: true,
    onDrop: (id, targetId, after) => {
      const rows = rowsForCurrentGroup();
      const from = rows.findIndex(product => product.id === id);
      const target = rows.findIndex(product => product.id === targetId) + Number(after);
      move(id, target - Number(from < target));
    }
  });
  function switchGroup() {
    resetDrag();
    key = currentKey();
    draw();
    list.scrollTop = preview.scrollTop = 0;
  }
  categoryInput.onchange = () => {
    category = categories.find(item => item.id === categoryInput.value);
    switchGroup();
  };
  tabInput.onchange = switchGroup;
  list.onclick = event => {
    const button = event.target.closest('[data-product-order-move]');
    if (!button) return;
    const id = button.closest('[data-product-order-id]').dataset.productOrderId;
    const direction = Number(button.dataset.productOrderMove);
    const index = rowsForCurrentGroup().findIndex(product => product.id === id);
    move(id, index + direction, direction);
  };
  cancel.onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    saving = true;
    error.hidden = true;
    draw();
    try {
      await saveOrder(Object.fromEntries([...drafts].map(([group, rows]) => [group, rows.map(product => product.id)])));
      if (form.isConnected && dialog.open) dialog.close();
      toast('Urutan produk berhasil disimpan.');
    } catch (cause) {
      error.textContent = cause.status === 409
        ? 'Urutan atau daftar produk sudah berubah. Tutup dialog dan perbarui data sebelum menyimpan.'
        : cause.message;
      error.hidden = false;
      saving = false;
      draw();
    }
  };
  draw();
}
