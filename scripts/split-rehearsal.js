import { SplitMigration } from '../lib/split-migration.js';
import { backupV2, restoreV2 } from '../lib/split-recovery.js';

const [command, directory] = process.argv.slice(2);
const url = process.env.MANNA_REHEARSAL_DATABASE_URL;
const m = new SplitMigration(url);
const steps = {
  preflight: () => m.preflight(),
  status: () => m.status(),
  install: () => m.install({ offline: directory === 'offline' }),
  snapshot: () => m.snapshot(),
  backfill: () => m.backfill({
    records: Number(process.env.MANNA_REHEARSAL_BATCH_RECORDS ?? 256),
    bytes: Number(process.env.MANNA_REHEARSAL_BATCH_BYTES ?? 8 * 1024 * 1024)
  }),
  replay: () => m.replay(),
  fence: () => m.fence(),
  cutover: () => m.cutover(),
  reopen: () => m.reopen(),
  'rollback-no-writes': () => m.rollbackWithoutWrites(),
  'fence-recovery': () => m.fenceRecovery(),
  backup: () => backupV2(url,directory,key()),
  restore: () => restoreV2(url,directory,key())
};
function key() {
  if (!directory) throw new Error('Provide the local archive path.');
  return { id: process.env.MANNA_REHEARSAL_KEY_ID,
    secret: Buffer.from(process.env.MANNA_REHEARSAL_ARCHIVE_KEY || '', 'base64') };
}
try {
  if (!Object.hasOwn(steps,command)) throw new Error('Unknown rehearsal command.');
  const report = await steps[command]();
  if (command === 'backup') {
    console.log(JSON.stringify({ directory:report.directory, archiveBytes:report.archiveBytes,
      archiveId:report.manifest.archiveId, rows:report.manifest.rows, logicalBytes:report.manifest.logicalBytes }));
  } else console.log(JSON.stringify(report,null,2));
  if (report.blockers?.length) process.exitCode = 2;
} catch (error) {
  console.error(error.code ? 'Rehearsal stopped (' + error.code + '). Inspect the last committed checkpoint.' : error.message);
  process.exitCode = 1;
}
