import { wholesalePriceRows } from './wholesale-prices.js';

const count = value => Number(value).toLocaleString('id-ID');

export function updateDtfWholesalePrices(scope, product, line, { escapeHtml:e, money }) {
  const pack = product.dtfPackages.find(item => item.id === line.dtfPackageId);
  const panel = scope.querySelector('[data-dtf-order-pricing]');
  scope.querySelector('[data-dtf-selected-price]').textContent = money(line.unitPrice);

  for (const chip of scope.querySelectorAll('[data-dtf-package-price]')) {
    const option = product.dtfPackages.find(item => item.id === chip.dataset.dtfPackagePrice);
    chip.textContent = money(option.id === pack.id ? line.unitPrice : option.price);
  }

  const tiers = (product.dtfWholesaleTiers || []).flatMap(({ min,max,prices }) => {
    const price = prices?.[pack.id];
    return price == null ? [] : [{ min,max,price }];
  });
  const rows = wholesalePriceRows(tiers, pack.price);
  const nextTier = rows.find(row => !row.retail && row.min > line.packageQuantity);
  const existingQuantity = line.packageQuantity - line.quantity;
  const wholesale = tiers.length ? `<div class="wholesale-prices dtf-wholesale-prices">
    <h4>Harga Grosir</h4>
    <p class="wholesale-quantity-note">${line.wholesaleTier ? '<strong>Harga grosir aktif.</strong> ' : ''}Total ${count(line.packageQuantity)} kaos dalam paket ${e(pack.label)}. Boleh campur warna dan ukuran.</p>
    ${existingQuantity ? `<dl class="dtf-price-breakdown dtf-package-quantities">
      <div><dt>Jumlah kaos saat ini</dt><dd>${count(line.quantity)} pcs</dd></div>
      <div><dt>Sudah ada di pesanan</dt><dd>${count(existingQuantity)} pcs</dd></div>
    </dl>` : ''}
    <table aria-label="Harga grosir ${e(pack.label)}"><thead><tr><th scope="col">Jumlah paket</th><th scope="col">Harga paket / pcs</th></tr></thead>
      <tbody>${rows.map(row => {
        const active = line.packageQuantity >= row.min && (row.max == null || line.packageQuantity <= row.max);
        const range = row.max == null ? `${count(row.min)}+` : row.min === row.max ? count(row.min) : `${count(row.min)}–${count(row.max)}`;
        return `<tr${active ? ' class="wholesale-active" aria-current="true"' : ''}>
          <td>${range} pcs${row.retail ? '<small>Harga normal</small>' : ''}</td>
          <td>${money(row.price)}${active ? '<small class="wholesale-active-label">Berlaku</small>' : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>
    ${nextTier ? `<p class="wholesale-quantity-note dtf-next-tier">Tambah ${count(nextTier.min - line.packageQuantity)} pcs untuk mendapatkan harga ${money(nextTier.price)}/pcs.</p>` : ''}
  </div>` : '';
  const breakdown = line.sizeCharges.length ? `<dl class="dtf-price-breakdown dtf-size-breakdown">
    <div><dt>Harga paket <small>${count(line.quantity)} × ${money(line.unitPrice)}</small></dt><dd>${money(line.quantity * line.unitPrice)}</dd></div>
    ${line.sizeCharges.map(({ size,quantity,surcharge })=>`<div><dt>Tambahan ${e(size)} <small>${count(quantity)} × ${money(surcharge)}</small></dt><dd>${money(quantity * surcharge)}</dd></div>`).join('')}
  </dl>` : '';
  panel.innerHTML = wholesale + breakdown;
  panel.hidden = !wholesale && !breakdown;
}
