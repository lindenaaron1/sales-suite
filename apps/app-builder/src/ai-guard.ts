import type { Design, Json, JsonObject, RunContext } from '@sales-suite/platform';
import { SAID } from '@sales-suite/platform/api';
import type { FlowBody } from '@sales-suite/platform/automation';
import { inTransaction, quoted, tableName } from '@sales-suite/platform/db';
import { GLOBAL_ACTIONS, programText } from '@sales-suite/platform/page-engine';
import { constraint, inQuestion, mustAgree, valuesInBin } from '@sales-suite/platform/records';
import { changesOthers, stepForThePerson, type Found } from './ai-flows.js';
import type { BuilderDeps } from './deps.js';
import { Refusal } from './http/route.js';
import { takesOut } from './takes-out.js';

/**
 * What an automation deletes is asked about when it deletes (`Permission` of the automation engine). What is left has to stay as the
 * person let it, whatever an AI program changes and by whatever way. So the program is looked at before and after each of its changes,
 * and the change is undone when afterwards
 * - an automation runs that only the person may switch on, and didn't before, or runs in another version, or calls another one;
 * - a lookup has another kind, another object or another way with deleted records, or one that deletes along or keeps a record is gone;
 * - an automation that keeps records from being deleted does this no longer, or does it in another way;
 * - a field or a text has changed that stands in one of those, or in an automation that starts by itself and changes other records;
 * - somebody of a team could see or change more: a field says something else about the roles, an object has no owners any more, or it
 *   belongs to an app of somebody who couldn't open it.
 */
type Deps = Pick<BuilderDeps, 'platform' | 'openTo'>;
const PERSON = `The person changes this ${SAID.personDoes}`;

interface Flow { readonly label: string; /** With all that it calls: its text, by ids. */ readonly parts: string }
interface Running extends Flow { readonly step: Found; /** It starts by itself, and it doesn't only delete. */ readonly changesAlone: boolean }
interface Field {
  readonly name: string;
  readonly label: string;
  readonly isWorkedOut: boolean;
  readonly goesBy: string;
  /** Its kind, its objects and what a deletion does, in the newest version and in the one in use. Records go by the newest. */
  readonly link: readonly [string, string];
  readonly deletesAlong: boolean;
  /** Keeps a record that it points to from being deleted. */
  readonly keeps: boolean;
  /** Which roles it is hidden from or locked for, in the newest version and in the one in use. Null when it says nothing. */
  readonly access: readonly [string | null, string | null];
}
/** The name and what it says. */
interface Text { readonly name: string; readonly says: string }
interface State {
  readonly running: ReadonlyMap<string, Running>;
  /** Those that stop a deletion. */
  readonly keepers: ReadonlyMap<string, Flow>;
  readonly fields: ReadonlyMap<string, Field>;
  readonly texts: ReadonlyMap<string, Text>;
  /** The names of the objects whose records have no owners. */
  readonly ownerless: ReadonlySet<string>;
  readonly objects: ReadonlyMap<string, Pick<Design, 'name' | 'label'>>;
  /** The words on the program's own buttons, by the id of the design that holds them. */
  readonly buttons: ReadonlyMap<string, Text>;
}

/** Runs a change. For an AI program it is one transaction, which is undone when it breaks the rule above. */
export async function guarded<T>(deps: Deps, ctx: RunContext, change: (ctx: RunContext) => Promise<T>): Promise<T> {
  if (ctx.user.through !== 'AI') return change(ctx);
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    const [before, openBefore, last] = [await stateOf(deps, tx), await deps.openTo?.(tx), await lastEvent(tx)];
    const result = await change(tx);
    const after = await stateOf(deps, tx);
    await refuseOtherLinks(deps, tx, before, after);
    refuseMoreOpen(before, after);
    for (const [name, { label, people }] of (openBefore && await deps.openTo?.(tx)) ?? []) {
      const could = openBefore?.get(name)?.people;
      if (could && [...people].some((id) => !could.has(id))) throw new Refusal(403, `Somebody of the team can't open records of the object "${label}" and could then, because it would belong to one of their apps. ${PERSON}`);
    }
    for (const [id, { label, parts }] of before.keepers) {
      if (after.keepers.get(id)?.parts !== parts) throw new Refusal(403, `The automation "${label}" keeps records from being deleted. ${PERSON}`);
    }
    for (const [id, now] of after.running) {
      const was = before.running.get(id);
      if (!was) throw new Refusal(403, `The automation "${now.label}" would then run by itself or as a part of another one, and it writes to records by itself or picks records to change or delete (${now.step.where}). ${PERSON}`);
      if (was.parts !== now.parts) throw new Refusal(403, `The running automation "${now.label}" would then run in another way, and it writes to records by itself or picks records to change or delete (${now.step.where}). ${PERSON}`);
    }
    refuseWhatTheyGoBy(before, after);
    refuseOtherButtons(before, after);
    await askForRecords(tx, before, after);
    await sayWhatGoesOut(tx, last);
    return result;
  });
}

