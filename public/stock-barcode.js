import { MATERIAL_SCAN_CODE, scanMaterialInfo } from "./stock-scan-rules.js";
import { createStockScanSession, escapeScanText as h } from "./stock-scan-session.js";

const get = id => document.getElementById(id);
const category = get("barcode-category");
const sizes = { a4: { page: "A4", width: 210, columns: 4 }, a3plus: { page: "329mm 483mm", width: 329, columns: 6 } };
const selected = new Set();
const selectedStaff = new Set();
const paper = get("barcode-paper");
const pageStyle = document.createElement("style");
document.head.append(pageStyle);
let materials = [];
let staffMembers = [];
let controls = [];
const renderedLabels = new Map();

const session = createStockScanSession("print", {
  onReady: load, onReset: reset, onError: error => { get("barcode-message").textContent = error; }
});

function reset() {
  materials = [];
  staffMembers = [];
  controls = [];
  renderedLabels.clear();
  selected.clear();
  selectedStaff.clear();
  category.replaceChildren();
  get("barcode-materials").replaceChildren();
  get("barcode-staff").replaceChildren();
  paper.replaceChildren();
  get("barcode-print").disabled = true;
}

async function load(user) {
  const [catalog, staff] = await Promise.allSettled([
    session.api("/api/stock/scan/catalog"),
    session.api("/api/stock/scan/staff")
  ]);
  if (session.user()?.id !== user.id) return;
  materials = catalog.value?.materials || [];
  controls = catalog.value?.controls || [];
  staffMembers = staff.value?.staff || [];
  category.innerHTML = '<option value="">Semua kategori</option>' + [...new Set(materials.map(row => row.category))]
    .map(name => `<option value="${h(name)}">${h(name)}</option>`).join("");
  renderChoices();
  get("barcode-staff").innerHTML = staffMembers.map(row => `<label class="barcode-checkbox">
    <input type="checkbox" value="${h(row.barcode)}" ${selectedStaff.has(row.barcode) ? "checked" : ""}>
    <span>${h(row.name)} <span class="muted">${h(row.role === "OWNER" ? "Owner" : row.code || "")}</span></span></label>`).join("")
    || `<p class="muted">${h(staff.reason?.message || "Belum ada Owner atau karyawan aktif.")}</p>`;
  if (catalog.status === "rejected") get("barcode-materials").textContent = catalog.reason.message;
  renderPreview();
}

function inCategory() {
  return materials.filter(row => !category.value || row.category === category.value);
}

function renderChoices() {
  get("select-category").disabled = !category.value;
  get("select-all").disabled = !materials.length;
  get("select-none").disabled = !selected.size;
  get("barcode-materials").innerHTML = inCategory().map(row => `<label class="barcode-checkbox">
    <input type="checkbox" value="${h(row.materialId)}" ${selected.has(row.materialId) ? "checked" : ""}>
    <span>${h(row.name)} <span class="muted">${h(scanMaterialInfo(row))}</span></span></label>`).join("")
    || '<p class="muted">Belum ada bahan dengan saldo dan identitas stok yang siap dicetak.</p>';
}

function labelNode({ code, name, info }) {
  if (renderedLabels.has(code)) return renderedLabels.get(code);
  const label = document.createElement("article");
  label.className = "barcode-label";
  label.innerHTML = `<strong>${h(name)}</strong>${info ? `<p>${h(info)}</p>` : ""}<code>${h(code)}</code>`;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const quietZone = MATERIAL_SCAN_CODE.test(code) ? 12 : 11;
  window.JsBarcode(svg, code, {
    format: "CODE128C", width: 1, height: 54, displayValue: false,
    margin: 0, marginLeft: quietZone, marginRight: quietZone, background: "#fff", lineColor: "#000"
  });
  const modules = Number.parseFloat(svg.getAttribute("width"));
  svg.setAttribute("width", `${(modules * 0.33).toFixed(3)}mm`);
  svg.setAttribute("height", "17.820mm");
  svg.setAttribute("aria-hidden", "true");
  label.querySelector("code").before(svg);
  renderedLabels.set(code, label);
  return label;
}

function renderPreview() {
  const size = sizes[get("paper-size").value];
  pageStyle.textContent = `@page { size: ${size.page}; margin: 12mm; }`;
  paper.style.setProperty("--paper-columns", size.columns);
  paper.style.setProperty("--paper-width", `${size.width - 24}mm`);
  const groups = new Map();
  for (const [checkbox, type, title] of [
    ["print-commands", "command", "Perintah"], ["print-quantities", "quantity", "Jumlah"],
    ["print-reasons", "reason", "Alasan Stok Keluar"]
  ]) {
    if (get(checkbox).checked) groups.set(title, controls.filter(row => row.type === type).map(({ code, label }) => ({ code, name: label })));
  }
  const staffLabels = staffMembers.filter(row => selectedStaff.has(row.barcode)).map(({ barcode, name, role, code }) => ({
    code: barcode, name, info: role === "OWNER" ? "Owner" : ["Staff", code].filter(Boolean).join(" · ")
  }));
  if (staffLabels.length) groups.set("Staff", staffLabels);
  for (const material of materials.filter(row => selected.has(row.materialId))) {
    const title = `Bahan · ${material.category}`;
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push({ code: material.barcode, name: material.name, info: scanMaterialInfo(material) });
  }
  let rendered = 0;
  const errors = new Set();
  const fragment = document.createDocumentFragment();
  for (const [name, rows] of groups) {
    const group = document.createElement("section");
    group.className = "barcode-group";
    group.innerHTML = `<h3>${h(name)}</h3><div class="barcode-labels"></div>`;
    const rowList = group.lastElementChild;
    for (const row of rows) {
      try {
        rowList.append(labelNode(row));
        rendered++;
      } catch (error) { errors.add(error.message); }
    }
    if (rowList.childElementCount) fragment.append(group);
  }
  paper.replaceChildren(fragment);
  if (!rendered) paper.innerHTML = '<p class="scan-empty">Pilih barcode yang ingin dicetak.</p>';
  get("preview-count").textContent = `${rendered} label · ${get("paper-size").value === "a4" ? "A4" : "A3+"}`;
  get("barcode-message").textContent = [...errors].join(" ");
  get("barcode-print").disabled = !rendered || Boolean(errors.size);
}

category.onchange = renderChoices;
get("select-all").onclick = () => { materials.forEach(row => selected.add(row.materialId)); renderChoices(); renderPreview(); };
get("select-category").onclick = () => { inCategory().forEach(row => selected.add(row.materialId)); renderChoices(); renderPreview(); };
get("select-none").onclick = () => { selected.clear(); renderChoices(); renderPreview(); };
get("barcode-materials").onchange = event => {
  const checkbox = event.target;
  if (checkbox.checked) selected.add(checkbox.value);
  else selected.delete(checkbox.value);
  get("select-none").disabled = !selected.size;
  renderPreview();
};
get("barcode-staff").onchange = event => {
  const checkbox = event.target;
  if (checkbox.checked) selectedStaff.add(checkbox.value);
  else selectedStaff.delete(checkbox.value);
  renderPreview();
};
for (const id of ["paper-size", "print-commands", "print-quantities", "print-reasons"]) get(id).onchange = renderPreview;
get("barcode-print").onclick = () => window.print();
session.refreshSession();
