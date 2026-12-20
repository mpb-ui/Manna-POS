import { captureSplitBackup, readSplitBackup, retainSplitBackups, splitExportState } from './split-backups.js';
import { canonical, updateStateDigest } from './canonical-json.js';
import { jsonbSections } from './jsonb-sections.js';
import crypto from 'node:crypto';
import {promisify} from 'node:util';
import {gzipSync,gunzipSync} from 'node:zlib';
import {securityError} from './security.js';
import {barcodeBackupSelect, barcodeBackupState} from './pos-barcode-store.js';

const derive=promisify(crypto.scrypt);
const requiredSections = ['orders', 'users', 'products', 'inventory'];
const summarySections = [...requiredSections, 'customers', 'cashReceipts', 'depositLedger'];
const invalidSnapshot = () => new Error('Backup tidak lengkap atau checksum tidak sesuai');
export { canonical };
export const checksum=data=>updateStateDigest(crypto.createHash('sha256'), data).digest('hex');
export function verifySnapshot(data,digest){
  if(!data||typeof data!=='object'||!requiredSections.every(k=>Array.isArray(data[k]))||checksum(data)!==digest)throw invalidSnapshot();
  return Object.fromEntries(summarySections.map(k=>[k,(data[k]||[]).length]));
}
export async function encryptBackup(data,passphrase){
  if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>200)throw securityError(409,'Gunakan frasa sandi backup 12–200 karakter');
  const digest=checksum(data);verifySnapshot(data,digest);
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12),key=await derive(passphrase,salt,32,{N:32768,maxmem:64*1024*1024});
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('manna-pos-backup:v1'));
  const encrypted=Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify({schema:1,createdAt:new Date().toISOString(),digest,data})))),cipher.final()]);
  return {format:'manna-pos-encrypted-backup',version:1,kdf:'scrypt-32768',cipher:'aes-256-gcm',salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),content:encrypted.toString('base64')};
}
export async function decryptBackup(archive,passphrase){
  if(typeof passphrase!=='string'||passphrase.length>200||archive?.format!=='manna-pos-encrypted-backup'||archive.version!==1||archive.kdf!=='scrypt-32768'||archive.cipher!=='aes-256-gcm'||typeof archive.content!=='string'||archive.content.length>80*1024*1024)throw new Error('Format backup tidak didukung');
  const salt=Buffer.from(archive.salt||'','base64'),iv=Buffer.from(archive.iv||'','base64'),tag=Buffer.from(archive.tag||'','base64');if(salt.length!==16||iv.length!==12||tag.length!==16)throw new Error('Backup rusak');
  const key=await derive(passphrase,salt,32,{N:32768,maxmem:64*1024*1024}),decipher=crypto.createDecipheriv('aes-256-gcm',key,iv);decipher.setAAD(Buffer.from('manna-pos-backup:v1'));decipher.setAuthTag(tag);
  let document;try{document=JSON.parse(gunzipSync(Buffer.concat([decipher.update(Buffer.from(archive.content,'base64')),decipher.final()]),{maxOutputLength:100*1024*1024}));}catch{throw new Error('Frasa sandi salah atau backup rusak');}
  if(document.schema!==1)throw new Error('Versi backup tidak didukung');return {...document,summary:verifySnapshot(document.data,document.digest)};
}
async function digestDailySnapshot(client, id) {
  const { rows: [header] } = await client.query(`
    SELECT digest, created_at, ARRAY(SELECT jsonb_object_keys(data)) AS keys
    FROM pos_daily_backups WHERE id = $1
  `, [id]);
  if (!header || !requiredSections.every(key => header.keys.includes(key))) throw invalidSnapshot();

  // Use JavaScript key ordering and canonical() for each value so older versions
  // can verify and restore this snapshot. PostgreSQL emits array members one at a time.
  const hash = crypto.createHash('sha256');
  const summary = Object.fromEntries(summarySections.map(key => [key, 0]));
  let previousKey, previousArray;
  hash.update('{');
  for await (const { key, kind, position, value } of jsonbSections(client, 'dailyBackup', id, header.keys.sort())) {
    const array = kind === 'array';
    if (key !== previousKey) {
      if (previousArray) hash.update(']');
      if (previousKey !== undefined) hash.update(',');
      if (!array && requiredSections.includes(key)) throw invalidSnapshot();
      hash.update(JSON.stringify(key)).update(array ? ':[' : ':');
      previousKey = key;
      previousArray = array;
    }
    if (array) {
      if (position === null) continue;
      if (Number(position) > 1) hash.update(',');
      hash.update(canonical(value));
      if (Object.hasOwn(summary, key)) summary[key]++;
    } else {
      hash.update(canonical(value));
      if (Object.hasOwn(summary, key)) summary[key] = (value || []).length;
    }
  }
  if (previousArray) hash.update(']');
  const digest = hash.update('}').digest('hex');
  return { header, digest, summary };
}

