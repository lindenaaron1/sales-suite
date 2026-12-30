import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveWeb } from '../../src/server/http/web.js';

describe('the pages', () => {
  let folder: string;
  let app: FastifyInstance;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'sales-suite-test-web-'));
    await mkdir(join(folder, 'web', 'assets'), { recursive: true });
    await mkdir(join(folder, 'web-private'));
    for (const [name, text] of [['web/index.html', '<html lang="en"><title>The page</title>'], ['web/assets/index-abcdefgh.js', 'run()'], ['web/logo.svg', '<svg/>'], ['secret.txt', 'secret'], ['web-private/secret.txt', 'secret']] as const) await writeFile(join(folder, name), text);
    app = Fastify();
    serveWeb(app, join(folder, 'web'));
    await app.ready();
  });
  afterAll(async () => { await app.close(); await rm(folder, { recursive: true }); });
  const get = async (url: string) => { const { statusCode, body, headers } = await app.inject({ method: 'GET', url }); return { status: statusCode, body, headers }; };

  it('come with their kinds, and only the files that carry their content in their names are kept for good', async () => {
    expect(await get('/')).toMatchObject({ status: 200, body: '<html lang="en"><title>The page</title>', headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': expect.stringContaining("script-src 'self'") } });
    expect(await get('/assets/index-abcdefgh.js')).toMatchObject({ status: 200, body: 'run()', headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': expect.stringContaining('immutable') } });
    expect(await get('/logo.svg')).toMatchObject({ status: 200, headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-cache' } });
    expect((await get('/app/Sales/Lead')).body).toBe('<html lang="en"><title>The page</title>');
  });

  it('know when a link of another website opened them', async () => {
    const from = async (site: string) => { const { body, headers } = await app.inject({ method: 'GET', url: '/app/Sales/Lead', headers: { 'sec-fetch-site': site } }); return { body, kept: headers['cache-control'], policy: headers['content-security-policy'] }; };
    for (const site of ['cross-site', 'same-site']) expect(await from(site), site).toEqual({ body: '<html data-opened-by="another-site" lang="en"><title>The page</title>', kept: 'no-store', policy: expect.stringContaining("script-src 'self'") });
    for (const site of ['same-origin', 'none']) expect((await from(site)).body, site).toBe('<html lang="en"><title>The page</title>');
  });

  it('are never given in place of a file or an answer that is missing', async () => {
    for (const url of ['/assets/gone-abcdefgh.js', '/api/nothing', '/api']) expect((await get(url)).status, url).toBe(404);
  });

  it('are the only files that can be reached', async () => {
    for (const url of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/%2e%2e%2fsecret.txt', '/..%5csecret.txt', '/assets/..%2f..%2fsecret.txt', '/..%2fweb-private%2fsecret.txt', '/..%5cweb-private%5csecret.txt', '//secret.txt', '/logo.svg%00.txt', '/%zz']) {
      expect((await get(url)).body, url).not.toBe('secret');
    }
  });
});
