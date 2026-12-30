import type { Platform, RowRule, RunContext, UserContext } from '@sales-suite/platform';
import { isTransaction, quoted, tableName } from '@sales-suite/platform/db';
import type { FieldModel } from '@sales-suite/platform/records';
import type { Sharing } from '@sales-suite/platform/team-api';
import { rightsOn, type Rights } from './rights.js';

/** `see`: the record is there for the person. `edit`, `delete`: they may also change it, or put it into the bin. */
export type Reach = 'see' | 'edit' | 'delete';

/** How the records of an object find their people. */
type Kind =
  /** Each record has an owner, and the sharing setting of the object says who else reaches it. */
  | 'owned'
  /** An owner as above, and whoever sees the record it is about sees it too: a task, an event, a note. */
  | 'about'
  /** No people of its own: it goes by the records it hangs on. */
  | 'follows'
  /** Kept by one person for themselves: labels. */
  | 'mine'
  /** Everybody whose role lets them see the object sees every record: people, topics, and objects made in the App Builder without owner or master. */
  | 'open'
  /** An object of the program that has no owner and no rule here: nobody but an admin reaches it. */
  | 'closed';

interface Link {
  /** The column that points at the other record. */
  readonly column: string;
  /** The objects it may point at, in lower case. */
  readonly targets: readonly string[];
}

export interface ObjectFacts {
  readonly name: string;
  readonly label: string;
  readonly icon: string;
  readonly table: string;
  readonly prefix: string;
  readonly kind: Kind;
  /** What decides who sees a record that follows others, or what a record with an owner is about. */
  readonly on: readonly Link[];
  /** What a record that follows others must hang on for somebody to change or delete it; the links of `on` when absent. */
  readonly changedThrough?: readonly Link[];
  /** The column of the box "Private" of an event or a note: one that is marked is its owner's and of the people it is shared with. */
  readonly private?: string;
}

interface AppFacts {
  readonly id: string;
  readonly name: string;
  readonly ofProgram: boolean;
  /** The objects with a tab in it, and those it holds otherwise, in lower case. */
  readonly objects: ReadonlySet<string>;
}

/** What the designs say about who reaches what, worked out once after each change of a design. */
export interface Facts {
  readonly objects: ReadonlyMap<string, ObjectFacts>;
  readonly apps: readonly AppFacts[];
  /** By object in lower case: the ids of the apps made in the App Builder that it belongs to alone. */
  readonly ownedByApps: ReadonlyMap<string, readonly string[]>;
  /** The objects a design is about, by `<kind> <name in lower case>`. */
  readonly about: ReadonlyMap<string, readonly string[]>;
}

/** Every page of Sales belongs to this app; the App Builder is the other one that comes with the program. */
export const SALES_APP = 'Sales';
export const BUILDER_APP = 'App_Builder';

/** Objects of the program whose records hang on others, with the fields that say on what. The first field alone decides who changes one. */
const FOLLOWS: Readonly<Record<string, { readonly on: readonly string[]; readonly changedThrough?: readonly string[] }>> = {
  EmailMessage: { on: ['RelatedToId', 'WhoId'] },
  FeedItem: { on: ['ParentId'] },
  FeedComment: { on: ['FeedItemId'] },
  ContentDocumentLink: { on: ['LinkedEntityId'] },
  ContentVersion: { on: ['ContentDocumentId'] },
  CampaignMember: { on: ['CampaignId', 'LeadId', 'ContactId'], changedThrough: ['CampaignId'] },
  ActionableListMember: { on: ['ActionableListId', 'ReferenceRecordId'], changedThrough: ['ActionableListId'] },
  OpportunityContactRole: { on: ['OpportunityId', 'ContactId'], changedThrough: ['OpportunityId'] },
  EventRelation: { on: ['EventId'] },
  TopicAssignment: { on: ['EntityId'] },
  EntitySubscription: { on: ['ParentId'] },
};
/** A file follows the records it is linked to, through a table of its own. */
const FILE = 'contentdocument';
const ABOUT: Readonly<Record<string, readonly string[]>> = { Task: ['WhoId', 'WhatId'], Event: ['WhoId', 'WhatId'], Note: ['ParentId'] };
/** The box that keeps an event or a note to its owner. */
const PRIVATE = 'IsPrivate';
const MINE: ReadonlySet<string> = new Set(['UserDefinedLabel', 'UserDefinedLabelAssignment']);
const OPEN: ReadonlySet<string> = new Set(['User', 'Topic']);
/** Written by one person: only they change or delete it, whoever may change the record it is on. */
const BY_ITS_WRITER: ReadonlySet<string> = new Set(['feeditem', 'feedcomment']);

