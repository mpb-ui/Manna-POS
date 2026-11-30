import { parseStockBarcode, POS_STOCK_NOTICE, SCAN_REASONS, scanMaterialInfo, scanModeLabel, scanQuantityStep, scanTotals,
  scanItemId, signalStockUpdate, stockAmount, stockNumber, stockScanAccess, stockUpdatedKey } from "./stock-scan-rules.js";
import { acceptsScan, deliberateClick, needsScanReason, resetScan, reviewScan, scanDraft, scanProblem, selectScanMode,
  setScanQuantity, setScanReason, stageScannedMaterial, stockAfterScan, updateScanReview } from "./stock-scan-machine.js";
import { createStockScanSession, escapeScanText as h, scanPendingKey } from "./stock-scan-session.js";
import { ACTUAL_STOCK_SETUP, inventoryNotice } from "./inventory-cycle.js";

const get = id => document.getElementById(id);
const reader = get("barcode-input");
const dialog = get("scan-dialog");
const note = get("scan-note");
const list = get("scan-draft-list");
const modeButtons = document.querySelectorAll(".scan-modes button");
const confirm = get("review-confirm");
const retry = get("catalog-retry");
const reviewTitle = get("review-title");
const staffName = get("scan-staff");
const finish = get("scan-review");
const catalog = new Map();
const controls = new Map();
const draft = scanDraft();
const frames = [];
const reasonOptions = selected => '<option value="">Pilih alasan</option>' + Object.entries(SCAN_REASONS)
  .map(([code, label]) => `<option value="${code}" ${selected === code ? "selected" : ""}>${label}</option>`).join("");
get("review-apply-reason").innerHTML = reasonOptions();
get("scan-pos-notice").textContent = get("review-pos-notice").textContent = POS_STOCK_NOTICE;
let ready = false;
let reading = false;
let identityVersion = 0;
let pending = null;
let inventory = { status: "NORMAL" };
let lastInventoryCheck = 0;
let registeredDraft = null;
const opening = () => inventory.status === ACTUAL_STOCK_SETUP;
const draftStorageKey = userId => `manna-stock-scan-draft:${userId}`;

const session = createStockScanSession("scan", { onReady, onReset, onError: error => message(error, "error") });

function message(text, tone = "info") {
  const node = get("scan-message");
  node.textContent = text;
  node.dataset.tone = tone;
}

function reviewMessage(text, tone = "error") {
  const node = get("review-message");
  node.textContent = text;
  node.hidden = !text;
  node.dataset.tone = tone;
}

function focusReader() {
  if (!reader.disabled && !dialog.open) reader.focus({ preventScroll: true });
}

function connectionStatus() {
  const online = get("scan-online");
  online.textContent = navigator.onLine ? "Terhubung" : "Koneksi terputus";
  online.dataset.status = navigator.onLine ? "good" : "bad";
  const indicator = get("scan-ready");
  if (pending || dialog.open) indicator.textContent = "Scan dijeda";
  else if (reading) indicator.textContent = "Memproses barcode";
  else if (!ready || !navigator.onLine) indicator.textContent = "Scanner belum siap";
  else if (document.activeElement === reader) indicator.textContent = "Siap scan";
  else indicator.textContent = "Fokuskan input scanner";
  indicator.dataset.status = indicator.textContent === "Siap scan" ? "good" : "";
}

function renderTotals() {
  get("scan-quantity-totals").textContent = scanTotals(draft.items.values()) || "—";
}

