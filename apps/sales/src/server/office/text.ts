import { createHash, X509Certificate } from 'node:crypto';
import { isIPv4 } from 'node:net';

/**
 * What the text for "Join a team" holds. It is no secret apart from `once`: the certificate is the public half, and
 * the id only keeps strangers in the network from finding the sign-in. Whoever has it still has to sign in.
 */
export interface Connection {
  readonly v: 1;
  /** The random id of the team. */
  readonly id: string;
  /** The certificate of the main computer (DER, base64). A joining program talks to no computer that can't prove it has this one's key. */
  readonly cert: string;
  /** The addresses the main computer had last. */
  readonly at: readonly string[];
  /** The main computer's name. */
  readonly name: string;
  readonly port: number;
  /** The version of the program on the main computer. */
  readonly program: string;
  /** For a new person: the token of their invitation, which works once. */
  readonly once?: string;
}

const START = 'SalesSuiteTeam';
const FORMAT = 1;
const LINE = 72;
const sumOf = (body: string): string => createHash('sha256').update(body).digest('hex').slice(0, 8);

/**
 * The text an admin copies and sends. Plain letters, figures, `+` and `/` only, in short lines, so that it survives
 * an e-mail and a chat. A check sum at the end tells a text that was cut or changed.
 */
export function toText(connection: Connection): string {
  const { v, id, cert, at, name, port, program, once } = connection;
  // The token comes last and stays a plain text value.
  const body = Buffer.from(JSON.stringify({ v, id, cert, at, name, port, program, ...(once !== undefined && { once }) }), 'utf8').toString('base64').replace(/=+$/, '');
  return `${START}${FORMAT}/${body}/${sumOf(body)}/end`.replace(new RegExp(`(.{${LINE}})`, 'g'), '$1\n').trimEnd();
}

export type WrongText = 'cut' | 'not-ours' | 'newer';

/** One plain sentence for a text that can't be used. */
export const WRONG_TEXT: Readonly<Record<WrongText, string>> = {
  cut: 'Part of this text is missing or changed. Copy it again, from the first sign to the last.',
  'not-ours': "This isn't a text for joining a team. Ask the admin of your team for it.",
  newer: 'This text comes from a newer version of Sales Suite. Install the newest version, then try again.',
};

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most;

function connectionOf(value: unknown): Connection | null {
  if (typeof value !== 'object' || value === null) return null;
  const { v, id, cert, at, name, port, program, once } = value as Record<string, unknown>;
  if (v !== FORMAT || !isText(id, 100) || !/^[\w.~+/=-]{8,}$/.test(id) || !isText(cert, 4000) || !isText(name, 200) || !isText(program, 40)) return null;
  if (!Array.isArray(at) || at.length > 16 || !at.every((one) => typeof one === 'string' && isIPv4(one))) return null;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  if (once !== undefined && (!isText(once, 200) || !/^[\w.~+/=-]+$/.test(once))) return null;
  try { new X509Certificate(Buffer.from(cert, 'base64')); } catch { return null; }
  return { v: FORMAT, id, cert, at: at as string[], name, port, program, ...(once !== undefined && { once }) };
}

/**
 * Reads the text as a person pasted it: with line breaks, the marks of a quoted e-mail, quotation marks, invisible
 * signs and other words around it.
 */
export function fromText(text: string): { readonly connection: Connection } | { readonly wrong: WrongText } {
  // A mail program may end each line with "=", and a chat may put a bullet or a dash before it. None of these signs is part of a text.
  const clean = text.normalize('NFKC').replace(/=\r?\n/g, '').replace(/[\s>|*"'`=\-\u00ad\u00b7\u2010-\u2015\u2022\u2023\u2043\u200b-\u200d\u2060\ufeff]/g, '');
  // The word alone can stand in a sentence before the text, as in "copy it from SalesSuiteTeam to end": the text begins where its number follows.
  const from = clean.search(new RegExp(`${START}\\d+/`));
  if (from < 0) return { wrong: clean.includes(START) ? 'cut' : 'not-ours' };
  const found = /^SalesSuiteTeam(\d+)\/([A-Za-z0-9+/]+)\/([0-9a-f]{8})\/end/.exec(clean.slice(from));
  if (!found) return { wrong: 'cut' };
  const [, format, body, sum] = found as unknown as [string, string, string, string];
  if (Number(format) > FORMAT) return { wrong: 'newer' };
  if (Number(format) !== FORMAT || sumOf(body) !== sum) return { wrong: 'cut' };
  let value: unknown = null;
  try { value = JSON.parse(Buffer.from(body, 'base64').toString('utf8')); } catch { return { wrong: 'cut' }; }
  const connection = connectionOf(value);
  return connection ? { connection } : { wrong: 'cut' };
}

/** The certificate in the text, as Node's TLS wants it. */
export const pemOf = (cert: string): string => `-----BEGIN CERTIFICATE-----\n${(cert.match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`;

/** Do two texts name the same main computer: the same team, proven by the same certificate? */
export const sameMainComputer = (a: Pick<Connection, 'id' | 'cert'>, b: Pick<Connection, 'id' | 'cert'>): boolean => a.id === b.id && a.cert === b.cert;
