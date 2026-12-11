import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { brotliDecompressSync, brotliCompressSync, gzipSync, gunzipSync, constants } from 'node:zlib';
import { args, root, saveReport } from './support.js';

const options = args();
const curl = promisify(execFile);
const publicRoot = join(root, 'public');
const types = { '.js': 'js', '.css': 'css', '.woff': 'font', '.woff2': 'font',
  '.png': 'image', '.svg': 'image', '.webp': 'image', '.jpeg': 'image', '.jpg': 'image', '.ico': 'image' };
const esbuild = process.env.PERF_ESBUILD ? await import(process.env.PERF_ESBUILD) : null;
const gzipSize = value => gzipSync(value, { level: 6 }).length;
const brSize = value => brotliCompressSync(value, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;

async function* paths(folder, prefix = '') {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) yield* paths(join(folder, entry.name), prefix + entry.name + '/');
    if (entry.isFile()) yield prefix + entry.name;
  }
}

const assets = [];
for await (const path of paths(publicRoot)) {
  const kind = types[extname(path)];
  if (!kind) continue;
  const content = await readFile(join(publicRoot, path));
  const code = esbuild && ['js', 'css'].includes(kind)
    ? Buffer.from((await esbuild.transform(content.toString(), { loader: kind, minify: true, legalComments: 'inline' })).code)
    : null;
  assets.push({ path, kind, rawBytes: content.length, gzipBytes: gzipSize(content), brotliBytes: brSize(content),
    minifiedBytes: code?.length, minifiedBrotliBytes: code && brSize(code) });
}

const index = await readFile(join(publicRoot, 'index.html'), 'utf8');
const styles = [...new Set([...index.matchAll(/href="\/([^"#?]+\.css)"/g)].map(match => match[1]))];
const scriptRoots = [...new Set([...index.matchAll(/src="\/([^"#?]+\.js)"/g)].map(match => match[1]))].filter(path => !path.startsWith('vendor/'));
const visited = new Set();
const edges = [];
async function visit(path) {
  if (visited.has(path)) return;
  visited.add(path);
  const source = await readFile(join(publicRoot, path), 'utf8');
  for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\sfrom\s*)?["'](\.\.?\/[^"']+\.js)["']/g)) {
    const child = new URL(match[1], 'https://local.invalid/' + path).pathname.slice(1);
    edges.push([path, child]);
    await visit(child);
  }
}
for (const path of scriptRoots) await visit(path);
const dynamicImports = [];
for (const row of assets.filter(row => row.kind === 'js')) {
  const source = await readFile(join(publicRoot, row.path), 'utf8');
  for (const match of source.matchAll(/\bimport\(\s*["']([^"']+)["']/g)) dynamicImports.push([row.path, match[1]]);
}
const fontFaces = [];
for (const path of styles) {
  const css = await readFile(join(publicRoot, path), 'utf8');
  for (const face of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
    fontFaces.push({ stylesheet: path, family: /font-family:\s*([^;]+)/.exec(face[1])?.[1],
      weight: /font-weight:\s*([^;]+)/.exec(face[1])?.[1],
      display: /font-display:\s*([^;]+)/.exec(face[1])?.[1],
      source: /url\(["']?([^"')]+)/.exec(face[1])?.[1] });
  }
}
const totals = {};
for (const [label, group] of [
  ...Object.values(types).filter((value, index, all) => all.indexOf(value) === index)
    .map(kind => [kind, assets.filter(row => row.kind === kind)]),
  ['staticModuleGraph', assets.filter(row => visited.has(row.path))],
  ['indexStyles', assets.filter(row => styles.includes(row.path))]
]) {
  const total = key => group.reduce((sum, row) => sum + (row[key] || 0), 0);
  totals[label] = { files: group.length, rawBytes: total('rawBytes'), gzipBytes: total('gzipBytes'),
    brotliBytes: total('brotliBytes'),
    ...(esbuild && group.every(row => row.minifiedBytes != null)
      ? { minifiedBytes: total('minifiedBytes'), minifiedBrotliBytes: total('minifiedBrotliBytes') } : {}) };
}

let production;
if (options.production === 'yes') {
  const origin = 'https://manna-pos.onrender.com';
  const dir = await mkdtemp(join(tmpdir(), 'manna-static-'));
  try {
    const bodyPath = join(dir, 'response');
    const safeHeaders = ['cache-control', 'etag', 'last-modified', 'content-encoding', 'content-length', 'content-type', 'vary', 'age'];
    const staticGet = async (path, encoding, conditional = []) => {
      const request = await curl('curl', [
        '--silent', '--show-error', '--max-time', '25', '--max-filesize', '3000000',
        '-H', 'Accept-Encoding: ' + encoding, ...conditional,
        '-D', '-', '-o', bodyPath, '-w', '\n%{http_code} %{http_version} %{size_download} %{time_starttransfer}',
        origin + path
      ]);
      const lines = request.stdout.trimEnd().split(/\r?\n/);
      const [status, protocol, bytes, ttfb] = lines.pop().split(' ');
      const headers = {};
      for (const line of lines) {
        const split = line.indexOf(':');
        const key = line.slice(0, split).toLowerCase();
        if (safeHeaders.includes(key)) headers[key] = line.slice(split + 1).trim();
      }
      return { path, encoding, status: +status, protocol, bytes: +bytes, ttfbMs: +ttfb * 1000, headers };
    };
    const page = await staticGet('/', 'br, gzip');
    const body = await readFile(bodyPath);
    const encoding = page.headers['content-encoding'];
    const html = (encoding === 'br' ? brotliDecompressSync(body) : encoding === 'gzip' ? gunzipSync(body) : body).toString();
    const version = /name="manna-app-version"\s+content="([\w.-]+)"/.exec(html)?.[1];
    const query = version ? '?v=' + version : '';
    const app = await staticGet('/app.js' + query, 'br, gzip');
    const identity = await staticGet('/app.js' + query, 'identity');
    const gzip = await staticGet('/app.js' + query, 'gzip');
    const tag = app.headers.etag;
    const conditional = tag ? await staticGet('/app.js' + query, 'br, gzip', ['-H', 'If-None-Match: ' + tag]) : null;
    const style = await staticGet('/styles.css' + query, 'br, gzip');
    const font = assets.find(row => row.kind === 'font' && /inter/i.test(row.path));
    const fontSample = font ? await staticGet('/' + font.path, 'br, gzip') : null;
    production = { version, samples: [page, app, identity, gzip, conditional, style, fontSample].filter(Boolean) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
await saveReport('assets', options, { totals, graph: { entrypoints: scriptRoots, staticModules: [...visited].sort(),
  staticEdges: edges, dynamicImports, styles, fontFaces }, production,
  largestFiles: [...assets].sort((a, b) => b.rawBytes - a.rawBytes).slice(0, 25) });
