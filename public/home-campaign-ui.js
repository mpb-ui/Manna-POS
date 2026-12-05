import { masterPanelHeader } from "./page-header.js";
import {bindBackdropClose} from './dialog-dismiss.js';
import {CAMPAIGN_HOME_LIMIT,CAMPAIGN_ITEM_LIMIT,visibleCampaignItems,campaignStartingPrice,campaignUnit} from './campaign-rules.js';
import { productCardContent } from './product-card.js';
const arrow='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 8h9M8 3l5 5-5 5"/></svg>';
export function createHomeCampaignUI({state,root,api,e,money,moneyField,bindMoneyInputs,parseMoney,toast,header,bindHeader,load,onProduct,timeToInput,timeToIso}) {
  let generation=0,homeTimer=null;
  const uid=()=>state.currentUser?.id;
  const currentItems=()=>visibleCampaignItems(state.homeCampaign,state.products || []);
  const thumb=source=>`<span class="campaign-thumbnail"><span ${source?'hidden':''} aria-hidden="true">▧</span>${source?`<img src="${e(source)}" width="66" height="66" alt="" loading="lazy">`:''}</span>`;
  const card = row => {
    const { product } = row;
    const category = e(product.category);
    const recommendation = e(product.recommendation || 'Produk pilihan');
    const content = productCardContent(product, { e, money }, {
      price: campaignStartingPrice(row, product), unit: campaignUnit(product), startingFrom: true
    });
    const details = `<span class="campaign-product-meta"><small class="campaign-product-category" title="${category}">${category}</small><small class="campaign-product-recommendation" title="${recommendation}">★ ${recommendation}</small></span>`;
    return `<button type="button" class="product-card product-card--featured campaign-product-card" data-campaign-product="${e(row.productId)}" title="${e(product.name)}">${thumb(row.thumbnail)}<span class="campaign-product-copy">${content}${details}</span><span class="campaign-arrow">${arrow}</span></button>`;
  };
  function homeHtml(){const rows=currentItems(),c=state.homeCampaign;if(!rows.length)return '<div class="home-campaign-slot" data-home-campaign-root></div>';return `<div class="home-campaign-slot" data-home-campaign-root>${section(rows,c)}</div>`;}
  function section(rows,c){return `<section class="home-campaign-section"><div class="campaign-section-heading"><div><h3>${e(c.title || 'Campaign Pilihan')}</h3>${c.subtitle?`<p>${e(c.subtitle)}</p>`:''}</div><button type="button" class="campaign-guide-trigger" data-campaign-guide>Panduan Penawaran</button></div><div class="campaign-product-grid">${rows.slice(0,CAMPAIGN_HOME_LIMIT).map(card).join('')}</div>${rows.length>CAMPAIGN_HOME_LIMIT?`<button type="button" class="campaign-more" data-campaign-more>Lihat Semua (${rows.length})</button>`:''}</section>`;}
  function imageFallback(scope){scope.querySelectorAll('.campaign-thumbnail img').forEach(img=>img.onerror=()=>{img.hidden=true;img.previousElementSibling.hidden=false;});}
  const modal=(title,html)=>{const d=document.createElement('dialog');d.className='campaign-dialog';d.innerHTML=`<div class="detail-head"><h2>${e(title)}</h2><button type="button" class="detail-close" aria-label="Tutup">×</button></div><div class="campaign-dialog-body">${html}</div>`;document.body.append(d);d.querySelector('.detail-close').onclick=()=>d.close();d.onclose=()=>d.remove();if(state.view==='master')bindBackdropClose(d);d.showModal();return d;};
  function openGuide(){const c=state.homeCampaign,rows=currentItems();modal('Panduan Penawaran',`${c.guide?`<p class="campaign-guide-common">${e(c.guide)}</p>`:''}${rows.map(r=>`<article class="campaign-guide-product"><h3>${e(r.product.name)}</h3><p>${e(r.guide || 'Panduan penawaran belum tersedia untuk produk ini.')}</p></article>`).join('')}`);}
  function bindHome(scope){imageFallback(scope);scope.querySelectorAll('[data-campaign-product]').forEach(button=>button.onclick=()=>{scope.closest('dialog')?.close();onProduct(button.dataset.campaignProduct);});scope.querySelector('[data-campaign-guide]')?.addEventListener('click',openGuide);scope.querySelector('[data-campaign-more]')?.addEventListener('click',()=>{const d=modal(state.homeCampaign.title,`<div class="campaign-product-grid">${currentItems().map(card).join('')}</div>`);bindHome(d);});}
  function stopHome(){clearInterval(homeTimer);homeTimer=null;}
  function mountHome(refreshProducts) {
    stopHome();
    const slot = root.querySelector('[data-home-campaign-root]');
    if (!slot) return;
    bindHome(slot);
    const fingerprint = rows => JSON.stringify(rows.map(row => [row.id, campaignStartingPrice(row, row.product)]));
    let signature = fingerprint(currentItems());
    homeTimer = setInterval(() => {
      if (state.view !== 'pos' || !slot.isConnected) return stopHome();
      const rows = currentItems();
      const next = fingerprint(rows);
      if (next !== signature) {
        signature = next;
        slot.innerHTML = rows.length ? section(rows, state.homeCampaign) : '';
        bindHome(slot);
      }
      refreshProducts();
    }, 30000);
  }
  function reset(){generation++;stopHome();document.querySelectorAll('.campaign-dialog').forEach(d=>d.close());}
  async function mountSettings(){
    const token=++generation,identity=uid(),valid=()=>token===generation&&identity===uid()&&state.view==='master'&&state.masterTab==='campaigns';
    root.innerHTML=`<div class="master-page master-data-page">${header()}<section class="panel campaign-settings-loading">Memuat pengaturan campaign…</section></div>`;bindHeader();
    let campaign;try{campaign=(await api('/api/home-campaign')).campaign;}catch(error){if(valid())toast(error.message,'error');return;}if(!valid())return;
    root.querySelector('.campaign-settings-loading').outerHTML=`<section class="panel campaign-settings-panel">${masterPanelHeader('Campaign Pilihan di Home',{actions:'<button type="button" class="primary" id="add-master">+ Tambah Produk Campaign</button>'})}<form id="campaign-settings-form"><p class="product-note">Empat produk pertama yang aktif tampil di Home. Produk berikutnya tersedia melalui Lihat Semua.</p><div class="form-grid"><label class="field"><span>Judul bagian</span><input name="title" maxlength="80" required value="${e(campaign.title)}"></label><label class="field"><span>Keterangan singkat</span><input name="subtitle" maxlength="180" value="${e(campaign.subtitle)}"></label><label class="field full"><span>Panduan penawaran umum (opsional)</span><textarea name="guide" maxlength="3000">${e(campaign.guide || '')}</textarea></label></div><div data-campaign-rows></div><p class="product-note">Pemilihan campaign tidak mengubah harga jual, diskon, atau stok. Produk nonaktif dan produk di luar periode tidak ditampilkan.</p><div class="form-footer campaign-settings-footer"><button type="submit" class="primary">Simpan Campaign</button></div></form></section>`;
    bindHeader();
    const form=root.querySelector('#campaign-settings-form'),list=form.querySelector('[data-campaign-rows]'),pending=new Set();let saving=false;
    const products=[...state.allProducts].sort((a,b)=>a.name.localeCompare(b.name,'id'));
    function renumber(){[...list.children].forEach((node,i)=>{node.querySelector('[data-campaign-number]').textContent='Produk '+(i+1);node.querySelector('[data-campaign-up]').disabled=i===0;node.querySelector('[data-campaign-down]').disabled=i===list.children.length-1;});}
    function appendRow(row={}){
      if(list.children.length>=CAMPAIGN_ITEM_LIMIT)return toast(`Maksimal ${CAMPAIGN_ITEM_LIMIT} produk campaign`,'error');
      const node=document.createElement('fieldset');node.className='campaign-editor-row';node.dataset.campaignId=row.id || crypto.randomUUID();node.dataset.thumbnail=row.thumbnail || '';
      node.innerHTML=`<legend data-campaign-number></legend><div class="campaign-row-toolbar"><label class="deposit-check"><input type="checkbox" data-campaign-enabled ${row.enabled!==false?'checked':''}> Aktif</label><div><button type="button" class="secondary" data-campaign-up aria-label="Naikkan urutan">↑</button><button type="button" class="secondary" data-campaign-down aria-label="Turunkan urutan">↓</button><button type="button" class="secondary" data-campaign-remove>Hapus</button></div></div><div class="campaign-editor-content"><div class="campaign-image-editor">${thumb(row.thumbnail)}<input type="file" data-campaign-upload accept="image/jpeg,image/png,image/webp" hidden><button type="button" class="secondary" data-campaign-image-button>${row.thumbnail?'Ganti':'Upload'} Thumbnail</button><button type="button" class="text-button" data-campaign-clear-image>Hapus Gambar</button><small>JPG, PNG, WebP. Gambar dipotong persegi dan diperkecil otomatis.</small></div><div class="campaign-editor-fields"><label class="field"><span>Produk</span><input type="search" data-campaign-search placeholder="Cari nama atau SKU" aria-label="Cari produk campaign"><select data-campaign-select required aria-label="Produk campaign"></select></label><label class="field"><span>Harga mulai dari (opsional)</span>${moneyField('startingPrice',row.startingPrice==null?'':row.startingPrice,'data-optional-money data-campaign-price inputmode="numeric"')}<small data-campaign-price-help></small></label><div class="form-grid"><label class="field"><span>Mulai · WITA (opsional)</span><input type="datetime-local" data-campaign-start value="${timeToInput(row.startsAt)}"></label><label class="field"><span>Selesai · WITA (opsional)</span><input type="datetime-local" data-campaign-end value="${timeToInput(row.endsAt)}"></label></div><label class="field"><span>Panduan penawaran produk (opsional)</span><textarea data-campaign-guide-text maxlength="1500">${e(row.guide || '')}</textarea></label></div></div>`;
      const select=node.querySelector('[data-campaign-select]'),search=node.querySelector('[data-campaign-search]');
      function options(value=select.value){const q=search.value.trim().toLocaleLowerCase('id');select.innerHTML='<option value="">Pilih produk</option>'+products.filter(p=>p.id===value||!q||`${p.name} ${p.sku || ''}`.toLocaleLowerCase('id').includes(q)).map(p=>`<option value="${e(p.id)}" ${p.id===value?'selected':''}>${e(p.name)}${p.active===false?' · Nonaktif':''}</option>`).join('');}
      function priceHelp(){const p=products.find(p=>p.id===select.value);node.querySelector('[data-campaign-price-help]').textContent=p?'Kosongkan untuk harga otomatis '+money(campaignStartingPrice({startingPrice:null},p))+' '+campaignUnit(p)+'. Harga pesanan mengikuti konfigurasi produk.':'Kosongkan untuk mengikuti harga produk.';}
      options(row.productId || '');priceHelp();search.oninput=()=>options();select.onchange=priceHelp;
      const price=node.querySelector('[data-campaign-price]');if(row.startingPrice==null)price.value='';bindMoneyInputs(node);
      node.querySelector('[data-campaign-remove]').onclick=()=>{node.remove();renumber();};node.querySelector('[data-campaign-up]').onclick=()=>{if(node.previousElementSibling)list.insertBefore(node,node.previousElementSibling);renumber();};node.querySelector('[data-campaign-down]').onclick=()=>{if(node.nextElementSibling)list.insertBefore(node.nextElementSibling,node);renumber();};
      const setImage=src=>{node.dataset.thumbnail=src;node.querySelector('.campaign-thumbnail').outerHTML=thumb(src);node.querySelector('[data-campaign-image-button]').textContent=src?'Ganti Thumbnail':'Upload Thumbnail';imageFallback(node);};
      const upload=node.querySelector('[data-campaign-upload]');node.querySelector('[data-campaign-image-button]').onclick=()=>upload.click();node.querySelector('[data-campaign-clear-image]').onclick=()=>{node._imageSequence=(node._imageSequence || 0)+1;upload.value='';setImage('');};
      upload.onchange=()=>{const file=upload.files[0];if(!file)return;const sequence=node._imageSequence=(node._imageSequence || 0)+1;const task=resizeCampaignThumbnail(file).then(src=>{if(valid()&&node.isConnected&&sequence===node._imageSequence)setImage(src);}).catch(error=>{if(valid())toast(error.message,'error');}).finally(()=>pending.delete(task));pending.add(task);};
      list.append(node);imageFallback(node);renumber();return node;
    }
    campaign.items.forEach(appendRow);root.querySelector('#add-master').onclick=()=>appendRow();
    form.onsubmit=async event=>{event.preventDefault();if(saving)return;saving=true;const submit=form.querySelector('[type=submit]');submit.disabled=true;
      try{await Promise.all([...pending]);if(!valid()||!form.isConnected||!form.reportValidity())return;
        const items=[...list.children].map(node=>({id:node.dataset.campaignId,productId:node.querySelector('[data-campaign-select]').value,enabled:node.querySelector('[data-campaign-enabled]').checked,thumbnail:node.dataset.thumbnail,startingPrice:node.querySelector('[data-campaign-price]').value.trim()?parseMoney(node.querySelector('[data-campaign-price]').value):null,guide:node.querySelector('[data-campaign-guide-text]').value,startsAt:timeToIso(node.querySelector('[data-campaign-start]').value),endsAt:timeToIso(node.querySelector('[data-campaign-end]').value)}));
        await api('/api/home-campaign',{method:'PUT',body:JSON.stringify({title:form.elements.title.value,subtitle:form.elements.subtitle.value,guide:form.elements.guide.value,revision:campaign.revision,items})});if(!valid())return;await load();toast('Campaign berhasil disimpan');
      }catch(error){if(valid())toast(error.message,'error');}finally{saving=false;submit.disabled=false;}
    };
  }
  return {homeHtml,mountHome,mountSettings,stopHome,reset};
}
export async function resizeCampaignThumbnail(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Pilih gambar JPG, PNG, atau WebP');if(file.size>8*1024*1024)throw new Error('Gambar maksimal 8 MB');
  const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>50000000)throw new Error('Resolusi gambar terlalu besar');const canvas=document.createElement('canvas');canvas.width=176;canvas.height=176;const ctx=canvas.getContext('2d'),side=Math.min(img.naturalWidth,img.naturalHeight);ctx.fillStyle='#fff';ctx.fillRect(0,0,176,176);ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,176,176);let src=canvas.toDataURL('image/webp',.84);if(src.length>128000)src=canvas.toDataURL('image/jpeg',.7);if(src.length>128000)throw new Error('Gambar tidak dapat diperkecil. Gunakan gambar lain.');return src;}finally{URL.revokeObjectURL(url);}
}