/** Reads the designs. `ctx`: the server's own, inside a transaction when the caller is in one. */
export async function readFacts(platform: Pick<Platform, 'records' | 'designs'>, ctx: RunContext): Promise<Facts> {
  const [defs, owners] = await Promise.all([platform.records.objects(ctx), platform.designs.appOwners(ctx)]);
  const objects = new Map<string, ObjectFacts>();
  for (const def of defs) {
    const fields = (await platform.records.describe(def.name, ctx)).fields as readonly FieldModel[];
    const linkOf = (name: string): Link[] => {
      const field = fields.find((f) => f.name === name);
      return field?.column ? [{ column: field.column, targets: (field.referenceTo ?? []).map((t) => t.toLowerCase()) }] : [];
    };
    // Only what was made as the detail of a master goes by that master. A lookup that deletes its record along leaves the record with its owner.
    const masters = fields.filter((f) => f.type === 'reference' && f.column && !f.system && f.masterDetail === true).map((f) => f.name);
    const hangs = FOLLOWS[def.name] ?? (def.custom && masters.length > 0 ? { on: masters } : undefined);
    const loose: Kind = def.hasOwner !== false ? 'owned' : def.custom ? 'open' : 'closed';
    const kind: Kind = OPEN.has(def.name) ? 'open' : MINE.has(def.name) ? 'mine' : ABOUT[def.name] ? 'about' : hangs || def.name.toLowerCase() === FILE ? 'follows' : loose;
    const box = kind === 'about' ? fields.find((f) => f.name === PRIVATE && f.type === 'boolean' && !f.custom)?.column : undefined;
    objects.set(def.name.toLowerCase(), {
      name: def.name, label: def.label, icon: def.icon, table: tableName(def.name), prefix: def.keyPrefix, kind, on: (ABOUT[def.name] ?? hangs?.on ?? []).flatMap(linkOf),
      ...(hangs?.changedThrough && { changedThrough: hangs.changedThrough.flatMap(linkOf) }), ...(box && { private: box }),
    });
  }
  return {
    objects, ownedByApps: new Map([...owners.owners].map(([object, apps]) => [object.toLowerCase(), apps])), about: owners.about,
    apps: owners.apps.filter((app) => app.isActive).map((app) => ({
      id: app.id, name: app.name, ofProgram: app.ofProgram,
      objects: new Set([...app.shown, ...app.members.filter((m) => m.kind === 'object').map((m) => m.name)].map((name) => name.toLowerCase())),
    })),
  };
}

const text = (value: string): string => `'${value.replaceAll("'", "''")}'`;
const ALIAS = '\x01';
/** Records hang on records that hang on records: a comment on a post on a task about a lead. Deeper than this nothing does. */
const DEEPEST = 6;

/** What one person reaches, as conditions for the database. */
export class Reaching {
  readonly #known = new Map<string, string | null>();
  readonly #apps: ReadonlySet<string> | null;
  readonly #us: string;
  readonly #me: string;

  constructor(readonly facts: Facts, readonly userId: string, readonly rights: Rights) {
    this.#apps = rights.all || rights.apps === null ? null : new Set(facts.apps.filter((app) => rights.apps!.includes(app.name)).map((app) => app.id));
    this.#me = text(userId);
    this.#us = [userId, ...rights.team].map(text).join(', ');
  }

