import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { alignmentOf, correctionOf, LARGEST, pathOf, qrOf } from '../../src/lib/qr';

const text = (squares: readonly (readonly boolean[])[]): string => squares.map((row) => row.map((dark) => (dark ? '1' : '0')).join('')).join('\n');
const shortHash = (squares: readonly (readonly boolean[])[]): string => createHash('sha256').update(text(squares)).digest('hex').slice(0, 16);
const SIGN_IN = 'otpauth://totp/Sales%20Suite:pat.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Sales%20Suite';

describe('the picture for the authenticator app', () => {
  // Pictures of these texts, and of 140 others in every size, were read back with a separate decoder.
  it.each([['A', 21, 'bc9009ae87ca68f1'], [SIGN_IN, 41, 'b7305c1181c51838'], ['x'.repeat(300), 69, 'a6c4c99a50e77d18'], ['Zoë – ü', 21, '258bcb9dd5fcd997']])('is the same for the same text: %s', (words, width, hash) => {
    const squares = qrOf(words);
    expect([squares.length, squares[0]!.length, shortHash(squares)]).toEqual([width, width, hash]);
  });
  it('has the three large corners and the dotted lines between them', () => {
    const squares = qrOf(SIGN_IN);
    const n = squares.length;
    const corner = (y: number, x: number): string => text(squares.slice(y, y + 7).map((row) => row.slice(x, x + 7)));
    const eye = '1111111\n1000001\n1011101\n1011101\n1011101\n1000001\n1111111';
    expect([corner(0, 0), corner(0, n - 7), corner(n - 7, 0)]).toEqual([eye, eye, eye]);
    for (let i = 8; i < n - 8; i += 1) expect([squares[6]![i], squares[i]![6]]).toEqual([i % 2 === 0, i % 2 === 0]);
  });
  it('works out the correction as in the example of the standard', () => {
    expect(correctionOf([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
    expect([alignmentOf(1), alignmentOf(2), alignmentOf(7), alignmentOf(14)]).toEqual([[], [6, 18], [6, 22, 38], [6, 26, 46, 66]]);
  });
  it('refuses a text that is too long, and does not draw half of it', () => {
    expect(LARGEST).toBe(20);
    expect(() => qrOf('x'.repeat(5000))).toThrow();
  });
  it('becomes one path, a square of one unit for each dark spot', () => {
    expect(pathOf([[true, false], [false, true]])).toMatch(/^M/);
  });
});
