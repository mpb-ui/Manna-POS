import { isDeepStrictEqual } from 'node:util';
import { readFile } from 'node:fs/promises';
import { args } from './support.js';

const { baseline, candidate } = args();
if (!baseline || !candidate) throw new Error('Use --baseline JSON --candidate JSON.');
const [before, after] = await Promise.all([baseline, candidate].map(async path => JSON.parse(await readFile(path))));
const metadata = ['kind', 'node', 'os', 'cpu', 'logicalCpus', 'visibleMemoryBytes', 'cpuQuota', 'memoryLimit',
  'postgres', 'dataset', 'counts', 'network', 'profiles', 'browser', 'viewport', 'cache',
  'concurrency', 'rounds', 'samples', 'initialSamples', 'warmups', 'coldSamples', 'coordination'];
for (const field of metadata) {
  if (!isDeepStrictEqual(before[field], after[field])) throw new Error('Incomparable benchmark field: ' + field);
}

const fixedSampleKinds = new Set(['api', 'cart', 'scale', 'stock-scan', 'database', 'overhead']);

function indexScenarios(report) {
  if (!Array.isArray(report.measurements)) throw new Error('Expected a benchmark measurements array.');
  const scenarios = new Map();
  function add(parts, row, planned) {
    const key = JSON.stringify(parts);
    const label = parts.filter(Boolean).join(' / ');
    if (scenarios.has(key)) throw new Error('Duplicate benchmark scenario: ' + label);
    scenarios.set(key, { label, row, planned });
  }
  for (const row of report.measurements) {
    if (report.kind === 'concurrency') {
      const stage = row.clients + ' sesi';
      add([stage, 'semua operasi'], row.all, row.requests);
      for (const operation of row.perOperation ?? []) add([stage, operation.operation], operation);
    } else if (report.kind === 'overhead') {
      const treatment = row.profile ? row.sample * 100 + '%' : 'off';
      add(['putaran ' + (row.cycle + 1), 'profiling ' + treatment], row, report.samples);
    } else {
      if (!row.name) throw new Error('Expected a benchmark scenario name.');
      const expected = row.expectedStatus ? 'HTTP ' + row.expectedStatus + ' diharapkan' : null;
      const planned = row.plannedRequests ?? (fixedSampleKinds.has(report.kind) ? report.samples : undefined);
      add([row.profile ?? null, row.name, expected], row, planned);
    }
  }
  return scenarios;
}

function outcome(scenario) {
  const measurements = scenario?.row?.measurements;
  const timings = measurements?.elapsedMs;
  const errors = scenario?.row?.errors;
  const counts = errors && typeof errors === 'object' && !Array.isArray(errors) ? Object.values(errors) : null;
  const isCount = n => Number.isSafeInteger(n) && n >= 0;
  const failed = counts?.every(isCount) ? counts.reduce((sum, n) => sum + n, 0) : null;
  // A completed all-error run has an empty measurements object in Phase 0 reports.
  const successCount = timings?.n ?? (measurements && Object.keys(measurements).length === 0 ? 0 : null);
  const successful = isCount(successCount) ? successCount : null;
  const total = successful !== null && failed !== null ? successful + failed : null;
  const p50 = successful > 0 && Number.isFinite(timings.p50) ? timings.p50 : null;
  const p95 = successful > 0 && Number.isFinite(timings.p95) ? timings.p95 : null;
  const errorRate = total > 0 ? (failed * 100 / total).toFixed(1) + '%' : null;
  let status = 'Incomplete';
  if (total > 0 && (scenario.planned === undefined || total === scenario.planned)) {
    if (successful === 0) status = 'Failed';
    else if (failed === 0 && p50 !== null) status = 'Success';
  }
  return { status, p50, p95, successful, failed, errorRate };
}

const baselineScenarios = indexScenarios(before);
const candidateScenarios = indexScenarios(after);
const scenarios = new Map([...baselineScenarios, ...candidateScenarios]);
const headings = ['Operasi', ...['Baseline', 'Kandidat'].flatMap(side =>
  ['status', 'p50 (ms)', 'p95 (ms)', 'sukses', 'gagal', 'error rate'].map(field => side + ' ' + field)
), 'Δ p50'];
function printRow(values) {
  console.log('| ' + values.map(value => String(value ?? '—').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')).join(' | ') + ' |');
}

printRow(headings);
printRow(headings.map(() => '---'));
if (scenarios.size === 0) scenarios.set('', { label: 'Tidak ada pengukuran skenario' });
for (const [key, { label }] of scenarios) {
  const b = outcome(baselineScenarios.get(key));
  const a = outcome(candidateScenarios.get(key));
  const change = b.status === 'Success' && a.status === 'Success' && b.p50 > 0
    ? ((a.p50 / b.p50 - 1) * 100).toFixed(1) + '%' : null;
  printRow([label, ...Object.values(b), ...Object.values(a), change]);
}
