import { SaveError, type CrmRecord, type Db, type Platform, type RecordChange, type RefusedRecords, type RowRule, type RunContext, type SaveHook } from '@sales-suite/platform';
import { quoted, tableName } from '@sales-suite/platform/db';
import { allRules, type Records } from '@sales-suite/platform/records';
import { NotAllowedError } from '../core/not-allowed.js';
import { rightsOf, rightsOn, type Rights } from './rights.js';
import { Plans, Reaching, type Reach } from './rows.js';
import { takeTurns } from './turns.js';

/**
 * Where a rule on a context comes from. `inner`: the gate put it there for the records service, so what comes back from
 * inside (a hook that saves, an automation that a save started) is the save's own work. `person`: somebody asked for
 * the person's reach on work that would otherwise count as the server's. `own`: the server's own work, nothing is closed.
 */
type Mark = 'inner' | 'person' | 'own';

const marks = new WeakMap<RowRule, Mark>();
const OWN: RowRule = () => null;
marks.set(OWN, 'own');

function marked(rule: RowRule, mark: Mark): RowRule {
  const own: RowRule = (object, alias) => rule(object, alias);
  marks.set(own, mark);
  return own;
}

const markOf = (ctx: Pick<RunContext, 'rows' | 'reach'>): Mark | undefined => (ctx.reach && marks.get(ctx.reach)) ?? (ctx.rows && marks.get(ctx.rows)) ?? undefined;

/** A rule that somebody else put on the context (an AI program that may only read made-up records) stays. */
const foreign = (rule: RowRule | undefined): RowRule | undefined => (rule && !marks.has(rule) ? rule : undefined);

const bothRules = (a: RowRule | undefined, b: RowRule): RowRule => allRules(a, b)!;

/** Automations, jobs and migrations are the server's own work, whoever they are done for. */
const OF_THE_SERVER: ReadonlySet<RunContext['source']> = new Set(['automation', 'job', 'migration']);

const refusal = (message: string, field: string | null = null): SaveError => new SaveError([{ field, code: 'INSUFFICIENT_ACCESS_OR_READONLY', message }]);
/** The very words of the records service for an id that never was. */
const gone = (): SaveError => new SaveError([{ field: null, code: 'ENTITY_IS_DELETED', message: 'This record was deleted.' }]);

export const ONLY_ITS_WORDS = 'You can change only the title and the text of a note that was shared with you.';
/** What somebody changes of a note that was only shared with them. */
const WORDS: ReadonlySet<string> = new Set(['Title', 'Body']);
const blank = (value: unknown): unknown => (value === undefined || value === false || value === '' ? null : value);
/** The request changes more of the record than its words. A value that is sent as it stands changes nothing. */
const beyondWords = ({ given, old }: RecordChange): boolean => Object.entries(given ?? {}).some(([name, value]) => !WORDS.has(name) && blank(value) !== blank(old?.values[name]));

/** Whether a team works with this program and this is one of its people: turns are taken then, also by an admin. */
const inTeam = (ctx: RunContext): boolean => ctx.user.role !== 'owner' && ctx.user.role !== 'system';

/** Holds every read and write of records to what the person may reach. */
export class Gate {
  readonly plans: Plans;
  readonly hook: SaveHook;

  /** `engine`: the platform as it is made, before anything is put around its records. `server`: a context of the server's own. */
  constructor(engine: () => Pick<Platform, 'records' | 'designs'>, readonly server: (db: Db) => RunContext) {
    this.plans = new Plans(engine, server);
    this.hook = this.#hook();
  }

  /** For a report: the records that the person it runs as sees, from the designs as they were last read. */
  reportRows(user: RunContext['user']): RowRule | null {
    if (rightsOn(user).all) return null;
    return this.plans.lastKnown(user)?.rule('see') ?? (() => 'FALSE');
  }

  /** For a report: whether the person it runs as sees records of this object at all, from the designs as they were last read. */
  reportSees(user: RunContext['user'], object: string): boolean {
    return rightsOn(user).all || (this.plans.lastKnown(user)?.may(object, 'see') ?? false);
  }

