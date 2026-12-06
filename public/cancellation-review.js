import { CANCELLATION_LABELS, CANCELLATION_REASONS } from './cancellation-rules.js';
import { invoiceItemHeading } from './invoice-detail.js';
import { itemDesignLabel, itemQuantityLabel, productionStatusLabel } from './item-workflow.js';
import { productionSpecification } from './project-item.js';

export function cancellationReviewHtml({ order, request, financial, canApprove }, { h, money, stamp }) {
  const pending = request.status === 'PENDING';
  const credit = pending ? request.estimatedDeposit : request.depositCreditAmount;
  const row = (label, value, className = '') => `<div><dt>${h(label)}</dt><dd${className ? ` class="${className}"` : ''}>${value}</dd></div>`;
  const invoice = [
    ['Invoice', order.code], ['Customer', order.customerName], ['Tanggal invoice', stamp(order.createdAt)],
    ['Pengaju', request.requestedByName], ['Waktu pengajuan', stamp(request.requestedAt)]
  ].map(([label, value]) => row(label, h(value ?? '—'))).join('');
  const payment = [
    ['Total invoice', order.total], ['Diskon', order.invoiceDiscount?.amount], ['Pembayaran diterima', financial.cash],
    ['Deposit digunakan', financial.deposit], ['Potongan pajak aktual', financial.withheld],
    ['Sisa tagihan', request.status === 'APPROVED' ? 0 : Math.max(0, order.total - order.paidAmount)]
  ].map(([label, value]) => row(label, money(value))).join('');
  const items = order.items.map((item, index) => {
    const status = item.status || order.status;
    const parts = productionSpecification(item).split(' · ').filter(Boolean);
    const quantity = itemQuantityLabel(item);
    if (quantity && !parts.some(part => part.toLowerCase() === quantity.toLowerCase())) parts.splice(1, 0, quantity);
    for (const finishing of item.finishing || []) {
      if (finishing.name && !parts.some(part => part.toLowerCase().includes(finishing.name.toLowerCase()))) parts.push(finishing.name);
    }
    const details = [item.designPic && h(item.designPic), itemDesignLabel(item) && money(item.fileServiceTotal || item.templateDesignTotal)].filter(Boolean).join(' · ');
    return `<article class="invoice-item">${invoiceItemHeading(item, index, status, productionStatusLabel(status), h)}
      <p>${h(parts.join(' · '))}</p>${details ? `<p class="cancellation-muted">${details}</p>` : ''}</article>`;
  }).join('');
  return `<dl class="cancellation-review-rows cancellation-review-group" aria-label="Informasi invoice">${invoice}
    ${row('Status', h(CANCELLATION_LABELS[request.status]), pending ? 'cancellation-review-pending' : request.status === 'APPROVED' ? 'invoice-cancelled' : '')}</dl>
  <section class="cancellation-review-reason" aria-label="Alasan Pembatalan">
    <span>Alasan Pembatalan</span><strong>${h(CANCELLATION_REASONS[request.reasonCategory] || request.reasonCategory)}</strong>
    ${request.reason?.trim() ? `<p>${h(request.reason)}</p>` : ''}
  </section>
  <section class="cancellation-review-group cancellation-review-section" aria-label="Ringkasan Pembayaran">
    <h3>Ringkasan Pembayaran</h3>
    <dl class="cancellation-review-rows cancellation-review-amounts">${payment}</dl>
    <dl class="cancellation-review-rows cancellation-review-credit">${row(pending ? 'Estimasi kredit Deposit' : 'Deposit dikreditkan', money(credit))}</dl>
    ${request.depositMovementIds?.length ? `<p class="cancellation-muted">Mutasi Deposit ${request.depositMovementIds.map(h).join(', ')}</p>` : ''}
  </section>
  <section class="cancellation-review-group cancellation-review-section" aria-label="Daftar produk">
    <h3>Daftar Produk</h3><div class="invoice-items">${items}</div>
  </section>
  <details class="cancellation-review-group cancellation-review-details">
    <summary><img src="/invoice-assets/chevron.svg" alt="">Riwayat Pesanan</summary>
    <ul>${order.timeline.map(entry => `<li>${h(stamp(entry.createdAt))} · ${h(entry.message)}</li>`).join('')}</ul>
    ${request.decidedAt ? `<p>${h(request.decidedByName)} · ${h(stamp(request.decidedAt))}${request.decisionReason ? ' · ' + h(request.decisionReason) : ''}</p>` : ''}
  </details>
  ${pending && canApprove && credit > 0 ? `<section class="cancellation-review-group cancellation-review-section" aria-label="Penerima Deposit">
    <h3>Penerima Deposit</h3>
    <p class="cancellation-muted">${order.customerId ? 'Deposit akan dikreditkan ke profil pelanggan yang tertaut pada invoice.' : 'Pilih profil dengan nama dan WhatsApp yang sesuai dengan invoice.'}</p>
    <div data-review-customer></div><p class="cancellation-feedback" data-review-customer-feedback role="alert"></p>
  </section>` : ''}`;
}
