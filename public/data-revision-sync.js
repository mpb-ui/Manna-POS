import { CATALOG_REVISIONS, changedRevisions } from './data-revision-policy.js';

export const REVISION_INTERVAL = 30_000;
const maxRetry = 120_000;
const refreshKey = 'data-refresh-available';
const updateKey = 'app-update-available';
const copy = {
  products: 'Data produk telah diperbarui',
  pricing: 'Harga produk telah diperbarui',
  finishings: 'Data finishing telah diperbarui',
  promotions: 'Data promo telah diperbarui',
  production: 'Konfigurasi produk telah diperbarui'
};
const reloadTarget = 'manna-app-update';

export function createDataRevisionSync({ api, toast, indicator, currentVersion, applyAutomatic, applyManual, onUpdate, notificationsEnabled = () => false }) {
  let active, timer, request, failures = 0, refreshing = false, deferred = false;
  let lastUpdate, updateDismissed, offline = navigator.onLine === false;
  const views = new Map();
  const online = () => navigator.onLine !== false && document.visibilityState === 'visible';

  function paint() {
    if (!active) return;
    const { applied, observed, view } = active;
    const pending = ['pos', 'master'].includes(view) ? changedRevisions(applied, observed, CATALOG_REVISIONS) : [];
    const signature = pending.length ? JSON.stringify([observed.generation, ...pending.map(key => [key, observed.counters[key]]), pending.includes('promotions') ? observed.promoPhase : null]) : '';
    indicator({ pending: Boolean(signature), offline: offline || failures >= 2 });
    if (!signature) {
      toast.dismiss(refreshKey);
      active.announced = undefined;
    } else if (active.announced !== signature && active.dismissed !== signature) {
      const scope = active;
      const id = toast({
        key: refreshKey, type: 'refresh', persistent: true,
        title: pending.length === 1 ? copy[pending[0]] : 'Pembaruan data tersedia',
        description: 'Refresh untuk mendapatkan data terbaru.',
        actionLabel: 'Refresh', onAction: () => refresh(),
        onDismiss: () => { scope.dismissed = signature; }
      });
      if (id) active.announced = signature;
    }
  }

  function showVersion(build) {
    if (!build || build === currentVersion) {
      lastUpdate = undefined;
      toast.dismiss(updateKey);
      return;
    }
    let attempted;
    try { attempted = sessionStorage.getItem(reloadTarget); } catch { /* Browser storage is optional. */ }
    if (build === lastUpdate || build === updateDismissed || build === attempted) return;
    const id = toast({
      key: updateKey, type: 'refresh', persistent: true,
      title: 'Versi baru Manna POS tersedia', description: 'Perbarui aplikasi untuk menggunakan versi terbaru.',
      actionLabel: 'Update',
      onAction: () => onUpdate(() => {
        try { sessionStorage.setItem(reloadTarget, build); } catch { /* Browser storage is optional. */ }
        window.location.reload();
      }),
      onDismiss: () => { updateDismissed = build; }
    });
    if (id) lastUpdate = build;
  }

  function accept(response, { groupNames, view } = {}) {
    if (!response?.generation || !active) return;
    const scope = view && view !== active.view ? views.get(view) : active;
    if (!scope) return;
    const groups = groupNames || Object.keys(response.counters);
    if (scope.applied?.generation !== response.generation) scope.applied = { generation: response.generation, counters: {} };
    for (const group of groups) if (Object.hasOwn(response.counters, group)) {
      scope.applied.counters[group] = Math.max(scope.applied.counters[group] || 0, response.counters[group]);
    }
    if (groups.includes('promotions') && scope.applied.counters.promotions === response.counters.promotions) scope.applied.promoPhase = response.promoPhase;
    if (scope === active) {
      observe(response, false);
      paint();
    }
  }

  function observe(response, replace = true) {
    if (!active || !response?.generation) return;
    const old = active.observed;
    const receivedRollback = replace && old?.generation === response.generation &&
      Object.entries(response.counters).some(([group, value]) => value < (old.counters[group] ?? 0));
    // Two fresh checks distinguish a restored database from a read that was
    // already in flight when a newer snapshot was applied.
    if (replace) {
      if (receivedRollback && active.rollbackCandidate) {
        active.applied = undefined;
        active.observed = undefined;
      }
      active.rollbackCandidate = receivedRollback;
    }
    if (!active.observed || active.observed.generation !== response.generation) active.observed = response;
    else {
      const old = active.observed;
      const counters = { ...old.counters };
      for (const [group, value] of Object.entries(response.counters)) counters[group] = Math.max(counters[group] || 0, value);
      const stalePromo = (response.counters.promotions ?? -1) < (old.counters.promotions ?? -1);
      active.observed = { ...old, counters, promoPhase: stalePromo ? old.promoPhase : response.promoPhase ?? old.promoPhase };
    }
    if (replace || !lastUpdate) showVersion(response.appVersion);
    paint();
  }

  function pause() {
    clearTimeout(timer);
    timer = undefined;
    request?.abort();
    request = undefined;
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (active && online()) timer = setTimeout(check, delay);
  }

  async function check() {
    if (!active || !online() || request) return;
    clearTimeout(timer);
    const scope = active;
    const controller = new AbortController();
    request = controller;
    try {
      const result = await api(`/api/data-revisions?view=${encodeURIComponent(scope.view)}${notificationsEnabled() ? '&notifications=yes' : ''}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)])
      });
      if (active !== scope || request !== controller || !online()) return;
      failures = 0;
      offline = false;
      observe(result);
      paint();
      if (!refreshing) {
        const groups = changedRevisions(scope.applied, scope.observed).filter(group => !CATALOG_REVISIONS.includes(group) || scope.view === 'stock');
        if (groups.length) {
          try {
            const applied = await applyAutomatic(scope.view, groups, scope.observed);
            if (applied && active === scope) accept(applied);
          } catch { /* Keep the detected changes pending for the next check. */ }
        }
      }
    } catch {
      if (!controller.signal.aborted && active === scope) { failures += 1; paint(); }
    } finally {
      if (request === controller) {
        request = undefined;
        const delay = failures ? Math.min(maxRetry, REVISION_INTERVAL * 2 ** Math.min(failures, 3)) : REVISION_INTERVAL;
        schedule(delay * (0.85 + Math.random() * 0.3));
      }
    }
  }

  async function refresh(options = {}) {
    if (!active || refreshing) return;
    const scope = active;
    refreshing = true;
    try {
      const result = await applyManual(scope.view, options);
      if (scope !== active) return;
      deferred = result?.deferred === true;
      if (result?.revision) accept(result.revision);
      else paint();
    } finally {
      refreshing = false;
    }
  }

  function activate(userId, view) {
    if (!userId) return;
    if (active?.userId === userId && active.view === view) return;
    if (active && active.userId !== userId) stop();
    pause();
    toast.dismiss(refreshKey);
    deferred = false;
    active = views.get(view) || { userId, view };
    active.announced = undefined;
    views.set(view, active);
    paint();
    schedule(0);
  }

  function stop() {
    pause();
    views.clear();
    active = undefined;
    deferred = false;
    failures = 0;
    lastUpdate = updateDismissed = undefined;
    toast.dismiss(refreshKey);
    toast.dismiss(updateKey);
    indicator({ pending: false, offline: false });
  }

  window.addEventListener('offline', () => { offline = true; pause(); paint(); });
  window.addEventListener('online', () => { offline = false; failures = 0; pause(); paint(); check(); });
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', () => schedule(0));
  document.addEventListener('visibilitychange', () => { if (online()) check(); else pause(); });
  document.addEventListener('close', () => {
    if (deferred && !document.querySelector('dialog[open]')) { deferred = false; void refresh(); }
  }, true);

  if (currentVersion) {
    try { if (sessionStorage.getItem(reloadTarget) === currentVersion) sessionStorage.removeItem(reloadTarget); } catch { /* Storage is optional. */ }
  }
  return { activate, stop, accept, observe, refresh, check };
}
