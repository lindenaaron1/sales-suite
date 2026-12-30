import { BadInput, isRecordId, notFound, Refusal, type Input } from '@sales-suite/app-builder';
import type { Db, RecordValues } from '@sales-suite/platform';
import type { EarlierPerson, NewInvitation, PersonRow, PersonState } from '@sales-suite/platform/team-api';
import type { Core } from '../core/core.js';
import { notify } from '../core/notices.js';
import { OWNER_NAME } from '../core/users.js';
import { cancelAiKeys } from './ai-keys.js';
import { cancelInvitations, invite, openUntil, takeBack, type InvitationKind } from './invitations.js';
import { writeLog } from './log.js';
import { giveAll, ownedBy } from './give.js';
import { rightsOf, rolesOf } from './rights.js';
import { endSessionsOf } from './sessions.js';
import { ONLY_ADMINS } from './sign-in-errors.js';
import { teamOf } from './state.js';

/** One person of the team as the sign-in keeps them. The secrets in it never leave the server. */
export interface Person {
  readonly userId: string;
  readonly loginName: string;
  readonly roleId: string;
  readonly managerId: string | null;
  readonly apps: readonly string[] | null;
  readonly state: PersonState;
  readonly passwordHash: string | null;
  readonly passwordAt: Date | null;
  /** Encrypted. */
  readonly otpSecret: string | null;
  readonly otpLastStep: number | null;
  readonly otpPending: string | null;
  readonly otpPendingAt: Date | null;
  readonly recoveryHashes: readonly string[];
  readonly setUpUntil: Date | null;
  readonly wrongTries: number;
  readonly triesToldAt: Date | null;
  readonly lastSeenAt: Date | null;
}

interface Row {
  readonly user_id: string; readonly login_name: string; readonly role_id: string; readonly manager_id: string | null; readonly apps: readonly string[] | null; readonly state: PersonState;
  readonly password_hash: string | null; readonly password_at: Date | string | null; readonly otp_secret: string | null; readonly otp_last_step: string | number | null; readonly otp_pending: string | null;
  readonly otp_pending_at: Date | string | null; readonly recovery_hashes: readonly string[]; readonly set_up_until: Date | string | null; readonly wrong_tries: number; readonly tries_told_at: Date | string | null; readonly last_seen_at: Date | string | null;
}

const date = (value: Date | string | null): Date | null => (value === null ? null : new Date(value));
const personOf = (r: Row): Person => ({
  userId: r.user_id, loginName: r.login_name, roleId: r.role_id, managerId: r.manager_id, apps: r.apps, state: r.state, passwordHash: r.password_hash, passwordAt: date(r.password_at), otpSecret: r.otp_secret,
  otpLastStep: r.otp_last_step === null ? null : Number(r.otp_last_step), otpPending: r.otp_pending, otpPendingAt: date(r.otp_pending_at), recoveryHashes: r.recovery_hashes, setUpUntil: date(r.set_up_until),
  wrongTries: r.wrong_tries, triesToldAt: date(r.tries_told_at), lastSeenAt: date(r.last_seen_at),
});

/** `Dana`, ` dana ` and `DANA` are one name, and one count of wrong tries. */
export const loginNameOf = (typed: string): string => typed.normalize('NFKC').trim().toLowerCase();
/** Letters and figures, with `. _ - @ +` inside: a name or an e-mail address, without a space. */
const LOGIN_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._@+-]{2,79}$/u;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/;
const APP_NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;

export async function personById(db: Db, userId: string): Promise<Person | null> {
  const { rows: [row] } = await db.query<Row>('SELECT * FROM team_people WHERE user_id = $1', [userId]);
  return row ? personOf(row) : null;
}

export async function personByLoginName(db: Db, typed: string): Promise<Person | null> {
  const { rows: [row] } = await db.query<Row>('SELECT * FROM team_people WHERE login_name = $1', [loginNameOf(typed).slice(0, 200)]);
  return row ? personOf(row) : null;
}

/**
 * The person as they are at this moment, inside a transaction, with their row held until it ends. Whatever lets somebody in, and whatever
 * shuts them out, begins with it: of a sign-in and a reset at the same moment one waits for the other and sees what it did.
 */
