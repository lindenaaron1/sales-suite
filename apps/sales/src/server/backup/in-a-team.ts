import type { Db } from '@sales-suite/platform';
import type { OfficeView } from '@sales-suite/platform/team-api';
import type { Core } from '../core/core.js';
import type { SalesUser } from '../core/users.js';
import { BackupProblem } from './format.js';
import { closeAfterRestore, NoSuchAdmin, type Closed } from '../team/after-restore.js';
import { adminIdsOf, loginNameOf } from '../team/people.js';
import { settleMode, teamOf } from '../team/state.js';

// What a backup asks the team.

/**
 * A restored team gets the way in that fits the place it is restored to: over the internet only on a server that was set up for it
 * (`TEAM_SERVER=1`), and there always. Anywhere else a team from such a server becomes one in an office, so everybody still signs in.
 */
export async function setModeFor(db: Db, teamServer: boolean): Promise<void> {
  const { rows: [table] } = await db.query<{ there: boolean }>("SELECT to_regclass('team_state') IS NOT NULL AS there");
  if (!table!.there) return;
  await settleMode(db, teamServer, new Date());
}

export type { Closed };

const noSuchAdmin = (name: string, admins: readonly string[], cause?: unknown): BackupProblem =>
  new BackupProblem(`Nobody with the sign-in name "${name}" is an admin of this backup who can sign in. ${admins.length > 0 ? `Its admins: ${admins.join(', ')}.` : 'It has no admin who can sign in: restore it without --admin, then use the command reset-admin.'}`, { cause });

function severalAdmins(admins: readonly string[]): BackupProblem {
  const words = admins.map((name) => `--admin=${name}`);
  return new BackupProblem(`This backup has more than one admin who can sign in: ${admins.join(', ')}. One of them must be named, because whoever was switched off since the backup was made is on again in it, and only the named admin signs in before the list of people was looked at. Type the command again with ${words.slice(0, -1).join(', ')} or ${words.at(-1)} behind the file.`);
}

/**
 * Asked before a restore makes anything, with the admins of the backup who can sign in. On a server for a team, where everybody signs
 * in over the internet, one of several admins must be named: whoever was switched off since the backup was made is on again in it,
 * and must not be the one who decides who comes back. `admin`: the sign-in name that was given, or null.
 */
export function refuseBeforeRestore(admins: readonly string[], teamServer: boolean, admin: string | null): void {
  if (admin !== null && !admins.includes(loginNameOf(admin))) throw noSuchAdmin(admin, admins);
  if (teamServer && admin === null && admins.length > 1) throw severalAdmins(admins);
}

/**
 * A restored team has the passwords, authenticators and roles of the backup's day, and whoever was switched off since is on again.
 * So its sign-in is closed to everybody but an admin until an admin has looked at the list of people. `admin`: the sign-in name of the
 * only admin who may sign in first. Null: nothing was closed, because the data is of one person or of a team without people.
 */
export async function closeTeamAfter(core: Core, madeAt: string, admin: string | null): Promise<Closed | null> {
  let closed: Closed | null;
  try {
    closed = await closeAfterRestore(core, madeAt, admin);
  } catch (error) {
    if (!(error instanceof NoSuchAdmin)) throw error;
    throw noSuchAdmin(admin ?? '', error.admins, error);
  }
  // Asked once more on the restored data itself, which is thrown away when this fails.
  if (closed?.mode === 'server' && closed.named === null && closed.admins.length > 1) throw severalAdmins(closed.admins);
  return closed;
}

/** Who may make and set up backups: admins, and alone the owner. */
export const mayBackUp = (user: SalesUser): boolean => user.rights.all;

/** Who hears of a daily backup that could not be made. */
export const adminIds = async (core: Core): Promise<readonly string[]> => ((await teamOf(core.db)).mode === 'solo' ? [(await core.users.owner(core.db)).id] : adminIdsOf(core.db));

/** The answer of the page about the office, with the backups in it. */
export const officeView = (core: Core): Promise<OfficeView> => core.office.view();
