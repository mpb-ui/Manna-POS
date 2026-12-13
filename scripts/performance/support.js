import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { cpus, totalmem, release, arch, platform } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const probe = new URL('./runtime-probe.js', import.meta.url).href;

export function args(input = process.argv.slice(2)) {
  if (input.length % 2) throw new Error('Use --option value pairs.');
  const result = Object.create(null);
  for (let index = 0; index < input.length; index += 2) {
    const [flag, value] = input.slice(index, index + 2);
    if (!/^--[a-z][a-z-]*$/.test(flag) || value.startsWith('--')) throw new Error('Use --option value pairs.');
    if (Object.hasOwn(result, flag.slice(2))) throw new Error('Duplicate benchmark argument.');
    result[flag.slice(2)] = value;
  }
  return result;
}

export function integer(input, fallback, minimum, maximum) {
  const value = input === undefined ? fallback : Number(input);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error('Expected an integer in range ' + minimum + '–' + maximum + '.');
  }
  return value;
}

export function guardIsolated(env = process.env) {
  if (env.MANNA_PERF_ISOLATED !== '1' || env.NODE_ENV === 'production' || env.RENDER === 'true' || env.RENDER_SERVICE_ID) {
    throw new Error('Use an isolated local test environment with MANNA_PERF_ISOLATED=1.');
  }
}

export function databaseTarget(env = process.env) {
  guardIsolated(env);
  let url;
  try { url = new URL(env.PERF_DATABASE_URL || 'postgresql://invalid.invalid'); }
  catch { throw new Error('PERF_DATABASE_URL must identify the isolated manna_perf cluster at 127.0.0.1:port.'); }
  // Only a local synthetic cluster created with the documented dedicated role.
  // Options that could cause pg to connect to another host are forbidden.
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
      !url.port || url.username !== 'manna_perf' || !['/postgres', '/manna_perf_admin'].includes(url.pathname) ||
      url.search || url.hash) {
    throw new Error('PERF_DATABASE_URL must identify the isolated manna_perf cluster at 127.0.0.1:port.');
  }
  return url;
}

export async function withDatabase(work) {
  const url = databaseTarget();
  const pool = new pg.Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 4000 });
  pool.on('error', error => console.error('Synthetic database connection:', error.code || 'DB_CONNECTION_LOST'));
  const name = 'manna_perf_' + randomBytes(9).toString('hex');
  let created = false;
  let failed = false;
  try {
    await pool.query('CREATE DATABASE ' + name);
    created = true;
    url.pathname = '/' + name;
    return await work(url.href);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      if (created) await pool.query('DROP DATABASE ' + name + ' WITH (FORCE)');
    } catch (cleanupError) {
      if (!failed) throw cleanupError;
      console.error('The isolated database could not be cleaned up after a benchmark failure.');
    } finally { await pool.end(); }
  }
}

export function sampleStats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n: 0 };
  const q = fraction => Math.round(sorted[Math.max(0, Math.ceil(n * fraction) - 1)] * 1000) / 1000;
  return { n, min: q(0), p50: q(0.5), p95: n >= 20 ? q(0.95) : null,
    p99: n >= 100 ? q(0.99) : null, max: q(1) };
}

export async function saveReport(kind, options, result) {
  const metadata = await environment();
  const report = { kind, ...metadata, ...result };
  const content = JSON.stringify(report, null, 2) + '\n';
  if (options.output) {
    await mkdir(dirname(options.output), { recursive: true });
    await writeFile(options.output, content, { flag: 'wx', mode: 0o600 });
    console.log(kind + ' data saved to ' + basename(options.output));
  } else process.stdout.write(content);
  return report;
}

async function environment() {
  const git = options => execFileSync('git', options, { cwd: root, encoding: 'utf8' }).trim();
  const commit = git(['rev-parse', 'HEAD']);
  const cpuQuota = await readFile('/sys/fs/cgroup/cpu.max', 'utf8').catch(() => null);
  const memoryLimit = await readFile('/sys/fs/cgroup/memory.max', 'utf8').catch(() => null);
  return {
    measuredAt: new Date().toISOString(), commit, workingTreeChanged: Boolean(git(['status', '--porcelain'])),
    node: process.version, os: [platform(), release(), arch()].join(' '), cpu: cpus()[0]?.model,
    logicalCpus: cpus().length, visibleMemoryBytes: totalmem(),
    cpuQuota: cpuQuota?.trim() ?? null, memoryLimit: memoryLimit?.trim() ?? null
  };
}

export async function openPort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

