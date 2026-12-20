import assert from 'node:assert/strict';
import pg from 'pg';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { withRuntimeFixture } from './split-fixture.js';
import { prepareRelease,setReleaseAdmission } from '../../lib/release-rehearsal.js';
import { completeOfflineMigration } from './controlled-release-flow.js';
import { withFixture } from './fixture-database.js';
import { args, databaseTarget, get, integer, login, saveReport, sampleStats, root, withServer } from './support.js';
import { runReadinessWorkload, summarizeRequests } from './readiness-workload.js';

const options = args();
const coverage = options.coverage || 'phase-2a1';
const runtimeSplitComparison = options['runtime-comparison'] === 'yes';
const storage = options.storage || 'legacy';
const controlled = options['controlled-release']==='yes';
const limits = {
  postgres:{mib:Number(options['pg-memory-mib']),cpu:Number(options['pg-cpu'])},
  operator:{mib:Number(options['operator-memory-mib']),cpu:Number(options['operator-cpu'])}
};
assert.ok(!controlled || runtimeSplitComparison && storage==='split' &&
  Object.values(limits).every(x=>x.mib>0 && x.cpu>0),
  'Controlled capacity test requires split comparison and explicit PostgreSQL and operator limits.');
assert.ok(['legacy', 'split'].includes(storage) && (runtimeSplitComparison || storage === 'legacy'),
  'Use --runtime-comparison yes to test split storage.');

assert.ok(['phase-2a1', 'extended'].includes(coverage), 'Use --coverage phase-2a1 or extended.');
const duration = {
  coverage, runtimeSplitComparison,
  masterSamples: integer(options['master-samples'], 0, 0, 100),
  mixedSeconds: integer(options.seconds, 180, 18, 43_200),
  writeIntervalSeconds: integer(options['write-interval'], 18, 18, 600),
  idleSeconds: integer(options.idle, 15, 2, 120),
  recoverySeconds: integer(options.recovery, 30, 4, 120)
};
const application = resolve(options.source || root);
const mib = 1024 * 1024;
const memoryMiB = integer(options['memory-mib'], 512, 512, 2048);
const cpuLimit = Number(options.cpu ?? '0.5');
assert.ok([0.5, 1, 2].includes(cpuLimit), 'Use --cpu 0.5, 1 or 2.');
const memoryLimit = memoryMiB * mib;
const memoryFlag = memoryMiB + 'm';
const releaseImage=options['release-image'];
const appImage = releaseImage ?? options.image ?? 'node:26.15.0-bookworm-slim';
assert.ok(!releaseImage || controlled, 'The release image requires the controlled split profile.');
assert.match(appImage, releaseImage ? /^manna-phase2a6-candidate:[a-f0-9]{40}$/ : /^node:\d+\.\d+\.\d+-bookworm-slim$/);
const probe = join(dirname(fileURLToPath(import.meta.url)), 'readiness-probe.js');
const execute = promisify(execFile);
const command = async (binary, argv) => (await execute(binary, argv, { maxBuffer: 8 * mib, timeout: 30_000 })).stdout;
const docker = (...argv) => command('docker', argv);
const git = (...argv) => command('git', ['-C', application, ...argv]);

async function openPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((done, fail) => server.close(error => error ? fail(error) : done()));
  return port;
}

function assertSynthetic(databaseUrl) {
  const authority = databaseTarget();
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.host, authority.host);
  assert.equal(target.username, 'manna_perf');
  assert.match(target.pathname, /^\/manna_perf_[0-9a-f]{18}$/);
  assert.equal(target.search || target.hash, '');
}

async function cgroupOf(pid) {
  if (!pid) return null;
  const path = (await readFile('/proc/' + pid + '/cgroup', 'utf8')).match(/^0::(\/.*)$/m)?.[1];
  if (!path || path === '/') return null;
  return join('/sys/fs/cgroup', path);
}

