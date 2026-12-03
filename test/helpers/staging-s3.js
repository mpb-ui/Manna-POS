import { once } from 'node:events';
import { createServer } from 'node:http';

export async function stagingS3(t) {
  const objects = new Map();
  const calls = [];
  const faults = new Map();
  const bucket = 'manna-pos-staging';
  function reject(res, status, code) {
    res.writeHead(status, { 'Content-Type': 'application/xml' }).end(
      `<Error><Code>${code}</Code><Message>Upstream-only test diagnostic</Message></Error>`
    );
  }
  const server = createServer(async (req, res) => {
    const [name, ...segments] = new URL(req.url, 'http://127.0.0.1').pathname.slice(1).split('/');
    const key = segments.map(decodeURIComponent).join('/');
    const method = req.method;
    calls.push({ method, bucket: name, key });
    if (name !== bucket || !req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=qa-staging/')) {
      return reject(res, 403, 'AccessDenied');
    }
    const fault = faults.get(method);
    if (fault === 'timeout') return;
    if (fault) {
      req.resume();
      return reject(res, fault, fault === 403 ? 'AccessDenied' : 'InternalError');
    }
    if (method === 'PUT') {
      if (objects.has(key)) {
        req.resume();
        return reject(res, 412, 'PreconditionFailed');
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(key, {
        bytes: Buffer.concat(chunks), sha256: req.headers['x-amz-meta-sha256'], type: req.headers['content-type']
      });
      res.writeHead(200, { ETag: '"test-etag"' }).end();
    } else if (method === 'GET') {
      const object = objects.get(key);
      if (!object) return reject(res, 404, 'NoSuchKey');
      res.writeHead(200, {
        'Content-Type': object.type, 'Content-Length': object.bytes.length, 'x-amz-meta-sha256': object.sha256
      }).end(object.bytes);
    } else if (method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204).end();
    } else {
      reject(res, 405, 'MethodNotAllowed');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const env = {
    NODE_ENV: 'test', STORAGE_PROVIDER: 'r2', R2_STORAGE_ENABLED: 'true',
    R2_STORAGE_ENVIRONMENT: 'staging', R2_ACCOUNT_ID: 'a'.repeat(32),
    R2_ENDPOINT: `http://127.0.0.1:${server.address().port}`, R2_BUCKET_NAME: bucket,
    R2_ACCESS_KEY_ID: 'qa-staging', R2_SECRET_ACCESS_KEY: 'test-only-signing-key'
  };
  return { objects, calls, faults, env };
}
