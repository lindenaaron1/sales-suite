import { SaveError, type CrmRecord, type FieldDef, type FieldError, type ObjectDescribe, type QuerySpec, type RecordValues, type RecordsService, type RunContext, type SaveOptions, type Tx } from '../contracts.js';
import { inTransaction, isTransaction, rolledBack } from '../db/database.js';
import { BIN_FIELD } from '../db/names.js';
import type { TransactionOptions } from '../db/repeat.js';
import { mayRead, mayWrite } from './access.js';
import type { Models } from './models.js';
import type { ObjectModel } from './model.js';
import { pathValues } from './path-values.js';
import { moveChildren, returnChildren, type MoveChildrenOptions, type MovedChildren } from './children.js';
import { collect, eraseDeleted, listBin, removeRecord, undeleteRecord, type BinFilter, type BinPage } from './recycle-bin.js';
import { removeRecords } from './remove-many.js';
import { replaceValue, type ReplaceOptions, type ReplaceValue } from './replace.js';
import { matching, runCount, runQuery, type Matching, type MatchingSpec } from './query/run.js';
import { columnSearch } from './query/search.js';
import type { Params } from './query/select.js';
import { resolveFilter } from './save/lookup-filter.js';
import { saveIsolated } from './save/many.js';
import { numbered, type TxContext } from './save/pipeline.js';
import { loadForUpdate } from './save/prepare.js';
import type { SaveDeps, SaveInput, SaveResult } from './save/types.js';

export interface SaveManyOptions extends SaveOptions {
  /** Records saved together (200 unless given). */
  readonly batchSize?: number;
  /** One bad record undoes all of them. */
  readonly allOrNone?: boolean;
  /** After each batch, for an import's progress bar. */
  readonly onProgress?: (done: number, total: number) => void | Promise<void>;
}

export interface FieldHistoryEntry {
  /** `created`, or the field's API name. */
  readonly field: string;
  readonly label: string;
  readonly oldValue: string | null;
  readonly newValue: string | null;
  readonly at: string;
  readonly by: string;
  readonly source: string;
  /** Set when the person's AI program made the change. */
  readonly through?: 'AI';
}

export interface Records extends RecordsService {
  /**
   * Saves many records of one object, new ones and changed ones (`id` given), and says for each what became of it. Each
   * batch is a transaction of its own, unless the caller is in one, or `dryRun` or `allOrNone` asks for a single one.
   */
  saveMany(ctx: RunContext, object: string, rows: readonly SaveInput[], options?: SaveManyOptions): Promise<SaveResult[]>;
  /**
   * To the recycle bin, just as `remove` one after the other would, but many times faster. Gives the ones that were refused,
   * with the reasons; one that is refused holds up no other.
   */
  removeMany(ctx: RunContext, object: string, ids: readonly string[]): Promise<ReadonlyMap<string, readonly FieldError[]>>;
  /** The records that would go to the recycle bin with this one, for the question before a delete. Changes and holds nothing. */
  goesAlong(ctx: RunContext, object: string, id: string): Promise<readonly Pick<CrmRecord, 'object' | 'id'>[]>;
  /** Whether a record of this object can take others to the recycle bin with it at all: said of the object, whatever hangs on one record. */
  takesAlong(ctx: RunContext, object: string): Promise<boolean>;
  /**
   * Runs `work` in one transaction; every nested save joins it. With `repeatable`, `work` runs again from the start when
   * PostgreSQL gave it up for another transaction (a deadlock): only for work that touches nothing but the database.
   */
  transaction<T>(ctx: RunContext, work: (ctx: RunContext & { readonly db: Tx }) => Promise<T>, options?: TransactionOptions): Promise<T>;
  /**
   * Holds records until the transaction ends, so that "read, add one, write" cannot lose another person's change. Throws
   * outside a transaction. Those that may be deleted (`going`) also wait for a record that is just being added to them.
   */
  lock(ctx: RunContext, object: string, ids: readonly string[], options?: { readonly going?: boolean }): Promise<void>;
  /** Values for a record that may not be saved yet: stored fields, formula fields and paths through lookups. */
  readPaths(ctx: RunContext, record: { readonly object: string; readonly values: RecordValues }, paths: readonly string[]): Promise<RecordValues>;
  /** The active filter of a lookup for a record that has these values, for `QuerySpec.lookupFilter`. Null when it has none. */
  lookupFilter(ctx: RunContext, object: string, field: string, values: RecordValues): Promise<NonNullable<QuerySpec['lookupFilter']> | null>;
  /** The records that fit the filters, as SQL to count or page them without reading every id. Its values go into `params`. */
  matching(ctx: RunContext, spec: MatchingSpec, params: Params): Promise<Matching>;
  /** Which of a list's columns a search in that list looks in. */
  searchedColumns(ctx: RunContext, object: string, columns: readonly string[]): Promise<ReadonlySet<string>>;
  /** Words anywhere in the searchable fields of several objects, best matches of the name first. */
  search(ctx: RunContext, text: string, options?: { readonly objects?: readonly string[]; readonly limit?: number }): Promise<{ readonly object: string; readonly records: readonly CrmRecord[] }[]>;
  history(ctx: RunContext, object: string, id: string, limit?: number): Promise<FieldHistoryEntry[]>;
  recycleBin(ctx: RunContext, filter?: BinFilter): Promise<BinPage>;
  /** Erases deleted records for good. */
  eraseDeleted(ctx: RunContext, object: string, ids: readonly string[]): Promise<number>;
  /**
   * "Replace" on a picklist field: one stored value into another, or into blank, on every record. Runs no
   * automations and no validation rules. Refused on fields that follow a locked rule. For people with the Builder only.
   */
  replaceValue(ctx: RunContext, change: ReplaceValue, options?: ReplaceOptions): Promise<{ readonly count: number }>;
  /**
   * For making one record of two: gives everything that points at one record to another, in the caller's transaction and
   * without automations. Keep the answer to give it back.
   */
  moveChildren(ctx: RunContext, object: string, from: string, to: string, options?: MoveChildrenOptions): Promise<MovedChildren[]>;
  returnChildren(ctx: RunContext, moved: readonly MovedChildren[], from: string, to: string): Promise<void>;
  /** The job: erases what has been in the recycle bin for 15 days. */
  purgeRecycleBin(ctx: RunContext): Promise<number>;
}

