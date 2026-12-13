import pg from 'pg';
import { splitDatabaseTarget } from '../../lib/split-storage.js';

splitDatabaseTarget(process.env.DATABASE_URL, process.env);
const fault = process.env.MANNA_TEST_COMMIT_FAULT;
if (process.env.MANNA_STORAGE_MODE !== 'split' || !['before', 'after', 'ack'].includes(fault)) {
  throw new Error('Commit injection requires a synthetic split worker.');
}

const query = pg.Client.prototype.query;
const payment = new WeakSet();
pg.Client.prototype.query = function (statement, values, ...rest) {
  if (typeof statement === 'string' && statement.includes('INSERT INTO manna_runtime_records') && values?.[0] === 'cashReceipts') {
    payment.add(this);
  }
  if (statement !== 'COMMIT' || !payment.delete(this)) return query.call(this, ...arguments);
  if (fault === 'before') process.kill(process.pid, 'SIGKILL');
  return query.call(this, statement, values, ...rest).then(result => {
    if (fault === 'after') process.kill(process.pid, 'SIGKILL');
    if (fault === 'ack') throw Object.assign(new Error('Synthetic COMMIT response loss'), { code: 'DB_CONNECTION_LOST' });
    return result;
  });
};

