import { readFile } from 'node:fs/promises';

const report = JSON.parse(await readFile(process.argv[2], 'utf8'));
const { summary, startup, container } = report;
const memory = bytes => Number.isFinite(bytes) ? Math.round(bytes / 1048576 * 100) / 100 : null;
const database = report.observations.database?.filter(row => row.wal) || [];
const wal = value => {
  const [high, low] = value.split('/').map(x => BigInt('0x' + x));
  return (high << 32n) + low;
};
const usage = database.length > 1 ? {
  samples: database.length, maxLockWaiters: Math.max(...database.map(row => Number(row.lock_waiters))),
  maxConnections: Math.max(...database.map(row => Number(row.connections))),
  tempBytes: Number(database.at(-1).temp_bytes) - Number(database[0].temp_bytes),
  walBytes: Number(wal(database.at(-1).wal) - wal(database[0].wal))
} : null;
const profile = order => order && {
  passed: order.succeeded, failed: order.failed, errorRate: order.errorRate,
  bytesP50: order.measurements.responseBytes?.p50,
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
  requestsPerSecond: summary.mixed.successfulRequestsPerSecond ?? summary.mixed.requestsPerSecond,
  database: usage,
  lockWaitP50: Object.fromEntries(Object.entries(summary.writeTiming).map(([name, row]) => [name, row.lock_wait?.p50])),
  operations: Object.fromEntries(Object.entries(summary.mixed.operations).map(([name, row]) => [name, profile(row)]))
}));
