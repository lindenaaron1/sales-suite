import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { connect, PlainError, programKey, programUrl, seg } from '../src/program.js';

/** What really goes over the line to the program. */
const open: Server[] = [];
afterEach(() => { for (const server of open.splice(0)) server.close(); });
async function listening(answer: (url: string) => { readonly status: number; readonly location?: string }): Promise<{ readonly url: string; readonly seen: { readonly url: string; readonly headers: IncomingHttpHeaders }[] }> {
  const seen: { url: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((request, reply) => {
    seen.push({ url: request.url!, headers: request.headers });
    const { status, location } = answer(request.url!);
    reply.writeHead(status, { 'content-type': 'application/json', ...(location && { location }) }).end('{"secret":1}');
  });
  open.push(server);
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

test('every request says that an AI program sends it, and which one', async () => {
  const { url, seen } = await listening(() => ({ status: 200 }));
  const program = connect(url, () => 'Claude Code');
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) await program.call(method, '/ai', method === 'GET' ? undefined : {});
  expect(seen).toHaveLength(5);
  for (const { headers } of seen) expect(headers).toMatchObject({ 'x-ai': '1', 'x-ai-client': 'Claude Code' });
});

test('an answer that sends it on to another address is not followed', async () => {
  const other = await listening(() => ({ status: 200 }));
  const { url } = await listening(() => ({ status: 302, location: `${other.url}/elsewhere` }));
  await expect(connect(url, () => 'x').call('GET', '/ai')).rejects.toThrow('Open Sales Suite first');
  expect(other.seen).toEqual([]);
});

test('a name can\'t lead to another address of the program', () => {
  expect(seg('a/b')).toBe('a%2Fb');
  for (const name of ['.', '..']) expect(() => seg(name)).toThrow('is not a name');
});

const KEY = `ssk_${'k'.repeat(43)}`;

test('the key of a person in a team goes into one header of every request and nowhere else', async () => {
  const { url, seen } = await listening((path) => ({ status: path.endsWith('/refused') ? 401 : 200 }));
  const program = connect(url, () => 'Claude Code', KEY);
  await program.call('POST', '/query', { object: 'Lead' });
  await program.call('GET', '/ai');
  for (const { url: address, headers } of seen) {
    expect(headers).toMatchObject({ authorization: `Bearer ${KEY}`, 'x-ai': '1', 'x-ai-client': 'Claude Code' });
    expect(address).not.toContain('ssk_');
    expect(Object.entries(headers).filter(([, value]) => String(value).includes(KEY)).map(([name]) => name)).toEqual(['authorization']);
  }
  // Without a key no such header is sent at all.
  await connect(url, () => 'x').call('GET', '/ai');
  expect(seen[2]!.headers.authorization).toBeUndefined();
  // What the AI is told when the key is refused, or when nothing answers, never holds the key.
  const refused = await connect(url, () => 'x', KEY).call('GET', '/refused').then(() => null, (error: unknown) => error as PlainError);
  expect([refused?.message, refused?.status]).toEqual(['Sales Suite answered with the error 401.', 401]);
  const nothing = await connect('https://[::1]:1', () => 'x', KEY).call('GET', '/ai').then(() => null, (error: unknown) => error as PlainError);
  expect(nothing?.message).toBe('Sales Suite does not answer at https://[::1]:1. Check SALES_SUITE_URL, and that the server of your team is running.');
  for (const error of [refused, nothing]) expect(JSON.stringify([error?.message, error?.problems, error?.stack])).not.toContain(KEY);
});

test('a key is a key of Sales Suite or it is not used, and a setting that was left empty is not there', () => {
  for (const none of [undefined, '', '   ', '${user_config.SALES_SUITE_KEY}']) expect(programKey(none)).toBeNull();
  expect(programKey(` ${KEY}\n`)).toBe(KEY);
  for (const bad of ['a pasted password', 'ssk_short', `${KEY} ${KEY}`, `Bearer ${KEY}`, `ssk_${'k'.repeat(201)}`, `ssk_${'k'.repeat(40)}/..`]) {
    const said = (() => { try { programKey(bad); return null; } catch (error) { return error as PlainError; } })();
    expect(said, bad.slice(0, 12)).toBeInstanceOf(PlainError);
    expect(said!.message).toBe('SALES_SUITE_KEY is not a key of Sales Suite. A key starts with ssk_. Copy it again from Settings, AI connection.');
  }
});

test('with a key the address may be the server of a team, over https only; without one it is this computer', () => {
  expect(programUrl(undefined, KEY)).toBe('http://127.0.0.1:4620');
  expect(programUrl('${user_config.SALES_SUITE_URL}', KEY)).toBe('http://127.0.0.1:4620');
  expect(programUrl('  ', null)).toBe('http://127.0.0.1:4620');
  expect(programUrl('https://crm.example.com/some/page?x=1', KEY)).toBe('https://crm.example.com');
  expect(programUrl('https://crm.example.com:8443', KEY)).toBe('https://crm.example.com:8443');
  expect(programUrl('http://localhost:4620', KEY)).toBe('http://localhost:4620');
  // Over plain http the key would travel where others can read it, and an address with a name and a password in it is somebody's trick.
  for (const bad of ['http://crm.example.com', 'http://192.168.1.5:4620', 'https://someone:hidden-word@crm.example.com', 'ftp://crm.example.com', 'crm.example.com', 'javascript:alert(1)']) {
    expect(() => programUrl(bad, KEY), bad).toThrow('SALES_SUITE_URL has to start with https://, or be an address on this computer, such as http://127.0.0.1:4620.');
  }
  // Without a key nothing leaves this computer, whatever the address says.
  for (const bad of ['https://crm.example.com', 'http://192.168.1.5:4620', 'https://127.0.0.1:4620']) {
    expect(() => programUrl(bad), bad).toThrow('SALES_SUITE_URL has to be an address on this computer, such as http://127.0.0.1:4620. For the server of a team, SALES_SUITE_KEY has to be set too.');
  }
});