async function observeContainer(name, callback) {
  let cgroup, reading = null, stopped = false;
  const samples = [];
  const inspect = async () => JSON.parse(await docker('inspect', name))[0];
  async function sample() {
    if (reading || stopped) return;
    reading = (async () => {
      try {
        if (!cgroup) cgroup = await cgroupOf((await inspect()).State.Pid);
        if (!cgroup) return;
        const files = ['memory.current', 'memory.peak', 'memory.max', 'memory.swap.max', 'cpu.max', 'memory.events', 'cpu.stat'];
        const values = await Promise.all(files.map(file => readFile(join(cgroup, file), 'utf8')));
        const [current, peak, limit, swap, cpu, events, cpuStats] = values;
        const numeric = value => Object.fromEntries(value.trim().split('\n').map(line => {
          const [key, raw] = line.split(' ');
          return [key, Number(raw)];
        }));
        samples.push({ at: Date.now(), current: Number(current), peak: Number(peak), limit: Number(limit), swap: Number(swap),
          cpu: cpu.trim(), events: numeric(events), cpuStats: numeric(cpuStats) });
      } catch { /* A stopped container can lose its cgroup before the final sample. */ }
    })();
    await reading;
    reading = null;
  }
  const timer = setInterval(() => void sample(), duration.mixedSeconds > 900 ? 1000 : 200);
  try {
    await sample();
    return await callback({ inspect, samples, sample });
  } finally {
    stopped = true;
    clearInterval(timer);
    await reading;
  }
}

function decodeLogs(log) {
  const runtime = [], profile = [];
  for (const line of log.split('\n')) {
    const match = /^(\S+) (\{.*\})$/.exec(line);
    if (!match) continue;
    try {
      const row = JSON.parse(match[2]);
      if (row.type === 'readiness-sample') runtime.push(row);
      if (row.type === 'performance') profile.push({ at: Date.parse(match[1]), ...row });
    } catch { /* Ignore unrelated startup output. */ }
  }
  return { runtime, profile, heapFatal: /FATAL ERROR:.*(?:heap|Allocation failed)/i.test(log) };
}

function memoryWindow(observation, phase) {
  if (!phase?.startAt || !phase.endAt) return null;
  const select = row => row.at >= phase.startAt && row.at < phase.endAt;
  const app = observation.runtime.filter(select);
  const kernel = observation.cgroup.filter(select);
  const summaries = (
    rows, names
  ) => Object.fromEntries(names.map(name => [name, sampleStats(rows.map(row => row[name]))]));
  return {
    samples: { process: app.length, cgroup: kernel.length },
    process: summaries(app, ['rss', 'heapUsed', 'external', 'arrayBuffers']),
    container: summaries(kernel, ['current']),
    first: { process: app[0], cgroup: kernel[0] }, last: { process: app.at(-1), cgroup: kernel.at(-1) }
  };
}

