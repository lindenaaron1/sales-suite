import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadInput } from '@sales-suite/app-builder';
import type { Db } from '@sales-suite/platform';
import { FieldCipher } from '@sales-suite/platform/records';
import type { AuthenticatorView, InvitationView } from '@sales-suite/platform/team-api';
import type { Core } from '../core/core.js';
import { notify } from '../core/notices.js';
import { refuseAfterRestore } from './after-restore.js';
import { cancelAiKeys } from './ai-keys.js';
import { cancelInvitations, claimCodeIsGood, lookAt, take, takeClaimCode } from './invitations.js';
import { writeLog } from './log.js';
import { addressFor, codeHash, looksLikeAppCode, minutesOff, newRecoveryCodes, newSecret, stepOfCode } from './otp.js';
import { adminIdsOf, anAdminIsThere, fullName, holdPerson, loginNameOf, nameOf, personById, personByLoginName, takeTurns, type Person } from './people.js';
import { rightsOf } from './rights.js';
import { CODE_NOT_RIGHT, NO_WAIT_AT_OWN, NOT_RIGHT, PASSWORD_NOT_RIGHT, ProveFirst, SignInFirst, TOO_OFTEN, WaitFirst } from './sign-in-errors.js';
import { ownWords, Passwords, TooBusy, type PasswordOptions } from './sign-in-password.js';
import { addressGroup, FOR_A_NAME, FOR_A_NAME_EVERYWHERE, FOR_AN_ADDRESS, FOR_CODES, FOR_TOKENS, LINES_FOR_AN_ADDRESS, LINES_IN_ALL, Tries, type Counted, type TryRule } from './sign-in-tries.js';
import { endSession, endSessionsOf, hashOf, LIFE_MS, provenNow, startSession, stillIn, type Session, type Step } from './sessions.js';
import { teamOf, type Team } from './state.js';

/** After this many wrong passwords in a row for one name, at browsers the program doesn't know, the person and the admins are told. */
const MANY_IN_A_ROW = 20;
const DAY_SECONDS = 86_400;
/** A new authenticator has to be confirmed within this time. */
const SET_UP_MS = LIFE_MS['set-up'];
/** Somebody who chose a password and closed the page may still set up their authenticator for this long. */
const FINISH_WITHIN_MS = 72 * 3_600_000;
const HOUR = 3_600_000;
/** For this long after a code was typed in a session, that session is not asked for the next one. */
const CODE_FRESH_MS = 5 * 60_000;
/** For this long after signing in with a recovery code the password alone starts a new authenticator: the phone is gone, and with it the codes. */
const AFTER_RECOVERY_MS = 15 * 60_000;
/** The pages of the settings that notices lead to: one's own sign-in, and for admins the people and the activity log. */
const MY_SIGN_IN = '/settings/sign-in';
const ACTIVITY_LOG = '/settings/log';

/** "Their 2 keys for AI programs ended with it." Empty without keys. */
const keysEnded = (n: number, whose: 'Their' | 'Your'): string => (n === 0 ? '' : ` ${whose} ${n === 1 ? 'key for an AI program' : `${n} keys for AI programs`} ended with it.`);
const NEW_KEYS = 'Make new ones under Settings, AI connection.';
/** PostgreSQL gives up one of two changes that wait for each other. These touch nothing but the database, so the one given up starts again. */
const AGAIN = { repeatable: true } as const;

/** What the sign-in needs besides the database: the hashes, the counts of wrong tries, and the key that seals secrets. */
export class TeamTools {
  readonly passwords: Passwords;
  readonly tries: Tries;
  readonly #cipher: FieldCipher;
  readonly #deviceKey: Buffer;

  constructor(fieldKey: Buffer | undefined, passwords?: PasswordOptions) {
    this.passwords = new Passwords(passwords);
    this.#cipher = new FieldCipher(fieldKey ?? null);
    this.hasKey = fieldKey !== undefined;
    // Without a key of the encrypted fields no team can be turned on. The counts then live as long as this process.
    const key = fieldKey ?? randomBytes(32);
    this.tries = new Tries(key);
    this.#deviceKey = Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), 'sales-suite team known device', 32));
  }

  /** Without the key of the encrypted fields nothing can be sealed, so no team can be turned on. */
  readonly hasKey: boolean;

  /** The secret of an authenticator app as the database keeps it: AES-256-GCM with the key of the encrypted fields. */
  seal(secret: string): string {
    return this.#cipher.encrypt(secret);
  }

  unseal(kept: string): string {
    return this.#cipher.decrypt(kept);
  }

  /**
   * The mark of a browser that this person has fully signed in with. It lets nobody in. It only picks the counts of wrong tries: at such
   * a browser nothing counts but what was typed there, so nobody who guesses from elsewhere can make the person wait at it. A new password ends it.
   */
  deviceMark({ userId, passwordAt }: Pick<Person, 'userId' | 'passwordAt'>): string {
    const id = randomBytes(12).toString('base64url');
    return `${userId}.${id}.${this.#sign(userId, id, passwordAt)}`;
  }

