import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import type { ClosedToView, GiveResult, RolesView, RoleView, TurnsView } from '@sales-suite/platform/team-api';
import { notify } from '../core/notices.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { closedTo, give, MOST_GIVEN, privateTo } from '../team/give.js';
import { peopleNames } from '../team/names.js';
import { writeLog, type LogEntry } from '../team/log.js';
import { adminIdsOf, fullName, nameOf, personById, takeTurns as oneAtATime } from '../team/people.js';
import { rightsOf } from '../team/rights.js';
import { proveAgain } from '../team/sign-in.js';
import { ONLY_ADMINS } from '../team/sign-in-errors.js';
import { hasSharing, roleChange, rolesView, saveRole, saveSharing, SHARINGS } from '../team/roles.js';
import { readTurns, writeTurns } from '../team/turns.js';
import { sentenceList } from './records.js';

/** A line in the team's log. Where one person works alone there is no log. */
export async function logged({ ctx, user, visit }: Pick<SalesCall, 'ctx' | 'user' | 'visit'>, what: LogEntry['what'], text: string, db = ctx.db): Promise<void> {
  if (user.role === 'owner') return;
  await writeLog(db, { at: ctx.now, who: user.id, through: user.through ?? null, what, text, address: visit.address });
}

/**
 * Begins every change that only an admin makes, inside its transaction: whoever makes it must be an admin at this moment,
 * not only when the request came in. These changes and those to the people of the team take turns, so that an admin who
 * was switched off or lost the role a moment ago changes nothing.
 */
async function stillAdmin({ user }: Pick<SalesCall, 'user'>, tx: Parameters<typeof rightsOf>[0]): Promise<void> {
  if (user.role === 'owner') return;
  await oneAtATime(tx);
  if (!(await rightsOf(tx, user.id)).all) throw new Refusal(403, ONLY_ADMINS);
}

/**
 * What every role may do and who sees whose records decide what a borrowed session could open for good. So in a team the admin's
 * password and a code are asked for a change of them, unless a code was typed in this session in the last few minutes.
 */
async function proven({ core, body, visit, user }: SalesCall): Promise<void> {
  if (user.role !== 'owner') await proveAgain(core, body.raw('password'), body.raw('code'), visit, 'nothing-when-fresh');
}

/** The other admins find a change of the roles or of the sharing behind the bell, whoever made it. */
async function tellOtherAdmins({ ctx, user }: Pick<SalesCall, 'ctx' | 'user'>, db: SalesCall['ctx']['db'], title: string, text: (name: string) => string, href: string): Promise<void> {
  if (user.role === 'owner') return;
  const name = fullName(user.values) || 'An admin';
  for (const userId of await adminIdsOf(db)) if (userId !== user.id) await notify(db, ctx.now, { userId, title, text: text(name), href });
}

const SHARING_WORDS: Readonly<Record<string, string>> = { private: 'only the owner and those above them', read: 'everybody can read', edit: 'everybody can read and change' };

/** The object as the designs write it. One that is closed to the person is not there. */
async function objectOf(call: SalesCall, given: string): Promise<{ readonly name: string; readonly label: string }> {
  const facts = await call.core.gate.plans.facts(call.ctx.db);
  const found = facts.objects.get(given.toLowerCase());
  const reaching = await call.core.gate.held(call.ctx);
  if (!found || (reaching && !reaching.may(found.name, 'see'))) throw notFound('This object');
  return found;
}

async function owned(call: SalesCall, given: string): Promise<{ readonly name: string; readonly label: string }> {
  const object = await objectOf(call, given);
  const facts = await call.core.gate.plans.facts(call.ctx.db);
  if (!hasSharing(facts, object.name)) throw new Refusal(409, `${object.label}: these records have no owner of their own.`);
  return object;
}

/** The list of an object, and who is next among those who can get a record now. */
const turnsOf = ({ core }: SalesCall, db: SalesCall['ctx']['db'], object: string): Promise<TurnsView> => readTurns(db, object, (id) => core.gate.opens(db, id, object));

const names = (result: GiveResult): string => result.by.map((one) => `${one.records} to ${one.name || one.id}`).join(', ');

