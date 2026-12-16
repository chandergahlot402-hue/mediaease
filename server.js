// MediaEase – All-in-One Media Downloader
// Zero-dependency Node.js server (Node 18.17+).
//
//   GET  /                       web app
//   GET  /api/providers          supported platforms and whether each is set up
//   POST /api/resolve {url}      detect platform, validate, return media + formats
//   GET  /api/file/:token        stream a resolved file (attachment, or ?inline=1)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { MediaError, completeFormat, kindFromMime, buildFileName } from './src/util.js';
import { safeFetch, probeSize } from './src/net.js';
import { register, lookup } from './src/store.js';
import { providerFor, publicProviders } from './src/providers/index.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(ROOT, '.env'));
const PORT = Number(process.env.PORT) || 3000;

// ---------- tiny .env loader ----------
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

// ---------- helpers ----------
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, err) {
  if (err instanceof MediaError) {
    return sendJson(res, err.status, { error: { code: err.code, message: err.message } });
  }
  console.error(err);
  return sendJson(res, 500, { error: { code: 'SERVER', message: 'Something went wrong on our side. Please try again.' } });
}

function readBody(req, limit = 8 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new MediaError('INVALID_URL', 'Request too large.', 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Simple per-IP rate limit for /api/resolve (30 requests per minute).
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 30;
}
setInterval(() => { const now = Date.now(); for (const [ip, l] of hits) if (!l.some(t => now - t < 60_000)) hits.delete(ip); }, 60_000).unref();

/** Validate and normalise what the user pasted. */
export function parseInputUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new MediaError('INVALID_URL', 'Paste a link first.', 400);
  if (raw.length > 2048) throw new MediaError('INVALID_URL', 'That link is too long.', 400);
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new MediaError('INVALID_URL', 'That doesn’t look like a valid link. Copy the full address, starting with https://', 400);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new MediaError('INVALID_URL', 'Only http and https links are supported.', 400);
  }
  if (!u.hostname.includes('.')) {
    throw new MediaError('INVALID_URL', 'That doesn’t look like a valid web address.', 400);
  }
  return u;
}

// ---------- resolve ----------
async function resolveUrl(input) {
  const url = parseInputUrl(input);
  const provider = providerFor(url);
  const result = await provider.resolve(url);
  const headers = provider.requestHeaders?.() || {};

  const items = await Promise.all(result.items.map(async (item, index) => {
    const formats = item.formats.map(completeFormat);

    // Fill in missing sizes (best effort, in parallel, capped).
    await Promise.all(formats.slice(0, 8).map(async f => {
      if (!f.size) f.size = await probeSize(f.url, headers);
    }));

    // Highest resolution first; "Original" wins ties.
    formats.sort((a, b) => (b.height || 0) - (a.height || 0) || (a.label.startsWith('Original') ? -1 : 1));

    const kind = item.kind || kindFromMime(formats[0].mime) || 'image';
    const thumbToken = item.thumbnail ? register(item.thumbnail, { headers, inlineOnly: true }) : null;

    return {
      index,
      title: item.title || result.title,
      kind,
      duration: item.duration || null,
      thumbnail: thumbToken ? `/api/file/${thumbToken}?inline=1` : null,
      formats: formats.map(f => {
        const fileName = buildFileName(provider.id, item.title || result.title, formats.length > 1 ? f.label : '', f.ext);
        const token = register(f.url, { headers, fileName, mime: f.mime });
        return {
          label: f.label,
          ext: f.ext,
          mime: f.mime,
          width: f.width || null,
          height: f.height || null,
          size: f.size || null,
          fileName,
          download: `/api/file/${token}`,
          preview: `/api/file/${token}?inline=1`,
        };
      }),
    };
  }));

  return {
    sourceUrl: url.href,
    platform: { id: provider.id, name: provider.name },
    title: result.title,
    author: result.author || null,
    license: result.license || null,
    items,
  };
}

// ---------- file proxy ----------
async function streamFile(req, res, token, inline) {
  const entry = lookup(token);
  if (!entry) {
    throw new MediaError('EXPIRED', 'This download link has expired. Paste the original link again to get a fresh one.', 410);
  }
  const upstreamHeaders = { ...(entry.headers || {}) };
  if (req.headers.range) upstreamHeaders.Range = req.headers.range;

  const { res: up } = await safeFetch(entry.url, { headers: upstreamHeaders, timeout: 20000 });
  if (!up.ok && up.status !== 206) {
    up.body?.cancel().catch(() => {});
    throw new MediaError('NOT_FOUND', 'The source no longer provides this file.', 404);
  }

  const type = up.headers.get('content-type') || entry.mime || 'application/octet-stream';
  const headers = {
    'Content-Type': type,
    'Cache-Control': 'private, max-age=600',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': up.headers.get('accept-ranges') || 'none',
  };
  for (const h of ['content-length', 'content-range']) {
    const v = up.headers.get(h);
    if (v) headers[h.replace(/(^|-)\w/g, s => s.toUpperCase())] = v;
  }
  if (!inline && !entry.inlineOnly) {
    const name = entry.fileName || 'media';
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  } else {
    headers['Content-Disposition'] = 'inline';
    headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";
  }

  res.writeHead(up.status === 206 ? 206 : 200, headers);
  if (req.method === 'HEAD' || !up.body) { res.end(); return; }
  const body = Readable.fromWeb(up.body);
  body.on('error', () => res.destroy());
  res.on('close', () => body.destroy());
  body.pipe(res);
}

// ---------- static ----------
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
};

function serveStatic(req, res, pathname) {
  const hit = STATIC[pathname];
  if (!hit) return false;
  const file = path.join(ROOT, 'public', hit[0]);
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': hit[1],
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "connect-src 'self'",
    ].join('; '),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, pathname)) return;

    if (req.method === 'GET' && pathname === '/api/providers') {
      return sendJson(res, 200, { providers: publicProviders() });
    }

    if (req.method === 'POST' && pathname === '/api/resolve') {
      const ip = req.socket.remoteAddress || 'unknown';
      if (rateLimited(ip)) throw new MediaError('RATE_LIMITED', 'Too many requests. Please wait a minute and try again.', 429);
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) {
        if (e instanceof MediaError) throw e;
        throw new MediaError('INVALID_URL', 'Send JSON like {"url": "https://…"}.', 400);
      }
      return sendJson(res, 200, await resolveUrl(body?.url));
    }

    const fileMatch = pathname.match(/^\/api\/file\/([A-Za-z0-9_-]{10,64})$/);
    if ((req.method === 'GET' || req.method === 'HEAD') && fileMatch) {
      return await streamFile(req, res, fileMatch[1], searchParams.get('inline') === '1');
    }

    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
  } catch (err) {
    if (res.headersSent) { res.destroy(); return; }
    sendError(res, err);
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => {
    console.log(`MediaEase running at http://localhost:${PORT}`);
    for (const p of publicProviders()) console.log(`  ${p.configured ? '✓' : '·'} ${p.name}${p.configured ? '' : ` – ${p.setup}`}`);
  });
}

export { server, resolveUrl };
