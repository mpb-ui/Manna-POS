// Disposable synthetic Render drill only. No incoming route runs SQL.
import pg from 'pg';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {setTimeout as sleep} from 'node:timers/promises';
import {databaseConfig} from '../../../lib/database-config.js';

const url = new URL(process.env.DR_DB);
const source = 'dpg-dcffmp5g1s2s73aen8cg-a';
const writing = process.env.MODE === 'seed';
assert.equal(process.env.RENDER,'true');
assert.equal(url.pathname,'/manna136drill');
assert.equal(url.hostname,process.env.DR_HOST);
assert.equal(writing,url.hostname === source);
assert.match(url.hostname,/^dpg-[a-z0-9]+-a$/);
assert.ok(writing || process.env.MODE === 'verify');
const client = new pg.Client(databaseConfig(url.href));
const row = async sql => (await client.query(sql)).rows[0];
try {
  const probe = new pg.Client(databaseConfig(url.href,{verifyPeer:true}));
  try {
    await probe.connect();
    console.log('DR136 strict peer verified', probe.connection.stream.authorized);
  } catch (e) { console.log('DR136 strict peer unavailable',e.code); }
  finally { await probe.end(); }
  // Synthetic markers use the existing legacy private network transport.
  // Never grant a managed release role or transfer authority in this drill.
  await client.connect();
  const info = await row(`SELECT current_database() AS db, version AS tls,
    rolcreaterole, rolsuper FROM pg_stat_ssl, pg_roles
    WHERE pid=pg_backend_pid() AND ssl AND rolname=current_user`);
  assert.equal(info.db,'manna136drill');
  assert.ok(['TLSv1.2','TLSv1.3'].includes(info.tls));
  console.log('DR136 transport',JSON.stringify(info));
  if (writing && !(await row("SELECT to_regclass('public.dr136_orders') AS present")).present) {
    assert.equal((await row("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).n,0);
    await client.query(`BEGIN;
      CREATE TABLE dr136_orders (id int PRIMARY KEY,total int NOT NULL);
      CREATE TABLE dr136_receipts (id int PRIMARY KEY REFERENCES dr136_orders(id),amount int NOT NULL);
      CREATE TABLE dr136_stock (id int PRIMARY KEY REFERENCES dr136_orders(id),delta int NOT NULL);
      INSERT INTO dr136_orders VALUES(1,1000);
      INSERT INTO dr136_receipts VALUES(1,1000);
      INSERT INTO dr136_stock VALUES(1,-1);
      COMMIT`);
    console.log('DR136 first ACK',JSON.stringify(await row('SELECT clock_timestamp() AS at')));
    await client.query('BEGIN; INSERT INTO dr136_orders VALUES(2,2300); INSERT INTO dr136_receipts VALUES(2,2300); INSERT INTO dr136_stock VALUES(2,-2); COMMIT');
    console.log('DR136 second ACK',JSON.stringify(await row('SELECT clock_timestamp() AS at')));
    await sleep(5000);
    console.log('DR136 recovery point',JSON.stringify(await row('SELECT clock_timestamp() AS at')));
    await sleep(65000);
    await client.query('BEGIN; INSERT INTO dr136_orders VALUES(3,900); INSERT INTO dr136_receipts VALUES(3,900); INSERT INTO dr136_stock VALUES(3,-1); COMMIT');
    console.log('DR136 sentinel ACK',JSON.stringify(await row('SELECT clock_timestamp() AS at')));
  }
  await client.query('BEGIN READ ONLY');
  const result = await row(`SELECT
    (SELECT json_agg(o ORDER BY id) FROM dr136_orders o) AS orders,
    (SELECT json_agg(r ORDER BY id) FROM dr136_receipts r) AS receipts,
    (SELECT json_agg(s ORDER BY id) FROM dr136_stock s) AS stock`);
  await client.query('COMMIT');
  const amounts=writing?[1000,2300,900]:[1000,2300];
  assert.deepEqual(result.orders,amounts.map((total,i)=>({id:i+1,total})));
  assert.deepEqual(result.receipts,amounts.map((amount,i)=>({id:i+1,amount})));
  assert.deepEqual(result.stock,amounts.map((_,i)=>({id:i+1,delta:[-1,-2,-1][i]})));
  console.log('DR136 verified',JSON.stringify({count:amounts.length,mode:process.env.MODE,utc:new Date()}));
} catch (e) {
  console.error('DR136 incomplete',e.code || e.name);
  process.exitCode=1;
} finally { await client.end(); }
if (!process.exitCode) createServer((_,res)=>res.writeHead(204).end()).listen(process.env.PORT);
