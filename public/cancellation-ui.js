import { CANCELLATION_LABELS, CANCELLATION_REASONS } from './cancellation-rules.js';
import { itemDesignLabel, itemQuantityLabel, productionStatusLabel } from './item-workflow.js';
import { productionSpecification } from './project-item.js';

const wita = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Makassar' });
const stamp = value => value ? wita.format(new Date(value)) + ' WITA' : '—';
const elapsed = value => {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  return minutes < 60 ? minutes + ' menit' : Math.floor(minutes / 60) + ' jam ' + minutes % 60 + ' menit';
};
const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id);
const post = body => ({ method: 'POST', body: JSON.stringify(body) });

export function cancellationDialog(title, body, footer = '') {
  const dialog = document.createElement('dialog');
  dialog.className = 'order-dialog cancellation-dialog';
  dialog.setAttribute('aria-label', title);
  const heading = document.createElement('h2');
  heading.textContent = title;
  dialog.innerHTML = '<header><button type="button" class="detail-close" aria-label="Tutup">×</button></header>' + body + footer;
  dialog.querySelector('header').prepend(heading);
  dialog.querySelector('.detail-close').onclick = () => { if (!dialog.dataset.busy) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (dialog.dataset.busy) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function createCancellationUI({ api, toast, escapeHtml: h, rupiah, currentUser, onChanged, playSound }) {
  const bell = document.querySelector('#notification-bell');
  const trigger = bell.querySelector('button'), badge = bell.querySelector('.notification-count');
  const center = document.querySelector('#notification-center'), inbox = center.querySelector('[data-notification-requests]');
  const settings = document.querySelector('#notification-settings-btn');
  const account = document.querySelector('#account-menu');
  const can = permission => currentUser()?.permissions?.includes(permission);
  const canBell = () => can('orders.cancellation.review') && can('notifications.view');
  const canStream = () => canBell() || can('orders.cancellation.request') && can('orders.view') && can('projects.money');
  const money = value => h(rupiah.format(Number(value || 0)));
  const fact = (name, value) => '<div><dt>' + h(name) + '</dt><dd>' + h(value ?? '—') + '</dd></div>';
  const amount = value => rupiah.format(Number(value || 0));
  const dialogs = new Set();
  const seen = new Set();
  let identity, source, lastRevision = -1, badgeCount = 0, loading, approval, review, snackbarId;
  let requestIdFromPush = new URL(location.href).searchParams.get('cancellation');
  let generation;

  function track(dialog) {
    dialogs.add(dialog);
    dialog.addEventListener('close', () => dialogs.delete(dialog), { once: true });
    return dialog;
  }

  function paintCount(count) {
    if (badgeCount === count && badge.hidden === (count === 0)) return;
    badgeCount = count;
    badge.hidden = !count;
    badge.textContent = count ? count > 99 ? '99+' : String(count) : '';
    trigger.setAttribute('aria-label', count ? 'Notification Center, ' + count + ' pengajuan aktif' : 'Notification Center');
  }

  function closeBell(restoreFocus = false) {
    if (center.hidden) return;
    center.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
  }

  function rowsHtml(rows, { dropdown = false } = {}) {
    if (!rows.length) return '<p class="cancellation-muted">Belum ada pengajuan.</p>';
    return '<div class="cancellation-list">' + rows.map(row => `
      <article>
        <h3>${h(row.orderCode)} · ${h(row.customerName)}</h3>
        <p class="cancellation-muted">${h(row.requestedByName)} · ${h(stamp(row.requestedAt))}${!dropdown && row.status === 'PENDING' ? ' · ' + elapsed(row.requestedAt) : ''}</p>
        <p>${h(CANCELLATION_REASONS[row.reasonCategory])} · ${h(row.reason.length > 180 ? row.reason.slice(0, 177) + '…' : row.reason)}</p>
        <p><strong>${money(row.depositCreditAmount ?? row.estimatedDeposit)}</strong> · Deposit
          ${!dropdown ? '<span class="cancellation-status">' + h(CANCELLATION_LABELS[row.status]) + '</span>' : ''}</p>
        <button type="button" class="secondary" data-review-cancellation="${h(row.id)}">Review Pengajuan</button>
      </article>`).join('') + '</div>';
  }

  async function recover({ reset = false } = {}) {
    if (!identity || !canStream()) return false;
    if (loading) return loading;
    const userId = identity;
    const before = lastRevision;
    const request = api('/api/cancellations?limit=8' + (before >= 0 && !reset ? '&since=' + before : '')).then(result => {
      if (userId !== identity || !canStream()) return false;
      if (reset || result.revision >= lastRevision) {
        lastRevision = result.revision;
        if (canBell()) paintCount(result.count);
        if (!center.hidden) inbox.innerHTML = rowsHtml(result.rows, { dropdown: true });
      }
      if (before >= 0 && result.revision > before && result.revision >= lastRevision) {
        const newest = (result.missed || []).find(event => !seen.has(event.eventId));
        for (const event of result.missed || []) remember(event);
        if (newest) notify(newest.request);
        onChanged(null);
        if (approval?.dialog.open) void renderApproval(approval);
      }
      return true;
    }).catch(error => {
      if (userId === identity && !center.hidden) inbox.textContent = error.message;
      return false;
    }).finally(() => { if (loading === request) loading = undefined; });
    loading = request;
    return request;
  }

  function remember(data) {
    seen.add(data.eventId);
    if (seen.size > 256) seen.delete(seen.values().next().value);
  }
  function notify(request) {
    if (canBell()) {
      if (request.status === 'PENDING') {
        snackbarId = request.id;
        toast({ type: 'approval', key: 'cancellation-approval', persistent: true, title: 'Pengajuan pembatalan pesanan',
          description: [request.orderCode, request.customerName, amount(request.estimatedDeposit)].join(' · '),
          actionLabel: 'Review', onAction: () => openReview(request.id) });
        playSound();
      } else if (snackbarId === request.id) {
        toast.dismiss('cancellation-approval');
        snackbarId = undefined;
      }
    } else if (['APPROVED', 'REJECTED'].includes(request.status)) {
      const approved = request.status === 'APPROVED';
      toast({ type: approved ? 'success' : 'warning', key: 'cancellation-result:' + request.id,
        title: approved ? 'Pembatalan pesanan disetujui' : 'Pengajuan pembatalan ditolak',
        description: request.orderCode + ' · ' + (approved ? 'Deposit ' + amount(request.depositCreditAmount) + ' tersedia.' : 'Pesanan tetap berlaku.'),
        actionLabel: 'Detail', onAction: () => openReview(request.id) });
    }
  }
  function receive(event) {
    if (!identity || !canStream()) return;
    let data;
    try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event; }
    catch { return void recover(); }
    if (!Number.isSafeInteger(data.revision) || data.revision < lastRevision || !data.request || seen.has(data.eventId)) return;
    if (lastRevision >= 0 && data.revision > lastRevision + 1) void recover();
    lastRevision = data.revision;
    remember(data);
    const { request } = data;
    if (canBell()) paintCount(data.count);
    notify(request);
    if (!center.hidden) void recover();
    if (approval?.dialog.open) void renderApproval(approval);
    if (review?.dialog.open && review.id === request.id && !review.dialog.dataset.busy && request.status !== 'PENDING') {
      void renderReview(review);
    }
    onChanged(request);
  }

  function reset() {
    source?.close();
    source = loading = identity = snackbarId = generation = undefined;
    lastRevision = -1;
    seen.clear();
    paintCount(0);
    bell.hidden = settings.hidden = true;
    closeBell();
    inbox.replaceChildren();
    for (const dialog of dialogs) dialog.close();
    approval = review = undefined;
  }

  function connect(view) {
    const userId = currentUser()?.id;
    if (userId !== identity) { reset(); identity = userId; }
    bell.hidden = !canBell();
    settings.hidden = !canBell() || !can('notifications.manage');
    if (bell.hidden) {
      closeBell();
      toast.dismiss('cancellation-approval');
    }
    if (source && (view === 'projects' || !canStream())) { source.close(); source = undefined; }
    if (!source && identity && canStream() && view !== 'projects' && typeof EventSource === 'function') {
      const connection = new EventSource('/api/projects/events?scope=notifications');
      source = connection;
      connection.addEventListener('cancellation.ready', () => { if (source === connection) void recover(); });
      connection.addEventListener('cancellation.changed', event => { if (source === connection) receive(event); });
      connection.onerror = () => { if (source === connection) void recover(); };
    }
    if (identity && canStream() && lastRevision < 0) void recover();
  }

  async function recoverRevision(observed) {
    const newGeneration = Boolean(generation && generation !== observed?.generation);
    if (observed?.generation) generation = observed.generation;
    if (newGeneration) seen.clear();
    return recover({ reset: newGeneration });
  }

  trigger.onclick = () => {
    if (!canBell()) return;
    if (!center.hidden) return closeBell();
    account.open = false;
    center.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    inbox.textContent = 'Memuat pengajuan…';
    void recover();
  };
  account.addEventListener('toggle', () => { if (account.open) closeBell(); });
  document.addEventListener('pointerdown', event => {
    if (!bell.contains(event.target) && !center.contains(event.target)) closeBell();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !center.hidden) { event.preventDefault(); closeBell(true); }
  });
  center.onclick = event => {
    const picked = event.target.closest('[data-review-cancellation]');
    const list = event.target.closest('[data-approval-center]');
    if (picked) { closeBell(); void openReview(picked.dataset.reviewCancellation); }
    if (list) { closeBell(); openApproval(list.dataset.approvalCenter); }
  };

  function openApproval(tab) {
    if (!canReview()) return;
    const dialog = track(cancellationDialog('Approval Center', '<div class="cancellation-body"><div class="cancellation-tabs" aria-label="Status pengajuan"><button type="button" class="secondary" data-tab="pending">Menunggu Persetujuan</button><button type="button" class="secondary" data-tab="history">Riwayat</button></div><div data-approval-rows></div><footer data-approval-pagination></footer></div>'));
    const model = approval = { dialog, tab, offset: 0, current: 0 };
    dialog.onclick = event => {
      const target = event.target.closest('button');
      if (target?.dataset.tab) {
        model.tab = target.dataset.tab;
        model.offset = 0;
        void renderApproval(model);
      } else if (target?.dataset.reviewCancellation) void openReview(target.dataset.reviewCancellation);
      else if (target?.dataset.page) {
        model.offset += Number(target.dataset.page) * 15;
        void renderApproval(model);
      }
    };
    void renderApproval(model);
  }
  const canReview = () => can('orders.cancellation.review');

  async function renderApproval(model) {
    const { dialog, tab, offset } = model;
    const sequence = ++model.current;
    const list = dialog.querySelector('[data-approval-rows]');
    dialog.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.tab === tab)));
    try {
      const result = await api('/api/cancellations?limit=15&offset=' + offset + '&tab=' + tab);
      if (!dialog.open || sequence !== model.current || !canReview()) return;
      if (!result.rows.length && offset > 0) { model.offset = 0; return renderApproval(model); }
      list.innerHTML = rowsHtml(result.rows);
      dialog.querySelector('[data-approval-pagination]').innerHTML =
        (offset > 0 ? '<button type="button" class="secondary" data-page="-1">Sebelumnya</button>' : '') +
        (result.hasMore ? '<button type="button" class="secondary" data-page="1">Berikutnya</button>' : '');
    } catch (error) { if (dialog.open && sequence === model.current) list.textContent = error.message; }
  }

  function itemsHtml(items) {
    return '<div class="cancellation-list">' + items.map(item => `<article><h3>${h(item.productName)} · ${h(itemQuantityLabel(item))}</h3>
      <p>${h(productionSpecification(item))}</p>
      <p class="cancellation-muted">${[productionStatusLabel(item.status), item.designPic, itemDesignLabel(item) && amount(item.fileServiceTotal || item.templateDesignTotal)].filter(Boolean).map(h).join(' · ')}</p></article>`).join('') + '</div>';
  }

  async function openReview(id) {
    if (!validId(id) || !canStream() && !canReview()) return;
    if (review?.dialog.open && review.dialog.dataset.busy) return;
    review?.dialog.close();
    const dialog = track(cancellationDialog('Review Pembatalan Pesanan', '<div class="cancellation-body" data-review-body><p>Memuat pengajuan…</p></div>'));
    const model = review = { id, dialog, current: 0 };
    await renderReview(model);
  }

  async function renderReview(model) {
    const { id, dialog } = model, sequence = ++model.current;
    const body = dialog.querySelector('[data-review-body]');
    try {
      const { order, request, financial, canApprove, canReject, canWithdraw } = await api('/api/cancellations/' + id);
      if (sequence !== model.current || !dialog.open) return;
      const pending = request.status === 'PENDING';
      body.innerHTML = `<dl class="cancellation-facts">${fact('Invoice', order.code)}${fact('Customer', order.customerName)}${fact('Tanggal invoice', stamp(order.createdAt))}
        ${fact('Pengaju', request.requestedByName)}${fact('Waktu pengajuan', stamp(request.requestedAt))}${fact('Status', CANCELLATION_LABELS[request.status])}</dl>
        <p><strong>${h(CANCELLATION_REASONS[request.reasonCategory])}</strong> · ${h(request.reason)}</p>
        ${request.decidedAt ? '<p>' + h(request.decidedByName) + ' · ' + h(stamp(request.decidedAt)) + (request.decisionReason ? ' · ' + h(request.decisionReason) : '') + '</p>' : ''}
        <dl class="cancellation-facts">${fact('Total invoice', amount(order.total))}${fact('Diskon', amount(order.invoiceDiscount?.amount))}
        ${fact('Pembayaran diterima', amount(financial.cash))}${fact('Deposit digunakan', amount(financial.deposit))}
        ${fact('Potongan pajak aktual', amount(financial.withheld))}${fact('Sisa tagihan', amount(request.status === 'APPROVED' ? 0 : Math.max(0, order.total - order.paidAmount)))}
        ${fact(pending ? 'Estimasi kredit Deposit' : 'Deposit dikreditkan', amount(pending ? request.estimatedDeposit : request.depositCreditAmount))}</dl>
        ${request.depositMovementIds?.length ? '<p class="cancellation-muted">Mutasi Deposit ' + request.depositMovementIds.map(h).join(', ') + '</p>' : ''}
        ${itemsHtml(order.items)}
        <details><summary>Riwayat Pesanan</summary><ul>${order.timeline.map(row => '<li>' + h(stamp(row.createdAt)) + ' · ' + h(row.message) + '</li>').join('')}</ul></details>
        ${pending && canApprove ? '<p>Dana yang telah dibayarkan akan dialihkan ke Deposit pelanggan. Invoice lama tetap tersimpan sebagai histori.</p>' : ''}
        <div data-review-customer></div><div data-review-buttons></div><p class="cancellation-feedback" role="alert"></p>`;
      const buttons = body.querySelector('[data-review-buttons]');
      if (!pending) return;
      const redo = () => renderReview(model);
      buttons.innerHTML = '<div class="notification-center-actions">' +
        (canReject ? '<button type="button" class="secondary" data-decision="REJECTED">Tolak Pengajuan</button>' : '') +
        (canWithdraw ? '<button type="button" class="secondary" data-decision="WITHDRAWN">Tarik Pengajuan</button>' : '') +
        (canApprove ? '<button type="button" class="cancellation-danger secondary" data-decision="APPROVED">Batalkan Pesanan</button>' : '') + '</div>';
      buttons.onclick = event => {
        const decision = event.target.closest('[data-decision]')?.dataset.decision;
        if (!decision || dialog.dataset.busy) return;
        showDecision({ model, body, buttons, decision, order, request, redo });
      };
    } catch (error) { if (dialog.open && sequence === model.current) body.textContent = error.message; }
  }

  async function chooseCustomer(holder, order) {
    holder.innerHTML = '<label>Cari profil pelanggan (nama atau WhatsApp)<input type="search" data-customer-search autocomplete="off"></label><div data-customer-options></div>';
    const search = holder.querySelector('input'), options = holder.querySelector('[data-customer-options]');
    function selectRow(row, checked = false) {
      return '<label class="notification-setting"><input type="radio" name="approval-customer" value="' +
        h(row.id) + '"' + (checked ? ' checked' : '') + '> ' + h(row.name) + ' · ' + h(row.phone) + '</label>';
    }
    let query = 0;
    const update = async () => {
      const current = ++query;
      const value = search.value.trim();
      if (value.length < 2) { options.replaceChildren(); return; }
      try {
      const filter = /^[+\d(). -]+$/.test(value) ? 'phone=' : 'name=';
      const result = await api('/api/customers/suggestions?' + filter + encodeURIComponent(value));
        if (current !== query || !holder.isConnected) return;
        const matches = Array.isArray(result) ? result : result.rows || result.suggestions || result.customers || [];
        options.innerHTML = matches.slice(0, 12).map(row => selectRow(row)).join('') ||
          '<p class="cancellation-muted">Profil pelanggan belum ditemukan.</p>';
      } catch (error) { if (current === query) options.textContent = error.message; }
    };
    let timer;
    search.oninput = () => { clearTimeout(timer); timer = setTimeout(update, 250); };
    if (can('customers.create')) {
      const create = document.createElement('details');
      create.innerHTML = '<summary>Buat profil pelanggan</summary><form><label>Nama<input name="name" required maxlength="200"></label>' +
        '<label>WhatsApp<input name="phone" type="tel" required maxlength="30"></label><button type="submit" class="secondary">Simpan Profil</button><p class="cancellation-feedback" role="alert"></p></form>';
      holder.append(create);
      const form = create.querySelector('form');
      let requestId = crypto.randomUUID();
      form.onsubmit = async event => {
        event.preventDefault();
        const submit = form.querySelector('button'), feedback = form.querySelector('[role=alert]');
        if (submit.disabled) return;
        submit.disabled = true;
        try {
          const created = await api('/api/customers', post({ ...Object.fromEntries(new FormData(form)), requestId }));
          options.innerHTML = selectRow(created, true);
          create.open = false;
          form.reset();
          requestId = crypto.randomUUID();
          feedback.textContent = '';
        } catch (error) { feedback.textContent = error.message; }
        finally { submit.disabled = false; }
      };
    }
    search.value = order.phone || order.customerName || '';
    await update();
  }

  function showDecision({ model, body, buttons, decision, order, request, redo }) {
    const { dialog, id } = model, approved = decision === 'APPROVED';
    const holder = body.querySelector('[data-review-customer]');
    if (approved && !order.customerId && request.estimatedDeposit > 0) void chooseCustomer(holder, order);
    buttons.innerHTML = `<form data-decision-form>${approved
      ? '<p>Konfirmasi kredit Deposit <strong>' + money(request.estimatedDeposit) + '</strong>.</p>'
      : '<label>Alasan ' + (decision === 'REJECTED' ? 'penolakan' : 'penarikan') + ' <textarea name="reason" required rows="3" maxlength="1000"></textarea></label>'}
      <div class="notification-center-actions"><button type="button" class="secondary" data-back> Kembali </button>
        <button type="submit" class="secondary cancellation-danger">${approved ? 'Konfirmasi Pembatalan' : decision === 'REJECTED' ? 'Konfirmasi Penolakan' : 'Konfirmasi Penarikan'}</button></div></form>`;
    buttons.querySelector('[data-back]').onclick = redo;
    const form = buttons.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      if (dialog.dataset.busy) return;
      const feedback = body.querySelector('[role=alert]');
      const reason = form.elements.reason?.value.trim();
      if (!approved && !reason) { feedback.textContent = 'Isi alasan terlebih dahulu.'; return; }
      const customerId = holder.querySelector('input:checked')?.value;
      if (approved && holder.childElementCount && !customerId) { feedback.textContent = 'Pilih profil pelanggan terlebih dahulu.'; return; }
      const submit = form.querySelector('[type=submit]');
      dialog.dataset.busy = 'true';
      submit.disabled = true;
      try {
        await api('/api/cancellations/' + id + '/decision', post({ decision, reason, confirmed: approved,
          expectedDeposit: request.estimatedDeposit, customerId }));
        toast(approved ? 'Pesanan dibatalkan.' : decision === 'REJECTED' ? 'Pengajuan ditolak.' : 'Pengajuan ditarik.');
        await renderReview(model);
      } catch (error) {
        if (error.code === 'CANCELLATION_CUSTOMER_REQUIRED' && approved) void chooseCustomer(holder, order);
        feedback.textContent = error.message;
      } finally { delete dialog.dataset.busy; submit.disabled = false; }
    };
  }

  function openRequest(order) {
    if (!order.cancellation?.canRequest || !can('orders.cancellation.request')) return;
    const dialog = track(cancellationDialog('Ajukan Pembatalan Pesanan', `<form data-cancellation-request>
      <div class="cancellation-body"><dl class="cancellation-facts">${fact('Invoice', order.code)}${fact('Customer', order.customerName)}
      ${fact('Total invoice', amount(order.total))}${fact('Pembayaran diterima', amount(order.paidAmount))}
      ${fact('Estimasi kredit Deposit', amount(order.cancellation.estimatedDeposit))}</dl>
      ${itemsHtml(order.items)}
      <label>Kategori alasan<select name="reasonCategory" required><option value="">Pilih kategori</option>${Object.entries(CANCELLATION_REASONS).map(([key, label]) =>
        '<option value="' + h(key) + '">' + h(label) + '</option>').join('')}</select></label>
      <label>Keterangan Pembatalan *<textarea name="reason" required rows="3" maxlength="1000"></textarea></label>
      <p class="cancellation-muted">Pesanan akan ditahan sementara sampai pengajuan disetujui atau ditolak oleh Owner. Pembayaran belum dialihkan ke Deposit.</p>
      <p class="cancellation-feedback" role="alert"></p></div>
      <footer><button type="button" class="secondary" data-request-cancel>Batal</button><button type="submit" class="secondary cancellation-danger">Ajukan Pembatalan</button></footer></form>`));
    const form = dialog.querySelector('form');
    const requestId = crypto.randomUUID();
    form.querySelector('[data-request-cancel]').onclick = () => { if (!dialog.dataset.busy) dialog.close(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (dialog.dataset.busy) return;
      const { reason, reasonCategory } = Object.fromEntries(new FormData(form)), feedback = form.querySelector('[role=alert]');
      const submit = form.querySelector('[type=submit]');
      if (!reason.trim()) { feedback.textContent = 'Isi keterangan pembatalan terlebih dahulu.'; return; }
      dialog.dataset.busy = 'true';
      submit.disabled = true;
      try {
        const result = await api('/api/orders/' + encodeURIComponent(order.id) + '/cancellation-requests', post({ requestId, reason, reasonCategory }));
        dialog.close();
        onChanged(result);
        toast('Pengajuan pembatalan dikirim.');
      } catch (error) { feedback.textContent = error.message; }
      finally { delete dialog.dataset.busy; submit.disabled = false; }
    };
  }

  function consumeDeepLink() {
    if (!currentUser() || !requestIdFromPush) return;
    const id = requestIdFromPush;
    requestIdFromPush = null;
    const url = new URL(location.href);
    if (url.searchParams.has('cancellation')) {
      url.searchParams.delete('cancellation');
      history.replaceState(history.state, '', url);
    }
    if (canReview() && can('notifications.view')) void openReview(id);
  }

  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type !== 'review-cancellation' || !validId(event.data.requestId)) return;
    requestIdFromPush = event.data.requestId;
    consumeDeepLink();
  });
  return { connect, receive, recover, recoverRevision, openRequest, openReview, consumeDeepLink, closeBell, reset };
}
