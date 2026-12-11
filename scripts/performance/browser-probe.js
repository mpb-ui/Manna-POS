import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

export const networkProfiles = {
  local: { latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  normal: { latency: 80, downloadThroughput: 2_500_000, uploadThroughput: 625_000 },
  constrained: { latency: 200, downloadThroughput: 500_000, uploadThroughput: 125_000 }
};

export async function browserContext(browser, origin, profile, cookie, width) {
  assert.ok(Object.hasOwn(networkProfiles, profile), 'Unknown network profile');
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const context = await browser.newContext({
    viewport: { width, height: width > 600 ? 900 : 844 }, timezoneId: 'Asia/Makassar'
  });
  if (cookie) {
    const split = cookie.indexOf('=');
    await context.addCookies([{ name: cookie.slice(0, split), value: cookie.slice(split + 1), url: origin }]);
  }
  await context.addInitScript(() => {
    globalThis.__MANNA_PROFILE_UI__ = true;
    performance.setResourceTimingBufferSize(2500);
    const samples = { longTasks: [], shifts: [], lcp: null };
    const record = (type, work) => {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
      new PerformanceObserver(list => list.getEntries().forEach(work)).observe({ type, buffered: true });
    };
    record('longtask', entry => { if (samples.longTasks.length < 1024) samples.longTasks.push(entry.duration); });
    record('layout-shift', entry => {
      if (!entry.hadRecentInput && samples.shifts.length < 1024) samples.shifts.push({ at: entry.startTime, value: entry.value });
    });
    record('largest-contentful-paint', entry => { samples.lcp = entry.startTime; });
    globalThis.__mannaProbe = { samples };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, ...networkProfiles[profile] });
  return { context, page, cdp };
}

export async function ready(page, selector, value) {
  await page.waitForFunction(({ selector, value }) => {
    const node = document.querySelector(selector);
    if (!node || !node.getClientRects().length || node.closest('[inert]')) return false;
    return value === undefined || (node.value ?? node.textContent.trim()) === value;
  }, { selector, value });
}

export async function twoFrames(page) {
  // An inactive renderer may stop scheduling animation frames. Let the
  // caller close it instead of waiting indefinitely for interactive readiness.
  let timeout;
  try {
    return await Promise.race([
      page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))
      )),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('The renderer did not paint two frames.')), 5000);
        timeout.unref();
      })
    ]);
  } finally { clearTimeout(timeout); }
}

export async function actionTiming(page, { name, event = 'click', target, key, end, value }, action) {
  await page.evaluate(({ name, event, target, key }) => {
    performance.clearMarks('perf-start');
    performance.clearMeasures();
    const { __mannaProbe: probe } = globalThis;
    probe.action?.abort();
    const controller = new AbortController();
    probe.action = controller;
    window.addEventListener(event, e => {
      if (target && !e.target.closest?.(target) || key && e.key !== key) return;
      performance.mark('perf-start', { detail: name });
      controller.abort();
    }, { capture: true, signal: controller.signal });
  }, { name, event, target, key });
  await action();
  await ready(page, end, value);
  return finishAction(page, name);
}

export async function finishAction(page, name) {
  await twoFrames(page);
  return page.evaluate(name => {
    const mark = performance.getEntriesByName('perf-start', 'mark').at(-1);
    if (!mark) throw new Error('No input event was captured for ' + name);
    const elapsedMs = performance.measure('manna-' + name, 'perf-start').duration;
    const spans = Object.create(null);
    let maxQueueDepth = 0;
    for (const entry of performance.getEntriesByType('measure')) {
      if (!entry.name.startsWith('manna-') || entry.name === 'manna-' + name) continue;
      spans[entry.name.slice(6)] = (spans[entry.name.slice(6)] || 0) + entry.duration;
      if (entry.name === 'manna-cart-queue') maxQueueDepth = Math.max(maxQueueDepth, Number(entry.detail) || 0);
    }
    return { elapsedMs, nodes: document.getElementsByTagName('*').length, maxQueueDepth, timing: spans };
  }, name);
}

