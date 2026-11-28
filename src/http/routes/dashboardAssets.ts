import fs from 'node:fs';
import path from 'node:path';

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

/** Serves built dashboard SPA assets or falls back to `index.html`. */
export async function serveDashboardAsset(relPath: string): Promise<Response> {
  const clean = relPath.replace(/^\/+/, '') || 'index.html';
  const target = path.resolve(distDir, clean);
  if (
    target.startsWith(distDir) &&
    fs.existsSync(target) &&
    fs.statSync(target).isFile()
  ) {
    const ext = path.extname(target);
    return new Response(fs.readFileSync(target), {
      status: 200,
      headers: {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
      },
    });
  }
  const indexFile = path.join(distDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    return new Response(fs.readFileSync(indexFile), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  return new Response('Dashboard not built. Run: npm run build:dashboard', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
