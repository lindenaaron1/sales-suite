import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeCertificate } from '../../src/server/office/certificate.js';
import { joinSettingsFrom, readJoined, writeJoined } from '../../src/server/office/join.js';
import type { Joined } from '../../src/server/office/look.js';

/** What the program asks of the system when it writes: Windows does not show these rights on the file itself. */
const asked = vi.hoisted(() => ({ written: [] as { file: string; mode: unknown }[], rights: [] as { file: string; mode: unknown }[] }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const writeFileSync: typeof real.writeFileSync = (file, data, options) => { asked.written.push({ file: String(file), mode: typeof options === 'object' && options !== null ? options.mode : undefined }); real.writeFileSync(file, data, options); };
  const chmodSync: typeof real.chmodSync = (file, mode) => { asked.rights.push({ file: String(file), mode }); real.chmodSync(file, mode); };
  return { ...real, writeFileSync, chmodSync, default: { ...real, writeFileSync, chmodSync } };
});

const folder = mkdtempSync(join(tmpdir(), 'office-joined-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
let joined: Joined;
beforeAll(async () => { joined = { v: 1, id: 'team-id-0123456789', cert: (await makeCertificate()).cert, at: ['192.168.1.20'], name: 'FRONT-DESK', port: 4621, program: '1.0.0' }; });

describe('the file that says which main computer a program has joined', () => {
  it('is written whole, for the person\'s own account only, and never holds the token of an invitation', () => {
    const file = join(folder, 'joined.json');
    asked.written.length = 0;
    asked.rights.length = 0;
    // Whatever is handed in with it: the token that works once is for the page that opens next, and for nothing else.
    writeJoined(file, { ...joined, once: 'one-time-token-0123456789', somethingElse: 'not for this file' } as Joined);
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain('one-time-token');
    expect(text).not.toContain('somethingElse');
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(['at', 'cert', 'id', 'name', 'port', 'program', 'v']);
    expect(readJoined(file)).toEqual(joined);
    // Under another name first, with the rights asked for before the real name exists.
    expect(asked.written).toEqual([{ file: `${file}.part`, mode: 0o600 }]);
    expect(asked.rights).toEqual([{ file: `${file}.part`, mode: 0o600 }]);
    expect(existsSync(`${file}.part`)).toBe(false);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
  });

  it('takes nothing for joined that this program did not write', () => {
    const file = join(folder, 'odd.json');
    expect(readJoined(file)).toBeNull();
    for (const content of ['', '{', 'null', JSON.stringify({ ...joined, cert: 'AAAA' }), JSON.stringify({ ...joined, at: ['example.com'] }), JSON.stringify({ ...joined, port: 0 }), JSON.stringify({ ...joined, v: 2 }), JSON.stringify({ ...joined, id: '' })]) {
      writeFileSync(file, content);
      expect(readJoined(file), content.slice(0, 40)).toBeNull();
    }
    // A token that somebody wrote into the file by hand is not read from it either.
    writeFileSync(file, JSON.stringify({ ...joined, once: 'one-time-token-0123456789' }));
    expect(readJoined(file)).toEqual(joined);
  });

  it('keeps the networks of this computer in which the main computer answered, and nothing else that looks like one', () => {
    const file = join(folder, 'seen.json');
    const seenIn = [{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:0c:01' }, { net: '10.4.0.0/16', gateway: null }];
    writeJoined(file, { ...joined, seenIn: seenIn.map((one) => ({ ...one, more: 'not for this file' })) } as Joined);
    expect(readFileSync(file, 'utf8')).not.toContain('not for this file');
    expect(readJoined(file)).toEqual({ ...joined, seenIn });
    // An empty list is not written, and a file without one reads as before.
    writeJoined(file, { ...joined, seenIn: [] });
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object).sort()).toEqual(['at', 'cert', 'id', 'name', 'port', 'program', 'v']);
    expect(readJoined(file)).toEqual(joined);
    // What is no network of this kind is left out; the rest of the file still counts. Never more than four.
    const odd = [{ net: 'example.com', gateway: null }, { net: '192.168.1.0/24', gateway: 'not an address' }, { net: 7, gateway: null }, null, 'text', { net: '192.168.1.0/24' }, ...Array.from({ length: 6 }, (_, i) => ({ net: `10.${i}.0.0/16`, gateway: null }))];
    writeFileSync(file, JSON.stringify({ ...joined, seenIn: odd }));
    expect(readJoined(file)).toEqual({ ...joined, seenIn: [0, 1, 2, 3].map((i) => ({ net: `10.${i}.0.0/16`, gateway: null })) });
    writeFileSync(file, JSON.stringify({ ...joined, seenIn: 'no list' }));
    expect(readJoined(file)).toEqual(joined);
  });

  it('reads the settings of a joined program, which has no database', () => {
    expect(joinSettingsFrom({ JOINED_FILE: 'C:\\data\\joined.json' })).toEqual({ port: 4620, joinedFile: 'C:\\data\\joined.json', desktopToken: null, aiCommand: null });
    expect(joinSettingsFrom({ JOINED_FILE: ' j.json ', PORT: '4700', DESKTOP_TOKEN: 'token', MCP_NODE: 'node', MCP_SCRIPT: 'mcp.mjs', DATABASE_URL: 'postgres://not-used' })).toEqual({ port: 4700, joinedFile: 'j.json', desktopToken: 'token', aiCommand: { node: 'node', script: 'mcp.mjs' } });
    expect(() => joinSettingsFrom({})).toThrow('These settings are missing or not usable: JOINED_FILE.');
    expect(() => joinSettingsFrom({ JOINED_FILE: 'j.json', PORT: '70000' })).toThrow('PORT');
  });
});
