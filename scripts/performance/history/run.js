import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Store } from '../../../lib/store.js';
import { initializePosBarcodes } from '../../../lib/pos-barcode-store.js';
import { args, databaseTarget, guardIsolated, integer, root, sampleStats, withDatabase } from '../support.js';
import { withFixture } from '../fixture-database.js';
import { generateFixtures } from '../generate-fixtures.js';
import { copyBatch, createStorage, cutover, experimentPool, insertRows, rowFor, sections, startShadow, transaction } from './database.js';
import { operations, schedule } from './workload.js';
import { Repository } from './repository.js';
import { captureArchive, restoreArchive, verifyReferences } from './archive.js';

const exec = promisify(execFile);
const mib = 1024 ** 2;
const profiles = { A: [512, 0.5], B: [1024, 0.5], C: [1024, 1], D: [2048, 1], E: [2048, 2], F: [4096, 2] };
const runtimeImage = 'node:26.15.0-bookworm-slim';
const baselineSha = '11ef96f16bd012f5eae8e42ff8e99f19e2e3bdcd';

async function stats(pool) {
  return (await pool.query(`SELECT pg_current_wal_insert_lsn() AS lsn, temp_files AS "tempFiles", temp_bytes AS "tempBytes",
    pg_database_size(current_database()) AS "databaseBytes", current_setting('work_mem') AS "workMem",
    current_setting('shared_buffers') AS "sharedBuffers", current_setting('server_version') AS "postgres"
    FROM pg_stat_database WHERE datname=current_database()`)).rows[0];
}

async function statsDelta(pool, start, end) {
  const { rows: [row] } = await pool.query('SELECT pg_wal_lsn_diff($1,$2) AS bytes', [end.lsn, start.lsn]);
  return { walBytes: Number(row.bytes), tempBytes: Number(end.tempBytes) - Number(start.tempBytes),
    tempFiles: Number(end.tempFiles) - Number(start.tempFiles), databaseBytes: Number(end.databaseBytes),
    workMem: end.workMem, sharedBuffers: end.sharedBuffers, postgres: end.postgres };
}

async function cgroup(key) {
  try { return (await readFile(`/sys/fs/cgroup/${key}`, 'utf8')).trim(); }
  catch { return null; }
}

function numeric(value) { return /^\d+$/.test(value ?? '') ? Number(value) : null; }

async function reconcile(pool, samples) {
  const { rows: [stored] } = await pool.query(`SELECT
    count(*) FILTER (WHERE section='orders' AND identity LIKE 'history-lab:order:%')::int AS created,
    count(*) FILTER (WHERE section='customerOperations' AND identity LIKE 'history-lab:payment:%')::int AS payments,
    count(*) FILTER (WHERE section='customerOperations' AND identity LIKE 'history-lab:deposit:%')::int AS deposits,
    count(*) FILTER (WHERE section='customerOperations' AND identity LIKE 'history-lab:refund:%')::int AS refunds,
    count(*) FILTER (WHERE section='stockMovements' AND payload->>'requestId' LIKE 'history-lab:stock:%')::int AS stock,
    count(*) FILTER (WHERE section='cashReceipts' AND payload->>'actorId'='perf-user-00')::int AS receipts,
    COALESCE(sum((payload->>'amount')::int) FILTER (WHERE section='depositLedger'),0)::int AS ledger_balance,
    COALESCE(sum((payload->>'amount')::int) FILTER (WHERE section='cashReceipts' AND payload->>'actorId'='perf-user-00'),0)::int AS receipt_amount
    FROM perf_history.records`);
  const succeeded = kind => samples.filter(row => row.kind === kind && row.status === 'success').length;
  const expected = { created: succeeded('create'), payments: succeeded('payment'), deposits: succeeded('deposit'),
    refunds: succeeded('refund'), stock: succeeded('stock') };
  expected.receipts = expected.payments + expected.refunds;
  expected.ledger_balance = 100000 - expected.deposits - expected.refunds;
  expected.receipt_amount = expected.payments - expected.refunds;
  const references = await verifyReferences(pool);
  const matches = Object.entries(expected).every(([key, value]) => stored[key] === value);
  return { status: matches ? 'Passed' : 'Failed', expected, stored, references };
}

function topUp(customerId) {
  return { id: 'a3-test-topup', customerId, kind: 'TOPUP', amount: 100000,
    balanceBefore: 0, balanceAfter: 100000, createdAt: '2026-12-07T03:00:00.000Z' };
}