async function stateOf(deps: Deps, ctx: RunContext): Promise<State> {
  const flows = await deps.platform.designs.listActive<FlowBody>(ctx, { kind: 'flow' });
  const byName = flowsByName(flows);
  const [running, keepers] = [new Map<string, Running>(), new Map<string, Flow>()];
  for (const flow of flows) {
    const { id, label, body } = flow;
    const step = await stepForThePerson(deps, ctx, body);
    const all = partsOf(flow, byName);
    const parts = asText(all);
    const { triggerType } = body.start ?? {};
    if (step) {
      const writes = all.some(({ body: b }) => changesOthers(b) || (triggerType === 'Scheduled' && [b.recordCreates, b.recordUpdates, b.actionCalls].some((steps) => steps?.length)));
      // By the API name the program knows when one that starts by itself ran last, and which of them a stored later path belongs to.
      running.set(id, { label, step, parts: parts + (triggerType ? flow.name : ''), changesAlone: Boolean(triggerType) && writes });
    }
    if (triggerType === 'RecordBeforeDelete' && all.some(({ body: b }) => b.customErrors?.length)) keepers.set(id, { label, parts });
  }
  return { running, keepers, ...await fieldsAndTexts(deps, ctx) };
}

async function fieldsAndTexts({ platform: { designs } }: Deps, ctx: RunContext): Promise<Omit<State, 'running' | 'keepers'>> {
  // Records go by the newest version of a field, and an earlier one can be the one in use.
  const versions = async (kind: 'field' | 'text'): Promise<ReadonlyMap<string, readonly [Design<JsonObject>, Design<JsonObject>]>> => {
    const inUse = new Map((await designs.listActive<JsonObject>(ctx, { kind })).map((design) => [design.id, design]));
    return new Map((await designs.list<JsonObject>(ctx, { kind })).map((newest) => [newest.id, [newest, inUse.get(newest.id) ?? newest]]));
  };
  const fields = new Map([...await versions('field')].map(([id, both]): [string, Field] => {
    const { name, label } = both[0];
    const [object = '', part = ''] = name.split('.');
    const [newest, inUse] = both.map(({ body }) => (body['referenceTo'] ? { type: body['type'] ?? null, to: body['referenceTo'], then: constraint({ object, name: part }, body) ?? null } : null));
    return [id, {
      name, label, isWorkedOut: isWorkedOut(both[0].body), goesBy: sorted(both.map(({ body }) => whatCounts(body))), link: [sorted(newest!), sorted(inUse!)],
      deletesAlong: newest?.then === 'Cascade', keeps: newest?.then === 'Restrict', access: [accessOf(both[0].body), accessOf(both[1].body)],
    }];
  }));
  const texts = new Map([...await versions('text')].map(([id, both]) => [id, { name: both[0].name, says: sorted(both.map(({ body }) => body)) }]));
  const all = await designs.list<JsonObject>(ctx, { kind: 'object' });
  const ownerless = new Set(all.filter(({ body }) => body['hasOwner'] === false).map(({ name }) => name));
  const actions = [...await designs.list(ctx, { kind: 'quickAction' }), ...await designs.listActive(ctx, { kind: 'quickAction' })].filter(({ name }) => OF_THE_PROGRAM.has(name));
  const buttons = new Map([...[...texts].filter(([, { name }]) => isOnButton(name)), ...grouped(actions)]);
  return { fields, texts, ownerless, objects: new Map(all.map(({ id, name, label }) => [id, { name, label }])), buttons };
}

