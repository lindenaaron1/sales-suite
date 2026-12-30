import type { Db, RecordValues } from '@sales-suite/platform';
import { makeAiKey } from '../../src/server/team/ai-keys.js';
import { readLog, type LogRow } from '../../src/server/team/log.js';
import { startSession } from '../../src/server/team/sessions.js';
import { cookieNames } from '../../src/server/team/sign-in-gate.js';
import { keepTeamSetting, newTeamId, TEAM_ZONE } from '../../src/server/team/state.js';
import { PORT, serverWorld, type Answer, type ServerWorld, type WorldOptions } from '../server/world.js';

/**
 * A team made directly in the database: one admin, two managers and their reps, and one person who is switched off.
 *
 *   ada (admin)
 *   ├─ ma (manager) ── a1, a2 (reps)
 *   └─ mb (manager) ── b1, b2 (reps), off (rep, switched off)
 *
 * With `wide` three more, and `ma` gets a manager of their own:
 *
 *   top (manager) ── ma
 *   des (designer: works like a rep and may use the App Builder), look (reader: sees and changes, but makes no records)
 */
const FIRST = ['ada', 'ma', 'mb', 'a1', 'a2', 'b1', 'b2', 'off'] as const;
const MORE = ['top', 'des', 'look'] as const;
export const PEOPLE = [...FIRST, ...MORE] as const;
export type Person = (typeof PEOPLE)[number];

const SET_UP: Readonly<Record<Person, { readonly role: string; readonly manager: Person | null; readonly state?: string }>> = {
  ada: { role: 'admin', manager: null },
  ma: { role: 'manager', manager: 'ada' }, mb: { role: 'manager', manager: 'ada' },
  a1: { role: 'rep', manager: 'ma' }, a2: { role: 'rep', manager: 'ma' },
  b1: { role: 'rep', manager: 'mb' }, b2: { role: 'rep', manager: 'mb' },
  off: { role: 'rep', manager: 'mb', state: 'off' },
  top: { role: 'manager', manager: 'ada' }, des: { role: 'designer', manager: null }, look: { role: 'reader', manager: 'mb' },
};

const ALL = { see: true, create: true, edit: true, delete: true, import: false, export: false };
const NONE = { see: false, create: false, edit: false, delete: false, import: false, export: false };
/** Roles beside those that come with a team. Nobody has `lean` or `taker` at the start: a rep without opportunities, and a rep who may export leads and contacts. */
const MORE_ROLES = [
  { id: 'designer', label: 'Designer', rights: { objects: {}, others: ALL, program: { builder: true, reports: true, transfer: false } } },
  { id: 'reader', label: 'Reader', rights: { objects: {}, others: { ...ALL, create: false }, program: { builder: false, reports: true, transfer: false } } },
  { id: 'lean', label: 'Lean', rights: { objects: { opportunity: NONE }, others: ALL, program: { builder: false, reports: true, transfer: false } } },
  { id: 'taker', label: 'Taker', rights: { objects: { lead: { ...ALL, export: true }, contact: { ...ALL, export: true } }, others: ALL, program: { builder: false, reports: true, transfer: false } } },
];

export interface As {
  call<T = any>(method: string, path: string, body?: unknown): Promise<Answer<T>>;
  /** The same, and the answer must be 200. */
  good<T = any>(method: string, path: string, body?: unknown): Promise<T>;
  ai<T = any>(method: string, path: string, body?: unknown): Promise<Answer<T>>;
  upload(path: string, fileName: string, bytes: Buffer, fields?: Record<string, string>): Promise<Answer>;
}

export interface TeamWorld extends ServerWorld {
  /** The id of each person's User record. */
  readonly id: Readonly<Record<Person, string>>;
  as(who: Person): As;
  /** The headers of a request from this person's browser. */
  pageOf(who: Person): Promise<Record<string, string>>;
  /** A request with these headers and nobody's session. */
  asSent: ServerWorld['call'];
  /** A record made by the server itself, with this owner. */
  make(object: string, values: RecordValues, owner?: Person): Promise<string>;
  /** The lines of the team's log since the last time it was asked, the oldest first. */
  written(): Promise<LogRow[]>;
  /** Changes who a person is in the team; holds from their next request on. */
  set(who: Person, change: { readonly role?: string; readonly manager?: Person | null; readonly apps?: readonly string[] | null; readonly state?: string }): Promise<void>;
}

