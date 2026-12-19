// Only the separate, disposable Render recovery target. No incoming request runs SQL.
import assert from 'node:assert/strict';
import pg from 'pg';
import {createServer} from 'node:http';
import {databaseConfig} from '../../../lib/database-config.js';
const host='dpg-dcfjqtdg1s2s73arjvfg-a';
const name='manna136drill_4xkb';
const url=new URL(process.env.DR_DB);
if(process.env.RENDER_SERVICE_ID!=='srv-dcffngo473hc73ah8f70'||process.env.MODE!=='verify'||
   url.hostname!==host||url.pathname!=='/'+name||url.search||url.hash)throw Error('Unexpected PITR target');
if(process.env.DR_EXTERNAL==='verified-render-host')url.hostname=host+'.oregon-postgres.render.com';
const config=databaseConfig(url.href,{verifyPeer:true});
assert.equal(config.ssl.rejectUnauthorized,true);
const client=new pg.Client({...config,options:'-c default_transaction_read_only=on -c statement_timeout=3000'});
let stage='certificate';
try {
  await client.connect();
  assert.equal(client.connection.stream.authorized,true);
  stage='identity';
  await client.query('BEGIN READ ONLY');
  const {rows:[info]}=await client.query("SELECT current_database() AS name,current_setting('transaction_read_only') AS ro,version AS tls FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl");
  assert.equal(info.name,name);assert.equal(info.ro,'on');assert.match(info.tls,/^TLSv1\.[23]$/);
  stage='reconcile';
  const {rows:[proof]}=await client.query(`SELECT
  (SELECT json_agg(o ORDER BY id) FROM dr136_orders o) AS orders,
  (SELECT json_agg(r ORDER BY id) FROM dr136_receipts r) AS receipts,
  (SELECT json_agg(s ORDER BY id) FROM dr136_stock s) AS stock`);
  assert.deepEqual(proof.orders,[{id:1,total:1000},{id:2,total:2300}]);
  assert.deepEqual(proof.receipts,[{id:1,amount:1000},{id:2,amount:2300}]);
  assert.deepEqual(proof.stock,[{id:1,delta:-1},{id:2,delta:-2}]);
  await client.query('ROLLBACK');
  console.log('DR136 PASS',JSON.stringify({verifiedAt:new Date(),tls:info.tls,peer:true,groups:2,sentinel:false}));
} catch(e) {
  console.error('DR136 BLOCKED',stage,e.code||e.name);
} finally { await client.end(); }
// Liveness alone is never a validation pass.
createServer((_,res)=>res.writeHead(204).end()).listen(process.env.PORT);
