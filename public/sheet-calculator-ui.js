import { calculateSheetCapacity, productSheetProfile } from './sheet-calculator.js';
import {
  calculateStickerA3Layout, stickerA3Snapshot, STICKER_A3_CALCULATOR, STICKER_A3_MEDIA, STICKER_A3_MEDIA_LABEL
} from './sticker-a3-calculator.js';

export function sheetCalculatorHtml(product, kind) {
  const informational = product && !/^(lbr|lembar)$/i.test(product.unitName || product.saleUnit || 'lembar');
  const sticker = kind === 'sticker';
  const gap = sticker ? `<label class="field sheet-gap"><span>Jarak antarobjek</span><select id="sheet-gap">
    <option value="3">3 mm — Standar</option><option value="2">2 mm — Minimum</option></select></label>` : '';
  const { widthMm, lengthMm, marginMm } = STICKER_A3_MEDIA;
  const printable = size => ((size - 2 * marginMm) / 10).toLocaleString('id-ID');
  const area = sticker ? `Area setelah margin ${printable(widthMm)} × ${printable(lengthMm)} cm` : '';
  return `<aside id="sheet-calculator" class="sheet-calculator hidden" aria-label="Kalkulator kapasitas per lembar"><div class="sheet-heading"><strong>Kalkulator ukuran</strong><button type="button" id="sheet-close" class="text-button" aria-label="Tutup kalkulator">×</button></div><div id="sheet-area" class="sheet-area">${sticker ? STICKER_A3_MEDIA_LABEL : ''}</div><small id="sheet-format">${area}</small>
    ${informational ? '<p class="sheet-unit-help">Kapasitas ini untuk satu lembar bahan. Jumlah pesanan tetap mengikuti satuan jual produk dan tidak diubah oleh kalkulator.</p>' : ''}
    <div class="sheet-dimensions"><label class="field"><span id="sheet-length-label">Panjang</span><span class="input-with-unit"><input id="sheet-length" type="text" inputmode="decimal" value="10" aria-labelledby="sheet-length-label"><b>cm</b></span></label><label class="field"><span id="sheet-width-label">Lebar</span><span class="input-with-unit"><input id="sheet-width" type="text" inputmode="decimal" value="8" aria-labelledby="sheet-width-label"><b>cm</b></span></label></div>${gap}<label class="sheet-rotation"><input id="sheet-rotation" type="checkbox" checked> Rotasi 90° otomatis</label>
    <div id="sheet-result" class="sheet-result" aria-live="polite"></div><div id="sheet-error" class="sheet-error hidden" role="alert"></div><details class="sheet-preview"><summary>Pratinjau susunan cetak</summary><svg id="sheet-paper" role="img" aria-label="Susunan gambar pada satu lembar"></svg><small id="sheet-grid"></small></details></aside>`;
}

