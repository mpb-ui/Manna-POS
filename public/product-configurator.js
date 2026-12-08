const configurationBadge = number => `<span class="config-step" aria-hidden="true">${number}</span>`;

export function configurationSections() {
  let number = 0;
  return {
    section(title, content, { className = '' } = {}) {
      if (!content) return '';
      return `<section class="config-section ${className}"><div class="config-section-heading"><h3>${configurationBadge(++number)}<span>${title}</span></h3></div><div class="config-section-content">${content}</div></section>`;
    },
    design(content) {
      return content ? `<div class="config-design">${configurationBadge(++number)}${content}</div>` : '';
    }
  };
}

export function productInformationHtml(product, escapeHtml) {
  const note = String(product.note ?? "");
  if (!note.trim()) return "";
  return `<aside class="config-product-information" aria-labelledby="config-product-information-title">
    <h3 id="config-product-information-title" class="config-product-information-title">Informasi Produk</h3>
    <p class="config-product-information-content">${escapeHtml(note)}</p>
  </aside>`;
}

export const usesStickyQuantityFooter = product => !product.dtfShirt;
export const configurationNotes = () => '<label class="config-production-note"><textarea id="production-note" rows="1" aria-label="Catatan produksi (opsional)" placeholder="Catatan produksi (opsional)"></textarea></label>';
export const configurationActions = (quantity = '') => `<div class="item-action-bar${quantity ? ' sticky-quantity-footer' : ''}">${quantity}
  <div class="price-preview"><div><p id="formula-text">—</p><strong id="item-price">Rp0</strong></div></div>
  <button id="add-item" class="primary" type="button">+ Tambah ke Pesanan</button></div>`;

export function bindConfigurationNotes(scope) {
  const input = scope.querySelector('.config-production-note textarea');
  if (!input) return;
  const resize = () => { input.style.height = '0px'; input.style.height = `${Math.max(40, input.scrollHeight + 2)}px`; };
  input.addEventListener('input', resize);
  let width = -1;
  const observer = new ResizeObserver(([entry]) => {
    if (!input.isConnected) return observer.disconnect();
    if (entry.contentRect.width !== width) { width = entry.contentRect.width; resize(); }
  });
  observer.observe(input.parentElement);
  resize();
  return () => observer.disconnect();
}
