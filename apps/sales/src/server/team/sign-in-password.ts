import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/** Passwords are counted in characters as people see them, never cut, and none needs a capital or a figure. */
export const SHORTEST = 12;
export const LONGEST = 256;
/** Refused before anything is worked out on it. */
const LONGEST_SENT = 4 * LONGEST;

/** 2^17 with blocks of 8: 128 MiB for each hash, the second choice of OWASP's page on storing passwords and in every Node. */
export const USUAL_COST = 17;
const BLOCK = 8;
const PARALLEL = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 16;

export interface PasswordOptions {
  /** The power of two that the hash costs. Lower in tests only. */
  readonly cost?: number;
  /** How many hashes are worked out at the same time; each needs its memory. */
  readonly atOnce?: number;
  /** How many may wait for their turn before the next one is sent away. */
  readonly waiting?: number;
}

/** Too many sign-ins at the same moment. The answer is 503 with `retry-after`. */
export class TooBusy extends Error {
  override readonly name = 'TooBusy';
}

const STORED = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9_-]{16,64})\$([A-Za-z0-9_-]{43})$/;

/** The same word typed with one composed letter or with two characters is one password. */
export const sameForm = (password: string): string => password.normalize('NFC');
export const lengthOf = (password: string): number => [...sameForm(password)].length;

export const TOO_SHORT = `A password needs at least ${SHORTEST} characters.`;
export const TOO_LONG = `A password can have at most ${LONGEST} characters.`;
export const TOO_EASY = 'This password is too easy to guess. Three or four words that don\'t belong together work well.';

function derive(password: string, salt: Buffer, cost: number, block = BLOCK, parallel = PARALLEL): Promise<Buffer> {
  return new Promise((done, failed) => {
    scrypt(sameForm(password), salt, KEY_BYTES, { N: 2 ** cost, r: block, p: parallel, maxmem: 2 ** 28 }, (error, key) => (error ? failed(error) : done(key)));
  });
}

/** Hashes and checks passwords, never more than a few at a time, and knows a weak one. */
export class Passwords {
  readonly cost: number;
  readonly #atOnce: number;
  readonly #mostWaiting: number;
  /** Two lines of those who wait. Whoever the program knows stands in the first, which is served first and which strangers can't fill. */
  readonly #known: (() => void)[] = [];
  readonly #others: (() => void)[] = [];
  #running = 0;
  /** A salt for names that nobody has: the check of a made-up name takes as long as that of a real one. */
  readonly #nobody = randomBytes(SALT_BYTES);
  /** How many hashes were worked out, and the most at the same time. For tests. */
  hashes = 0;
  mostAtOnce = 0;

  constructor({ cost = USUAL_COST, atOnce = 2, waiting = 20 }: PasswordOptions = {}) {
    this.cost = cost;
    this.#atOnce = atOnce;
    this.#mostWaiting = waiting;
  }

  /** Why a password can't be chosen, or null. `own`: words that belong to the person and the team. */
  async problemWith(password: string, own: readonly string[]): Promise<string | null> {
    if (password.length > LONGEST_SENT || lengthOf(password) > LONGEST) return TOO_LONG;
    if (lengthOf(password) < SHORTEST) return TOO_SHORT;
    const typed = sameForm(password);
    if (await isEasy(typed, [...own, ...PHRASES])) return TOO_EASY;
    // Whoever guesses knows the person's name and their team's. So what is left without those words has to be hard to guess by itself:
    // a name, one more word and the team's name make a long password and an easy one.
    const rest = without(typed, own);
    return rest !== typed && await isEasy(rest, [...own, ...PHRASES]) ? TOO_EASY : null;
  }

