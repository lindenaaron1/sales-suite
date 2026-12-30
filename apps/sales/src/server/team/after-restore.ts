import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import type { Db } from '@sales-suite/platform';
import type { AfterRestoreView } from '@sales-suite/platform/team-api';
import type { Core } from '../core/core.js';
import { notify } from '../core/notices.js';
import { writeLog } from './log.js';
import { adminIdsOf, adminsWhoCanSignIn, loginNameOf, nameOf, peopleOf, personById, personByLoginName, switchOff, type By } from './people.js';
import { rightsOf } from './rights.js';
import { ONLY_ADMINS } from './sign-in-errors.js';
import { keepTeamSetting, teamOf, type Team } from './state.js';

// A backup brings back the people as they were on its day: their passwords, authenticators and roles, and whoever was switched off
// since is on again. So a restored team lets in nobody but an admin until an admin has looked at who can sign in.

/** Kept with the team's settings while the sign-in is closed. */
const RESTORED = 'restored';

export interface Restored {
  readonly at: string;
  /** When the backup was made. */
  readonly madeAt: string;
  /** On a server: the one admin who may sign in first, when the restore named one. */
  readonly admin: string | null;
}

export function restoredOf({ settings }: Pick<Team, 'settings'>): Restored | null {
  const kept = settings[RESTORED];
  if (kept === null || typeof kept !== 'object' || Array.isArray(kept)) return null;
  const { at, madeAt, admin } = kept as { readonly at?: unknown; readonly madeAt?: unknown; readonly admin?: unknown };
  return typeof at === 'string' && typeof madeAt === 'string' ? { at, madeAt, admin: typeof admin === 'string' ? admin : null } : null;
}

/** A time as a person reads it in a sentence: `2026-12-28 05:32 UTC`. */
const inWords = (iso: string): string => `${iso.replace('T', ' ').slice(0, 16)} UTC`;

export interface Closed {
  readonly mode: 'office' | 'server';
  /** The sign-in names of the admins who can sign in. */
  readonly admins: readonly string[];
  /** The sign-in name of the one admin who may sign in first, when one was named. */
  readonly named: string | null;
}

/** The sign-in name does not belong to an admin of the backup who can sign in. Nothing was changed. */
export class NoSuchAdmin extends Error {
  override readonly name = 'NoSuchAdmin';

  constructor(readonly admins: readonly string[]) {
    super('Nobody with this sign-in name is an admin who can sign in.');
  }
}

/**
 * Called by the restore, on the restored data, before it takes the place of the present data. Closes the sign-in of a team to
 * everybody but an admin, writes it in the history and tells the admins. `adminName`: on a server, the only admin who may sign in
 * first. Null: the data is of one person, or of a team with nobody in it, and nothing is closed.
 */
export async function closeAfterRestore(core: Core, madeAt: string, adminName: string | null, now = new Date()): Promise<Closed | null> {
  const { db } = core;
  const team = await teamOf(db);
  if (team.mode === 'solo') return null;
  const ready = await adminsWhoCanSignIn(db);
  const names = (await Promise.all(ready.map((id) => personById(db, id)))).map((person) => person!.loginName).sort();
  const named = adminName === null ? null : await personByLoginName(db, loginNameOf(adminName));
  if (adminName !== null && (!named || !ready.includes(named.userId))) throw new NoSuchAdmin(names);
  // Nothing that lets somebody in without their password comes back, whatever the file held.
  for (const table of ['team_sessions', 'team_invitations', 'team_ai_keys', 'team_tries']) await db.query(`DELETE FROM ${table}`);
  // Whoever had a password but no authenticator yet joins with a new invitation: their password alone lets them set one up otherwise.
  await db.query('UPDATE team_people SET set_up_until = NULL, otp_pending = NULL, otp_pending_at = NULL');
  const { rows: [people] } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM team_people WHERE state <> 'off'");
  if (people!.n === 0) return null;

  await keepTeamSetting(db, RESTORED, { at: now.toISOString(), madeAt, admin: named?.userId ?? null });
  const when = inWords(madeAt);
  await writeLog(db, {
    at: now, who: null, what: 'restored',
    text: `The backup of ${when} was restored. Passwords, authenticators, roles and who is switched off are as they were then. Sessions, invitations and keys for AI programs ended. Until an admin has looked at the list of people, nobody else signs in.`,
  });
  for (const userId of await adminIdsOf(db)) {
    await notify(db, now, {
      userId, title: 'A backup was restored', href: '/settings/people',
      text: `The backup of ${when} was restored. Everybody has the password, the authenticator and the role they had then, and whoever was switched off since is on again. Invitations and keys for AI programs have to be made anew.`,
    });
  }
  return { mode: team.mode, admins: names, named: named?.loginName ?? null };
}

