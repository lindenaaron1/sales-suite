import { createHmac, hkdfSync } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import type { Db } from '@sales-suite/platform';

/** How many tries are let through before the waits begin, and after how long without a try the count starts anew. */
export interface TryRule { readonly free: number; readonly withinSeconds: number }

const DAY = 86_400;
const HOUR = 3_600;
/** Five tries, then waits of 30 seconds, 1, 2, 4, 8 and 16 minutes, then half an hour each. */
export const FOR_A_NAME: TryRule = { free: 5, withinSeconds: DAY };
/**
 * For one name from everywhere together, at browsers the program doesn't know. An address adds to it only while it still has free tries
 * of its own for that name, so one address alone never gets here: it takes several. The addresses that have used up their free tries
 * share a second count with the rule of one address, so that many addresses together get no further than one.
 */
export const FOR_A_NAME_EVERYWHERE: TryRule = { free: 20, withinSeconds: DAY };
export const FOR_CODES: TryRule = FOR_A_NAME;
export const FOR_AN_ADDRESS: TryRule = { free: 50, withinSeconds: HOUR };
/** Invitations and codes for the first admin that are not known, per address. */
export const FOR_TOKENS: TryRule = { free: 20, withinSeconds: HOUR };
/** One key of an AI program that is not known, and the unknown keys that one address sends. */
export const FOR_A_KEY: TryRule = { free: 20, withinSeconds: HOUR };
/** Lines about refused sign-ins that are written in an hour: for one address, and for all together. */
export const LINES_FOR_AN_ADDRESS: TryRule = { free: 50, withinSeconds: HOUR };
export const LINES_IN_ALL: TryRule = { free: 1000, withinSeconds: HOUR };

/** No wait is longer, whatever a row says: a clock that was wrong for a while must not keep anybody out. */
export const LONGEST_WAIT = 1_800;
const MOST_ROWS = 10_000;

export type Verdict = { readonly allowed: true; readonly count: number } | { readonly allowed: false; readonly waitSeconds: number };

/**
 * What a try is counted for. The table keeps a keyed hash of it, so nothing that somebody typed into the name field can be read there.
 * Nothing that others can cause is counted for a person at a browser they have signed in with before: there only that browser's own tries count.
 */
export type Counted =
  /** A typed name at browsers nobody knows: from every address that has free tries left for it, from all the others together, and from one address. */
  | { readonly kind: 'name'; readonly name: string }
  | { readonly kind: 'name-late'; readonly name: string }
  | { readonly kind: 'name-at'; readonly name: string; readonly address: string }
  /** A person's password at a browser they have signed in with before. */
  | { readonly kind: 'device'; readonly userId: string; readonly device: string }
  | { readonly kind: 'address'; readonly address: string }
  | { readonly kind: 'tokens'; readonly address: string }
  /** The password that an invitation asks for, counted for that invitation alone. */
  | { readonly kind: 'invitation'; readonly hash: string }
  /** Codes at the second step: at one known browser, or with `device` empty at all the others together. */
  | { readonly kind: 'codes'; readonly userId: string; readonly device: string }
  /** Codes that somebody who is signed in is asked for again. */
  | { readonly kind: 'codes-in'; readonly userId: string }
  | { readonly kind: 'old-password'; readonly userId: string }
  /** Keys of AI programs that are not known: each by itself, and how many an address sends. */
  | { readonly kind: 'key'; readonly hash: string }
  | { readonly kind: 'keys'; readonly address: string }
  /** Lines about refused sign-ins, per address; `*` for all together. */
  | { readonly kind: 'lines'; readonly address: string }
  /** Something a person was told, so that they are not told again at once. */
  | { readonly kind: 'told'; readonly userId: string; readonly what: string };

