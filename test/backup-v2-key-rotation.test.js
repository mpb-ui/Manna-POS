import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {encodeHeader,readArchive,sha256,writeArchive} from '../lib/backup-v2-archive.js';

test('Backup V2 restores a retained old key after rotation and rejects missing or wrong keys', async()=>{
  const directory=await mkdtemp(join(tmpdir(),'manna-v2-key-'));
  const previous={id:'synthetic-previous',secret:randomBytes(32)};
  const current={id:'synthetic-current',secret:randomBytes(32)};
  const bytes=Buffer.from('{"synthetic":true}');
  const record={domain:'orders',key:'synthetic',position:'0',bytes:bytes.length,digest:sha256(bytes)};
  const archive=(key)=>writeArchive(directory,key,{reconciliationDigest:sha256(bytes)},async(send)=>{
    await send(record,[bytes]);
    return {rows:1,logicalBytes:bytes.length,contentDigest:sha256(encodeHeader(record))};
  });
  const read=(where,key)=>readArchive(where,key,async(row,content)=>{
    assert.deepEqual(row,record);
    const chunks=[];
    for await(const chunk of content)chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks),bytes);
  });
  try{
    const oldArchive=await archive(previous);
    const newArchive=await archive(current);
    await assert.rejects(()=>read(oldArchive.directory,current),/manifest envelope/);
    await assert.rejects(()=>read(oldArchive.directory,undefined),/manifest envelope/);
    await assert.rejects(()=>read(oldArchive.directory,{id:previous.id,secret:current.secret}),/authentication failed/);
    assert.equal((await read(newArchive.directory,current)).keyId,current.id);
    assert.equal((await read(oldArchive.directory,previous)).keyId,previous.id);
  }finally{
    previous.secret.fill(0);
    current.secret.fill(0);
    await rm(directory,{recursive:true,force:true});
  }
});