export async function withServer(databaseUrl, options, work) {
  const expected = databaseTarget();
  const database = new URL(databaseUrl);
  const controlledRole = options.releaseId && /^manna26_[a-f0-9]{12}_(?:legacy|split|validation)$/.test(database.username);
  if (database.protocol !== expected.protocol || database.hostname !== expected.hostname ||
      database.port !== expected.port || !controlledRole && database.username !== expected.username ||
      !/^\/manna_perf_[a-f0-9]{18}$/.test(database.pathname) || database.search || database.hash) {
    throw new Error('Server can only start with a database allocated by the benchmark.');
  }
  const port = await openPort();
  const origin = 'http://127.0.0.1:' + port;
  const child = fork('server.js', [], {
    cwd: options.source || root,
    execArgv: ['--import', probe, ...(options.probe ? ['--import', options.probe] : [])],
    env: {
      PATH: process.env.PATH, TZ: 'Asia/Makassar', NODE_ENV: 'test',
      MANNA_PERF_ISOLATED: '1', MANNA_STORAGE_MODE: options.storage || 'legacy',
      ...(options.releaseId ? { MANNA_RELEASE_PROFILE:'controlled',
        MANNA_RELEASE_DATABASE_ID:options.releaseId,MANNA_RELEASE_ACCESS:options.releaseAccess || 'public' } : {}),
      ...(options.compatibleSplit ? { PGAPPNAME: 'manna-split-v1' } : {}),
      ...(options.commitFault ? { MANNA_TEST_COMMIT_FAULT: options.commitFault } : {}),
      APP_ORIGIN: origin, PORT: String(port), DATABASE_URL: databaseUrl,
      SESSION_SECRET: randomBytes(32).toString('hex'),
      PERFORMANCE_PROFILING: String(options.profiling !== false),
      PERFORMANCE_SAMPLE_RATE: String(options.sample ?? 1),
      PERFORMANCE_LOGS_PER_MINUTE: '600',
      PERFORMANCE_SERVER_TIMING: String(options.timing !== false)
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  let lines = '', errors = '', logCount = 0, logBytes = 0;
  child.stdout.setEncoding('utf8').on('data', chunk => {
    lines += chunk;
    const rows = lines.split('\n');
    lines = rows.pop().slice(-16384);
    for (const row of rows) {
      if (!row.startsWith('{"type":"performance"')) continue;
      logCount += 1;
      logBytes += Buffer.byteLength(row) + 1;
    }
  });
  child.stderr.setEncoding('utf8').on('data', chunk => { errors = (errors + chunk).slice(-1200); });
  const close = () => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const stop = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.once('exit', () => { clearTimeout(stop); resolve(); });
    child.kill('SIGTERM');
  });
  try {
    const until = Date.now() + 120_000;
    for (;;) {
      if (child.exitCode !== null || child.signalCode !== null || Date.now() >= until) {
        throw new Error('Isolated server failed to initialize: ' + errors);
      }
      const health = await get(origin, '/api/health', { timeout: 3000 }).catch(() => null);
      if (health?.status === 200) break;
      await sleep(80);
    }
    const runtime = async () => {
      const reply = once(child, 'message', { signal: AbortSignal.timeout(5000) });
      child.send('sample');
      return (await reply)[0];
    };
    const logUsage = () => ({ count: logCount, bytes: logBytes });
    return await work({ origin, runtime, logUsage, pid: child.pid });
  } finally { await close(); }
}

function parseTiming(header) {
  return Object.fromEntries((header || '').split(',').map(part => part.trim().split(';dur='))
    .filter(([name, value]) => /^[a-z_]+$/.test(name) && Number.isFinite(Number(value)))
    .map(([name, value]) => [name, Number(value)]));
}

export async function get(origin, path, { method = 'GET', body, headers = {}, timeout = 45000 } = {}) {
  const target = new URL(path, origin);
  if (target.origin !== origin || target.hostname !== '127.0.0.1' || !target.pathname.startsWith('/api/')) {
    throw new Error('Benchmark API requires a loopback test path.');
  }
  const start = performance.now();
  const request = body === undefined ? undefined : JSON.stringify(body);
  const serialized = performance.now();
  const response = await fetch(target, {
    method, headers: { ...headers, ...(request === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: request, redirect: 'error', signal: AbortSignal.timeout(timeout)
  });
  const headersAt = performance.now();
  const text = await response.text();
  const downloaded = performance.now();
  const data = JSON.parse(text);
  const finished = performance.now();
  return {
    status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0],
    timing: parseTiming(response.headers.get('server-timing')),
    headersMs: headersAt - serialized, bodyMs: downloaded - headersAt,
    encodeMs: serialized - start, parseMs: finished - downloaded, elapsedMs: finished - start,
    responseBytes: Buffer.byteLength(text), requestBytes: request ? Buffer.byteLength(request) : 0
  };
}

export async function login(origin, username = 'admin') {
  const response = await get(origin, '/api/login', { method: 'POST', body: { username, pin: '4321' } });
  if (response.status !== 200 || !response.cookie || !response.data.csrfToken) {
    throw new Error('Synthetic sign-in failed (' + response.status + ').');
  }
  const headers = { Cookie: response.cookie, 'X-Manna-CSRF': response.data.csrfToken };
  return {
    user: response.data.user, cookie: response.cookie,
    request: (path, method = 'GET', body, extraHeaders) => get(origin, path, { method, headers: { ...headers, ...extraHeaders }, body })
  };
}

export async function repeat(count, warmups, work) {
  const samples = [];
  const errors = Object.create(null);
  for (let index = 0; index < warmups + count; index += 1) {
    const measured = index >= warmups;
    try {
      const result = await work(index, measured);
      if (!measured) continue;
      if (result.status && (result.status < 200 || result.status >= 300)) {
        const key = String(result.status);
        errors[key] = (errors[key] || 0) + 1;
      } else {
        const { data, cookie, status, ...sample } = result;
        samples.push(sample);
      }
    } catch (error) {
      if (!measured) throw error;
      const name = ['TimeoutError', 'AbortError', 'AssertionError', 'TypeError'].includes(error.name) ? error.name : 'Error';
      errors[name] = (errors[name] || 0) + 1;
    }
  }
  return summarize(samples, errors);
}

export function summarize(samples, errors = {}) {
  const numeric = [...new Set(samples.flatMap(row =>
    Object.keys(row).filter(key => Number.isFinite(row[key]))))];
  const spans = [...new Set(samples.flatMap(row => Object.keys(row.timing || {})))];
  return {
    errors, measurements: Object.fromEntries(numeric.map(key => [key, sampleStats(samples.map(row => row[key]))])),
    spans: Object.fromEntries(spans.map(key => [key, sampleStats(samples.map(row => row.timing?.[key]))]))
  };
}