/** The buttons of the program that have their name from an action. */
const OF_THE_PROGRAM: ReadonlySet<string> = new Set(GLOBAL_ACTIONS.flatMap(({ design }) => design ?? []));
const isOnButton = (name: string): boolean => programText(name)?.isOnButton === true;
/** The label in the newest version and in the one in use. */
const grouped = (actions: readonly Design[]): ReadonlyMap<string, Text> => {
  const all = new Map<string, Text>();
  for (const { id, name, label } of actions) all.set(id, { name, says: sorted([all.get(id)?.says ?? null, label]) });
  return all;
};

/** A person presses "Delete" because it says so. What an AI program made has whatever name it likes; the program's own buttons keep theirs. */
function refuseOtherButtons({ buttons: before }: State, { buttons: after }: State): void {
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const [was, now] = [before.get(id), after.get(id)];
    if (was?.says === now?.says && was?.name === now?.name) continue;
    throw new Refusal(403, `"${(now ?? was)!.name}" holds the words on a button of the program itself. An AI program leaves these as they are, and names only what it or the person made. ${PERSON}`);
  }
}

interface Going { readonly name: string; readonly label: string; readonly records: number }

/**
 * An object goes to the recycle bin with its records and a field with its values, and from every page at once. When there are some, the
 * person says yes first.
 */
