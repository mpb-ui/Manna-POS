import { exclusiveFinishingType, groupFinishingDisplay, groupFinishingTypes } from './finishing-types.js';
import { activeFinishing } from './finishing-availability.js';
import { calculateFinishingQuantity, finishingQuantitySource, finishingRateForUnits, finishingUnit } from './finishing-pricing.js';
import { purchaseUnit } from './product-pricing.js';

const money = value => 'Rp' + Number(value).toLocaleString('id-ID', {maximumFractionDigits:0});
const number = value => Number(value).toLocaleString('id-ID', {maximumFractionDigits:4});
const cardPrice = (rate, unit, source) => rate > 0 ? money(rate) + (source === 'product' ? '' : ` /${unit}`) : '';
const isTrim = finish => Number(finish.price) === 0 && (['cut', 'fin-out-cut'].includes(finish.id) || /^Potong Pas Gambar$/i.test(finish.name));
const isAllowance = finish => Number(finish.price) === 0 && (['fin-out-extra', 'fin-lf-extra'].includes(finish.id) || /^Lebihan(?: Saja| 5 cm)?$/i.test(finish.name));

function initialUnits(finish, dimensions, quantity, legacyLine, templateProduct) {
  if (finish.rule === 'point') return 4;
  if (!legacyLine) return ['top_bottom', 'left_right'].includes(finish.rule) || finish.id === 'fin-out-join' ? 2 : 1;
  if (finish.rule === 'area') return finish.name === 'Kisscut LF' ? Math.max(1, Number((dimensions.area * quantity).toFixed(4))) : 1;
  const {width} = dimensions;
  const length = templateProduct ? dimensions.length : dimensions.billedLength;
  switch (finish.rule) {
    case 'perimeter': return Math.ceil(2 * (width + length));
    case 'top_bottom': return Math.ceil(2 * width);
    case 'left_right': return Math.ceil(2 * length);
    case 'length': return Math.ceil(length);
    default: return 1;
  }
}

function finishingPricePanel(finish, unit, label) {
  const tiers = finish.priceTiers || [];
  const current = `<span class="wholesale-current">Harga Satuan <strong data-print-rate></strong> / ${unit}</span>`;
  if (!tiers.length) return `<div class="wholesale-prices print-finishing-wholesale"><div class="wholesale-summary">${current}</div></div>`;
  const row = (range, price) => `<tr><td>${range}</td><td>${money(price)}<small class="wholesale-active-label hidden">Berlaku</small></td></tr>`;
  return `<details class="wholesale-prices print-finishing-wholesale">
    <summary>${current}<span class="wholesale-expand">Lihat semua <span class="wholesale-chevron ui-chevron" aria-hidden="true"></span></span></summary>
    <table aria-label="Harga ${label}"><thead><tr><th scope="col">JUMLAH</th><th scope="col">HARGA SATUAN</th></tr></thead>
      <tbody>${row('Harga normal', finish.price)}${tiers.map(tier => {
        const range = tier.max == null ? `≥ ${number(tier.min)}` : tier.min === tier.max ? number(tier.min) : `${number(tier.min)}–${number(tier.max)}`;
        return row(`${range} ${unit}`, tier.price);
      }).join('')}</tbody></table></details>`;
}

