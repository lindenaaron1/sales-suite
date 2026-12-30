import { randomBytes } from 'node:crypto';
import { BadInput, Refusal } from '@sales-suite/app-builder';
import type { Json } from '@sales-suite/platform';
import type { EarlierPerson, TurningOnView } from '@sales-suite/platform/team-api';
import { aiIntoTeam, aiOutOfTeam } from '../core/ai.js';
import type { Core } from '../core/core.js';
import { CURRENCY_SETTING, type SalesUser } from '../core/users.js';
import { writeLog } from './log.js';
import { addressFor, minutesOff, newRecoveryCodes, newSecret, stepOfCode } from './otp.js';
import { adminsWhoCanSignIn, fullName, peopleOfBefore, personByLoginName, putOff, takeTurns } from './people.js';
import { rightsOf } from './rights.js';
import { LIFE_MS } from './sessions.js';
import { makeFirstAdmin, NAME_TAKEN, proveAgain, readFirstAdmin, type Entered, type FirstAdmin, type Visit } from './sign-in.js';
import { CODE_NOT_RIGHT, ONLY_ADMINS } from './sign-in-errors.js';
import { keepTeamSetting, newTeamId, TEAM_CURRENCY, TEAM_ZONE, teamOf } from './state.js';

const ON_ALREADY = 'Team mode is on already.';
const NOT_HERE = 'A team in an office is turned on in the Sales Suite program that was installed on the main computer. A server gets its team with the setting TEAM_SERVER.';
const NO_KEY = 'This program has no key for encrypted fields, so it can\'t keep what a team needs to sign in.';
const SERVER_STAYS = 'A server for a team stays one. To go back to one person, restore its backup into an installed Sales Suite.';

const NOT_STARTED = 'Turning team mode on was not started, or it took too long. Start it again.';
const OTHER_START = 'Turning team mode on was started once more, in another window, and only the last start counts. Go on there, or start it again here.';
const CODE_FIRST = 'Type a code from your authenticator app first.';
const TOO_MANY_CODES = 'Too many codes were not right. Start turning team mode on again, and scan the new picture with your authenticator app.';
/** As long as a person has for setting up an authenticator anywhere. */
const START_LASTS_MS = LIFE_MS['set-up'];
const MOST_WRONG_CODES = 10;

/**
 * A team that is being turned on. It lives in this process and nowhere else until its first admin has an authenticator that works
 * and has seen their recovery codes: whoever leaves before that still has the program of one person, with nothing changed.
 */
interface Start {
  /** Given to the page that began it and asked back with the two steps that follow, so that no other window finishes what this one began. */
  readonly id: string;
  readonly ownerId: string;
  /** The names of the form. Of the password only the hash is kept. */
  readonly first: Omit<FirstAdmin, 'password'>;
  /** Of the password. */
  readonly hash: string;
  readonly secret: string;
  /** People of a team before who may sign in again. */
  readonly again: ReadonlySet<string>;
  readonly at: number;
  wrongCodes: number;
  /** From the first right code on: its step, and what is kept of the recovery codes that were shown. */
  ready: { readonly step: number; readonly recoveryHashes: readonly string[] } | null;
}

/** One at a time: a new start takes the place of the one before. */
const starts = new WeakMap<Core, Start>();

function startOf(core: Core, owner: Pick<SalesUser, 'id'>, id: unknown): Start {
  const start = starts.get(core);
  const age = start ? core.now().getTime() - start.at : -1;
  if (!start || start.ownerId !== owner.id || age < 0 || age >= START_LASTS_MS) {
    starts.delete(core);
    throw new BadInput(NOT_STARTED);
  }
  if (id !== start.id) throw new Refusal(409, OTHER_START);
  return start;
}

async function mayTurnOn(core: Core): Promise<void> {
  if ((await teamOf(core.db)).mode !== 'solo') throw new Refusal(409, ON_ALREADY);
  if (!core.office.canTurnOn) throw new Refusal(409, NOT_HERE);
  if (!core.team.hasKey) throw new Refusal(409, NO_KEY);
}

/** The people of a team before, for the page that turns a team on. Nobody in a program that never had a team, and nobody in a team. */
export async function earlierPeople(core: Core, owner: Pick<SalesUser, 'id'>): Promise<EarlierPerson[]> {
  return (await teamOf(core.db)).mode === 'solo' ? peopleOfBefore(core, core.db, owner.id) : [];
}

