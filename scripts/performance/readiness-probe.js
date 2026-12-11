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

sample('preload');
setInterval(() => sample('periodic'), 1000).unref();
// This diagnostic runs only after the workload and natural recovery window.
process.on('SIGUSR2', () => {
  sample('before-explicit-gc');
  global.gc?.();
  setTimeout(() => sample('after-explicit-gc'), 250).unref();
});