async function giveTo(call: SalesCall, to: string | 'turn'): Promise<GiveResult> {
  const { core, ctx, body } = call;
  const object = await owned(call, body.name('object'));
  const result = await give(core.platform, core.gate, ctx, object.name, body.ids('ids', MOST_GIVEN), to);
  if (result.given > 0) await logged(call, 'records-given', `${object.label}: ${names(result)}${to === 'turn' ? ', in turn' : ''}`);
  return result;
}

interface PersonName {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  /** Below the person who asks, at any level. */
  readonly inTeam: boolean;
  /** The person who asks. */
  readonly me?: boolean;
}

/** Everybody who works here, for choosing an owner: names only. */
async function namesOf({ core, ctx, user }: SalesCall): Promise<PersonName[]> {
  const below = new Set(user.rights.team);
  if (user.role === 'owner') return [{ id: user.id, name: String(user.values['Name'] ?? ''), active: true, inTeam: false }];
  const { rows } = await ctx.db.query<{ id: string; state: string }>('SELECT user_id AS id, state FROM team_people');
  const names = await peopleNames(core.platform, core.gate.server(ctx.db), rows.map((r) => r.id));
  return rows.flatMap((r) => (names.has(r.id) ? [{ id: r.id, name: names.get(r.id)!, active: r.state !== 'off', inTeam: below.has(r.id), ...(r.id === user.id && { me: true }) }] : []))
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en'));
}