export async function holdPerson(tx: Db, userId: string): Promise<Person | null> {
  const { rows: [row] } = await tx.query<Row>('SELECT * FROM team_people WHERE user_id = $1 FOR UPDATE', [userId]);
  return row ? personOf(row) : null;
}

/** Changes to who is an admin, and the first admin of a server, take turns: of two that would leave no admin, the second sees what the first did. */
export const takeTurns = async (tx: Db): Promise<void> => { await tx.query('SELECT pg_advisory_xact_lock(4015512)'); };

const adminRoles = async (db: Db): Promise<string[]> => (await rolesOf(db)).filter((role) => role.admin).map((role) => role.id);

/** Admins who can sign in: active, with a password and an authenticator. Somebody who has not finished joining can't run a team. */
export async function adminsWhoCanSignIn(db: Db): Promise<readonly string[]> {
  const { rows } = await db.query<{ user_id: string }>(
    "SELECT user_id FROM team_people WHERE role_id = ANY($1::text[]) AND state = 'active' AND password_hash IS NOT NULL AND otp_secret IS NOT NULL ORDER BY user_id", [await adminRoles(db)]);
  return rows.map((r) => r.user_id);
}

/** Whether somebody holds the role of an admin at all, finished or not: then nobody else can claim the server. */
export async function anAdminIsThere(db: Db): Promise<boolean> {
  const { rows } = await db.query("SELECT 1 FROM team_people WHERE role_id = ANY($1::text[]) AND state <> 'off' LIMIT 1", [await adminRoles(db)]);
  return rows.length > 0;
}

/** The ids of the admins who are not switched off: they hear of what concerns the whole program. */
export async function adminIdsOf(db: Db): Promise<readonly string[]> {
  const { rows } = await db.query<{ user_id: string }>("SELECT user_id FROM team_people WHERE role_id = ANY($1::text[]) AND state <> 'off' ORDER BY user_id", [await adminRoles(db)]);
  return rows.map((r) => r.user_id);
}

const NO_OTHER_ADMIN = 'This is the only admin who can sign in. Make somebody else an admin first, and let them finish their sign-in.';

async function keepAnAdmin(tx: Db, userId: string): Promise<void> {
  const admins = await adminsWhoCanSignIn(tx);
  if (admins.includes(userId) && admins.length === 1) throw new Refusal(409, NO_OTHER_ADMIN);
}

const USER_FIELDS = ['FirstName', 'LastName', 'Email', 'Title', 'Phone'] as const;
const text = (values: RecordValues | undefined, field: string): string => String(values?.[field] ?? '');
/** The name of a person as lists and the log show it. */
export const fullName = (values: RecordValues | undefined): string => [text(values, 'FirstName'), text(values, 'LastName')].map((part) => part.trim()).filter(Boolean).join(' ');

async function userValues(core: Core, db: Db, ids: readonly string[]): Promise<ReadonlyMap<string, RecordValues>> {
  if (ids.length === 0) return new Map();
  const { records } = await core.platform.records.query(core.systemContext('job', db), { object: 'User', fields: [...USER_FIELDS], filters: [{ field: 'Id', operator: 'in', value: [...ids], literal: true }], limit: ids.length });
  return new Map(records.map((record) => [record.id, record.values]));
}

export async function nameOf(core: Core, db: Db, userId: string): Promise<string> {
  return fullName((await userValues(core, db, [userId])).get(userId)) || 'Somebody';
}

async function rowsOf(core: Core, db: Db, people: readonly Person[], withRecords: boolean): Promise<PersonRow[]> {
  const ids = people.map((p) => p.userId);
  const [values, invited] = await Promise.all([userValues(core, db, ids), openUntil(db, ids, core.now())]);
  const rows: PersonRow[] = [];
  for (const p of people) {
    const user = values.get(p.userId);
    rows.push({
      id: p.userId, firstName: text(user, 'FirstName'), lastName: text(user, 'LastName'), loginName: p.loginName, email: text(user, 'Email'), title: text(user, 'Title'), phone: text(user, 'Phone'),
      role: p.roleId, managerId: p.managerId, apps: p.apps, state: p.state, hasAuthenticator: p.otpSecret !== null, lastSeenAt: p.lastSeenAt?.toISOString() ?? null, invitedUntil: invited.get(p.userId) ?? null,
      ...(withRecords && { records: await ownedBy(db, p.userId) }),
    });
  }
  return rows;
}

