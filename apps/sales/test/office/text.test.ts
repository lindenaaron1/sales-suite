import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeCertificate } from '../../src/server/office/certificate.js';
import { fromText, pemOf, sameMainComputer, toText, WRONG_TEXT, type Connection } from '../../src/server/office/text.js';

const { cert } = await makeCertificate();
const TOKEN = 'q7Zr0mW3kXv9LtB2nHc5YdPa8sEuJf1GiKoNxMwTzVb';
const connection: Connection = { v: 1, id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', cert, at: ['192.168.1.20', '10.4.7.9'], name: 'FRONT-DESK', port: 4621, program: '1.0.0', once: TOKEN };
const text = toText(connection);
const read = (given: string) => { const answer = fromText(given); return 'connection' in answer ? answer.connection : answer.wrong; };

/** How the tests of the whole team find the token of an invitation in a text, whatever its form. */
function tokensIn(given: string): readonly string[] {
  const words = given.split(/[\s"'<>]+/).filter((word) => word !== '');
  const joined = words.filter((word) => /^[\w+/=-]+$/.test(word));
  return [...joined, joined.slice(1).join('')].flatMap((word) => [...Buffer.from(word.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').matchAll(/"([\w.~+/=-]{16,200})"/g)].map((m) => m[1]!));
}

describe('the text for "Join a team"', () => {
  it('is made of plain signs in short lines, and comes back as it went in', () => {
    expect(text).toMatch(/^SalesSuiteTeam1\/[A-Za-z0-9+/\n]+\/[0-9a-f\n]{8,}\/e?\n?n?\n?d$/);
    expect(text.split('\n').every((line) => line.length <= 72)).toBe(true);
    expect(text.split('\n')[0]).toHaveLength(72);
    expect(text.length).toBeLessThan(1400);
    expect(read(text)).toEqual(connection);
  });

  it('survives an e-mail and a chat', () => {
    expect(read(`Hello,\r\n\r\n> ${text.replaceAll('\n', '\r\n> ')}\r\n\r\nSee you on Monday`)).toEqual(connection);
    expect(read(text.replaceAll('\n', ''))).toEqual(connection);
    expect(read(`"${text}".`)).toEqual(connection);
    expect(read(text.replaceAll('\n', ' \u200b\n| '))).toEqual(connection);
    expect(read(`Paste this: \`${text.replaceAll('\n', '\n   ')}\``)).toEqual(connection);
    // A mail program that ends each line with "=", and one that also cuts the lines somewhere else.
    expect(read(text.replaceAll('\n', '=\r\n'))).toEqual(connection);
    expect(read(text.replaceAll('\n', '').replace(/(.{60})/g, '$1=\n'))).toEqual(connection);
    // A chat that makes a list of the lines, with bullets or dashes.
    for (const bullet of ['* ', '- ', '\u2022 ', '\u2013 ', '\u00b7 ']) expect(read(text.split('\n').map((line) => `${bullet}${line}`).join('\n')), bullet).toEqual(connection);
  });

  it('finds the text behind a sentence that has its first word in it', () => {
    // What the window program itself tells people to copy, and what admins write around it.
    expect(read(`Copy everything from "SalesSuiteTeam" to "end" and choose File, Join a team:\n\n${text}\n\nThanks`)).toEqual(connection);
    expect(read(`Here is the SalesSuiteTeam text for you: ${text}`)).toEqual(connection);
    expect(read(`SalesSuiteTeam SalesSuiteTeam1 SalesSuiteTeam ${text} SalesSuiteTeam1/`)).toEqual(connection);
    // The word without a text behind it: something is missing.
    expect(read('Copy everything from "SalesSuiteTeam" to "end".')).toBe('cut');
    expect(read(`SalesSuiteTeam: ${text.slice(0, 300)}`)).toBe('cut');
  });

  it('says in one plain sentence what is wrong with a text', () => {
    expect(read(text.slice(0, 500))).toBe('cut');
    expect(read(text.split('\n').filter((_line, i) => i !== 3).join('\n'))).toBe('cut');
    const at = text.indexOf('A', 100);
    expect(read(`${text.slice(0, at)}B${text.slice(at + 1)}`)).toBe('cut');
    expect(read(text.replace('/end', ''))).toBe('cut');
    expect(read('hello')).toBe('not-ours');
    expect(read('')).toBe('not-ours');
    expect(read('https://example.com/invitation#abcdefghijklmnopqrstuvwxyz')).toBe('not-ours');
    expect(read(text.replace('Team1', 'Team2'))).toBe('newer');
    expect(Object.values(WRONG_TEXT).every((sentence) => /^[A-Z].*\.$/.test(sentence))).toBe(true);
  });

  it('refuses a text whose inside is not what this program wrote, even with a right check sum', () => {
    const forged = (inside: unknown): string => {
      const body = Buffer.from(JSON.stringify(inside)).toString('base64').replace(/=+$/, '');
      // The check sum is no secret: anybody can work it out.
      return `SalesSuiteTeam1/${body}/${createHash('sha256').update(body).digest('hex').slice(0, 8)}/end`;
    };
    expect(read(forged({ ...connection }))).toEqual(connection);
    expect(read(forged({ ...connection, cert: 'AAAA' }))).toBe('cut');
    expect(read(forged({ ...connection, at: ['example.com'] }))).toBe('cut');
    expect(read(forged({ ...connection, at: ['fe80::1'] }))).toBe('cut');
    expect(read(forged({ ...connection, port: 0 }))).toBe('cut');
    expect(read(forged({ ...connection, id: '' }))).toBe('cut');
    expect(read(forged({ ...connection, once: 'a b' }))).toBe('cut');
    expect(read(forged({ ...connection, v: 2 }))).toBe('cut');
    expect(read(forged(null))).toBe('cut');
    expect(read(forged('text'))).toBe('cut');
  });

  it('refuses a right inside with a check sum that does not fit it', () => {
    // Two texts that are both right. The inside of the one with the end of the other: a text put together from two, or changed on the way.
    const parts = (given: string): { body: string; sum: string } => { const [, body, sum] = /^SalesSuiteTeam1\/(.+)\/([0-9a-f]{8})\/end$/.exec(given.replaceAll('\n', ''))!; return { body: body!, sum: sum! }; };
    const one = parts(toText(connection)), other = parts(toText({ ...connection, port: 4622 }));
    expect(one.sum).not.toBe(other.sum);
    expect(read(`SalesSuiteTeam1/${one.body}/${one.sum}/end`)).toEqual(connection);
    expect(read(`SalesSuiteTeam1/${one.body}/${other.sum}/end`)).toBe('cut');
    expect(read(`SalesSuiteTeam1/${one.body}/00000000/end`)).toBe('cut');
  });

  it('holds no token unless one is given, and never the key', () => {
    const { once: _once, ...without } = connection;
    expect(read(toText(without))).toEqual(without);
    expect(Buffer.from(text.replaceAll('\n', '').split('/').slice(1, -2).join('/'), 'base64').toString('utf8')).not.toMatch(/PRIVATE/);
  });

  it('lets the tests of the whole team find the token, in lines and in one line', () => {
    expect(tokensIn(text)).toContain(TOKEN);
    expect(tokensIn(text.replaceAll('\n', ''))).toContain(TOKEN);
    expect(tokensIn(`Dear Ada,\n\n${text}\n\nYours`)).toContain(TOKEN);
  });

  it('gives the certificate back as Node wants it, and knows the same main computer', () => {
    expect(pemOf(cert)).toMatch(/^-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+\n-----END CERTIFICATE-----\n$/);
    expect(sameMainComputer(connection, { id: connection.id, cert })).toBe(true);
    expect(sameMainComputer(connection, { id: 'another', cert })).toBe(false);
    expect(sameMainComputer(connection, { id: connection.id, cert: 'other' })).toBe(false);
  });
});
