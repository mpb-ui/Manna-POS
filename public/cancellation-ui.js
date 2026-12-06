import { CANCELLATION_LABELS, CANCELLATION_REASONS } from './cancellation-rules.js';
import { cancellationReviewHtml } from './cancellation-review.js';
import { matchesCustomerIdentity } from './customer-identity.js';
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
    const dialog = track(cancellationDialog('Review Pembatalan Pesanan',
      '<div class="cancellation-body" data-review-body><p>Memuat pengajuan…</p></div>', '<footer data-review-buttons hidden></footer>'));
    dialog.classList.add('cancellation-review');
    const model = review = { id, dialog, current: 0 };
    await renderReview(model);
  }

  async function renderReview(model) {
    const { id, dialog } = model, sequence = ++model.current;
    const body = dialog.querySelector('[data-review-body]');
    try {
      const data = await api('/api/cancellations/' + id);
      if (sequence !== model.current || !dialog.open) return;
      const { order, request, canApprove, canReject, canWithdraw } = data;
      body.innerHTML = cancellationReviewHtml(data, { h, money, stamp });
      body.scrollTop = 0;
      const buttons = dialog.querySelector('[data-review-buttons]');
      buttons.hidden = request.status !== 'PENDING' || !(canApprove || canReject || canWithdraw);
      if (buttons.hidden) return;
      const holder = body.querySelector('[data-review-customer]');
      if (holder && !order.customerId) chooseCustomer(holder, order);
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

  function chooseCustomer(holder, order) {
    holder.innerHTML = `<label class="field"><span>Cari profil pelanggan (nama atau WhatsApp)</span>
      <input class="cancellation-review-input" type="search" data-customer-search autocomplete="off" maxlength="200"></label>
      <div data-customer-options role="group" aria-label="Profil pelanggan"></div><p class="cancellation-feedback" data-customer-search-error role="alert"></p>`;
    const search = holder.querySelector('input'), options = holder.querySelector('[data-customer-options]');
    const searchError = holder.querySelector('[data-customer-search-error]');
    let query = 0, timer, selection, displayed = [];
    const draw = (rows, empty = '') => {
      displayed = selection && !rows.some(row => row.id === selection.id) ? [selection, ...rows] : rows;
      options.innerHTML = displayed.map(row => `<label class="cancellation-review-option">
        <input type="radio" name="approval-customer" value="${h(row.id)}"${selection?.id === row.id ? ' checked' : ''}>
        <span><strong>${h(row.name)}</strong><small>${h(row.phone)}</small></span></label>`).join('') || empty;
    };
    options.onchange = event => {
      if (event.target.name === 'approval-customer') {
        selection = displayed.find(row => row.id === event.target.value);
        holder.parentElement.querySelector('[data-review-customer-feedback]').textContent = '';
      }
    };
    const update = async current => {
      const value = search.value.trim();
      searchError.textContent = '';
      if (!value) { draw([]); return; }
      try {
        const filter = /^[+\d(). -]+$/.test(value) ? 'phone' : 'name';
        const params = new URLSearchParams({ [filter]: value, exactIdentifier: value });
        const result = await api('/api/customers/suggestions?' + params);
        if (current === query && holder.isConnected) draw(result.rows || [], '<p class="cancellation-muted">Profil pelanggan belum ditemukan.</p>');
      } catch (error) { if (current === query && holder.isConnected) searchError.textContent = error.message; }
    };
    search.oninput = () => {
      clearTimeout(timer);
      const current = ++query;
      timer = setTimeout(() => void update(current), 250);
    };
    if (can('customers.create')) {
      const create = document.createElement('details');
      create.className = 'cancellation-review-details';
      create.innerHTML = `<summary><img src="/invoice-assets/chevron.svg" alt="">Buat profil pelanggan</summary>
        <form class="cancellation-review-profile">
          <label class="field"><span>Nama</span><input class="cancellation-review-input" name="name" autocomplete="name" required maxlength="200"></label>
          <label class="field"><span>WhatsApp</span><input class="cancellation-review-input" name="phone" type="tel" autocomplete="tel" required maxlength="30"></label>
          <button type="submit" class="secondary">Simpan Profil</button><p class="cancellation-feedback" role="alert"></p>
        </form>`;
      holder.append(create);
      const form = create.querySelector('form');
      let requestId = crypto.randomUUID();
      form.onsubmit = async event => {
        event.preventDefault();
        const submit = form.querySelector('button'), feedback = form.querySelector('[role=alert]');
        if (submit.disabled) return;
        const values = Object.fromEntries(new FormData(form));
        if (!matchesCustomerIdentity(order.customerName, order.phone, values)) {
          feedback.textContent = 'Isi nama dan WhatsApp sesuai dengan identitas invoice.';
          return;
        }
        submit.disabled = true;
        feedback.textContent = '';
        try {
          const created = await api('/api/customers', post({ ...values, requestId }));
          if (!holder.isConnected) return;
          clearTimeout(timer);
          query++;
          selection = created;
          draw([created]);
          holder.parentElement.querySelector('[data-review-customer-feedback]').textContent = '';
          create.open = false;
          form.reset();
          requestId = crypto.randomUUID();
        } catch (error) {
          if (error.code === 'CUSTOMER_MATCH_REQUIRED' || /pelanggan dengan nama dan WhatsApp yang sama sudah tersedia/i.test(error.message)) {
            clearTimeout(timer);
            search.value = values.name;
            if (error.matches?.length) { query++; draw(error.matches); }
            else void update(++query);
            feedback.textContent = 'Profil pelanggan sudah tersedia atau mirip. Periksa dan pilih profil yang sesuai dari hasil pencarian.';
          } else feedback.textContent = error.message;
        }
        finally { submit.disabled = false; }
      };
    }
    search.value = order.phone || order.customerName || '';
    void update(++query);
  }

  function showDecision({ model, body, buttons, decision, order, request, redo }) {
    const { dialog, id } = model, approved = decision === 'APPROVED';
    const holder = body.querySelector('[data-review-customer]');
    const customerFeedback = body.querySelector('[data-review-customer-feedback]');
    const action = approved ? 'Konfirmasi Pembatalan' : decision === 'REJECTED' ? 'Konfirmasi Penolakan' : 'Konfirmasi Penarikan';
    buttons.innerHTML = `<form data-decision-form>${approved
      ? '<div class="cancellation-review-confirm"><strong>Konfirmasi kredit Deposit</strong><strong>' + money(request.estimatedDeposit) + '</strong></div>'
      : '<label class="field"><span>Alasan ' + (decision === 'REJECTED' ? 'penolakan' : 'penarikan') + '</span><textarea name="reason" required rows="3" maxlength="1000"></textarea></label>'}
      <p class="cancellation-feedback" data-review-transaction-feedback role="alert"></p>
      <div class="notification-center-actions"><button type="button" class="secondary" data-back>Kembali</button>
        <button type="submit" class="${approved ? 'primary cancellation-review-destructive' : 'secondary cancellation-danger'}">${action}</button></div></form>`;
    const back = buttons.querySelector('[data-back]');
    back.onclick = redo;
    const form = buttons.querySelector('form');
    const transactionFeedback = form.querySelector('[data-review-transaction-feedback]');
    form.onsubmit = async event => {
      event.preventDefault();
      if (dialog.dataset.busy) return;
      transactionFeedback.textContent = '';
      if (customerFeedback) customerFeedback.textContent = '';
      const reason = form.elements.reason?.value.trim();
      if (!approved && !reason) { transactionFeedback.textContent = 'Isi alasan terlebih dahulu.'; return; }
      const customerId = holder?.querySelector('[name="approval-customer"]:checked')?.value;
      if (approved && holder && !order.customerId && !customerId) {
        customerFeedback.textContent = 'Pilih profil pelanggan terlebih dahulu.';
        holder.querySelector('[data-customer-search]')?.focus();
        customerFeedback.scrollIntoView({ block: 'nearest' });
        return;
      }
      const submit = form.querySelector('[type=submit]');
      dialog.dataset.busy = 'true';
      form.setAttribute('aria-busy', 'true');
      submit.disabled = back.disabled = true;
      submit.textContent = 'Memproses…';
      try {
        const result = await api('/api/cancellations/' + id + '/decision', post({ decision, reason, confirmed: approved,
          expectedDeposit: request.estimatedDeposit, customerId: approved ? customerId : undefined }));
        const success = result.depositCreditAmount > 0 ? 'Pesanan berhasil dibatalkan dan Deposit pelanggan telah diperbarui.' : 'Pesanan berhasil dibatalkan.';
        toast(approved ? success : decision === 'REJECTED' ? 'Pengajuan ditolak.' : 'Pengajuan ditarik.');
        await renderReview(model);
      } catch (error) {
        const feedback = customerFeedback && error.code?.startsWith('CANCELLATION_CUSTOMER_') ? customerFeedback : transactionFeedback;
        feedback.textContent = error.message;
        feedback.scrollIntoView({ block: 'nearest' });
      } finally {
        delete dialog.dataset.busy;
        form.removeAttribute('aria-busy');
        submit.disabled = back.disabled = false;
        submit.textContent = action;
      }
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