/** Everybody of the team, by name. */
export async function peopleOf(core: Core, db: Db): Promise<PersonRow[]> {
  const { rows } = await db.query<Row>('SELECT * FROM team_people ORDER BY added_at, user_id');
  const people = await rowsOf(core, db, rows.map(personOf), true);
  return people.sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'en', { sensitivity: 'base' }));
}

async function mustBeThere(db: Db, userId: string): Promise<Person> {
  const person = isRecordId(userId) ? await personById(db, userId) : null;
  if (!person) throw notFound('This person');
  return person;
}

/** The person whom a change is about, held until the change is kept. */
async function held(tx: Db, userId: string): Promise<Person> {
  const person = isRecordId(userId) ? await holdPerson(tx, userId) : null;
  if (!person) throw notFound('This person');
  return person;
}

export async function personRow(core: Core, db: Db, userId: string): Promise<PersonRow> {
  return (await rowsOf(core, db, [await mustBeThere(db, userId)], true))[0]!;
}

interface Typed {
  firstName?: string; lastName?: string; loginName?: string; email?: string; title?: string; phone?: string; role?: string; managerId?: string | null; apps?: readonly string[] | null;
}

/** Reads what was typed about a person and finds every fault at once, so that the form can show them together. `all`: a new person, with every field. */
function read(body: Input, all: boolean): Typed {
  const problems: string[] = [];
  const typed: Typed = {};
  const plain = (name: 'firstName' | 'lastName' | 'title' | 'phone' | 'email', label: string, max: number, needed = false): void => {
    if (!all && !body.has(name)) return;
    const value = String(body.raw(name) ?? '').replace(/\s+/g, ' ').trim();
    if (typeof (body.raw(name) ?? '') !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) problems.push(`The ${label} can have at most ${max} characters.`);
    else if (needed && value === '') problems.push(`Give the ${label}.`);
    else typed[name] = value;
  };
  plain('firstName', 'first name', 40);
  plain('lastName', 'last name', 80, true);
  plain('title', 'title', 80);
  plain('phone', 'phone number', 40);
  plain('email', 'e-mail address', 200);
  if (typed.email) {
    if (EMAIL.test(typed.email)) typed.email = typed.email.toLowerCase();
    else problems.push('Give a valid e-mail address, or leave it empty.');
  }
  if (all || body.has('loginName')) {
    const name = loginNameOf(String(body.raw('loginName') ?? ''));
    if (LOGIN_NAME.test(name)) typed.loginName = name;
    else problems.push('The sign-in name needs 3 to 80 letters or figures, without a space. A dot, a dash or an e-mail address is fine.');
  }
  if (all || body.has('role')) {
    if (typeof body.raw('role') === 'string') typed.role = body.raw('role') as string;
    else problems.push('Choose a role.');
  }
  if (all || body.has('managerId')) {
    const manager = body.raw('managerId') ?? null;
    if (manager === null || manager === '') typed.managerId = null;
    else if (isRecordId(manager)) typed.managerId = manager;
    else problems.push('Choose the manager from the list.');
  }
  if (all || body.has('apps')) {
    const apps = body.raw('apps') ?? null;
    if (apps === null) typed.apps = null;
    else if (Array.isArray(apps) && apps.length <= 500 && apps.every((app) => typeof app === 'string' && APP_NAME.test(app))) typed.apps = [...new Set(apps as string[])];
    else problems.push('The list of apps can\'t be read.');
  }
  if (problems.length > 0) throw new BadInput(problems.join(' '));
  return typed;
}

/** What needs the tables: the role is one of the team's, the sign-in name is free, and the manager is somebody else who is not below this person. */
async function fitsTheTeam(tx: Db, typed: Typed, self: Person | null): Promise<void> {
  if (typed.role !== undefined && !(await rolesOf(tx)).some((role) => role.id === typed.role)) throw new BadInput('This role is not there. Choose one from the list.');
  if (typed.loginName !== undefined && typed.loginName !== self?.loginName) {
    const taken = await personByLoginName(tx, typed.loginName);
    // The first person keeps the user name the program started with, so nobody else can have it as a sign-in name.
    if (taken || typed.loginName === OWNER_NAME) throw new BadInput('Somebody else has this sign-in name. Choose another one.');
  }
  if (typed.managerId) {
    if (typed.managerId === self?.userId) throw new BadInput('Nobody is their own manager.');
    const manager = await personById(tx, typed.managerId);
    if (!manager || manager.state === 'off') throw new BadInput('This manager is not in the team any more. Choose another one.');
    for (let above = manager.managerId, steps = 0; above !== null && self !== null; steps += 1) {
      if (above === self.userId || steps > 1000) throw new BadInput('This person is above the manager you chose. Nobody can be below themself.');
      above = (await personById(tx, above))?.managerId ?? null;
    }
  }
}