/**
 * The first of three steps that turn the program of one person into the main computer of an office: the form of the first admin is
 * read and their authenticator gets its secret. Nothing is written yet. `again` names the people of a team before who may sign in again.
 */
export async function turnOn(core: Core, body: { readonly team?: unknown; readonly name?: unknown; readonly loginName?: unknown; readonly password?: unknown; readonly again?: unknown }, owner: SalesUser): Promise<TurningOnView> {
  await mayTurnOn(core);
  const { db } = core;
  const own = (await core.platform.records.get(core.systemContext('job', db), 'User', owner.id))?.values;
  const { password, ...first } = await readFirstAdmin(core, body, ['Email', 'Username', 'Alias', 'FirstName', 'LastName'].map((field) => String(own?.[field] ?? '')));
  const taken = await personByLoginName(db, first.loginName);
  if (taken && taken.userId !== owner.id) throw new BadInput(NAME_TAKEN);
  const again = new Set(Array.isArray(body.again) ? body.again.filter((id): id is string => typeof id === 'string').slice(0, 10_000) : []);
  const hash = await core.team.passwords.hash(password);
  const secret = newSecret();
  const start: Start = { id: randomBytes(16).toString('base64url'), ownerId: owner.id, first, hash, secret, again, at: core.now().getTime(), wrongCodes: 0, ready: null };
  starts.set(core, start);
  // Whoever stops half way leaves nothing behind in this process either.
  setTimeout(() => { if (starts.get(core) === start) starts.delete(core); }, START_LASTS_MS).unref();
  return { address: addressFor(secret, first.loginName, first.team), secret, start: start.id };
}

/**
 * The second step: the first code of the app shows that the authenticator works. The recovery codes are made and given to be shown.
 * Still nothing is written. A page that asks twice gets new codes for a new right code; only the last ones count.
 */
export async function confirmTurningOn(core: Core, typed: unknown, id: unknown, owner: SalesUser): Promise<readonly string[]> {
  await mayTurnOn(core);
  const start = startOf(core, owner, id);
  const now = core.now();
  const code = typeof typed === 'string' && typed.length <= 100 ? typed : '';
  const step = stepOfCode(start.secret, code, now);
  if (step === null) {
    start.wrongCodes += 1;
    if (start.wrongCodes >= MOST_WRONG_CODES) {
      starts.delete(core);
      throw new BadInput(TOO_MANY_CODES);
    }
    const off = minutesOff(start.secret, code, now);
    throw new BadInput(off === null ? CODE_NOT_RIGHT : `Your phone and this computer differ by about ${off} ${off === 1 ? 'minute' : 'minutes'}. Set the time on both to automatic, then try a new code.`);
  }
  const { codes, hashes } = newRecoveryCodes();
  start.ready = { step: Math.max(step, start.ready?.step ?? 0), recoveryHashes: hashes };
  return codes;
}

/**
 * The third step, after the recovery codes were shown: now the team is on. The person who does it becomes the first admin with the
 * User record they have, so every record keeps its owner, and they are signed in. From this moment every request needs a sign-in, on
 * this computer too, and the door for the other computers opens.
 */