function render() {
  const available = ready && navigator.onLine && acceptsScan(draft) && !pending && !reading;
  reader.disabled = !ready || !navigator.onLine || !acceptsScan(draft) || Boolean(pending);
  modeButtons.forEach(button => {
    button.hidden = (button.dataset.mode === "OPENING") !== opening();
    button.disabled = !available;
    button.setAttribute("aria-pressed", String(button.dataset.mode === draft.direction));
  });
  const notice = get("scan-inventory-notice");
  notice.hidden = !inventoryNotice(inventory.status);
  notice.textContent = `${inventoryNotice(inventory.status)}${inventory.progress ? ` ${inventory.progress.counted} dari ${inventory.progress.total} SKU sudah dihitung.` : ""}`;
  const staffLabel = draft.staff?.name || "Untuk mengisi, scan barcode staff";
  if (staffName.textContent !== staffLabel) staffName.textContent = staffLabel;
  staffName.classList.toggle("assigned", Boolean(draft.staff));
  finish.disabled = !available || !draft.items.size || !draft.staff;
  get("scan-cancel").disabled = !acceptsScan(draft) || Boolean(pending) || (!draft.direction && !draft.staff) || reading;
  note.disabled = !acceptsScan(draft) || Boolean(pending);
  const rows = [...draft.items.values()];
  list.innerHTML = rows.length ? `<ul class="scan-rows">${rows.map(row => {
    const id = h(scanItemId(row)), minimum = draft.direction === "OPENING" ? 0 : scanQuantityStep(row);
    return `<li class="scan-row${scanItemId(row) === draft.activeId ? " active" : ""}">
    <div><strong>${h(row.name)}</strong><span class="muted">${h(scanMaterialInfo(row))}</span>${needsScanReason(draft, row) && row.reason ? `<span class="muted">${h(SCAN_REASONS[row.reason])}</span>` : ""}</div>
    <div class="balance"><span class="muted">Saldo</span><strong class="${row.balance < 0 ? "negative" : ""}">${row.unavailable ? "—" : h(stockAmount(row.balance, row.unit))}</strong></div>
    <div class="scan-quantity">
      <div class="scan-stepper">
        <button type="button" data-quantity-step="-1" aria-label="Kurangi jumlah ${h(row.unit)} ${h(row.name)}" ${!available || row.quantity <= (minimum === 0 ? 0 : 1) ? "disabled" : ""}>−</button>
        <input id="scan-quantity-${id}" type="number" min="${minimum}" step="${scanQuantityStep(row)}" inputmode="${scanQuantityStep(row) === 1 ? "numeric" : "decimal"}" value="${h(row.invalidQuantity ?? row.quantity)}" data-quantity="${id}" aria-label="Jumlah ${h(row.unit)} ${h(row.name)}" aria-invalid="${row.invalidQuantity !== undefined}" ${!available ? "disabled" : ""}>
        <button type="button" data-quantity-step="1" aria-label="Tambah jumlah ${h(row.unit)} ${h(row.name)}" ${!available || row.quantity >= Number.MAX_SAFE_INTEGER ? "disabled" : ""}>+</button>
      </div>
    </div>
    <button class="scan-remove" type="button" data-remove="${id}" aria-label="Hapus ${h(row.name)} dari draft" ${!available ? "disabled" : ""}>×</button>
  </li>`; }).join("")}</ul>` : '<p class="scan-empty">Bahan yang dipindai akan muncul di sini.</p>';
  get("scan-kind-count").textContent = `${rows.length} jenis bahan`;
  get("scan-pos-notice").hidden = !rows.some(row => needsScanReason(draft, row));
  renderTotals();
  connectionStatus();
}

function applyQuantity(input, quantity) {
  const id = input.dataset.quantity;
  const item = draft.items.get(id);
  // Keep the controls mounted when a manual edit is committed during a stepper click.
  try {
    setScanQuantity(draft, id, quantity);
    input.value = item.quantity;
    list.querySelector(".scan-row.active")?.classList.remove("active");
    input.closest(".scan-row").classList.add("active");
    message("");
  } catch (error) {
    item.invalidQuantity = input.value;
    message(error.message, "error");
  }
  input.setAttribute("aria-invalid", String(item.invalidQuantity !== undefined));
  const [decrement, increment] = input.parentElement.querySelectorAll("[data-quantity-step]");
  decrement.disabled = item.quantity <= (draft.direction === "OPENING" ? 0 : 1);
  increment.disabled = item.quantity >= Number.MAX_SAFE_INTEGER;
  renderTotals();
}

