import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/performance/compare.js', import.meta.url));
const sample = (name, n, p50, p95, errors = {}) => ({
  name, measurements: { elapsedMs: { n, p50, p95 } }, errors
});

function runReport(t, baseline, candidate) {
  const directory = mkdtempSync(join(tmpdir(), 'manna-comparison-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const before = join(directory, 'baseline.json');
  const after = join(directory, 'candidate.json');
  writeFileSync(before, JSON.stringify(baseline));
  writeFileSync(after, JSON.stringify(candidate));
  return spawnSync(process.execPath, [script, '--baseline', before, '--candidate', after], { encoding: 'utf8' });
}

function readRows(result) {
  assert.equal(result.status, 0, result.stderr);
  return new Map(result.stdout.trim().split('\n').slice(2).map(line => {
    const [name, ...values] = line.split('|').slice(1, -1).map(value => value.trim());
    return [name, values];
  }));
}

test('compares successful scenarios with matching identities and reports percentile and counts on both sides', t => {
  const first = { kind: 'api', samples: 20, measurements: [
    sample('cart:quote:1', 20, 100, 180), sample('bootstrap:pos', 20, 200, 280)
  ] };
  const second = { ...first, measurements: [
    sample('bootstrap:pos', 20, 100, 150), sample('cart:quote:1', 20, 75, 110)
  ] };
  const result = runReport(t, first, second);
  assert.match(result.stdout, /Baseline p50 \(ms\).*Baseline p95 \(ms\).*Baseline sukses.*Baseline gagal.*Baseline error rate/);
  const rows = readRows(result);
  assert.deepEqual(rows.get('cart:quote:1'), [
    'Success', '100', '180', '20', '0', '0.0%', 'Success', '75', '110', '20', '0', '0.0%', '-25.0%'
  ]);
  assert.deepEqual(rows.get('bootstrap:pos'), [
    'Success', '200', '280', '20', '0', '0.0%', 'Success', '100', '150', '20', '0', '0.0%', '-50.0%'
  ]);
});

test('keeps baseline-only and candidate-only scenarios visible across browser profiles', t => {
  const cold = { ...sample('pos-ready:cold', 3, 280, null), profile: 'local' };
  const warm = { ...sample('pos-ready:warm', 3, 540, null), profile: 'normal' };
  const first = { kind: 'browser-load', measurements: [cold] };
  const rows = readRows(runReport(t, first, { ...first, measurements: [warm, { ...cold, profile: 'normal' }] }));
  assert.deepEqual([...rows.keys()], ['local / pos-ready:cold', 'normal / pos-ready:warm', 'normal / pos-ready:cold']);
  assert.deepEqual(rows.get('local / pos-ready:cold'), [
    'Success', '280', '—', '3', '0', '0.0%', 'Incomplete', '—', '—', '—', '—', '—', '—'
  ]);
  assert.deepEqual(rows.get('normal / pos-ready:warm'), [
    'Incomplete', '—', '—', '—', '—', '—', 'Success', '540', '—', '3', '0', '0.0%', '—'
  ]);
});

test('shows failed and partial runs and suppresses deltas without two complete successes', t => {
  const samples = 20;
  const first = { kind: 'api', samples, measurements: [
    sample('all-errors', samples, 90, 140),
    sample('some-errors', samples, 90, 140),
    { name: 'no-attempts', measurements: {}, errors: {} },
    sample('truncated', samples, 90, 140)
  ] };
  const second = { ...first, measurements: [
    { name: 'all-errors', measurements: {}, errors: { 503: 18, TimeoutError: 2 } },
    sample('some-errors', 16, 60, null, { 500: 4 }),
    sample('no-attempts', 0, 12, 20, { 500: 20 }),
    sample('truncated', 3, 60, null)
  ] };
  const rows = readRows(runReport(t, first, second));
  assert.deepEqual(rows.get('all-errors').slice(6), ['Failed', '—', '—', '0', '20', '100.0%', '—']);
  assert.deepEqual(rows.get('some-errors').slice(6), ['Incomplete', '60', '—', '16', '4', '20.0%', '—']);
  assert.deepEqual(rows.get('no-attempts'), [
    'Incomplete', '—', '—', '0', '0', '—', 'Failed', '—', '—', '0', '20', '100.0%', '—'
  ]);
  assert.deepEqual(rows.get('truncated').slice(6), ['Incomplete', '60', '—', '3', '0', '0.0%', '—']);
});

test('reports empty comparisons as incomplete and rejects incompatible workloads and duplicate scenario keys', t => {
  const empty = { kind: 'scale', dataset: { orders: 1000 }, measurements: [] };
  const rows = readRows(runReport(t, empty, empty));
  assert.equal(rows.get('Tidak ada pengukuran skenario')[0], 'Incomplete');
  assert.equal(rows.get('Tidak ada pengukuran skenario')[6], 'Incomplete');
  const different = runReport(t, empty, { ...empty, dataset: { orders: 10000 } });
  assert.notEqual(different.status, 0);
  assert.match(different.stderr, /Incomparable benchmark field: dataset/);
  const quote = sample('cart:quote:1', 1, 100);
  const duplicate = runReport(t, { ...empty, measurements: [quote, quote] }, empty);
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /Duplicate benchmark scenario: cart:quote:1/);
});

test('reports concurrency aggregates and operations and distinguishes profiling treatments', t => {
  const quote = { ...sample('', 20, 20, 25), operation: 'cart-quote' };
  const edit = { ...sample('', 1, 70), operation: 'master-edit' };
  const stage = { clients: 5, requests: 20, all: quote, perOperation: [quote] };
  const concurrency = { kind: 'concurrency', rounds: 3, measurements: [stage] };
  const changed = { ...stage, requests: 21, all: sample('', 21, 30, 70), perOperation: [quote, edit] };
  const concurrent = readRows(runReport(t, concurrency, { ...concurrency, measurements: [changed] }));
  assert.equal(concurrent.get('5 sesi / semua operasi').at(-1), '50.0%');
  assert.equal(concurrent.get('5 sesi / cart-quote').at(-1), '0.0%');
  assert.equal(concurrent.get('5 sesi / master-edit')[0], 'Incomplete');

  const off = { ...sample('', 20, 100, 160), cycle: 0, profile: false, sample: null };
  const enabled = { ...sample('', 20, 101, 172), cycle: 0, profile: true, sample: 0.05 };
  const overhead = { kind: 'overhead', samples: 20, measurements: [off, enabled] };
  const overheadRows = readRows(runReport(t, overhead, { ...overhead, measurements: [enabled, off] }));
  assert.equal(overheadRows.get('putaran 1 / profiling off').at(-1), '0.0%');
  assert.equal(overheadRows.get('putaran 1 / profiling 5%').at(-1), '0.0%');
});

test('labels a deliberately rejected barcode when the browser confirms the expected outcome', t => {
  const rejected = { ...sample('barcode:unknown-code', 1, 400), profile: 'normal', expectedStatus: 404 };
  const run = { kind: 'browser-cashier', measurements: [rejected] };
  const rows = readRows(runReport(t, run, run));
  assert.equal(rows.get('normal / barcode:unknown-code / HTTP 404 diharapkan')[0], 'Success');
});