function reportSummary(report) {
  const { observations, phases } = report;
  const runtime = observations.runtime;
  const cgroup = observations.cgroup;
  const app = runtime.at(-1);
  const last = cgroup.at(-1);
  const constraints = cgroup[0];
  const verifiedLimit = !!constraints && constraints.limit === memoryLimit && constraints.swap === 0 &&
    Number(constraints.cpu.split(' ')[0]) / Number(constraints.cpu.split(' ')[1]) === cpuLimit;
  const windows = Object.fromEntries(Object.entries(phases).map(([name, phase]) =>
    [name, memoryWindow(observations, { ...phase, endAt: phase.scheduledEndAt || phase.endAt })]));
  const cache = (before, after) => {
    if (!after || !Object.keys(after).length) return null;
    return Object.fromEntries(Object.entries(after).map(([scope, counters]) => {
      const values = Object.fromEntries(Object.entries(counters).map(([key, value]) => [key, value - (before?.[scope]?.[key] || 0)]));
      return [scope, { ...values, hitRate: values.reads ? values.hits / values.reads : null }];
    }));
  };
  const mixed = phases.mixed;
  const mixedElapsed = mixed ? mixed.endAt - mixed.startAt : null;
  if (mixed) {
    const third = (mixed.scheduledEndAt - mixed.startAt) / 3;
    windows.mixedEarly = memoryWindow(observations, { startAt: mixed.startAt, endAt: mixed.startAt + third });
    windows.mixedLate = memoryWindow(observations, { startAt: mixed.scheduledEndAt - third, endAt: mixed.scheduledEndAt });
  }
  const inMixed = row => mixed && row.at >= mixed.startAt && row.at < mixed.endAt;
  const timing = Object.fromEntries(['cart_quote', 'bootstrap'].map(operation => {
    const rows = observations.profile.filter(row => row.operation === operation && inMixed(row) && row.status < 300);
    const stages = ['db_read', 'auth_users', 'hydrate', 'stock', 'catalog_projection', 'serialization'];
    return [operation, Object.fromEntries(stages.map(stage => [stage, sampleStats(rows.map(row => row.spansMs?.[stage]))]))];
  }));
  const writeRoutes = [
    ['order-create', 'POST', '/api/orders'],
    ['order-edit', 'PUT', '/api/orders/:id'],
    ['payment', 'POST', '/api/orders/:id/payments'],
    ['project-status', 'PATCH', '/api/orders/:id/items/:itemId/project-status'],
    ['pic', 'PATCH', '/api/orders/:id/items/:itemId/design-pic'],
    ['stock', 'PATCH', '/api/inventory/:sku'],
    ['master-edit', 'PUT', '/api/products/:id']
  ];
  const writeTiming = Object.fromEntries(writeRoutes.map(([name, method, route]) => {
    const rows = observations.profile.filter(row => row.method === method && row.route === route && inMixed(row) && row.status < 300);
    const stages = ['db_acquire', 'db_mutation', 'lock_wait', 'locked_read', 'locked_work', 'hydrate', 'comparison', 'mutation', 'revision_write', 'commit', 'postcommit'];
    return [name, Object.fromEntries(stages.map(stage => [stage, sampleStats(rows.map(row => row.spansMs?.[stage]))]))];
  }));
  const peak = (rows, property) => rows.length ? Math.max(...rows.map(row => row[property])) : null;
  return {
    verifiedLimit,
    peak: { rss: peak(runtime, 'peakRss'), container: peak(cgroup, 'peak'), heap: peak(runtime, 'heapUsed'),
      external: peak(runtime, 'external'), arrayBuffers: peak(runtime, 'arrayBuffers'), samplesBeforeExit: runtime.length },
    windows,
    kernelEvents: last?.events,
    cpuThrottled: last?.cpuStats?.nr_throttled,
    cpuUsageUsec: last?.cpuStats?.usage_usec,
    gc: app?.gc,
    cacheWarm: cache(windows.setup?.last.process?.cache, windows.warm?.last.process?.cache),
    cacheMixed: cache(windows.idle?.last.process?.cache, windows.mixed?.last.process?.cache),
    cachePostWrite: cache(windows['pre-write']?.last.process?.cache, windows['post-write']?.last.process?.cache),
    diagnostics: runtime.filter(row => row.label.includes('explicit-gc')),
    mixed: summarizeRequests(report.events, 'mixed', mixedElapsed),
    masterIsolated: summarizeRequests(report.events, 'master-isolated').operations['master-bootstrap-isolated'],
    timing, writeTiming
  };
}

async function readLimits(pid) {
  try {
    const path=await cgroupOf(pid);
    if(!path)return null;
    const contents=await Promise.all(['memory.peak','memory.max','memory.swap.max','memory.events','cpu.max']
      .map(name=>readFile(join(path,name),'utf8')));
    const [peak,memory,swap,events,limit]=contents;
    const [quota,period]=limit.trim().split(' ').map(Number);
    return {path,peak:Number(peak),memory:Number(memory),swap:Number(swap),cpu:Number.isFinite(quota)?quota/period:null,
      oomKilled:Number(events.match(/^oom_kill (\d+)$/m)?.[1]??0)};
  }catch{return null;}
}

