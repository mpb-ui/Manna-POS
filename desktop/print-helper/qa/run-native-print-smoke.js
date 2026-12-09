import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { delimiter, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { startStockTestServer, stockTestLogin } from '../../../test/helpers/stock-scan-server.js';
import { nativePrintFixtures } from './native-print-fixtures.js';

const [mode, java, helper, qa, out] = process.argv.slice(2);
assert.ok(['compare', 'api', 'windows', 'physical'].includes(mode) && java && helper && qa && out,
  'Usage: run-native-print-smoke.js <mode> <java> <helper-app-folder> <qa-classes-or-jar> <output>');
const headless = mode === 'compare' || mode === 'api';
const physical = mode === 'physical';
const shutdown = [];
const windows = new Set();
let browser;
const base = await startStockTestServer({ after(fn) { shutdown.push(fn); } }, {
  modules: ['./desktop/print-helper/qa/native-print-loopback.js']
});
const port = new URL(base).port;

function open(launchUrl, engine, name) {
  assert.match(launchUrl, /^mannaprint:\/\/open\?job=[a-zA-Z0-9_-]{43}$/);
  const classPath = [resolve(qa), resolve(helper, 'manna-print-helper.jar'), resolve(helper, 'lib', '*')].join(delimiter);
  const child = spawn(resolve(java), [
    '-Xmx256m', ...(headless || engine === 'api' || engine === 'compare' ? ['-Djava.awt.headless=true'] : []),
    '-cp', classPath, 'id.manna.print.PrintJobSmoke', engine, port, resolve(out), name
  ], { windowsHide: true, stdio: ['pipe', 'inherit', 'inherit'] });
  windows.add(child);
  child.stdin.on('error', () => { /* Child launch errors are reported below. */ });
  child.stdin.end(launchUrl + '\n');
  const result = once(child, 'exit').then(([code]) => {
    if (code !== 0) throw new Error('Manna Print Helper smoke exited with status ' + code);
  }).finally(() => windows.delete(child));
  return result;
}

async function openBrowser() {
  const { chromium } = await import(process.env.TEST_STOCK_SCAN_PLAYWRIGHT || 'playwright-core');
  const executablePath = process.env.TEST_STOCK_SCAN_CHROME;
  browser = await chromium.launch(executablePath
    ? { executablePath, headless: !physical, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] }
    : { channel: 'msedge', headless: !physical });
  const context = await browser.newContext({ viewport: { width: 1366, height: 800 }, serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await context.route(base + '/print-helper-ui.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const patched = source.replace('launch=url=>{window.location.href=url;}', 'launch=url=>{void window.mannaStageOpen(url);}');
    assert.notEqual(patched, source, 'The staging protocol adapter needs to match the current POS UI');
    await route.fulfill({ response, body: patched });
  });
  const started = new Map();
  let engine = 'native';
  let fixture = 'browser-job';
  await context.exposeBinding('mannaStageOpen', ({ frame }, launchUrl) => {
    assert.equal(new URL(frame.url()).origin, base);
    if (started.has(launchUrl)) return;
    const job = open(launchUrl, physical ? 'physical' : engine, fixture);
    started.set(launchUrl, job);
    if (physical) {
      void job.catch(() => console.error('Helper ditutup sebelum pratinjau siap. Coba buka dokumen lagi dari POS staging.'));
    } else {
      void job.catch(() => {}); // Test step below checks the exit status.
    }
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.locator('#login-username').fill('admin');
  await page.locator('#login-pin').fill('4321');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await page.getByRole('button', { name: 'Status Order', exact: true }).click();
  return { page, started, choose(mode, name) { engine = mode; fixture = name; } };
}

try {
  const owner = await stockTestLogin(base);
  const fixtures = await nativePrintFixtures(owner, { extended: headless, includeLongReceipt: physical });
  await owner.ok('/api/briefing/open', 'POST', {});
  if (physical) {
    const { page } = await openBrowser();
    console.log('POS staging lokal. Buka pesanan Bajo Creative Lunas, Bajo Creative DP, Bajo Creative Belum Lunas, atau Bajo Creative Nota Panjang.');
    console.log('Gunakan Nota Ulang, Cetak Bukti, dan Print SPK pada detail pesanan. Tutup browser untuk selesai.');
    await once(page, 'close');
  } else if (headless) {
    for (const { name, ...payload } of fixtures) {
      const job = await owner.ok('/api/print-jobs', 'POST', payload);
      await open(job.launchUrl, mode === 'compare' ? 'compare' : 'api', name);
      assert.equal((await owner.ok('/api/print-jobs/' + job.id)).status, 'received');
    }
    console.log(fixtures.length + ' actual Print Job API payloads rendered in Native and Jasper; mock RAW submits once.');
  }

  if (mode === 'windows') {
    const qa = await openBrowser();
    const { page, started } = qa;
    for (const [mode, name] of [
      ['native', 'nota-lunas'], ['native', 'bukti-dp'], ['native', 'nota-ulang'], ['native', 'spk'], ['jasper', 'nota-lunas'], ['fallback', 'nota-lunas']
    ]) {
      qa.choose(mode, mode + '-' + name);
      const fixture = fixtures.find(row => row.name === name);
      await page.locator(`[data-history-order="${fixture.orderId}"]`).click();
      if (fixture.paymentId) await page.getByRole('button', { name: 'Detail', exact: true }).click();
      const button = fixture.paymentId ? page.locator(`[data-print-payment="${fixture.paymentId}"]`)
        : page.getByRole('button', { name: fixture.kind === 'work-order' ? 'Print SPK' : 'Nota Ulang', exact: true });
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url() === base + '/api/print-jobs' && response.request().method() === 'POST'),
        button.click()
      ]);
      assert.equal(response.status(), 201);
      const job = await response.json();
      for (let attempt = 0; attempt < 100 && !started.has(job.launchUrl); attempt++) await setTimeout(50);
      assert.ok(started.has(job.launchUrl), 'POS did not hand off this document');
      await started.get(job.launchUrl);
      assert.equal((await owner.ok('/api/print-jobs/' + job.id)).status, 'opened');
      await page.locator('.print-helper-dialog').waitFor({ state: 'detached' });
      if (fixture.paymentId) await page.locator('.invoice-detail-close').click();
    }
    console.log('Windows preview opened from real POS buttons: Lunas, DP, Nota Ulang, SPK, Jasper and explicit fallback before RAW submission. No physical print.');
  }
} finally {
  await browser?.close();
  for (const child of windows) child.kill();
  for (const fn of shutdown) await fn();
}
