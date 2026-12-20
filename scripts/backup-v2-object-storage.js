import { tmpdir } from 'node:os';
import { createBackupV2ObjectStore } from '../lib/backup-v2-object-storage.js';
import { requireRehearsal } from '../lib/migration-data.js';
import { restoreV2 } from '../lib/split-recovery.js';
import { guardIsolated } from './performance/support.js';

const env = process.env;
const [command, archive, workDirectory = tmpdir()] = process.argv.slice(2);
const key = {
  id:env.MANNA_REHEARSAL_KEY_ID,
  secret:Buffer.from(env.MANNA_REHEARSAL_ARCHIVE_KEY || '', 'base64')
};
let store;
try {
  guardIsolated();
  if (env.MANNA_MIGRATION_REHEARSAL !== '1') throw new Error('Enable the isolated migration rehearsal.');
  if (!archive || !['publish','restore'].includes(command)) {
    throw new Error('Pass publish with a local archive directory, or restore with an archive ID and optional scratch path.');
  }
  const target = env.MANNA_REHEARSAL_DATABASE_URL;
  if (command === 'restore') requireRehearsal(target);
  store = createBackupV2ObjectStore({
    endpoint:env.MANNA_REHEARSAL_S3_ENDPOINT,
    bucket:env.MANNA_REHEARSAL_S3_BUCKET,
    accessKeyId:env.MANNA_REHEARSAL_S3_ACCESS_KEY_ID,
    secretAccessKey:env.MANNA_REHEARSAL_S3_SECRET_ACCESS_KEY,
    sessionToken:env.MANNA_REHEARSAL_S3_SESSION_TOKEN,
    region:env.MANNA_REHEARSAL_S3_REGION
  });
  if (command === 'publish') {
    console.log(JSON.stringify(await store.publish(archive,key)));
  } else {
    const result = await store.withArchive(archive,key,workDirectory,directory=>restoreV2(target,directory,key));
    const { archiveId, rows, logicalBytes, destinationVerified, previouslyRestored } = result;
    console.log(JSON.stringify({ archiveId, rows, logicalBytes, destinationVerified, previouslyRestored }));
  }
} catch (error) {
  const status = error.$metadata?.httpStatusCode;
  const hint = Number.isInteger(status) ? 'object storage HTTP '+status : 'check archive, key, isolation and destination configuration';
  console.error('Backup V2 operator stopped. '+hint+'.');
  process.exitCode = 1;
} finally {
  key.secret.fill(0);
  store?.close();
}
