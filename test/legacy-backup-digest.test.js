import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonical, updateStateDigest } from '../lib/canonical-json.js';

test('bounded V1 checksum preserves byte compatibility with existing state documents', () => {
  const orders = Array.from({length: 25096}, (_, i) => ({invoice: i, items: [{b: 'jasa', a: i/3}]}));
  for (const data of [{}, {orders, products: [], inventory: [], users: []},
    {'é': null, '𝄞': ['\ud800', '"\n', '🇮🇩'], nested: {b: false, a: [null, 0]}},
    {omit: undefined, fn() {}, a: [undefined, , NaN], b: [], z: true}]) {
    const original = createHash('sha256').update(canonical(data)).digest('hex');
    const hash = createHash('sha256');
    let largest = 0;
    const sink = {update(part) { largest = Math.max(largest, Buffer.byteLength(part)); hash.update(part); return this; }};
    updateStateDigest(sink, data);
    assert.equal(hash.digest('hex'), original);
    assert.ok(largest < 1024, 'no full order section is passed to the digest');
  }
});