  /** Whether this person can open records of the object now: they work here, their role sees it, and its app is on for them. */
  async opens(db: Db, userId: string, object: string): Promise<boolean> {
    const rights = await rightsOf(db, userId);
    return new Reaching(await this.plans.facts(db), userId, rights).may(object, 'see');
  }

  /** What the person of this work reaches, when something is closed to them; null for an admin and for the server's own work. */
  async held(ctx: RunContext): Promise<Reaching | null> {
    const mark = markOf(ctx);
    if (mark === 'own' || mark === 'inner') return null;
    return this.#person(ctx, mark);
  }

  /** The same for work that comes from inside the records service: a rule the gate set means the person is still held. */
  async #inside(ctx: RunContext): Promise<Reaching | null> {
    const mark = markOf(ctx);
    return mark === 'own' ? null : this.#person(ctx, mark);
  }

  async #person(ctx: RunContext, mark: Mark | undefined): Promise<Reaching | null> {
    if (rightsOn(ctx.user).all) return null;
    if (mark === undefined && OF_THE_SERVER.has(ctx.source)) return null;
    return this.plans.for(ctx.db, ctx.user);
  }

  /**
   * The context with the person's reach on it, for work that the server would otherwise do as itself: an automation
   * with screens reads and saves for the person who clicks through it.
   */
  async asPerson<C extends RunContext>(ctx: C): Promise<C> {
    if (rightsOn(ctx.user).all) return ctx;
    const see = (await this.plans.for(ctx.db, ctx.user)).rule('see')!;
    return { ...ctx, rows: marked(bothRules(foreign(ctx.rows), see), 'person'), reach: marked(see, 'person'), forPerson: true };
  }

  /** The context for reading: only what the person sees. */
  async reading<C extends RunContext>(ctx: C, reach: Reach = 'see'): Promise<C> {
    const mark = markOf(ctx);
    if (mark === 'own') return ctx;
    if (mark === 'inner') return own(ctx);
    const reaching = await this.#person(ctx, mark);
    if (!reaching) return ctx;
    const { reach: _, ...rest } = ctx;
    return { ...rest, rows: marked(bothRules(foreign(ctx.rows), reaching.rule(reach)!), 'inner') } as C;
  }

  /** The context for a save: a record out of `reach` is not there. The rule for reading is taken off, see `RunContext.rows`. */
  async #writing(ctx: RunContext, reach: Reach = 'see'): Promise<{ readonly ctx: RunContext; readonly reaching: Reaching | null }> {
    const mark = markOf(ctx);
    if (mark === 'own') return { ctx, reaching: null };
    if (mark === 'inner') return { ctx: own(ctx), reaching: null };
    const reaching = await this.#person(ctx, mark);
    if (!reaching) return { ctx, reaching: null };
    const { rows, reach: _, ...rest } = ctx;
    return { ctx: { ...rest, ...(foreign(rows) && { rows }), reach: marked(reaching.rule(reach)!, 'inner') }, reaching };
  }

  /** Which of these records are in the person's reach, deleted ones too. Everything for whom nothing is closed. */
  async within(ctx: RunContext, object: string, ids: readonly string[], reach: Reach, options: { readonly deleted?: boolean; /** Not what was only shared with the person, see `Reaching.rule`. */ readonly whole?: boolean } = {}): Promise<ReadonlySet<string>> {
    const reaching = await this.held(ctx);
    const rule = reaching?.rule(reach, options.whole)!(object, 't') ?? null;
    if (rule === null || ids.length === 0) return new Set(ids);
    const { rows } = await ctx.db.query<{ id: string }>(
      `SELECT t.id FROM ${quoted(tableName(object))} t WHERE t.id = ANY($1::text[])${options.deleted ? '' : ' AND NOT t.isdeleted'} AND (${rule})`, [ids]);
    return new Set(rows.map((r) => r.id));
  }

  /**
   * The records service with everything taken out that the person may not reach. Every method is named: one that is added
   * must be decided here. What a method takes beside the context is handed on as it came (`...more`), so that an option
   * that is added later is not lost on the way.
   */
  records(inner: Records): Records {
    const read = <C extends RunContext>(ctx: C): Promise<C> => this.reading(ctx);
    /** What a save answers with is read again as the person sees it. A record they have just given away is only its id. */
    const answer = async (ctx: RunContext, saved: CrmRecord, dryRun: boolean | undefined, given: Readonly<Record<string, unknown>>): Promise<CrmRecord> => {
      const asked = { id: saved.id, object: saved.object, values: Object.fromEntries(Object.entries(saved.values).filter(([name]) => name === 'Id' || name in given)) };
      return dryRun ? asked : await inner.get(await read(ctx), saved.object, saved.id) ?? { ...asked, values: { Id: saved.id } };
    };
    const gated: { [K in keyof Records]: Records[K] } = {
      describe: (...all) => inner.describe(...all),
      objects: (...all) => inner.objects(...all),
      transaction: (...all) => inner.transaction(...all),

      get: async (ctx, ...more) => inner.get(await read(ctx), ...more),
      query: async (ctx, ...more) => inner.query(await read(ctx), ...more),
      count: async (ctx, ...more) => inner.count(await read(ctx), ...more),
      matching: async (ctx, ...more) => inner.matching(await read(ctx), ...more),
      search: async (ctx, ...more) => inner.search(await read(ctx), ...more),
      readPaths: async (ctx, ...more) => inner.readPaths(await read(ctx), ...more),
      lookupFilter: async (ctx, ...more) => inner.lookupFilter(await read(ctx), ...more),
      searchedColumns: (...all) => inner.searchedColumns(...all),

      create: async (ctx, object, values, ...more) => {
        const held = await this.#writing(ctx);
        const saved = await inner.create(held.ctx, object, values, ...more);
        return held.reaching ? answer(ctx, saved, more[0]?.dryRun, values) : saved;
      },
      update: async (ctx, object, id, values, ...more) => {
        const held = await this.#writing(ctx);
        const saved = await inner.update(held.ctx, object, id, values, ...more);
        return held.reaching ? answer(ctx, saved, more[0]?.dryRun, values) : saved;
      },
      saveMany: async (ctx, ...more) => inner.saveMany((await this.#writing(ctx)).ctx, ...more),
      remove: async (ctx, ...more) => inner.remove((await this.#writing(ctx)).ctx, ...more),
      // Each record of the list is asked for as one alone would be: the rule for deleting hears every delete of a person.
      removeMany: async (ctx, ...more) => inner.removeMany((await this.#writing(ctx)).ctx, ...more),
      // Whoever asks has shown that the record is theirs to delete. What goes with it is not held: it goes whoever it belongs to.
      goesAlong: (ctx, ...more) => inner.goesAlong(ctx, ...more),
      takesAlong: (...all) => inner.takesAlong(...all),
      // Only what the person could delete comes back through them.
      undelete: async (ctx, ...more) => {
        const held = await this.#writing(ctx, 'delete');
        const back = await inner.undelete(held.ctx, ...more);
        return held.reaching ? answer(ctx, back, false, back.values) : back;
      },
      // Also how the lock is held: a record that is to be deleted waits for whoever points a lookup at it just now.
      lock: async (ctx, ...more) => inner.lock((await this.#writing(ctx)).ctx, ...more),

      history: async (ctx, object, id, ...more) => {
        const held = await this.held(ctx);
        if (!held) return inner.history(ctx, object, id, ...more);
        // Of a record out of reach there is no history, as of an id that never was.
        // What a lookup pointed at is kept as an id: whoever shows a name for it asks for that name as the person.
        return (await this.within(ctx, object, [id], 'see')).has(id) ? inner.history(ctx, object, id, ...more) : [];
      },
      // What a person owns and somebody else took along with another record is theirs to find, with who deleted it.
      recycleBin: async (ctx, filter, ...more) => inner.recycleBin(await this.reading(ctx, 'delete'), await this.held(ctx) ? { ...filter, ownOf: ctx.user.id } : filter, ...more),
      eraseDeleted: async (ctx, object, ids, ...more) => inner.eraseDeleted(ctx, object, [...await this.within(ctx, object, ids, 'delete', { deleted: true })], ...more),
      purgeRecycleBin: async (ctx, ...more) => {
        if (await this.held(ctx)) throw new NotAllowedError('The recycle bin is emptied by the program itself.');
        return inner.purgeRecycleBin(ctx, ...more);
      },
      replaceValue: async (ctx, ...more) => {
        if (await this.held(ctx) && !rightsOn(ctx.user).program.builder) throw new NotAllowedError('Only somebody who may use the App Builder can replace a value on all records.');
        return inner.replaceValue(ctx, ...more);
      },
      // Two records become one: the one that goes must be the person's to delete, the one that stays theirs to change.
      moveChildren: async (ctx, object, from, to, ...more) => {
        await this.#mustReach(ctx, object, from, 'delete');
        await this.#mustReach(ctx, object, to, 'edit');
        return inner.moveChildren(ctx, object, from, to, ...more);
      },
      returnChildren: async (ctx, ...more) => {
        if (await this.held(ctx)) throw new NotAllowedError('Only an admin can undo this.');
        return inner.returnChildren(ctx, ...more);
      },
    };
    return gated;
  }

  async #mustReach(ctx: RunContext, object: string, id: string, reach: Reach): Promise<void> {
    if (!(await this.within(ctx, object, [id], 'see', { deleted: true })).has(id)) throw gone();
    if (!(await this.within(ctx, object, [id], reach, { deleted: true })).has(id)) throw refusal(reach === 'delete' ? "You can't delete this record." : "You can't change this record.");
  }

  #hook(): SaveHook {
    const refuse = (refused: Map<string, SaveError>, change: RecordChange, error: SaveError): void => {
      if (!refused.has(change.record.id)) refused.set(change.record.id, error);
    };
    /** The records of the batch that the rule leaves out, as they are in the table at this moment. */
    const outside = async (ctx: RunContext, reaching: Reaching, object: string, changes: readonly RecordChange[], reach: Reach, whole = false): Promise<RecordChange[]> => {
      const rule = reaching.rule(reach, whole)!(object, 't');
      if (rule === null || changes.length === 0) return [];
      const { rows } = await ctx.db.query<{ id: string }>(`SELECT t.id FROM ${quoted(tableName(object))} t WHERE t.id = ANY($1::text[]) AND (${rule})`, [changes.map((c) => c.record.id)]);
      const inside = new Set(rows.map((r) => r.id));
      return changes.filter((c) => !inside.has(c.record.id));
    };
    return {
      name: 'team-rights',

      beforeSaveMany: async (ctx, changes): Promise<RefusedRecords | void> => {
        const object = changes[0]?.object;
        if (!object) return;
        const byTurn = await this.#takeTurns(ctx, object, changes);
        const reaching = await this.#inside(ctx);
        const refused = new Map<string, SaveError>();
        if (!reaching) {
          // Nothing is closed to an admin, but nobody gets a record who can't take it.
          if (!inTeam(ctx) || OF_THE_SERVER.has(ctx.source) || markOf(ctx) === 'own') return;
          await this.#checkOwners(ctx, rightsOn(ctx.user), object, changes.filter((c) => !byTurn.has(c)), refused);
          return refused;
        }
        const fresh = changes.filter((c) => c.isNew);
        if (fresh.length > 0 && (object === 'User' || !reaching.may(object, 'create'))) for (const change of fresh) refuse(refused, change, refusal("You can't add records of this kind."));
        // The records are held by now, so nobody gives one away between this question and the save.
        for (const change of await outside(ctx, reaching, object, changes.filter((c) => !c.isNew), 'edit')) refuse(refused, change, refusal("You can't change this record."));
        // Of a note that somebody shared with them a person changes the words. Whose it is, where it is and who else reads it are not theirs.
        const more = object === 'Note' ? changes.filter((c) => !c.isNew && !refused.has(c.record.id) && beyondWords(c)) : [];
        for (const change of await outside(ctx, reaching, object, more, 'edit', true)) refuse(refused, change, refusal(ONLY_ITS_WORDS));
        await this.#checkOwners(ctx, reaching.rights, object, changes.filter((c) => !refused.has(c.record.id) && !byTurn.has(c)), refused);
        // Anybody else would close it to themselves, or open what is not theirs: also somebody who takes the record in the same save.
        if (reaching.facts.objects.get(object.toLowerCase())?.private) {
          for (const change of changes) {
            const marked = (values: RecordChange['record']['values'] | undefined): boolean => values?.['IsPrivate'] === true;
            if (refused.has(change.record.id) || marked(change.record.values) === marked(change.old?.values) || (change.old ?? change.record).values['OwnerId'] === ctx.user.id) continue;
            refuse(refused, change, refusal('Only its owner can make this private or open it again.', 'IsPrivate'));
          }
        }
        return refused;
      },

      // What hangs on other records must hang, as it is saved, on one the person may change.
      afterSaveMany: async (ctx, changes): Promise<RefusedRecords | void> => {
        const object = changes[0]?.object;
        const reaching = object ? await this.#inside(ctx) : null;
        if (!object || !reaching || reaching.facts.objects.get(object.toLowerCase())?.kind !== 'follows') return;
        const refused = new Map<string, SaveError>();
        for (const change of await outside(ctx, reaching, object, changes, 'edit')) refuse(refused, change, refusal(change.isNew ? "You can't add this to a record that you can't change." : "You can't change this record."));
        return refused;
      },

      hearsDelete: async (ctx) => await this.#inside(ctx) !== null,
      afterDelete: async (ctx, change) => {
        const reaching = await this.#inside(ctx);
        if (!reaching) return;
        const rule = reaching.rule('delete')!(change.object, 't');
        if (rule === null) return;
        const { rows } = await ctx.db.query(`SELECT 1 FROM ${quoted(tableName(change.object))} t WHERE t.id = $1 AND (${rule})`, [change.record.id]);
        if (rows.length === 0) throw refusal("You can't delete this record.");
      },
    };
  }

  /** New records whose owner nobody chose go to the next person in turn, where that is on. Gives the changes it gave an owner. */
  async #takeTurns(ctx: RunContext, object: string, changes: readonly RecordChange[]): Promise<ReadonlySet<RecordChange>> {
    const taken = new Set<RecordChange>();
    if (!inTeam(ctx) || ctx.source !== 'page' || ctx.within || markOf(ctx) === 'own') return taken;
    const open = changes.filter((c) => c.isNew && c.given && !('OwnerId' in c.given));
    if (open.length === 0) return taken;
    const next = await takeTurns(ctx.db, object, open.length, { onlyNewOnes: true, opens: (id) => this.opens(ctx.db, id, object) });
    open.slice(0, next.length).forEach((change, i) => {
      change.record.values['OwnerId'] = next[i]!;
      taken.add(change);
    });
    return taken;
  }

  /**
   * Who a record goes to. One's own may go to anybody who can open records of the kind. A record of others goes
   * elsewhere only with the right to give records away, and so does a new record that is made for somebody else, unless
   * everybody may change the records of this object anyway.
   */
  async #checkOwners(ctx: RunContext, rights: Rights, object: string, changes: readonly RecordChange[], refused: Map<string, SaveError>): Promise<void> {
    const me = ctx.user.id;
    const holds = new Map<string, boolean>();
    for (const change of changes) {
      const to = change.record.values['OwnerId'];
      const from = change.old?.values['OwnerId'] ?? null;
      if (typeof to !== 'string' || to === from) continue;
      const allowed = change.isNew ? to === me || rights.program.transfer || rights.sharing(object) === 'edit' : from === null || from === me || rights.program.transfer;
      if (!allowed) {
        refused.set(change.record.id, refusal(change.isNew ? 'You can only make records of your own.' : "You can't give this record to somebody else.", 'OwnerId'));
        continue;
      }
      if (to === me) continue;
      if (!holds.has(to)) {
        // Held until the save ends. Whoever switches this person off at the same moment waits for it, and then gives this
        // record on with their others; a switch that was first is seen here.
        await ctx.db.query('SELECT 1 FROM team_people WHERE user_id = $1 FOR SHARE', [to]);
        holds.set(to, await this.opens(ctx.db, to, object));
      }
      if (!holds.get(to)) refused.set(change.record.id, refusal("This person can't open records of this kind, or doesn't work here any more.", 'OwnerId'));
    }
  }
}

/** The save's own work: the rules of the gate come off, a rule of somebody else stays. */
function own<C extends RunContext>(ctx: C): C {
  const { rows, reach: _, ...rest } = ctx;
  return { ...rest, ...(foreign(rows) && { rows }), reach: OWN, forPerson: false } as C;
}