  /** Whether the object is one of an app that is on for the person. One of an app made in the App Builder alone goes with that app; all others with Sales, or with an app that shows them. */
  opens(object: string): boolean {
    const on = this.#apps;
    if (on === null) return true;
    const name = object.toLowerCase();
    const facts = this.facts.objects.get(name);
    if (!facts || facts.kind === 'closed') return false;
    const alone = this.facts.ownedByApps.get(name);
    if (alone) return alone.some((id) => on.has(id));
    // What only says something about other records has no app of its own: it goes by the records it hangs on.
    if (facts.kind !== 'owned' || this.hasApp(SALES_APP)) return true;
    return this.facts.apps.some((app) => !app.ofProgram && on.has(app.id) && app.objects.has(name));
  }

  /** Whether an app is on for the person, by its API name. */
  hasApp(name: string): boolean {
    return this.rights.all || this.rights.apps === null || this.rights.apps.includes(name);
  }

  /** Whether the person may do this with records of the object at all. */
  may(object: string, right: Parameters<Rights['may']>[1]): boolean {
    return this.rights.all || (this.opens(object) && this.rights.may(object, right));
  }

  /**
   * The rule for reading (`see`), or which records the person may change or delete. Null for somebody nothing is closed to.
   * `whole`: without the notes that the person has only because somebody shared them. Of those they change the words, and
   * whose a note is, where it is and who else reads it stay with its writer's side.
   */
  rule(reach: Reach, whole = false): RowRule | null {
    if (this.rights.all) return null;
    return (object, alias) => {
      const sql = whole ? this.#work(object.toLowerCase(), reach, 0, false) : this.#of(object.toLowerCase(), reach, 0);
      return sql === null ? null : sql.replaceAll(ALIAS, alias);
    };
  }

  /** The condition on a table, with a mark where its name goes; null for every record, `FALSE` for none. */
  #of(object: string, reach: Reach, depth: number): string | null {
    const key = `${reach} ${depth} ${object}`;
    if (!this.#known.has(key)) this.#known.set(key, this.#work(object, reach, depth));
    return this.#known.get(key)!;
  }