const userFields = (typed: Typed): RecordValues => ({
  ...(typed.firstName !== undefined && { FirstName: typed.firstName || null }), ...(typed.lastName !== undefined && { LastName: typed.lastName }), ...(typed.email !== undefined && { Email: typed.email || null }),
  ...(typed.title !== undefined && { Title: typed.title || null }), ...(typed.phone !== undefined && { Phone: typed.phone || null }),
});

/** Who does it, for the log. Without an id: the server itself. */
export interface By { readonly id: string | null; readonly name: string; readonly address: string | null }

/**
 * Every change to the people of the team begins with this, inside its transaction: the changes take turns, and whoever makes one must be
 * an admin at this moment, not only when their request came in. An admin who was switched off or lost the role a moment ago changes nothing.
 */
async function asAdmin(tx: Db, by: By): Promise<void> {
  await takeTurns(tx);
  if (by.id !== null && !(await rightsOf(tx, by.id)).all) throw new Refusal(403, ONLY_ADMINS);
}

/**
 * The admins find it behind the bell when somebody gets a way into the team, becomes one of them, or when an admin's sign-in is reset on the computer itself:
 * what was done in a session that somebody left open, or by somebody with a hand on the computer, does not go unseen. Not told: `but`.
 */
async function tellAdmins(core: Core, tx: Db, but: readonly (string | null)[], title: string, text: string): Promise<void> {
  for (const userId of await adminIdsOf(tx)) {
    if (!but.includes(userId)) await notify(tx, core.now(), { userId, title, text, href: '/settings/people' });
  }
}

/** What somebody does who finds a notice of something they did not do. */
const NOT_YOU = 'If that wasn\'t you, somebody used a computer where you are signed in: change your password, sign out everywhere under Settings, My sign-in,';

/** Whoever let somebody in, or made an admin, is told as well: when it was not them, but somebody at a computer they left open, they are the one to notice. */
async function tellWhoDidIt(core: Core, tx: Db, by: By, title: string, text: string): Promise<void> {
  if (by.id !== null) await notify(tx, core.now(), { userId: by.id, title, text, href: '/settings/people' });
}

/**
 * Somebody has another role: they are told, and so are the other admins. A role decides what a person sees and does, so a change of
 * it does not go by unseen, whoever made it.
 */
async function tellOfNewRole(core: Core, tx: Db, person: Person, roleId: string, by: By): Promise<void> {
  const name = await nameOf(core, tx, person.userId);
  const { rows: [role] } = await tx.query<{ label: string; admin: boolean }>('SELECT label, admin FROM team_roles WHERE id = $1', [roleId]);
  const label = role?.label ?? roleId;
  if (role?.admin) {
    await tellAdmins(core, tx, [by.id, person.userId], 'Somebody was made an admin', `${by.name} gave ${name} the role of an admin.`);
    await tellWhoDidIt(core, tx, by, 'You made somebody an admin', `You gave ${name} the role of an admin. ${NOT_YOU} and give them their role back under Settings, People.`);
  } else {
    await tellAdmins(core, tx, [by.id, person.userId], 'Somebody has another role', `${by.name} gave ${name} the role ${label}.`);
  }
  if (person.userId !== by.id) await notify(tx, core.now(), { userId: person.userId, title: 'You have another role', text: `${by.name} gave you the role ${label}. It counts from your next click on.`, href: null });
}

/**
 * Somebody has another manager. Whoever stands above a person sees their records, so the other admins, the person and the new
 * manager are told, as of another role.
 */
