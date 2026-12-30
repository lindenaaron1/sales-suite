import { BadInput, isRecordId, notFound, Refusal } from '@sales-suite/app-builder';
import type { Db } from '@sales-suite/platform';
import type { AfterRestoreView, AiKeyRow, EarlierPerson, LogView, NewInvitation, PersonRow, RecoveryCodesView, SessionRow, SignInAnswer, TurningOnView } from '@sales-suite/platform/team-api';
import { routesFor, type SalesCall } from '../http/route.js';
import { notify } from '../core/notices.js';
import { afterRestore, lookedAtPeople, namedOff } from '../team/after-restore.js';
import { aiKeysOf, cancelAiKey, cancelAiKeys, makeAiKey, type AiKey } from '../team/ai-keys.js';
import { LOG_KINDS, readLog, writeLog } from '../team/log.js';
import { addPerson, changePerson, fullName, inviteAgain, loginNameOf, nameOf, peopleOf, personById, resetPerson, switchOff, switchOn, takeBackInvitation, type By } from '../team/people.js';
import { rolesOf } from '../team/rights.js';
import { endSessionById, endSessionsOf, sessionsOf, stillIn } from '../team/sessions.js';
import { proveAgain, type Asked } from '../team/sign-in.js';
import { NO_TEAM, ONLY_ADMINS, SignInFirst } from '../team/sign-in-errors.js';
import { idleMinutesOf } from '../team/state.js';
import { confirmTurningOn, earlierPeople, finishTurningOn, turnOff, turnOn } from '../team/state-on-off.js';

function inATeam({ team }: SalesCall): void {
  if (team.mode === 'solo') throw new Refusal(404, NO_TEAM);
}

/** The people of the team, their sign-ins and the history are an admin's to see and to change. */
function onlyAdmins(call: SalesCall): void {
  inATeam(call);
  if (!call.user.rights.all) throw new Refusal(403, ONLY_ADMINS);
}

/**
 * For what an open session alone must not be able to do. Both come in the body, as `password` and `code`. For a key, a new admin
 * and a reset of somebody else the password is asked every time, and a code when the last one of this session is more than a few
 * minutes old. `whenOld`: for what else gives somebody a way in, nothing is asked for those few minutes, so that an admin who adds
 * ten people types it once, and both are asked after them.
 */
const prove = async ({ core, body, visit }: SalesCall, asked: Asked = 'when-old'): Promise<void> => { await proveAgain(core, body.raw('password'), body.raw('code'), visit, asked); };
const WHEN_OLD: Asked = 'nothing-when-fresh';

const isAdminRole = async (db: Db, role: unknown): Promise<boolean> => typeof role === 'string' && (await rolesOf(db)).some((one) => one.id === role && one.admin);
/** Whether a change gives the person another role, another manager or another sign-in name than they have. */
async function isOther({ core, body }: SalesCall, id: string): Promise<boolean> {
  const person = await personById(core.db, id);
  const [role, manager, login] = [body.raw('role'), body.raw('managerId'), body.raw('loginName')];
  return (typeof login === 'string' && loginNameOf(login) !== person?.loginName) || (typeof role === 'string' && role !== person?.roleId) || (body.has('managerId') && (manager || null) !== (person?.managerId ?? null));
}
/** Whether this person holds the role of an admin now. */
async function isAdmin(db: Db, id: string): Promise<boolean> {
  const person = isRecordId(id) ? await personById(db, id) : null;
  return person !== null && isAdminRole(db, person.roleId);
}

/** Who does it, for the history. */
const by = ({ user, visit }: SalesCall): By => ({ id: user.id, name: fullName(user.values) || 'An admin', address: visit.address });

async function keyRows({ core, ctx }: SalesCall, keys: readonly AiKey[]): Promise<AiKeyRow[]> {
  const names = new Map<string, string>();
  for (const id of new Set(keys.map((key) => key.userId))) names.set(id, await nameOf(core, ctx.db, id));
  return keys.map(({ userId, ...key }) => ({ ...key, person: { id: userId, name: names.get(userId)! } }));
}