const textOf = (c: Counted): string => {
  switch (c.kind) {
    case 'name': return `name:${c.name}`;
    case 'name-late': return `name-late:${c.name}`;
    case 'name-at': return `name-at:${c.address}:${c.name}`;
    case 'device': return `device:${c.userId}:${c.device}`;
    case 'address': return `address:${c.address}`;
    case 'tokens': return `tokens:${c.address}`;
    case 'invitation': return `invitation:${c.hash}`;
    case 'codes': return `codes:${c.userId}:${c.device}`;
    case 'codes-in': return `codes-in:${c.userId}`;
    case 'old-password': return `old-password:${c.userId}`;
    case 'key': return `key:${c.hash}`;
    case 'keys': return `keys:${c.address}`;
    case 'lines': return `lines:${c.address}`;
    case 'told': return `told:${c.userId}:${c.what}`;
  }
};

/** The person a count belongs to, where it is one of the team's: kept beside the row, so that a reset can forget every wait of theirs. */
const personOf = (c: Counted): string | null => ('userId' in c ? c.userId : null);

/** Wrong tries, and the waits that follow them. Everything is in the database: a restart forgets nothing, and a command beside the server sees the same. */
export class Tries {
  readonly #key: Buffer;

  constructor(fieldKey: Buffer) {
    this.#key = Buffer.from(hkdfSync('sha256', fieldKey, Buffer.alloc(0), 'sales-suite team tries', 32));
  }

