export function bindDisplayOrderDrag(list, { rowSelector, gripSelector, idFor, enabled, onDrop, touch = false }) {
  let draggedId = null, touchPointer = null, pendingDrop;
  const rowAt = element => element?.closest(rowSelector);
  const clearTarget = () => list.querySelector('[data-drop-side]')?.removeAttribute('data-drop-side');
  const reset = () => {
    draggedId = null;
    touchPointer = null;
    if (pendingDrop) cancelAnimationFrame(pendingDrop);
    pendingDrop = undefined;
    clearTarget();
  };

  function markTarget(row, y) {
    clearTarget();
    if (!row || idFor(row) === draggedId) return;
    const rect = row.getBoundingClientRect();
    row.dataset.dropSide = y < rect.top + rect.height / 2 ? 'before' : 'after';
  }

  function drop(row, afterTouch = false) {
    const source = draggedId;
    const target = row && idFor(row);
    const after = row?.dataset.dropSide === 'after';
    reset();
    if (!source || !target || source === target || !enabled()) return;
    if (afterTouch) {
      // Keep the original touch target mounted until the native gesture ends.
      pendingDrop = requestAnimationFrame(() => {
        pendingDrop = undefined;
        if (enabled()) onDrop(source, target, after);
      });
    } else onDrop(source, target, after);
  }

  list.ondragstart = event => {
    if (!enabled() || !event.target.closest(gripSelector)) return;
    draggedId = idFor(rowAt(event.target));
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggedId);
  };
  list.ondragover = event => {
    const row = rowAt(event.target);
    if (!draggedId || !row) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    markTarget(row, event.clientY);
  };
  list.ondragleave = event => { if (!list.contains(event.relatedTarget)) clearTarget(); };
  list.ondragend = reset;
  list.ondrop = event => {
    const row = rowAt(event.target);
    if (!draggedId || !row) return;
    event.preventDefault();
    drop(row);
  };

  if (touch) {
    const touchTarget = event => {
      const row = rowAt(document.elementFromPoint(event.clientX, event.clientY));
      return list.contains(row) ? row : null;
    };
    list.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'touch' || touchPointer !== null || !enabled() || !event.target.closest(gripSelector)) return;
      event.preventDefault();
      draggedId = idFor(rowAt(event.target));
      touchPointer = event.pointerId;
      list.setPointerCapture(event.pointerId);
    });
    list.addEventListener('pointermove', event => {
      if (event.pointerId === touchPointer) markTarget(touchTarget(event), event.clientY);
    });
    list.addEventListener('pointerup', event => {
      if (event.pointerId === touchPointer) drop(touchTarget(event), true);
    });
    list.addEventListener('lostpointercapture', event => {
      if (event.pointerId === touchPointer) reset();
    });
  }

  return reset;
}