/** Roles, sharing, giving records to somebody, and whose turn it is. */
export const teamRightsRoutes = routesFor('page', [
  { method: 'GET', path: '/team/roles', need: 'admin', run: async ({ core, ctx }): Promise<RolesView> => rolesView(ctx.db, await core.gate.plans.facts(ctx.db)) },
  {
    method: 'PUT', path: '/team/roles/:id', need: 'admin',
    async run(call): Promise<RoleView> {
      const { core, ctx, params, body } = call;
      const facts = await core.gate.plans.facts(ctx.db);
      await proven(call);
      return core.platform.records.transaction(ctx, async (tx) => {
        await stillAdmin(call, tx.db);
        const { before, after } = await saveRole(tx.db, facts, params.text('id', { max: 80 }), { objects: body.raw('objects'), others: body.raw('others'), program: body.raw('program') });
        const change = roleChange(before, after, (name) => facts.objects.get(name)?.label ?? name);
        await logged(call, 'role-changed', change, tx.db);
        if (JSON.stringify(before) !== JSON.stringify(after) && call.user.role !== 'owner') {
          await tellOtherAdmins(call, tx.db, `The role ${after.label} was changed`, (name) => `${name} changed what a role may do. ${change}. It counts at once for everybody who has this role.`, '/settings/roles');
          // Everybody whose rights changed with it is told too. What changed is an admin's to say.
          const { rows } = await tx.db.query<{ id: string }>("SELECT user_id AS id FROM team_people WHERE role_id = $1 AND state <> 'off' ORDER BY user_id", [after.id]);
          for (const { id } of rows) await notify(tx.db, ctx.now, { userId: id, title: 'What your role may do was changed', text: `An admin changed what your role, ${after.label}, may do. It counts from your next click on. An admin can tell you what is different.`, href: null });
        }
        return after;
      });
    },
  },
  {
    method: 'PUT', path: '/team/sharing/:object', need: 'admin',
    async run(call): Promise<RolesView> {
      const { core, ctx, params, body } = call;
      const facts = await core.gate.plans.facts(ctx.db);
      const sharing = body.oneOf('sharing', SHARINGS);
      await proven(call);
      await core.platform.records.transaction(ctx, async (tx) => {
        await stillAdmin(call, tx.db);
        const object = params.name('object');
        const before = await saveSharing(tx.db, facts, object, sharing);
        if (before === sharing) return;
        const label = facts.objects.get(object.toLowerCase())?.label ?? object;
        await logged(call, 'sharing-changed', `${label}: ${before} -> ${sharing}`, tx.db);
        await tellOtherAdmins(call, tx.db, `The sharing of ${label} was changed`, (name) => `${name} changed who sees the records of others. ${label}: before, ${SHARING_WORDS[before]}; now, ${SHARING_WORDS[sharing]}. It counts at once.`, '/settings/sharing');
      });
      return rolesView(ctx.db, facts);
    },
  },
  {
    method: 'GET', path: '/team/people/:id/closed-to/:to', need: 'admin',
    async run({ core, ctx, params }): Promise<ClosedToView> {
      const [from, to] = [params.id('id'), params.id('to')];
      for (const id of [from, to]) if (!(await personById(ctx.db, id))) throw notFound('This person');
      const count = (found: readonly { readonly records: number }[]): number => found.reduce((sum, one) => sum + one.records, 0);
      /** "events and notes"; of one record alone its kind, "note". */
      const kindsOf = async (found: readonly { readonly object: string }[], one = false): Promise<string> => {
        const kinds: string[] = [];
        for (const { object } of found) kinds.push((await core.platform.records.describe(object))[one ? 'label' : 'labelPlural'].toLowerCase());
        return sentenceList(kinds.sort());
      };
      const [closed, theirs] = [await closedTo(ctx.db, core.gate, from, to), await privateTo(ctx.db, core.gate, from, to)];
      const [records, privateOnes] = [count(closed), count(theirs)];
      if (records + privateOnes === 0) return { records, said: null, privateOnes, saidOfPrivate: null };
      const receiver = await nameOf(core, ctx.db, to);
      return {
        records,
        said: records === 0 ? null : `${receiver} can't open ${await kindsOf(closed)}: ${records === 1 ? '1 record' : `${records.toLocaleString('en-US')} records`} will belong to somebody who can't see ${records === 1 ? 'it' : 'them'}.`,
        privateOnes,
        saidOfPrivate: privateOnes === 0 ? null : `${privateOnes === 1 ? `1 private ${await kindsOf(theirs, true)} goes` : `${privateOnes.toLocaleString('en-US')} private ${await kindsOf(theirs)} go`} to ${receiver}, who can then read ${privateOnes === 1 ? 'it' : 'them'}.`,
      };
    },
  },
  { method: 'POST', path: '/team/give', need: 'in', run: (call): Promise<GiveResult> => giveTo(call, call.body.id('to')) },
  { method: 'POST', path: '/team/give-in-turn', need: 'in', run: (call): Promise<GiveResult> => giveTo(call, 'turn') },
  { method: 'GET', path: '/team/turns/:object', need: 'object:see', run: async (call): Promise<TurnsView> => turnsOf(call, call.ctx.db, (await owned(call, call.params.name('object'))).name) },
  {
    method: 'PUT', path: '/team/turns/:object', need: 'admin',
    async run(call): Promise<TurnsView> {
      const { core, ctx, params, body } = call;
      const object = await owned(call, params.name('object'));
      const people = body.ids('people', 500);
      const { rows } = await ctx.db.query<{ id: string }>(`SELECT user_id AS id FROM team_people WHERE user_id = ANY($1::text[]) AND state <> 'off'`, [people]);
      if (rows.length !== new Set(people).size) throw new BadInput('Somebody on this list does not work here any more. Take them off the list.');
      const newOnes = body.bool('newOnes', false);
      return core.platform.records.transaction(ctx, async (tx) => {
        await stillAdmin(call, tx.db);
        // Whoever can't open the records would get them all the same, and only an admin would find them again.
        const closed = [];
        for (const id of new Set(people)) if (!(await core.gate.opens(tx.db, id, object.name))) closed.push(id);
        if (closed.length > 0) {
          const called = await peopleNames(core.platform, core.gate.server(tx.db), closed);
          const { labelPlural } = await core.platform.records.describe(object.name, tx);
          throw new BadInput(`${closed.map((id) => called.get(id) ?? id).join(', ')} can't open ${labelPlural.toLowerCase()}. Take them off the list, or give their role the right.`);
        }
        await writeTurns(tx.db, object.name, people, newOnes);
        await logged(call, 'turns-changed', `${object.label}: ${people.length} ${people.length === 1 ? 'person' : 'people'} take turns${newOnes && people.length > 0 ? ', also for new records' : ''}`, tx.db);
        return turnsOf(call, tx.db, object.name);
      });
    },
  },
  { method: 'GET', path: '/team/names', need: 'in', run: namesOf },
]);
