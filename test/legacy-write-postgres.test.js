import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { databaseConfig } from '../lib/database-config.js';
import { writeOperationalChanges } from '../lib/data-revisions.js';

test('legacy checkout and payment preserve history, receipts, audit cap and atomic revisions',
  {skip: !process.env.TEST_SECURITY_DATABASE_URL}, async () => {
    const db = new pg.Client(databaseConfig(process.env.TEST_SECURITY_DATABASE_URL));
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`CREATE TEMP TABLE app_state (id text, data jsonb, updated_at timestamptz);
        CREATE TEMP TABLE app_data_revisions (id text, counters jsonb, principals jsonb, promotion_boundaries jsonb);
        INSERT INTO app_data_revisions VALUES ('main','{}','{}','[]')`);
      const initial = {orders:[{id:'old'}], auditLogs:Array.from({length:2000},(_,i)=>i),
        cashReceipts:[1], stockMovements:[1], depositLedger:[{amount:42}]};
      await db.query("INSERT INTO app_state VALUES ('main',$1,now())",[initial]);
      const read = async () => (await db.query('SELECT data,counters FROM app_state CROSS JOIN app_data_revisions')).rows[0];
      await writeOperationalChanges(db,new Map(),{nextOrderNumber:3},{orders:[{id:'new'}],auditLogs:['checkout']});
      const paid = {id:'new',paidAmount:25};
      await writeOperationalChanges(db,new Map(),{},{cashReceipts:[2],stockMovements:[2]}, {position:0,order:paid});
      const {data,counters}=await read();
      assert.deepEqual(data,{...initial,nextOrderNumber:3,orders:[paid,...initial.orders],
        auditLogs:['checkout',...initial.auditLogs.slice(0,1999)],cashReceipts:[1,2],stockMovements:[2,1]});
      assert.equal(counters.orders,2);
      assert.equal(counters.inventory,1);
      await db.query('ROLLBACK');
    } finally { await db.end(); }
  });
