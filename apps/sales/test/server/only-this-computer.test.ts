import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { serveWeb } from '../../src/server/http/web.js';
import { settingsFrom } from '../../src/server/settings.js';

it('the server listens only on this computer unless it is told otherwise', () => {
  const env = { DATABASE_URL: 'postgres://user:password@127.0.0.1:5432/test' };
  expect(settingsFrom(env)).toMatchObject({ host: '127.0.0.1', port: 4620 });
  expect(settingsFrom({ ...env, HOST: ' ' }).host).toBe('127.0.0.1');
  expect(settingsFrom({ ...env, HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
});

it('a page may load nothing from another place and send nothing there', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'sales-suite-test-page-'));
  const app = Fastify();
  try {
    await writeFile(join(folder, 'index.html'), '<title>The page</title>');
    serveWeb(app, folder);
    const { headers } = await app.inject({ method: 'GET', url: '/' });
    const rules = new Map(String(headers['content-security-policy']).split('; ').map((rule) => { const [name, ...from] = rule.split(' '); return [name, from] as const; }));
    for (const name of ['default-src', 'script-src', 'connect-src', 'form-action']) expect(rules.get(name), name).toEqual(["'self'"]);
    const own = new Set(["'self'", "'none'", "'unsafe-inline'", 'data:', 'blob:']);
    for (const [name, from] of rules) expect(from.filter((f) => !own.has(f)), name).toEqual([]);
  } finally {
    await app.close();
    await rm(folder, { recursive: true });
  }
});