  /** A new hash. Only somebody who got this far asks for one: with an invitation, a session, or as the person in front of the computer. */
  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const key = await this.#inTurn(() => derive(password, salt, this.cost), true);
    return `$scrypt$ln=${this.cost},r=${BLOCK},p=${PARALLEL}$${salt.toString('base64url')}$${key.toString('base64url')}`;
  }

  /**
   * Whether the password is the stored one. Without a stored one a hash is worked out all the same and the answer is no.
   * `renew`: it was right, and it is kept with another cost than today's. `known`: whoever asks is signed in, or sits at a browser that
   * the person has signed in with before; they don't wait behind strangers.
   */
  async check(password: string, stored: string | null, known = false): Promise<{ readonly right: boolean; readonly renew: boolean }> {
    const [, ln, r, p, salt, hash] = STORED.exec(stored ?? '') ?? [];
    const typed = password.length > LONGEST_SENT ? '' : password;
    if (!ln || !salt || !hash || Number(ln) > 20) {
      await this.#inTurn(() => derive(typed, this.#nobody, this.cost), known);
      return { right: false, renew: false };
    }
    const key = await this.#inTurn(() => derive(typed, Buffer.from(salt, 'base64url'), Number(ln), Number(r), Number(p)), known);
    const kept = Buffer.from(hash, 'base64url');
    const right = typed !== '' && key.length === kept.length && timingSafeEqual(key, kept);
    return { right, renew: right && (Number(ln) !== this.cost || Number(r) !== BLOCK || Number(p) !== PARALLEL) };
  }

  async #inTurn<T>(work: () => Promise<T>, known: boolean): Promise<T> {
    if (this.#running >= this.#atOnce) {
      const line = known ? this.#known : this.#others;
      if (line.length >= this.#mostWaiting) throw new TooBusy('Too many people sign in at this moment. Try again in a few seconds.');
      // Whoever finishes hands the place on, so the count of those at work stays as it is.
      await new Promise<void>((go) => line.push(go));
    } else {
      this.#running += 1;
    }
    this.mostAtOnce = Math.max(this.mostAtOnce, this.#running);
    try {
      this.hashes += 1;
      return await work();
    } finally {
      const next = this.#known.shift() ?? this.#others.shift();
      if (next) next();
      else this.#running -= 1;
    }
  }
}

/** Sentences that everybody knows, with and without their spaces: as easy to guess as one word, however long they are. */
const PHRASES: readonly string[] = [
  'the quick brown fox', 'jumps over the lazy dog', 'lorem ipsum dolor sit amet', 'to be or not to be', 'may the force be with you',
  'twinkle twinkle little star', 'mary had a little lamb', 'once upon a time', 'happy birthday to you', 'never gonna give you up', 'all you need is love', 'one two three four',
].flatMap((phrase) => [phrase, phrase.replace(/ /g, '')]);

/** A password without the words named, whatever their capitals, and without the spaces and signs that stood around them. */
function without(password: string, words: readonly string[]): string {
  const found = [...words].filter((word) => word.length >= 3).sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (found.length === 0) return password;
  const cut = password.replace(new RegExp(found.join('|'), 'giu'), '\u0000');
  return cut === password ? password : cut.split('\u0000').map((part) => part.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '')).filter(Boolean).join(' ');
}

type Checker = (password: string, own: readonly string[]) => Promise<boolean>;
let checker: Promise<Checker> | null = null;

/** The list of common passwords and patterns is large, so it is read when somebody chooses a password for the first time. */
function isEasy(password: string, own: readonly string[]): Promise<boolean> {
  checker ??= (async (): Promise<Checker> => {
    const [{ ZxcvbnFactory }, common] = await Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common')]);
    // Longer ones are judged by their first 64 characters: the work grows fast with the length.
    const factory = new ZxcvbnFactory({ dictionary: common.dictionary, graphs: common.adjacencyGraphs, maxLength: 64 });
    // Below the best mark a password falls to somebody who has the hashes and a day: a name, a season or a city with a year and a sign is such a one.
    return async (typed, words) => (await factory.check(typed, [...words])).score < 4;
  })();
  return checker.then((check) => check(password, own));
}

/** The person's own names, their e-mail address, their company and the program's name, whole and in pieces: a password made of them is easy to guess. */
export function ownWords(...texts: readonly (string | null | undefined)[]): string[] {
  const whole = texts.flatMap((t) => (t ? [t.trim().toLowerCase()] : []));
  const parts = whole.flatMap((t) => t.split(/[^\p{L}\p{N}]+/u)).filter((p) => p.length >= 3);
  return [...new Set([...whole, ...parts, 'sales', 'suite', 'sales suite', 'salessuite'])].filter((w) => w.length >= 3);
}
