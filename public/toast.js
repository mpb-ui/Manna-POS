const states = {
  refresh: { duration: 0, priority: 2, icon: '' },
  approval: { duration: 0, priority: 2, icon: '' },
  success: { duration: 3500, priority: 0, icon: '<path d="m5 12 4 4L19 6"/>' },
  info: { duration: 4000, priority: 0, icon: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>' },
  warning: { duration: 6000, priority: 1, icon: '<path d="M10.3 4.7 2.8 18a1.7 1.7 0 0 0 1.5 2.5h15.4a1.7 1.7 0 0 0 1.5-2.5L13.7 4.7a2 2 0 0 0-3.4 0ZM12 9v4m0 3.5h.01"/>' },
  error: { duration: 8000, priority: 2, icon: '<path d="m6 6 12 12M18 6 6 18"/>' }
};
const providers = new WeakMap();
const iconSvg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

export function createToastProvider(doc = document) {
  if (providers.has(doc)) return providers.get(doc);
  const win = doc.defaultView;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const portal = doc.createElement('div');
  portal.className = 'toast-portal';
  const stack = doc.createElement('div');
  stack.id = 'toast';
  stack.className = 'toast-stack';
  stack.hidden = true;
  const supportsPopover = typeof stack.showPopover === 'function';
  if (supportsPopover) stack.setAttribute('popover', 'manual');
  const status = liveRegion('status');
  const alert = liveRegion('alert');
  portal.append(stack, status, alert);
  doc.body.append(portal);

  const dialogs = [...doc.querySelectorAll('dialog:modal')];
  const cards = [];
  let activeDialog, nextId = 0, positionFrame = 0;
  const capacity = () => win.innerHeight <= 500 ? 1 : win.innerWidth <= 480 ? 2 : 3;
  const popoverOpen = () => supportsPopover && stack.matches(':popover-open');

  function liveRegion(role) {
    const region = doc.createElement('div');
    region.className = 'visually-hidden';
    region.setAttribute('role', role);
    region.setAttribute('aria-atomic', 'true');
    return region;
  }

  function announce(entry) {
    const region = entry.type === 'error' || entry.persistent ? alert : status;
    const message = doc.createElement('span');
    message.textContent = [entry.title, entry.description].filter(Boolean).join('. ');
    region.replaceChildren(message);
  }

  function positionStack() {
    stack.style.removeProperty('--toast-clearance');
    if (!cards.length) return;
    const protectedControl = activeDialog
      ? activeDialog.querySelector('.detail-close, [data-dialog-close], [aria-label="Tutup"]')
      : doc.querySelector('.top-navigation');
    if (!protectedControl) return;
    const control = protectedControl.getBoundingClientRect();
    const bounds = stack.getBoundingClientRect();
    if (control.width && control.height && control.left < bounds.right && control.right > bounds.left &&
        control.top < bounds.bottom && control.bottom > bounds.top && control.bottom + 72 < win.innerHeight) {
      stack.style.setProperty('--toast-clearance', `${Math.ceil(control.bottom + 8)}px`);
    }
  }

  function syncLayer(raise = false) {
    const parent = activeDialog || doc.body;
    const moving = portal.parentNode !== parent;
    const focused = !moving && stack.contains(doc.activeElement) ? doc.activeElement : null;
    if (popoverOpen() && (moving || raise || !cards.length)) stack.hidePopover();
    // A modal makes the rest of the document inert, including other top-layer elements.
    if (moving) {
      status.replaceChildren();
      alert.replaceChildren();
      parent.append(portal);
    }
    stack.hidden = !cards.length;
    stack.classList.toggle('show', cards.length > 0);
    if (supportsPopover && cards.length && !popoverOpen()) stack.showPopover();
    if (focused?.isConnected && doc.activeElement !== focused) focused.focus({ preventScroll: true });
    positionStack();
  }

  function syncDialogs(records) {
    let activeChanged = false;
    for (const { type, target } of records) {
      if (type !== 'attributes' || target.tagName !== 'DIALOG') continue;
      if (target === activeDialog) activeChanged = true;
      const index = dialogs.indexOf(target);
      if (index >= 0) dialogs.splice(index, 1);
      if (target.isConnected && target.matches(':modal')) dialogs.push(target);
    }
    while (dialogs.length && !(dialogs.at(-1).isConnected && dialogs.at(-1).matches(':modal'))) dialogs.pop();
    const top = dialogs.at(-1) || null;
    if (top === activeDialog && !activeChanged) return;
    activeDialog = top;
    syncLayer(activeChanged);
  }

  const observer = new win.MutationObserver(syncDialogs);
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  function onToggle(event) {
    if (event.target !== stack && cards.length && supportsPopover && event.target.matches(':popover-open')) syncLayer(true);
  }
  function schedulePosition() {
    if (!cards.length || positionFrame) return;
    positionFrame = win.requestAnimationFrame(() => { positionFrame = 0; positionStack(); });
  }
  function onResize() {
    while (cards.length > capacity()) {
      const entry = evictionCandidate();
      if (!entry) break;
      remove(entry);
    }
    schedulePosition();
  }
  function onMotionChange() {
    if (reducedMotion.matches) cards.forEach(entry => entry.animation?.finish());
  }
  doc.addEventListener('toggle', onToggle, true);
  doc.addEventListener('scroll', schedulePosition, true);
  win.addEventListener('resize', onResize);
  reducedMotion.addEventListener('change', onMotionChange);

  function evictionCandidate() {
    return [...cards].reverse().filter(entry => entry.leaving || !entry.persistent)
      .reduce((selected, entry) => !selected || entry.priority < selected.priority ? entry : selected, null);
  }

  function stopClock(entry) {
    win.clearTimeout(entry.timer);
    entry.timer = null;
  }

  function syncClock(entry) {
    if (!entry.ready || entry.leaving || entry.persistent) return;
    if (entry.hovered || entry.card.contains(doc.activeElement)) {
      if (entry.timer !== null) {
        entry.remaining = Math.max(0, entry.endsAt - win.performance.now());
        stopClock(entry);
      }
    } else if (entry.timer === null) {
      entry.endsAt = win.performance.now() + entry.remaining;
      entry.timer = win.setTimeout(() => dismiss(entry.id), entry.remaining);
    }
  }

  function animate(entry, frames, duration, easing, finish) {
    entry.animation?.cancel();
    if (reducedMotion.matches || !entry.card.animate) {
      entry.animation = null;
      finish();
      return;
    }
    const animation = entry.card.animate(frames, { duration, easing, fill: 'both' });
    entry.animation = animation;
    animation.onfinish = () => {
      if (entry.animation !== animation) return;
      animation.cancel();
      entry.animation = null;
      finish();
    };
  }

  function restoreFocus(entry) {
    const previous = entry.previousFocus;
    if (entry.card.contains(doc.activeElement) && previous?.isConnected &&
        (!activeDialog || activeDialog.contains(previous))) previous.focus({ preventScroll: true });
  }

  function remove(entry, update = true) {
    entry.leaving = true;
    stopClock(entry);
    entry.animation?.cancel();
    restoreFocus(entry);
    entry.card.remove();
    cards.splice(cards.indexOf(entry), 1);
    if (update) syncLayer();
  }

  function dismiss(id) {
    const entry = cards.find(item => item.id === id || (typeof id === 'string' && item.key === id));
    if (!entry || entry.leaving) return;
    entry.leaving = true;
    stopClock(entry);
    restoreFocus(entry);
    entry.card.inert = true;
    const style = win.getComputedStyle(entry.card);
    animate(entry, [{ transform: style.transform, opacity: style.opacity }, { transform: 'translateY(-6px)', opacity: 0 }], 180, 'ease-in', () => remove(entry));
  }

  function createCard(entry) {
    const card = doc.createElement('div');
    card.className = 'toast-card';
    card.dataset.state = entry.type;
    card.innerHTML = `<span class="toast-icon">${iconSvg(states[entry.type].icon)}</span>
      <div class="toast-text"><p class="toast-title"></p><p class="toast-description"></p></div>
      <button type="button" class="toast-close" aria-label="Tutup notifikasi">${iconSvg(states.error.icon)}</button>`;
    card.querySelector('.toast-title').textContent = entry.title;
    const description = card.querySelector('.toast-description');
    description.textContent = entry.description;
    description.hidden = !entry.description;
    const close = card.querySelector('.toast-close');
    close.addEventListener('click', event => {
      event.stopPropagation();
      entry.onDismiss?.();
      dismiss(entry.id);
    });
    if (entry.actionLabel && entry.onAction) {
      const action = doc.createElement('button');
      action.type = 'button';
      action.className = 'toast-action';
      action.textContent = entry.actionLabel;
      action.onclick = async () => {
        if (action.disabled) return;
        action.disabled = true;
        try { await entry.onAction(); } finally { action.disabled = false; }
      };
      close.before(action);
    }
    card.addEventListener('pointerenter', () => { entry.hovered = true; syncClock(entry); });
    card.addEventListener('pointerleave', () => { entry.hovered = false; syncClock(entry); });
    card.addEventListener('focusin', event => { entry.previousFocus = event.relatedTarget; syncClock(entry); });
    card.addEventListener('focusout', () => win.queueMicrotask(() => syncClock(entry)));
    return card;
  }

  function toast(message, type = 'success') {
    const options = typeof message === 'string' ? { title: message, type } : message;
    if (!options?.title) return;
    syncDialogs(observer.takeRecords());
    type = Object.hasOwn(states, options.type) ? options.type : 'success';
    const { duration, priority } = states[type];
    const entry = {
      id: ++nextId, type, title: options.title, description: options.description || '',
      actionLabel: options.actionLabel, onAction: options.onAction, onDismiss: options.onDismiss,
      key: options.key, persistent: Boolean(options.persistent), priority: options.persistent ? 3 : priority,
      remaining: Number.isFinite(options.duration) && options.duration >= 0 ? options.duration : duration,
      timer: null
    };
    const previous = entry.key && cards.find(item => !item.leaving && item.key === entry.key && item.type === type);
    if (previous) {
      if (previous.title === entry.title && previous.description === entry.description && previous.persistent === entry.persistent) {
        stopClock(previous);
        previous.remaining = entry.remaining;
        syncClock(previous);
        return previous.id;
      }
      remove(previous, false);
    }
    if (cards.length >= capacity()) {
      const candidate = evictionCandidate();
      if (!candidate || (!candidate.leaving && candidate.priority > entry.priority)) {
        if (entry.persistent) announce(entry);
        return;
      }
      remove(candidate, false);
    }
    entry.card = createCard(entry);
    cards.unshift(entry);
    stack.prepend(entry.card);
    syncLayer();
    announce(entry);
    animate(entry, [{ transform: 'translateY(-12px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], 200, 'cubic-bezier(0.2, 0.75, 0.25, 1)', () => {
      entry.ready = true;
      syncClock(entry);
    });
    return entry.id;
  }

  toast.dismiss = dismiss;
  toast.clear = () => {
    for (const entry of [...cards]) remove(entry, false);
    status.replaceChildren();
    alert.replaceChildren();
    syncLayer();
  };
  toast.destroy = () => {
    toast.clear();
    observer.disconnect();
    doc.removeEventListener('toggle', onToggle, true);
    doc.removeEventListener('scroll', schedulePosition, true);
    win.removeEventListener('resize', onResize);
    reducedMotion.removeEventListener('change', onMotionChange);
    win.cancelAnimationFrame(positionFrame);
    portal.remove();
    providers.delete(doc);
  };
  providers.set(doc, toast);
  syncDialogs([]);
  return toast;
}

export function reportOperationError(toast, feedback, options) {
  if (feedback?.isConnected) {
    feedback.textContent = options.description ? `${options.title}. ${options.description}` : options.title;
    feedback.hidden = false;
  }
  return toast({ type: 'error', ...options });
}
