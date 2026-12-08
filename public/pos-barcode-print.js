import {
  barcodePapers, barcodeSheetCapacity, createLabelTextMeasure, labelGap, labelLimit,
  labelPresets, measureBarcodeSymbol, paperMargin, planRetailLabel, readLabelDimension
} from "./pos-barcode-layout.js";

const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
let barcodeLibrary;

function loadBarcodeLibrary() {
  if (!barcodeLibrary) {
    barcodeLibrary = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/jsbarcode-retail.min.js";
      script.onload = () => resolve(window.JsBarcode);
      script.onerror = () => { script.remove(); reject(new Error("Pembuat barcode gagal dimuat. Coba lagi.")); };
      document.head.append(script);
    }).catch(error => { barcodeLibrary = null; throw error; });
  }
  return barcodeLibrary;
}

function labelHtml(label, JsBarcode, e) {
  const { symbol, plan } = label;
  const { name, variant, code, price, priceLine, codeLine, bars, adaptive } = plan;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  JsBarcode(svg, code, { ...symbol.options, height: bars.units });
  svg.setAttribute("width", bars.width + "mm");
  svg.setAttribute("height", bars.height + "mm");
  svg.setAttribute("aria-hidden", "true");

  const text = block => block.lines.map(e).join("<br>");
  const priceHtml = price ? '<strong class="barcode-label-price" style="line-height:' + priceLine + 'mm">' + e(price) + "</strong>" : "";
  const header = adaptive ? "" : "<header><span>Manna Print</span>" + priceHtml + "</header>";
  return '<div class="barcode-label' + (adaptive ? " barcode-label-adaptive" : "") + '">' + header +
    '<strong class="barcode-label-name" style="font-size:' + name.size + "pt;line-height:" + name.lineHeight + 'mm">' + text(name) + "</strong>" +
    (variant ? '<div class="barcode-label-variant" style="line-height:' + variant.lineHeight + 'mm">' + text(variant) + "</div>" : "") +
    (adaptive ? priceHtml : "") + svg.outerHTML +
    '<div class="barcode-label-code" style="line-height:' + codeLine + 'mm">' + e(code) + "</div></div>";
}

