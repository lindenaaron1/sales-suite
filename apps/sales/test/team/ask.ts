import { idsIn, wordsIn } from './hunt.js';
import { ABOUT, PEOPLE, readersOf, wordOf, type Who } from './people.js';
import { HOLDERS, type Ask, type Closed, type Row } from './routes.js';
import type { Answer } from '../server/world.js';
import type { Visitor } from './door.js';
import type { Target, TeamWorld } from './world.js';

export const methodOf = ({ route }: Pick<Row, 'route'>): string => route.slice(0, route.indexOf(' '));
export const patternOf = ({ route }: Pick<Row, 'route'>): string => route.slice(route.indexOf(' ') + 1);

export const send = (visitor: Visitor, method: string, { path, body, file }: Ask): Promise<Answer> =>
  (file ? visitor.upload(path, file.name, Buffer.from(file.content, 'latin1'), file.fields, file.type) : visitor.ask(method, path, body));

export const holds = (row: Pick<Row, 'need'>, who: Who): boolean => HOLDERS[row.need].includes(ABOUT[who].role);

// ---------------------------------------------------------------- the same answer for what is closed and for what never was

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Headers that differ by themselves, or say how long the answer is. */
const OWN_HEADERS: ReadonlySet<string> = new Set(['date', 'content-length', 'set-cookie', 'retry-after']);

/** An answer with its headers, without what differs by itself: times, new ids, and the things that were asked for. */
export function bare(answer: Answer, about: Target): string {
  const names = [...Object.values(about.ids), about.bait, about.mail, about.view, about.template, String(about.amount)].filter((name) => name.length > 3).sort((a, b) => b.length - a.length);
  const headers = Object.entries(answer.headers).filter(([name]) => !OWN_HEADERS.has(name)).map(([name, value]) => `${name}: ${String(value)}`).sort().join('\n');
  const text = `${answer.bytes.toString('utf8')}\n${headers}`.replace(new RegExp(names.map(escaped).join('|'), 'gi'), '*');
  return `${answer.status} ${text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b[0-9a-f]{24}\b|(?<=["/])[A-Za-z0-9]{18}(?=["/])|(?<="id":)\d+/g, '<new>')}`;
}

/** Asks for something closed; `ghost` is what the same person got for something that never was. Gives what is wrong. */
async function askClosed(visitor: Visitor, method: string, theirs: Closed, ghost: string, about: Target, mayAsk: boolean, good: (status: number, wanted: readonly number[]) => boolean): Promise<readonly string[]> {
  const place = `${visitor.who}: ${method} ${theirs.path} ${JSON.stringify(theirs.body ?? theirs.file?.fields ?? '')}`;
  const one = await send(visitor, method, theirs);
  const wanted = theirs.status ?? 404;
  // An object of an app that is not switched on for the person is not there at all.
  const may = /(Boat|Plank)__c/.test(place) ? [wanted, 404] : [wanted];
  const faults: string[] = [];
  if (!mayAsk) {
    if (!good(one.status, [403, 404])) faults.push(`${place} gave ${one.status} to somebody without the right`);
  } else if (wanted !== 0 && !good(one.status, may)) faults.push(`${place} gave ${one.status} instead of ${wanted}: ${one.bytes.toString('utf8').slice(0, 160)}`);
  if (bare(one, about) !== ghost) faults.push(`${place} gave another answer than for something that never was:\n    ${bare(one, about).slice(0, 300)}\n    ${ghost.slice(0, 300)}`);
  return faults;
}

/** The people whose things of this kind are closed to somebody. */
export const closedFor = (asker: Who, kind: Closed['kind'] = 'secret'): readonly Who[] => PEOPLE.filter((who) => !readersOf(kind, who).has(asker));

// ---------------------------------------------------------------- what a request did to the database

/** Tables that hold what the server notes down for itself: nobody reads them but admins. */
const ITS_OWN = /^(team_log|team_sessions|team_tries|crm_flow_failures|crm_job_runs)$/;
/** Rows in which a person's own request is kept as it was sent, with whatever id they named in it. */
const AS_SENT = /^(crm_favorites|crm_flow_sessions|crm_exports)$/;
type Rows = ReadonlyMap<string, string>;

/** Rows that were read before, by table and by the place and the version of the row: a row that stayed as it was isn't read twice. */
const readBefore = new WeakMap<object, Map<string, readonly [key: string, row: string]>>();

