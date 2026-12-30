import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeCertificate } from '../../src/server/office/certificate.js';
import { isOfficeCommand, runOfficeCommand, type JoinTextAnswer } from '../../src/server/office/commands.js';
import { readJoined } from '../../src/server/office/join.js';
import { toText, WRONG_TEXT, type Connection } from '../../src/server/office/text.js';

const folder = mkdtempSync(join(tmpdir(), 'office-commands-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

let cert = '', otherCert = '';
beforeAll(async () => {
  cert = (await makeCertificate()).cert;
  otherCert = (await makeCertificate()).cert;
});

const connection = (more: Partial<Connection> = {}): Connection => ({ v: 1, id: 'team-id-0123456789', cert, at: ['192.168.1.20'], name: 'FRONT-DESK', port: 4621, program: '1.0.0', ...more });

async function give(text: string, ...words: string[]): Promise<{ readonly code: number; readonly said: string[]; readonly complained: string[]; readonly answer: JoinTextAnswer | null }> {
  const said: string[] = [], complained: string[] = [];
  const code = await runOfficeCommand('join-text', words, { say: (line) => said.push(line), complain: (line) => complained.push(line), input: Readable.from([Buffer.from(text)]) });
  return { code, said, complained, answer: said.length === 1 ? JSON.parse(said[0]!) as JoinTextAnswer : null };
}

describe('the command that reads the text for "Join a team"', () => {
  it('is the only word of the office part on the command line', () => {
    expect(['join-text', 'join', 'backup', ''].map(isOfficeCommand)).toEqual([true, false, false, false]);
  });

  it('wants exactly one file', async () => {
    const none = await give(toText(connection()));
    expect([none.code, none.said]).toEqual([2, []]);
    expect(none.complained).toEqual(['Usage: join-text <file> [--look], with the text on standard input.']);
    expect((await give(toText(connection()), 'a', 'b')).code).toBe(2);
    expect((await give(toText(connection()), join(folder, 'never.json'), '--look', 'more')).code).toBe(2);
    expect((await give(toText(connection()), join(folder, 'never.json'), '--write')).code).toBe(2);
    expect(existsSync(join(folder, 'never.json'))).toBe(false);
  });

  it('only looks when asked to: says which main computer the text names, writes nothing and gives no token back', async () => {
    const file = join(folder, 'looked.json');
    const { code, answer, complained } = await give(toText(connection({ once: 'one-time-token' })), file, '--look');
    expect([code, complained]).toEqual([0, []]);
    expect(answer).toEqual({ ok: true, name: 'FRONT-DESK', once: null });
    expect(existsSync(file)).toBe(false);
    // A wrong text gets its sentence here already, before the person is asked anything.
    expect((await give('What a nice day.', file, '--look')).answer).toEqual({ ok: false, message: WRONG_TEXT['not-ours'] });
    // And so does a text that does not fit the team this computer has joined. What is written down stays as it is.
    await give(toText(connection()), file);
    const before = readFileSync(file, 'utf8');
    expect((await give(toText(connection({ id: 'another-team-id-4711', cert: otherCert, name: 'BACK-ROOM' })), file, '--look')).answer).toMatchObject({ ok: false, message: expect.stringContaining('This text is for another team') });
    expect((await give(toText(connection({ cert: otherCert })), file, '--look')).answer).toMatchObject({ ok: false, message: expect.stringContaining('does not fit the connection') });
    expect((await give(toText(connection({ at: ['10.0.0.7'], port: 4623, name: 'FRONT-DESK-2' })), file, '--look')).answer).toEqual({ ok: true, name: 'FRONT-DESK-2', once: null });
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('writes down the main computer of a right text, and gives the one-time token on without keeping it', async () => {
    const file = join(folder, 'new.json');
    const { code, answer, complained } = await give(`Hello,\n\n${toText(connection({ once: 'one-time-token' }))}\n\nBye`, file);
    expect([code, complained]).toEqual([0, []]);
    expect(answer).toEqual({ ok: true, name: 'FRONT-DESK', once: 'one-time-token' });
    expect(readFileSync(file, 'utf8')).not.toContain('one-time-token');
    expect(readJoined(file)).toEqual(connection());
  });

  it('says null for the token of a text without one', async () => {
    expect((await give(toText(connection()), join(folder, 'plain.json'))).answer).toEqual({ ok: true, name: 'FRONT-DESK', once: null });
  });

  it('answers a text that is cut, not ours or empty with a sentence, and writes nothing', async () => {
    const file = join(folder, 'wrong.json'), text = toText(connection());
    expect((await give(text.slice(0, -30), file)).answer).toEqual({ ok: false, message: WRONG_TEXT.cut });
    expect((await give('What a nice day.', file)).answer).toEqual({ ok: false, message: WRONG_TEXT['not-ours'] });
    expect((await give('', file)).answer).toEqual({ ok: false, message: WRONG_TEXT['not-ours'] });
    expect((await give('x'.repeat(200_000), file)).answer).toEqual({ ok: false, message: WRONG_TEXT['not-ours'] });
    expect(readJoined(file)).toBeNull();
  });

  it('takes a newer text of the same main computer, with its new addresses', async () => {
    const file = join(folder, 'again.json');
    await give(toText(connection()), file);
    const { answer } = await give(toText(connection({ at: ['10.0.0.7', '192.168.1.20'], port: 4623, name: 'FRONT-DESK-2', once: 'second-token' })), file);
    expect(answer).toEqual({ ok: true, name: 'FRONT-DESK-2', once: 'second-token' });
    expect(readJoined(file)).toEqual(connection({ at: ['10.0.0.7', '192.168.1.20'], port: 4623, name: 'FRONT-DESK-2' }));
  });

  it('keeps the team it has joined when the text is for another team', async () => {
    const file = join(folder, 'other.json');
    await give(toText(connection()), file);
    const { code, answer } = await give(toText(connection({ id: 'another-team-id-4711', cert: otherCert, name: 'BACK-ROOM' })), file);
    expect(code).toBe(0);
    expect(answer).toEqual({ ok: false, message: 'This text is for another team than the one this computer has joined (its main computer is FRONT-DESK). Leave that team first.' });
    expect(readJoined(file)).toEqual(connection());
  });

  it('does not quietly believe another certificate for the same team', async () => {
    const file = join(folder, 'false.json');
    await give(toText(connection()), file);
    const { answer } = await give(toText(connection({ cert: otherCert })), file);
    expect(answer).toEqual({ ok: false, message: 'This text does not fit the connection this computer has to the main computer FRONT-DESK. If your admin made a new connection, choose File, Leave the team, then join again with this text.' });
    expect(readJoined(file)).toEqual(connection());
  });

  it('says so when the file can not be written', async () => {
    const { code, answer } = await give(toText(connection()), join(folder, 'no-such-folder', 'deeper', 'joined.json'));
    expect(code).toBe(0);
    expect(answer?.ok).toBe(false);
    expect((answer as { message: string }).message).toMatch(/^The text is right, but it could not be written down on this computer \(/);
  });
});