function finishingDetails(finish, product, h, legacyLine) {
  const id = h(finish.id), label = h(finish.name), unit = finishingUnit(finish);
  const source = finishingQuantitySource(finish, product, {legacyLine});
  // The old trim and allowance switches are production instructions, unless configured with a quantity.
  const manual = source === 'manual' && (finish.quantitySource || finish.materialId || !(isTrim(finish) || isAllowance(finish)));
  const hasPrice = Number(finish.price) > 0 || finish.priceTiers?.some(tier => tier.price > 0);
  const measured = unit === 'm lari' || unit === 'm²';
  const pieceUnit = purchaseUnit(product).replace(/^lbr$/i, 'lembar');
  const per = legacyLine ? '' : ` per ${pieceUnit}`;
  const control = manual ? `<div class="print-finish-units"><label for="finish-qty-${id}">${label}<small>${unit}${h(per)}</small></label>
    <div class="qty-stepper"><button type="button" data-print-step="-1" aria-label="Kurangi ${label}"></button>
    <input id="finish-qty-${id}" type="number" data-finish-qty="${id}" data-finish-increment="${unit === 'm²' ? 0.1 : 1}"
      ${legacyLine ? 'data-finish-total' : ''} min="${measured && !legacyLine ? 0.01 : 1}" step="${measured ? 'any' : '1'}"
      inputmode="${measured ? 'decimal' : 'numeric'}" aria-label="Jumlah ${label}${h(per)} (${unit})" required>
    <button type="button" data-print-step="1" aria-label="Tambah ${label}"></button></div>${hasPrice ? '<b data-print-subtotal></b>' : ''}</div>`
    : source === 'size' ? `<p class="print-finish-measure">Jumlah ${label} <strong data-print-calculated></strong></p>` : '';
  return `<div class="print-finish-detail hidden" data-print-finish-detail="${id}">
    ${hasPrice ? finishingPricePanel(finish, unit, label) : ''}${control}
    <button type="button" class="text-button print-finish-note" data-print-note aria-expanded="false">Catatan ${label}</button>
    <label class="print-finish-note-field hidden"><span class="visually-hidden">Catatan ${label}</span>
    <input type="text" data-finish-note="${id}" placeholder="Catatan khusus ${label}"></label>
  </div>`;
}

// Keep the existing position of Laminating above Cutting on the print cards.
const laminatingFirst = (a, b) => Number(b.id === 'LAMINATING') - Number(a.id === 'LAMINATING');

export function printFinishingSections(product, section, h, {
  outdoor = false, legacyLine = false, previous = [], masterFinishings = product.finishing || [], displayOrder
} = {}) {
  const master = new Map(masterFinishings.map(finish => [finish.id, finish]));
  const finishes = (product.finishing || []).filter(finish => activeFinishing(finish) && activeFinishing(master.get(finish.id) ?? finish));
  const missing = previous.filter(saved => !finishes.some(finish => finish.id === saved.id));
  if (!finishes.length && !missing.length) return '';
  const allowance = outdoor && finishes.find(isAllowance);
  const groups = groupFinishingDisplay(finishes, masterFinishings, displayOrder).sort(laminatingFirst);
  const sections = groups.map(group => {
    const exclusive = exclusiveFinishingType(group.id);
    const name = `name="finish-${group.id}"`;
    const none = exclusive ? `<label class="print-finish-choice">
      <input type="radio" ${name} data-print-no-finish checked>
      <span class="print-finish-option"><span>Tanpa ${group.label}</span><i class="print-finish-mark" aria-hidden="true"></i></span></label>`
      : `<button type="button" class="print-finish-option" data-print-no-finish aria-pressed="true">
      <span>Tanpa ${group.label}</span><i class="print-finish-mark" aria-hidden="true"></i></button>`;
    const keep = exclusive ? `<label class="print-finish-choice hidden" data-print-keep-option>
      <input type="radio" ${name} data-print-keep>
      <span class="print-finish-option"><span>Pertahankan pilihan tersimpan<small data-print-keep-list></small></span><i class="print-finish-mark" aria-hidden="true"></i></span></label>` : '';
    const cards = group.items.map(finish => {
      const id = h(finish.id), isExtra = finish === allowance;
      const label = isExtra ? 'Lebihan Saja' : h(finish.name);
      const source = finishingQuantitySource(finish, product, {legacyLine});
      return `<label class="print-finish-choice">
        <input type="${exclusive ? 'radio' : 'checkbox'}" ${exclusive ? name : ''} id="${isExtra ? 'print-with-allowance' : `f-${id}`}"
          value="${id}" data-print-finish ${outdoor && isTrim(finish) ? 'data-print-trim' : ''}>
        <span class="print-finish-option"><span><strong>${label}</strong><small data-print-price ${finish.price > 0 ? '' : 'hidden'}>${cardPrice(Number(finish.price), finishingUnit(finish), source)}</small></span>
        <i class="print-finish-mark ${exclusive ? '' : 'square'}" aria-hidden="true"></i></span></label>`;
    });
    const content = `<div data-print-finish-group>
      <div class="print-finish-options" role="${exclusive ? 'radiogroup' : 'group'}" aria-label="${group.label}">${none}${keep}${cards.join('')}</div>
      ${group.items.map(finish => finishingDetails(finish, product, h, legacyLine && !finish.quantitySource)).join('')}
      </div>`;
    return section(group.label.toUpperCase(), content, {className:'print-finish-section'});
  });
  const notice = missing.length ? `<div class="roll-error" data-print-unavailable>
    <p>Finishing tersimpan yang sudah tidak tersedia: ${missing.map(item => h(item.name || item.id)).join(', ')}.</p>
    <button type="button" class="text-button" data-print-remove-unavailable>Hapus finishing tersebut dari item ini</button></div>` : '';
  return `<div id="finishing-grid" class="print-finishing-grid" ${legacyLine ? 'data-legacy-finish-line' : ''}>${sections.join('')}${notice}</div>`;
}

