import { resolve } from 'node:path';
import { createPgDatabase } from '@sales-suite/platform/db';
import { errorForLog } from '../http/errors.js';
import type { ServerSettings } from '../settings.js';
import { exists } from './disk.js';
import { BackupProblem, bytesInWords, type Contents } from './format.js';
import { checkBackup, restoreBackup, type Restored } from './restore.js';
import { settle } from './changeover.js';
import { writeBackup } from './write.js';

export interface CommandWorld {
  /** Read only when a command needs them: a check needs no database. */
  readonly settings: () => ServerSettings;
  readonly say: (line: string) => void;
  readonly complain: (line: string) => void;
  readonly signal?: AbortSignal;
}

const HOW = `Use one of these:
  backup <file.zip>     writes everything into one file, while the program may go on running; --replace: also over an older file
  check <file.zip>      reads a backup and says whether it is whole and what is in it
  restore <file.zip>    puts a backup in the place of the data; the program must be stopped
                        --admin=<sign-in name>: for a team, the only admin who may sign in before the list of people was looked at;
                        needed on a server when the backup has more than one admin, and check names them`;

const COMMANDS = ['backup', 'check', 'restore'] as const;
type Command = (typeof COMMANDS)[number];
/** Null: the words are not about backups. */
export const isBackupCommand = (word: string | undefined): word is Command => (COMMANDS as readonly (string | undefined)[]).includes(word);

const GUARD = 'Keep this file where only you can get at it: whoever has it can read everything in it, and it holds the passwords (scrambled) and the key of the encrypted fields.';

function about({ version, madeAt, team, tables, parts, missing, leftOut }: Contents): string[] {
  const rows = tables.filter((t) => t.name.startsWith('o_')).reduce((sum, t) => sum + t.rows, 0);
  const files = parts.filter((p) => p.name.startsWith('data/files/')).length;
  return [
    `Made ${madeAt.replace('T', ' ').slice(0, 16)} UTC with version ${version}${team?.name ? `, team "${team.name}"` : ''}: ${rows.toLocaleString('en-US')} records and ${files.toLocaleString('en-US')} files.`,
    ...(missing.length > 0 ? [`${missing.length} files that records speak of were not in the data folder when it was made, so they are not in it.`] : []),
    ...(leftOut.length > 0 ? [`Not taken along, because Sales Suite didn't make them: ${leftOut.slice(0, 10).join(', ')}${leftOut.length > 10 ? ` and ${leftOut.length - 10} more` : ''}.`] : []),
  ];
}

/** What a restore does to the sign-in of a team, for whoever did it. */
function aboutPeople({ team, madeAt, closed }: Restored): string[] {
  // The data of one person holds nobody's password.
  if (!team || team.mode === 'solo') return [];
  const then = `Everybody has the password, the authenticator and the role they had when the backup was made (${madeAt.replace('T', ' ').slice(0, 16)} UTC), and whoever was switched off since is on again. Sessions, invitations and AI keys are gone and have to be made anew.`;
  if (!closed) return [then];
  if (closed.admins.length === 0) return [then, 'No admin of this backup can sign in, and until one has looked at the list of people nobody else can. The command reset-admin gives an admin a new sign-in.'];
  const who = closed.named !== null ? closed.named : closed.mode === 'office' ? 'an admin' : `an admin (${closed.admins.join(', ')})`;
  const where = closed.mode === 'office' ? ' on this computer, in Sales Suite itself,' : '';
  return [then, `Nobody else can sign in until ${who} has signed in${where} and looked at the list of people that the program shows then.`];
}

/** Runs `backup`, `check` or `restore` and gives the exit code: 0 done, 1 not done, 2 wrong words. */
export async function runBackupCommand(command: Command, words: readonly string[], { settings, say, complain, signal }: CommandWorld): Promise<0 | 1 | 2> {
  const replace = words.includes('--replace');
  const admins = words.filter((w) => w.startsWith('--admin=')).map((w) => w.slice('--admin='.length));
  const names = words.filter((w) => !w.startsWith('--'));
  if (names.length !== 1 || words.length !== names.length + (replace ? 1 : 0) + admins.length || (replace && command !== 'backup') || admins.length > (command === 'restore' ? 1 : 0) || admins[0] === '') {
    complain(HOW);
    return 2;
  }
  const file = resolve(names[0]!);
  const step = (text: string): void => say(`${text}...`);
  try {
    if (command === 'check') {
      const { contents, bytes, unpacked, admins } = await checkBackup(file);
      // The last line is read by scripts too: the sign-in names with a comma and a space between them, and nothing behind.
      for (const line of [`This backup is whole (${bytesInWords(bytes)}, ${bytesInWords(unpacked)} unpacked).`, ...about(contents), ...(admins.length > 0 ? [`Admins who can sign in: ${admins.join(', ')}`] : [])]) say(line);
    } else if (command === 'backup') {
      const { databaseUrl, dataFolder } = settings();
      if (!replace && await exists(file)) throw new BackupProblem(`"${file}" is there already. Choose another name, or add --replace.`);
      const db = createPgDatabase({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 10_000, application_name: 'sales-suite-backup' });
      try {
        const { bytes, contents } = await writeBackup({ db, dataFolder }, file, { step, ...(signal && { signal }) });
        for (const line of [`The backup is ready: ${file} (${bytesInWords(bytes)}).`, ...about(contents), GUARD]) say(line);
      } finally {
        await db.close();
      }
    } else {
      const { databaseUrl, dataFolder, teamServer } = settings();
      const restored = await restoreBackup(file, { databaseUrl, dataFolder, teamServer, admin: admins[0] ?? null }, step);
      for (const line of ['The backup is restored.', ...about(restored), ...aboutPeople(restored), 'Start Sales Suite now.']) say(line);
    }
    return 0;
  } catch (error) {
    const nothing = command === 'restore' ? ' Your data is as it was before.' : '';
    // Settings that are missing are said in words of our own too.
    if (error instanceof BackupProblem || (error instanceof Error && /^(These settings|This data was last used|The file "field-key")/.test(error.message))) complain(`${error.message}${/finishes the rest by itself/.test(error.message) ? '' : nothing}`);
    else if (signal?.aborted) complain('Stopped. Nothing was written.');
    else complain(`${command === 'backup' ? 'The backup could not be made' : command === 'check' ? 'The backup could not be checked' : 'The backup could not be restored'}, because of an error inside the program.${nothing} For whoever helps: ${JSON.stringify(errorForLog(error))}`);
    return 1;
  }
}

/** Before the server opens its data: finishes or undoes a restore that a power cut ended. */
export const settleRestore = ({ databaseUrl, dataFolder }: ServerSettings): ReturnType<typeof settle> => settle({ databaseUrl, dataFolder });