async function observeDatabase(url, callback, { migration = false } = {}) {
  const pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 1500 });
  pool.on('error', error => console.error('Synthetic database sampler:', error.code || 'DB_CONNECTION_LOST'));
  const samples = [];
  const id = process.env.PERF_POSTGRES_CONTAINER || '';
  let cgroup = null;
  if (/^[0-9a-f]{64}$/.test(id)) {
    const pid = Number((await docker('inspect', '--format', '{{.State.Pid}}', id)).trim());
    cgroup = await cgroupOf(pid);
  }
  let pending,disk;
  async function sample(forceDisk = false) {
    if (pending) return pending;
    pending = (async () => {
      try {
        const { rows: [row] } = await pool.query(`
          SELECT d.xact_commit, d.xact_rollback, d.tup_updated, d.blks_read, d.blks_hit, d.temp_bytes,
            pg_current_wal_insert_lsn()::text AS wal,
            (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()) AS connections,
            (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock') AS lock_waiters
          FROM pg_stat_database d WHERE d.datname = current_database()
        `);
        const resources = cgroup ? await Promise.all(['memory.current', 'memory.peak', 'memory.max', 'cpu.stat', 'cpu.max']
          .map(file => readFile(join(cgroup, file), 'utf8').catch(() => ''))) : [];
        const [current, peak, max, cpu, cpuMax] = resources;
        if (controlled && /^[0-9a-f]{64}$/.test(id) && (forceDisk || !disk || Date.now()-disk.at>=(migration ? 500 : 10000))) {
          const output=await docker('exec',id,'sh','-c',
            'du -s --block-size=1 "$PGDATA"; du -s --block-size=1 "$PGDATA/pg_wal"; '+
            'if test -d "$PGDATA/base/pgsql_tmp"; then du -s --block-size=1 "$PGDATA/base/pgsql_tmp"; else echo 0; fi; '+
            'df -B1 --output=avail "$PGDATA" | tail -1'
          ).catch(()=>'');
          const values=output.trim().split('\n').map(line=>Number(line.trim().split(/\s+/)[0]));
          if(values.length===4 && values.every(Number.isFinite)) {
            disk={at:Date.now(),total:values[0],wal:values[1],queryTemp:values[2],available:values[3]};
          }
        }
        samples.push({ at: Date.now(), ...row,disk, memory: current ? Number(current.trim()) : undefined,
          memoryPeak: peak ? Number(peak.trim()) : undefined,
          memoryLimit: max?.trim(), cpuLimit: cpuMax?.trim(),
          cpuUsec: cpu ? Number(cpu.split('\n').find(line => line.startsWith('usage_usec '))?.split(' ')[1]) : undefined });
      } catch (error) { samples.push({ at: Date.now(), error: error.code || error.name }); }
    })();
    try { await pending; } finally { pending = undefined; }
  }
  const timer = setInterval(() => void sample(), migration ? 500 : 5000);
  try {
    await sample();
    return await callback(samples,sample);
  } finally {
    clearInterval(timer);
    await pending;
    await pool.end();
  }
}

