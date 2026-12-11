import { readFile } from 'node:fs/promises';

const report = JSON.parse(await readFile(process.argv[2], 'utf8'));
const { summary, startup, container } = report;
const memory = bytes => Number.isFinite(bytes) ? Math.round(bytes / 1048576 * 100) / 100 : null;
const profile = order => order && {
  passed: order.succeeded, failed: order.failed, errorRate: order.errorRate,
  p50: order.measurements.elapsedMs?.p50, p95: order.measurements.elapsedMs?.p95, p99: order.measurements.elapsedMs?.p99
};
console.log('CAPACITY ' + JSON.stringify({
  status: report.status, sha: report.appCommit, limits: report.limits, fixture: report.counts,
  storage: report.storage, startup, container, verifiedLimit: summary.verifiedLimit, assertions: report.assertions,
  peakMiB: memory(summary.peak.container), rssMiB: memory(summary.peak.rss),
  idleMiB: memory(summary.windows.idle?.container.current.p50),
  mixedEarlyMiB: memory(summary.windows.mixedEarly?.container.current.p50),
  mixedLateMiB: memory(summary.windows.mixedLate?.container.current.p50),
  gc: summary.gc, cpuUsageUsec: summary.cpuUsageUsec, cacheMixed: summary.cacheMixed,
  requestsPerSecond: summary.mixed.requestsPerSecond,
  operations: Object.fromEntries(Object.entries(summary.mixed.operations).map(([name, row]) => [name, profile(row)]))
}));