async function tellOfNewManager(core: Core, tx: Db, person: Person, managerId: string | null, by: By): Promise<void> {
  const name = await nameOf(core, tx, person.userId);
  const manager = managerId === null ? null : await nameOf(core, tx, managerId);
  await tellAdmins(core, tx, [by.id, person.userId, managerId], 'Somebody has another manager', manager === null ? `${by.name} changed the entry of ${name}: they have no manager now.` : `${by.name} made ${manager} the manager of ${name}. Whoever is above somebody sees their records.`);
  if (person.userId !== by.id) await notify(tx, core.now(), { userId: person.userId, title: 'You have another manager', text: manager === null ? `${by.name} changed your entry: you have no manager now.` : `${by.name} made ${manager} your manager. Whoever is above you sees your records.`, href: null });
  if (managerId !== null && managerId !== by.id) await notify(tx, core.now(), { userId: managerId, title: 'You have somebody new in your team', text: `${by.name} made you the manager of ${name}. You see their records now.`, href: null });
}

/** PostgreSQL gives up one of two changes that wait for each other. These touch nothing but the database, so the one given up starts again. */
const AGAIN = { repeatable: true } as const;

/** What the admin copies and sends: on a server an address to open, in an office the text for "Join a team". The token stands behind `#`, which no server is sent. */
export async function invitationText(core: Core, db: Db, token: string): Promise<string> {
  return (await teamOf(db)).mode === 'server' ? `${core.address}/invitation#${token}` : core.office.joinText(token);
}

/** An invitation as it leaves the change that made it. */
interface Invited { readonly person: PersonRow; readonly token: string; readonly expires: Date }

async function invitationFor(core: Core, tx: Db, userId: string, what: InvitationKind): Promise<Invited> {
  const { token, expires } = await invite(tx, userId, what, core.now());
  return { person: await personRow(core, tx, userId), token, expires };
}

/**
 * What the admin is shown, once. The text is made after the change is kept: whoever writes it (the office connection) reads the
 * database itself, and must not have to wait for a change that waits for it.
 */
async function shown(core: Core, { person, token, expires }: Invited): Promise<NewInvitation> {
  return { person, text: await invitationText(core, core.db, token), expiresAt: expires.toISOString() };
}

/** A new person: their User record, their place in the team, and an invitation that is shown once. */
export async function addPerson(core: Core, body: Input, by: By): Promise<NewInvitation> {
  const typed = read(body, true);
  return shown(core, await core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    await fitsTheTeam(tx, typed, null);
    const user = await core.platform.records.create(core.systemContext('job', tx), 'User', { ...userFields(typed), Username: typed.loginName!, Alias: typed.loginName!.slice(0, 8), IsActive: true });
    await tx.query('INSERT INTO team_people (user_id, login_name, role_id, manager_id, apps, state, added_at) VALUES ($1, $2, $3, $4, $5::text[], $6, $7::timestamptz)',
      [user.id, typed.loginName, typed.role, typed.managerId ?? null, typed.apps ?? null, 'invited', core.now().toISOString()]);
    const name = fullName(user.values) || typed.loginName!;
    const anAdmin = (await adminRoles(tx)).includes(typed.role!);
    await writeLog(tx, { at: core.now(), who: by.id, what: 'person-added', text: `${by.name} added ${name} to the team${anAdmin ? ' as an admin' : ''}.`, address: by.address });
    if (anAdmin) {
      await tellAdmins(core, tx, [by.id, user.id], 'A new admin was added', `${by.name} added ${name} to the team as an admin. They can do everything once they have taken their invitation.`);
      await tellWhoDidIt(core, tx, by, 'You added an admin', `You added ${name} to the team as an admin. ${NOT_YOU} and take the invitation back under Settings, People.`);
    } else {
      await tellAdmins(core, tx, [by.id, user.id], 'Somebody was added to the team', `${by.name} added ${name} to the team.`);
      await tellWhoDidIt(core, tx, by, 'You added somebody to the team', `You added ${name} to the team. ${NOT_YOU} and switch them off under Settings, People.`);
    }
    return invitationFor(core, tx, user.id, 'join');
  }, AGAIN));
}

const FIELD_WORDS: Readonly<Record<keyof Typed, string>> = { firstName: 'first name', lastName: 'last name', loginName: 'sign-in name', email: 'e-mail address', title: 'title', phone: 'phone number', role: 'role', managerId: 'manager', apps: 'apps' };