function drawStickerA3Preview(svg, caption, result) {
  const { widthMm, lengthMm, marginMm, cornerMm, dotOffsetMm, dotDiameterMm } = STICKER_A3_MEDIA;
  const corners = [0, widthMm - cornerMm].flatMap(x => [0, lengthMm - cornerMm].map(y =>
    `<rect x="${x}" y="${y}" width="${cornerMm}" height="${cornerMm}" class="sheet-sticker-corner"/>`
  ));
  const dots = [dotOffsetMm, widthMm - dotOffsetMm].flatMap(x => [dotOffsetMm, lengthMm - dotOffsetMm].map(y =>
    `<circle cx="${x}" cy="${y}" r="${dotDiameterMm / 2}" class="sheet-sticker-mark"/>`
  ));
  const rows = result?.rows || [];
  const mixed = rows.some(row => row.rotated) && rows.some(row => !row.rotated);
  const patterns = [], strips = [], numbers = [];
  let objectNumber = 1;
  rows.forEach(({ xMm, yMm, widthMm: width, heightMm: height, usedWidthMm, columns, rotated }, index) => {
    const id = 'sheet-sticker-row-' + index;
    const pitch = width + result.gapMm;
    const color = rotated && mixed ? 'sheet-sticker-rotated' : 'sheet-image-filled';
    patterns.push(`<pattern id="${id}" x="${xMm}" y="${yMm}" width="${pitch}" height="${height}" patternUnits="userSpaceOnUse"><rect width="${width}" height="${height}" class="${color}"/></pattern>`);
    strips.push(`<rect x="${xMm}" y="${yMm}" width="${usedWidthMm}" height="${height}" fill="url(#${id})" data-sheet-columns="${columns}" data-sheet-rotated="${rotated}"/>`);
    if (result.capacity <= 80 && width >= 40 && height >= 31) {
      for (let col = 0; col < columns; col++) {
        numbers.push(`<text x="${xMm + col * pitch + width / 2}" y="${yMm + height / 2}" class="sheet-sticker-number">${objectNumber + col}</text>`);
      }
    }
    objectNumber += columns;
  });
  svg.setAttribute('viewBox', `0 0 ${widthMm} ${lengthMm}`);
  svg.style.aspectRatio = `${widthMm}/${lengthMm}`;
  svg.innerHTML = `<defs>${patterns.join('')}</defs><rect x=".6" y=".6" width="${widthMm - 1.2}" height="${lengthMm - 1.2}" class="sheet-page"/><rect x="${marginMm}" y="${marginMm}" width="${widthMm - 2 * marginMm}" height="${lengthMm - 2 * marginMm}" class="sheet-print-area"/>${corners.join('')}${strips.join('')}${numbers.join('')}${dots.join('')}`;
  caption.textContent = rows.length ? `${rows.length.toLocaleString('id-ID')} baris${mixed ? ' · Orientasi campuran' : rows[0].rotated ? ' · Diputar 90°' : ''}` : '';
  svg.setAttribute('aria-label', `${STICKER_A3_MEDIA_LABEL}, ${(result?.capacity || 0).toLocaleString('id-ID')} gambar per lembar`);
}