function choiceSelected(choice) {
  return choice.checked || choice.hasAttribute('data-print-kept')
    && Boolean(choice.closest('[data-print-finish-group]').querySelector('[data-print-keep]:checked'));
}

function renderTierState(row, finish, tier) {
  const activeIndex = tier ? finish.priceTiers.indexOf(tier) + 1 : 0;
  row.querySelectorAll('tbody tr').forEach((priceRow, index) => {
    const active = index === activeIndex;
    priceRow.classList.toggle('wholesale-active', active);
    if (active) priceRow.setAttribute('aria-current', 'true');
    else priceRow.removeAttribute('aria-current');
    priceRow.querySelector('.wholesale-active-label').classList.toggle('hidden', !active);
  });
}

function printFinishingChoices(grid, product) {
  const choices = new Map([...(grid?.querySelectorAll('[data-print-finish]') || [])].map(choice => [choice.value, choice]));
  // Pricing and saved draft comparisons continue to use the product's own order.
  return groupFinishingTypes(product.finishing || []).sort(laminatingFirst)
    .flatMap(group => group.items.map(finish => choices.get(finish.id)).filter(Boolean));
}

// Compare the selected controls with a saved draft before choosing its placement.
export function printFinishingInputs(grid, product) {
  return printFinishingChoices(grid, product).filter(choiceSelected).map(choice => {
    const input = grid.querySelector(`[data-print-finish-detail="${CSS.escape(choice.value)}"] [data-finish-qty]`);
    const key = input?.hasAttribute('data-finish-total') ? 'units' : 'unitsPerProduct';
    return {id:choice.value, ...(input ? {[key]:input.value} : {})};
  });
}