async function assess(url, dataset, release) {
  assertSynthetic(url);
  const sha = (await git('rev-parse', 'HEAD')).trim();
  let imageId;
  if (releaseImage) {
    assert.equal(releaseImage,'manna-phase2a6-candidate:'+sha);
    imageId=(await docker('image','inspect','--format','{{.Id}}',releaseImage)).trim();
    const labeled=(await docker('image','inspect','--format','{{index .Config.Labels "org.opencontainers.image.revision"}}',releaseImage)).trim();
    assert.equal(labeled,sha);
  }
  const files = ['server.js', 'lib', 'public', 'package.json', 'package-lock.json'];
  await git('diff', '--quiet', 'HEAD', '--', ...files);
  assert.equal((await git('ls-files', '--others', '--exclude-standard', '--', ...files)).trim(), '');
  const database = release?.urls.split ?? url;
  const name = 'manna-readiness-' + randomBytes(6).toString('hex');
  const port = await openPort(), origin = 'http://127.0.0.1:' + port;
  const report = { appCommit: sha, controlledRelease:!!release, storageMode: storage, image: appImage, imageId, dataset: dataset.config, counts: dataset.counts,
    postgres: dataset.postgres, fixtureBytes: dataset.jsonBytes, storage: dataset.storage,
    limits: { memoryMiB, cpu: cpuLimit }, schedule: duration,
    assertions: {}, events: [], phases: { startup: { startAt: Date.now() } } };
  await docker('run', '--detach', '--name', name, '--network', 'host', '--memory', memoryFlag,
    '--memory-swap', memoryFlag, '--cpus', String(cpuLimit), '--restart', 'no',
    '--workdir', '/app',
    ...(releaseImage ? ['--pull','never'] : ['--mount', 'type=bind,source=' + application + ',target=/app,readonly']),
    '--mount', 'type=bind,source=' + probe + ',target=/readiness-probe.mjs,readonly',
    '--env', 'TZ=Asia/Makassar', '--env', 'NODE_ENV=' + (runtimeSplitComparison ? 'test' : 'production'),
    '--env', 'MANNA_STORAGE_MODE=' + storage, '--env', 'MANNA_PERF_ISOLATED=1', '--env', 'PORT=' + port,
    '--env', 'DATABASE_URL=' + database, '--env', 'APP_ORIGIN=' + origin,
    ...(release?['--env','MANNA_RELEASE_PROFILE=controlled','--env','MANNA_RELEASE_DATABASE_ID='+release.id]:[]),
    '--env', 'APP_PIN=4321', '--env', 'SESSION_SECRET=' + randomBytes(32).toString('hex'),
    '--env', 'READINESS_REPEAT_BACKUP=' + (coverage === 'extended' ? '1' : '0'),
    '--env', 'READINESS_STARTUP_STAGES=' + (options['startup-diagnostics'] === 'yes' ? '1' : '0'),
    '--env', 'PERFORMANCE_PROFILING=true', '--env', 'PERFORMANCE_SAMPLE_RATE=1',
    '--env', 'PERFORMANCE_LOGS_PER_MINUTE=600', appImage, 'node', '--expose-gc',
    '--import', '/readiness-probe.mjs', 'server.js');
  try {
    await observeDatabase(url, database => observeContainer(name, async ({ inspect, samples, sample }) => {
      const readyDeadline = Date.now() + 120_000;
      let ready = false, state;
      while (Date.now() < readyDeadline) {
        state = (await inspect()).State;
        if (!state.Running) break;
        const health = await get(origin, '/api/health', { timeout: 2500 }).catch(() => null);
        if (health?.status === 200) { ready = true; break; }
        await sleep(250);
      }
      report.phases.startup.endAt = Date.now();
      report.startup = { ready, elapsedMs: report.phases.startup.endAt - report.phases.startup.startAt };
      if (ready) {
        try {
          await runReadinessWorkload(origin, url, dataset, duration, report);
        } catch (error) {
          report.workloadError = { name: error.name, code: error.code };
        }
      }
      if ((await inspect()).State.Running && ready) {
        report.phases.recovery = { startAt: Date.now() };
        await sleep(duration.recoverySeconds * 1000);
        report.phases.recovery.endAt = Date.now();
        await docker('kill', '--signal', 'USR2', name).catch(() => {});
        await sleep(1250);
      }
      await sample();
      const finished = await inspect();
      report.container = { running: finished.State.Running, oomKilled: finished.State.OOMKilled,
        exitCode: finished.State.Running ? null : finished.State.ExitCode, restarts: finished.RestartCount };
      const logs = await execute('docker', ['logs', '--timestamps', name], { maxBuffer: 64 * mib, timeout: 90_000 });
      report.observations = { cgroup: samples, database, ...decodeLogs(logs.stdout + '\n' + logs.stderr) };
      report.summary = reportSummary(report);
      if(controlled) {
        const id=process.env.PERF_POSTGRES_CONTAINER??'';
        const pid=/^[0-9a-f]{64}$/.test(id)?Number((await docker('inspect','--format','{{.State.Pid}}',id)).trim()):null;
        report.appProfile=await readLimits(finished.State.Pid);
        report.postgresProfile=await readLimits(pid);
        report.operatorProfile=await readLimits(process.pid);
      }
    }));
  } finally {
    await docker('rm', '--force', name).catch(() => {});
  }
  const a = report.assertions;
  const finished = report.summary.mixed.operations;
  const regression = [a.permissionDenied, a.orders?.reconciled, a.stock?.manual, a.stock?.retail, a.deposit, a.cash, a.invoiceUnique].some(v => v === false);
  const missed = Object.fromEntries(Object.entries(report.scheduleRequired || {})
    .map(([name, planned]) => [name, Math.max(0, planned - (finished[name]?.attempted ?? 0))]));
  if (runtimeSplitComparison) report.missed = missed;
  const failed = Object.values(missed).some(Boolean) || report.container.oomKilled || report.observations.heapFatal || report.container.restarts ||
    (!report.container.running && report.container.exitCode !== 0) || report.events.some(row => row.status !== 'ok') || regression;
  const required = ['cart', 'cart-edit', 'bootstrap', 'order-create', 'order-edit', 'payment', 'project-status', 'pic', 'stock', 'master-edit', 'post-commit-price'];
  if (coverage === 'extended') required.push('login', 'customer', 'report', 'deposit', 'backup');
  if (runtimeSplitComparison) required.push('invoice-lookup', 'customer-suggestions');
  const complete = report.startup.ready && report.summary.verifiedLimit && !report.workloadError &&
    required.every(name => finished[name]?.succeeded > 0) && Object.keys(report.proof || {}).length === 3 &&
    a.permissionDenied && a.orders?.reconciled && a.stock?.manual && a.stock?.retail &&
    (coverage !== 'extended' || a.deposit === true && a.cash === true && a.invoiceUnique === true);
  if(controlled) {
    const matches=(actual,expected)=>actual?.memory===expected.mib*mib && actual?.cpu===expected.cpu && actual.swap===0;
    const actual=report.summary;
    const appSteady=actual.windows.mixedLate?.container.current.p50;
    const paths=[report.appProfile?.path,report.operatorProfile?.path,report.postgresProfile?.path];
    const verified=actual.verifiedLimit && paths.every(Boolean) && new Set(paths).size===3 &&
      matches(report.operatorProfile,limits.operator) && matches(report.postgresProfile,limits.postgres);
    const healthy=appSteady>0 && appSteady<=memoryLimit*.7 && actual.peak.container<=memoryLimit*.8 &&
      report.postgresProfile?.peak>0 && report.postgresProfile.peak<=report.postgresProfile.memory*.8 &&
      report.operatorProfile?.peak>0 && report.operatorProfile.peak<=report.operatorProfile.memory*.8 &&
      report.postgresProfile.oomKilled===0 && report.operatorProfile?.oomKilled===0;
    report.resourceGate={verified,healthy,diskMeasured:report.observations.database.some(s=>s.disk?.total>0),appSteady};
  }
  const gate=report.resourceGate;
  report.status = failed || gate?.verified && !gate.healthy ? 'Failed'
    : complete && (!controlled || gate?.verified && gate.healthy && gate.diskMeasured) ? 'Success' : 'Incomplete';
  return report;
}