/** Changes what was sent. The log names the fields, never what stands in them. */
export function changePerson(core: Core, userId: string, body: Input, by: By): Promise<PersonRow> {
  const typed = read(body, false);
  return core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    const person = await held(tx, userId);
    await fitsTheTeam(tx, typed, person);
    if (typed.role !== undefined && typed.role !== person.roleId && !(await adminRoles(tx)).includes(typed.role)) await keepAnAdmin(tx, userId);
    const user = userFields(typed);
    const record = await core.platform.records.get(core.systemContext('job', tx), 'User', userId);
    // The first person's user name stays the one the program started with; everybody else's is their sign-in name.
    if (typed.loginName !== undefined && record?.values['Username'] !== OWNER_NAME) Object.assign(user, { Username: typed.loginName, Alias: typed.loginName.slice(0, 8) });
    if (Object.keys(user).length > 0) await core.platform.records.update(core.systemContext('job', tx), 'User', userId, user);
    await tx.query(
      `UPDATE team_people SET login_name = COALESCE($2, login_name), role_id = COALESCE($3, role_id), manager_id = CASE WHEN $4::boolean THEN $5 ELSE manager_id END, apps = CASE WHEN $6::boolean THEN $7::text[] ELSE apps END WHERE user_id = $1`,
      [userId, typed.loginName ?? null, typed.role ?? null, typed.managerId !== undefined, typed.managerId ?? null, typed.apps !== undefined, typed.apps ?? null]);
    const changed = (Object.keys(typed) as (keyof Typed)[]).map((field) => FIELD_WORDS[field]);
    if (changed.length > 0) await writeLog(tx, { at: core.now(), who: by.id, what: 'person-changed', text: `${by.name} changed the ${changed.join(', ')} of ${await nameOf(core, tx, userId)}.`, address: by.address });
    if (typed.loginName !== undefined && typed.loginName !== person.loginName && userId !== by.id) await notify(tx, core.now(), { userId, title: 'You have another sign-in name', text: `${by.name} changed your sign-in name to ${typed.loginName}. Use it the next time you sign in.`, href: null });
    if (typed.role !== undefined && typed.role !== person.roleId) await tellOfNewRole(core, tx, person, typed.role, by);
    if (typed.managerId !== undefined && typed.managerId !== person.managerId) await tellOfNewManager(core, tx, person, typed.managerId, by);
    return personRow(core, tx, userId);
  }, AGAIN);
}

/** Everything that lets a person in without their password and code stops: sessions, half sessions, invitations and the keys of their AI programs. */
export async function shutOut(tx: Db, userId: string): Promise<void> {
  await endSessionsOf(tx, userId);
  await cancelInvitations(tx, userId);
  await cancelAiKeys(tx, userId);
}

/** A new invitation for somebody who has not joined yet. The one before it stops. */
export async function inviteAgain(core: Core, userId: string, by: By): Promise<NewInvitation> {
  return shown(core, await core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    const person = await held(tx, userId);
    if (person.state !== 'invited' || person.passwordHash !== null) throw new Refusal(409, person.state === 'off' ? 'This person is switched off. Switch them on first.' : 'This person has joined already. Reset their password or their authenticator instead.');
    const name = await nameOf(core, tx, userId);
    await writeLog(tx, { at: core.now(), who: by.id, what: 'person-added', text: `${by.name} made a new invitation for ${name}.`, address: by.address });
    await tellAdmins(core, tx, [by.id, userId], 'A new invitation was made', `${by.name} made a new invitation for ${name}. The one before it stopped.`);
    await tellWhoDidIt(core, tx, by, 'You made a new invitation', `You made a new invitation for ${name}. ${NOT_YOU} and switch them off under Settings, People.`);
    return invitationFor(core, tx, userId, 'join');
  }, AGAIN));
}

const NO_OPEN_INVITATION = 'This person has no open invitation: it was used already, or it is over.';

/**
 * Takes back the invitation that a person has not used yet, also the one that followed a reset: from this moment it lets nobody in.
 * Nothing else about the person changes, and a new invitation or a new reset can follow.
 */
