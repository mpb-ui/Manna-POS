import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { withFixture } from './fixture-database.js';
import { args, integer, login, repeat, saveReport, summarize, withServer } from './support.js';
import { actionTiming, browserContext, coverage, navigationMetrics, networkProfiles, ready, twoFrames, writeTrace } from './browser-probe.js';

const options = args();
const mode = options.mode || 'all';
if (!['all', 'cashier', 'load', 'views', 'search', 'soak', 'coverage', 'trace'].includes(mode)) throw new Error('Unknown browser benchmark mode.');
if (mode === 'trace' && !options.trace) throw new Error('Trace mode requires --trace path.');
if (options.trace) await mkdir(dirname(options.trace), { recursive: true });
const profiles = (options.profiles || (['trace', 'coverage', 'soak'].includes(mode) ? 'local' : 'local,normal,constrained')).split(',');
if (profiles.some(profile => !Object.hasOwn(networkProfiles, profile)) ||
    (mode === 'trace' && profiles.length !== 1)) throw new Error('Use a supported network profile. Trace mode uses one profile.');
const samples = integer(options.samples, 20, 3, 100);
const initialSamples = integer(options.cold, 4, 2, 20);
const width = integer(options.width, 1440, 320, 2560);
const { chromium } = await import(process.env.PERF_PLAYWRIGHT || 'playwright');
const choose = id => '[data-search-product="' + id + '"]';
const dlg = '#order-dialog[open]';
const cartReady = '.sticky-summary[aria-busy="false"] [data-cart-count]';
const posReady = '#app-shell:not(.hidden) #product-search';
const views = {
  projects: '#project-content [data-project-row-item]',
  stock: '[data-stock-row]',
  'order-history': '#history-results:not([aria-busy="true"]) .history-table',
  reports: '#report-range',
  master: '[data-master-row]'
};
const products = [
  ['FL 280 Glossy', 'fl-280-glossy'], ['Albatros', 'poster-albatros'], ['Luster', 'poster-luster'],
  ['LF Sticker White Matte', 'lf-sticker-matte'], ['AP120', 'a3-paper-art-paper-ap-ap-120-a3-1s'],
  ['Sticker A3+ White Matte', 'a3-sticker-white-matte-white-matte-a3-single'],
  ['Kartu Nama AP260', 'a3-ready-kartu-nama-ap260-1s'],
  ['X-Banner', 'display-x-banner'], ['Roll Banner', 'display-roll-banner'],
  ['Mug Custom Simulasi', 'perf-mug'], ['Sablon Kaos', 'dtf-sablon-kaos'],
  ['Sablon Kaos Lengan Panjang', 'dtf-sablon-kaos-lp'], ['Stempel', 'direct-stempel-pp-10x27'],
  ['Bolpen Snowman V5 Biru', 'atk-bolpen-snowman-v5-biru'], ['Akrilik', 'direct-akrilik-display-7x4']
];
async function navigate(page, view) {
  const button = '[data-view="' + view + '"]';
  if (!await page.locator(button).isVisible()) await page.locator('#nav-toggle').click();
  return actionTiming(page, { name: 'page-navigation', target: button, end: views[view] || posReady },
    () => page.locator(button).click());
}

async function pos(page, origin) {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await ready(page, posReady);
  if (await page.locator('dialog[open]').count()) throw new Error('Unexpected modal on POS ready.');
  return twoFrames(page);
}

async function searchProduct(page, text, id) {
  const input = '#product-search';
  return actionTiming(page, { name: 'product-search', event: 'input', target: input, end: id ? choose(id) : '#search-popover:not([hidden])' },
    () => page.locator(input).fill(text));
}

async function openProduct(page, text, id) {
  await searchProduct(page, text, id);
  const target = choose(id);
  return actionTiming(page, { name: 'configurator-open', target, end: dlg + ' #item-price' },
    () => page.locator(target).click());
}

