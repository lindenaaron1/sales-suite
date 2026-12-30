import { createPgDatabase, type ClosableDatabase } from '@sales-suite/platform/db';
import { errorForLog } from '../http/errors.js';
import type { Core } from '../core/core.js';
import type { ServerSettings } from '../settings.js';
import { newClaimCode } from './invitations.js';
import { adminIdsOf, anAdminIsThere, invitationText, loginNameOf, nameOf, personById, personByLoginName, resetAdmin } from './people.js';
import { teamOf } from './state.js';

const COMMANDS = ['claim-code', 'reset-admin'] as const;
type Command = (typeof COMMANDS)[number];
export const isTeamCommand = (word: string | undefined): word is Command => (COMMANDS as readonly (string | undefined)[]).includes(word);

export interface TeamCommandWorld {
  readonly settings: () => ServerSettings;
  /** Opens the program as the server does, without listening anywhere. */
  readonly open: (settings: ServerSettings) => Promise<{ readonly core: Core; close(): Promise<void> }>;
  /** The database alone, for a command that needs nothing else. Without it the one of the settings is opened. */
  readonly database?: (settings: ServerSettings) => ClosableDatabase;
  readonly say: (line: string) => void;
  readonly complain: (line: string) => void;
}

const HOW = 'Usage: claim-code | reset-admin [sign-in name]';
export const ADMIN_THERE = 'This server has an admin already, so there is no code to claim it. An admin who can\'t sign in any more gets a new sign-in with the command reset-admin.';
const NO_TEAM_SERVER = 'This is not a server for a team (the setting TEAM_SERVER is not 1), or it has never been started. There is nothing to claim.';
const OURS = /^(These settings|This data was last used|The file "field-key"|A backup is being restored|The file "restoring.json")/;
const NO_TEAM = 'This program has no team, so there is no admin whose sign-in could be reset.';
export const NO_DATABASE = 'The database can\'t be reached, or it refuses the sign-in. Look at the setting DATABASE_URL, and whether the database is running.';

/** The database is not there, does not know the name or the password, or does not answer in time. */
function unreachable(error: unknown): boolean {
  const code = String((error as { readonly code?: unknown } | null)?.code ?? '');
  return ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', '28P01', '28000', '3D000'].includes(code) || (error instanceof Error && error.message.includes('timeout exceeded when trying to connect'));
}

/**
 * `claim-code`: a new code for the first admin of a server, for whoever can run a command on the server itself. Only the code goes to the
 * output, so that a script can pass it on; only its hash is kept, and the code before it stops. Ends with 3 when the server has an admin.
 */
async function claimCode({ settings, database, say, complain }: TeamCommandWorld): Promise<number> {
  const db = database ? database(settings()) : createPgDatabase({ connectionString: settings().databaseUrl, max: 1, connectionTimeoutMillis: 10_000, application_name: 'sales-suite-command' });
  try {
    const { rows: [table] } = await db.query<{ there: boolean }>("SELECT to_regclass('team_state') IS NOT NULL AS there");
    if (!table!.there || (await teamOf(db)).mode !== 'server') {
      complain(NO_TEAM_SERVER);
      return 2;
    }
    if (await anAdminIsThere(db)) {
      say(ADMIN_THERE);
      return 3;
    }
    say(await newClaimCode(db, new Date()));
    return 0;
  } finally {
    await db.close();
  }
}

/**
 * `reset-admin [sign-in name]`: for an admin who lost their password and their phone. It works on the computer or server itself and never
 * over the network. The admin is out everywhere, and one invitation is shown that lets them choose a new password and set up a new
 * authenticator. Without a name it takes the only admin, or lists them.
 */
async function resetAnAdmin(words: readonly string[], { settings, open, say, complain }: TeamCommandWorld): Promise<number> {
  const { core, close } = await open(settings());
  try {
    const { db } = core;
    if ((await teamOf(db)).mode === 'solo') {
      complain(NO_TEAM);
      return 1;
    }
    const admins = await adminIdsOf(db);
    const named = words[0] === undefined ? null : await personByLoginName(db, loginNameOf(words[0]));
    const person = named ?? (words[0] === undefined && admins.length === 1 ? await personById(db, admins[0]!) : null);
    if (!person || !admins.includes(person.userId)) {
      complain(words[0] === undefined ? 'Name the admin whose sign-in is to be reset: reset-admin <sign-in name>' : 'Nobody with this sign-in name is an admin who is switched on.');
      for (const id of admins) complain(`  ${(await personById(db, id))?.loginName}  (${await nameOf(core, db, id)})`);
      return 1;
    }
    const { token, expires, loginName } = await resetAdmin(core, person.userId);
    say(`The sign-in of ${loginName} is reset. They are signed out everywhere, and their old password, authenticator and recovery codes are worth nothing.`);
    say(`This invitation lets them choose a new password and set up a new authenticator. It works once, until ${expires.toISOString().replace('T', ' ').slice(0, 16)} UTC:`);
    say('');
    say(await invitationText(core, db, token));
    return 0;
  } finally {
    await close();
  }
}

/** Runs a command about the team for whoever sits at this computer, and gives the exit code: 0 done, 1 not done, 2 wrong words, 3 nothing to claim. */
export async function runTeamCommand(command: Command, words: readonly string[], world: TeamCommandWorld): Promise<number> {
  if (words.length > (command === 'reset-admin' ? 1 : 0) || words.some((word) => word.startsWith('--'))) {
    world.complain(HOW);
    return 2;
  }
  try {
    return await (command === 'claim-code' ? claimCode(world) : resetAnAdmin(words, world));
  } catch (error) {
    // Settings that are missing are said in words of our own; anything else goes to whoever helps, without a value of the database.
    if (error instanceof Error && OURS.test(error.message)) world.complain(error.message);
    else if (unreachable(error)) world.complain(NO_DATABASE);
    else world.complain(`The command could not be done, because of an error inside the program. Nothing was changed. For whoever helps: ${JSON.stringify(errorForLog(error))}`);
    return 1;
  }
}
