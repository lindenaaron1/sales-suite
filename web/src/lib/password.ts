// How good a password is, for the bar under its box while somebody types. The server decides whether it takes it.

export const LEAST_CHARACTERS = 12;
const OFTEN = ['password', 'passwort', 'welcome', 'letmein', 'qwerty', 'qwertz', 'asdfgh', 'iloveyou', 'admin', 'monkey', 'dragon', 'football', 'baseball', 'sunshine', 'princess', 'changeme', 'secret', 'abc123', 'summer', 'winter', 'spring', 'autumn', 'sales suite', 'salessuite'];
const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

export interface Strength {
  /** 0: too short. 1: easy to guess. 2: good. 3: very good. */
  readonly level: 0 | 1 | 2 | 3;
  readonly text: string;
}

/** `abcd`, `4321`, `qwer`: what somebody types who runs a finger over the keys. */
function inRow(text: string, at: number): number {
  let best = 1;
  for (const row of [...ROWS, ...ROWS.map((r) => [...r].reverse().join(''))]) {
    const from = row.indexOf(text[at]!);
    if (from < 0) continue;
    let n = 1;
    while (at + n < text.length && row[from + n] === text[at + n]) n += 1;
    best = Math.max(best, n);
  }
  return best;
}

/** The letters that count: a word everybody tries, a name of the person, a row of keys and a repeated letter count once or twice. */
export function realLength(password: string, names: readonly string[] = []): number {
  let text = password.toLowerCase();
  for (const word of [...OFTEN, ...names.flatMap((n) => n.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((n) => n.length > 2)]) text = text.replaceAll(word, '\u0000');
  let count = 0;
  for (let i = 0; i < text.length;) {
    let same = 1;
    while (text[i + same] === text[i]) same += 1;
    const step = Math.max(same, inRow(text, i));
    count += step >= 3 ? 2 : step;
    i += step;
  }
  // The same few letters again and again.
  return Math.min(count, new Set(text).size * 2);
}

export function strengthOf(password: string, names: readonly string[] = []): Strength {
  const typed = [...password].length;
  if (typed < LEAST_CHARACTERS) {
    const missing = LEAST_CHARACTERS - typed;
    return { level: 0, text: typed === 0 ? `At least ${LEAST_CHARACTERS} characters. Four words in a row are easy to remember and hard to guess.` : `${missing} more ${missing === 1 ? 'character' : 'characters'}.` };
  }
  const real = realLength(password, names);
  if (real < 10) return { level: 1, text: 'Easy to guess. Add another word that has nothing to do with you.' };
  return real < 15 ? { level: 2, text: 'Good.' } : { level: 3, text: 'Very good.' };
}