export function readPrintFinishings(grid, product, dimensions, quantity, preserveLegacyUnits, savedFinishings) {
  const finishing = [];
  let total = 0;
  let error = grid.querySelector('[data-print-unavailable]') ? 'Tinjau finishing yang sudah tidak tersedia.' : '';
  for (const choice of printFinishingChoices(grid, product)) {
    const finish = product.finishing.find(item => item.id === choice.value);
    const row = grid.querySelector(`[data-print-finish-detail="${CSS.escape(finish.id)}"]`);
    const input = row.querySelector('[data-finish-qty]');
    const priceLabel = choice.nextElementSibling.querySelector('[data-print-price]');
    const legacyLine = grid.hasAttribute('data-legacy-finish-line') && !finish.quantitySource;
    const source = finishingQuantitySource(finish, product, {legacyLine});
    const unit = finishingUnit(finish);
    const chosen = choiceSelected(choice);
    row.classList.toggle('hidden', !chosen);
    choice.toggleAttribute('data-print-legacy-active', chosen && !choice.checked);
    let price = Number(finish.price || 0);
    if (chosen) {
      const saved = savedFinishings?.find(item => item.id === finish.id);
      if (input && !input.hasAttribute('data-finish-initialized')) {
        input.value = initialUnits(finish, dimensions, quantity, legacyLine, product.templateProduct);
        input.dataset.finishInitialized = '';
      }
      const legacyUnits = Number(choice.dataset.legacyUnits);
      const keepLegacyUnits = preserveLegacyUnits && Number.isFinite(legacyUnits)
        && (!input || Number(input.value) === (legacyLine ? legacyUnits : legacyUnits / quantity));
      const requested = keepLegacyUnits ? {units:legacyUnits}
        : legacyLine ? {units:input?.value ?? 1} : {unitsPerProduct:input?.value ?? 1};
      let amount;
      try {
        amount = saved ? {units:saved.units, ...(saved.unitsPerProduct == null ? {} : {unitsPerProduct:saved.unitsPerProduct})}
          : calculateFinishingQuantity(finish, product, dimensions, quantity, requested, {preserveLegacyTotal:keepLegacyUnits});
        if (input && !input.validity.valid || amount.units <= 0 && !keepLegacyUnits) throw new Error();
      } catch {
        amount = undefined;
        error ||= `Jumlah ${finish.name} tidak valid`;
      }
      const rate = amount ? finishingRateForUnits(finish, amount.units) : {price};
      price = saved?.unitPrice ?? rate.price;
      const rateLabel = row.querySelector('[data-print-rate]');
      if (rateLabel) rateLabel.textContent = money(price);
      renderTierState(row, finish, rate.tier);
      const subtotal = amount ? saved?.subtotal ?? Math.round(amount.units * price) : 0;
      const totalLabel = row.querySelector('[data-print-subtotal]');
      if (totalLabel) totalLabel.textContent = subtotal ? money(subtotal) : '';
      const calculated = row.querySelector('[data-print-calculated]');
      if (calculated) calculated.textContent = amount ? `${number(amount.units)} ${unit}` : '—';
      if (amount) {
        total += subtotal;
        finishing.push({id:finish.id, ...amount, note:row.querySelector('[data-finish-note]').value.trim()});
      }
    }
    priceLabel.hidden = price <= 0;
    priceLabel.textContent = cardPrice(price, unit, source);
  }
  for (const button of grid.querySelectorAll('button[data-print-no-finish]')) {
    const active = !button.closest('[data-print-finish-group]').querySelector('[data-print-finish]:checked');
    button.setAttribute('aria-pressed', String(active));
  }
  return {finishing, total, error};
}

function restoreExclusiveChoices(group, choices) {
  const keep = group.querySelector('[data-print-keep]');
  for (const item of group.querySelectorAll('[data-print-finish]')) {
    item.toggleAttribute('data-print-kept', choices.length > 1 && choices.includes(item));
  }
  keep.closest('[data-print-keep-option]').classList.toggle('hidden', choices.length < 2);
  if (choices.length > 1) {
    group.querySelector('[data-print-keep-list]').textContent = choices.map(choice => choice.nextElementSibling.querySelector('strong').textContent).join(', ');
    keep.checked = true;
  } else (choices[0] || group.querySelector('[data-print-no-finish]')).checked = true;
}