async function withSplitFixture(options, work) {
  return withDatabase(async databaseUrl => {
    const store = new Store(databaseUrl);
    try {
      await store.init();
      const fixture = await generateFixtures(options, await store.read());
      const { state } = fixture;
      const payable = state.orders.find(order => order.id === 'perf-order-29' && order.paidAmount < order.total);
      const scope = { oldInvoice: state.orders.at(-1).code, customerId: state.customers[0].id,
        paymentOrderId: payable.id, paymentCustomer: payable.customerId,
        stockSku: state.inventory.find(row => row.stockMethod === 'UNIT' && row.stockNeedsCount !== true).sku };
      state.depositLedger.push(topUp(scope.paymentCustomer));
      const selected = sections.filter(key => Object.hasOwn(state, key));
      const compact = value => Buffer.byteLength(JSON.stringify(value));
      const logical = Object.fromEntries(Object.entries(state).map(([key, value]) => [key, Array.isArray(value) ?
        value.reduce((total, row) => total + compact(row), 2 + Math.max(0, value.length - 1)) : compact(value)]));
      const jsonBytes = Object.entries(logical).reduce((total, [key, bytes]) => total + compact(key) + 1 + bytes, 1 + Object.keys(logical).length);
      const core = Object.fromEntries(Object.entries(state).filter(([key]) => !selected.includes(key)));
      await transaction(store.pool, async client => {
        await createStorage(client);
        await client.query("UPDATE app_state SET data=$1,updated_at=NOW() WHERE id='main'", [JSON.stringify(core)]);
        await initializePosBarcodes(client, fixture.mappings);
      });
      for (const section of selected) {
        const list = state[section];
        for (let offset = 0; offset < list.length; offset += 512) {
          await insertRows(store.pool, list.slice(offset, offset + 512).map((row, index) => rowFor(section, offset + index + 1, row)));
        }
        delete state[section];
      }
      await transaction(store.pool, async client => {
        await client.query("INSERT INTO perf_history.migration(source_version,sections,layout) VALUES('direct-synthetic-seed',$1,'split')", [selected]);
        await client.query('ANALYZE perf_history.records');
      });
      const { rows: classification } = await store.pool.query(`SELECT operational, count(*)::int AS records FROM perf_history.records
        WHERE section='orders' GROUP BY operational ORDER BY operational`);
      scope.migration = { method: 'direct-synthetic-seed', classification };
      await store.pool.end();
      return await work(databaseUrl, { config: fixture.config, counts: fixture.counts, jsonBytes,
        storage: { logicalCompactSections: logical } }, scope);
    } finally { if (!store.pool.ended) await store.pool.end(); }
  });
}

export async function prepare(pool, layout) {
  const { rows: [row] } = await pool.query(`SELECT data->'orders'->-1->>'code' AS "oldInvoice",
    data->'customers'->0->>'id' AS "customerId",
    (SELECT entry->>'id' FROM jsonb_array_elements(data->'orders') entry
      WHERE entry->>'id'='perf-order-29' AND (entry->>'paidAmount')::bigint < (entry->>'total')::bigint) AS "paymentOrderId",
    (SELECT entry->>'customerId' FROM jsonb_array_elements(data->'orders') entry
      WHERE entry->>'id'='perf-order-29') AS "paymentCustomer",
    (SELECT entry->>'sku' FROM jsonb_array_elements(data->'inventory') entry
      WHERE entry->>'stockMethod'='UNIT' AND entry->'stockNeedsCount' IS DISTINCT FROM 'true' LIMIT 1) AS "stockSku"
    FROM app_state WHERE id='main'`);
  if (Object.values(row).some(value => !value)) throw new Error('Synthetic fixture does not support this workload');
  const funding = topUp(row.paymentCustomer);
  await pool.query(`UPDATE app_state SET data=jsonb_set(data,'{depositLedger}',
    COALESCE(data->'depositLedger','[]') || $1::jsonb),updated_at=NOW() WHERE id='main'`, [JSON.stringify([funding])]);
  const migration = {};
  if (layout === 'B') {
    const began = performance.now();
    migration.records = await startShadow(pool);
    let batches = 0;
    const backfillStart = performance.now();
    while (await copyBatch(pool, 512)) batches++;
    migration.ms = { capture: backfillStart - began, backfill: performance.now() - backfillStart };
    const { rows: [staged] } = await pool.query('SELECT pg_database_size(current_database()) AS bytes');
    migration.preCutoverBytes = Number(staged.bytes);
    migration.batches = batches;
    const cutting = performance.now();
    await cutover(pool);
    migration.ms.cutover = performance.now() - cutting;
    // Remove the old synthetic TOAST pages before comparing steady DB size.
    await pool.query('VACUUM (FULL, ANALYZE) app_state');
    migration.ms.vacuum = performance.now() - cutting - migration.ms.cutover;
    migration.classification = (await pool.query(`SELECT operational, count(*)::int AS records FROM perf_history.records
      WHERE section='orders' GROUP BY operational ORDER BY operational`)).rows;
  }
  return { ...row, migration };
}

