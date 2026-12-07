import { normalizedStockUnit, stockMethodLabel, stockSetupNeedsCount } from "./stock-methods.js";
import { compareMasterNames, createMasterFilters } from "./master-filters.js";
import { witaDay } from "./order-rules.js";
import { scanMaterialInfo, scanQuantityStep, signalStockUpdate, stockAmount, stockScanAccess, stockUpdatedKey } from "./stock-scan-rules.js";
import { reportOperationError } from "./toast.js";
import { ACTUAL_STOCK_SETUP, inventoryMovementLabel, inventoryRowKey } from "./inventory-cycle.js";
import { bindInventoryCycle, inventoryCycleHtml } from "./inventory-cycle-ui.js";
import { adjustStockTableHeader, captureStockScroll, updateStockRows } from "./stock-list.js";

const stockDateFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Makassar" });
const stockNumberFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });
const stockDateLabel = day => stockDateFormat.format(new Date(`${day}T00:00:00+08:00`));
const stockRowKey = stock => inventoryRowKey(stock) || `sku:${stock.sku}`;

export function createStockUi(c) {
  const h = c.escapeHtml;
  const units = ["m²", "m lari", "pcs", "lbr", "lembar", "kg", "pack", "rim", "set", "roll"];
  const unitOptions = (selected = "pcs") => [...new Set([...units, selected])].map(unit =>
    `<option value="${h(unit)}" ${unit === selected ? "selected" : ""}>${h(unit)}</option>`).join("");
  const methodOptions = method => [["UNIT", "Per Satuan"], ["ROLL", "Per Roll"]].map(([key, label]) =>
    `<option value="${key}" ${method === key ? "selected" : ""}>${label}</option>`).join("");
  const row = (label, control) => `<label class="material-field"><span>${label}</span>${control}</label>`;
  const number = (name, value, unit, attrs = "") => `<span class="input-with-unit"><input name="${name}" type="number" value="${h(value)}" ${attrs}><b ${unit ? "" : "data-physical-unit"} aria-hidden="true">${h(unit)}</b></span>`;
  const formatted = value => stockNumberFormat.format(Number(value ?? 0));
  const timestamp = value => value && Number.isFinite(Date.parse(value))
    ? c.dateFormat.format(new Date(value)).replace(/(\d{1,2})\.(\d{2})$/, "$1:$2") : "—";
  let stockView;
  let movementCategories = [];
  const listPreferences = createMasterFilters({
    identity: () => c.state.currentUser?.id,
    storageKey: "manna-stock-list-filters-v1"
  });
  const movementPreferences = createMasterFilters({
    identity: () => c.state.currentUser?.id,
    storage: () => globalThis.localStorage,
    storageKey: "manna-stock-movement-filters-v1"
  });
  const currentStockView = () => stockView?.page.isConnected && c.state.view === "stock" &&
    c.state.currentUser?.id === stockView.userId && c.can("stock.view") ? stockView : undefined;
  const dialogOpen = () => document.querySelector("dialog[open]");
  const navigation = document.querySelector(".top-navigation");
  const updateHeader = () => {
    const view = currentStockView();
    if (view) adjustStockTableHeader(view.wrap, navigation);
  };
  let headerFrame;
  const scheduleHeader = () => {
    if (!currentStockView() || headerFrame) return;
    headerFrame = requestAnimationFrame(() => { headerFrame = undefined; updateHeader(); });
  };
  const headerResize = new ResizeObserver(scheduleHeader);
  window.addEventListener("scroll", scheduleHeader, { passive: true });

  function unmount() {
    headerResize.disconnect();
    if (headerFrame) cancelAnimationFrame(headerFrame);
    headerFrame = undefined;
    stockView?.refreshRequest?.abort();
    stockView?.movements?.cancel();
    stockView = undefined;
  }

  async function refreshInventory(view) {
    while (view.refreshPending && view === currentStockView() && !dialogOpen()) {
      view.refreshPending = false;
      const controller = view.refreshRequest = new AbortController();
      let snapshot;
      try {
        snapshot = await c.api("/api/data-refresh?view=stock&section=inventory", {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])
        });
      } catch (error) {
        if (controller.signal.aborted || view.refreshPending) continue;
        throw error;
      } finally { view.refreshRequest = undefined; }
      if (view !== currentStockView()) return;
      if (dialogOpen()) { view.refreshPending = true; return; }
      // A save or another tab signalled a commit during this read.
      if (controller.signal.aborted || view.refreshPending) continue;
      if (!Array.isArray(snapshot.data?.inventory) || !Array.isArray(snapshot.data?.materials) || !snapshot.data?.inventoryCycle) {
        throw new Error("Data stok terbaru tidak lengkap.");
      }
      const restoreScroll = captureStockScroll(view.page, navigation);
      Object.assign(c.state, snapshot.data);
      view.updateList();
      view.updateCycle();
      restoreScroll(view.page);
      updateHeader();
      c.acceptRevision(snapshot.revision);
      view.movements.refresh();
      for (const key of view.updatedRows) {
        const affected = view.page.querySelector(`[data-stock-row="${CSS.escape(key)}"]`);
        affected?.classList.add("stock-row-updated");
      }
      view.updatedRows.clear();
    }
  }

  async function refreshStock({ changed = false } = {}) {
    const view = currentStockView();
    if (!view) return;
    if (changed || !view.refreshing) view.refreshPending = true;
    if (dialogOpen()) return;
    view.refreshing ||= refreshInventory(view).finally(() => { view.refreshing = undefined; });
    await view.refreshing;
  }

  function refreshInBackground(changed) {
    const view = currentStockView();
    refreshStock({ changed }).catch(error => {
      if (view && view === currentStockView()) c.toast(error.message, "error");
    });
  }
  window.addEventListener("storage", event => {
    if (event.key === stockUpdatedKey) refreshInBackground(true);
  });
  document.addEventListener("close", () => { if (currentStockView()?.refreshPending) refreshInBackground(); }, true);
  const canConfigureStock = () => c.can("stock.view") && c.can("stock.adjust") && c.can("master.materials");
  const countSnapshot = stock => ({
    expectedQuantity:Number(stock.quantity), expectedUnit:stock.unit, expectedMethod:stock.stockMethod, expectedUpdatedAt:stock.updatedAt
  });
  const countFields = () => [
    row("Hasil Hitung Fisik", number("stockOpeningBalance", "", "", 'min="0" step="any" required')),
    row("Alasan", '<input name="stockCountReason" required maxlength="250" placeholder="Contoh: Hitung fisik gudang">')
  ].join("");
  const stockSummary = (stock, label) => `<div class="stock-entry-summary"><span>${h(stock.productName)}</span><strong>${label} ${formatted(stock.quantity)} ${h(stock.unit)}</strong></div>`;
  const stockFooter = label => `<p class="stock-form-error" data-stock-form-error hidden></p><div class="form-footer sticky-form-footer"><button class="secondary" type="button" data-close-stock>Batal</button><button class="primary" type="submit">${label}</button></div>`;

  function bindSave(form, submit, key) {
    const feedback = form.querySelector("[data-stock-form-error]");
    form.querySelector("[data-close-stock]")?.addEventListener("click", () => c.dialog.close());
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.dataset.saving) return;
      form.dataset.saving = "true";
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      if (feedback) feedback.hidden = true;
      try {
        const notification = await submit(Object.fromEntries(new FormData(form)));
        if (key) c.toast.dismiss(key);
        if (notification) c.toast(notification);
      }
      catch (error) {
        const uncertain = key && (error instanceof TypeError || error.name === "TimeoutError" || error.status === 408 || error.status >= 500);
        reportOperationError(c.toast, c.dialog.open ? feedback : null, {
          key, persistent: uncertain,
          title: uncertain ? "Status perubahan stok belum pasti" : key ? "Perubahan stok gagal disimpan" : "Bahan gagal disimpan",
          description: uncertain ? "Periksa Mutasi Stok sebelum mencoba lagi." : error.message
        });
      }
      finally { delete form.dataset.saving; button.disabled = false; }
    };
  }

  async function refreshSavedStock(title, updatedKey) {
    const view = currentStockView();
    const restoreScroll = view && captureStockScroll(view.page, navigation);
    if (view) {
      if (updatedKey) view.updatedRows.add(updatedKey);
      view.refreshPending = true;
      view.refreshRequest?.abort();
    }
    c.dialog.close();
    restoreScroll?.(view.page);
    signalStockUpdate();
    try {
      await refreshStock({ changed: true });
      return title;
    } catch {
      return { type: "warning", title, description: "Saldo terbaru belum dapat dimuat.",
        actionLabel: "Muat saldo", onAction: () => refreshInBackground() };
    }
  }

  function openMaterialForm(material = null) {
    const method = material?.stockMethod || "UNIT";
    const stock = material && c.state.inventory.find(row => row.materialId === material.id);
    const allowCount = Boolean(stock && canConfigureStock());
    const input = (name, value, extra = "") => `<input name="${name}" value="${h(value ?? "")}" ${extra}>`;
    const detail = c.showMasterDialog(material ? "Edit Bahan" : "Tambah Bahan", `<form id="material-form" class="master-form" data-compact-master-form>
      <div class="material-fields">
        ${row("SKU Bahan", input("sku", material?.sku, "required"))}
        ${row("Nama Bahan", input("name", material?.name, "required"))}
        ${row("Kategori Bahan", `<select name="category" required>${[...(c.state.catalogOptions.materialCategories || [])].sort((a,b)=>a.localeCompare(b,"id")).map(category=>`<option value="${h(category)}" ${category === (material?.category || "Lainnya") ? "selected" : ""}>${h(category)}</option>`).join("")}</select>`)}
        ${row("Satuan Kalkulasi", `<select name="unit">${unitOptions(material?.unit)}</select>`)}
        ${material ? '<p class="product-note material-edit-note" data-calculation-note hidden>Periksa HPP per satuan baru dan takaran bahan pada produk terkait. Sistem tidak mengonversi nilainya.</p>' : ""}
        ${row("Harga Dasar / HPP", `<span class="material-cost"><b aria-hidden="true">Rp</b><input name="cost" type="number" min="0" step="any" value="${h(material?.cost ?? "")}"></span>`)}
        ${row("Metode Pencatatan Stok", `<select name="stockMethod">${methodOptions(method)}</select>`)}
        <div data-roll-width ${method === "ROLL" ? "" : "hidden"}>${row("Lebar Roll", number("rollWidthCm", material?.rollWidthCm ?? "", "cm", 'min="0.01" step="any" placeholder="110"'))}</div>
        ${row("Supplier", input("supplier", material?.supplier))}
        <div class="material-balances">
          ${row("Stok Minimum", number("minStock", material?.minStock || "", "", 'min="0" step="any"'))}
          ${material ? "" : row("Stok Awal", number("stock", "", "", 'min="0" step="any" placeholder="0"'))}
        </div>
        ${material ? `<div class="material-balances" data-material-count hidden>
          <p class="product-note material-edit-note">${allowCount ? `Saldo tercatat: ${formatted(stock.quantity)} ${h(stock.unit)}. Masukkan hasil hitung dalam satuan baru. Saldo lama tetap tercatat di riwayat.` : "Perubahan metode atau satuan stok fisik memerlukan akses penyesuaian stok."}</p>
          ${allowCount ? countFields() : ""}
        </div>` : ""}
      </div>
      <p class="operation-error" data-stock-form-error hidden></p>
      <div class="form-footer sticky-form-footer material-footer">${c.switchHtml("active", material?.active !== false)}${c.deleteButtonHtml(material,"Bahan")}<button class="primary" type="submit">Simpan Bahan</button></div></form>`);
    c.bindDeleteRecord(detail,material,"materials","Bahan","materials");
    const form = detail.querySelector("form"), fields = form.elements;
    const needsCount = () => material && stockSetupNeedsCount(material, fields.stockMethod.value, fields.unit.value);
    const countSection = form.querySelector("[data-material-count]");
    const calculationNote = form.querySelector("[data-calculation-note]");
    let previousNeedsCount = false;
    const originalMinimum = fields.minStock.value;
    bindStockUnits(form, material ? "stockOpeningBalance" : "stock", roll => {
      if (!material) return;
      const changing = Boolean(needsCount());
      calculationNote.hidden = normalizedStockUnit(fields.unit.value) === normalizedStockUnit(material.unit);
      countSection.hidden = !changing;
      countSection.querySelectorAll("input").forEach(field => { field.disabled = !changing; });
      if (changing !== previousNeedsCount) fields.minStock.value = changing ? "" : originalMinimum;
      previousNeedsCount = changing;
      fields.rollWidthCm.required = roll && changing;
    });
    bindSave(form, async values => {
      values.active = fields.active.checked;
      if (needsCount()) {
        if (!allowCount) throw new Error("Perubahan metode atau satuan stok fisik memerlukan akses penyesuaian stok.");
        Object.assign(values, countSnapshot(stock), { confirmStockCount:true });
      }
      await c.api(material ? `/api/materials/${encodeURIComponent(material.id)}` : "/api/materials", { method:material ? "PUT" : "POST", body:JSON.stringify(values) });
      c.dialog.close(); await c.load(); c.toast("Bahan berhasil disimpan");
    });
  }

  function setStockUnit(form, balanceName, unit, roll) {
    const balance = form.elements[balanceName];
    if (balance) balance.step = roll ? "1" : "any";
    for (const label of form.querySelectorAll("[data-physical-unit]")) label.textContent = unit;
  }

  function bindStockUnits(form, balanceName, onSync) {
    const fields = form.elements;
    const sync = () => {
      const roll = fields.stockMethod.value === "ROLL";
      form.querySelector("[data-roll-width]").hidden = !roll;
      fields.rollWidthCm.required = roll;
      fields.rollWidthCm.disabled = !roll;
      setStockUnit(form, balanceName, roll ? "roll" : fields.unit.value, roll);
      onSync(roll);
    };
    fields.stockMethod.onchange = fields.unit.onchange = sync;
    sync();
    return sync;
  }

  function openStockCount(stock) {
    if (!stock) return;
    const material = canConfigureStock() && c.state.materials.find(row => row.id === stock.materialId);
    const needsSetup = stock.stockNeedsCount;
    if (needsSetup && !material) return;
    const detail = c.showMasterDialog("Stok Opname", `<form id="stock-count-form" class="master-form" data-compact-master-form>
      ${stockSummary(stock, "Saldo tercatat")}
      ${needsSetup ? '<p class="product-note">Tetapkan saldo dalam jumlah roll berdasarkan hasil hitung fisik.</p>' : ""}
      <div class="material-fields">${countFields()}</div>
      ${material ? `${needsSetup ? "" : '<label class="stock-check"><input type="checkbox" data-configure-stock> Ubah pengaturan stok</label>'}
      <fieldset class="material-fields stock-count-settings" data-stock-setup ${needsSetup ? "" : "hidden disabled"}>
        ${row("Metode Pencatatan Stok", `<select name="stockMethod">${methodOptions(stock.stockMethod)}</select>`)}
        ${row("Satuan Kalkulasi", `<select name="unit">${unitOptions(material.unit)}</select>`)}
        <div data-roll-width>${row("Lebar Roll", number("rollWidthCm", material.rollWidthCm ?? "", "cm", 'min="0.01" step="any" placeholder="110"'))}</div>
        ${row("Stok Minimum", number("minStock", material.minStock ?? "", "", 'min="0" step="any"'))}
      </fieldset>` : ""}
      ${stockFooter("Simpan Stok Opname")}
    </form>`, "Stok Bahan");
    const form = detail.querySelector("form");
    const fields = form.elements;
    const setup = form.querySelector("[data-stock-setup]");
    const useCurrentUnit = () => setStockUnit(form, "stockOpeningBalance", stock.unit, stock.stockMethod === "ROLL");
    if (setup) {
      const originalMinimum = fields.minStock.value;
      let previousNeedsCount = false;
      const sync = bindStockUnits(form, "stockOpeningBalance", () => {
        if (setup.disabled) return useCurrentUnit();
        const changing = stockSetupNeedsCount(material, fields.stockMethod.value, fields.unit.value);
        if (changing !== previousNeedsCount) fields.minStock.value = changing ? "" : originalMinimum;
        previousNeedsCount = changing;
      });
      const toggle = form.querySelector("[data-configure-stock]");
      toggle?.addEventListener("change", () => {
        setup.hidden = setup.disabled = !toggle.checked;
        sync();
      });
    } else useCurrentUnit();
    bindSave(form, async values => {
      await c.api(`/api/inventory/${encodeURIComponent(stock.sku)}/count`, { method:"POST", body:JSON.stringify({
        ...values, ...countSnapshot(stock)
      }) });
      return refreshSavedStock("Stok opname berhasil dicatat", stockRowKey(stock));
    }, `stock:count:${stock.sku}`);
  }

  function movementHtml(move) {
    const count = move.type === "METHOD_OPENING";
    const period = inventoryMovementLabel(move.inventoryPeriod);
    const opening = move.type?.startsWith("OPERATIONAL_OPENING_");
    const change = Number(move.change);
    const quantity = count || opening ? `= ${formatted(move.balance)}` : `${change > 0 ? "+" : ""}${formatted(change)}`;
    const tone = change > 0 ? "plus" : change < 0 ? "minus" : "";
    const invoice = move.orderId && move.orderCode && c.can("orders.view")
      ? `<button type="button" class="movement-order-link" data-stock-order="${h(move.orderId)}" aria-haspopup="dialog" aria-label="Detail pesanan ${h(move.orderCode)}">${h(move.orderCode)}</button>`
      : h(move.orderCode || "");
    const source = move.source === "BARCODE" ? "Barcode"
      : move.source === "CORRECTION" ? "Koreksi Stok"
      : move.source === "OPENING_BARCODE" ? "Saldo Awal · Barcode"
      : move.source === "OPENING_MANUAL" ? "Saldo Awal · Hitung Fisik"
      : move.source === "INVENTORY_CYCLE" ? "Penetapan Saldo"
      : count ? "Stok Opname"
      : ["AUTO_USE", "DEFECT_EXCHANGE"].includes(move.type) ? "Otomatis POS"
      : move.type ? "Input Manual" : "";
    const actor = move.staffName && move.actor ? `Dicatat oleh ${move.actor}` : move.actor;
    const ownerRecorded = move.staffRole === "OWNER" && move.staffId === move.actorId;
    const attribution = [source, period, move.staffName && `Staff ${move.staffName}`, !ownerRecorded && actor].filter(Boolean).map(h).join(" · ");
    const correction = move.source === "BARCODE" && c.state.inventoryCycle?.status !== ACTUAL_STOCK_SETUP && stockScanAccess(c.state.currentUser).correct &&
      !(c.state.inventoryCycle?.resetAt && (move.recordedAt || move.createdAt) < c.state.inventoryCycle.resetAt)
      ? `<button type="button" class="movement-order-link" data-stock-correct="${h(move.id)}" aria-haspopup="dialog">Koreksi</button>` : "";
    return `<article class="stock-movement">
      <div class="stock-movement-top"><strong>${h(move.productName)}</strong><span class="stock-movement-delta ${tone}">${quantity} ${h(move.unit || "")}</span></div>
      <p>${h(move.reason)}${move.note ? ` · ${h(move.note)}` : ""}${invoice ? ` · ${invoice}` : ""}${count ? `<br>Saldo lama: ${formatted(move.previousBalance)} ${h(move.previousUnit)}` : ""}</p>
      ${!count && Number.isFinite(move.previousBalance) ? `<small>Saldo ${formatted(move.previousBalance)} → ${h(stockAmount(move.balance, move.unit))}</small>` : ""}
      <div class="stock-movement-meta">
        <div class="stock-movement-labels"><time datetime="${h(move.createdAt)}">${h(timestamp(move.createdAt))}</time>${attribution ? `<small class="stock-movement-source">${attribution}</small>` : ""}</div>
        ${correction}
      </div>
    </article>`;
  }

  function movementCategoryOptions(selected) {
    const option = category => `<option value="${h(category)}" ${category === selected ? "selected" : ""}>${h(category)}</option>`;
    const retained = selected && !movementCategories.includes(selected)
      ? `<option value="${h(selected)}" selected hidden>${h(selected)}</option>` : "";
    return '<option value="">Semua kategori</option>' + retained + movementCategories.map(option).join("");
  }

  function stockRow({ stock, key, legacy, countStatus }, { actualSetup, allowActions, allowSetup }) {
    const category = h(stock.category || "Lainnya");
    const sku = h(stock.sku);
    const unit = h(stock.unit);
    const pending = stock.stockNeedsCount;
    const lowStock = !actualSetup && !pending && Number(stock.quantity) <= Number(stock.minStock || 0);
    const [updateDate, updateTime] = timestamp(stock.updatedAt).split(", ");
    return `<tr data-stock-row="${h(key)}">
      <td class="stock-item"><strong>${h(stock.productName)}</strong><small>${sku}</small>
        ${legacy ? '<small>Bahan generik lama · saldo belum dibagi</small>' : ""}
        ${stock.rollWidthCm ? `<small>Lebar ${h(stock.rollWidthCm)} cm</small>` : ""}
        ${stock.productId ? '<small>Barang Dagangan</small>' : ""}</td>
      <td><span class="mini-chip stock-category">${category}</span></td>
      <td class="stock-balance${lowStock ? " stock-negative" : ""}">${formatted(stock.quantity)} ${unit}${pending ? "<small>Saldo lama</small>" : ""}${countStatus ? `<small>${countStatus === "counted" ? "Sudah dihitung" : "Belum dihitung"}</small>` : ""}</td>
      <td class="stock-minimum">${formatted(stock.minStock)} ${unit}</td>
      <td class="stock-method">${stockMethodLabel(stock.stockMethod)}${pending ? "<small>Perlu stok opname roll</small>" : ""}</td>
      <td class="stock-updated">${h(updateDate)}${updateTime ? `,<br>${h(updateTime)}` : ""}</td>
      ${allowActions ? `<td><div class="stock-actions">${actualSetup ? countStatus ?
        `<button type="button" class="secondary" data-stock-opening="${h(inventoryRowKey(stock))}" aria-haspopup="dialog">${countStatus === "counted" ? "Koreksi saldo awal" : "Tetapkan saldo awal"}</button>` : "" : `
        ${pending ? "" : `<button type="button" class="primary" data-stock-movement="${sku}" aria-haspopup="dialog">Stok Masuk / Keluar</button>`}
        ${!pending || allowSetup && stock.materialId ? `<button type="button" class="${pending ? "primary" : "secondary"}" data-stock-count="${sku}" aria-haspopup="dialog">Stok Opname</button>` : ""}
        `}</div></td>` : ""}
    </tr>`;
  }

  function bindStockList(view) {
    const page = view.page;
    const search = page.querySelector("#stock-search");
    const category = page.querySelector("#stock-category");
    const countFilter = page.querySelector("#stock-count-filter");
    const count = page.querySelector("[data-stock-list-count]");
    const empty = page.querySelector("#stock-empty");
    const table = page.querySelector(".stock-table");
    const body = table.tBodies[0];
    const actionHeader = table.querySelector("[data-stock-action-header]");
    const filters = listPreferences.read("stock", { search: "", category: "", count: "" });
    search.value = filters.search;
    countFilter.value = filters.count;
    let settings, rows, rowsByKey, categorySignature;
    let versions = new Map();

    function applyFilters() {
      const query = filters.search.trim().toLowerCase();
      const status = settings.actualSetup ? filters.count : "";
      const visible = rows.filter(row => row.search.includes(query) &&
        (!filters.category || row.category === filters.category) && (!status || row.countStatus === status));
      versions = updateStockRows(body, versions, visible, row => stockRow(row, settings));
      empty.classList.toggle("hidden", visible.length > 0);
      const total = formatted(rows.length);
      count.textContent = visible.length === rows.length ? `${total} SKU` : `${formatted(visible.length)} dari ${total} SKU`;
      scheduleHeader();
    }

    const bindFilter = (control, name, event) => control.addEventListener(event, () => {
      filters[name] = control.value;
      listPreferences.write("stock", filters);
      applyFilters();
    });
    bindFilter(search, "search", "input");
    bindFilter(category, "category", "change");
    bindFilter(countFilter, "count", "change");
    body.addEventListener("animationend", event => {
      if (event.animationName === "stock-row-update") event.target.classList.remove("stock-row-updated");
    });
    body.onclick = async event => {
      const button = event.target.closest("button");
      if (!button || dialogOpen()) return;
      const { stockMovement, stockCount, stockOpening } = button.dataset;
      const stock = rowsByKey.get(button.closest("tr").dataset.stockRow)?.stock;
      if (stockMovement) openStockEntry(stock);
      if (stockCount) openStockCount(stock);
      if (!stockOpening || button.disabled) return;
      button.disabled = true;
      try { await view.openOpeningBalance(stockOpening, button); }
      catch (error) { if (button.isConnected) c.toast(error.message, "error"); }
      finally { button.disabled = false; }
    };

    return () => {
      const { inventory, materials, inventoryCycle } = c.state;
      const actualSetup = inventoryCycle?.status === ACTUAL_STOCK_SETUP;
      const allowActions = actualSetup ? c.state.currentUser?.role === "OWNER" : c.can("stock.adjust");
      const allowSetup = canConfigureStock();
      settings = { actualSetup, allowActions, allowSetup };
      actionHeader.hidden = !allowActions;
      table.classList.toggle("stock-table-actions", allowActions);
      countFilter.hidden = countFilter.disabled = !actualSetup;
      const awaiting = new Set(inventoryCycle?.openingKeys || []);
      const counted = new Set(inventoryCycle?.countedKeys || []);
      const legacyIds = new Set(materials.filter(material => material.lfLegacyGroup).map(material => material.id));
      rowsByKey = new Map();
      rows = [...inventory].sort((a, b) => compareMasterNames(a.productName, b.productName) || compareMasterNames(a.sku, b.sku))
        .map(stock => {
          const identity = inventoryRowKey(stock);
          const preferredKey = stockRowKey(stock);
          const key = rowsByKey.has(preferredKey) ? `sku:${stock.sku}` : preferredKey;
          const legacy = legacyIds.has(stock.materialId);
          const countStatus = actualSetup && awaiting.has(identity) ? (counted.has(identity) ? "counted" : "pending") : "";
          const version = JSON.stringify([stock.sku, stock.productName, stock.category, stock.unit, stock.quantity,
            stock.minStock, stock.stockMethod, stock.stockNeedsCount, stock.updatedAt, stock.rollWidthCm,
            stock.productId, stock.materialId, legacy, countStatus, actualSetup, allowActions, allowSetup]);
          const row = { stock, key, legacy, countStatus, version, category: stock.category || "Lainnya",
            search: `${stock.productName} ${stock.sku}`.toLowerCase() };
          rowsByKey.set(key, row);
          return row;
        });
      const categories = [...new Set(rows.map(row => row.category))].sort(compareMasterNames);
      const signature = JSON.stringify(categories);
      if (signature !== categorySignature) {
        categorySignature = signature;
        const retained = filters.category && !categories.includes(filters.category)
          ? `<option value="${h(filters.category)}" hidden>${h(filters.category)}</option>` : "";
        category.innerHTML = '<option value="">Semua kategori</option>' + retained +
          categories.map(value => `<option value="${h(value)}">${h(value)}</option>`).join("");
        category.value = filters.category;
      }
      applyFilters();
    };
  }

  function renderStock() {
    const previous = currentStockView();
    const restoreScroll = previous && captureStockScroll(previous.page, navigation);
    const active = document.activeElement;
    const focusedId = previous?.page.contains(active) ? active.id : "";
    const selection = focusedId && active.type === "search"
      ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    unmount();
    const movementFilters = movementPreferences.read("list", { date: "", category: "", search: "" });
    const savedDate = Date.parse(`${movementFilters.date}T00:00:00+08:00`);
    if (!Number.isFinite(savedDate) || witaDay(savedDate) !== movementFilters.date) {
      movementFilters.date = witaDay();
      movementPreferences.write("list", movementFilters);
    }
    const scanAccess = stockScanAccess(c.state.currentUser);
    c.root.innerHTML = `<div class="stock-page unified-page">
      <header class="page-toolbar"><h1>Stok Bahan</h1>
        <div class="stock-scan-links">
          ${scanAccess.print ? '<a class="secondary" href="/stock/scan/print">Cetak Barcode</a>' : ""}
          ${scanAccess.scan ? '<a class="primary" href="/stock/scan">Stock Scan</a>' : ""}
        </div>
      </header>
      <div data-stock-cycle></div>
      <div class="stock-grid">
        <section class="panel stock-list" aria-labelledby="stock-list-title">
          <div class="panel-head stock-list-head">
            <div class="stock-list-heading"><h2 id="stock-list-title">Daftar Bahan</h2><small data-stock-list-count aria-live="polite"></small></div>
            <div class="stock-filters"><input id="stock-search" type="search" class="search" aria-label="Cari bahan atau SKU" placeholder="Cari bahan atau SKU">
              <select id="stock-category" class="filter-select" aria-label="Kategori bahan"></select>
              <select id="stock-count-filter" class="filter-select" aria-label="Status penghitungan" hidden disabled><option value="">Semua saldo</option><option value="pending">Belum dihitung</option><option value="counted">Sudah dihitung</option></select>
            </div>
          </div>
          <div class="table-wrap stock-table-wrap"><table class="stock-table" aria-labelledby="stock-list-title"><thead><tr>
            <th scope="col">Bahan</th><th scope="col">Kategori</th><th scope="col">Stok</th><th scope="col">Minimum</th>
            <th scope="col">Metode</th><th scope="col">Update</th><th scope="col" data-stock-action-header hidden>Aksi</th>
          </tr></thead><tbody></tbody></table></div>
          <div id="stock-empty" class="cart-empty hidden">Bahan tidak ditemukan.</div>
        </section>
        <aside class="panel stock-movement-panel" aria-labelledby="stock-movement-title">
          <div class="panel-head stock-movement-head">
            <h2 id="stock-movement-title">Mutasi Stok</h2>
            <div class="stock-movement-filters">
              <div class="stock-movement-filter-row">
                <label class="stock-movement-date">
                  <span aria-hidden="true" data-stock-date-label>${h(stockDateLabel(movementFilters.date))}</span>
                  <img src="/stock-assets/calendar.svg" width="12" height="12" alt="">
                  <input type="date" id="stock-movement-date" aria-label="Tanggal mutasi stok (WITA)" value="${h(movementFilters.date)}" required>
                </label>
                <select id="stock-movement-category" class="stock-movement-category" aria-label="Kategori mutasi stok">${movementCategoryOptions(movementFilters.category)}</select>
              </div>
              <label class="stock-movement-search">
                <img src="/stock-assets/search.svg" width="16" height="16" alt="">
                <input type="search" id="stock-movement-search" aria-label="Cari bahan atau SKU pada mutasi stok"
                  placeholder="Cari bahan atau SKU" autocomplete="off" value="${h(movementFilters.search)}">
              </label>
            </div>
          </div>
          <div id="stock-movement-list" aria-busy="true"></div>
          <button type="button" class="secondary" id="stock-more-movements" hidden>Mutasi lainnya</button>
        </aside>
      </div>
    </div>`;
    const page = c.root.querySelector(".stock-page");
    const wrap = page.querySelector(".stock-table-wrap");
    const view = stockView = { page, wrap, userId: c.state.currentUser?.id, updatedRows: new Set() };
    const cycle = page.querySelector("[data-stock-cycle]");
    let cycleHtml;
    view.updateCycle = () => {
      const html = inventoryCycleHtml(c.state.inventoryCycle, c.state.currentUser?.role === "OWNER", timestamp, h);
      if (html === cycleHtml) return;
      cycleHtml = cycle.innerHTML = html;
      view.openOpeningBalance = bindInventoryCycle(c, bindSave, refreshSavedStock);
    };
    view.updateList = bindStockList(view);
    view.updateList();
    view.updateCycle();
    view.movements = bindStockMovements(movementFilters);
    if (focusedId) {
      const control = document.getElementById(focusedId);
      control?.focus({ preventScroll: true });
      if (selection) control?.setSelectionRange(...selection);
    }
    restoreScroll?.(page);
    headerResize.observe(wrap);
    if (navigation) headerResize.observe(navigation);
    updateHeader();
  }

  function bindStockMovements(filters) {
    const movementList = c.root.querySelector("#stock-movement-list");
    const datePicker = c.root.querySelector("#stock-movement-date");
    const dateLabel = c.root.querySelector("[data-stock-date-label]");
    const categoryPicker = c.root.querySelector("#stock-movement-category");
    const search = c.root.querySelector("#stock-movement-search");
    const more = c.root.querySelector("#stock-more-movements");
    const userId = c.state.currentUser?.id;
    const current = () => movementList.isConnected && c.state.view === "stock" && c.state.currentUser?.id === userId;
    const status = message => `<p class="stock-movement-status" role="status">${h(message)}</p>`;
    let offset = 0;
    let request;
    let searchTimer;
    let openingOrder = false;
    const cancel = () => {
      clearTimeout(searchTimer);
      request?.abort();
      request = undefined;
    };

    movementList.onclick = async event => {
      const correct = event.target.closest("[data-stock-correct]");
      if (correct) {
        if (correct.disabled || c.dialog.open || !stockScanAccess(c.state.currentUser).correct) return;
        correct.disabled = true;
        try { await openScanCorrection(correct); }
        catch (error) { if (correct.isConnected) c.toast(error.message, "error"); }
        finally { correct.disabled = false; }
        return;
      }
      const button = event.target.closest("[data-stock-order]");
      if (!button || openingOrder || c.dialog.open || c.state.view !== "stock" || !c.can("orders.view")) return;
      const userId = c.state.currentUser?.id;
      const active = () => button.isConnected && c.state.view === "stock" && c.state.currentUser?.id === userId && c.can("orders.view");
      openingOrder = true;
      button.setAttribute("aria-busy", "true");
      try {
        const order = await c.api(`/api/order-history/${encodeURIComponent(button.dataset.stockOrder)}`);
        if (active() && !c.dialog.open) c.showOrderDetail(order);
      } catch (error) {
        if (active()) c.toast(error.message, "error");
      } finally {
        openingOrder = false;
        button.removeAttribute("aria-busy");
      }
    };

    async function loadPage({ keepVisible = false } = {}) {
      if (request || !current()) return;
      const controller = new AbortController();
      request = controller;
      const pageOffset = offset;
      const active = () => request === controller && current();
      more.disabled = true;
      movementList.setAttribute("aria-busy", "true");
      if (!pageOffset && !keepVisible) {
        more.hidden = true;
        movementList.innerHTML = status("Memuat mutasi stok…");
      }
      try {
        const query = new URLSearchParams({ ...filters, offset: String(pageOffset), limit: "15" });
        const { movements, hasMore, materialCategories } = await c.api(`/api/stock-movements?${query}`, { signal: controller.signal });
        if (!active()) return;
        const categories = [...new Set(materialCategories || [])].sort(compareMasterNames);
        if (categories.length !== movementCategories.length || categories.some((category, index) => category !== movementCategories[index])) {
          movementCategories = categories;
          categoryPicker.innerHTML = movementCategoryOptions(filters.category);
        }
        const html = movements.map(movementHtml).join("");
        if (pageOffset) movementList.insertAdjacentHTML("beforeend", html);
        else movementList.innerHTML = html || status("Tidak ada mutasi stok yang sesuai.");
        const knownIds = new Set(c.state.stockMovements.map(move => move.id));
        c.state.stockMovements.push(...movements.filter(move => !knownIds.has(move.id)));
        offset = pageOffset + movements.length;
        more.textContent = "Mutasi lainnya";
        more.hidden = !hasMore;
      } catch (error) {
        if (!active()) return;
        if (pageOffset || keepVisible) c.toast(error.message, "error");
        else movementList.innerHTML = status(error.message);
        more.textContent = "Coba lagi";
        more.hidden = false;
      } finally {
        if (active()) {
          request = undefined;
          more.disabled = false;
          movementList.removeAttribute("aria-busy");
        }
      }
    }

    const changeFilter = (field, value) => {
      if (!current() || filters[field] === value) return;
      filters[field] = value;
      movementPreferences.write("list", filters);
      cancel();
      offset = 0;
      more.hidden = true;
      movementList.setAttribute("aria-busy", "true");
      if (field === "search") searchTimer = setTimeout(loadPage, 300);
      else loadPage();
    };
    datePicker.onchange = () => {
      if (!datePicker.value) datePicker.value = filters.date;
      dateLabel.textContent = stockDateLabel(datePicker.value);
      changeFilter("date", datePicker.value);
    };
    categoryPicker.onchange = () => changeFilter("category", categoryPicker.value);
    search.oninput = () => changeFilter("search", search.value);
    more.onclick = () => loadPage();
    loadPage();
    return { cancel, refresh() { cancel(); offset = 0; void loadPage({ keepVisible: true }); } };
  }

  async function openScanCorrection(button) {
    const userId = c.state.currentUser?.id;
    const path = `/api/stock/scan/movements/${encodeURIComponent(button.dataset.stockCorrect)}/correction`;
    const details = await c.api(path);
    if (!button.isConnected || c.state.currentUser?.id !== userId || !currentStockView() || c.dialog.open) return;
    const { current, original, correction, issue } = details;
    const maximum = Math.abs(original.change);
    const step = scanQuantityStep(original);
    const origin = `${original.change > 0 ? "+" : "−"}${h(stockAmount(maximum, original.unit))} · ${h(original.actor)} · ${h(timestamp(original.createdAt))} WITA`;
    const detail = c.showMasterDialog("Koreksi Stok Barcode", `
      <form id="scan-correction-form" class="master-form" data-compact-master-form>
        <div class="stock-entry-summary"><span>${h(original.productName)}</span><strong>${h(scanMaterialInfo(original))}</strong></div>
        <p class="product-note">Mutasi asal ${origin}</p>
        ${issue ? `<p role="status">${h(issue)}${correction ? ` ${h(correction.actor)} · ${h(timestamp(correction.createdAt))} WITA.` : ""}</p>
          <div class="form-footer"><button type="button" class="secondary" data-close-stock>Tutup</button></div>`
        : `${row(original.change > 0 ? "Jumlah dikeluarkan" : "Jumlah dikembalikan", number("quantity", maximum, original.unit, `min="${step}" max="${maximum}" step="${step}" required`))}
          <p class="product-note">Saldo saat ini <strong>${h(stockAmount(current.balance, current.unit))}</strong>. Setiap mutasi asal memiliki satu kesempatan koreksi.</p>
          ${row("Alasan koreksi", '<input name="reason" maxlength="250" required>')}
          <label class="stock-check"><input type="checkbox" name="physicalConfirmed" required> Saya sudah memeriksa kondisi fisik bahan dan jumlah koreksi.</label>
          ${stockFooter("Simpan Koreksi")}`}
      </form>`, "Stok Bahan");
    const form = detail.querySelector("#scan-correction-form");
    if (issue) {
      form.querySelector("[data-close-stock]").onclick = () => c.dialog.close();
      return;
    }
    let version = current.version;
    let request = null;
    const submit = form.querySelector("[type=submit]");
    bindSave(form, async values => {
      request ||= { requestId: crypto.randomUUID(), quantity: Number(values.quantity), reason: values.reason, physicalConfirmed: values.physicalConfirmed === "on", version };
      try { await c.api(path, { method: "POST", body: JSON.stringify(request) }); }
      catch (error) {
        if (["SCAN_CORRECTION_REVIEW", "SCAN_INPUT"].includes(error.code)) {
          request = null;
          form.querySelectorAll("input").forEach(input => { input.readOnly = false; });
          const latest = await c.api(path);
          if (latest.issue) throw new Error(latest.issue);
          version = latest.current.version;
          form.querySelector(".product-note strong").textContent = stockAmount(latest.current.balance, latest.current.unit);
          form.elements.physicalConfirmed.checked = false;
        } else {
          form.querySelectorAll("input:not([type=checkbox])").forEach(input => { input.readOnly = true; });
          submit.textContent = "Cek & ulangi";
        }
        throw error;
      }
      return refreshSavedStock("Koreksi stok tersimpan", stockRowKey(original));
    }, `stock:correction:${button.dataset.stockCorrect}`);
  }
  function openStockEntry(stock) {
    if (!stock || stock.stockNeedsCount) return;
    const roll = stock.stockMethod === "ROLL";
    const today = witaDay();
    const returns = c.state.stockMovements.filter(move => move.sku === stock.sku && move.type === "AUTO_USE" && move.unit === stock.unit);
    const detail = c.showMasterDialog("Stok Masuk / Keluar", `<form id="stock-entry-form" class="master-form" data-compact-master-form>
      ${stockSummary(stock, "Stok saat ini")}
      <fieldset class="stock-direction" data-stock-direction>
        <legend>Jenis Mutasi</legend>
        <div>
          <label><input class="visually-hidden" type="radio" name="direction" value="in" checked><span>Stok Masuk</span></label>
          <label><input class="visually-hidden" type="radio" name="direction" value="out"><span>Stok Keluar</span></label>
        </div>
      </fieldset>
      <div class="form-grid">
        <label class="field"><span data-stock-quantity-label>Jumlah stok masuk</span>${number("change", "", stock.unit, roll ? 'min="1" step="1" required' : 'min="0.0001" step="any" required')}</label>
        <label class="field"><span>Tanggal stok</span><input name="movementDate" type="date" value="${today}" required></label>
        <label class="field full"><span>Alasan</span><input name="reason" value="Stok masuk" required></label>
        ${returns.length ? `<label class="field full" data-stock-reversal><span>Koreksi mutasi transaksi (opsional)</span>
          <select name="reversalOf"><option value="">Pilih mutasi asal</option>${returns.map(move => `<option value="${h(move.id)}">${h(move.orderCode || "Transaksi")} · ${formatted(-move.change)} ${h(move.unit)}</option>`).join("")}</select>
        </label><label class="stock-check field full" data-stock-returned hidden><input type="checkbox" name="physicalReturned" disabled> Barang sudah kembali secara fisik</label>` : ""}
      </div>
      ${stockFooter("Simpan Mutasi Stok")}
    </form>`, "Stok Bahan");
    const form = detail.querySelector("form");
    const fields = form.elements;
    const quantityLabel = form.querySelector("[data-stock-quantity-label]");
    const reversal = form.querySelector("[data-stock-reversal]");
    const returned = form.querySelector("[data-stock-returned]");
    const requestId = crypto.randomUUID();
    let defaultReason = "Stok masuk";
    const syncDirection = () => {
      const outgoing = fields.direction.value === "out";
      const reason = outgoing ? (roll ? "Roll dibuka untuk produksi" : "Stok keluar") : "Stok masuk";
      if (fields.reason.value === defaultReason) fields.reason.value = reason;
      defaultReason = reason;
      quantityLabel.textContent = outgoing ? "Jumlah stok keluar" : "Jumlah stok masuk";
      if (!reversal) return;
      reversal.hidden = fields.reversalOf.disabled = outgoing;
      returned.hidden = fields.physicalReturned.disabled = outgoing || !fields.reversalOf.value;
      fields.physicalReturned.required = !returned.hidden;
      if (returned.hidden) fields.physicalReturned.checked = false;
    };
    form.querySelector("[data-stock-direction]").onchange = syncDirection;
    if (reversal) fields.reversalOf.onchange = syncDirection;
    bindSave(form, async ({ direction, change, movementDate, reason, reversalOf, physicalReturned }) => {
      const quantity = Number(change);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Jumlah stok harus lebih dari nol");
      await c.api(`/api/inventory/${encodeURIComponent(stock.sku)}`, { method: "PATCH", body: JSON.stringify({
        change: direction === "out" ? -quantity : quantity, movementDate, reason, reversalOf, physicalReturned: physicalReturned === "on",
        requestId, expectedUnit: stock.unit, expectedMethod: stock.stockMethod
      }) });
      return refreshSavedStock(reversalOf ? "Koreksi mutasi stok berhasil dicatat" : direction === "out" ? "Stok berhasil dikurangi" : "Stok berhasil ditambahkan", stockRowKey(stock));
    }, `stock:entry:${stock.sku}`);
  }
  return { openMaterialForm, renderStock, refreshStock, unmount };
}
