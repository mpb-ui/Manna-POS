import { bindBackdropClose } from './dialog-dismiss.js';
import { driveLink } from './project-item.js';
import { itemQuantityLabel } from './item-workflow.js';
import { holdLabel } from './hold-label.js';
import { PROJECT_CONFLICT_MESSAGE } from './project-live.js';
import { cancellationLocked } from './cancellation-rules.js';

let activeItem;
export function syncProjectItem(findOrder) {
  if (!activeItem) return;
  const order = findOrder(activeItem.orderId);
  activeItem.lock(cancellationLocked(order));
  activeItem.receive(order?.items.find(item => item.itemId === activeItem.itemId));
}

export function closeProjectItems() { document.querySelectorAll('.project-item-dialog').forEach(dialog=>dialog.close()); }

export async function openProjectItem({orderId,itemId,api,toast,escapeHtml:h,currentUser,onChanged,latest}) {
  if(document.querySelector('.project-item-dialog[open]'))return;
  const uid=currentUser()?.id, dialog=document.createElement('dialog');
  dialog.className='project-item-dialog';
  dialog.setAttribute('aria-label','Detail item produksi');
  dialog.innerHTML='<p class="project-item-loading">Memuat detail order…</p>';
  document.body.append(dialog);dialog.showModal();bindBackdropClose(dialog);
  const live=()=>dialog.open && dialog.isConnected && currentUser()?.id===uid;
  dialog.addEventListener('close', () => {
    if (activeItem?.dialog === dialog) activeItem = undefined;
    dialog.remove();
  }, { once: true });
  const path=`/api/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}`;
  try {
    const data=await api(path+'/production-details');if(!live())return;
    const item=data.item, editable=data.canEdit;
    const finishes=(item.finishing || []).map(f=>`${f.name}${f.units>1?` × ${f.units}`:''}${f.note?` · ${f.note}`:''}`).join(', ');
    dialog.innerHTML=`<form class="project-item-form"><header class="project-item-head"><div><span>${h(data.code)}</span><h2>${h(data.customerName)}</h2></div><button type="button" class="project-item-close" aria-label="Tutup detail order"><img src="/project-assets/close.svg" alt=""></button></header><div class="project-item-body"><section class="project-item-card"><h3><span>${data.itemNumber}</span>${h(item.productName)}</h3><div class="project-item-specs"><div><strong>${h(item.variantSummary || 'Pesanan')}</strong><strong>${h(itemQuantityLabel(item))}</strong></div>${(item.details || []).map(line=>`<p>${h(line)}</p>`).join('')}${finishes?`<div><span>Finishing</span><span>${h(finishes)}</span></div>`:''}<div><span>File</span><span>${h(item.templateDesign || item.fileService?.name || 'File Siap Cetak')}${item.fileService?.quantity>1?` × ${item.fileService.quantity}`:''}</span></div>${item.fileService?.note?`<p>${h(item.fileService.note)}</p>`:''}</div></section><label class="project-item-note"><span>Catatan <small>(opsional)</small></span><textarea name="productionNote" rows="2" maxlength="2000" placeholder="Catatan untuk produksi…" ${editable?'':'readonly'}>${h(item.productionNote)}</textarea></label><label class="project-item-link"><span>Link Google Drive <small>(opsional)</small> <img src="/project-assets/link.svg" alt=""></span><input type="url" name="driveUrl" maxlength="2048" value="${h(item.driveUrl)}" placeholder="https://drive.google.com/…" ${editable?'':'readonly'}></label><div data-saved-link></div><div data-item-hold></div><p class="project-item-feedback" role="status" aria-live="polite"></p><button type="button" class="secondary" data-project-reconcile hidden>Muat data terbaru</button></div>${editable?'<footer class="project-item-footer"><button type="submit" class="primary">Simpan</button></footer>':''}</form>`;
    const form=dialog.querySelector('form'),feedback=dialog.querySelector('[role=status]');
    const reload = form.querySelector('[data-project-reconcile]');
    const note = form.elements.productionNote, url = form.elements.driveUrl;
    let pending, holdConflict = false, removed = false;
    let locked = data.cancellationPending;
    const lockNote = document.createElement('p');
    lockNote.className = 'invoice-cancellation-notice';
    lockNote.textContent = 'Pengajuan Pembatalan';
    form.querySelector('.project-item-body').prepend(lockNote);
    function lock(value) {
      locked = value;
      lockNote.hidden = !locked;
      note.readOnly = url.readOnly = locked || !editable;
      const submit = form.querySelector('[type=submit]');
      if (submit) submit.disabled = locked || busy();
      form.querySelectorAll('[data-item-hold] button, [data-item-hold] input, [data-item-hold] select, [data-item-hold] textarea')
        .forEach(control => { control.disabled = locked || busy(); });
    }
    const dirty = () => note.value !== data.item.productionNote || url.value !== data.item.driveUrl;
    const busy = () => dialog.hasAttribute('data-saving');
    const editingHold = () => form.elements.holdReason;
    function warn() {
      reload.hidden = false;
      feedback.textContent = PROJECT_CONFLICT_MESSAGE;
    }
    function merge(current, keepDraft) {
      const previous = data.item;
      if (!keepDraft || note.value === previous.productionNote) note.value = current.productionNote;
      if (!keepDraft || url.value === previous.driveUrl) url.value = current.driveUrl;
      const updateHold = !editingHold() && (previous.hold?.updatedAt !== current.hold?.updatedAt || previous.status !== current.status);
      Object.assign(previous, { productionNote: current.productionNote, driveUrl: current.driveUrl, productionRevision: current.productionRevision,
        hold: current.hold, status: current.status });
      pending = undefined;
      holdConflict = false;
      savedLink();
      if (updateHold) holdTools();
      reload.hidden = true;
      if (feedback.textContent === PROJECT_CONFLICT_MESSAGE) feedback.textContent = '';
    }
    function receive(current) {
      if (!live()) return;
      if (!current) {
        removed = true;
        feedback.textContent = 'Produk tidak lagi berada di Project Management.';
        return;
      }
      removed = false;
      if (current.productionRevision < data.item.productionRevision) return;
      const detailsChanged = current.productionRevision !== data.item.productionRevision;
      const holdChanged = current.hold?.updatedAt !== data.item.hold?.updatedAt;
      const statusChanged = current.status !== data.item.status;
      if (!detailsChanged && !holdChanged && !statusChanged) return;
      const textEditing = document.activeElement === note || document.activeElement === url || dirty();
      if (busy() || detailsChanged && textEditing || (holdChanged || statusChanged) && editingHold()) {
        pending = current;
        holdConflict = holdChanged;
        if (!busy()) warn();
      } else merge(current, true);
    }
    function reconcileIdle() {
      if (pending && !busy() && !dirty() && !editingHold() && !holdConflict &&
          ![note, url].includes(document.activeElement)) merge(pending, true);
    }
    form.addEventListener('focusout', () => queueMicrotask(reconcileIdle));
    reload.onclick = async () => {
      reload.disabled = true;
      try {
        const result = await api(path + '/production-details');
        if (live() && result.item.productionRevision >= data.item.productionRevision) merge(result.item, true);
      } catch (error) {
        if (live()) feedback.textContent = error.message;
      } finally { reload.disabled = false; }
    };
    function reportError(error) {
      if (!live()) return;
      if (error.code?.startsWith('STALE_ITEM_')) {
        warn();
        toast(PROJECT_CONFLICT_MESSAGE, 'error');
      } else {
        feedback.textContent = error.message;
        toast(error.message, 'error');
      }
    }
    dialog.querySelector('.project-item-close').onclick=()=>{if(!dialog.hasAttribute('data-saving'))dialog.close();};
    dialog.addEventListener('cancel',event=>{if(dialog.hasAttribute('data-saving'))event.preventDefault();});
    function savedLink() {
      let link='';try{link=driveLink(data.item.driveUrl || '');}catch{}
      dialog.querySelector('[data-saved-link]').innerHTML=link?`<a class="project-item-open-link" href="${h(link)}" target="_blank" rel="noopener noreferrer">Buka link tersimpan ↗</a>`:'';
    }
    function holdTools() {
      const host=dialog.querySelector('[data-item-hold]'),hold=data.item.hold;
      host.innerHTML=`${hold?`<div class="project-item-held"><strong>Ⅱ ${h(holdLabel(hold.reason))}</strong>${hold.note?`<p>${h(hold.note)}</p>`:''}</div>`:''}${editable && data.item.status!=='SELESAI'?`<button type="button" class="secondary" data-hold-action>${hold?'Lepaskan Tertahan':'Ⅱ Tandai Tertahan'}</button>`:''}`;
      host.querySelector('[data-hold-action]')?.addEventListener('click',async()=>{
        if (locked) return;
        if(hold)return updateHold({release:true},host.querySelector('button'));
        const reasons=['Menunggu approval customer','Menunggu file customer','Bahan belum tersedia','Menunggu pembayaran','Kendala mesin','Alasan lainnya'];
        host.innerHTML=`<fieldset class="project-item-hold-editor"><legend>Tandai item tertahan</legend><label>Alasan<select name="holdReason">${reasons.map(reason=>`<option value="${h(reason)}">${h(holdLabel(reason))}</option>`).join('')}</select></label><label>Catatan alasan <small>(opsional)</small><textarea name="holdNote" rows="2" maxlength="1000"></textarea></label><div><button type="button" class="secondary" data-hold-cancel>Batal</button><button type="button" class="secondary" data-hold-save>Simpan Penanda</button></div></fieldset>`;
        host.querySelector('[data-hold-cancel]').onclick = () => {
          if (busy()) return;
          holdTools();
          holdConflict = false;
          reconcileIdle();
        };
        host.querySelector('[data-hold-save]').onclick=event=>updateHold({reason:form.elements.holdReason.value,note:form.elements.holdNote.value},event.currentTarget);
      });
      lock(locked);
    }
    async function updateHold(body,button) {
      if (locked || removed || busy()) return;
      button.disabled=true;dialog.setAttribute('data-saving','');
      try { const result=await api(path+'/hold',{method:'PATCH',body:JSON.stringify({...body,expectedHoldUpdatedAt:data.item.hold?.updatedAt || null})});if(!live())return;data.item.hold=result.item.hold;holdTools();onChanged(result);feedback.textContent=body.release?'Penanda tertahan dilepas.':'Penanda tertahan disimpan.'; }
      catch (error) { reportError(error); }
      finally {
        dialog.removeAttribute('data-saving'); lock(locked);
        const current = latest?.();
        if (current) receive(current);
      }
    }
    form.onsubmit=async event=>{
      event.preventDefault();if(!editable || locked || busy() || removed)return;
      const button=form.querySelector('[type=submit]');button.disabled=true;dialog.setAttribute('data-saving','');feedback.textContent='Menyimpan…';
      try {
        const link=driveLink(form.elements.driveUrl.value);
        const result=await api(path+'/production-details',{method:'PATCH',body:JSON.stringify({productionNote:form.elements.productionNote.value,driveUrl:link,expectedRevision:data.item.productionRevision})});
        if(!live())return;onChanged(result);dialog.close();toast('Catatan dan link produksi disimpan.');
      } catch (error) { reportError(error); }
      finally { dialog.removeAttribute('data-saving'); lock(locked); }
    };
    savedLink();holdTools();dialog.querySelector('.project-item-close').focus();
    const tracked = { dialog, orderId, itemId, receive, lock };
    activeItem = tracked;
    const current = latest?.();
    if (current) receive(current);
  } catch(error){if(live()){dialog.close();toast(error.message,'error');}}
}