export async function finishTurningOn(core: Core, id: unknown, owner: SalesUser, visit: Visit): Promise<Entered> {
  await mayTurnOn(core);
  const start = startOf(core, owner, id);
  const { ready, first } = start;
  if (!ready) throw new BadInput(CODE_FIRST);
  const { db } = core;
  const now = core.now();
  const { rows: [own] } = await db.query<{ value: Json }>('SELECT value FROM crm_own_settings WHERE user_id = $1 AND key = $2', [owner.id, CURRENCY_SETTING]);
  const entered = await db.transaction(async (tx) => {
    await takeTurns(tx);
    const team = await teamOf(tx);
    // Of two who press the button at the same moment, one is first.
    if (team.mode !== 'solo' || team.ownerId !== owner.id) throw new Refusal(409, ON_ALREADY);
    // A team begins with nobody signed in: whatever a team before it may have left behind lets nobody in.
    for (const table of ['team_sessions', 'team_invitations', 'team_ai_keys', 'team_tries']) await tx.query(`DELETE FROM ${table}`);
    // Of the people of a team before, only those who were named may sign in again. The others stay in the list, switched off.
    const before = await peopleOfBefore(core, tx, owner.id);
    const out = before.filter(({ id }) => !start.again.has(id));
    for (const { id } of out) await putOff(core, tx, id);
    const made = await makeFirstAdmin(core, tx, owner.id, first, start.hash, visit, { secret: start.secret, ...ready });
    await tx.query("UPDATE team_state SET mode = 'office', team = $1, team_id = COALESCE(team_id, $2), since = $3::timestamptz", [first.team, newTeamId(), now.toISOString()]);
    // What the one person had chosen for the program becomes the team's: one time zone and one currency for everybody, and their own AI connection.
    await keepTeamSetting(tx, TEAM_ZONE, owner.timeZone);
    await keepTeamSetting(tx, TEAM_CURRENCY, own?.value ?? null);
    await aiIntoTeam(tx, owner.id);
    const stay = before.length - out.length;
    const earlier = before.length === 0 ? '' : ` Of the ${before.length} ${before.length === 1 ? 'person' : 'people'} of the team before, ${stay} may sign in again${out.length > 0 ? ` and ${out.length} ${out.length === 1 ? 'was' : 'were'} switched off: ${out.map(({ name }) => name).join(', ').slice(0, 600)}` : ''}.`;
    await writeLog(tx, { at: now, who: owner.id, what: 'team-on', text: `${first.name} turned team mode on and is its first admin.${earlier}`, address: visit.address });
    return made;
  });
  starts.delete(core);
  // The other computers get in from the moment an admin can sign in, and that is now.
  await core.office.opened();
  return entered;
}

/**
 * Back to one person: the admin who does it, after their password and a code. The door for the other computers shuts first, so that
 * nobody is half in when the sign-in ends. Everybody's sessions, invitations and keys go. The people and their records stay as they are:
 * the one person sees every record, and a team that is turned on again finds its people.
 */
export async function turnOff(core: Core, body: { readonly password?: unknown; readonly code?: unknown }, visit: Visit): Promise<void> {
  const { db } = core;
  const before = await teamOf(db);
  if (before.mode === 'server') throw new Refusal(409, SERVER_STAYS);
  const person = await proveAgain(core, body.password, body.code, visit);
  await core.office.closed();
  const ended = db.transaction(async (tx) => {
    await takeTurns(tx);
    const team = await teamOf(tx);
    if (team.mode !== 'office') return;
    // Whoever ends the team gets every record as its one person: they must be an admin at this moment, not only a moment ago.
    if (!(await rightsOf(tx, person.userId)).all) throw new Refusal(403, ONLY_ADMINS);
    const ctx = core.systemContext('job', tx);
    const record = await core.platform.records.get(ctx, 'User', person.userId);
    await writeLog(tx, { at: core.now(), who: person.userId, what: 'team-off', text: `${fullName(record?.values) || 'An admin'} turned team mode off.`, address: visit.address });
    await tx.query("UPDATE team_state SET mode = 'solo', owner_id = $1", [person.userId]);
    // What the team had chosen goes on as the one person's own.
    const zone = team.settings[TEAM_ZONE];
    if (typeof zone === 'string' && record?.values['TimeZoneSidKey'] !== zone) await core.platform.records.update(ctx, 'User', person.userId, { TimeZoneSidKey: zone });
    const currency = team.settings[TEAM_CURRENCY] ?? null;
    if (currency === null) await tx.query('DELETE FROM crm_own_settings WHERE user_id = $1 AND key = $2', [person.userId, CURRENCY_SETTING]);
    else await tx.query('INSERT INTO crm_own_settings (user_id, key, value) VALUES ($1, $2, $3::jsonb) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value', [person.userId, CURRENCY_SETTING, JSON.stringify(currency)]);
    await aiOutOfTeam(tx, person.userId);
    for (const table of ['team_sessions', 'team_invitations', 'team_ai_keys', 'team_tries']) await tx.query(`DELETE FROM ${table}`);
  });
  await ended.catch(async (error: unknown) => {
    // The team goes on, and so does its door.
    if ((await teamOf(db)).mode === 'office' && (await adminsWhoCanSignIn(db)).length > 0) await core.office.opened();
    throw error;
  });
  // Once more, now that the team is off: an admin who finished their sign-in in that same moment may have opened the door again.
  await core.office.closed();
  await core.users.readCurrency(db, { id: person.userId });
}