export async function teamWorld({ wide = false, ...options }: WorldOptions & { /** Also the people and roles of the wider team. */ readonly wide?: boolean } = {}): Promise<TeamWorld> {
  const world = await serverWorld(options);
  const { core } = world;
  const db: Db = core.db;
  const id = { ada: world.me } as Record<Person, string>;
  const people: readonly Person[] = wide ? PEOPLE : FIRST;
  if (wide) for (const [place, role] of MORE_ROLES.entries()) await db.query('INSERT INTO team_roles (id, label, description, rights, place) VALUES ($1, $2, $2, $3::jsonb, $4)', [role.id, role.label, JSON.stringify(role.rights), 10 + place]);
  await core.platform.records.update(core.systemContext(), 'User', world.me, { FirstName: 'Ada', LastName: 'Admin' });
  for (const who of people.filter((p) => p !== 'ada')) {
    const made = await core.platform.records.create(core.systemContext(), 'User', {
      FirstName: who.toUpperCase(), LastName: SET_UP[who].role === 'manager' ? 'Manager' : 'Rep', Username: who, Alias: who, IsActive: SET_UP[who].state !== 'off', TimeZoneSidKey: 'America/Chicago',
    });
    id[who] = made.id;
  }
  for (const who of people) {
    const { role, manager, state } = SET_UP[who];
    const above = wide && who === 'ma' ? 'top' : manager;
    await db.query('INSERT INTO team_people (user_id, login_name, role_id, manager_id, state, added_at) VALUES ($1, $2, $3, $4, $5, $6::timestamptz)', [id[who], who, role, above && id[above], state ?? 'active', world.clock.now.toISOString()]);
  }

  await db.query("UPDATE team_state SET mode = 'office', team = 'Example Team', team_id = $1, since = $2::timestamptz", [newTeamId(), world.clock.now.toISOString()]);
  await keepTeamSetting(db, TEAM_ZONE, 'America/Chicago');

  // Everybody has signed in at this moment: each request brings a session, or a key, of the person it is sent as. How they get one is tested with the sign-in.
  const page = async (who: Person): Promise<Record<string, string>> => {
    const token = await startSession(db, { userId: id[who], step: 'in', device: 'Chrome on Windows', address: '127.0.0.1', now: world.clock.now, provenAt: world.clock.now });
    return { cookie: `${cookieNames('office').session}=${token}`, origin: `http://127.0.0.1:${PORT}`, 'sec-fetch-site': 'same-origin' };
  };
  const keys = new Map<Person, string>();
  const program = async (who: Person): Promise<Record<string, string>> => {
    if (!keys.has(who)) keys.set(who, (await makeAiKey(db, id[who], 'Test', world.clock.now)).key);
    return { authorization: `Bearer ${keys.get(who)}`, 'x-ai': '1', 'x-ai-client': 'Test Client' };
  };
  const as = (who: Person): As => {
    const call: As['call'] = async (method, path, body) => world.call(method, path, body, await page(who));
    return {
      call,
      async good(method, path, body) {
        const answer = await call(method, path, body);
        if (answer.status !== 200) throw new Error(`${who}: ${method} ${path} answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 400)}`);
        return answer.body;
      },
      ai: async (method, path, body) => world.call(method, path, body, await program(who)),
      upload: async (path, fileName, bytes, fields) => world.upload(path, fileName, bytes, fields, undefined, await page(who)),
    };
  };
  let told = 0;

  return {
    ...world, id, as, pageOf: page, asSent: world.call,
    call: async (method, path, body, headers) => world.call(method, path, body, { ...await page('ada'), ...headers }),
    async written() {
      const { rows } = await readLog(db, { before: null, who: null, what: null, limit: 500 });
      const fresh = rows.slice(0, rows.length - told).reverse();
      told = rows.length;
      return fresh;
    },
    async make(object, values, owner) {
      const made = await core.platform.records.create(core.systemContext('migration'), object, { ...values, ...(owner && { OwnerId: id[owner] }) });
      return made.id;
    },
    async set(who, change) {
      if (change.role !== undefined) await db.query('UPDATE team_people SET role_id = $2 WHERE user_id = $1', [id[who], change.role]);
      if (change.manager !== undefined) await db.query('UPDATE team_people SET manager_id = $2 WHERE user_id = $1', [id[who], change.manager && id[change.manager]]);
      if (change.apps !== undefined) await db.query('UPDATE team_people SET apps = $2 WHERE user_id = $1', [id[who], change.apps]);
      if (change.state !== undefined) await db.query('UPDATE team_people SET state = $2 WHERE user_id = $1', [id[who], change.state]);
    },
  };
}