async function worker() {
  const atStart = performance.now();
  const out = process.env.MANNA_HISTORY_OUTPUT;
  const plan = JSON.parse(await readFile(join(out, 'plan.json'), 'utf8'));
  const target = databaseTarget();
  target.pathname = '/' + process.env.MANNA_HISTORY_DATABASE;
  const pool = experimentPool(target.href, plan.concurrency);
  const repo = new Repository(pool, plan.layout);
  const op = operations(repo, plan.fixture);
  const trace = [];
  const samples = [];
  let poll, archiveRoot, backupWork;
  async function measure() {
    const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
    trace.push({ ms: Math.round(performance.now() - atStart), memory: numeric(await cgroup('memory.current')),
      rss, heapUsed, external, arrayBuffers });
  }
  try {
    const configuration = { memoryBytes: numeric(await cgroup('memory.max')), cpu: await cgroup('cpu.max'),
      swapBytes: numeric(await cgroup('memory.swap.max')), node: process.version };
    if (plan.resource !== 'host') {
      const [ram, cpu] = profiles[plan.resource];
      const [quota, period] = configuration.cpu?.split(' ').map(Number) ?? [];
      if (configuration.memoryBytes !== ram * mib || quota / period !== cpu || configuration.swapBytes !== 0) {
        throw new Error('The worker did not receive the declared resource limits');
      }
    }
    await measure();
    const boot = trace[0];
    const beforeEvents = await cgroup('memory.events');
    const beforeCpu = await cgroup('cpu.stat');
    let warming = performance.now();
    await op.bootstrap();
    const firstBootstrapMs = performance.now() - warming;
    await op.quote();
    const coldMs = performance.now() - warming;
    const warm = [];
    for (let step = 0; step < 30; step++) {
      warming = performance.now();
      await op.quote();
      warm.push(performance.now() - warming);
    }
    const beforeRead = repo.cacheReads, beforeFill = repo.cacheFills;
    const dbBefore = await stats(pool);
    const start = performance.now();
    const inFlight = new Set();
    const pendingMeasure = () => measure().catch(() => {});
    poll = setInterval(pendingMeasure, 1000);
    for (let slot = 0; slot < plan.slots; slot++) {
      const due = start + slot * plan.interval;
      if (due > performance.now()) await wait(due - performance.now());
      if (plan.archive && slot === Math.floor(plan.slots / 2)) {
        archiveRoot = await mkdtemp(join(tmpdir(), 'manna-backup-benchmark-'));
        const directory = join(archiveRoot, 'archive');
        const key = randomBytes(32);
        const started = performance.now();
        backupWork = captureArchive(pool, directory, key).then(result => ({
          directory, key, summary: { ...result, ms: performance.now() - started, status: 'Passed' }
        }), error => ({ summary: { status: 'Failed', code: error.code ?? error.name, ms: performance.now() - started } }));
      }
      const kind = schedule[slot % schedule.length];
      const requestStart = performance.now();
      const dispatchMs = requestStart - due;
      if (inFlight.size >= plan.concurrency || dispatchMs > plan.interval * 2) {
        samples.push({ slot, kind, status: 'missed', dispatchMs });
        continue;
      }
      const work = Promise.resolve().then(() => op[kind](slot)).then(result => {
        samples.push({ slot, kind, status: 'success', ms: performance.now() - requestStart, dispatchMs, lockMs: result.lockMs });
      }, error => {
        samples.push({ slot, kind, status: 'failed', code: error.code ?? error.name, dispatchMs });
      }).finally(() => inFlight.delete(work));
      inFlight.add(work);
    }
    await Promise.all(inFlight);
    if (plan.archive && performance.now() < start + plan.seconds * 1000) {
      await wait(start + plan.seconds * 1000 - performance.now());
    }
    const backup = await backupWork;
    const elapsedMs = performance.now() - start;
    clearInterval(poll);
    await measure();
    const peak = numeric(await cgroup('memory.peak'));
    const eventAfter = await cgroup('memory.events');
    const cpuAfter = await cgroup('cpu.stat');
    const dbAfter = await stats(pool);
    const database = await statsDelta(pool, dbBefore, dbAfter);
    const breakDown = Object.fromEntries([...new Set(schedule)].map(kind => {
      const selected = samples.filter(s => s.kind === kind);
      const durations = selected.filter(s => s.status === 'success');
      return [kind, { success: durations.length, failed: selected.filter(s => s.status === 'failed').length,
        missed: selected.filter(s => s.status === 'missed').length, latency: sampleStats(durations.map(s => s.ms)),
        lock: sampleStats(durations.map(s => s.lockMs)) }];
    }));
    const failed = samples.filter(s => s.status === 'failed').length;
    const missed = samples.filter(s => s.status === 'missed').length;
    const success = samples.length - failed - missed;
    const cgroupEvents = (line, key) => Number(line?.split('\n').find(row => row.startsWith(key + ' '))?.split(' ')[1] || 0);
    const oomKills = cgroupEvents(eventAfter, 'oom_kill') - cgroupEvents(beforeEvents, 'oom_kill');
    const observed = trace.slice(Math.floor(trace.length / 2));
    const report = {
      source: baselineSha, configuration, status: failed || missed || oomKills || backup?.summary.status === 'Failed' ? 'Failed' : 'Passed',
      planned: plan.slots, success, failed, missed, elapsedMs, throughput: success / (elapsedMs / 1000),
      errorRate: (failed + missed) / plan.slots, oomKills, warmQuote: sampleStats(warm), firstBootstrapMs, coldMs,
      memory: { boot, peak, late: sampleStats(observed.map(s => s.memory ?? NaN)),
        peakRss: Math.max(...trace.map(s => s.rss)), peakHeap: Math.max(...trace.map(s => s.heapUsed)),
        peakExternal: Math.max(...trace.map(s => s.external)), peakArrayBuffers: Math.max(...trace.map(s => s.arrayBuffers)) },
      cache: { reads: repo.cacheReads - beforeRead, fills: repo.cacheFills - beforeFill },
      cpuMicroseconds: cgroupEvents(cpuAfter, 'usage_usec') - cgroupEvents(beforeCpu, 'usage_usec'), database, breakDown,
      backup: backup?.summary
    };
    const invoicePlan = await repo.invoice(plan.fixture.oldInvoice, true);
    if (plan.archive) {
      report.reconciliation = await reconcile(pool, samples);
      if (report.reconciliation.status !== 'Passed') report.status = 'Failed';
    }
    if (backup?.directory) {
      const startRestore = performance.now();
      try {
        const result = await withDatabase(async databaseUrl => {
          const restorePool = experimentPool(databaseUrl, 1);
          try { return await restoreArchive(restorePool, backup.directory, backup.key); }
          finally { await restorePool.end(); }
        });
        report.restore = { ...result, status: 'Passed', ms: performance.now() - startRestore };
      } catch (error) {
        report.restore = { status: 'Failed', code: error.code ?? error.name, ms: performance.now() - startRestore };
        report.status = 'Failed';
      }
      report.restore.peakCgroupIncludingWorkload = numeric(await cgroup('memory.peak'));
    }
    await writeFile(join(out, 'measurements.json'), JSON.stringify({ report, trace, samples, invoicePlan }, null, 2) + '\n');
  } finally {
    clearInterval(poll);
    await backupWork;
    if (archiveRoot) await rm(archiveRoot, { recursive: true, force: true });
    await pool.end();
  }
}

