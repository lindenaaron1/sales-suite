import type { Db, Platform, RunContext } from '@sales-suite/platform';
import type { GiveResult } from '@sales-suite/platform/team-api';
import { isTransaction, quoted, tableName } from '@sales-suite/platform/db';
import type { Gate } from './gate.js';
import { peopleNames } from './names.js';
import { rightsOf } from './rights.js';
import { Reaching } from './rows.js';
import { lastTurn, putBack, takeTurns } from './turns.js';

/** At most this many records in one go. */
export const MOST_GIVEN = 1000;

/** What a person keeps for themselves goes to nobody else: their labels. */
const STAYS = new Set(['o_userdefinedlabel', 'o_userdefinedlabelassignment']);

/** The tables of the objects whose records have an owner. */
async function ownedTables(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `SELECT table_name AS name FROM information_schema.columns
     WHERE table_schema = current_schema() AND column_name = 'ownerid' AND table_name LIKE 'o\\_%' ORDER BY table_name`);
  return rows.map((r) => r.name).filter((name) => !STAYS.has(name));
}

/** Which of these records belong to this person. */
async function ownedAmong(db: Db, object: string, ids: readonly string[], owner: string): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await db.query<{ id: string }>(`SELECT t.id FROM ${quoted(tableName(object))} t WHERE t.id = ANY($1::text[]) AND t.ownerid = $2`, [ids, owner]);
  return new Set(rows.map((r) => r.id));
}

async function named(platform: Pick<Platform, 'records'>, server: RunContext, counts: ReadonlyMap<string, number>): Promise<GiveResult['by']> {
  if (counts.size === 0) return [];
  const names = await peopleNames(platform, server, [...counts.keys()]);
  return [...counts].map(([id, records]) => ({ id, name: names.get(id) ?? '', records }));
}

/**
 * Gives records to somebody, each as a save of its owner by the person who asks: what they may not give away, what
 * they don't see and what a rule of the object refuses stays as it is and is counted, without saying which it was.
 * `to`: one person, or `turn` for the next of the object's list for each record.
 */
export async function give(platform: Pick<Platform, 'records'>, gate: Gate, ctx: RunContext, object: string, ids: readonly string[], to: string | 'turn'): Promise<GiveResult> {
  const asked = [...new Set(ids)];
  return platform.records.transaction(ctx, async (tx) => {
    // The list moves on only for records that the person may give away: those they may change, and without the right to give records of others only their own.
    const inReach = to === 'turn' ? await gate.within(tx, object, asked, 'edit') : null;
    const theirs = inReach && (await gate.held(tx))?.rights.program.transfer === false ? await ownedAmong(tx.db, object, [...inReach], ctx.user.id) : inReach;
    const open = theirs ? asked.filter((id) => theirs.has(id)) : asked;
    const before = to === 'turn' ? await lastTurn(tx.db, object) : null;
    const owners = to === 'turn' ? await takeTurns(tx.db, object, open.length, { opens: (id) => gate.opens(tx.db, id, object) }) : open.map(() => to);
    const rows = open.slice(0, owners.length).map((id, i) => ({ id, values: { OwnerId: owners[i]! } }));
    const results = rows.length === 0 ? [] : await platform.records.saveMany(tx, object, rows);
    const counts = new Map<string, number>();
    results.forEach((result, i) => { if (result.ok) counts.set(owners[i]!, (counts.get(owners[i]!) ?? 0) + 1); });
    // A save that was refused took no turn: the list stands behind the last person who really got a record.
    const last = results.map((result) => result.ok).lastIndexOf(true);
    if (to === 'turn' && last < owners.length - 1) await putBack(tx.db, object, last < 0 ? before : owners[last]!);
    const given = [...counts.values()].reduce((sum, n) => sum + n, 0);
    return { given, refused: asked.length - given, by: await named(platform, gate.server(tx.db), counts) };
  });
}

/**
 * Everything one person owns goes to another: the records of every object with an owner, those in the recycle bin too.
 * The server's own work, for the moment a person is switched off: no rule of an object and no automation runs, and the
 * records keep the day they were last changed. Call it in the transaction that switches the person off. The name of
 * the receiver is left empty: whoever calls this knows whom they give to.
 */
export async function giveAll(ctx: Pick<RunContext, 'db'>, from: string, to: string): Promise<GiveResult> {
  if (!isTransaction(ctx.db)) throw new Error('Everything of a person is given to another in a transaction only.');
  if (from === to) return { given: 0, refused: 0, by: [] };
  let given = 0;
  for (const table of await ownedTables(ctx.db)) {
    const { rowCount } = await ctx.db.query(`UPDATE ${quoted(table)} SET ownerid = $2 WHERE ownerid = $1`, [from, to]);
    given += rowCount ?? 0;
  }
  return { given, refused: 0, by: given > 0 ? [{ id: to, name: '', records: given }] : [] };
}

/**
 * What of one person's records another could not open if they were theirs, by object: for the question before the
 * first is switched off and their records go to the second. Those in the recycle bin don't count.
 */
export async function closedTo(db: Db, gate: Gate, from: string, to: string): Promise<{ readonly object: string; readonly records: number }[]> {
  const tables = new Set(await ownedTables(db));
  const closed: { readonly object: string; readonly records: number }[] = [];
  for (const { name } of (await gate.plans.facts(db)).objects.values()) {
    const table = tableName(name);
    if (!tables.has(table) || await gate.opens(db, to, name)) continue;
    const { rows: [found] } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${quoted(table)} WHERE ownerid = $1 AND NOT isdeleted`, [from]);
    const records = Number(found?.n ?? 0);
    if (records > 0) closed.push({ object: name, records });
  }
  return closed;
}

/**
 * The private things of one person that another could read for the first time if they were theirs, by object: events
 * and notes that are marked private, and notes on no record. What the other reads now doesn't count (an admin all of it,
 * a note that is shared with them, an event they are invited to), nor does a kind they can't open, nor what is in the
 * recycle bin.
 */
export async function privateTo(db: Db, gate: Gate, from: string, to: string): Promise<{ readonly object: string; readonly records: number }[]> {
  const facts = await gate.plans.facts(db);
  const reaching = new Reaching(facts, to, await rightsOf(db, to));
  const sees = reaching.rule('see');
  const found: { readonly object: string; readonly records: number }[] = [];
  for (const { name, private: box } of sees ? facts.objects.values() : []) {
    if (!box || !reaching.may(name, 'see')) continue;
    const loose = name.toLowerCase() === 'note' ? ' OR (t.parentid IS NULL AND NOT EXISTS (SELECT 1 FROM crm_note_records placed WHERE placed.note_id = t.id))' : '';
    const { rows: [counted] } = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${quoted(tableName(name))} t WHERE t.ownerid = $1 AND NOT t.isdeleted AND (t.${quoted(box)} IS TRUE${loose}) AND (${sees!(name, 't') ?? 'TRUE'}) IS NOT TRUE`, [from]);
    const records = Number(counted?.n ?? 0);
    if (records > 0) found.push({ object: name, records });
  }
  return found;
}

/** How many records a person owns, for the question before they are switched off. Those in the recycle bin don't count. */
export async function ownedBy(db: Db, id: string): Promise<number> {
  const tables = await ownedTables(db);
  if (tables.length === 0) return 0;
  const { rows: [found] } = await db.query<{ n: string }>(
    `SELECT sum(n) AS n FROM (${tables.map((table) => `SELECT count(*) AS n FROM ${quoted(table)} WHERE ownerid = $1 AND NOT isdeleted`).join(' UNION ALL ')}) counted`, [id]);
  return Number(found?.n ?? 0);
}