async function log(call: SalesCall): Promise<LogView> {
  onlyAdmins(call);
  const { core, ctx, query } = call;
  const before = query.has('before') ? String(query.int('before', { min: 1, max: Number.MAX_SAFE_INTEGER })) : null;
  const what = query.has('what') && query.text('what', { max: 40 }) !== '' ? query.oneOf('what', LOG_KINDS) : null;
  const who = query.has('who') && query.text('who', { max: 40 }) !== '' ? query.id('who') : null;
  const { rows, more } = await readLog(ctx.db, { before, who, what, limit: query.int('limit', { min: 1, max: 500, fallback: 100 }) });
  const names = new Map<string, string>();
  for (const id of new Set(rows.flatMap((row) => (row.who === null ? [] : [row.who])))) names.set(id, await nameOf(core, ctx.db, id));
  return { lines: rows.map(({ who: id, ...row }) => ({ ...row, who: id === null ? null : { id, name: names.get(id)! } })), more };
}

/**
 * The people of a team and how they get in: adding, inviting, resetting and switching off for admins; one's own sessions and the keys
 * of one's own AI programs for everybody; and turning the team on and off. None of these is open to an AI program. What would let
 * somebody in for good through a session that was left open asks for the password again: a new key, a new person, an invitation,
 * switching somebody on, another role, manager or sign-in name for somebody, a reset of somebody else, and turning the team off.
 */