function updateReviewControls() {
  const submitting = draft.phase === "SUBMITTING";
  const rows = [...draft.items.values()];
  const needsReason = rows.some(row => needsScanReason(draft, row));
  const editReasons = needsReason && !pending && !submitting;
  const editNote = editReasons && rows.some(row => needsScanReason(draft, row) && row.reason === "OTHER");
  get("review-pos-notice").hidden = !needsReason;
  get("review-reason-tools").hidden = !editReasons || rows.filter(row => needsScanReason(draft, row)).length < 2;
  get("review-note-field").hidden = !editNote;
  const reviewNote = get("review-note");
  reviewNote.textContent = note.value.trim();
  reviewNote.hidden = editNote || !reviewNote.textContent;
  const problem = !pending && scanProblem(draft, { requireReasons: true, note: note.value });
  get("review-validation").textContent = problem || "";
  confirm.disabled = submitting || !navigator.onLine || (!pending && (!draft.staff || Boolean(problem)));
}

function renderReview() {
  reviewTitle.textContent = `Konfirmasi ${scanModeLabel(draft.direction)}`;
  const rows = [...draft.items.values()];
  get("review-summary").textContent = [
    draft.staff && `Staff ${draft.staff.name}`,
    `${rows.length} jenis bahan`,
    scanTotals(rows)
  ].filter(Boolean).join(" · ");
  const incoming = draft.direction === "IN";
  const count = draft.direction === "OPENING";
  const sign = count ? "" : incoming ? "+" : "−";
  const submitting = draft.phase === "SUBMITTING";
  get("review-items").innerHTML = `<ul class="review-rows">${rows.map(row => `<li class="review-row">
    <div><strong>${h(row.name)}</strong><span class="muted">${h(scanMaterialInfo(row))}</span>${incoming || count ? ""
      : needsScanReason(draft, row) && !pending && !submitting
        ? `<select data-review-reason="${h(row.materialId)}" aria-label="Alasan pengeluaran ${h(row.name)}">${reasonOptions(row.reason)}</select>`
        : `<span class="muted">${h(row.stockMethod === "ROLL" ? "Buka Roll Baru" : SCAN_REASONS[row.reason] || "")}</span>`}</div>
    <div class="review-numbers"><strong class="${count ? "" : incoming ? "positive" : "negative"}">${sign}${h(stockAmount(row.quantity, row.unit))}</strong><span class="muted">${row.unavailable ? h(row.unavailable) : `Saldo ${stockNumber(row.balance)} → ${h(stockAmount(stockAfterScan(draft.direction, row), row.unit))}`}</span></div>
  </li>`).join("")}</ul>`;
  get("review-cancel").disabled = submitting || Boolean(pending);
  get("review-edit").hidden = submitting || Boolean(pending);
  confirm.textContent = submitting ? "Menyimpan…" : pending ? "Cek & ulangi" : "Konfirmasi";
  get("review-note-input").value = note.value;
  updateReviewControls();
  if (!dialog.open) {
    dialog.showModal();
    reviewTitle.focus();
  }
  connectionStatus();
}

function cancel() {
  if (pending || draft.phase === "SUBMITTING") return;
  if (dialog.open) dialog.close();
  resetScan(draft);
  if (opening()) draft.direction = "OPENING";
  void releaseDraft();
  frames.length = 0;
  note.value = "";
  reader.value = "";
  message("Scan dibatalkan.");
  render();
  focusReader();
}

function openReview() {
  reviewScan(draft);
  render();
  reviewMessage("");
  renderReview();
}

function onReset() {
  identityVersion++;
  ready = false;
  reading = false;
  frames.length = 0;
  pending = null;
  registeredDraft = null;
  inventory = { status: "NORMAL" };
  lastInventoryCheck = 0;
  catalog.clear();
  controls.clear();
  resetScan(draft);
  reader.value = "";
  note.value = "";
  message("");
  if (dialog.open) dialog.close();
  render();
}

