import { existsSync } from 'node:fs';
import { PerformanceObserver } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Loaded only in benchmark containers. It retains counters and version tokens,
// never snapshots, credentials, request bodies or response bodies.
const cache = {};
const slots = new WeakMap();
const file = resolve('lib/pos-state.js');
if (existsSync(file)) {
  const { PosSnapshotCache } = await import(pathToFileURL(file).href);
  const read = PosSnapshotCache.prototype.read;
  PosSnapshotCache.prototype.read = async function (scope, readVersion, load) {
    const totals = cache[scope] ||= { reads: 0, hits: 0, shared: 0, fills: 0, invalidationFills: 0, fillErrors: 0, errors: 0 };
    if (!slots.has(this)) slots.set(this, new Map());
    const scopes = slots.get(this);
    if (!scopes.has(scope)) scopes.set(scope, { pending: 0 });
    const state = scopes.get(scope);
    let filled = false, shared = false;
    totals.reads++;
    try {
      const result = await read.call(this, scope, async () => {
        const observed = await readVersion();
        if (state.pending && state.completed !== observed) shared = true;
        return observed;
      }, async () => {
        filled = true;
        totals.fills++;
        state.pending++;
        try {
          const snapshot = await load();
          if (state.completed && snapshot.version && state.completed !== snapshot.version) totals.invalidationFills++;
          state.completed = snapshot.version;
          return snapshot;
        } catch (error) {
          totals.fillErrors++;
          throw error;
        } finally { state.pending--; }
      });
      if (!filled) {
        if (shared) totals.shared++;
        else totals.hits++;
      }
      return result;
    } catch (error) {
      totals.errors++;
      throw error;
    }
  };
}

const gc = {};
const observer = new PerformanceObserver(list => {
  for (const entry of list.getEntries()) {
    const kind = String(entry.detail.kind);
    const stats = gc[kind] ||= { count: 0, totalMs: 0, maxMs: 0 };
    stats.count++;
    stats.totalMs += entry.duration;
    stats.maxMs = Math.max(stats.maxMs, entry.duration);
  }
});
observer.observe({ entryTypes: ['gc'] });

function sample(label) {
  const memory = process.memoryUsage();
  console.log(JSON.stringify({
    type: 'readiness-sample', label, at: Date.now(), pid: process.pid, node: process.version,
    ...memory, peakRss: process.resourceUsage().maxRSS * 1024, gc, cache
  }));
}

async function traceStartup() {
  const load = path => import(pathToFileURL(resolve(path)).href);
  const { Store } = await load('lib/store.js');
  const { BackupManager } = await load('lib/backups.js');
  const { default: pg } = await load('node_modules/pg/lib/index.js');
  for (const [prototype, method, label] of [
    [Store.prototype, 'init', 'store-init'],
    [Store.prototype, 'mutate', 'state-mutate'],
    [Store.prototype, 'readProjectState', 'project-state'],
    [BackupManager.prototype, 'capture', 'backup-capture']
  ]) {
    const original = prototype[method];
    prototype[method] = async function (...args) {
      sample(label + ':start');
      try { return await original.apply(this, args); }
      finally { sample(label + ':end'); }
    };
  }
  const query = pg.Client.prototype.query;
  pg.Client.prototype.query = function (...args) {
    const sql = typeof args[0] === 'string' ? args[0] : args[0]?.text;
    const area = /\bapp_state\b/i.test(sql) ? 'app-state' : /\bpos_daily_backups\b/i.test(sql) ? 'backup' : null;
    if (!area || !/^\s*SELECT\b/i.test(sql)) return query.apply(this, args);
    const label = 'db-' + area;
    sample(label + ':start');
    const callback = args.at(-1);
    if (typeof callback === 'function') {
      args[args.length - 1] = function (...result) {
        sample(label + ':end');
        return callback.apply(this, result);
      };
      return query.apply(this, args);
    }
    const result = query.apply(this, args);
    return result?.finally ? result.finally(() => sample(label + ':end')) : result;
  };
}

if (process.env.READINESS_REPEAT_BACKUP === '1') {
  // Each scheduled call uses the normal daily copy and verification with a new
  // synthetic date. Keep the application host clock and retention timestamps.
  const { BackupManager } = await import(pathToFileURL(resolve('lib/backups.js')).href);
  const capture = BackupManager.prototype.capture;
  let day = 0;
  BackupManager.prototype.capture = function (...args) {
    const clock = this.clock;
    this.clock = () => clock() + day++ * 86_400_000;
    try { return capture.apply(this, args); } finally { this.clock = clock; }
  };
}

sample('preload');
if (process.env.READINESS_STARTUP_STAGES === '1') await traceStartup();
setInterval(() => sample('periodic'), 1000).unref();
// This diagnostic runs only after the workload and natural recovery window.
process.on('SIGUSR2', () => {
  sample('before-explicit-gc');
  global.gc?.();
  setTimeout(() => sample('after-explicit-gc'), 250).unref();
});
