import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BackupManager, encryptBackup, checksum } from '../../lib/backups.js';
import { barcodeBackupState } from '../../lib/pos-barcode-store.js';
import { Store } from '../../lib/store.js';
import { args, integer, saveReport, withDatabase, root } from './support.js';
import { withFixture } from './fixture-database.js';

const options = args();
const memoryMiB = integer(options['memory-mib'], 512, 512, 2048);
const cpu = Number(options.cpu ?? '0.5');
assert.ok([0.5, 1, 2].includes(cpu), 'Use --cpu 0.5, 1 or 2.');
const memory = memoryMiB + 'm';
const run = promisify(execFile);
const docker = (...argv) => run('docker', argv, { timeout: 240_000, maxBuffer: 2 * 1024 * 1024 });

async function measure(report, name, work) {
  const started = performance.now();
  try { return await work(); }
  finally {
    report.phases[name] = { ms: performance.now() - started, memory: process.memoryUsage(),
      cumulativeRssKiB: process.resourceUsage().maxRSS };
  }
}

const report = await withFixture({ ...options, jobs: options.jobs || '64' }, async (source, fixture) => {
  const result = { counts: fixture.counts, storage: fixture.storage, compactFixtureBytes: fixture.jsonBytes, postgres: fixture.postgres, phases: {},
    limit: { memoryMiB, cpu }, status: 'Incomplete' };
  const store = new Store(source);
  const workdir = await mkdtemp(join(tmpdir(), 'manna-recovery-'));
  const name = 'manna-recovery-' + randomBytes(8).toString('hex');
  const passphrase = randomBytes(32).toString('base64url');
  try {
    const backup = new BackupManager(store);
    const sourceData = await measure(result, 'dailyCaptureAndVerify', async () => {
      await backup.init();
      assert.equal(backup.status.verified, true);
      const [snapshot] = await backup.list();
      return backup.snapshot(snapshot.id);
    });
    const digest = checksum(sourceData);
    const compressed = await measure(result, 'encryptedExport', async () => {
      const archive = JSON.stringify(await encryptBackup(sourceData, passphrase));
      await writeFile(join(workdir, 'archive.mannabackup'), archive, { mode: 0o600 });
      return Buffer.byteLength(archive);
    });
    result.archiveBytes = compressed;
    return await withDatabase(async target => {
      assert.notEqual(target, source);
      result.restore = await measure(result, 'constrainedRestore', async () => {
        let exit = 0;
        let output, reason;
        try {
          output = await docker('run', '--name', name, '--network', 'host', '--restart', 'no',
            '--memory', memory, '--memory-swap', memory, '--cpus', String(cpu),
            '--mount', 'type=bind,source=' + root + ',target=/app,readonly',
            '--mount', 'type=bind,source=' + workdir + ',target=/recovery,readonly',
            '--env', 'MANNA_RESTORE_CONFIRM=EMPTY_DATABASE', '--env', 'MANNA_RESTORE_DATABASE_URL=' + target,
            '--env', 'MANNA_BACKUP_PASSPHRASE=' + passphrase, '--workdir', '/app', 'node:26.15.0-bookworm-slim',
            'node', 'scripts/restore-backup.js', '/recovery/archive.mannabackup');
        } catch (error) {
          exit = error.code;
          reason = String(error.stderr || '').includes('Frasa sandi salah atau backup rusak')
            ? 'archive-rejected' : 'process-failed';
        }
        const state = JSON.parse((await docker('inspect', '--format', '{{json .State}}', name)).stdout);
        const config = JSON.parse((await docker('inspect', '--format', '{{json .HostConfig}}', name)).stdout);
        assert.equal(config.Memory, memoryMiB * 1024 * 1024);
        assert.equal(config.MemorySwap, config.Memory);
        assert.equal(config.NanoCpus, cpu * 1_000_000_000);
        return { exit, oom: state.OOMKilled, verifiedByCli: exit === 0 && JSON.parse(output.stdout).checksumVerified, reason };
      });
      if (!result.restore.verifiedByCli) return { ...result, status: 'Failed' };
      const restored = new Store(target);
      try {
        await measure(result, 'verifyAndRestart', async () => {
          const { rows: [row] } = await restored.pool.query("SELECT data FROM app_state WHERE id = 'main'");
          assert.equal(checksum(row.data), digest);
          await restored.init();
          await restored.initializeStartupOwner(() => assert.fail('The restored Owner already exists'));
          const current = await barcodeBackupState(restored);
          for (const section of ['posBarcodeRegistry', 'users', 'customers', 'depositLedger', 'cashReceipts', 'auditLogs']) {
            assert.equal(checksum(current[section] ?? null), checksum(sourceData[section] ?? null), section);
          }
          const finances = state => state.orders.map(row => [row.id, row.code, row.customerId, row.total, row.paidAmount]);
          assert.deepEqual(finances(current), finances(sourceData));
          assert.equal(new Set(current.orders.map(row => row.code)).size, current.orders.length);
          const inventory = state => state.inventory.map(row => [row.sku, row.quantity]);
          assert.deepEqual(inventory(current), inventory(sourceData));
          const { meta } = await restored.readRevisionSnapshot([]);
          assert.ok(meta.generation);
          assert.ok(Object.values(meta.counters).every(value => Number.isSafeInteger(value) && value >= 0));
        });
      } finally { await restored.pool.end(); }
      return { ...result, status: 'Success' };
    });
  } catch (error) {
    return { ...result, status: 'Failed', error: error.code || error.name };
  } finally {
    await store.pool.end();
    await docker('rm', '--force', name).catch(() => {});
    await rm(workdir, { recursive: true, force: true });
  }
});
await saveReport('backup-recovery', options, report);
if (report.status !== 'Success') process.exitCode = 1;
