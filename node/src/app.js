import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { createFetchApp } from '../../shared/app.js';
import { sha256Hex } from '../../shared/utils.js';

const vendorAssetCache = new Map();

function sendStaticFile(req, res, filePath, contentType, options = {}) {
  const { immutable = false, extraHeaders = {} } = options;
  try {
    let entry;
    if (immutable && vendorAssetCache.has(filePath)) {
      entry = vendorAssetCache.get(filePath);
    } else {
      const raw = fs.readFileSync(filePath);
      const etag = `"${sha256Hex(raw).slice(0, 16)}"`;
      entry = {
        raw,
        gzipped: immutable ? zlib.gzipSync(raw, { level: 6 }) : null,
        etag,
      };
      if (immutable) {
        vendorAssetCache.set(filePath, entry);
      }
    }

    const cacheControl = immutable ? 'public, max-age=31536000, immutable' : 'no-cache';
    if (immutable && req.headers['if-none-match'] === entry.etag) {
      res.writeHead(304, {
        'Cache-Control': cacheControl,
        ETag: entry.etag,
        Vary: 'Accept-Encoding',
      });
      res.end();
      return;
    }

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const useGzip = immutable && entry.gzipped && /\bgzip\b/i.test(acceptEncoding);
    const body = useGzip ? entry.gzipped : entry.raw;
    const headers = {
      'Content-Type': contentType,
      'Content-Length': body.length,
      'Cache-Control': cacheControl,
      ETag: entry.etag,
      ...extraHeaders,
    };
    if (immutable) {
      headers.Vary = 'Accept-Encoding';
    }
    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
    }
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    const body = JSON.stringify({ ok: false, error: 'Static asset not found' });
    res.writeHead(404, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }
}

function toWebRequest(req) {
  const proto = req.socket?.encrypted ? 'https' : 'http';
  const host = req.headers.host || 'localhost';
  const url = `${proto}://${host}${req.url || '/'}`;

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, String(v));
    }
  }

  const method = req.method || 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const init = { method, headers };
  if (hasBody) {
    init.body = Readable.toWeb(req);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

async function writeWebResponse(res, webRes) {
  const bodyBuf = Buffer.from(await webRes.arrayBuffer());
  res.statusCode = webRes.status;

  for (const [k, v] of webRes.headers.entries()) {
    if (k.toLowerCase() === 'set-cookie') continue;
    res.setHeader(k, v);
  }

  if (typeof webRes.headers.getSetCookie === 'function') {
    const cookies = webRes.headers.getSetCookie();
    if (cookies.length > 0) {
      res.setHeader('Set-Cookie', cookies);
    }
  }

  res.setHeader('Content-Length', bodyBuf.length);
  res.end(bodyBuf);
}

export function createApp({ db, config }) {
  const publicDir = path.join(config.packageRoot, 'public');
  const fallbackShortcutPath = path.join(publicDir, 'assets', 'TingTing-Forward.shortcut');

  const fetchHandler = createFetchApp({
    db,
    config,
    runtime: 'node',
    isFallbackShortcutAvailable: () => fs.existsSync(fallbackShortcutPath),
  });

  return async function handleRequest(req, res) {
    const method = req.method || 'GET';
    const host = req.headers.host || 'localhost';
    const pathname = new URL(req.url || '/', `http://${host}`).pathname;

    // Serve Admin WebUI static assets with local ETag & gzip caching
    if (method === 'GET') {
      if (pathname === '/web' || pathname === '/web/' || pathname === '/web/index.html') {
        return sendStaticFile(req, res, path.join(publicDir, 'index.html'), 'text/html; charset=utf-8');
      }
      if (pathname === '/web/app.js') {
        return sendStaticFile(
          req,
          res,
          path.join(publicDir, 'app.js'),
          'application/javascript; charset=utf-8',
        );
      }
      if (pathname === '/web/vendor/daisyui.min.css') {
        return sendStaticFile(
          req,
          res,
          path.join(publicDir, 'vendor', 'daisyui.min.css'),
          'text/css; charset=utf-8',
          { immutable: true },
        );
      }
      if (pathname === '/web/vendor/tailwindcss.min.js') {
        return sendStaticFile(
          req,
          res,
          path.join(publicDir, 'vendor', 'tailwindcss.min.js'),
          'application/javascript; charset=utf-8',
          { immutable: true },
        );
      }
      if (pathname === '/web/assets/TingTing-Forward.shortcut') {
        return sendStaticFile(
          req,
          res,
          fallbackShortcutPath,
          'application/x-shortcut',
          {
            extraHeaders: {
              'Content-Disposition': 'attachment; filename="TingTing-Forward.shortcut"',
            },
          },
        );
      }
    }

    const webReq = toWebRequest(req);
    const webRes = await fetchHandler(webReq, { remoteIp: req.socket?.remoteAddress || null });
    await writeWebResponse(res, webRes);
  };
}