export function restorePrintFinishings(grid, line) {
  const saved = new Map((line.finishing || []).map(finish => [finish.id, finish]));
  for (const group of grid.querySelectorAll('[data-print-finish-group]')) {
    const choices = [...group.querySelectorAll('[data-print-finish]')].filter(choice => saved.has(choice.value));
    if (group.querySelector('[data-print-keep]')) restoreExclusiveChoices(group, choices);
    else choices.forEach(choice => { choice.checked = true; });
    for (const choice of choices) {
      const finish = saved.get(choice.value);
      if (finish.unitsPerProduct == null) choice.dataset.legacyUnits = finish.units;
      const row = grid.querySelector(`[data-print-finish-detail="${CSS.escape(choice.value)}"]`);
      const input = row.querySelector('[data-finish-qty]');
      if (input) {
        const units = input.hasAttribute('data-finish-total') ? Number(finish.units)
          : finish.unitsPerProduct ?? Number(finish.units) / (Number(line.quantity) || 1);
        if (units >= 0) {
          input.value = units;
          input.dataset.finishInitialized = '';
          if (!Number.isInteger(units)) input.step = 'any';
          if (units < Number(input.min)) input.min = units;
        }
      }
      const note = row.querySelector('[data-finish-note]');
      note.value = finish.note || '';
      if (note.value) {
        note.parentElement.classList.remove('hidden');
        row.querySelector('[data-print-note]').setAttribute('aria-expanded', 'true');
      }
    }
  }
}

export function bindPrintFinishings(grid, scope, update) {
  const allowance = scope.querySelector('#allowance');
  const allowanceChoice = grid.querySelector('#print-with-allowance');
  const trims = [...grid.querySelectorAll('[data-print-trim]')];
  const clearTrim = () => {
    for (const trim of trims.filter(choiceSelected)) {
      const group = trim.closest('[data-print-finish-group]');
      if (trim.checked) {
        trim.checked = false;
        const none = group.querySelector('input[data-print-no-finish]');
        if (none) none.checked = true;
      } else restoreExclusiveChoices(group, [...group.querySelectorAll('[data-print-kept]')].filter(choice => choice !== trim));
    }
  };
  const clearAllowance = () => {
    if (allowanceChoice) allowanceChoice.checked = false;
    if (allowance) allowance.value = 0;
  };
  if (allowance) {
    const syncAllowance = () => {
      const enabled = Number(allowance.value) > 0;
      if (allowanceChoice) allowanceChoice.checked = enabled;
      if (enabled) clearTrim();
    };
    if (Number(allowance.value) > 0) syncAllowance();
    allowance.addEventListener('input', syncAllowance);
  }
  grid.addEventListener('input', event => { if (event.target.matches('[data-finish-qty]')) update(); });
  grid.addEventListener('change', ({target:choice}) => {
    if (choice === allowanceChoice && allowance) {
      if (choice.checked) { clearTrim(); allowance.focus(); }
      else clearAllowance();
    } else if (choice.matches('[data-print-finish],[data-print-keep]')) {
      if (choice.matches('[data-print-finish]')) delete choice.dataset.legacyUnits;
      if (trims.some(choiceSelected)) clearAllowance();
    }
    update();
  });
  grid.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-print-no-finish')) {
      const group = button.closest('[data-print-finish-group]');
      group.querySelectorAll('[data-print-finish]').forEach(input => { input.checked = false; });
      if (allowanceChoice && group.contains(allowanceChoice)) clearAllowance();
    } else if (button.hasAttribute('data-print-remove-unavailable')) {
      button.closest('[data-print-unavailable]').remove();
    } else if (button.hasAttribute('data-print-note')) {
      const field = button.nextElementSibling;
      const visible = !field.classList.toggle('hidden');
      button.setAttribute('aria-expanded', String(visible));
      if (visible) field.querySelector('input').focus();
      return;
    } else if (button.hasAttribute('data-print-step')) {
      const input = button.parentElement.querySelector('input');
      const step = Number(input.dataset.finishIncrement) * Number(button.dataset.printStep);
      input.value = Math.max(Number(input.min), Number(((input.valueAsNumber || 0) + step).toFixed(4)));
    }
    update();
  });
}