async function capturePostgresBackup(pool, id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Copy both tables in one snapshot. The empty digest is invisible outside the
    // transaction, and is replaced only after the stored image has been checked.
    const inserted = await client.query(`
      INSERT INTO pos_daily_backups(id, data, digest)
      SELECT $1, snapshot.data, '' FROM (${barcodeBackupSelect}) AS snapshot
      WHERE NOT EXISTS (SELECT 1 FROM pos_daily_backups WHERE id = $1)
      ON CONFLICT DO NOTHING
    `, [id]);
    const { header, digest, summary } = await digestDailySnapshot(client, id);
    if (inserted.rowCount) await client.query('UPDATE pos_daily_backups SET digest = $2 WHERE id = $1', [id, digest]);
    else if (header.digest !== digest) throw invalidSnapshot();
    await client.query('COMMIT');
    return { lastBackupAt: header.created_at, summary };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class BackupManager {
  constructor(store,{clock=Date.now}={}){this.store=store;this.clock=clock;this.rows=[];this.status={available:false};}
  async init(){if(this.store.pool && !this.store.split)await this.store.pool.query('CREATE TABLE IF NOT EXISTS pos_daily_backups(id TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), data JSONB NOT NULL, digest TEXT NOT NULL)');await this.capture();}
  async capture(){
    const id='daily:'+new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Makassar'}).format(new Date(this.clock()));
    try{
      if (this.store.split) {
        const snapshot = await captureSplitBackup(this.store.pool, id);
        const retained = await retainSplitBackups(this.store.pool);
        this.status = { available: true, verified: true, ...snapshot, ...retained, retentionDays: 30, storage: 'postgres' };
      } else if(this.store.pool){
        const snapshot = await capturePostgresBackup(this.store.pool, id);
        this.status = { available: true, verified: true, ...snapshot, retentionDays: 30, storage: 'postgres' };
        // Prune only daily snapshots after verifying today's copy. Migration backups remain intact.
        await this.store.pool.query("DELETE FROM pos_daily_backups WHERE created_at < NOW() - INTERVAL '30 days'");
        const sizes=(await this.store.pool.query('SELECT id,pg_column_size(data) AS bytes FROM pos_daily_backups ORDER BY created_at DESC')).rows;
        let used=0,kept=0;for(const item of sizes){const bytes=Number(item.bytes);if(kept&&used+bytes>128*1024*1024){await this.store.pool.query('DELETE FROM pos_daily_backups WHERE id=$1',[item.id]);continue;}used+=bytes;kept++;}
        this.status.bytes=used;this.status.snapshotCount=kept;this.status.maxBytes=128*1024*1024;
      }else{let row=this.rows.find(r=>r.id===id);if(!row){const data=structuredClone(this.store.memory);row={id,data,digest:checksum(data),createdAt:new Date(this.clock()).toISOString()};this.rows.unshift(row);this.rows=this.rows.slice(0,30);}this.status={available:true,verified:true,lastBackupAt:row.createdAt,summary:verifySnapshot(row.data,row.digest),retentionDays:30,storage:'memory-development'};}
      return this.status;
    }catch(error){this.status={...this.status,verified:false,error:'Backup harian gagal diverifikasi'};throw error;}
  }
  async list(){return this.store.pool?(await this.store.pool.query('SELECT id,created_at FROM ' + (this.store.split ? 'manna_runtime_backups' : 'pos_daily_backups') + ' ORDER BY created_at DESC LIMIT 30')).rows.map(r=>({id:r.id,createdAt:r.created_at})):this.rows.map(r=>({id:r.id,createdAt:r.createdAt}));}
  async snapshot(id){if(typeof id!=='string'||!/^daily:\d{4}-\d{2}-\d{2}$/.test(id))throw securityError(409,'Pilih snapshot yang valid');if(this.store.split)return readSplitBackup(this.store.pool,id);const row=this.store.pool?(await this.store.pool.query('SELECT data,digest FROM pos_daily_backups WHERE id=$1',[id])).rows[0]:this.rows.find(r=>r.id===id);if(!row)throw securityError(404,'Snapshot tidak ditemukan');verifySnapshot(row.data,row.digest);return row.data;}
  start(){
    const run=async()=>{if(!this.store.release || await this.store.canRunBackgroundJobs())await this.capture();};
    this.timer=setInterval(()=>run().catch(()=>console.error('Daily backup failed; Owner overview shows the failure')),60*60*1000);
    this.timer.unref();
  }
  stop(){clearInterval(this.timer);}
}
export function registerBackupRoutes(app,{store,security,backups}){
  const route=(path,handler)=>app.post(path,async(req,res,next)=>{try{security.requireOwner(req);await handler(req,res);}catch(error){if(error.retryAfter)res.set('Retry-After',String(error.retryAfter));next(error);}});
  app.get('/api/security/backups',async(req,res,next)=>{try{security.requireOwner(req);res.json({...backups.status,snapshots:await backups.list()});}catch(error){next(error);}});
  route('/api/security/backups/check',async(req,res)=>{res.json(await backups.capture());});
  route('/api/security/backups/export',async(req,res)=>{
    await security.reauthenticate(req,req.body.pin);
    const data=req.body.snapshotId?await backups.snapshot(req.body.snapshotId):await (store.split ? splitExportState(store) : barcodeBackupState(store));
    const archive=await encryptBackup(data,req.body.passphrase);
    // Test the export itself, not only the unencrypted source snapshot.
    const restored=await decryptBackup(archive,req.body.passphrase);verifySnapshot(restored.data,checksum(data));
    await security.database.event('BACKUP_EXPORT',{userId:req.user.id,userName:req.user.name,summary:restored.summary});
    res.set('Content-Disposition',`attachment; filename="manna-pos-backup-${new Date().toISOString().slice(0,10)}.mannabackup"`).json(archive);
  });
}