databaseTarget();
let report;
try {
  const fixture = runtimeSplitComparison ? withRuntimeFixture : withFixture;
  const input={...options,storage,jobs:options.jobs||'64'};
  if(controlled) {
    report=await fixture({...input,storage:'legacy',rehearsal:'migration'},async(url,dataset)=>{
      const release=await prepareRelease(url);
      try {
        const migrationStages=[];
        const migration=await observeDatabase(url,async (samples,sample)=>{
          const result=await completeOfflineMigration(url,async (stage,work)=>{
            const started=performance.now();
            try {return await work();}
            finally {
              migrationStages.push({stage,ms:Math.round(performance.now()-started)});
              await sample(true);
            }
          });
          return {records:result.snapshot.records,stages:migrationStages,samples};
        },{migration:true});
        await setReleaseAdmission(url,'validation');
        await withServer(release.urls.validation,{releaseId:release.id,storage:'split',releaseAccess:'validation',profiling:false},async({origin})=>{
          const owner=await login(origin);
          assert.equal((await owner.request('/api/order-history/'+dataset.oldestId)).status,200);
        });
        await setReleaseAdmission(url,'open');
        const out=await assess(url,{...dataset,storage:{...dataset.storage,mode:'split'}},release);
        out.migratedRecords=migration.records;
        out.migration=migration;
        out.resourceGate.migrationDiskMeasured=migration.samples.some(sample=>sample.disk?.total>0);
        if(out.status==='Success' && !out.resourceGate.migrationDiskMeasured) out.status='Incomplete';
        return out;
      }finally{await release.close();}
    });
  }else report=await fixture(input,assess);
} catch (error) {
  report = { status: 'Incomplete', storageMode: storage, expectedOrders: options.orders, limits: { memoryMiB, cpu: cpuLimit },
    workloadStarted: false, setupError: error.code || error.name };
}
await saveReport('pos-readiness', options, report);
if (!report.summary || controlled && report.status!=='Success') process.exitCode = 1;