  keyOf(counted: Counted): string {
    return createHmac('sha256', this.#key).update(textOf(counted)).digest('hex');
  }

  /**
   * Counts one try before anything is checked, in one statement, so that of many tries sent at the same moment only the free ones get through.
   * During a wait nothing is counted and the wait does not grow. Call it outside the transaction of the check: the count stays when the check fails.
   */
  async count(db: Db, counted: Counted, { free, withinSeconds }: TryRule, now: Date): Promise<Verdict> {
    const key = this.keyOf(counted);
    const at = now.toISOString();
    const { rows: [row] } = await db.query<{ count: number }>(
      `INSERT INTO team_tries AS t (key, count, last_at, wait_until, user_id) VALUES ($1, 1, $2::timestamptz, CASE WHEN $3::int <= 1 THEN $2::timestamptz + interval '30 seconds' END, $5)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN t.last_at <= $2::timestamptz - $4::int * interval '1 second' THEN 1 ELSE t.count + 1 END,
         last_at = $2::timestamptz,
         wait_until = CASE
           WHEN t.last_at <= $2::timestamptz - $4::int * interval '1 second' THEN CASE WHEN $3::int <= 1 THEN $2::timestamptz + interval '30 seconds' END
           WHEN t.count + 1 < $3::int THEN NULL
           ELSE $2::timestamptz + LEAST(${LONGEST_WAIT}, 30 * 2 ^ LEAST(t.count + 1 - $3::int, 10)) * interval '1 second' END
       WHERE t.wait_until IS NULL OR t.wait_until <= $2::timestamptz OR t.wait_until > $2::timestamptz + interval '${LONGEST_WAIT} seconds'
       RETURNING count`,
      [key, at, free, withinSeconds, personOf(counted)]);
    if (row) return { allowed: true, count: row.count };
    return { allowed: false, waitSeconds: Math.max(1, await this.waitOf(db, [counted], now)) };
  }

  /** The seconds that are left of the longest wait of these, or 0. */
  async waitOf(db: Db, counted: readonly Counted[], now: Date): Promise<number> {
    const { rows: [row] } = await db.query<{ until: Date | string | null }>(
      `SELECT max(wait_until) AS until FROM team_tries WHERE key = ANY($1::text[]) AND wait_until > $2::timestamptz AND wait_until <= $2::timestamptz + interval '${LONGEST_WAIT} seconds'`,
      [counted.map((c) => this.keyOf(c)), now.toISOString()]);
    return row?.until ? Math.ceil((new Date(row.until).getTime() - now.getTime()) / 1000) : 0;
  }

  /** A right answer: the count starts anew. */
  async forget(db: Db, counted: readonly Counted[]): Promise<void> {
    if (counted.length > 0) await db.query('DELETE FROM team_tries WHERE key = ANY($1::text[])', [counted.map((c) => this.keyOf(c))]);
  }

  /** After a reset or a new invitation: no wait that belongs to this person is left, at whichever browser it began. */
  async forgetPerson(db: Db, userId: string): Promise<void> {
    await db.query('DELETE FROM team_tries WHERE user_id = $1', [userId]);
  }

  /** A try that was right is not held against an address that many people share. */
  async giveBack(db: Db, counted: Counted): Promise<void> {
    await db.query('UPDATE team_tries SET count = count - 1, wait_until = NULL WHERE key = $1 AND count > 0', [this.keyOf(counted)]);
  }

  /**
   * True once in this many seconds for what is named, and for one of many who ask at the same moment: for telling somebody of
   * something that goes on, without telling them every time.
   */
  async once(db: Db, counted: Counted, everySeconds: number, now: Date): Promise<boolean> {
    const { rows } = await db.query(
      `INSERT INTO team_tries AS t (key, count, last_at, user_id) VALUES ($1, 0, $2::timestamptz, $4)
       ON CONFLICT (key) DO UPDATE SET last_at = $2::timestamptz WHERE t.last_at <= $2::timestamptz - $3::int * interval '1 second' OR t.last_at > $2::timestamptz
       RETURNING 1 AS first`,
      [this.keyOf(counted), now.toISOString(), everySeconds, personOf(counted)]);
    return rows.length > 0;
  }

  /**
   * Old rows go, and the table never grows beyond its limit: a stranger who makes up names can't fill the disk. A wait that still runs
   * is never taken away to make room, or making up names would be a way out of it.
   */
  async tidy(db: Db, now: Date): Promise<void> {
    const at = now.toISOString();
    const over = `(wait_until IS NULL OR wait_until <= $1::timestamptz OR wait_until > $1::timestamptz + interval '${LONGEST_WAIT} seconds')`;
    await db.query(`DELETE FROM team_tries WHERE last_at < $1::timestamptz - interval '1 day' AND ${over}`, [at]);
    await db.query(`DELETE FROM team_tries WHERE key IN (SELECT key FROM team_tries WHERE ${over} ORDER BY last_at DESC, key OFFSET $2::int)`, [at, MOST_ROWS]);
  }
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1)$/;
/** An IPv4 address inside an IPv6 one is the IPv4 address. */
export const plainAddress = (address: string | undefined): string => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address ?? '')?.[1] ?? address ?? '';
export const isThisComputer = (address: string | undefined): boolean => LOOPBACK.test(plainAddress(address));

/** 10.x, 172.16 to 172.31, 192.168.x, link-local and the private range of IPv6: where a proxy on the same server or in its inner network sits. */
export function isPrivateAddress(address: string | undefined): boolean {
  const plain = plainAddress(address);
  if (isThisComputer(plain)) return true;
  if (isIPv4(plain)) {
    const [a, b] = plain.split('.').map(Number) as [number, number];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return isIPv6(plain) && /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(plain);
}

/**
 * What tries are counted for per address: the address itself, or of an IPv6 address its first 64 bits, because one computer has many of those.
 * Null for this computer itself, which is never made to wait as an address: everything that a program on it sends comes from there.
 */
export function addressGroup(address: string | undefined): string | null {
  const plain = plainAddress(address);
  if (plain === '' || isThisComputer(plain)) return null;
  if (isIPv4(plain)) return plain;
  if (!isIPv6(plain)) return 'unknown';
  const [head = '', tail = ''] = plain.split('%')[0]!.toLowerCase().split('::');
  const [first, last] = [head.split(':').filter(Boolean), tail.split(':').filter(Boolean)];
  const groups = plain.includes('::') ? [...first, ...Array.from({ length: Math.max(0, 8 - first.length - last.length) }, () => '0'), ...last] : first;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
