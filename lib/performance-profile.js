import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

const requestProfile = new AsyncLocalStorage();
let profilingEnabled = false;
const stages = [
  'db_acquire', 'db_read', 'auth_users', 'db_mutation', 'lock_wait', 'locked_read', 'locked_work', 'hydrate', 'comparison',
  'mutation', 'revision_write', 'commit', 'postcommit', 'order_normalization',
  'catalog_projection', 'stock_projection', 'permission_projection',
  'pricing', 'stock', 'history_filter', 'report', 'serialization'
];
const stageNames = new Set(stages);
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const routePattern = /^\/api(?:\/[a-z0-9-]+|\/:[A-Za-z][A-Za-z0-9]*)+$/;
const operations = new Map([
  ['/api/bootstrap', 'bootstrap'],
  ['/api/orders/check', 'cart_quote'],
  ['/api/order-history', 'order_history'],
  ['/api/reports', 'reports']
]);
const ms = value => Math.round(value * 1000) / 1000;

function bounded(value, fallback, min, max) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function routeTemplate(req) {
  const routes = [req.route?.path].flat();
  if (routes.length === 1 && typeof routes[0] === 'string' && routePattern.test(routes[0])) return routes[0];
  // Express can register a handler under multiple templates. Avoid inspecting
  // actual path segments or a request URL to pick one for the log.
  return '/api/:unclassified';
}

const noMeasurement = () => {};

export function startPerformance(stage) {
  const profile = profilingEnabled ? requestProfile.getStore() : null;
  if (!profile || !stageNames.has(stage)) return noMeasurement;
  const started = performance.now();
  return () => { profile[stage] = (profile[stage] || 0) + performance.now() - started; };
}

export function measurePerformance(stage, work) {
  const complete = startPerformance(stage);
  if (complete === noMeasurement) return work();
  let result;
  try { result = work(); }
  catch (error) { complete(); throw error; }
  if (result instanceof Promise) return result.finally(complete);
  complete();
  return result;
}

export function performanceMiddleware({
  env = process.env, log = record => console.info(JSON.stringify(record)), random = Math.random
} = {}) {
  if (env.PERFORMANCE_PROFILING !== 'true') return null;
  profilingEnabled = true;
  const sample = bounded(env.PERFORMANCE_SAMPLE_RATE, 0.05, 0, 1);
  const budget = Math.floor(bounded(env.PERFORMANCE_LOGS_PER_MINUTE, 60, 1, 600));
  const timingHeader = env.PERFORMANCE_SERVER_TIMING === 'true' && env.NODE_ENV !== 'production';
  let windowStart = performance.now();
  let admitted = 0;
  return (req, res, next) => {
    if (!methods.has(req.method) || random() >= sample) return next();
    const started = performance.now();
    if (started - windowStart >= 60_000) { windowStart = started; admitted = 0; }
    if (admitted >= budget) return next();
    admitted += 1;
    const profile = Object.create(null);
    let jsonStarted;
    let jsonBytes;
    const send = res.send;
    const json = res.json;
    res.json = function (value) {
      jsonStarted = performance.now();
      try { return json.call(this, value); }
      finally { jsonStarted = undefined; }
    };
    res.send = function (value) {
      if (jsonStarted !== undefined && !this.headersSent) {
        profile.serialization = performance.now() - jsonStarted;
        if (typeof value === 'string') jsonBytes = Buffer.byteLength(value);
        if (timingHeader) {
          const entries = stages.filter(stage => profile[stage] !== undefined)
            .map(stage => stage + ';dur=' + ms(profile[stage]));
          entries.push('app;dur=' + ms(performance.now() - started));
          this.append('Server-Timing', entries.join(', '));
        }
      }
      return send.call(this, value);
    };
    res.once('finish', () => {
      const route = routeTemplate(req);
      const contentLength = res.getHeader('Content-Length');
      const responseBytes = res.statusCode === 304 || res.statusCode === 204 || req.method === 'HEAD'
        ? 0 : contentLength === undefined ? jsonBytes : Number(contentLength);
      try {
        log({
          type: 'performance',
          operation: operations.get(route) || 'http',
          route,
          method: req.method,
          status: res.statusCode,
          durationMs: ms(performance.now() - started),
          responseBytes,
          spansMs: Object.fromEntries(stages.filter(stage => profile[stage] !== undefined)
            .map(stage => [stage, ms(profile[stage])]))
        });
      } catch { /* Profiling cannot affect application responses. */ }
    });
    return requestProfile.run(profile, next);
  };
}
