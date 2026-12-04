import { activeFinishing } from './finishing-availability.js';
import { exclusiveFinishingType, FINISHING_TYPES, finishingDisplayOrder, finishingReferences, groupFinishingDisplay, groupFinishingTypes } from './finishing-types.js';

export function openFinishingOrder({ finishings, order, dialog, showDialog, saveOrder, escapeHtml: e, money, toast }) {
  const original = finishingDisplayOrder(finishings, order);
  const draft = structuredClone(original);
  const available = finishings.filter(item => !item.deletedAt);
  const byId = finishingReferences(available);
  const sharedIds = new Set(available.filter(item => byId.get(item.id) !== item).map(item => item.id));
  const counts = new Map(groupFinishingTypes(available).map(group => [group.id, group.items.length]));
  let type = FINISHING_TYPES[0].id;
  let draggedId = null;
  let saving = false;
  const detail = showDialog('Atur Urutan POS', `
    <form id="finishing-order-form" class="master-form">
      <div class="finishing-order-tabs" role="tablist" aria-label="Tipe finishing">
        ${FINISHING_TYPES.map(tab => `<button id="finishing-order-${tab.id}" type="button" role="tab" data-finishing-order-tab="${tab.id}" aria-label="${tab.label}" aria-controls="finishing-order-panel" aria-describedby="finishing-count-${tab.id}">${tab.label}<span class="finishing-order-count" id="finishing-count-${tab.id}" data-finishing-tab-count>${counts.get(tab.id) ?? 0}</span></button>`).join('')}
      </div>
      <div id="finishing-order-panel" class="finishing-order-layout" role="tabpanel">
        <div>
          <p class="finishing-order-help">Seret pegangan atau gunakan tombol naik dan turun.</p>
          ${sharedIds.size ? '<p class="finishing-order-help">Record bertanda ID duplikat berpindah bersama jika berada dalam tipe yang sama.</p>' : ''}
          <ol class="finishing-order-rows" aria-label="Urutan finishing"></ol>
        </div>
        <section class="finishing-order-preview" aria-label="Pratinjau POS">
          <div class="finishing-order-preview-heading"><h3>Pratinjau POS</h3><span class="finishing-order-count" data-finishing-preview-count></span></div>
          <p class="finishing-order-help">POS menampilkan finishing aktif yang terhubung ke produk.</p>
          <div class="print-finish-options" data-finishing-order-preview></div>
        </section>
      </div>
      <p class="visually-hidden" role="status" data-finishing-order-status></p>
      <p class="form-error" role="alert" data-finishing-order-error hidden></p>
      <div class="form-footer">
        <button type="button" class="secondary" data-finishing-order-cancel>Batal</button>
        <button type="submit" class="primary">Simpan Urutan</button>
      </div>
    </form>`);
  const form = detail.querySelector('#finishing-order-form');
  const tabs = [...form.querySelectorAll('[data-finishing-order-tab]')];
  const panel = form.querySelector('#finishing-order-panel');
  const list = form.querySelector('.finishing-order-rows');
  const preview = form.querySelector('[data-finishing-order-preview]');
  const previewCount = form.querySelector('[data-finishing-preview-count]');
  const save = form.querySelector('[type=submit]');
  const error = form.querySelector('[data-finishing-order-error]');
  const status = form.querySelector('[data-finishing-order-status]');

  function draw() {
    const ids = draft[type];
    const label = FINISHING_TYPES.find(tab => tab.id === type).label;
    const options = groupFinishingDisplay(available, available, draft).find(group => group.id === type)?.items || [];
    tabs.forEach(tab => {
      const selected = tab.dataset.finishingOrderTab === type;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) panel.setAttribute('aria-labelledby', tab.id);
    });
    list.innerHTML = options.map((item, index) => {
      const slot = ids.indexOf(item.id);
      const note = [activeFinishing(item) ? '' : 'Nonaktif', sharedIds.has(item.id) ? `${e(item.code)} · ID duplikat` : ''].filter(Boolean);
      return `<li data-finishing-order-id="${e(item.id)}" data-finishing-order-code="${e(item.code)}">
        <span class="finishing-order-grip" draggable="true" data-finishing-order-grip aria-hidden="true">⠿</span>
        <span class="finishing-order-position">${index + 1}</span>
        <span class="finishing-order-name"><strong>${e(item.name)}</strong>${note.length ? `<small>${note.join(' · ')}</small>` : ''}</span>
        <span class="finishing-order-price">${item.price ? money(item.price) : 'Gratis'}</span>
        <div class="finishing-order-move">
          <button type="button" class="secondary" data-finishing-move="-1" aria-label="Naikkan ${e(item.name)}" ${slot === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="secondary" data-finishing-move="1" aria-label="Turunkan ${e(item.name)}" ${slot === ids.length - 1 ? 'disabled' : ''}>↓</button>
        </div>
      </li>`;
    }).join('') || '<li class="empty-inline">Belum ada finishing untuk tipe ini.</li>';
    const active = options.filter(activeFinishing);
    previewCount.textContent = `${active.length} aktif`;
    preview.innerHTML = `
      <div class="print-finish-option finishing-order-preview-default"><span>Tanpa ${label}</span><i class="print-finish-mark" aria-hidden="true"></i></div>
      ${active.map(item => `<div class="print-finish-option" data-finishing-preview-id="${e(item.id)}" data-finishing-preview-code="${e(item.code)}"><span><strong>${e(item.name)}</strong>${item.price ? `<small>${money(item.price)}</small>` : ''}</span><i class="print-finish-mark ${exclusiveFinishingType(type) ? '' : 'square'}" aria-hidden="true"></i></div>`).join('')}`
      + (active.length ? '' : '<p class="empty-inline">Belum ada finishing aktif untuk ditampilkan.</p>');
    save.disabled = saving || FINISHING_TYPES.every(({ id }) => draft[id].every((value, index) => value === original[id][index]));
  }

  function move(id, index, direction, code) {
    const ids = draft[type];
    const before = ids.indexOf(id);
    if (saving || before < 0 || index < 0 || index >= ids.length || before === index) return;
    ids.splice(before, 1);
    ids.splice(index, 0, id);
    draw();
    status.textContent = `${sharedIds.has(id) ? 'Kelompok ID duplikat' : byId.get(id).name} dipindahkan.`;
    if (direction) {
      const row = [...list.children].find(el => el.dataset.finishingOrderId === id && el.dataset.finishingOrderCode === code);
      (row?.querySelector(`[data-finishing-move="${direction}"]:enabled`) || row?.querySelector('button:enabled'))?.focus({ preventScroll: true });
    }
  }

  function switchTab(tab) {
    draggedId = null;
    type = tab.dataset.finishingOrderTab;
    draw();
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => switchTab(tab);
    tab.onkeydown = event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      switchTab(tabs[next]);
      tabs[next].focus();
    };
  });

  list.onclick = event => {
    const button = event.target.closest('[data-finishing-move]');
    if (!button) return;
    const { finishingOrderId, finishingOrderCode } = button.closest('[data-finishing-order-id]').dataset;
    const direction = Number(button.dataset.finishingMove);
    move(finishingOrderId, draft[type].indexOf(finishingOrderId) + direction, direction, finishingOrderCode);
  };
  const clearDropTarget = () => list.querySelector('[data-drop-side]')?.removeAttribute('data-drop-side');
  list.ondragstart = event => {
    if (saving || !event.target.closest('[data-finishing-order-grip]')) return;
    draggedId = event.target.closest('[data-finishing-order-id]').dataset.finishingOrderId;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggedId);
  };
  list.ondragover = event => {
    const target = event.target.closest('[data-finishing-order-id]');
    if (!draggedId || !target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    clearDropTarget();
    if (target.dataset.finishingOrderId === draggedId) return;
    const rect = target.getBoundingClientRect();
    target.dataset.dropSide = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  };
  list.ondragleave = event => { if (!list.contains(event.relatedTarget)) clearDropTarget(); };
  list.ondragend = () => { draggedId = null; clearDropTarget(); };
  list.ondrop = event => {
    const target = event.target.closest('[data-finishing-order-id]');
    if (!draggedId || !target) return;
    event.preventDefault();
    const id = draggedId;
    draggedId = null;
    const ids = draft[type];
    const index = ids.indexOf(target.dataset.finishingOrderId) + Number(target.dataset.dropSide === 'after');
    clearDropTarget();
    move(id, index - Number(ids.indexOf(id) < index));
  };

  form.querySelector('[data-finishing-order-cancel]').onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    saving = save.disabled = true;
    error.hidden = true;
    try {
      await saveOrder(draft);
      if (form.isConnected && dialog.open) dialog.close();
      toast('Urutan finishing berhasil disimpan.');
    } catch (cause) {
      error.textContent = cause.status === 409
        ? 'Master Data sudah berubah. Tutup pengaturan ini dan muat ulang data sebelum menyimpan.'
        : cause.message;
      error.hidden = false;
      saving = save.disabled = false;
    }
  };
  draw();
}