function savedPending(userId) {
  const raw = localStorage.getItem(scanPendingKey(userId));
  return raw ? JSON.parse(raw) : null;
}

function restorePending(saved) {
  pending = saved;
  resetScan(draft, "ERROR");
  draft.direction = saved.body.direction;
  draft.staff = saved.staff || null;
  draft.items = new Map(saved.items.map(item => [scanItemId(item), { stockMethod: "ROLL", unit: "roll", ...item }]));
  note.value = saved.body.note;
  render();
  reviewMessage("Hasil penyimpanan sebelumnya belum diketahui. Periksa dengan ID transaksi yang sama.");
  renderReview();
}

function onReady(user) {
  get("scan-print").hidden = !stockScanAccess(user).print;
  try {
    const saved = savedPending(user.id);
    if (saved) restorePending(saved);
    else if (sessionStorage.getItem(draftStorageKey(user.id))) void releaseDraft(sessionStorage.getItem(draftStorageKey(user.id)));
  } catch {
    message("Penyimpanan browser tidak tersedia. Periksa izin browser sebelum mengonfirmasi.", "error");
  }
  loadControls();
}

async function refreshInventory() {
  const version = identityVersion;
  const next = await session.api("/api/stock/scan/inventory-cycle");
  if (identityVersion !== version) return;
  const changed = next.id !== inventory.id || next.status !== inventory.status;
  inventory = next;
  lastInventoryCheck = Date.now();
  if (!changed) return;
  catalog.clear();
  if (pending || draft.items.size) return;
  if (opening()) selectScanMode(draft, "OPENING");
  else if (draft.direction === "OPENING") resetScan(draft);
}

async function registerDraft() {
  if (!inventory.id || !["TESTING", ACTUAL_STOCK_SETUP].includes(inventory.status) || registeredDraft) return;
  const id = crypto.randomUUID(), userId = session.user().id, version = identityVersion;
  sessionStorage.setItem(draftStorageKey(userId), id);
  await session.api("/api/stock/scan/draft", { method: "POST", body: JSON.stringify({ id, sessionId: inventory.id, status: inventory.status }) });
  if (version === identityVersion) registeredDraft = id;
}

async function releaseDraft(id = registeredDraft) {
  if (!session.user()) return;
  const userId = session.user().id;
  if (!id) {
    try { id = sessionStorage.getItem(draftStorageKey(userId)); } catch { return; }
  }
  if (!id) return;
  if (registeredDraft === id) registeredDraft = null;
  try {
    await session.api("/api/stock/scan/draft", { method: "POST", body: JSON.stringify({ id, release: true }), keepalive: true });
    if (sessionStorage.getItem(draftStorageKey(userId)) === id) sessionStorage.removeItem(draftStorageKey(userId));
  } catch (error) { message(`Draft pemindai belum dapat ditutup. Muat ulang saat koneksi pulih. ${error.message}`, "error"); }
}

async function loadControls() {
  const version = identityVersion;
  message("Menyiapkan Stock Scan…");
  retry.hidden = true;
  try {
    const [result] = await Promise.all([session.api("/api/stock/scan/controls"), refreshInventory()]);
    if (identityVersion !== version) return;
    controls.clear();
    result.controls.forEach(control => controls.set(control.code, control));
    ready = true;
    message("");
  } catch (error) {
    if (identityVersion !== version) return;
    retry.hidden = false;
    message(error.message || "Stock Scan belum siap.", "error");
  }
  if (identityVersion === version) {
    render();
    focusReader();
  }
}