async function control(options) {
  const orders = integer(options.orders, 1000, 1000, 250000);
  const jobs = integer(options.jobs, 64, 32, 600);
  const concurrency = integer(options.concurrency, 4, 1, 12);
  const seconds = integer(options.seconds, 40, 5, 36000);
  const interval = integer(options.interval, 160, 40, 60000);
  const resource = options.profile ?? 'host';
  const selected = options.layout ?? 'both';
  const source = options.source ?? 'direct';
  if (options.backup && (options.backup !== 'on' || selected !== 'B')) throw new Error('Archive exercise requires --layout B --backup on');
  if (!['A', 'B', 'both'].includes(selected) || resource !== 'host' && !Object.hasOwn(profiles, resource)) throw new Error('Invalid run profile');
  if (!['direct', 'shadow'].includes(source)) throw new Error('Invalid split fixture source');
  if (!options.output?.startsWith('/')) throw new Error('Use an absolute path for --output');
  const { stdout } = await exec('git', ['rev-parse', 'HEAD'], { cwd: root });
  const commit = stdout.trim();
  const seed = 90127;
  const layouts = selected === 'both' ? ['A', 'B'] : [selected];
  if (options.order === 'reverse') layouts.reverse();
  const summary = [];
  const slots = Math.floor(seconds * 1000 / interval);
  for (const layout of layouts) {
    const label = { layout, orders, jobs, resource, concurrency, interval, seconds, seed, commit };
    let outcome, phase = 'fixture';
    try {
      if (orders > 100000 && layout === 'A') throw new RangeError('The monolithic Phase 2A fixture is capped at 100,000 historical records');
      const seedFixture = layout === 'A' || source === 'shadow' ? withFixture : withSplitFixture;
      const fixtureStart = performance.now();
      outcome = await seedFixture({ orders, jobs, seed, experimentalScale: layout === 'B' }, async (databaseUrl, fixture, splitScope) => {
        const directory = join(options.output, layout);
        await mkdir(directory, { recursive: true });
        const pool = experimentPool(databaseUrl);
        try {
          phase = 'preparation';
          const began = performance.now();
          const scope = splitScope ?? await prepare(pool, layout);
          const prepareMs = performance.now() - began;
          const setupMs = performance.now() - fixtureStart;
          await pool.end();
          phase = 'workload';
          const plan = { layout, resource, slots, interval, seconds, concurrency, archive: options.backup === 'on',
            fixture: { ...scope, config: fixture.config } };
          await writeFile(join(directory, 'plan.json'), JSON.stringify(plan));
          const db = new URL(databaseUrl).pathname.slice(1);
          const command = ['scripts/performance/history/run.js', '--mode', 'worker'];
          const env = { ...process.env, MANNA_HISTORY_DATABASE: db, MANNA_HISTORY_OUTPUT: directory };
          const limits = profiles[resource];
          if (limits) {
            const [memory, cpu] = limits;
            await exec('docker', ['run', '--rm', '--network', 'host', '--cpus', String(cpu), '--memory', `${memory}m`,
              '--memory-swap', `${memory}m`, '-e', 'MANNA_PERF_ISOLATED', '-e', 'PERF_DATABASE_URL',
              '-e', 'MANNA_HISTORY_DATABASE', '-e', 'MANNA_HISTORY_OUTPUT=/out',
              '-v', `${root}:/src:ro`, '-v', `${directory}:/out`, '-w', '/src', runtimeImage, 'node', ...command], { env, cwd: root });
          } else await exec(process.execPath, command, { env, cwd: root });
          const { report } = JSON.parse(await readFile(join(directory, 'measurements.json'), 'utf8'));
          return { ...report, prepareMs, setupMs, fixture: { counts: fixture.counts, storage: fixture.storage, jsonBytes: fixture.jsonBytes },
            migration: scope.migration };
        } finally { if (!pool.ended) await pool.end(); }
      });
    } catch (error) {
      const oomSuspected = error.code === 137 || error.signal === 'SIGKILL';
      // Child command lines and connection errors may contain environment data.
      outcome = { status: phase === 'workload' ? 'Failed' : 'Incomplete', phase,
        code: error.code ?? error.name, oomSuspected };
      if (orders > 100000 && layout === 'A') outcome.reason = 'Monolithic seed cap; 250,000 is exploratory for layout B';
      else if (!error.cmd && error.message) console.log('Synthetic harness issue', phase, error.code ?? error.name, error.message.slice(0, 180));
      if (error.cmd && error.stderr) console.log('Synthetic worker issue', String(error.stderr).split('\n').filter(line =>
        /^Error: (The worker did not receive|Unknown|Unexpected|Synthetic)|^error: [a-zA-Z ]{2,120}$|^    at file:\/\/\/src\/scripts/.test(line)).slice(0, 10).join('\n'));
    }
    const result = { ...label, ...outcome };
    summary.push(result);
    console.log('HISTORY_RESULT ' + JSON.stringify(result));
  }
  await mkdir(options.output, { recursive: true });
  await writeFile(join(options.output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  guardIsolated();
  const options = args();
  if (options.mode === 'worker') await worker();
  else await control(options);
}