export function takeBackInvitation(core: Core, userId: string, by: By): Promise<PersonRow> {
  return core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    await held(tx, userId);
    if (!(await takeBack(tx, userId, core.now()))) throw new Refusal(409, NO_OPEN_INVITATION);
    await writeLog(tx, { at: core.now(), who: by.id, what: 'invitation-taken-back', text: `${by.name} took back the invitation of ${await nameOf(core, tx, userId)}.`, address: by.address });
    return personRow(core, tx, userId);
  }, AGAIN);
}

/**
 * A new password or a new authenticator. What is reset is worth nothing from this moment, not only when the new one is chosen, and the person
 * is out everywhere. The keys of their AI programs end too: a reset often follows a lost computer, and such a key lies on it.
 */
export async function resetPerson(core: Core, userId: string, what: 'password' | 'authenticator', by: By): Promise<NewInvitation> {
  return shown(core, await core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    const person = await held(tx, userId);
    if (person.state === 'off') throw new Refusal(409, 'This person is switched off. Switch them on first.');
    if (person.state === 'invited') throw new Refusal(409, 'This person has not joined yet. Send them a new invitation instead.');
    if (what === 'authenticator' && person.passwordHash === null) throw new Refusal(409, 'The password of this person was reset, and they have not chosen a new one yet. Reset the authenticator after that.');
    await keepAnAdmin(tx, userId);
    if (what === 'password') await tx.query('UPDATE team_people SET password_hash = NULL, password_at = $2::timestamptz, wrong_tries = 0, tries_told_at = NULL WHERE user_id = $1', [userId, core.now().toISOString()]);
    else await tx.query("UPDATE team_people SET otp_secret = NULL, otp_last_step = NULL, otp_pending = NULL, otp_pending_at = NULL, recovery_hashes = '{}', wrong_tries = 0, tries_told_at = NULL WHERE user_id = $1", [userId]);
    await shutOut(tx, userId);
    await core.team.tries.forgetPerson(tx, userId);
    await core.team.tries.forget(tx, [{ kind: 'name', name: person.loginName }, { kind: 'name-late', name: person.loginName }]);
    await writeLog(tx, { at: core.now(), who: by.id, what: 'person-reset', text: `${by.name} reset the ${what} of ${await nameOf(core, tx, userId)}.`, address: by.address });
    return invitationFor(core, tx, userId, what);
  }, AGAIN));
}

/** What switching off does to the person, inside the caller's transaction: the block first, then everything that could still let them in. */
export async function putOff(core: Core, tx: Db, userId: string): Promise<void> {
  await tx.query("UPDATE team_people SET state = 'off' WHERE user_id = $1", [userId]);
  await shutOut(tx, userId);
  await tx.query('DELETE FROM crm_upload_parts WHERE user_id = $1', [userId]);
  await core.platform.records.update(core.systemContext('job', tx), 'User', userId, { IsActive: false });
}

/**
 * The people whom a team that was turned off left behind, without the one who asks and without those who were switched off. They
 * have their passwords and authenticators from then, so whoever turns a team on again chooses which of them may sign in.
 */
export async function peopleOfBefore(core: Core, db: Db, but: string): Promise<EarlierPerson[]> {
  const { rows } = await db.query<Row>("SELECT * FROM team_people WHERE user_id <> $1 AND state <> 'off' ORDER BY added_at, user_id", [but]);
  const values = await userValues(core, db, rows.map((r) => r.user_id));
  const { rows: roles } = await db.query<{ id: string; label: string; admin: boolean }>('SELECT id, label, admin FROM team_roles');
  return rows.map((r) => {
    const role = roles.find(({ id }) => id === r.role_id);
    return { id: r.user_id, name: fullName(values.get(r.user_id)) || r.login_name, loginName: r.login_name, role: role?.label ?? '', admin: role?.admin ?? false, state: r.state === 'active' ? 'active' : 'invited' };
  });
}

/**
 * Switches a person off: out everywhere at once, nobody signs in as them, and work in their name stops. Their records stay, or go to
 * somebody else. The block is written first, then the rest, all in one transaction.
 */