async function askForRecords(ctx: RunContext, before: State, after: State): Promise<void> {
  const goneObjects = [...before.objects].filter(([id]) => !after.objects.has(id));
  const records = await recordsGoing(ctx, before, after, goneObjects.map(([id]) => id));
  const values = await valuesGoing(ctx, before, after);
  if (records.length + values.length === 0) return;
  // An object without records of its own stands there as well: records of others can go because of it.
  const objects = records.length > 0 ? goneObjects : [];
  const named = [...objects.map(([, one]) => ['object', one] as const), ...values.map((one) => ['field', one] as const)].map(([kind, { name, label }]) => `the ${kind} "${inQuestion(label)}" (${name})`);
  const some = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'record' : 'records'}`;
  const lines = [
    ...records.map(({ name, label, records: n }) => `${some(n)} of "${inQuestion(label)}" (${name})`),
    ...values.map(({ name, records: n }) => `${n === 1 ? 'the value' : 'the values'} of ${name} in ${some(n)}`),
  ];
  mustAgree(ctx, {
    what: ['delete', objects.map(([id]) => id), records.map(({ name, records: n }) => [name, n]), values.map(({ name, records: n }) => [name, n])],
    text: ['Your AI wants to delete', ...named, 'and with it', ...lines, 'All of it goes to the recycle bin of the App Builder and can be brought back from there.'].join('\n'),
  }, `This deletes ${named.join(' and ')} and with it ${lines.join(', ')}.`);
}

/** The fields that went from an object that is still there. */
async function valuesGoing(ctx: RunContext, before: State, after: State): Promise<readonly Going[]> {
  const stay = new Set([...after.objects.values()].map(({ name }) => name.toLowerCase()));
  const going: Going[] = [];
  for (const [id, { name, label }] of before.fields) {
    const object = name.split('.')[0]!;
    if (after.fields.has(id) || !stay.has(object.toLowerCase())) continue;
    const records = await valuesInBin(ctx, object, id);
    if (records > 0) going.push({ name, label, records });
  }
  return going;
}

async function recordsGoing(ctx: RunContext, before: State, after: State, gone: readonly string[]): Promise<readonly Going[]> {
  const going: Going[] = [];
  if (gone.length === 0) return going;
  // Records of other objects go along too, when they can't be without one of these.
  for (const [id, { name, label }] of before.objects) {
    const { rows } = await ctx.db.query<{ n: number }>(
      `SELECT count(*) AS n FROM ${quoted(tableName(name))} WHERE _deletion_id = ANY($1::text[]) OR ($2 AND NOT isdeleted)`, [gone, !after.objects.has(id)]);
    if (Number(rows[0]!.n) > 0) going.push({ name, label, records: Number(rows[0]!.n) });
  }
  return going;
}

const lastEvent = async ({ db }: RunContext): Promise<number> => Number((await db.query<{ id: string | number | null }>('SELECT max(id) AS id FROM crm_design_events')).rows[0]!.id ?? 0);

/** The person reads in the history what an AI program did. Where a click takes values of their records out of the program, it says so there. */
async function sayWhatGoesOut({ db, now }: RunContext, last: number): Promise<void> {
  const { rows } = await db.query<{ id: string | number; design: string; version: number; body: JsonObject }>(
    `SELECT e.id, e.design_id AS design, e.version, v.body FROM crm_design_events e JOIN crm_design_versions v ON v.design_id = e.design_id AND v.version = e.version
      WHERE e.id > $1 AND e.through = 'AI' AND e.at = $2::timestamptz AND e.action NOT IN ('deleted', 'erased', 'deactivated')`, [last, now.toISOString()]);
  for (const { id, design, version, body } of rows) {
    const said = takesOut(body);
    if (said === null) continue;
    // One change can be looked at twice, as a part of a larger one.
    const add = "summary = summary || CASE WHEN summary ~ '[.!?]$' OR summary = '' THEN ' ' ELSE '. ' END || $1::text WHERE position($1::text in summary) = 0";
    await db.query(`UPDATE crm_design_events SET ${add} AND id = $2`, [said, id]);
    await db.query(`UPDATE crm_design_versions SET ${add} AND design_id = $2 AND version = $3`, [said, design, version]);
  }
}

const flowsByName = (flows: readonly Design<FlowBody>[]): ReadonlyMap<string, Design<FlowBody>> => new Map(flows.map((flow) => [flow.name.toLowerCase(), flow]));

/** An automation and all that it calls, in the versions in use. */
function partsOf(first: Design<FlowBody>, byName: ReadonlyMap<string, Design<FlowBody>>): readonly Design<FlowBody>[] {
  const all = new Set([first]);
  for (const { body } of all) {
    for (const { flowName } of body.subflows ?? []) {
      const called = byName.get(flowName.toLowerCase());
      if (called) all.add(called);
    }
  }
  return [...all];
}
/** Their place in the order and their own names and descriptions change nothing in what they do. */
const asText = (parts: readonly Design<FlowBody>[]): string => sorted(parts.map(({ id, body }): Json => {
  const { triggerOrder: _order, label: _label, description: _description, ...rest } = body as unknown as JsonObject;
  return [id, rest];
}));

const WORDS: ReadonlySet<string> = new Set(['label', 'description', 'inlineHelpText']);
const isWorkedOut = (body: JsonObject): boolean => Boolean(body['formula'] || body['summaryOperation'] || body['summaryForeignKey']);
/** Of a field that is worked out, everything but its words can change the result: also how blanks count, and the decimals. */
const whatCounts = (body: JsonObject): Json => (isWorkedOut(body) ? Object.fromEntries(Object.entries(body).filter(([key]) => !WORDS.has(key))) : { type: body['type'] ?? null });

/** A lookup is the AI program's own to add or take away only when nobody else ever changed it or its object, and nothing of the person's uses the object. */
async function refuseOtherLinks({ platform: { designs } }: Deps, ctx: RunContext, before: State, after: State): Promise<void> {
  const added: string[] = [];
  for (const [id, { link: [newest, inUse], deletesAlong, keeps, name }] of before.fields) {
    const now = after.fields.get(id);
    if (!now ? deletesAlong || keeps : now.link[0] !== newest || (now.link[1] !== inUse && now.link[1] !== newest)) {
      if (now || !await isOwn(id, name)) throw new Refusal(403, `The lookup "${name}" decides what is deleted together with a record or keeps it. An AI program changes neither its kind, nor its object, nor what happens when a record is deleted, and doesn't take it away. ${PERSON}`);
    }
  }
  for (const [id, { deletesAlong }] of after.fields) if (deletesAlong && !before.fields.has(id)) added.push(id);
  for (const id of added) {
    if (!await isOwn(id, after.fields.get(id)!.name)) throw new Refusal(403, `With this lookup, records that are there already could be deleted together with the one they look up to. An AI program makes one like that only on an object that it made itself and that you haven't changed or used. The person makes it ${SAID.personDoes}`);
  }

  async function isOwn(field: string, name: string): Promise<boolean> {
    const object = name.split('.')[0]!;
    const { rows } = await ctx.db.query<{ id: string }>(
      `SELECT d.id FROM crm_designs d WHERE d.id = $1 OR d.id = (SELECT o.id FROM crm_designs o WHERE o.kind = 'object' AND lower(o.name) = lower($2) ORDER BY o.deleted_at DESC NULLS FIRST LIMIT 1)`, [field, object]);
    const own = await madeByAi(ctx);
    return rows.length === 2 && rows.every((r) => own.has(r.id)) && (await designs.whereUsed(ctx, { kind: 'object', name: object })).every((use) => own.has(use.id));
  }
}

