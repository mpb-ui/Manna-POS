import express from 'express';

// Constrain the existing POS app to loopback when the physical smoke kit
// starts it. The production server and Helper launcher never load this file.
if (process.env.NODE_ENV !== 'test' || process.env.DATABASE_URL) {
  throw new Error('Native print smoke requires an isolated in-memory POS');
}
const listen = express.application.listen;
express.application.listen = function (port, _host, callback) {
  return listen.call(this, port, '127.0.0.1', callback);
};
