import { isDeepStrictEqual } from 'node:util';
import { readFile } from 'node:fs/promises';
import { args } from './support.js';

const { baseline, candidate } = args();
if (!baseline || !candidate) throw new Error('Use --baseline JSON --candidate JSON.');
const [before, after] = await Promise.all([baseline, candidate].map(async path => JSON.parse(await readFile(path))));
const metadata = ['kind', 'node', 'os', 'cpu', 'cpuQuota', 'memoryLimit', 'postgres', 'dataset',
  'counts', 'network', 'profiles', 'browser', 'viewport', 'cache', 'concurrency', 'samples', 'initialSamples', 'warmups'];
for (const field of metadata) {
  if (!isDeepStrictEqual(before[field], after[field])) throw new Error('Incomparable benchmark field: ' + field);
}
if (!Array.isArray(before.measurements) || !Array.isArray(after.measurements)) throw new Error('Expected timing measurements.');
console.log('| Operasi | Baseline p50 | Baseline p95 | Kandidat p50 | Kandidat p95 | Δ p50 |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
for (const row of before.measurements) {
  const second = after.measurements.find(m => m.name === row.name && m.profile === row.profile);
  const b = row.measurements?.elapsedMs, a = second?.measurements?.elapsedMs;
  if (!a?.n || !b?.n) continue;
  const change = b.p50 === 0 ? '—' : ((a.p50 / b.p50 - 1) * 100).toFixed(1) + '%';
  const label = [row.profile, row.name].filter(Boolean).join(' / ');
  console.log('| ' + [label, b.p50, b.p95 ?? '—', a.p50, a.p95 ?? '—', change].join(' | ') + ' |');
}
