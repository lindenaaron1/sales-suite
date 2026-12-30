import { existsSync } from 'node:fs';
import { readJoined, writeJoined } from './join.js';
import { fromText, sameMainComputer, WRONG_TEXT } from './text.js';

/** Words of the command line that belong to a computer that joins a team. */
export const isOfficeCommand = (word: string): boolean => word === 'join-text';

export interface OfficeCommandOptions {
  readonly say: (text: string) => void;
  readonly complain: (text: string) => void;
  readonly input: NodeJS.ReadableStream;
}

/** What the desktop program is told about a text for "Join a team", as one line of JSON. */
export type JoinTextAnswer =
  | { readonly ok: true; readonly name: string; /** The token of an invitation, for the page that opens next. Null: the person can sign in already. */ readonly once: string | null }
  | { readonly ok: false; readonly message: string };

async function all(input: NodeJS.ReadableStream, most = 100_000): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of input) {
    const bytes = typeof part === 'string' ? Buffer.from(part) : part as Buffer;
    size += bytes.length;
    if (size > most) return '';
    parts.push(bytes);
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * `node server.mjs join-text <file>`: reads the text that an admin sent from standard input, and writes down in the file which
 * main computer this program belongs to from now on. A file that is there already is only changed by a text of the same
 * main computer, which brings its new addresses. The text never stands in a command line or a log.
 * `join-text <file> --look` only reads: it says which main computer the text names and whether it could be used, writes
 * nothing, and never gives the token back. The desktop program asks the person with that name before it joins.
 */
export async function runOfficeCommand(_word: string, rest: readonly string[], { say, complain, input }: OfficeCommandOptions): Promise<number> {
  const [file, flag] = rest;
  if (!file || rest.length > 2 || (flag !== undefined && flag !== '--look')) { complain('Usage: join-text <file> [--look], with the text on standard input.'); return 2; }
  const answer = (given: JoinTextAnswer): number => { say(JSON.stringify(given)); return 0; };
  const read = fromText(await all(input));
  if ('wrong' in read) return answer({ ok: false, message: WRONG_TEXT[read.wrong] });
  const { once, ...connection } = read.connection;
  const before = existsSync(file) ? readJoined(file) : null;
  if (before && !sameMainComputer(before, connection)) {
    // The same team with another certificate: its admin made a new connection, or somebody else sends this text. Only leaving and joining again, which the person does knowingly, takes it.
    return answer({ ok: false, message: before.id === connection.id
      ? `This text does not fit the connection this computer has to the main computer ${before.name}. If your admin made a new connection, choose File, Leave the team, then join again with this text.`
      : `This text is for another team than the one this computer has joined (its main computer is ${before.name}). Leave that team first.` });
  }
  if (flag === '--look') return answer({ ok: true, name: connection.name, once: null });
  try {
    writeJoined(file, connection);
  } catch (error) {
    return answer({ ok: false, message: `The text is right, but it could not be written down on this computer (${(error as NodeJS.ErrnoException).code ?? 'unknown'}).` });
  }
  return answer({ ok: true, name: connection.name, once: once ?? null });
}