/** Every row of every table, as text, by its table and its place in it. `also` names tables that are left out otherwise. */
export async function everything({ server }: Pick<TeamWorld, 'server'>, also: RegExp | null = null): Promise<Rows> {
  const { db } = server.core;
  const kept = readBefore.get(db) ?? new Map<string, readonly [key: string, row: string]>();
  readBefore.set(db, kept);
  const { rows: all } = await db.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name ~ '^(o_|crm_|team_)' ORDER BY 1`);
  const tables = all.map(({ name }) => name).filter((name) => !ITS_OWN.test(name) || also?.test(name));
  const { rows: now } = await db.query<{ name: string; place: string; version: string }>(tables.map((name) => `SELECT '${name}' AS name, ctid::text AS place, xmin::text AS version FROM "${name}"`).join(' UNION ALL '));
  const versionOf = ({ name, place, version }: (typeof now)[number]): string => `${name}/${place}/${version}`;
  const fresh = now.filter((row) => !kept.has(versionOf(row)));
  for (const name of new Set(fresh.map((row) => row.name))) {
    const { rows } = await db.query<{ place: string; version: string; row: string; key: string }>(`SELECT ctid::text AS place, xmin::text AS version, to_jsonb(t)::text AS row, coalesce(to_jsonb(t)->>'id', md5(to_jsonb(t)::text)) AS key FROM "${name}" t WHERE ctid = ANY($1::tid[])`, [fresh.filter((row) => row.name === name).map(({ place }) => place)]);
    for (const { row, key, ...at } of rows) kept.set(versionOf({ name, ...at }), [`${name}/${key}`, row]);
  }
  return new Map(now.flatMap((row) => { const found = kept.get(versionOf(row)); return found ? [found] : []; }));
}

/** What somebody changed, added or took away that they may not even see, or only read. */
export function trespasses(before: Rows, after: Rows, asker: Who, { known }: TeamWorld): readonly string[] {
  const faults: string[] = [];
  const none: ReadonlySet<string> = new Set();
  const look = (what: string, place: string, row: string): void => {
    const [table = '', id = ''] = place.split('/');
    const itself = known.get(id);
    const foreign = itself ? (itself.editors.has(asker) ? [] : [`the ${itself.what}`]) : [...wordsIn(row, asker), ...(AS_SENT.test(table) ? [] : idsIn(row, asker, known, none))];
    if (foreign.length > 0) faults.push(`${asker} ${what} a row of ${table}: ${foreign.join(', ')}`);
  };
  for (const [place, row] of after) {
    const old = before.get(place);
    if (old === undefined) look('added', place, row);
    else if (old !== row) look('changed', place, old);
  }
  for (const [place, row] of before) if (!after.has(place)) look('took away', place, row);
  return faults;
}

// ---------------------------------------------------------------- one route, asked by everybody

export interface How {
  /** Who has the right for it; without this the roles as they start. */
  readonly may?: (row: Row, who: Who) => boolean;
  /** Asked by each person's AI program, which is refused more than the person: 403 is always a good answer. */
  readonly ai?: boolean;
}

/** Asks one route as each of these people, from the one who sees the most to those who see the least, so that nothing kept for one is given to the next. */
export async function walk(world: TeamWorld, row: Row, people: readonly Who[], { may = holds, ai = false }: How = {}): Promise<readonly string[]> {
  const method = methodOf(row);
  const faults: string[] = [];
  let before = method === 'GET' ? null : await everything(world);
  const look = async (who: Who): Promise<void> => {
    if (!before) return;
    // A file that somebody ordered is made after the answer.
    await Promise.all([world.server.core.data.exports.finished(), world.server.core.data.imports.finished()]);
    const after = await everything(world);
    faults.push(...trespasses(before, after, who, world));
    before = after;
  };
  for (const who of people) {
    const [visitor, me] = [(ai ? world.ai : world.as)[who], world.targets[who]];
    const allowed = may(row, who);
    const good = (status: number, wanted: readonly number[]): boolean => wanted.includes(status) || (ai && status === 403);

    // One after the other, and then those about real people all at once: they are to be refused, so none waits for another.
    const ghosts: string[] = [];
    for (const ask of row.closed?.(world.nobody, me, world) ?? []) ghosts.push(bare(await send(visitor, method, ask), world.nobody));
    faults.push(...(await Promise.all(PEOPLE.flatMap((p) => (row.closed?.(world.targets[p], me, world) ?? []).flatMap((ask, i) =>
      (closedFor(who, ask.kind).includes(p) ? [askClosed(visitor, method, ask, ghosts[i]!, world.targets[p], allowed, good)] : []))))).flat());
    for (const p of PEOPLE) {
      if (readersOf('secret', p).has(who)) continue;
      for (const ask of row.locked?.(world.targets[p], me) ?? []) {
        const { status } = await send(visitor, method, ask);
        if (status !== 403 && status !== 404) faults.push(`${who}: ${method} ${ask.path} changed what they may only read (${status})`);
      }
    }
    await look(who);

    for (const ask of row.plain?.(me, world) ?? []) {
      const { status, bytes } = await send(visitor, method, ask);
      const wanted = allowed ? row.fits ?? [200] : [403, 404];
      if (!good(status, wanted)) faults.push(`${who}: ${method} ${ask.path} ${JSON.stringify(ask.body ?? '').slice(0, 200)} gave ${status} instead of ${wanted.join(' or ')}: ${bytes.toString('utf8').slice(0, 200)}`);
    }
    if (allowed && row.closed && row.own !== false) {
      for (const ask of row.closed(me, me, world)) {
        const { status, bytes } = await send(visitor, method, ask);
        const word = wordOf(ask.kind ?? 'secret', who);
        if (!good(status, [200]) || (status === 200 && !bytes.toString('utf8').includes(word))) faults.push(`${who}: ${method} ${ask.path} doesn't give them their own ${word} (${status})`);
      }
    }
    await look(who);
  }
  return faults;
}
