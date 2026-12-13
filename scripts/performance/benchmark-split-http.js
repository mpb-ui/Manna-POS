import { withRuntimeFixture } from './split-fixture.js';
import { args, integer, saveReport, withServer } from './support.js';
import { runReadinessWorkload, summarizeRequests } from './readiness-workload.js';
import { setTimeout as sleep } from 'node:timers/promises';

const options = args();
const storage = options.storage || 'split';
if (!['legacy', 'split'].includes(storage)) throw new Error('Expected legacy or split storage.');
const seconds = integer(options.seconds, 180, 18, 10800);
const schedule = { coverage: 'extended', runtimeSplitComparison: true, mixedSeconds: seconds,
  idleSeconds: 2, writeIntervalSeconds: integer(options['write-interval'], 18, 18, 600),
  masterSamples: integer(options['master-samples'], 0, 0, 100) };
const report = {
  storage, source: options.source || 'current', schedule, assertions: {}, events: [], phases: {},
  limits: { enforced: false }, memory: [], status: 'Incomplete'
};
try {
  await withRuntimeFixture({ ...options, jobs: options.jobs ?? 25, storage }, async (database, fixture) => {
    Object.assign(report, { dataset: fixture.config, counts: fixture.counts, postgres: fixture.postgres,
      databaseStorage: fixture.storage });
    const started = performance.now();
    await withServer(database, { storage, source: options.source }, async ({ origin, runtime }) => {
      report.startup = { elapsedMs: performance.now() - started, ready: true };
      report.memory.push({ phase: 'startup', ...await runtime() });
      let pending;
      const timer = setInterval(() => {
        if (!pending) {
          pending = runtime().then(value => report.memory.push({ phase: 'sample', at: Date.now(), ...value }))
            .catch(() => {}).finally(() => { pending = null; });
        }
      }, 2500);
      try { await runReadinessWorkload(origin, database, fixture, schedule, report); }
      finally { clearInterval(timer); await pending; }
      await sleep(1500);
      report.memory.push({ phase: 'recovery', ...await runtime() });
    });
  });
} catch (error) {
  report.failure = { name: error.name, code: error.code, message: error.message.slice(0, 300) };
}
report.summaries = Object.fromEntries(Object.entries(report.phases)
  .map(([stage, values]) => [stage, summarizeRequests(report.events, stage, values.endAt - values.startAt)]));
if (!report.failure && report.phases.mixed?.scheduledEndAt) {
  const mixed = report.summaries.mixed.operations;
  report.missed = Object.fromEntries(Object.entries(report.scheduleRequired)
    .map(([name, count]) => [name, Math.max(0, count - (mixed[name]?.attempted ?? 0))]));
  function consistent(value) {
    if (typeof value === 'boolean') return value;
    if (value && typeof value === 'object') return Object.values(value).every(consistent);
    return true;
  }
  report.status = report.events.some(event => event.status !== 'ok') || Object.values(report.missed).some(Boolean) ||
    !consistent(report.assertions) ? 'Failed' : 'Passed';
}
await saveReport('split-http-runtime', options, report);
console.error(JSON.stringify({ storage, status: report.status, failure: report.failure, events: report.events.length,
  errors: report.events.filter(event => event.status !== 'ok').map(({ name, status, code }) => ({ name, status, code })),
  assertions: report.assertions, missed: report.missed }));
if (report.status !== 'Passed') process.exitCode = 1;