/**
 * Refuses whoever may not sign in yet after a restore, with a sentence that says what has to happen first. It is asked after the
 * password and the code were right, so it tells a stranger nothing.
 */
export async function refuseAfterRestore(core: Core, db: Db, userId: string, { here }: { readonly here?: boolean }): Promise<void> {
  const team = await teamOf(db);
  const restored = restoredOf(team);
  if (!restored) return;
  if (!(await rightsOf(db, userId)).all) throw new Refusal(403, 'A backup was restored. Until an admin has looked at the list of people, nobody else can sign in. Ask an admin, then try again.');
  if (restored.admin !== null && restored.admin !== userId) throw new Refusal(403, `A backup was restored. Until ${await nameOf(core, db, restored.admin)} has looked at the list of people, nobody else can sign in.`);
  // In an office the backup was restored at the main computer, and whoever did it sits there.
  if (team.mode === 'office' && here !== true) {
    throw new Refusal(403, 'A backup was restored on the main computer. An admin signs in there first, in Sales Suite itself, and looks at the list of people. After that you can sign in here again.');
  }
}

/** For the admin who is in: who can sign in again. Null when nothing was restored, or an admin has looked already. */
export async function afterRestore(core: Core): Promise<AfterRestoreView | null> {
  const restored = restoredOf(await teamOf(core.db));
  if (!restored) return null;
  return { backupMadeAt: restored.madeAt, restoredAt: restored.at, people: (await peopleOf(core, core.db)).filter(({ state }) => state !== 'off') };
}

/**
 * Who the admin named to be switched off: a list of ids, which may be empty. Anything else, also no list at all, is refused and opens
 * nothing, because what can't be read must not count as "nobody". An id that nobody has is found out later, by the change itself.
 */
export function namedOff(off: unknown): readonly string[] {
  if (!Array.isArray(off) || off.length > 10_000 || !off.every((id): id is string => typeof id === 'string' && id !== '' && id.length <= 64)) {
    throw new BadInput('Say who is to be switched off, as a list of their ids. An empty list switches nobody off.');
  }
  return [...new Set(off)];
}

/**
 * The admin has looked at the people. Whoever they name is switched off, and then the sign-in is open to everybody else again.
 * Somebody who can't be switched off, such as the only admin, stops it: nothing opens until the list is right.
 */
export async function lookedAtPeople(core: Core, off: unknown, by: By): Promise<{ readonly switchedOff: number }> {
  const { db } = core;
  const ids = namedOff(off);
  if (!restoredOf(await teamOf(db))) throw new Refusal(409, 'There is nothing to look at: no backup was restored, or an admin has looked at the people already.');
  if (by.id !== null && ids.includes(by.id)) throw new BadInput('You can\'t switch yourself off here.');
  // Everybody who is named must be there, before anybody is switched off.
  const named = await Promise.all(ids.map((id) => personById(db, id)));
  if (named.some((person) => person === null)) throw notFound('This person');
  let switchedOff = 0;
  for (const person of named) {
    if (person!.state === 'off') continue;
    await switchOff(core, person!.userId, null, by);
    switchedOff += 1;
  }
  await db.transaction(async (tx) => {
    if (by.id === null || !(await rightsOf(tx, by.id)).all) throw new Refusal(403, ONLY_ADMINS);
    const restored = restoredOf(await teamOf(tx));
    // Two admins at the same moment: one of them opens it.
    const { rows } = await tx.query('DELETE FROM team_settings WHERE key = $1 RETURNING 1 AS gone', [RESTORED]);
    if (!restored || rows.length === 0) return;
    const { rows: [left] } = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM team_people WHERE state <> 'off'");
    await writeLog(tx, {
      at: core.now(), who: by.id, what: 'restored', address: by.address,
      text: `${by.name} looked at the people after the restore of the backup of ${inWords(restored.madeAt)}: ${left!.n} can sign in again${switchedOff > 0 ? `, ${switchedOff} ${switchedOff === 1 ? 'was' : 'were'} switched off` : ''}. The sign-in is open to everybody again.`,
    });
  });
  return { switchedOff };
}