/** Nothing in it and no such entry are the same. */
function accessOf({ access }: JsonObject): string | null {
  return typeof access === 'object' && access !== null && Object.keys(access).length > 0 ? sorted(access) : null;
}

/** What a role may see is the person's to say, also of what the AI program made itself. */
function refuseMoreOpen(before: State, after: State): void {
  for (const [id, { name, access: [newest, inUse] }] of before.fields) {
    const now = after.fields.get(id)?.access ?? [null, null];
    if (now[0] !== newest || (now[1] !== inUse && now[1] !== newest)) throw new Refusal(403, `The field "${name}" says who may see or change it, and an AI program leaves that as it is. ${PERSON}`);
  }
  for (const name of after.ownerless) if (!before.ownerless.has(name)) throw new Refusal(403, `The records of the object "${name}" would have no owners, so everybody of a team could see them. ${PERSON}`);
}

/** What an AI program made and nobody else ever saved, switched on or changed in any other way: the whole history says so, not the last change. */
async function madeByAi({ db }: RunContext): Promise<ReadonlySet<string>> {
  const { rows } = await db.query<{ id: string }>("SELECT design_id AS id FROM crm_design_events GROUP BY design_id HAVING bool_and(through IS NOT DISTINCT FROM 'AI') AND bool_or(action = 'created')");
  return new Set(rows.map((r) => r.id));
}

/**
 * The name alone decides, without its object: where a value comes from can't always be told, and a formula can stand in another one.
 * A new field that isn't worked out has no say in anything yet.
 */
function refuseWhatTheyGoBy(before: State, after: State): void {
  const flows = [...[...after.running.values()].filter((flow) => flow.changesAlone), ...after.keepers.values()];
  if (flows.length === 0) return;
  const last = (name: string): string => name.split('.').at(-1)!;
  const fields = [...after.fields].filter(([id, { goesBy, isWorkedOut: worked }]) => (before.fields.has(id) ? before.fields.get(id)!.goesBy !== goesBy : worked)).map(([, field]) => last(field.name));
  const texts = [...after.texts].filter(([id, { says }]) => before.texts.get(id)?.says !== says).map(([, { name }]) => name);
  for (const [what, names] of [['field', new Set(fields)], ['text', new Set(texts)]] as const) {
    for (const name of names) {
      const named = new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`, 'i');
      const flow = flows.find(({ parts }) => named.test(parts));
      if (flow) throw new Refusal(403, `The running automation "${flow.label}" ${'step' in flow ? 'changes records by itself' : 'keeps records from being deleted'}, and it goes by this ${what}. ${PERSON}`);
      for (const field of after.fields.values()) if (field.isWorkedOut && named.test(field.goesBy)) names.add(last(field.name));
    }
  }
}

/** What runs: the automation in this version, and those that it calls in the versions in use. */
export async function versionsOf({ platform: { designs } }: Deps, ctx: RunContext, flow: Design<FlowBody>, version: number): Promise<Json> {
  const [, ...called] = partsOf(flow, flowsByName(await designs.listActive<FlowBody>(ctx, { kind: 'flow' })));
  return [version, ...called.map(({ id, activeVersion }): Json => [id, activeVersion])];
}

/** As text, the same for the same content: the order of the keys and an empty one say nothing. */
const sorted = (value: Json): string => JSON.stringify(value, (_, inside: Json) =>
  (typeof inside === 'object' && inside !== null && !Array.isArray(inside) ? Object.fromEntries(Object.entries(inside).filter(([, v]) => v !== null && v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : inside));
