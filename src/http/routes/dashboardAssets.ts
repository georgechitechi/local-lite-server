import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const distDir =
  [
    path.resolve(import.meta.dirname, 'dashboard/dist'),
    path.resolve(import.meta.dirname, '../../../dashboard/dist'),
    path.resolve(process.cwd(), 'dashboard/dist'),
  ].find((d) => fs.existsSync(path.join(d, 'index.html'))) ??
  path.resolve(import.meta.dirname, '../../../dashboard/dist');

interface CachedAsset {
  raw: Buffer;
  gzip: Buffer;
  etag: string;
  contentType: string;
  cacheControl: string;
  mtimeMs: number;
}

const assetCache = new Map<string, CachedAsset>();

async function loadAsset(filePath: string, clean: string): Promise<CachedAsset | null> {
  const st = await fsp.stat(filePath).catch(() => null);
  if (!st || !st.isFile()) return null;

  const cached = assetCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached;

  const raw = await fsp.readFile(filePath);
  const gzip = zlib.gzipSync(raw, { level: 6 });
  const etag = `"${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16)}"`;
  const ext = path.extname(filePath);
  const entry: CachedAsset = {
    raw,
    gzip,
    etag,
    contentType: MIME[ext] ?? 'application/octet-stream',
    cacheControl: clean.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
    mtimeMs: st.mtimeMs,
  };
  assetCache.set(filePath, entry);
  return entry;
}

function toResponse(asset: CachedAsset, request?: Request): Response {
  if (request && request.headers.get('if-none-match') === asset.etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: asset.etag,
        'Cache-Control': asset.cacheControl,
      },
    });
  }
  const acceptEnc = request?.headers.get('accept-encoding') ?? '';
  const useGzip = acceptEnc.includes('gzip') && asset.gzip.byteLength < asset.raw.byteLength;
  const headers: Record<string, string> = {
    'Content-Type': asset.contentType,
    'Cache-Control': asset.cacheControl,
    ETag: asset.etag,
    Vary: 'Accept-Encoding',
  };
  if (useGzip) headers['Content-Encoding'] = 'gzip';
  return new Response(new Uint8Array(useGzip ? asset.gzip : asset.raw), {
    status: 200,
    headers,
  });
}

/** Serves built dashboard SPA assets with in-memory cache, ETag, and gzip. */
export async function serveDashboardAsset(
  relPath: string,
  request?: Request,
): Promise<Response> {
  const clean = relPath.replace(/^\/+/, '') || 'index.html';
  const target = path.resolve(distDir, clean);
  if (target.startsWith(distDir)) {
    const asset = await loadAsset(target, clean);
    if (asset) return toResponse(asset, request);
  }
  const indexAsset = await loadAsset(path.join(distDir, 'index.html'), 'index.html');
  if (indexAsset) return toResponse(indexAsset, request);

  return new Response('Dashboard not built. Run: npm run build:dashboard', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