export const teamPeopleRoutes = routesFor('page', [
  { method: 'GET', path: '/team/people', need: 'admin', run: async (call): Promise<PersonRow[]> => { onlyAdmins(call); return peopleOf(call.core, call.ctx.db); } },
  {
    method: 'POST', path: '/team/people', need: 'admin',
    run: async (call): Promise<NewInvitation> => {
      onlyAdmins(call);
      await prove(call, await isAdminRole(call.core.db, call.body.raw('role')) ? 'when-old' : WHEN_OLD);
      return addPerson(call.core, call.body, by(call));
    },
  },
  {
    method: 'PATCH', path: '/team/people/:id', need: 'admin',
    run: async (call): Promise<PersonRow> => {
      onlyAdmins(call);
      const [id, role] = [call.params.id('id'), call.body.raw('role')];
      if (await isAdminRole(call.core.db, role) && !(await isAdmin(call.core.db, id))) await prove(call);
      // Another role lets somebody see and do more, or less, and so does another manager: whoever stands above a person sees their
      // records. The name and the phone number of somebody change nothing of that.
      else if (await isOther(call, id)) await prove(call, WHEN_OLD);
      return changePerson(call.core, id, call.body, by(call));
    },
  },
  {
    method: 'POST', path: '/team/people/:id/invite', need: 'admin',
    run: async (call): Promise<NewInvitation> => {
      onlyAdmins(call);
      const id = call.params.id('id');
      await prove(call, await isAdmin(call.core.db, id) ? 'when-old' : WHEN_OLD);
      return inviteAgain(call.core, id, by(call));
    },
  },
  { method: 'DELETE', path: '/team/people/:id/invite', need: 'admin', run: async (call): Promise<PersonRow> => { onlyAdmins(call); return takeBackInvitation(call.core, call.params.id('id'), by(call)); } },
  {
    method: 'POST', path: '/team/people/:id/reset', need: 'admin',
    run: async (call): Promise<NewInvitation> => {
      onlyAdmins(call);
      const [id, what] = [call.params.id('id'), call.body.oneOf('what', ['password', 'authenticator'])];
      await prove(call);
      return resetPerson(call.core, id, what, by(call));
    },
  },
  {
    method: 'POST', path: '/team/people/:id/off', need: 'admin',
    run: async (call): Promise<PersonRow> => {
      onlyAdmins(call);
      return switchOff(call.core, call.params.id('id'), call.body.idOrNull('giveTo'), by(call));
    },
  },
  {
    method: 'POST', path: '/team/people/:id/on', need: 'admin',
    run: async (call): Promise<PersonRow> => {
      onlyAdmins(call);
      const id = call.params.id('id');
      await prove(call, await isAdmin(call.core.db, id) ? 'when-old' : WHEN_OLD);
      return switchOn(call.core, id, by(call));
    },
  },
  {
    method: 'GET', path: '/team/people/:id/sessions', need: 'admin',
    run: async (call): Promise<SessionRow[]> => {
      onlyAdmins(call);
      return sessionsOf(call.ctx.db, call.params.id('id'), null, call.ctx.now, idleMinutesOf(call.team));
    },
  },

  {
    method: 'GET', path: '/team/sessions', need: 'in',
    run: async ({ team, ctx, user, visit }): Promise<SessionRow[]> => (team.mode === 'solo' ? [] : sessionsOf(ctx.db, user.id, visit.session?.hash ?? null, ctx.now, idleMinutesOf(team))),
  },
  {
    // Ends the person's other sessions, for somebody who left a computer signed in or lost one. The keys of their AI programs end too,
    // because such a key lies on a computer like a session does. Only `{ keys: false }` keeps them.
    method: 'DELETE', path: '/team/sessions', need: 'in',
    run: async (call): Promise<{ readonly ended: number; readonly keysEnded: number }> => {
      inATeam(call);
      const { core, user, visit, body } = call;
      const withKeys = body.raw('keys') !== false;
      const [ended, keysEnded] = await core.db.transaction(async (tx) => [await endSessionsOf(tx, user.id, visit.session?.hash ?? null), withKeys ? await cancelAiKeys(tx, user.id) : 0] as const);
      if (ended > 0 || keysEnded > 0) {
        const keys = keysEnded === 0 ? '' : ` and ended ${keysEnded === 1 ? 'their key for an AI program' : `their ${keysEnded} keys for AI programs`}`;
        await writeLog(core.db, { at: core.now(), who: user.id, what: 'session-ended', text: `${by(call).name} signed out everywhere else${keys}.`, address: visit.address });
      }
      return { ended, keysEnded };
    },
  },
  {
    method: 'DELETE', path: '/team/sessions/:id', need: 'in',
    run: async (call) => {
      inATeam(call);
      const { core, user, visit, params } = call;
      const id = params.text('id', { max: 40 });
      const [mine] = (await sessionsOf(core.db, user.id, visit.session?.hash ?? null, core.now(), idleMinutesOf(call.team))).filter((row) => row.id === id);
      if (!mine || !(await endSessionById(core.db, user.id, id))) throw notFound('This session');
      if (mine.current) call.enter(null);
      await writeLog(core.db, { at: core.now(), who: user.id, what: 'session-ended', text: `${by(call).name} ended their session on ${mine.device}.`, address: visit.address });
      return { ok: true };
    },
  },

  { method: 'GET', path: '/team/log', need: 'admin', run: log },

  {
    method: 'GET', path: '/team/ai-keys', need: 'in',
    run: async (call): Promise<AiKeyRow[]> => {
      if (call.team.mode === 'solo') return [];
      const all = call.query.has('all') && call.query.text('all', { max: 5 }) === '1';
      if (all) onlyAdmins(call);
      return keyRows(call, await aiKeysOf(call.ctx.db, all ? null : call.user.id));
    },
  },
  {
    // The key is in this answer and nowhere else: the server keeps a hash of it. A key lets a program in for as long as nobody cancels
    // it, so the person's password is asked for it, and they find a notice of every new key behind the bell.
    method: 'POST', path: '/team/ai-keys', need: 'in',
    run: async (call): Promise<{ readonly key: string; readonly row: AiKeyRow }> => {
      inATeam(call);
      const { core, user, visit, body } = call;
      const label = body.text('label', { max: 80, fallback: '' }).replace(/\s+/g, ' ').trim() || 'AI program';
      if (/[\u0000-\u001f\u007f]/.test(label)) throw new BadInput('The name of the key can\'t be read.');
      await prove(call);
      const { session } = visit;
      const { key, row } = await core.db.transaction(async (tx) => {
        // A key outlasts the session that made it. So the session must still stand: a reset or a switching off cancels every key of
        // the person, and one that came a moment ago must not be followed by a new key.
        if (!session || !(await stillIn(tx, session))) throw new SignInFirst();
        const made = await makeAiKey(tx, user.id, label, core.now());
        await writeLog(tx, { at: core.now(), who: user.id, what: 'ai-key-made', text: `${by(call).name} made a key for an AI program.`, address: visit.address });
        await notify(tx, core.now(), {
          userId: user.id, title: 'A key for an AI program was made', href: '/settings/ai',
          text: `The key "${label}" was made at ${visit.device}, from the address ${visit.address}. A program with it reads and changes what you can. If that wasn't you, cancel the key under Settings, AI connection, and change your password.`,
        });
        return made;
      }, { repeatable: true });
      return { key, row: (await keyRows(call, [row]))[0]! };
    },
  },
  {
    method: 'DELETE', path: '/team/ai-keys/:id', need: 'in',
    run: async (call) => {
      inATeam(call);
      const { core, user, visit, params } = call;
      // An admin cancels anybody's key. Everybody else finds only their own.
      const gone = await cancelAiKey(core.db, params.text('id', { max: 40 }), user.rights.all ? null : user.id);
      if (!gone) throw notFound('This key');
      const whose = gone.userId === user.id ? 'one of their keys for an AI program' : `a key for an AI program of ${await nameOf(core, core.db, gone.userId)}`;
      await writeLog(core.db, { at: core.now(), who: user.id, what: 'ai-key-cancelled', text: `${by(call).name} cancelled ${whose}.`, address: visit.address });
      return { ok: true };
    },
  },

  {
    // After a backup was restored: who can sign in again, for the admin to look at before anybody else is let in.
    method: 'GET', path: '/team/after-restore', need: 'admin',
    run: async (call): Promise<AfterRestoreView | null> => {
      onlyAdmins(call);
      return afterRestore(call.core);
    },
  },
  {
    method: 'POST', path: '/team/after-restore/seen', need: 'admin',
    run: async (call): Promise<{ readonly ok: true; readonly switchedOff: number }> => {
      onlyAdmins(call);
      // It lets everybody of the backup in again, so it is not for a session that somebody left open.
      const off = namedOff(call.body.raw('off'));
      await prove(call, WHEN_OLD);
      return { ok: true, ...await lookedAtPeople(call.core, off, by(call)) };
    },
  },
  {
    // In a program without a team its one person does this, in three steps. Until the last one the program stays theirs alone.
    method: 'GET', path: '/team/office/earlier', need: 'admin',
    run: async (call): Promise<EarlierPerson[]> => {
      if (call.team.mode !== 'solo') onlyAdmins(call);
      return earlierPeople(call.core, call.user);
    },
  },
  {
    method: 'POST', path: '/team/office/on', need: 'admin',
    run: async (call): Promise<TurningOnView> => {
      if (call.team.mode !== 'solo') onlyAdmins(call);
      const { core, user, body } = call;
      return turnOn(core, { team: body.raw('team'), name: body.raw('name'), loginName: body.raw('loginName'), password: body.raw('password'), again: body.raw('again') }, user);
    },
  },
  {
    method: 'POST', path: '/team/office/on/confirm', need: 'admin',
    run: async (call): Promise<RecoveryCodesView> => {
      if (call.team.mode !== 'solo') onlyAdmins(call);
      return { codes: await confirmTurningOn(call.core, call.body.raw('code'), call.body.raw('start'), call.user) };
    },
  },
  {
    method: 'POST', path: '/team/office/on/finish', need: 'admin',
    run: async (call): Promise<SignInAnswer> => {
      if (call.team.mode !== 'solo') onlyAdmins(call);
      const entered = await finishTurningOn(call.core, call.body.raw('start'), call.user, call.visit);
      call.enter(entered);
      return { step: entered.step };
    },
  },
  {
    method: 'POST', path: '/team/office/off', need: 'admin',
    run: async (call) => {
      onlyAdmins(call);
      const { core, visit, body } = call;
      await turnOff(core, { password: body.raw('password'), code: body.raw('code') }, visit);
      call.enter(null);
      return { ok: true };
    },
  },
]);