export function bindSheetCalculator({ scope, product, kind, profiles, update, saved }) {
  const panel = scope.querySelector('#sheet-calculator');
  if (!panel || !kind) return null;
  const sticker = kind === 'sticker';
  const get = id => scope.querySelector('#sheet-'+id), layout = scope.querySelector('.sheet-config-layout');
  const entry = document.createElement('button'); entry.type = 'button'; entry.id = 'sheet-toggle'; entry.className = 'sheet-toggle'; entry.textContent = '▦ Hitung dari ukuran'; entry.setAttribute('aria-controls','sheet-calculator'); entry.setAttribute('aria-expanded','false');
  const header = scope.querySelector('[data-sheet-entry]');
  const label=scope.querySelector('.quantity-field > span');
  if(label && !header) label.textContent=product.a3Kind==='ready'?'Jumlah produk':'Jumlah Cetak';
  const control=scope.querySelector('.quantity-control');
  if (header) { entry.textContent = 'Hitung dari Ukuran'; header.append(entry); }
  else if(control){const row=document.createElement('div');row.className='sheet-quantity-row';control.replaceWith(row);row.append(control,entry);}
  let active = saved?.active === true || saved?.applied === true, result = null;
  // Editing other cart fields keeps the stored legacy result until recalculation is requested.
  let legacy = sticker && saved?.productId === product.id && saved.snapshot?.calculator !== STICKER_A3_CALCULATOR ? saved.snapshot : null;
  let stickerInputKey;
  function open(show) { if(show) active=true; panel.classList.toggle('hidden',!show); layout?.classList.toggle('sheet-open',show); entry.setAttribute('aria-expanded',String(show)); }
  const input = () => ({ widthCm:get('width').value, lengthCm:get('length').value, allowRotation:get('rotation').checked });
  function draw() {
    const svg=get('paper');
    if (!result) { svg.replaceChildren(); get('grid').textContent=''; return; }
    const p=result.profile,pw=p.paperWidthCm*10,ph=p.paperLengthCm*10,aw=result.areaWidthCm*10,ah=result.areaLengthCm*10,g=p.gapMm;
    const w=(result.rotated?result.lengthCm:result.widthCm)*10,h=(result.rotated?result.widthCm:result.lengthCm)*10,px=w+g,py=h+g;
    const usedW=result.columns*w+(result.columns-1)*g,usedH=result.rows*h+(result.rows-1)*g,x=(pw-usedW)/2,y=(ph-usedH)/2;
    svg.setAttribute('viewBox',`0 0 ${pw} ${ph}`);svg.style.aspectRatio=`${pw}/${ph}`;
    svg.innerHTML=`<defs><pattern id="sheet-filled" x="${x}" y="${y}" width="${px}" height="${py}" patternUnits="userSpaceOnUse"><rect width="${w}" height="${h}" class="sheet-image-filled"/></pattern></defs><rect x=".6" y=".6" width="${pw-1.2}" height="${ph-1.2}" class="sheet-page"/><rect x="${(pw-aw)/2}" y="${(ph-ah)/2}" width="${aw}" height="${ah}" class="sheet-print-area"/><rect x="${x}" y="${y}" width="${usedW}" height="${usedH}" fill="url(#sheet-filled)"/>`;
    svg.setAttribute('aria-label',`${result.capacity} gambar per lembar, ${result.columns} kolom dan ${result.rows} baris, area ${result.areaWidthCm} × ${result.areaLengthCm} cm, jarak ${g} mm.`);
    get('grid').textContent=`${result.columns} kolom × ${result.rows} baris${result.rotated?' · Diputar 90°':''}`;
  }
  const preview = sticker ? panel.querySelector('.sheet-preview') : null;
  const drawSticker = () => {
    if (preview.open) drawStickerA3Preview(get('paper'), get('grid'), result);
  };
  preview?.addEventListener('toggle', drawSticker);
  function syncSticker() {
    const dimensions = { ...input(), gapMm: Number(get('gap').value) };
    const key = JSON.stringify(dimensions);
    if (key === stickerInputKey) return;
    stickerInputKey = key;
    let error = '';
    try { result = calculateStickerA3Layout(dimensions); }
    catch (e) { result = null; error = e.message; }
    get('error').textContent = error;
    get('error').classList.toggle('hidden', !error);
    get('result').innerHTML = `<div><span>Hasil per lembar</span><strong>${(result?.capacity || 0).toLocaleString('id-ID')} pcs</strong></div>`;
    drawSticker();
  }
  function sync() {
    if (sticker) return syncSticker();
    const variantId=scope.querySelector('input[name="material-variant"]:checked')?.value || '';
    const profile=saved?.profile && saved.productId===product.id && saved.variantId===variantId ? saved.profile : productSheetProfile(product,profiles,variantId);
    if(profile){const aw=Math.min(profile.areaWidthCm,profile.cuttingWidthCm),ah=Math.min(profile.areaLengthCm,profile.cuttingLengthCm);get('area').textContent=`Area gambar ${aw.toLocaleString('id-ID')} × ${ah.toLocaleString('id-ID')} cm`;get('format').textContent=`${profile.name} · Jarak ${profile.gapMm} mm`;}
    let error='';
    try{if(!profile)throw new Error('Pilih varian bahan dengan profil kalkulator');result=calculateSheetCapacity(profile,input());}
    catch(e){result=null;error=e.message;}
    get('error').textContent=error;get('error').classList.toggle('hidden',!error);get('result').classList.toggle('hidden',!!error);
    if(result)get('result').innerHTML=`<div><span>Hasil per lembar</span><strong>${result.capacity.toLocaleString('id-ID')} pcs</strong></div>`;
    draw();
  }
  entry.onclick=()=>{const show=panel.classList.contains('hidden');if(show)legacy=null;open(show);update();};get('close').onclick=()=>open(false);
  panel.addEventListener('input',update);panel.addEventListener('change',update);
  if(saved)open(!!saved.open);
  sync();
  function snapshot() {
    if (!active) return null;
    if (legacy) {
      if (legacy.mode === 'capacity') return structuredClone(legacy);
      // The oldest snapshots required a specific sheet count. Keep the old
      // calculator's capacity-only behavior when saving a cart edit.
      try { return calculateSheetCapacity(legacy.profile, legacy); }
      catch { return null; }
    }
    return result && (sticker ? stickerA3Snapshot(result) : structuredClone(result));
  }
  return {
    sync, snapshot, validate:()=> '',
    capture:()=>({active,open:!panel.classList.contains('hidden'),profile:result?.profile,snapshot:legacy,
      productId:product.id,variantId:scope.querySelector('input[name="material-variant"]:checked')?.value || ''})
  };
}

export function sheetProfileOptions(profiles, current='', inherit=false) {
  const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  return (inherit?'<option value="">Ikuti profil produk</option>':'')+(profiles || []).map(p=>`<option value="${escape(p.id)}" ${p.id===current?'selected':''}>${escape(p.name)}</option>`).join('');
}