export async function navigationMetrics(page, cdp, readyMs) {
  const cdpMetrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const result = await page.evaluate(() => {
    const resources = [...performance.getEntriesByType('resource'), ...performance.getEntriesByType('navigation')];
    const totals = {};
    for (const resource of resources) {
      const { pathname } = new URL(resource.name);
      const type = /\.m?js$/.test(pathname) ? 'js' : /\.css$/.test(pathname) ? 'css'
        : /\.woff2?$/.test(pathname) ? 'font' : /\.(svg|png|jpe?g|webp|ico)$/.test(pathname) ? 'image'
        : pathname.startsWith('/api/') ? 'api' : 'other';
      const group = totals[type] ??= { count: 0, transfer: 0, encoded: 0, decoded: 0 };
      group.count += 1;
      group.transfer += resource.transferSize;
      group.encoded += resource.encodedBodySize;
      group.decoded += resource.decodedBodySize;
    }
    const { samples } = globalThis.__mannaProbe;
    // CLS uses the largest 5s window with a gap of under one second.
    let cls = 0, score = 0, first, last;
    for (const shift of samples.shifts) {
      if (first === undefined || shift.at - first >= 5000 || shift.at - last >= 1000) {
        score = 0; first = shift.at;
      }
      score += shift.value;
      cls = Math.max(cls, score);
      last = shift.at;
    }
    const out = { fcpMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
      lcpMs: samples.lcp, cls, longTasks: samples.longTasks.length,
      longestTaskMs: Math.max(0, ...samples.longTasks), domNodes: document.getElementsByTagName('*').length,
      totalResourceCount: resources.length, totals };
    for (const [kind, group] of Object.entries(totals)) {
      out[kind + 'TransferBytes'] = group.transfer;
      out[kind + 'ResourceCount'] = group.count;
      out[kind + 'EncodedBytes'] = group.encoded;
      out[kind + 'DecodedBytes'] = group.decoded;
    }
    return out;
  });
  return { ...result, elapsedMs: readyMs, jsEngineMs: 1000 * cdpMetrics.ScriptDuration,
    taskMs: 1000 * cdpMetrics.TaskDuration, layoutMs: 1000 * cdpMetrics.LayoutDuration,
    styleMs: 1000 * cdpMetrics.RecalcStyleDuration, heapBytes: cdpMetrics.JSHeapUsedSize };
}

export async function writeTrace(cdp, output, work) {
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,blink.user_timing,loading', transferMode: 'ReturnAsStream'
  });
  let value;
  try { value = await work(); }
  finally {
    const completed = once(cdp, 'Tracing.tracingComplete');
    await cdp.send('Tracing.end');
    const [{ stream }] = await completed;
    let cursor = '', eof = false;
    while (!eof) {
      const { data, eof: done } = await cdp.send('IO.read', { handle: stream, size: 131072 });
      if (cursor.length <= 32_000_000) cursor += data;
      eof = done;
    }
    await cdp.send('IO.close', { handle: stream });
    if (cursor.length > 32_000_000) throw new Error('Trace exceeded the bounded recording size.');
    const events = JSON.parse(cursor).traceEvents
      .filter(event => event.ph === 'X' && Number.isFinite(event.dur))
      .slice(0, 30000)
      .map(({ name, ph, pid, tid, ts, dur, cat }) => ({ name, ph, pid, tid, ts, dur, cat }));
    await writeFile(output, gzipSync(JSON.stringify({ traceEvents: events })), { flag: 'wx', mode: 0o600 });
  }
  return value;
}

// CDP ranges use UTF-16 code-unit offsets. Prefer the innermost range at each
// position and count its executed span only once, even for nested functions.
function coveredLength(ranges) {
  const points = ranges.filter(range => range.endOffset > range.startOffset).flatMap((range, id) => [
    { at: range.startOffset, add: true, id, range },
    { at: range.endOffset, add: false, id, range }
  ]).sort((a, b) => a.at - b.at || Number(a.add) - Number(b.add));
  const active = new Map();
  let previous = 0, length = 0;
  for (const point of points) {
    if (point.at > previous) {
      let innermost;
      for (const range of active.values()) {
        if (!innermost || range.endOffset - range.startOffset < innermost.endOffset - innermost.startOffset) innermost = range;
      }
      if (innermost?.count) length += point.at - previous;
      previous = point.at;
    }
    if (point.add) active.set(point.id, point.range);
    else active.delete(point.id);
  }
  return length;
}

export async function coverage(cdp, origin, visit) {
  const sheets = new Map();
  const onSheet = ({ header }) => {
    if (header.sourceURL.startsWith(origin + '/')) sheets.set(header.styleSheetId, header.sourceURL);
  };
  cdp.on('CSS.styleSheetAdded', onSheet);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  await cdp.send('CSS.startRuleUsageTracking');
  try {
    await visit();
    const js = (await cdp.send('Profiler.takePreciseCoverage')).result
      .filter(script => script.url.startsWith(origin + '/'))
      .map(script => {
        const ranges = script.functions.flatMap(fn => fn.ranges);
        return { path: new URL(script.url).pathname, units: Math.max(0, ...ranges.map(range => range.endOffset)),
          used: coveredLength(ranges) };
      });
    const rules = (await cdp.send('CSS.stopRuleUsageTracking')).ruleUsage;
    const css = [];
    for (const [styleSheetId, url] of sheets) {
      const { text } = await cdp.send('CSS.getStyleSheetText', { styleSheetId });
      const ranges = rules.filter(rule => rule.styleSheetId === styleSheetId && rule.used)
        .map(rule => ({ ...rule, count: 1 }));
      css.push({ path: new URL(url).pathname, units: text.length, used: coveredLength(ranges) });
    }
    return { units: 'UTF-16 code units', js, css };
  } finally {
    cdp.off('CSS.styleSheetAdded', onSheet);
    await cdp.send('Profiler.stopPreciseCoverage');
    await cdp.send('Profiler.disable');
  }
}
