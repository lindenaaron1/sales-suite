import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply } from 'fastify';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json', '.map': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
};

/** The pages load everything from this program itself, and no other page may show them in a frame. */
const PAGE_POLICY = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'", "frame-src 'self' blob:",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

const LICENCES = '/assets/licences.txt';
/** The licences of what is inside the server; the build puts the file beside it. */
const OWN_LICENCES = fileURLToPath(new URL('./licences.txt', import.meta.url));

const textOf = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');

/** The built pages. An address without a file of its own opens the page, which knows what to show there. */
export function serveWeb(app: FastifyInstance, folder: string): void {
  const root = resolve(folder);
  const page = join(root, 'index.html');

  async function fileAt(path: string): Promise<{ readonly path: string; readonly size: number } | null> {
    const full = resolve(root, `.${path}`);
    if (full !== root && !full.startsWith(root + sep)) return null;
    const found = await stat(full).catch(() => null);
    return found?.isFile() ? { path: full, size: found.size } : null;
  }

  const send = (reply: FastifyReply, { path, size }: { readonly path: string; readonly size: number }, forGood: boolean): FastifyReply => reply
    .header('Cache-Control', forGood ? 'public, max-age=31536000, immutable' : 'no-cache')
    .header('Content-Security-Policy', PAGE_POLICY).header('Content-Length', size).type(TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream').send(createReadStream(path));

  app.get(LICENCES, async (_request, reply) => {
    const parts = [await textOf(OWN_LICENCES), await textOf(join(root, ...LICENCES.split('/')))].filter((t) => t.trim() !== '');
    if (parts.length === 0) return reply.callNotFound();
    return reply.type(TYPES['.txt']!).header('Cache-Control', 'no-cache').send(parts.join('\n'));
  });

  app.get('/*', async (request, reply) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url, 'http://page').pathname);
    } catch {
      return reply.callNotFound();
    }
    if (path.includes('\0') || /^\/api(\/|$)/.test(path)) return reply.callNotFound();
    const file = path === '/' ? null : await fileAt(path);
    // Only the build's own files have their content in their names.
    if (file) return send(reply, file, /^\/assets\/.*-[\w-]{8,}\.\w+$/.test(path));
    // A page that asks for a script of an older version must not get this page instead.
    if (path.startsWith('/assets/')) return reply.callNotFound();
    const start = await stat(page).catch(() => null);
    if (!start) return reply.callNotFound();
    // The page is told that another website, or another program on this computer, chose it: then nothing on it may start by itself.
    if (/^(cross|same)-site$/i.test(String(request.headers['sec-fetch-site'] ?? ''))) {
      const told = (await textOf(page)).replace('<html', '<html data-opened-by="another-site"');
      return reply.header('Cache-Control', 'no-store').header('Content-Security-Policy', PAGE_POLICY).type(TYPES['.html']!).send(told);
    }
    return send(reply, { path: page, size: start.size }, false);
  });
}