export async function openBarcodePrint(rows, ctx) {
  if (!rows.length || !ctx.allowed() || document.querySelector(".barcode-print-dialog")) return;
  const { e, print, toast } = ctx;
  const user = ctx.identity();
  const dialog = document.createElement("dialog");
  dialog.className = "order-dialog barcode-print-dialog";
  dialog.setAttribute("aria-labelledby", "barcode-print-title");
  dialog.innerHTML = `<form class="barcode-print-form">
    <header class="detail-head"><h2 id="barcode-print-title">Cetak Label Barcode</h2><button type="button" class="detail-close" data-close aria-label="Tutup">×</button></header>
    <div class="barcode-print-body">
      <div class="barcode-print-options">
        <label class="field"><span>Kertas</span><select name="paper"><option value="a4">A4</option><option value="a3plus">A3+</option></select></label>
        <label class="field"><span>Ukuran Label</span><select name="preset">
          <option value="compact">Compact — 35 × 13,5 mm</option>
          <option value="standard" selected>Standard — 40 × 30 mm</option>
          <option value="custom">Custom</option>
        </select></label>
        <div class="barcode-print-size">
          <label class="field"><span>Lebar (mm)</span><input name="width" type="text" inputmode="decimal" maxlength="12" value="40" required></label>
          <label class="field"><span>Tinggi (mm)</span><input name="height" type="text" inputmode="decimal" maxlength="12" value="30" required></label>
        </div>
        <label class="barcode-check"><input name="showPrice" type="checkbox"> Tampilkan harga jual</label>
        <div class="barcode-print-items">${rows.map((row, index) => `<section><strong>${e(row.name)}</strong>
          ${row.variant ? `<small>${e(row.variant)}</small>` : ""}
          <div class="barcode-print-item-controls"><label class="field"><span>Barcode</span><select name="code${index}">${row.barcodes.map(barcode =>
            `<option value="${e(barcode.code)}">${e(barcode.code)}</option>`).join("")}</select></label>
          <label class="field"><span>Jumlah</span><input name="copies${index}" type="number" min="1" max="${labelLimit}" step="1" value="1" required></label></div>
        </section>`).join("")}</div>
      </div>
      <section class="barcode-preview" aria-label="Pratinjau cetak">
        <div class="barcode-preview-header"><strong>Pratinjau</strong><span data-label-count aria-live="polite"></span></div>
        <p class="barcode-print-hint" data-label-capacity aria-live="polite"></p>
        <div class="barcode-error" role="alert" hidden></div>
        <div class="barcode-preview-area"><div class="barcode-preview-paper"></div></div>
        <p class="barcode-print-hint">Saat mencetak, pilih kertas yang sesuai dan skala 100% atau Ukuran aktual.</p>
        <p class="barcode-print-hint" data-compact-trial hidden>Uji hasil cetak dan scan pada printer yang dipakai sebelum mencetak banyak label kecil.</p>
      </section>
    </div>
    <footer class="barcode-print-footer"><button type="button" class="secondary" data-close>Batal</button><button type="submit" class="primary" disabled>Cetak Label</button></footer>
  </form>`;
  document.body.append(dialog);
  dialog.showModal();
  const form = dialog.querySelector("form");
  const fields = form.elements;
  const button = form.querySelector('[type=submit]');
  const warning = dialog.querySelector(".barcode-error");
  const preview = dialog.querySelector(".barcode-preview-area");
  const paper = dialog.querySelector(".barcode-preview-paper");
  const labelCount = dialog.querySelector("[data-label-count]");
  const capacityInfo = dialog.querySelector("[data-label-capacity]");
  const trial = dialog.querySelector("[data-compact-trial]");
  const symbols = new Map();
  const measure = createLabelTextMeasure(document.createElement("canvas").getContext("2d"));
  let printJob;
  let JsBarcode;
  let frame = 0;

  function resize() {
    const [paperWidth] = barcodePapers[fields.paper.value];
    paper.style.zoom = Math.min(1, Math.max(0.1, (preview.clientWidth - 20) / (paperWidth * 96 / 25.4)));
  }
  const observer = new ResizeObserver(resize);
  observer.observe(preview);
  dialog.querySelectorAll("[data-close]").forEach(control => { control.onclick = () => dialog.close(); });
  dialog.addEventListener("close", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    dialog.remove();
  }, { once: true });

  function refresh() {
    frame = 0;
    printJob = null;
    button.disabled = true;
    paper.innerHTML = "";
    warning.hidden = true;
    trial.hidden = true;
    labelCount.textContent = "";
    capacityInfo.textContent = "";
    const sheet = fields.paper.value;
    const preset = fields.preset.value;
    const [paperWidth, paperHeight] = barcodePapers[sheet];
    paper.style.width = paperWidth + "mm";
    paper.style.height = paperHeight + "mm";
    paper.style.padding = paperMargin + "mm";
    resize();

    try {
      const width = readLabelDimension(fields.width.value), height = readLabelDimension(fields.height.value);
      const { columns, rows: lines, capacity } = barcodeSheetCapacity(sheet, width, height);
      capacityInfo.textContent = number.format(width) + " × " + number.format(height) + " mm · " +
        columns + " kolom × " + lines + " baris · " + capacity + " label per lembar";

      const counts = rows.map((_row, index) => fields["copies" + index].valueAsNumber);
      if (counts.some(copies => !Number.isSafeInteger(copies) || copies < 1)) throw new Error("Masukkan jumlah label dalam bilangan bulat lebih dari 0.");
      const count = counts.reduce((total, copies) => total + copies, 0);
      if (count > labelLimit) throw new Error("Cetak maksimal " + number.format(labelLimit) + " label per proses.");

      const errors = [];
      const labels = rows.flatMap((row, index) => {
        const code = fields["code" + index].value;
        const entry = row.barcodes.find(barcode => barcode.code === code);
        try {
          if (!entry) throw new Error("Pilih barcode terdaftar untuk produk ini.");
          if (!symbols.has(code)) symbols.set(code, measureBarcodeSymbol(JsBarcode, code));
          const symbol = symbols.get(code);
          const price = fields.showPrice.checked ? ctx.money(row.price) : "";
          const plan = planRetailLabel(row, entry, symbol, { preset, width, height }, price, measure);
          return Array(counts[index]).fill({ plan, symbol });
        } catch (error) {
          const title = [row.name, row.variant, code].filter(Boolean).join(" · ");
          const message = error instanceof Error ? error.message : "Barcode tidak dapat dibuat.";
          errors.push("<li><strong>" + e(title) + "</strong><br>" + e(message) + "</li>");
          return [];
        }
      });
      if (errors.length) {
        warning.innerHTML = '<strong>Periksa label sebelum mencetak</strong><ul>' + errors.join("") + "</ul>";
        warning.hidden = false;
        return;
      }

      const cached = new Map();
      const grid = cells => {
        const html = cells.map(label => {
          if (!cached.has(label)) cached.set(label, labelHtml(label, JsBarcode, e));
          return cached.get(label);
        }).join("");
        return '<div class="barcode-sheet" style="--columns:' + columns + ";--label-width:" + width +
          "mm;--label-height:" + height + "mm;--label-gap:" + labelGap + 'mm;">' + html + "</div>";
      };
      // Render only the visible sheet. A 2,000-label job is assembled on print.
      paper.innerHTML = grid(labels.slice(0, capacity));
      labelCount.textContent = number.format(count) + " label · Halaman 1/" + Math.ceil(count / capacity);
      trial.hidden = !labels.some(label => label.plan.relaxed);
      printJob = { sheet, labels, capacity, grid };
      button.disabled = false;
    } catch (error) {
      warning.textContent = error.message;
      warning.hidden = false;
    }
  }

  function changed(event) {
    if (event.target === fields.preset && labelPresets[fields.preset.value]) {
      const { width, height } = labelPresets[fields.preset.value];
      fields.width.value = number.format(width);
      fields.height.value = number.format(height);
    } else if (event.target === fields.width || event.target === fields.height) {
      fields.preset.value = "custom";
    }
    printJob = null;
    button.disabled = true;
    if (JsBarcode && !frame) frame = requestAnimationFrame(refresh);
  }

  form.oninput = changed;
  form.onchange = event => { if (event.target.tagName === "SELECT") changed(event); };
  form.onsubmit = event => {
    event.preventDefault();
    if (!printJob || ctx.identity() !== user || !ctx.allowed()) return;
    const { sheet, labels, capacity, grid } = printJob;
    const pages = [];
    for (let offset = 0; offset < labels.length; offset += capacity) {
      pages.push(grid(labels.slice(offset, offset + capacity)));
    }
    print(pages.join(""), "barcode-print barcode-" + sheet);
  };
  try {
    JsBarcode = await loadBarcodeLibrary();
    if (!dialog.open) return;
    if (ctx.identity() !== user || !ctx.allowed()) return dialog.close();
    refresh();
  } catch (error) {
    if (dialog.open) { dialog.close(); toast(error.message, "error"); }
  }
}