/** Hooks work in the save's own transaction (what they send is queued there), so a save can run again from the start. */
const REPEATABLE: TransactionOptions = { repeatable: true };

export interface RecordsDeps extends SaveDeps {
  readonly models: Models;
  readonly describeDb: RunContext['db'];
}

export function createRecords(deps: RecordsDeps): Records {
  const { models } = deps;
  const objectOf = async (ctx: Pick<RunContext, 'db'>, name: string) => {
    const model = await models.current(ctx);
    return { model, object: model.object(name) };
  };
  const mustGet = async (ctx: RunContext, object: string, id: string): Promise<CrmRecord> => {
    const record = await service.get(ctx, object, id);
    if (!record) throw new SaveError([{ field: null, code: 'ENTITY_IS_DELETED', message: 'This record was deleted.' }]);
    return record;
  };

  const saveOne = async (ctx: RunContext, name: string, input: SaveInput, options: SaveOptions = {}): Promise<CrmRecord> => {
    const run = async (inTx: TxContext): Promise<CrmRecord> => {
      const { model, object } = await objectOf(inTx, name);
      const result = (await saveIsolated(inTx, model, object, numbered(object, [input]), options, deps, true)).get(0)!;
      if (!result.ok) throw new SaveError(result.errors);
      return mustGet(inTx, name, result.id);
    };
    return options.dryRun ? rolledBack(ctx.db, (tx) => run({ ...ctx, db: tx, dryRun: true }), REPEATABLE) : inTransaction(ctx.db, (tx) => run({ ...ctx, db: tx }), REPEATABLE);
  };

  const service: Records = {
    describe: async (name, ctx) => describe((await objectOf(ctx ?? { db: deps.describeDb }, name)).object),
    objects: async (ctx) => [...(await models.current(ctx ?? { db: deps.describeDb })).objects.values()].map((o) => o.def),

    get: async (ctx, name, id, fields) => {
      const { model, object } = await objectOf(ctx, name);
      const shown = fields ?? object.fields.filter((f) => mayRead(ctx, f)).map((f) => f.name);
      const { records } = await runQuery(model, ctx, { object: name, fields: shown, filters: [{ field: 'Id', operator: 'in', value: [id] }], limit: 1 }, deps);
      return records[0] ?? null;
    },
    query: async (ctx, spec: QuerySpec) => runQuery(await models.current(ctx), ctx, spec, deps),
    count: async (ctx, spec: QuerySpec) => runCount(await models.current(ctx), ctx, spec, deps),
    matching: async (ctx, { columns, ...spec }, params) => matching(await models.current(ctx), ctx, { ...spec, fields: [] }, deps, params, columns),

    create: (ctx, object, values, options) => saveOne(ctx, object, { values }, options),
    update: (ctx, object, id, values, options) => saveOne(ctx, object, { id, values }, options),
    saveMany: (ctx, object, rows, options) => saveMany(ctx, object, rows, options ?? {}),

    remove: async (ctx, name, id) => {
      const { model, object } = await objectOf(ctx, name);
      return removeRecord(ctx, model, object, id, deps);
    },
    removeMany: async (ctx, name, ids) => {
      const { model, object } = await objectOf(ctx, name);
      return removeRecords(ctx, model, object, ids, deps);
    },
    goesAlong: async (ctx, name, id) => {
      const { model, object } = await objectOf(ctx, name);
      const going = new Map<ObjectModel, Set<string>>();
      await collect(ctx, model, object, [id], going, false);
      return [...going].flatMap(([target, ids]) => [...ids].map((one) => ({ object: target.def.name, id: one })));
    },
    takesAlong: async (ctx, name) => (await objectOf(ctx, name)).object.children.some(({ field }) => !field.system && field.deleteConstraint === 'Cascade'),
    undelete: (ctx, name, id) => inTransaction(ctx.db, async (tx) => {
      const inTx = { ...ctx, db: tx };
      const { model, object } = await objectOf(inTx, name);
      await undeleteRecord(inTx, model, object, id, deps);
      return mustGet(inTx, name, id);
    }, REPEATABLE),
    transaction: (ctx, work, options) => inTransaction(ctx.db, (tx) => work({ ...ctx, db: tx }), options),

    lock: async (ctx, name, ids, options) => {
      if (!isTransaction(ctx.db)) throw new Error('Records can be locked in a transaction only; outside one the lock would end at once.');
      const { object } = await objectOf(ctx, name);
      await loadForUpdate(ctx, object, ids, deps, options);
    },

    moveChildren: async (ctx, name, from, to, options) => {
      if (!isTransaction(ctx.db)) throw new Error('Records are given to another one in a transaction only.');
      const { model, object } = await objectOf(ctx, name);
      return moveChildren(ctx, model, object, from, to, options);
    },
    returnChildren: async (ctx, moved, from, to) => {
      if (!isTransaction(ctx.db)) throw new Error('Records are given back in a transaction only.');
      await returnChildren(ctx, await models.current(ctx), moved, from, to);
    },

    readPaths: async (ctx, record, paths) => {
      const { model, object } = await objectOf(ctx, record.object);
      const wanted = paths.map((p) => p.replace(/^\$Record\./i, ''));
      const [values] = await pathValues(ctx, model, object, [record.values], wanted, deps);
      return Object.fromEntries(wanted.map((path, i) => [paths[i]!, values![path]!]));
    },

    lookupFilter: async (ctx, name, fieldName, values) => {
      const { model, object } = await objectOf(ctx, name);
      const filter = object.byName.get(fieldName.toLowerCase())?.lookupFilter;
      return filter ? (await resolveFilter(ctx, model, object, filter, [values], deps))[0]! : null;
    },

    searchedColumns: async (ctx, name, columns) => {
      const { model, object } = await objectOf(ctx, name);
      return new Set(columns.filter((path) => columnSearch(model, object, path) !== null));
    },

    search: async (ctx, text, options = {}) => {
      const model = await models.current(ctx);
      const objects = options.objects ? options.objects.map((o) => model.object(o)) : [...model.objects.values()].filter((o) => o.def.searchable);
      if (text.trim().length < 2) return [];
      const found = [];
      for (const object of objects) {
        const name = object.def.nameField;
        if (!mayRead(ctx, object.byName.get(name.toLowerCase())!)) continue;
        const fields = ['Id', name];
        const base: QuerySpec = { object: object.def.name, fields, limit: options.limit ?? 25, sort: [{ field: name, direction: 'asc' }] };
        // Names that start with the words come first, then every other match. A name is in the record's kept text too: looking
        // there as well finds it by the index, where the start of a name alone would read every record.
        const kept = columnSearch(model, object, name)?.by === 'text';
        const first = (await runQuery(model, ctx, { ...base, ...(kept && { search: text }), filters: [{ field: name, operator: 'startsWith', value: text.trim(), literal: true }] }, deps)).records;
        const rest = first.length >= base.limit! ? [] : (await runQuery(model, ctx, { ...base, search: text, searchLayoutOnly: true }, deps)).records;
        const seen = new Set(first.map((r) => r.id));
        const records = [...first, ...rest.filter((r) => !seen.has(r.id))].slice(0, base.limit);
        if (records.length > 0) found.push({ object: object.def.name, records });
      }
      return found;
    },

    history: async (ctx, name, id, limit = 100) => {
      const { object } = await objectOf(ctx, name);
      const { rows } = await ctx.db.query<{ field: string; old_value: string | null; new_value: string | null; at: string; by_id: string; source: string; through: string | null }>(
        // Of a field in the bin nobody knows who may read it. Its history comes back with it.
        'SELECT field, old_value, new_value, at, by_id, source, through FROM crm_field_history WHERE record_id = $1 AND NOT starts_with(field, $3) ORDER BY at DESC, id DESC LIMIT $2::int', [id, limit, BIN_FIELD]);
      return rows.flatMap((r) => {
        const field = object.byName.get(r.field.toLowerCase());
        if (field && !mayRead(ctx, field)) return [];
        // Kept as it is stored, and shown as the record shows it to this person.
        const shown = (value: string | null): string | null => (value !== null && field?.type === 'encryptedstring' ? deps.reveal(ctx, field, value) : value);
        return [{ field: r.field, label: field?.label ?? (r.field === 'created' ? 'Created.' : r.field), oldValue: shown(r.old_value), newValue: shown(r.new_value), at: r.at, by: r.by_id, source: r.source, ...(r.through === 'AI' && { through: 'AI' as const }) }];
      });
    },

    recycleBin: async (ctx, filter) => listBin(ctx, await models.current(ctx), filter ?? {}),
    eraseDeleted: async (ctx, object, ids) => eraseDeleted(ctx, await models.current(ctx), { object, ids }, deps),
    replaceValue: (ctx, change, options) => replaceValue(ctx, async (within) => (await objectOf(within, change.object)).object, change, options ?? {}, deps),
    purgeRecycleBin: async (ctx) => eraseDeleted(ctx, await models.current(ctx), 'expired', deps),
  };

  async function saveMany(ctx: RunContext, name: string, rows: readonly SaveInput[], options: SaveManyOptions): Promise<SaveResult[]> {
    const results = new Map<number, SaveResult>();
    const runAll = async (within: RunContext): Promise<void> => {
      const { object: first } = await objectOf(within, name);
      let done = 0;
      for (const batch of batches(numbered(first, rows), options.batchSize ?? 200)) {
        await inTransaction(within.db, async (tx) => {
          const inTx: TxContext = { ...within, db: tx };
          // Looked up for every batch: a field may be added while a long import runs.
          const { model, object } = await objectOf(inTx, name);
          for (const [index, result] of await saveIsolated(inTx, model, object, batch, options, deps, false)) results.set(index, result);
        }, REPEATABLE);
        done += batch.length;
        await options.onProgress?.(done, rows.length);
      }
      const bad = options.allOrNone ? [...results.values()].flatMap((r) => (r.ok ? [] : r.errors)) : [];
      if (bad.length > 0) throw new SaveError(bad);
    };
    if (options.dryRun) await rolledBack(ctx.db, (tx) => runAll({ ...ctx, db: tx, dryRun: true }), REPEATABLE);
    else if (options.allOrNone) await inTransaction(ctx.db, (tx) => runAll({ ...ctx, db: tx }), REPEATABLE);
    else await runAll(ctx);
    return rows.map((_, i) => results.get(i)!);
  }
  return service;
}

/** Cuts a list into batches. A record that comes twice goes into two batches, so that the second change sees the first. */
function* batches<T extends { readonly input: SaveInput }>(rows: readonly T[], size: number): Generator<T[]> {
  let batch: T[] = [];
  let ids = new Set<string>();
  for (const row of rows) {
    const { id } = row.input;
    if (batch.length >= size || (id && ids.has(id))) {
      yield batch;
      batch = [];
      ids = new Set();
    }
    batch.push(row);
    if (id) ids.add(id);
  }
  if (batch.length > 0) yield batch;
}

function describe(object: ObjectModel): ObjectDescribe {
  return {
    ...object.def, fields: object.fields,
    childRelationships: object.children.map((c) => ({ object: c.object, field: c.field.name, relationshipName: null })),
  };
}

/** A field as one person may use it: for pages, which draw read-only and leave out hidden fields. */
export function fieldForPerson(ctx: RunContext, field: FieldDef): FieldDef | null {
  if (!mayRead(ctx, field)) return null;
  return mayWrite(ctx, field) ? field : { ...field, createable: false, updateable: false };
}
