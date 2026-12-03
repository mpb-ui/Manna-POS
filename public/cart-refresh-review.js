import { bindBackdropClose } from './dialog-dismiss.js';

export function cartReviewImpact(cart, quote) {
  return quote.items.flatMap((item, index) => {
    const previous = cart[index];
    if (item.subtotal === previous.previewTotal && item.unitPrice === previous.unitPrice &&
        (!previous.reviewKey || previous.reviewKey === item.reviewKey)) return [];
    return [{ previous, item }];
  });
}

export function confirmPriceRefresh({ cart, changes, quote, money, escapeHtml: h, totalFor, apply }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'project-item-dialog cart-refresh-dialog';
  dialog.setAttribute('aria-labelledby', 'cart-refresh-title');
  const before = totalFor(cart.reduce((total, item) => total + item.previewTotal, 0));
  const after = totalFor(quote.total);
  const difference = after - before;
  const signed = difference > 0 ? `+${money(difference)}` : money(difference);
  dialog.innerHTML = `<header class="project-item-head"><h2 id="cart-refresh-title">Perubahan Harga Produk</h2></header>
    <div class="project-item-body">
      ${changes.map(({ previous, item }) => {
        const variants = [item.sizeVariantLabel, item.materialVariantLabel, item.subVariantLabel,
          ...(item.choices || []).map(choice => choice.optionLabel)].filter(Boolean);
        return `<section class="project-item-card"><h3>${h(item.productName)}</h3>
          <p>${h(variants.join(' · '))}${variants.length ? ' · ' : ''}${h(item.displaySize || previous.quantity)}</p>
          <dl><div><dt>Harga satuan</dt><dd>${h(money(previous.unitPrice))} → ${h(money(item.unitPrice))}</dd></div>
          <div><dt>Subtotal</dt><dd>${h(money(previous.previewTotal))} → ${h(money(item.subtotal))}</dd></div></dl>
          ${previous.previewTotal === item.subtotal ? '<p>Konfigurasi produksi produk ini telah diperbarui.</p>' : ''}</section>`;
      }).join('')}
      <dl class="cart-refresh-totals"><div><dt>Total sebelumnya</dt><dd>${h(money(before))}</dd></div>
      <div><dt>Total terbaru</dt><dd>${h(money(after))}</dd></div>
      <div><dt>Selisih</dt><dd>${h(signed)}</dd></div></dl>
    </div>
    <footer class="project-item-footer"><button type="button" class="secondary" data-later autofocus>Nanti</button>
    <button type="button" class="primary" data-apply-price>Perbarui Harga</button></footer>`;
  dialog.querySelector('[data-later]').onclick = () => dialog.close();
  dialog.querySelector('[data-apply-price]').onclick = () => { dialog.close(); apply(); };
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  bindBackdropClose(dialog);
  dialog.showModal();
}

export function confirmAppUpdate(confirm) {
  const dialog = document.createElement('dialog');
  dialog.className = 'delete-confirm';
  dialog.setAttribute('aria-labelledby', 'app-update-title');
  dialog.innerHTML = `<div class="delete-confirm-body"><h3 id="app-update-title">Perbarui Manna POS?</h3>
    <p>Ringkasan Pesanan atau formulir yang belum disimpan akan hilang jika aplikasi dimuat ulang.</p>
    <div class="delete-confirm-actions"><button type="button" class="secondary" data-later autofocus>Nanti</button>
    <button type="button" class="primary" data-apply-update>Perbarui Aplikasi</button></div></div>`;
  dialog.querySelector('[data-later]').onclick = () => dialog.close();
  dialog.querySelector('[data-apply-update]').onclick = () => { dialog.close(); confirm(); };
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  bindBackdropClose(dialog);
  dialog.showModal();
}

export function refreshPreservingView(root, paint) {
  const search = root.querySelector('#product-search');
  const openSearch = search?.getAttribute('aria-expanded') === 'true';
  const searchText = search?.value;
  const active = document.activeElement;
  const focusedId = root.contains(active) ? active.id : '';
  const x = window.scrollX, y = window.scrollY;
  const selectors = ['.sticky-summary>.panel-body', '.pos-workspace', '#pos-category-list', '.stock-table-wrap', '.history-content', '.master-table-wrap'];
  const scroll = selectors.map(selector => {
    const node = root.querySelector(selector);
    return [node?.scrollLeft || 0, node?.scrollTop || 0];
  });
  paint();
  const nextSearch = root.querySelector('#product-search');
  if (nextSearch && searchText) {
    nextSearch.value = searchText;
    if (openSearch) nextSearch.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
  selectors.forEach((selector, index) => root.querySelector(selector)?.scrollTo(...scroll[index]));
  window.scrollTo(x, y);
}