async function sendScan(page, code) {
  // Exercise the real scanner listener with a deterministic HID-like frame.
  // Serial Playwright RPCs can cross the production 100ms inter-key deadline.
  await page.evaluate(code => {
    const focus = document.activeElement || document.body;
    for (const key of [...code, 'Enter']) {
      focus.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
  }, code);
}

async function scan(page, code, { count, quantity } = {}) {
  const hid = () => sendScan(page, code);
  return actionTiming(page, { name: 'barcode-scan', event: 'keydown', key: 'Enter',
    end: quantity === undefined ? cartReady : '.sticky-summary[aria-busy="false"] [data-cart-quantity]',
    value: quantity === undefined ? count + ' item' : String(quantity)
  }, hid);
}

async function idleRequests(page, windowMs, secondTab) {
  const counts = Object.create(null);
  let bytes = 0;
  const categorize = path => {
    if (path === '/api/data-revisions') return 'revision';
    if (path.endsWith('/events')) return 'sse_connect';
    if (path.startsWith('/api/data-refresh')) return 'selective_refresh';
    return path.startsWith('/api/') ? 'other_api' : 'static';
  };
  const request = value => {
    const key = categorize(new URL(value.url()).pathname);
    counts[key] = (counts[key] || 0) + 1;
  };
  const response = value => {
    bytes += Number(value.headers()['content-length'] || 0);
  };
  page.on('request', request);
  page.on('response', response);
  if (secondTab) await secondTab.bringToFront();
  const visibility = await page.evaluate(() => document.visibilityState);
  await sleep(windowMs);
  page.off('request', request);
  page.off('response', response);
  return { visibility, windowMs, requests: counts, advertisedResponseBodyBytes: bytes };
}

const result = await withFixture(options, (url, dataset) => withServer(url, {}, async server => {
  const user = await login(server.origin);
  await user.request('/api/briefing/open', 'POST', {});
  const browser = await chromium.launch({
    executablePath: process.env.PERF_CHROMIUM || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const results = [];
  const memory = [];
  let synchronization;
  let proof;
  let sourceCoverage;
  try {
    for (const profile of profiles) {
      if (mode === 'all' || mode === 'load') {
        const unauthenticated = [];
        const cold = [], warm = [];
        for (let run = 0; run < initialSamples; run += 1) {
          const loginBrowser = await browserContext(browser, server.origin, profile, null, width);
          try {
            await loginBrowser.page.goto(server.origin, { waitUntil: 'domcontentloaded' });
            await ready(loginBrowser.page, '#login-view:not(.hidden) #login-username');
            const time = await twoFrames(loginBrowser.page);
            await sleep(300);
            unauthenticated.push(await navigationMetrics(loginBrowser.page, loginBrowser.cdp, time));
          } finally { await loginBrowser.context.close(); }
          const authenticated = await browserContext(browser, server.origin, profile, user.cookie, width);
          try {
            let time = await pos(authenticated.page, server.origin);
            await sleep(350);
            cold.push(await navigationMetrics(authenticated.page, authenticated.cdp, time));
            time = await pos(authenticated.page, server.origin);
            await sleep(350);
            warm.push(await navigationMetrics(authenticated.page, authenticated.cdp, time));
          } finally { await authenticated.context.close(); }
        }
        for (const [name, rows] of [['login:cold', unauthenticated], ['pos-ready:cold', cold], ['pos-ready:warm', warm]]) {
          results.push({ profile, name, ...summarize(rows), example: rows[0] });
        }
      }
      if (mode === 'load') continue;
      const { context, page, cdp } = await browserContext(browser, server.origin, profile, user.cookie, width);
      const errors = [];
      page.on('pageerror', error => { if (errors.length < 100) errors.push(error.name); });
      const record = async (name, work, n = samples, warmups = 2) => {
        const result = await repeat(n, warmups, work);
        results.push({ profile, name, ...result });
      };
      try {
        if (mode === 'trace') {
          const time = await writeTrace(cdp, options.trace, () => pos(page, server.origin));
          results.push({ profile, name: 'trace:pos-cold', ...summarize([await navigationMetrics(page, cdp, time)]) });
          continue;
        }
        if (mode === 'coverage') {
          sourceCoverage = await coverage(cdp, server.origin, () => pos(page, server.origin));
          continue;
        }
        await pos(page, server.origin);
        if (mode === 'soak') {
          const limit = Date.now() + integer(options.seconds, 1800, 60, 3600) * 1000;
          for (let cycle = 0; Date.now() < limit; cycle += 1) {
            await cdp.send('HeapProfiler.collectGarbage');
            const metrics = await cdp.send('Memory.getDOMCounters');
            const heap = await cdp.send('Runtime.getHeapUsage');
            const timing = await openProduct(page, 'FL 280 Glossy', 'fl-280-glossy');
            await page.locator(dlg + ' .detail-close').click();
            if (cycle % 4 === 0) {
              await navigate(page, 'projects');
              await navigate(page, 'pos');
            }
            if (cycle % 5 === 0) {
              await scan(page, dataset.mappings[cycle % dataset.mappings.length].code, { count: 1 });
              await actionTiming(page, { name: 'cart-remove', target: '[data-remove]', end: cartReady, value: '0 item' },
                () => page.locator('[data-remove]').click());
            }
            memory.push({ cycle, at: Date.now(), ...metrics, usedHeapBytes: heap.usedSize, openMs: timing.elapsedMs,
              runtime: await server.runtime() });
            await sleep(Math.min(10000, Math.max(0, limit - Date.now())));
          }
          continue;
        }
        if (mode !== 'views') {
          await record('search:name', index => searchProduct(page, index % 2 ? 'Albatros' : 'Luster'));
          await record('search:sku', index => searchProduct(page, index % 2 ? 'PRD-ALB' : 'PRD-LUSTER'));
          await record('search:many', async () => {
            await page.locator('#product-search').fill('');
            return searchProduct(page, 'a');
          });
          await record('search:none', index => searchProduct(page, 'zzz-perf-' + index));
          await record('search:clear', async () => {
            await page.locator('#product-search').fill('Albatros');
            return actionTiming(page, { name: 'product-search', event: 'input', target: '#product-search', end: '#product-search[aria-expanded="false"]' },
              () => page.locator('#product-search').fill(''));
          });
        }
        if (mode === 'search') continue;
        if (mode === 'all' || mode === 'cashier') {
          const iterations = integer(options.configs, 4, 3, 20);
          const cases = mode === 'all' ? products : products.filter(([,id]) =>
            ['fl-280-glossy', 'poster-albatros', 'perf-mug', 'dtf-sablon-kaos'].includes(id));
          for (const [text, id] of cases) {
            await record('configurator:open:' + id, async () => {
              const timing = await openProduct(page, text, id);
              await page.locator(dlg + ' .detail-close').click();
              return timing;
            }, iterations, 1);
          }
          await openProduct(page, 'FL 280 Glossy', 'fl-280-glossy');
          await record('configurator:qty-roll', async index => {
            const before = await page.locator(dlg + ' #item-price').textContent();
            const result = await actionTiming(page, { name: 'configurator-recalculate', event: 'input',
              target: '#quantity', end: dlg + ' #item-price' },
            () => page.locator(dlg + ' #quantity').fill(String(1 + index % 2)));
            if (!index || before !== await page.locator(dlg + ' #item-price').textContent()) return result;
            throw new Error('Quantity increase did not update price.');
          });
          await page.locator(dlg + ' .detail-close').click();
          await openProduct(page, 'Sablon Kaos', 'dtf-sablon-kaos');
          await page.locator(dlg + ' label[for="dtf-package-logo-a4"]').click();
          const variants = [
            { color: 'Hitam', size: 'M', quantity: 10 },
            { color: 'Putih', size: 'L', quantity: 10 },
            { color: 'Hitam', size: 'XXL', quantity: 5 }
          ];
          for (const [index, row] of variants.entries()) {
            if (index) await page.locator(dlg + ' #add-shirt-row').click();
            const editor = page.locator(dlg + ' [data-shirt-row]').nth(index);
            await editor.locator('[data-shirt-color]').selectOption(row.color);
            await editor.locator('[data-shirt-size]').selectOption(row.size);
            await editor.locator('[data-shirt-quantity]').fill(String(row.quantity));
          }
          await record('configurator:dtf-tier', index => actionTiming(page, { name: 'configurator-recalculate',
            event: 'input', target: '[data-shirt-quantity]', end: dlg + ' #item-price' },
          () => page.locator(dlg + ' [data-shirt-quantity]').last().fill(String(index % 2 ? 5 : 4))));
          await page.locator(dlg + ' .detail-close').click();
          const mutation = async () => {
            await openProduct(page, 'Mug Custom Simulasi', 'perf-mug');
            const add = await actionTiming(page, { name: 'cart-mutation', target: '#add-item', end: cartReady, value: '1 item' },
              () => page.locator(dlg + ' #add-item').click());
            await actionTiming(page, { name: 'cart-remove', target: '[data-remove]', end: cartReady, value: '0 item' },
              () => page.locator('[data-remove]').click());
            return add;
          };
          if (options.trace && profile === profiles[0]) {
            await writeTrace(cdp, options.trace, async () => {
              await mutation();
              await navigate(page, 'projects');
              await navigate(page, 'pos');
            });
          }
          await record('cart:visible-verified-add', mutation);
          const code = dataset.mappings[0].code;
          await record('barcode:first', async () => {
            await page.locator('#product-search').focus();
            const measured = await scan(page, code, { count: 1 });
            assert.equal(await page.locator('[data-cart-quantity]').inputValue(), '1');
            assert.equal(await page.evaluate(() => document.activeElement.id), 'product-search');
            await page.locator('[data-remove]').click();
            await ready(page, cartReady, '0 item');
            return measured;
          });
          await scan(page, code, { count: 1 });
          await record('barcode:repeated', index => scan(page, code, { quantity: index + 2 }), samples, 0);
          await page.locator('[data-remove]').click();
          await ready(page, cartReady, '0 item');
          const burst = await actionTiming(page, { name: 'barcode-burst', event: 'keydown', key: 'Enter',
            end: cartReady, value: '10 item' }, async () => {
            for (const row of dataset.mappings.slice(0, 10)) await sendScan(page, row.code);
          });
          assert.equal(await page.locator('[data-cart-row]').count(), 10);
          results.push({ name: 'barcode:rapid-10', profile, ...summarize([burst]) });
          for (let index = 10; index > 0; index -= 1) {
            await page.locator('[data-remove]').last().click();
            await ready(page, cartReady, (index - 1) + ' item');
          }
          for (const count of [10, 20]) {
            const timing = await repeat(count, 0, async index => {
              const result = await scan(page, dataset.mappings[index].code, { count: index + 1 });
              assert.equal(await page.locator('[data-cart-row]').count(), index + 1);
              return result;
            });
            assert.equal(await page.locator('[data-cart-row]').count(), count);
            results.push({ name: 'barcode:distinct-' + count, profile, ...timing });
            for (let index = 0; index < count; index += 1) {
              await page.locator('[data-remove]').last().click();
              await ready(page, cartReady, (count - index - 1) + ' item');
            }
          }
        }
        if (mode === 'cashier') {
          const failure = async (name, code, endpoint, status) => {
            const expect = page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.status() === status);
            const timing = await actionTiming(page, { name: 'barcode-rejected', event: 'keydown', key: 'Enter',
              end: cartReady, value: '0 item' }, async () => {
                await sendScan(page, code);
                await (await expect).finished();
              });
            assert.equal(await page.locator('[data-cart-row]').count(), 0);
            results.push({ profile, name, expectedStatus: status, ...summarize([timing]) });
          };
          await failure('barcode:unknown-code', 'MPP99999999', '/api/pos-barcodes/lookup', 404);
          const available = await user.request('/api/stock-balances');
          const stock = available.data.inventory.find(row => row.sku === 'ATK-BOLPEN-SNOWMAN-V5-BIRU');
          assert.ok(stock?.quantity > 0);
          const adjust = change => user.request('/api/inventory/' + stock.sku, 'PATCH', { change, reason: 'Saldo uji barcode' });
          assert.equal((await adjust(-stock.quantity)).status, 200);
          try {
            await failure('barcode:insufficient-stock', dataset.mappings[0].code, '/api/orders/check', 409);
          } finally { assert.equal((await adjust(stock.quantity)).status, 200); }
          proof = { noUnexpectedBrowserErrors: errors.length === 0, errorTypes: errors };
          continue;
        }
        for (const view of Object.keys(views)) {
          await record('navigation:' + view, async () => {
            const timing = await navigate(page, view);
            await navigate(page, 'pos');
            return timing;
          }, Math.min(samples, integer(options.navigation, 6, 3, 30)), 1);
        }
        await navigate(page, 'projects');
        await record('project-render:kanban', async () => {
          const timing = await actionTiming(page, { name: 'project-render', target: '[data-project-view="kanban"]',
            end: '[data-project-view="kanban"][aria-pressed="true"]' },
          () => page.locator('[data-project-view="kanban"]').click());
          await page.locator('[data-project-view="list"]').click();
          return timing;
        });
        await navigate(page, 'order-history');
        await record('status-order:search', index => actionTiming(page, { name: 'status-search', event: 'input',
          target: '#history-filters [name="q"]', end: views['order-history'] },
        () => page.locator('#history-filters [name="q"]').fill(index % 2 ? 'Pelanggan Simulasi' : 'INV-120726')));
        await navigate(page, 'stock');
        await record('stock:material-search', async index => {
          const value = index % 2 ? 'Simulasi' : 'Albatros';
          return actionTiming(page, { name: 'stock-render', event: 'input', target: '#stock-search', end: '#stock-search', value },
            () => page.locator('#stock-search').fill(value));
        });
        await navigate(page, 'pos');
        if (options.sync === 'yes' && profile === profiles[0]) {
          const windowMs = integer(options['window-seconds'], 70, 35, 180) * 1000;
          const idle = await idleRequests(page, windowMs);
          const secondTab = await context.newPage();
          await pos(secondTab, server.origin);
          const background = await idleRequests(page, windowMs, secondTab);
          synchronization = { idle, background, secondTabVisibility: await secondTab.evaluate(() => document.visibilityState) };
        }
        proof = { noUnexpectedBrowserErrors: errors.length === 0, errorTypes: errors };
      } finally { await context.close(); }
    }
    return { dataset: dataset.config, counts: dataset.counts, postgres: dataset.postgres,
      browser: browser.version(), viewport: width, profiles: Object.fromEntries(profiles.map(profile => [profile, networkProfiles[profile]])), samples, initialSamples, notes: proof, scannerInput: 'HID-like keydown events injected in one browser task per frame', synchronization, memory, sourceCoverage, measurements: results };
  } finally { await browser.close(); }
}));
await saveReport('browser-' + mode, options, result);