export function switchOff(core: Core, userId: string, giveTo: string | null, by: By): Promise<PersonRow> {
  return core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    const person = await held(tx, userId);
    if (giveTo !== null) {
      const other = giveTo === userId ? null : await personById(tx, giveTo);
      if (!other || other.state === 'off') throw new BadInput('The records can only go to somebody else who is in the team and not switched off.');
    }
    if (person.state === 'off' && giveTo === null) return personRow(core, tx, userId);
    await keepAnAdmin(tx, userId);
    await putOff(core, tx, userId);
    const name = await nameOf(core, tx, userId);
    if (person.state !== 'off') await writeLog(tx, { at: core.now(), who: by.id, what: 'person-off', text: `${by.name} switched ${name} off.`, address: by.address });
    if (giveTo !== null) {
      const { given } = await giveAll(core.systemContext('job', tx), userId, giveTo);
      await writeLog(tx, { at: core.now(), who: by.id, what: 'records-given', text: `${by.name} gave the ${given.toLocaleString('en-US')} records of ${name} to ${await nameOf(core, tx, giveTo)}.`, address: by.address });
    }
    return personRow(core, tx, userId);
  }, AGAIN);
}

/** Switches a person on again. Their password and authenticator are as before; no session and no key from before comes back. */
export function switchOn(core: Core, userId: string, by: By): Promise<PersonRow> {
  return core.db.transaction(async (tx) => {
    await asAdmin(tx, by);
    const person = await held(tx, userId);
    if (person.state !== 'off') return personRow(core, tx, userId);
    await tx.query('UPDATE team_people SET state = $2, wrong_tries = 0 WHERE user_id = $1', [userId, person.passwordHash === null ? 'invited' : 'active']);
    await core.platform.records.update(core.systemContext('job', tx), 'User', userId, { IsActive: true });
    const name = await nameOf(core, tx, userId);
    await writeLog(tx, { at: core.now(), who: by.id, what: 'person-on', text: `${by.name} switched ${name} on again.`, address: by.address });
    if ((await adminRoles(tx)).includes(person.roleId)) {
      await tellAdmins(core, tx, [by.id, userId], 'An admin was switched on again', `${by.name} switched ${name} on again, who is an admin.`);
      await tellWhoDidIt(core, tx, by, 'You switched an admin on again', `You switched ${name} on again, who is an admin. ${NOT_YOU} and switch them off again under Settings, People.`);
    } else {
      await tellAdmins(core, tx, [by.id, userId], 'Somebody was switched on again', `${by.name} switched ${name} on again.`);
      await tellWhoDidIt(core, tx, by, 'You switched somebody on again', `You switched ${name} on again. ${NOT_YOU} and switch them off again under Settings, People.`);
    }
    return personRow(core, tx, userId);
  }, AGAIN);
}

/**
 * For an admin who lost everything, done on the computer or server itself and never over the network: their password, authenticator and
 * recovery codes are gone, they are out everywhere, and one invitation lets them choose a new password and set up a new authenticator.
 */
export function resetAdmin(core: Core, userId: string): Promise<{ readonly token: string; readonly expires: Date; readonly loginName: string }> {
  return core.db.transaction(async (tx) => {
    await takeTurns(tx);
    const person = await held(tx, userId);
    await tx.query(
      "UPDATE team_people SET state = 'invited', password_hash = NULL, password_at = $2::timestamptz, otp_secret = NULL, otp_last_step = NULL, otp_pending = NULL, otp_pending_at = NULL, recovery_hashes = '{}', set_up_until = NULL, wrong_tries = 0, tries_told_at = NULL WHERE user_id = $1",
      [userId, core.now().toISOString()]);
    await core.platform.records.update(core.systemContext('job', tx), 'User', userId, { IsActive: true });
    await shutOut(tx, userId);
    await core.team.tries.forgetPerson(tx, userId);
    await core.team.tries.forget(tx, [{ kind: 'name', name: person.loginName }, { kind: 'name-late', name: person.loginName }]);
    const name = await nameOf(core, tx, userId);
    await writeLog(tx, { at: core.now(), who: null, what: 'person-reset', text: `The sign-in of ${name} was reset with the command reset-admin on the computer itself.` });
    await tellAdmins(core, tx, [userId], 'The sign-in of an admin was reset on the computer itself',
      `The sign-in of ${name} was reset with the command reset-admin, on the computer or server that runs Sales Suite. Whoever did it holds an invitation for ${name}. If no admin did that, look who can get at that computer.`);
    return { ...await invite(tx, userId, 'join', core.now()), loginName: person.loginName };
  }, AGAIN);
}