  #work(object: string, reach: Reach, depth: number, shares = true): string | null {
    const facts = this.facts.objects.get(object);
    if (!facts || depth > DEEPEST || !this.may(facts.name, 'see') || !this.may(facts.name, reach)) return 'FALSE';
    const r = ALIAS;
    switch (facts.kind) {
      case 'open': return facts.name === 'User' && reach !== 'see' ? (reach === 'edit' ? `${r}.id = ${this.#me}` : 'FALSE') : null;
      case 'closed': return 'FALSE';
      case 'mine': return `${r}.ownerid = ${this.#me}`;
      case 'owned': return this.#owned(facts.name, reach);
      case 'about': return this.#about(object, facts, reach, depth, shares);
      case 'follows': return this.#follows(object, facts, reach, depth);
    }
  }

  /**
   * A task, an event or a note: its owner's side, and for reading also whoever sees a record it is about. An event or a
   * note that is marked private, and a note that is on no record, is there only for its owner and for the single people
   * it is shared with: those invited to the event, and those the writer of the note chose.
   */
  #about(object: string, facts: ObjectFacts, reach: Reach, depth: number, shares: boolean): string | null {
    const r = ALIAS;
    const owned = this.#owned(facts.name, reach);
    const others = reach === 'see' ? [this.#through(facts.on, 'see', depth), ...this.#alsoSeen(object, depth)] : [];
    if (!facts.private) return either([owned, ...others]);
    const mine = `${r}.ownerid = ${this.#me}`;
    const open = `${r}.${quoted(facts.private)} IS NOT TRUE`;
    if (object !== 'note') return either([mine, ...(reach === 'see' ? this.#alsoSeen(object, depth) : []), both(open, either([owned, ...others]))]);
    const placed = `(${r}.parentid IS NOT NULL OR EXISTS (SELECT 1 FROM crm_note_records p${depth} WHERE p${depth}.note_id = ${r}.id))`;
    const shared = reach === 'delete' || !shares ? 'FALSE' : `EXISTS (SELECT 1 FROM crm_note_shares s${depth} WHERE s${depth}.note_id = ${r}.id AND s${depth}.user_id = ${this.#me}${reach === 'edit' ? ` AND s${depth}.may_edit` : ''})`;
    return either([mine, shared, both(open, either([both(placed, owned), ...others]))]);
  }

  #owned(object: string, reach: Reach): string | null {
    const sharing: Sharing = this.rights.sharing(object);
    if (reach === 'see' ? sharing !== 'private' : reach === 'edit' && sharing === 'edit') return null;
    return `${ALIAS}.ownerid IN (${this.#us})`;
  }

  /** At least one of the records that these fields point at is in reach. */
  #through(links: readonly Link[], reach: Reach, depth: number, from = ALIAS): string | null {
    return either(links.flatMap(({ column, targets }) => targets.map((target) => this.#at(`${from}.${quoted(column)}`, target, reach, depth))));
  }

  /** The record of this object that `id` names is in reach. */
  #at(id: string, target: string, reach: Reach, depth: number): string | null {
    const facts = this.facts.objects.get(target);
    if (!facts) return 'FALSE';
    const inner = `q${depth}`;
    const sql = this.#of(target, reach, depth + 1);
    if (sql === 'FALSE') return 'FALSE';
    // Never a plain "every record": a blank field points at nothing.
    if (sql === null) return `left(${id}, 3) = ${text(facts.prefix)}`;
    return `EXISTS (SELECT 1 FROM ${quoted(facts.table)} ${inner} WHERE ${inner}.id = ${id} AND (${sql.replaceAll(ALIAS, inner)}))`;
  }

  /** Beside the record an event or a note is about: who was invited to the event, and every record the note is on. */
  #alsoSeen(object: string, depth: number): (string | null)[] {
    const r = ALIAS;
    if (object === 'event') return [`EXISTS (SELECT 1 FROM o_eventrelation g${depth} WHERE g${depth}.eventid = ${r}.id AND g${depth}.relationid = ${this.#me} AND NOT g${depth}.isdeleted)`];
    if (object !== 'note') return [];
    const on = this.facts.objects.get('note')!.on.flatMap((link) => link.targets).map((target) => this.#at(`n${depth}.record_id`, target, 'see', depth)).filter((sql) => sql !== 'FALSE');
    return on.length === 0 ? [] : [`EXISTS (SELECT 1 FROM crm_note_records n${depth} WHERE n${depth}.note_id = ${r}.id AND (${on.map((sql) => sql ?? 'TRUE').join(' OR ')}))`];
  }

  #follows(object: string, facts: ObjectFacts, reach: Reach, depth: number): string | null {
    const r = ALIAS;
    const mine = `${r}.createdbyid = ${this.#me}`;
    if (object === FILE) return this.#file(`${r}.id`, mine, reach, depth);
    if (object === 'contentversion') {
      const d = `d${depth}`;
      const file = this.#file(`${d}.id`, `${d}.createdbyid = ${this.#me}`, reach, depth);
      return file === null ? null : `EXISTS (SELECT 1 FROM o_contentdocument ${d} WHERE ${d}.id = ${r}.contentdocumentid AND (${file}))`;
    }
    // What hangs on nothing stays with whoever made it.
    const loose = facts.on.length === 0 ? mine : `(${facts.on.map(({ column }) => `${r}.${quoted(column)} IS NULL`).join(' AND ')} AND ${mine})`;
    const seen = either([this.#through(facts.on, 'see', depth), loose, ...(object === 'eventrelation' ? [`${r}.relationid = ${this.#me}`] : object === 'entitysubscription' ? [`${r}.subscriberid = ${this.#me}`] : [])]);
    if (reach === 'see') return seen;
    if (object === 'entitysubscription') return `${r}.subscriberid = ${this.#me}`;
    if (BY_ITS_WRITER.has(object)) return both(seen, mine);
    return both(seen, either([this.#through(facts.changedThrough ?? facts.on, 'edit', depth), loose, ...(object === 'emailmessage' ? [mine] : [])]));
  }

  /** A file is there for whoever reaches a record it is on, and for its maker while it is on none. Whoever may change every record it is on, and its maker, may change or delete it. */
  #file(id: string, mine: string, reach: Reach, depth: number): string | null {
    const link = this.facts.objects.get('contentdocumentlink');
    if (!link) return mine;
    const l = `l${depth}`;
    const linked = (sql: string | null, not = ''): string => `${not}EXISTS (SELECT 1 FROM o_contentdocumentlink ${l} WHERE ${l}.contentdocumentid = ${id} AND NOT ${l}.isdeleted${sql === null ? '' : ` AND ${not === '' ? '' : 'NOT '}(${sql})`})`;
    const on = this.#through(link.on, 'see', depth, l);
    const seen = either([on === 'FALSE' ? 'FALSE' : linked(on), `(${mine} AND ${linked(null, 'NOT ')})`]);
    if (reach === 'see') return seen;
    const changed = this.#through(link.on, 'edit', depth, l);
    return both(seen, either([mine, changed === null ? linked(null) : changed === 'FALSE' ? 'FALSE' : `(${linked(null)} AND ${linked(changed, 'NOT ')})`]));
  }
}

/** One of them holds: null (always) wins, `FALSE` drops out. */
function either(parts: readonly (string | null)[]): string | null {
  if (parts.some((p) => p === null)) return null;
  const real = parts.filter((p): p is string => p !== null && p !== 'FALSE');
  return real.length === 0 ? 'FALSE' : real.length === 1 ? real[0]! : `(${real.join(' OR ')})`;
}

function both(a: string | null, b: string | null): string | null {
  if (a === 'FALSE' || b === 'FALSE') return 'FALSE';
  return a === null ? b : b === null ? a : `(${a} AND ${b})`;
}

/** The facts of the designs, read again when a design changed. What an open transaction sees is not shared: it may be undone. */
export class Plans {
  #kept: { readonly generation: number; readonly facts: Promise<Facts> } | null = null;
  readonly #reaching = new WeakMap<Rights, { readonly facts: Facts; readonly userId: string; readonly reaching: Reaching }>();

  #latest: Facts | null = null;

  /** `platform`: the platform as it is made, before anything is put around its records. */
  constructor(private readonly platform: () => Pick<Platform, 'records' | 'designs'>, private readonly context: (db: RunContext['db']) => RunContext) {}

  async facts(db: RunContext['db']): Promise<Facts> {
    const ctx = this.context(db);
    const platform = this.platform();
    const generation = await platform.designs.generation(ctx);
    if (this.#kept?.generation === generation) return this.#kept.facts;
    const facts = readFacts(platform, ctx);
    if (!isTransaction(db)) {
      this.#kept = { generation, facts };
      facts.then((read) => { if (this.#kept?.facts === facts) this.#latest = read; }, () => { if (this.#kept?.facts === facts) this.#kept = null; });
    }
    return facts;
  }

  /** What this person reaches now. */
  async for(db: RunContext['db'], user: UserContext): Promise<Reaching> {
    return this.#of(await this.facts(db), user);
  }

  /**
   * The same without asking the database, from the designs as they were last read: for a place that can't wait.
   * Null while they have never been read; whoever asks then must show nothing.
   */
  lastKnown(user: UserContext): Reaching | null {
    return this.#latest && this.#of(this.#latest, user);
  }

  #of(facts: Facts, user: UserContext): Reaching {
    const rights = rightsOn(user);
    const known = this.#reaching.get(rights);
    if (known?.facts === facts && known.userId === user.id) return known.reaching;
    const reaching = new Reaching(facts, user.id, rights);
    this.#reaching.set(rights, { facts, userId: user.id, reaching });
    return reaching;
  }
}