async function handleBarcode(code) {
  const version = identityVersion;
  if (!draft.items.size && Date.now() - lastInventoryCheck > 5000) await refreshInventory();
  if (version !== identityVersion) return;
  const token = parseStockBarcode(code, controls) || (opening() ? { type: "material", value: code } : null);
  if (!token) throw new Error("Barcode tidak dikenal. Gunakan label numerik Stock Scan.");
  if (token.type === "command") {
    if (token.value === "CANCEL") return cancel();
    if (token.value === "REVIEW") return openReview();
    if (opening()) throw new Error("Saldo Awal Operasional sedang aktif.");
    selectScanMode(draft, token.value);
    message(`Mode ${scanModeLabel(draft.direction)} aktif.`);
    return;
  }
  if (token.type === "quantity") {
    setScanQuantity(draft, draft.activeId, token.value);
    message(`Jumlah bahan aktif diatur ke ${stockAmount(token.value, draft.items.get(draft.activeId).unit)}.`);
    return;
  }
  if (token.type === "reason") {
    setScanReason(draft, draft.activeId, token.value);
    message(`Alasan bahan aktif diatur ke ${SCAN_REASONS[token.value]}.`);
    return;
  }
  if (token.type === "staff") {
    const version = identityVersion;
    draft.staff = null;
    const { staff } = await session.api(`/api/stock/scan/staff/${encodeURIComponent(token.value)}`);
    if (version !== identityVersion) return;
    draft.staff = { name: staff.name, role: staff.role, barcode: token.value };
    message("");
    return;
  }
  if (!draft.direction) throw new Error("Pilih atau scan Stok Masuk / Keluar terlebih dahulu.");
  let material = opening() ? null : catalog.get(token.value);
  if (!material) {
    ({ material } = await session.api(`/api/stock/scan/${opening() ? "opening" : "catalog"}/${encodeURIComponent(token.value)}`));
    if (version !== identityVersion) return;
    if (!opening()) catalog.set(token.value, material);
  }
  if (material.counted) throw new Error(`${material.name} sudah dihitung. Koreksi saldo awal tersedia di Stok Bahan.`);
  await registerDraft();
  if (version !== identityVersion) return;
  const alreadyStaged = draft.items.has(scanItemId(material));
  stageScannedMaterial(draft, material);
  message(`${material.name} ${alreadyStaged ? "aktif kembali" : "terbaca"}.`);
}

function makePending() {
  const items = [...draft.items.values()];
  const count = draft.direction === "OPENING";
  return {
    body: {
      requestId: crypto.randomUUID(),
      direction: draft.direction,
      staffBarcode: draft.staff.barcode,
      ...(count ? { sessionId: inventory.id, draftId: registeredDraft } : inventory.id ? {
        inventoryStatus: inventory.status, inventorySessionId: inventory.id, draftId: registeredDraft
      } : {}),
      items: items.map(({ key, materialId, barcode, quantity, version, reason }) => count ? { key, barcode, quantity, version }
        : { materialId, barcode, quantity, version, reason }),
      note: note.value.trim()
    },
    items,
    staff: draft.staff
  };
}

function resolvePending(userId, outcome) {
  if (savedPending(userId)?.body.requestId === outcome.body.requestId) localStorage.removeItem(scanPendingKey(userId));
  pending = null;
}

