import { BackupProblem, tablePart } from './format.js';
import type { BackupFile } from './zip-read.js';

// Who of the people in a backup is an admin who can sign in, read from the file itself: a check has no database, and a restore asks
// before it makes anything.

const LETTERS: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

/** One value as PostgreSQL writes it into a line of text: `\N` is nothing, and a backslash stands before what would end the value. */
function valueOf(written: string): string | null {
  if (written === '\\N') return null;
  return written.replace(/\\(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|([\s\S]))/g, (_all, octal?: string, hex?: string, letter?: string) =>
    (octal !== undefined ? String.fromCharCode(Number.parseInt(octal, 8)) : hex !== undefined ? String.fromCharCode(Number.parseInt(hex, 16)) : LETTERS[letter!] ?? letter!));
}

/** Gives the named columns of every row of a table in the file. A table without rows in the file gives none. */
async function eachRow(opened: BackupFile, table: string, columns: readonly string[], take: (values: readonly (string | null)[]) => void): Promise<void> {
  const shape = opened.contents.tables.find((t) => t.name === table);
  const part = opened.contents.parts.find((p) => p.name === tablePart(table));
  if (!shape || !part) return;
  const at = columns.map((name) => shape.columns.findIndex((c) => c.name === name));
  if (at.includes(-1)) throw new BackupProblem(`This backup is damaged or was changed: the table ${table} is not the one its version has. Use another backup.`);
  let begun: Buffer[] = [];
  await opened.read(part, null, (piece) => {
    let from = 0;
    // One row is one line: a line break inside a text is written as `\n`.
    for (let end = piece.indexOf(10); end >= 0; end = piece.indexOf(10, from)) {
      const values = Buffer.concat([...begun, piece.subarray(from, end)]).toString('utf8').split('\t');
      take(at.map((i) => valueOf(values[i] ?? '\\N')));
      begun = [];
      from = end + 1;
    }
    if (from < piece.length) begun.push(Buffer.from(piece.subarray(from)));
  });
}

/**
 * The sign-in names of the admins in a backup who can sign in, sorted: whoever holds a role with every right, is active, and has a
 * password and an authenticator. The same people the program itself would name on the restored data.
 */
export async function adminsIn(opened: BackupFile): Promise<readonly string[]> {
  const adminRoles = new Set<string>();
  await eachRow(opened, 'team_roles', ['id', 'admin'], ([id, admin]) => {
    if (id != null && admin === 't') adminRoles.add(id);
  });
  const names: string[] = [];
  await eachRow(opened, 'team_people', ['login_name', 'role_id', 'state', 'password_hash', 'otp_secret'], ([name, role, state, password, secret]) => {
    if (name != null && role != null && adminRoles.has(role) && state === 'active' && password !== null && secret !== null) names.push(name);
  });
  return names.sort();
}
