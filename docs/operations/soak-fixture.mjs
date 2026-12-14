// Loaded exclusively by the 10-hour driver, outside the immutable application.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const target = pathToFileURL(resolve('scripts/performance/generate-fixtures.js')).href;
assert.equal(process.env.MANNA_PERF_ISOLATED, '1');
registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (url !== target) return mod;
    const source = Buffer.from(mod.source).toString();
    const mark = 'const indexes = active ? [1 + i % 4] :';
    assert.equal(source.split(mark).length, 2);
    // Build full line items before totals, tax and payments are derived.
    // 24 orders in each of the design and print stages, 84 unique lines each.
    return {...mod, source: source.replace(mark,
      'const indexes = active ? Array((i % 4 === 0 || i % 4 === 2) ? 84 : 1).fill(1 + i % 4) :')};
  }
});