async function submitReview(event) {
  if (!deliberateClick(event) || confirm.disabled || !dialog.open || !session.user()) return;
  const { id } = session.user();
  const version = identityVersion;
  const retrying = Boolean(pending);
  const attempted = pending;
  draft.phase = "SUBMITTING";
  renderReview();
  async function submit() {
    if (version !== identityVersion) return;
    let stored;
    try {
      const existing = savedPending(id);
      if (existing && existing.body.requestId !== attempted?.body.requestId) return restorePending(existing);
      stored = existing || attempted || makePending();
      localStorage.setItem(scanPendingKey(id), JSON.stringify(stored));
    } catch {
      draft.phase = retrying ? "ERROR" : "REVIEW";
      reviewMessage("Penyimpanan browser tidak tersedia. Transaksi belum dikirim.");
      renderReview();
      return;
    }
    pending = stored;
    try {
      const count = stored.body.direction === "OPENING";
      const response = await session.api(`/api/stock/scan/${count ? "opening" : "commit"}`, { method: "POST", body: JSON.stringify(stored.body) });
      if (version !== identityVersion) return;
      if (response.requestId !== stored.body.requestId || !response.groupId || !response.movements?.length) throw new Error("Server belum mengirim bukti transaksi.");
      resolvePending(id, stored);
      void releaseDraft(stored.body.draftId);
      for (const movement of response.movements) {
        const item = draft.items.get(movement.materialId);
        if (item?.barcode && !response.replayed) catalog.set(item.barcode, { ...item, balance: movement.balance, version: movement.balanceVersion });
      }
      dialog.close();
      resetScan(draft, "SUCCESS");
      if (opening()) draft.direction = "OPENING";
      note.value = "";
      reader.value = "";
      signalStockUpdate();
      render();
      focusReader();
      message(`${scanModeLabel(response.direction)} tersimpan. ${scanTotals(response.movements, row => count ? row.balance : Math.abs(row.change))} tercatat di Mutasi Stok.`, "success");
      if (count) void refreshInventory().then(render).catch(() => {});
    } catch (error) {
      if (version !== identityVersion) return;
      if (["SCAN_LEGACY_EXPIRED", "INVENTORY_SCAN_PERIOD", "INVENTORY_DRAFT", "INVENTORY_STOCK_PAUSED", "INVENTORY_OPENING_SKU", "INVENTORY_OPENING_CHANGED"].includes(error.code)) {
        resolvePending(id, stored);
        cancel();
        void releaseDraft(stored.body.draftId);
        void refreshInventory().then(render).catch(() => {});
        message(error.message, "error");
        return;
      }
      if (["SCAN_STAFF_REQUIRED", "SCAN_STAFF_INVALID"].includes(error.code)) {
        resolvePending(id, stored);
        draft.staff = null;
        draft.phase = "SCANNING";
        dialog.close();
        message(error.message, "error");
        render();
        focusReader();
        return;
      }
      if (["SCAN_REVIEW_CHANGED", "SCAN_INPUT"].includes(error.code)) {
        resolvePending(id, stored);
        updateScanReview(draft, error.materials || []);
        for (const { materialId, current } of error.materials || []) {
          if (current?.barcode) catalog.set(current.barcode, current);
          else catalog.delete(draft.items.get(materialId)?.barcode);
        }
        reviewMessage(error.message);
      } else {
        draft.phase = "ERROR";
        reviewMessage(error.status ? `${error.message} Cek ulang dengan ID transaksi yang sama.` : "Hasil penyimpanan belum diketahui. Cek ulang dengan ID transaksi yang sama saat koneksi pulih.");
      }
      render();
      renderReview();
    }
  }
  try {
    if (navigator.locks) await navigator.locks.request(scanPendingKey(id), submit);
    else await submit();
  } catch (error) {
    if (version !== identityVersion) return;
    draft.phase = pending ? "ERROR" : "REVIEW";
    reviewMessage(error.message);
    renderReview();
  }
}

reader.addEventListener("keydown", async event => {
  if (event.key !== "Enter" || event.isComposing) return;
  event.preventDefault();
  if (event.repeat || !acceptsScan(draft) || pending || !ready) return;
  const code = reader.value;
  reader.value = "";
  if (!code.trim()) return;
  if (frames.length >= 20) {
    message("Scanner masih memproses antrean. Pindai ulang kode terakhir setelah siap.", "error");
    return;
  }
  frames.push(code);
  if (reading) return;
  const version = identityVersion;
  reading = true;
  connectionStatus();
  try {
    while (frames.length && identityVersion === version && acceptsScan(draft) && !pending) {
      try { await handleBarcode(frames.shift()); }
      catch (error) { if (identityVersion === version) message(error.message, "error"); }
    }
  }
  finally {
    if (identityVersion === version) {
      frames.length = 0;
      reading = false;
      render();
      focusReader();
    }
  }
});

