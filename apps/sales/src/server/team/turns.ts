import type { Db } from '@sales-suite/platform';
import type { TurnsView } from '@sales-suite/platform/team-api';

interface Kept {
  readonly people: unknown;
  readonly new_ones: boolean;
  readonly last_id: string | null;
  readonly active: readonly string[];
}

const READ = `SELECT t.people, t.new_ones, t.last_id,
    (SELECT COALESCE(jsonb_agg(p.user_id), '[]'::jsonb) FROM team_people p WHERE p.state = 'active') AS active
  FROM team_turns t WHERE t.object = $1`;

const listOf = (people: unknown): string[] => (Array.isArray(people) ? people.filter((id): id is string => typeof id === 'string') : []);

/** Asked for each person of a list: whether they can open records of the object. */
export type Opens = (userId: string) => Promise<boolean>;

/** Those of the list who can get a record now: they work here and can open records of the object. */
async function ableOf(kept: Kept, opens: Opens | undefined): Promise<ReadonlySet<string>> {
  const working = new Set(kept.active);
  const able = new Set<string>();
  for (const id of new Set(listOf(kept.people))) if (working.has(id) && (!opens || await opens(id))) able.add(id);
  return able;
}

/** Who comes after `last` among those of the list who can get a record now, `count` times round. */
function following(kept: Kept, count: number, working: ReadonlySet<string>): string[] {
  const list = listOf(kept.people);
  if (!list.some((id) => working.has(id))) return [];
  const taken: string[] = [];
  let at = kept.last_id === null ? -1 : list.indexOf(kept.last_id);
  while (taken.length < count) {
    at = (at + 1) % list.length;
    if (working.has(list[at]!)) taken.push(list[at]!);
  }
  return taken;
}

/**
 * The next `count` people of an object's list, each of whom gets one record; the list remembers where it stopped. Call
 * it in the transaction that gives the records, so that a save that fails gives the turn back. Empty when there is no
 * list, or nobody of it works here now. `onlyNewOnes`: only where new records go round by themselves. `opens`: whoever
 * can't open records of the object is passed over, like somebody who is switched off.
 */
export async function takeTurns(db: Db, object: string, count: number, options: { readonly onlyNewOnes?: boolean; readonly opens?: Opens } = {}): Promise<string[]> {
  if (count <= 0) return [];
  const { rows: [kept] } = await db.query<Kept>(`${READ}${options.onlyNewOnes ? ' AND t.new_ones' : ''} FOR UPDATE OF t`, [object.toLowerCase()]);
  if (!kept) return [];
  const taken = following(kept, count, await ableOf(kept, options.opens));
  if (taken.length > 0) await db.query('UPDATE team_turns SET last_id = $2 WHERE object = $1', [object.toLowerCase(), taken.at(-1)]);
  return taken;
}

export async function readTurns(db: Db, object: string, opens?: Opens): Promise<TurnsView> {
  const { rows: [kept] } = await db.query<Kept>(READ, [object.toLowerCase()]);
  if (!kept) return { people: [], newOnes: false, next: null };
  return { people: listOf(kept.people), newOnes: kept.new_ones, next: following(kept, 1, await ableOf(kept, opens))[0] ?? null };
}

/** Who had the last turn. Held until the transaction ends, for `putBack`. */
export async function lastTurn(db: Db, object: string): Promise<string | null> {
  const { rows: [kept] } = await db.query<{ last_id: string | null }>('SELECT last_id FROM team_turns WHERE object = $1 FOR UPDATE', [object.toLowerCase()]);
  return kept?.last_id ?? null;
}

/** Puts the list where it stood behind this person: a turn that gave nobody a record is no turn. */
export async function putBack(db: Db, object: string, last: string | null): Promise<void> {
  await db.query('UPDATE team_turns SET last_id = $2 WHERE object = $1', [object.toLowerCase(), last]);
}

/** Keeps the list. The place in it stays where it was when the person who had the last turn is still on it. */
export async function writeTurns(db: Db, object: string, people: readonly string[], newOnes: boolean): Promise<void> {
  await db.query(
    `INSERT INTO team_turns (object, people, new_ones, last_id) VALUES ($1, $2::jsonb, $3, NULL)
     ON CONFLICT (object) DO UPDATE SET people = EXCLUDED.people, new_ones = EXCLUDED.new_ones,
       last_id = CASE WHEN EXCLUDED.people ? team_turns.last_id THEN team_turns.last_id ELSE NULL END`,
    [object.toLowerCase(), JSON.stringify([...new Set(people)]), newOnes && people.length > 0]);
}