  /** The id of the device when the mark is a good one of this person, else null. */
  deviceOf(mark: string | null, { userId, passwordAt }: Pick<Person, 'userId' | 'passwordAt'>): string | null {
    const [user, id, signed, ...more] = (mark ?? '').split('.');
    if (user !== userId || !id || !signed || more.length > 0 || !/^[A-Za-z0-9_-]{16}$/.test(id)) return null;
    const [given, right] = [Buffer.from(signed), Buffer.from(this.#sign(userId, id, passwordAt))];
    return given.length === right.length && timingSafeEqual(given, right) ? id : null;
  }

  #sign(userId: string, id: string, passwordAt: Date | null): string {
    return createHmac('sha256', this.#deviceKey).update(`${userId}.${id}.${passwordAt?.toISOString() ?? ''}`).digest('base64url');
  }
}

/** Who asks, as far as the door needs it. */
export interface Visit {
  /** The address the request came from; behind the proxy of a server the visitor's own. */
  readonly address: string;
  /** Such as "Chrome on Windows". */
  readonly device: string;
  /** The value of the known-device cookie, if one was sent. */
  readonly mark: string | null;
  /** The session the request came with, whatever its step. */
  readonly session: Session | null;
  /** The request was made on the computer that runs the program, and not through the door for other computers or a web server in front. */
  readonly here?: boolean;
}

/** A step that worked: the new session's token goes into the cookie. Each step up has a token that was never seen before. */
export interface Entered {
  readonly step: Step;
  readonly token: string;
  /** A new known-device mark to keep. */
  readonly mark?: string;
}

const short = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

async function countFor(core: Core, counted: Counted, rule: TryRule, why: string, more = ''): Promise<number> {
  const verdict = await core.team.tries.count(core.db, counted, rule, core.now());
  if (!verdict.allowed) throw new WaitFirst(verdict.waitSeconds, why, more);
  return verdict.count;
}

/** What one try at a password was counted for, and what a right password does with those counts. */
interface CountedTry {
  /** At a browser that the person has signed in with before. */
  readonly known: boolean;
  /** Every count this try added to. */
  readonly counted: readonly Counted[];
  readonly forget: readonly Counted[];
  readonly giveBack: readonly Counted[];
}

/** When so many sign in at the same moment that no password is looked at, the try does not count: it is given back to every count it added to. */
async function notWhenBusy<T>(core: Core, counted: readonly Counted[], check: Promise<T>): Promise<T> {
  try {
    return await check;
  } catch (error) {
    if (error instanceof TooBusy) for (const one of counted) await core.team.tries.giveBack(core.db, one);
    throw error;
  }
}

/** At a browser that the person has signed in with before, only what was typed there counts. Nobody else can make them wait at it. */
async function countAtOwn(core: Core, userId: string, device: string): Promise<CountedTry> {
  const own: Counted = { kind: 'device', userId, device };
  await countFor(core, own, FOR_A_NAME, TOO_OFTEN.device);
  return { known: true, counted: [own], forget: [own], giveBack: [] };
}

/**
 * At any other browser a try counts for its address whatever the name, for the name at that address, and for the name from everywhere.
 * The last is counted only while the address still has free tries for the name: one address alone never makes the name wait elsewhere.
 * Once an address has used up its free tries for the name, its tries count together with those of every other such address: however
 * many addresses somebody guesses from, they share one count, and an address that has not tried is not held up by it.
 * Tries from this computer itself are not counted per address, because everything that a program on it sends comes from there.
 */
async function countElsewhere(core: Core, name: string, address: string): Promise<CountedTry> {
  const group = addressGroup(address);
  const fromThere: Counted | null = group === null ? null : { kind: 'address', address: group };
  if (fromThere) await countFor(core, fromThere, FOR_AN_ADDRESS, TOO_OFTEN.address);
  const here: Counted = { kind: 'name-at', name, address: group ?? 'here' };
  const everywhere: Counted = { kind: 'name', name };
  const pastFree: Counted = { kind: 'name-late', name };
  const wait = await core.team.tries.waitOf(core.db, [everywhere], core.now());
  if (wait > 0) throw new WaitFirst(wait, TOO_OFTEN.name, NO_WAIT_AT_OWN);
  const shared = await countFor(core, here, FOR_A_NAME, TOO_OFTEN.nameHere) <= FOR_A_NAME.free ? everywhere : pastFree;
  await countFor(core, shared, shared === everywhere ? FOR_A_NAME_EVERYWHERE : FOR_A_NAME, TOO_OFTEN.name, NO_WAIT_AT_OWN);
  return { known: false, counted: [...(fromThere ? [fromThere] : []), here, shared], forget: [here, everywhere, pastFree], giveBack: fromThere ? [fromThere] : [] };
}

/** Something that is no good invitation and no good code, counted for the address it came from. A good one is never counted and never waits. */
async function countUnknown(core: Core, address: string): Promise<void> {
  const group = addressGroup(address);
  if (group !== null) await countFor(core, { kind: 'tokens', address: group }, FOR_TOKENS, TOO_OFTEN.tokens);
}

/**
 * A line about a sign-in that was refused. Of many from one address in an hour the first ones are written, and of very many from
 * everywhere too: whoever sends them without end doesn't fill the history with them.
 */
async function refusedLine(core: Core, who: string | null, text: string, address: string): Promise<void> {
  const { db, team: { tries } } = core;
  const now = core.now();
  if (!(await tries.count(db, { kind: 'lines', address: addressGroup(address) ?? 'here' }, LINES_FOR_AN_ADDRESS, now)).allowed) return;
  const all = await tries.count(db, { kind: 'lines', address: '*' }, LINES_IN_ALL, now);
  if (!all.allowed) return;
  await writeLog(db, { at: now, who, what: 'sign-in-refused', text, address });
  if (all.count === LINES_IN_ALL.free) await writeLog(db, { at: now, who: null, what: 'sign-in-refused', text: 'So many sign-ins were refused in this hour that most of the next ones are not listed here.' });
}

/** Many wrong passwords in a row for one name: the person and the admins find it behind the bell, once a day at most, and the history has a line. */
async function tellOfManyTries(core: Core, person: Person, wrong: number, address: string, now: Date): Promise<void> {
  const { db } = core;
  if (wrong < MANY_IN_A_ROW || !(await core.team.tries.once(db, { kind: 'told', userId: person.userId, what: 'many-tries' }, DAY_SECONDS, now))) return;
  const name = await nameOf(core, db, person.userId);
  await notify(db, now, {
    userId: person.userId, title: 'Somebody tries to sign in with your name', href: MY_SIGN_IN,
    text: `Since you last signed in, ${wrong} sign-ins with your name and a wrong password were refused, the last one from the address ${address}. Your password was not guessed. At a browser that you have signed in with before you get in as always. At another one you may have to wait, half an hour at most.`,
  });
  for (const userId of await adminIdsOf(db)) {
    if (userId === person.userId) continue;
    await notify(db, now, {
      userId, title: `Somebody tries to sign in as ${name}`, href: ACTIVITY_LOG,
      text: `${wrong} sign-ins with the name of ${name} and a wrong password were refused in a row, the last one from the address ${address}. The password was not guessed. The activity log lists them.`,
    });
  }
  await writeLog(db, { at: now, who: person.userId, what: 'sign-in-refused', text: `Many sign-ins with this person's name were refused: ${wrong} in a row. The person and the admins were told.`, address });
}

const teamName = (team: Team): string => team.name ?? 'Sales Suite';

/**
 * The first step: name and password. An unknown name, a wrong password, a person who is switched off and one who has not joined get the
 * same answer after the same work: the try is counted, one hash is worked out, one line is written. Waits grow up to half an hour and
 * end by themselves: no number of wrong tries closes a sign-in for good.
 */
export async function signIn(core: Core, typedName: unknown, typedPassword: unknown, visit: Visit): Promise<Entered> {
  const { db, team: { passwords, tries } } = core;
  const now = core.now();
  if (typeof typedName !== 'string' || typeof typedPassword !== 'string') throw new BadInput(NOT_RIGHT);
  const name = loginNameOf(typedName).slice(0, 200);
  const person = await personByLoginName(db, name);
  const device = person && core.team.deviceOf(visit.mark, person);
  const counted = person && device ? await countAtOwn(core, person.userId, device) : await countElsewhere(core, name, visit.address);

  const { right, renew } = await notWhenBusy(core, counted.counted, passwords.check(typedPassword, person?.passwordHash ?? null, counted.known));
  // Without an authenticator the password leads on only for somebody who has never had one, and only for a while after they chose it.
  const next: Step | null = person?.otpSecret ? 'second-step' : person?.setUpUntil && now < person.setUpUntil ? 'set-up' : null;
  if (!person || !right || person.state !== 'active' || next === null) {
    const { rows: [row] } = await db.query<{ wrong: number }>('UPDATE team_people SET wrong_tries = wrong_tries + 1 WHERE user_id = $1 AND $2::boolean RETURNING wrong_tries AS wrong', [person?.userId ?? '', !counted.known]);
    // The typed name is never written down for somebody nobody knows: people type their password into that field.
    await refusedLine(core, person?.userId ?? null, person ? 'A sign-in with this person\'s name was refused.' : 'Somebody tried to sign in with a name that isn\'t known.', visit.address);
    if (person && row) await tellOfManyTries(core, person, row.wrong, visit.address, now);
    throw new BadInput(NOT_RIGHT);
  }
  const renewed = renew ? await passwords.hash(typedPassword) : null;
  const token = await db.transaction(async (tx) => {
    // The password was looked at a moment ago. A reset or a switching off since then counts: the row is read again and held, so that one
    // that comes now waits, and then ends the session that begins here.
    const held = await holdPerson(tx, person.userId);
    const samePassword = held !== null && (held.passwordHash === person.passwordHash || (renew && held.passwordHash !== null && held.passwordAt?.getTime() === person.passwordAt?.getTime()));
    if (held?.state !== 'active' || !samePassword || held.otpSecret !== person.otpSecret) return null;
    await tries.forget(tx, counted.forget);
    for (const one of counted.giveBack) await tries.giveBack(tx, one);
    if (renewed) await tx.query('UPDATE team_people SET password_hash = $2 WHERE user_id = $1 AND password_hash = $3', [person.userId, renewed, person.passwordHash]);
    // Whoever signs in leaves the session they came with, also when it was somebody else's.
    if (visit.session) await endSession(tx, visit.session.hash);
    return startSession(tx, { userId: person.userId, step: next, device: visit.device, address: visit.address, now });
  }, AGAIN);
  if (token === null) {
    await refusedLine(core, person.userId, 'A sign-in with this person\'s name was refused.', visit.address);
    throw new BadInput(NOT_RIGHT);
  }
  return { step: next, token };
}

/** Uses up one code of the app or one recovery code, each in one statement, so that it counts once whoever else sends it at the same moment. */
async function useCode(core: Core, db: Db, person: Person, typed: string, now: Date): Promise<'app' | 'recovery' | null> {
  if (looksLikeAppCode(typed)) {
    const step = person.otpSecret === null ? null : stepOfCode(core.team.unseal(person.otpSecret), typed, now);
    if (step === null) return null;
    const { rows } = await db.query('UPDATE team_people SET otp_last_step = $2::bigint WHERE user_id = $1 AND otp_secret = $3 AND (otp_last_step IS NULL OR otp_last_step < $2::bigint) RETURNING 1 AS used', [person.userId, step, person.otpSecret]);
    return rows.length > 0 ? 'app' : null;
  }
  const hash = codeHash(typed);
  if (hash === null) return null;
  const { rows } = await db.query('UPDATE team_people SET recovery_hashes = array_remove(recovery_hashes, $2) WHERE user_id = $1 AND $2 = ANY(recovery_hashes) RETURNING 1 AS used', [person.userId, hash]);
  return rows.length > 0 ? 'recovery' : null;
}

/** Whether a code would be taken at this moment, without using it up. */
function wouldTake(core: Core, person: Person, typed: unknown, now: Date): boolean {
  if (typeof typed !== 'string' || typed.length > 100) return false;
  if (looksLikeAppCode(typed)) {
    const step = person.otpSecret === null ? null : stepOfCode(core.team.unseal(person.otpSecret), typed, now);
    return step !== null && (person.otpLastStep === null || person.otpLastStep < step);
  }
  const hash = codeHash(typed);
  return hash !== null && person.recoveryHashes.includes(hash);
}

/** Somebody had the right password and no right code: the person finds it in their notices, once an hour at most. */
async function tellOfWrongCode(core: Core, person: Person, now: Date): Promise<void> {
  if (person.triesToldAt !== null && now.getTime() - person.triesToldAt.getTime() < HOUR && now >= person.triesToldAt) return;
  const { rows } = await core.db.query('UPDATE team_people SET tries_told_at = $2::timestamptz WHERE user_id = $1 AND tries_told_at IS NOT DISTINCT FROM $3::timestamptz RETURNING 1 AS told', [person.userId, now.toISOString(), person.triesToldAt?.toISOString() ?? null]);
  if (rows.length === 0) return;
  const when = now.toLocaleString('en-US', { timeZone: core.users.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  await notify(core.db, now, { userId: person.userId, title: 'A sign-in with your password was stopped', text: `On ${when} somebody typed your right password but no right code. If that wasn't you, change your password.`, href: MY_SIGN_IN });
}

/**
 * Which count a code belongs to. Somebody who is signed in has one for the codes they are asked again. Before that, a browser that the
 * person has signed in with before has a count of its own, and all other browsers share one: whoever has the password and guesses codes
 * elsewhere never makes the person wait at their own browser.
 */
function codesAt(core: Core, person: Person, { session, mark }: Pick<Visit, 'session' | 'mark'>): Counted {
  return session?.step === 'in' ? { kind: 'codes-in', userId: person.userId } : { kind: 'codes', userId: person.userId, device: core.team.deviceOf(mark, person) ?? '' };
}

/**
 * Counts a try at a code and checks it. Too many wrong ones end the half session; the wait holds wherever the same count is asked.
 * `mayGoOn` is asked when the code is right, before it is used up. When it refuses, the try is given back and the code still counts.
 */
async function codeOrRefuse(core: Core, person: Person, typed: unknown, session: Session | null, counted: Counted, mayGoOn?: () => Promise<void>): Promise<'app' | 'recovery'> {
  const now = core.now();
  let count: number;
  try {
    count = await countFor(core, counted, FOR_CODES, TOO_OFTEN.codes);
  } catch (error) {
    if (session && session.step !== 'in') await endSession(core.db, session.hash);
    throw error;
  }
  if (mayGoOn && wouldTake(core, person, typed, now)) {
    await mayGoOn().catch(async (error: unknown) => {
      await core.team.tries.giveBack(core.db, counted);
      throw error;
    });
  }
  const used = typeof typed === 'string' && typed.length <= 100 ? await useCode(core, core.db, person, typed, now) : null;
  if (used) return used;
  if (session && session.step !== 'in' && count >= FOR_CODES.free) await endSession(core.db, session.hash);
  throw new BadInput(CODE_NOT_RIGHT);
}

/** The second step: a code of the app, or a recovery code. The half session ends, and a new one begins with a token of its own. */
export async function secondStep(core: Core, typed: unknown, visit: Visit): Promise<Entered> {
  const { db } = core;
  const now = core.now();
  const half = visit.session;
  if (!half || half.step !== 'second-step') throw new SignInFirst();
  const person = await personById(db, half.userId);
  if (!person || person.state !== 'active' || person.otpSecret === null) {
    await endSession(db, half.hash);
    throw new SignInFirst();
  }
  const device = core.team.deviceOf(visit.mark, person);
  const counted = codesAt(core, person, visit);
  let used: 'app' | 'recovery';
  try {
    // After a restore only an admin gets in, until one has looked at who can sign in again. Whoever is refused for that is told so
    // only when their code is right, and it takes nothing from them: the code is not used up, and the try does not count. During a
    // wait a right code gets the same answer as a wrong one, or guessing would have no limit here.
    used = await codeOrRefuse(core, person, typed, half, counted, () => refuseAfterRestore(core, db, person.userId, visit));
  } catch (error) {
    if (error instanceof BadInput) {
      await tellOfWrongCode(core, person, now);
      await refusedLine(core, person.userId, 'The password was right, the code was not.', visit.address);
    }
    throw error;
  }
  // Once more, now that the code is used up: a restore may have come in between.
  await refuseAfterRestore(core, db, person.userId, visit);
  const token = await db.transaction(async (tx) => {
    // Of two requests with the same half session only one goes on, and none after a reset or a switching off, which end it.
    if ((await holdPerson(tx, person.userId))?.state !== 'active' || !(await endSession(tx, half.hash))) throw new SignInFirst();
    // Only the counts of this browser start anew. Whoever guesses elsewhere, at the password or at the codes, goes on waiting there.
    await core.team.tries.forget(tx, [counted, { kind: 'old-password', userId: person.userId }]);
    await tx.query('UPDATE team_people SET wrong_tries = 0, last_seen_at = $2::timestamptz WHERE user_id = $1', [person.userId, now.toISOString()]);
    await writeLog(tx, { at: now, who: person.userId, what: 'sign-in', text: `${await nameOf(core, tx, person.userId)} signed in${used === 'recovery' ? ' with a recovery code' : ''}.`, address: visit.address });
    return startSession(tx, { userId: person.userId, step: 'in', device: visit.device, address: visit.address, now, byRecovery: used === 'recovery', provenAt: now });
  }, AGAIN);
  if (used === 'recovery') {
    const left = (await personById(db, person.userId))?.recoveryHashes.length ?? 0;
    const codes = left === 0 ? 'That was your last recovery code.' : `${left} of your recovery codes ${left === 1 ? 'is' : 'are'} left.`;
    await notify(db, now, {
      userId: person.userId, title: 'A recovery code was used to sign in', href: MY_SIGN_IN,
      text: `${codes} If your phone is gone, set up a new phone now under Settings, My sign-in: for the next 15 minutes your password is enough for it. If it wasn't you who signed in, change your password.`,
    });
  }
  return { step: 'in', token, mark: device === null ? core.team.deviceMark(person) : undefined };
}

/** Signs out: the row goes first, so the cookie is worth nothing even if the browser keeps it. */
export async function signOut(core: Core, { session, address }: Visit): Promise<void> {
  if (!session) return;
  await endSession(core.db, session.hash);
  if (session.step === 'in') await writeLog(core.db, { at: core.now(), who: session.userId, what: 'signed-out', text: `${await nameOf(core, core.db, session.userId)} signed out.`, address });
}

async function personIn(core: Core, session: Session | null): Promise<Person> {
  const person = session?.step === 'in' ? await personById(core.db, session.userId) : null;
  if (!person || person.state !== 'active') throw new SignInFirst();
  return person;
}

/**
 * Asks for the present password again, from somebody who is signed in. A thief with an open session must not be able to guess it: the
 * fifth wrong one ends every session of the person. During the wait that follows nothing is looked at and nothing ends, so a person
 * who signed in again and types the right password a moment too early is told to wait and stays in.
 */
export async function passwordAgain(core: Core, person: Person, typed: unknown): Promise<void> {
  const counted: Counted = { kind: 'old-password', userId: person.userId };
  const count = await countFor(core, counted, FOR_A_NAME, TOO_OFTEN.password);
  if ((await notWhenBusy(core, [counted], core.team.passwords.check(short(typed, 5000), person.passwordHash, true))).right) return core.team.tries.forget(core.db, [counted]);
  if (count >= FOR_A_NAME.free) {
    await endSessionsOf(core.db, person.userId);
    await writeLog(core.db, { at: core.now(), who: person.userId, what: 'session-ended', text: 'The present password was typed wrong too often, so this person was signed out everywhere.' });
    throw new SignInFirst();
  }
  throw new BadInput(PASSWORD_NOT_RIGHT);
}

async function wordsOf(core: Core, db: Db, person: Pick<Person, 'userId' | 'loginName'>, team: Team): Promise<string[]> {
  const values = (await core.platform.records.get(core.systemContext('job', db), 'User', person.userId))?.values;
  return ownWords(person.loginName, fullName(values), ...['Email', 'Username', 'Alias'].map((field) => String(values?.[field] ?? '')), team.name);
}

/**
 * A new password, chosen by the person. Their other sessions end, and so do the keys of their AI programs: whoever changes a password
 * wants everything out that got in with the old one. This session goes on with a new token, and marks of known devices stop counting.
 */
export async function changePassword(core: Core, old: unknown, next: unknown, visit: Visit): Promise<Entered & { readonly keysEnded: number }> {
  const { db } = core;
  const now = core.now();
  const person = await personIn(core, visit.session);
  const { session } = visit;
  if (!session) throw new SignInFirst();
  if (typeof next !== 'string') throw new BadInput('Type the new password.');
  // First what costs nothing: a password that can't be chosen is no try at the old one.
  const problem = await core.team.passwords.problemWith(next, await wordsOf(core, db, person, await teamOf(db)));
  if (problem) throw new BadInput(problem);
  await passwordAgain(core, person, old);
  const hash = await core.team.passwords.hash(next);
  const token = await db.transaction(async (tx) => {
    // The session that asks must still be there, and the password that was just proven must still be the person's: an admin's reset
    // a moment ago is not undone by a change that was under way.
    const held = await holdPerson(tx, person.userId);
    if (held?.state !== 'active' || held.passwordHash !== person.passwordHash || !(await endSession(tx, session.hash))) throw new SignInFirst();
    await tx.query('UPDATE team_people SET password_hash = $2, password_at = $3::timestamptz WHERE user_id = $1', [person.userId, hash, now.toISOString()]);
    await endSessionsOf(tx, person.userId);
    await cancelInvitations(tx, person.userId);
    const keys = await cancelAiKeys(tx, person.userId);
    await writeLog(tx, { at: now, who: person.userId, what: 'password-changed', text: `${await nameOf(core, tx, person.userId)} changed their password.${keysEnded(keys, 'Their')}`, address: visit.address });
    await notify(tx, now, {
      userId: person.userId, title: 'Your password was changed', href: MY_SIGN_IN,
      text: `It was changed at ${visit.device}, from the address ${visit.address}. You were signed out everywhere else.${keysEnded(keys, 'Your')}${keys > 0 ? ` ${NEW_KEYS}` : ''} If that wasn't you, ask an admin to reset your sign-in.`,
    });
    return { keys, token: await startSession(tx, { userId: person.userId, step: 'in', device: visit.device, address: visit.address, now, provenAt: session.provenAt }) };
  }, AGAIN);
  return { step: 'in', token: token.token, mark: core.team.deviceMark({ userId: person.userId, passwordAt: now }), keysEnded: token.keys };
}

/**
 * A new secret for the authenticator app. It is shown once and counts from its first right code. Somebody who is signed in gives their
 * password and a present code first. Whoever signed in with a recovery code a moment ago has no present code: for them the password is enough.
 */
export async function startAuthenticator(core: Core, body: { readonly password?: unknown; readonly code?: unknown }, { session }: Visit): Promise<AuthenticatorView> {
  const { db } = core;
  if (!session || session.step === 'second-step') throw new SignInFirst();
  const person = await personById(db, session.userId);
  if (!person || person.state !== 'active') throw new SignInFirst();
  if (session.step === 'in') {
    const now = core.now().getTime();
    const code = typeof body.code === 'string' && body.code.trim() !== '' ? body.code : null;
    const afterRecovery = session.byRecovery && now >= session.started.getTime() && now - session.started.getTime() < AFTER_RECOVERY_MS;
    if (typeof body.password !== 'string' || (code === null && !afterRecovery)) {
      throw new BadInput('To set up a new authenticator, type your password and a code from the present one. Without the old one, sign in with a recovery code and set it up right after, or ask an admin to reset it.');
    }
    await passwordAgain(core, person, body.password);
    if (code !== null) {
      const counted = codesAt(core, person, { session, mark: null });
      await codeOrRefuse(core, person, code, session, counted);
      await core.team.tries.forget(db, [counted]);
    }
  } else if (person.otpSecret !== null) {
    // Nobody with an authenticator sets up another one from a half session.
    throw new SignInFirst();
  }
  const secret = newSecret();
  await db.query('UPDATE team_people SET otp_pending = $2, otp_pending_at = $3::timestamptz WHERE user_id = $1', [person.userId, core.team.seal(secret), core.now().toISOString()]);
  return { address: addressFor(secret, person.loginName, teamName(await teamOf(db))), secret };
}

/**
 * The first right code of a new authenticator makes it count, and is used up by that. New recovery codes come with it and the old ones stop.
 * Every other session of the person ends, and the keys of their AI programs too: a new authenticator is set up when the old one may be
 * in somebody else's hands. Wrong codes are counted here as everywhere: an open set-up is no place to guess without end.
 */
export async function confirmAuthenticator(core: Core, typed: unknown, visit: Visit): Promise<{ readonly codes: readonly string[]; readonly keysEnded: number; readonly entered: Entered }> {
  const { db } = core;
  const now = core.now();
  const { session } = visit;
  if (!session || session.step === 'second-step') throw new SignInFirst();
  const person = await personById(db, session.userId);
  if (!person || person.state !== 'active' || (session.step === 'set-up' && person.otpSecret !== null)) throw new SignInFirst();
  if (person.otpPending === null || person.otpPendingAt === null || now.getTime() - person.otpPendingAt.getTime() >= SET_UP_MS || now < person.otpPendingAt) throw new BadInput('Setting up the authenticator took too long. Start it again.');
  const counted = codesAt(core, person, visit);
  const count = await countFor(core, counted, FOR_CODES, TOO_OFTEN.codes).catch(async (error: unknown) => {
    if (session.step !== 'in') await endSession(db, session.hash);
    throw error;
  });
  const secret = core.team.unseal(person.otpPending);
  const step = typeof typed === 'string' && typed.length <= 100 ? stepOfCode(secret, typed, now) : null;
  if (step === null) {
    if (session.step !== 'in' && count >= FOR_CODES.free) await endSession(db, session.hash);
    const off = typeof typed === 'string' && typed.length <= 100 ? minutesOff(secret, typed, now) : null;
    throw new BadInput(off === null ? CODE_NOT_RIGHT : `Your phone and this computer differ by about ${off} ${off === 1 ? 'minute' : 'minutes'}. Set the time on both to automatic, then try a new code.`);
  }
  if (session.step !== 'in') {
    // A right code that is refused for this is not held against the person.
    await refuseAfterRestore(core, db, person.userId, visit).catch(async (error: unknown) => {
      await core.team.tries.giveBack(db, counted);
      throw error;
    });
  }
  const { codes, hashes } = newRecoveryCodes();
  const { token, keys } = await db.transaction(async (tx) => {
    // The session that sets it up must still be there: a reset or a switching off a moment ago ended it, and no new one follows from it.
    if ((await holdPerson(tx, person.userId))?.state !== 'active' || !(await endSession(tx, session.hash))) throw new SignInFirst();
    const { rows } = await tx.query(
      'UPDATE team_people SET otp_secret = otp_pending, otp_pending = NULL, otp_pending_at = NULL, otp_last_step = $3::bigint, recovery_hashes = $4::text[], set_up_until = NULL, wrong_tries = 0, last_seen_at = $5::timestamptz WHERE user_id = $1 AND otp_pending = $2 RETURNING 1 AS mine',
      [person.userId, person.otpPending, step, hashes, now.toISOString()]);
    if (rows.length === 0) throw new BadInput(CODE_NOT_RIGHT);
    await core.team.tries.forget(tx, [counted]);
    // The session that set it up goes on with a new token. Every other one of the person ends, with the keys of their AI programs.
    await endSessionsOf(tx, person.userId);
    const ended = await cancelAiKeys(tx, person.userId);
    const name = await nameOf(core, tx, person.userId);
    await writeLog(tx, { at: now, who: person.userId, what: session.step === 'in' ? 'person-changed' : 'sign-in', text: session.step === 'in' ? `${name} set up a new authenticator.${keysEnded(ended, 'Their')}` : `${name} set up their authenticator and signed in.`, address: visit.address });
    if (session.step === 'in') {
      await notify(tx, now, {
        userId: person.userId, title: 'A new authenticator was set up', href: MY_SIGN_IN,
        text: `It was set up at ${visit.device}, from the address ${visit.address}. The one before it and the old recovery codes are worth nothing now, and you were signed out everywhere else.${keysEnded(ended, 'Your')}${ended > 0 ? ` ${NEW_KEYS}` : ''} If that wasn't you, ask an admin to reset your sign-in.`,
      });
    }
    return { keys: ended, token: await startSession(tx, { userId: person.userId, step: 'in', device: visit.device, address: visit.address, now, provenAt: now }) };
  }, AGAIN);
  // In an office the other computers get in from the moment an admin can sign in.
  if ((await teamOf(db)).mode === 'office' && (await rightsOf(db, person.userId)).all) await core.office.opened();
  return { codes, keysEnded: keys, entered: { step: 'in', token, mark: core.team.deviceMark(person) } };
}

/**
 * How much is asked again. `always`: the password and a code. `when-old`: the password, and a code unless one was typed in this
 * session in the last few minutes. `nothing-when-fresh`: nothing for those few minutes, and both after them.
 */
export type Asked = 'always' | 'when-old' | 'nothing-when-fresh';

/**
 * For what an open session alone must not do, however long it has been open: the person's password and a code, both counted like a
 * sign-in. Somebody who leaves a computer signed in leaves nobody the means for it. A code counts as fresh for the session it was
 * typed in and for no other: a copy of the session's cookie gains nothing when the person signs in somewhere else. All that is
 * missing is named at once, so that the page can ask for it. Gives the person.
 */
export async function proveAgain(core: Core, password: unknown, code: unknown, { session }: Visit, asked: Asked = 'always'): Promise<Person> {
  const person = await personIn(core, session);
  if (!session) throw new SignInFirst();
  const [now, last] = [core.now().getTime(), session.provenAt?.getTime() ?? null];
  // A time that lies ahead of the clock says nothing about how long ago it was.
  const fresh = asked !== 'always' && last !== null && now - last < CODE_FRESH_MS && last - now < 60_000;
  if (fresh && asked === 'nothing-when-fresh') return person;
  if (person.otpSecret === null) throw new SignInFirst();
  const typed = typeof code === 'string' && code.trim() !== '' ? code : null;
  const missing = [...(typeof password !== 'string' || password === '' ? ['password' as const] : []), ...(typed === null && !fresh ? ['code' as const] : [])];
  if (missing.length > 0) throw new ProveFirst(missing);
  await passwordAgain(core, person, password);
  if (typed !== null) {
    const counted = codesAt(core, person, { session, mark: null });
    await codeOrRefuse(core, person, typed, session, counted);
    await core.team.tries.forget(core.db, [counted]);
    await provenNow(core.db, session.hash, core.now());
  }
  return person;
}

/** New recovery codes; the old ones stop. The password alone is not enough to get them: a code of the app is asked too. */
export async function newCodes(core: Core, password: unknown, code: unknown, visit: Visit): Promise<readonly string[]> {
  const person = await personIn(core, visit.session);
  if (person.otpSecret === null) throw new SignInFirst();
  await passwordAgain(core, person, password);
  if (typeof code !== 'string' || !looksLikeAppCode(code)) throw new BadInput('Type a code from your authenticator app too.');
  const counted = codesAt(core, person, visit);
  await codeOrRefuse(core, person, code, visit.session, counted);
  const { codes, hashes } = newRecoveryCodes();
  const { session } = visit;
  await core.db.transaction(async (tx) => {
    // Codes for the authenticator that was just proven, from a session that still stands: not after a reset that came meanwhile.
    if (!session || !(await stillIn(tx, session))) throw new SignInFirst();
    const { rows } = await tx.query('UPDATE team_people SET recovery_hashes = $2::text[] WHERE user_id = $1 AND otp_secret = $3 RETURNING 1 AS mine', [person.userId, hashes, person.otpSecret]);
    if (rows.length === 0) throw new SignInFirst();
    await core.team.tries.forget(tx, [counted]);
    await writeLog(tx, { at: core.now(), who: person.userId, what: 'person-changed', text: `${await nameOf(core, tx, person.userId)} made new recovery codes.`, address: visit.address });
    await notify(tx, core.now(), {
      userId: person.userId, title: 'New recovery codes were made', href: MY_SIGN_IN,
      text: `They were made at ${visit.device}, from the address ${visit.address}. The old ones are worth nothing now. If that wasn't you, change your password and set up a new authenticator.`,
    });
  }, AGAIN);
  return codes;
}

/** Who an invitation is for. Looking changes nothing, however often. One that can't be used says no more than one that never was. */
export async function invitationView(core: Core, token: unknown, visit: Visit): Promise<InvitationView | null> {
  const found = typeof token === 'string' ? await lookAt(core.db, token, core.now()) : null;
  const person = found && await personById(core.db, found.userId);
  if (!found || !person || person.state === 'off') {
    await countUnknown(core, visit.address);
    return null;
  }
  return { team: teamName(await teamOf(core.db)), name: await nameOf(core, core.db, person.userId), loginName: person.loginName, what: found.what, expiresAt: found.expires.toISOString() };
}

/**
 * Takes an invitation. A new person or a reset password: the password is chosen here, and a weak one does not use the invitation up.
 * A reset authenticator: the present password is asked, and wrong ones are counted for this invitation alone. Nobody is signed in by an
 * invitation alone: the authenticator is set up next, or its code is asked. A good invitation works whatever was counted before it,
 * for its person, their name or the address: nobody without it can make it wait, and with it every wait of the person ends.
 */
export async function takeInvitation(core: Core, token: unknown, password: unknown, visit: Visit): Promise<Entered | null> {
  const { db } = core;
  const now = core.now();
  const found = typeof token === 'string' ? await lookAt(db, token, now) : null;
  const person = found && await personById(db, found.userId);
  if (!found || !person || person.state === 'off' || typeof token !== 'string') {
    await countUnknown(core, visit.address);
    return null;
  }
  if (typeof password !== 'string') throw new BadInput('Type a password.');
  const own: Counted = { kind: 'invitation', hash: hashOf(token) };
  let hash: string | null = null;
  if (found.what === 'authenticator') {
    await countFor(core, own, FOR_A_NAME, TOO_OFTEN.invitation);
    if (!(await core.team.passwords.check(password, person.passwordHash, true)).right) throw new BadInput(PASSWORD_NOT_RIGHT);
  } else {
    const problem = await core.team.passwords.problemWith(password, await wordsOf(core, db, person, await teamOf(db)));
    if (problem) throw new BadInput(problem);
    hash = await core.team.passwords.hash(password);
  }
  return db.transaction(async (tx) => {
    // The person's row first, as everywhere: a reset or a switching off at the same moment waits, or was first and took the invitation away.
    const held = await holdPerson(tx, person.userId);
    if (!held || held.state === 'off') return null;
    const taken = await take(tx, token, now);
    if (!taken) return null;
    const next: Step = hash !== null && held.otpSecret !== null ? 'second-step' : 'set-up';
    if (hash !== null) await tx.query("UPDATE team_people SET password_hash = $2, password_at = $3::timestamptz, state = 'active', wrong_tries = 0 WHERE user_id = $1", [person.userId, hash, now.toISOString()]);
    if (next === 'set-up') await tx.query('UPDATE team_people SET set_up_until = $2::timestamptz WHERE user_id = $1', [person.userId, new Date(Math.max(taken.expires.getTime(), now.getTime() + HOUR)).toISOString()]);
    await endSessionsOf(tx, person.userId);
    if (visit.session) await endSession(tx, visit.session.hash);
    await core.team.tries.forgetPerson(tx, person.userId);
    await core.team.tries.forget(tx, [own, { kind: 'name', name: person.loginName }, { kind: 'name-late', name: person.loginName }, { kind: 'name-at', name: person.loginName, address: addressGroup(visit.address) ?? 'here' }]);
    await writeLog(tx, { at: now, who: person.userId, what: taken.what === 'join' ? 'person-changed' : 'password-changed', text: `${await nameOf(core, tx, person.userId)} ${taken.what === 'join' ? 'took their invitation and chose a password' : taken.what === 'password' ? 'chose a new password after a reset' : 'took the invitation to set up a new authenticator'}.`, address: visit.address });
    return { step: next, token: await startSession(tx, { userId: person.userId, step: next, device: visit.device, address: visit.address, now }) };
  }, AGAIN);
}

/** What the first admin types. */
export interface FirstAdmin { readonly team: string; readonly name: string; readonly loginName: string; readonly password: string }

const LOGIN_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._@+-]{2,79}$/u;

/** Reads the form of the first admin, with every fault at once. The password is judged with their own names beside it. */
export async function readFirstAdmin(core: Core, body: { readonly team?: unknown; readonly name?: unknown; readonly loginName?: unknown; readonly password?: unknown }, own: readonly (string | null | undefined)[] = []): Promise<FirstAdmin> {
  const [team, name] = [short(body.team, 200).replace(/\s+/g, ' ').trim(), short(body.name, 200).replace(/\s+/g, ' ').trim()];
  const loginName = loginNameOf(short(body.loginName, 200));
  const problems: string[] = [];
  if (team.length < 1 || team.length > 80) problems.push('Give the team a name of at most 80 characters.');
  if (name.length < 1 || name.length > 120) problems.push('Give your name.');
  if (!LOGIN_NAME.test(loginName)) problems.push('The sign-in name needs 3 to 80 letters or figures, without a space. A dot, a dash or an e-mail address is fine.');
  const password = typeof body.password === 'string' ? body.password : '';
  const weak = await core.team.passwords.problemWith(password, ownWords(loginName, name, team, ...own));
  if (weak) problems.push(weak);
  if (problems.length > 0) throw new BadInput(problems.join(' '));
  return { team, name, loginName, password };
}

/** The last word is the last name. */
const namesOf = (name: string): { readonly FirstName: string | null; readonly LastName: string } => {
  const words = name.split(' ').filter(Boolean);
  return words.length < 2 ? { FirstName: null, LastName: (words[0] ?? name).slice(0, 80) } : { FirstName: words.slice(0, -1).join(' ').slice(0, 40), LastName: words.at(-1)!.slice(0, 80) };
};

export const NAME_TAKEN = 'Somebody else in this team has this sign-in name. Choose another one.';

/** An authenticator that its person has shown to work: the secret, the step of the code they typed, and what is kept of their recovery codes. */
export interface AppReady { readonly secret: string; readonly step: number; readonly recoveryHashes: readonly string[] }

/**
 * Makes the owner's own User record the first admin, inside the caller's transaction. Their records keep their owner. The user name of that
 * record stays; the sign-in name is kept with the team. With an authenticator that is ready they are signed in at once. Without one
 * they get the half session in which they set it up.
 */
export async function makeFirstAdmin(core: Core, tx: Db, userId: string, first: Pick<FirstAdmin, 'name' | 'loginName'>, hash: string, visit: Visit, app: AppReady | null = null): Promise<Entered> {
  const now = core.now();
  const taken = await personByLoginName(tx, first.loginName);
  if (taken && taken.userId !== userId) throw new BadInput(NAME_TAKEN);
  await core.platform.records.update(core.systemContext('job', tx), 'User', userId, { ...namesOf(first.name), IsActive: true });
  await tx.query(
    `INSERT INTO team_people (user_id, login_name, role_id, state, password_hash, password_at, set_up_until, added_at, otp_secret, otp_last_step, recovery_hashes, last_seen_at)
     VALUES ($1, $2, 'admin', 'active', $3, $4::timestamptz, $5::timestamptz, $4::timestamptz, $6, $7::bigint, $8::text[], $9::timestamptz)
     ON CONFLICT (user_id) DO UPDATE SET login_name = excluded.login_name, role_id = 'admin', manager_id = NULL, apps = NULL, state = 'active', password_hash = excluded.password_hash, password_at = excluded.password_at,
       otp_secret = excluded.otp_secret, otp_last_step = excluded.otp_last_step, otp_pending = NULL, otp_pending_at = NULL, recovery_hashes = excluded.recovery_hashes, set_up_until = excluded.set_up_until,
       wrong_tries = 0, tries_told_at = NULL, last_seen_at = COALESCE(excluded.last_seen_at, team_people.last_seen_at)`,
    [userId, first.loginName, hash, now.toISOString(), app ? null : new Date(now.getTime() + FINISH_WITHIN_MS).toISOString(), app ? core.team.seal(app.secret) : null, app?.step ?? null, [...(app?.recoveryHashes ?? [])], app ? now.toISOString() : null]);
  await endSessionsOf(tx, userId);
  await core.team.tries.forgetPerson(tx, userId);
  const step = app ? 'in' : 'set-up';
  // With an authenticator that is ready, its first code was typed a moment ago.
  const token = await startSession(tx, { userId, step, device: visit.device, address: visit.address, now, provenAt: app ? now : null });
  return app ? { step, token, mark: core.team.deviceMark({ userId, passwordAt: now }) } : { step, token };
}

/**
 * The first admin of a new server, with the code that only the server itself shows. Closed from the moment there is an admin: that is
 * decided in the same transaction that makes one, so of two claims at once one wins. Null: refused.
 */
export async function claim(core: Core, body: { readonly code?: unknown; readonly team?: unknown; readonly name?: unknown; readonly loginName?: unknown; readonly password?: unknown }, visit: Visit): Promise<Entered | null> {
  const { db } = core;
  const now = core.now();
  if ((await teamOf(db)).mode !== 'server' || await anAdminIsThere(db)) return null;
  // The code first, without using it up: only for whoever has it is a password judged and hashed.
  if (!(await claimCodeIsGood(db, short(body.code, 100), now))) {
    await countUnknown(core, visit.address);
    return null;
  }
  const first = await readFirstAdmin(core, body);
  const hash = await core.team.passwords.hash(first.password);
  return db.transaction(async (tx) => {
    await takeTurns(tx);
    const team = await teamOf(tx);
    if (team.mode !== 'server' || await anAdminIsThere(tx) || !(await takeClaimCode(tx, short(body.code, 100), now))) return null;
    const owner = await core.users.owner(tx, team);
    const entered = await makeFirstAdmin(core, tx, owner.id, first, hash, visit);
    await tx.query('UPDATE team_state SET team = $1, since = COALESCE(since, $2::timestamptz)', [first.team, now.toISOString()]);
    await writeLog(tx, { at: now, who: owner.id, what: 'claimed', text: `${first.name} became the first admin of this server, with the code from the server itself.`, address: visit.address });
    return entered;
  });
}