reader.addEventListener("focus", connectionStatus);
reader.addEventListener("blur", () => queueMicrotask(connectionStatus));
modeButtons.forEach(button => button.onclick = () => {
  if (reading) return;
  try { selectScanMode(draft, button.dataset.mode); message(`Mode ${scanModeLabel(draft.direction)} aktif.`); }
  catch (error) { message(error.message, "error"); }
  render();
  focusReader();
});
list.onchange = event => {
  const input = event.target;
  if (!input.dataset.quantity || !acceptsScan(draft) || reading) return;
  applyQuantity(input, input.valueAsNumber);
};
list.onclick = event => {
  const button = event.target.closest("button");
  if (!button || button.disabled || !acceptsScan(draft) || reading) return;
  const { quantityStep, remove } = button.dataset;
  if (quantityStep) {
    const input = button.parentElement.querySelector("[data-quantity]");
    const { quantity } = draft.items.get(input.dataset.quantity);
    applyQuantity(input, Number((quantity + Number(quantityStep)).toFixed(4)));
    if (event.detail > 0) focusReader();
  } else if (remove) {
    draft.items.delete(remove);
    if (!draft.items.size) void releaseDraft();
    if (draft.activeId === remove) draft.activeId = [...draft.items.keys()].at(-1);
    message("");
    render();
    focusReader();
  }
};
get("scan-cancel").onclick = () => { if (!reading) cancel(); };
get("review-cancel").onclick = cancel;
finish.onclick = () => {
  if (reading) return;
  try { openReview(); } catch (error) { message(error.message, "error"); }
};
get("review-edit").onclick = () => {
  if (pending) return;
  dialog.close();
  draft.phase = "SCANNING";
  render();
  focusReader();
};
dialog.oncancel = event => {
  event.preventDefault();
  if (draft.phase === "REVIEW") {
    dialog.close();
    draft.phase = "SCANNING";
    render();
    focusReader();
  }
};
dialog.addEventListener("keydown", event => {
  if (event.key === "Enter") event.preventDefault();
}, true);
get("review-items").onchange = event => {
  const input = event.target;
  if (!input.dataset.reviewReason || pending) return;
  setScanReason(draft, input.dataset.reviewReason, input.value);
  updateReviewControls();
};
get("review-apply-reason").onchange = event => {
  if (pending || !event.target.value) return;
  for (const item of draft.items.values()) if (needsScanReason(draft, item)) setScanReason(draft, item.materialId, event.target.value);
  event.target.value = "";
  renderReview();
};
get("review-note-input").oninput = event => {
  note.value = event.target.value;
  updateReviewControls();
};
confirm.onclick = submitReview;
retry.onclick = loadControls;
for (const event of ["online", "offline"]) window.addEventListener(event, () => {
  render();
  if (dialog.open) renderReview();
  if (event === "online") {
    if (session.user() && !ready) loadControls();
    else if (session.user() && !draft.items.size && !pending) void refreshInventory().then(render).catch(() => {});
    focusReader();
  }
});
window.addEventListener("storage", event => {
  const id = session.user()?.id;
  if (!id) return;
  if (event.key === stockUpdatedKey) {
    catalog.clear();
    if (!draft.items.size && !pending) void refreshInventory().then(render).catch(() => {});
  }
  if (event.key === scanPendingKey(id) && event.newValue && draft.phase !== "SUBMITTING" && !pending) {
    if (!draft.items.size) restorePending(JSON.parse(event.newValue));
    else message("Ada transaksi yang sedang diproses di tab lain. Periksa hasilnya sebelum mengonfirmasi draft ini.");
  }
});

window.addEventListener("focus", () => {
  if (session.user() && !reading && !draft.items.size && !pending) void refreshInventory().then(render).catch(() => {});
});
window.addEventListener("pagehide", () => {
  if (!pending && draft.phase !== "SUBMITTING") void releaseDraft();
});

render();
session.refreshSession();
