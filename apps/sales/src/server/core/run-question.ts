import { createHash, randomInt } from 'node:crypto';
import type { Design, Json, JsonObject, Platform, RunContext } from '@sales-suite/platform';
import { isObject, versionsOf } from '@sales-suite/app-builder';
import type { StartPlace, WaitingRun } from '@sales-suite/platform/api';
import type { AutomationEngine, Click, FlowBody, Permission, Touched, Written } from '@sales-suite/platform/automation';
import { fieldForPerson, inQuestion } from '@sales-suite/platform/records';
import { flowInAddress, holdDesigns } from '@sales-suite/platform/design-store';
import { allItems, readPage, textOf } from '@sales-suite/platform/page-engine';
import { rightsOn } from '../team/rights.js';
import { ALLOWED, keepSetting, ownSettings, RUNS_ALONE } from './own-settings.js';

/**
 * An automation deletes and changes records, and an AI program may arrange nearly everything that leads there. Nobody can list all
 * the ways, so what an automation really does is looked at, right before it stays:
 * - What a person starts is done and then held against a yes that names exactly these records. Without one, everything is undone and
 *   the person is asked. When it only changes records, a yes counts for the next times as well.
 * - What runs with nobody watching stops before it deletes, until the person has said yes to this automation. Switching it on is a yes.
 * A yes that counts for later ends with the next change of any kind that an AI program makes to this program, whoever's it is. As long
 * as none ever made one, nobody is asked. In a team a yes at the screen is that of one person, and a question names only what this
 * person can open.
 */
export function askFirst(platformNow: () => Platform, sees: Sees): Permission {
  return {
    async mayDelete(ctx, flow) {
      // An AI program could otherwise change a formula after this look and before the deletion.
      if (!await holdDesigns(ctx)) return false;
      const last = await lastOfAi(ctx);
      return last === null || await yesFor(ctx, flow) >= last;
    },
    async mayStay(ctx, click, confirmed) {
      const last = await lastOfAi(ctx);
      if (last === null) return true;
      const key = await keyOf(platformNow(), ctx, click);
      const asked = confirmed === null ? undefined : questions.get(confirmed);
      if (asked && asked.user === ctx.user.id && asked.does === doneBy(click) && asked.at >= last) {
        // One yes is for one run: what is sent twice at the same moment finds nothing here the second time.
        questions.delete(confirmed!);
        if (key !== null && click.deleted.length === 0) await keepYes(ctx, click.flow, key, asked.at);
        return true;
      }
      return key !== null && click.deleted.length === 0 && Number((await yesesOf(ctx, click.flow))[key] ?? -1) >= last;
    },
    async question(ctx, click) {
      const text = await wordsOf(platformNow(), sees, ctx, click);
      return { text, confirmed: remember({ user: ctx.user.id, does: doneBy(click), at: await newest(ctx) }) };
    },
  };
}

/** Whether the person can open records of this object at all. */
type Sees = (ctx: RunContext, object: string) => Promise<boolean>;

/** The questions that wait for an answer. After a restart they are asked again. */
interface Asked { readonly user: string; /** Which automation, and every record. */ readonly does: string; /** The newest entry of the history when it was asked. */ readonly at: number }
const MOST_ASKED = 200;
const questions = new Map<number, Asked>();
function remember(asked: Asked): number {
  // What waits is asked for every minute: the same question keeps its number.
  for (const [number, { user, does, at }] of questions) if (user === asked.user && does === asked.does && at === asked.at) return number;
  const confirmed = randomInt(1, 2 ** 47);
  questions.set(confirmed, asked);
  // Each person's own: what one of a team starts again and again pushes out nobody else's.
  const own = [...questions].filter(([, { user }]) => user === asked.user);
  if (own.length > MOST_ASKED) questions.delete(own[0]![0]);
  return confirmed;
}
const hashed = (what: Json): string => createHash('sha256').update(JSON.stringify(what)).digest('base64url');
const doneBy = ({ flow, version, deleted, changed, made }: Click): string => hashed([flow, version, deleted.map((r) => r.id), changed.map((r) => [r.id, ...r.fields]), made.map((m) => [m.object, m.count])]);

const max = async (ctx: RunContext, where: string, values: readonly string[] = []): Promise<number | null> =>
  (await ctx.db.query<{ id: number | null }>(`SELECT max(id)::int AS id FROM crm_design_events ${where}`, [...values])).rows[0]!.id;
/** The last change that an AI program made to anything here. */
const lastOfAi = (ctx: RunContext): Promise<number | null> => max(ctx, "WHERE through = 'AI'");
const newest = async (ctx: RunContext): Promise<number> => await max(ctx, '') ?? 0;

const alone = (flow: string): string => `${RUNS_ALONE}${flow}`;
/** The last time that a person said yes to this automation running by itself, or switched it on. In a team: an admin, or somebody who builds. */
async function yesFor(ctx: RunContext, flow: string): Promise<number> {
  const { rows } = await ctx.db.query<{ value: Json }>('SELECT value FROM crm_own_settings WHERE key = $1', [alone(flow)]);
  const on = await max(ctx, "WHERE design_id = $1 AND action = 'activated' AND through IS DISTINCT FROM 'AI'", [flow]);
  return Math.max(on ?? 0, ...rows.map(({ value }) => Number(value)));
}

const MOST_KEPT = 100;
const settingOf = (flowId: string): string => `${ALLOWED}${flowId}`;
async function yesesOf(ctx: RunContext, flowId: string): Promise<JsonObject> {
  const kept = (await ownSettings(ctx))[settingOf(flowId)];
  return isObject(kept) ? kept as JsonObject : {};
}
async function keepYes(ctx: RunContext, flowId: string, key: string, at: number): Promise<void> {
  const { [key]: _, ...others } = await yesesOf(ctx, flowId);
  await keepSetting(ctx, settingOf(flowId), Object.fromEntries([...Object.entries(others).slice(1 - MOST_KEPT), [key, at]]));
}

/** What a page or a button said about the start. */
export interface Start { readonly place: StartPlace | null; readonly recordId: string | null; readonly inputs: JsonObject }
const startOf = ({ about }: Click): Start | null => (isObject(about) ? about as unknown as Start : null);

/** A yes to changes counts for the automation in the version that ran, from this place and with these inputs. Null where nobody knows the place: then it is asked each time. */
async function keyOf(platform: Platform, ctx: RunContext, click: Click): Promise<string | null> {
  const [start, flow] = [startOf(click), await flowOf(platform, ctx, click.flow)];
  const place = start && flow && await placeOf(platform, ctx, flow.name, start.place);
  return place ? hashed([await versionsOf({ platform }, ctx, flow, click.version), place.key, inputsOf(start, place)]).slice(0, 22) : null;
}
const flowOf = async ({ designs }: Platform, ctx: RunContext, id: string): Promise<Design<FlowBody> | null> => (await designs.list<FlowBody>(ctx, { kind: 'flow' })).find((design) => design.id === id) ?? null;

interface Place { readonly key: Json; readonly words: string; /** The record that is open there. */ readonly open: string | null }
/** The design in use that the page names, if it does start this automation. */
async function placeOf({ designs }: Platform, ctx: RunContext, flow: string, given: StartPlace | null): Promise<Place | null> {
  if (given === null) return null;
  const { kind, name, part = null, page = null, record: open = null } = given;
  const design: Design<JsonObject> | null = await designs.getActive<JsonObject>(ctx, { kind, name });
  if (!design) return null;
  const starts = (started: unknown): boolean => typeof started === 'string' && started.toLowerCase() === flow.toLowerCase();
  const { id, body } = design;
  const words = `${KINDS[kind]} ${quoted(design.label)}`;
  // A part of a page can show it under other words, so a yes to it alone is none to that.
  const shown = { key: [id, page, part], words: page === null ? words : `${words} on a page`, open };
  if (kind === 'button') return starts(flowInAddress(String(body['url'] ?? ''))) ? shown : null;
  if (kind === 'quickAction') return body['type'] === 'Flow' && starts(body['flowDefinition']) ? shown : null;
  const shows = allItems(readPage(body)).some(({ component }) => component?.componentName === 'flowruntime:interview' && component.identifier === part && starts(textOf(component, 'flowName')));
  return shows ? { key: [id, part], words, open } : null;
}
const KINDS: Readonly<Record<StartPlace['kind'], string>> = { button: 'the button', quickAction: 'the quick action', page: 'the page' };

/** The record and the inputs in one order. The record that is open may be another one each time. */
function inputsOf({ inputs, recordId }: Start, { open }: Place): Json {
  const known = (value: Json): Json => (value !== null && value === open ? { theOpenRecord: true } : value);
  return [known(recordId), ...Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => [name, known(value)])];
}

/** Names and values can come from an AI program. */
const plain = inQuestion;
const quoted = (text: string): string => `"${plain(text)}"`;
const why = ({ user }: RunContext): string => `${user.role === 'owner' ? 'Your AI' : 'An AI program'} has changed something in this program, so you are asked first.`;

/** What was done and is undone again. The names stand on lines of their own. */
async function wordsOf(platform: Platform, sees: Sees, ctx: RunContext, click: Click): Promise<string> {
  const [start, flow] = [startOf(click), await flowOf(platform, ctx, click.flow)];
  const place = start && flow && await placeOf(platform, ctx, flow.name, start.place);
  const { deleted, changed: written, made } = click;
  const changed = written.filter((r) => !deleted.some((d) => d.id === r.id));
  const open = place?.open ?? null;
  const known = open !== null && await opens(platform, ctx, open);
  const [goes, changes, comes] = [await listed(platform, ctx, deleted), [...await listed(platform, ctx, changed), ...await fieldsOf(platform, sees, ctx, changed)], await madeOf(platform, sees, ctx, made)];
  return [
    ...(goes.length > 0 ? ['This deletes', ...goes] : []),
    ...(changes.length > 0 ? [goes.length > 0 ? 'and changes' : 'This changes', ...changes] : []),
    ...(comes.length > 0 ? ['and makes', ...comes] : []),
    ...(known && ![...deleted, ...changed].some((r) => r.id === open) ? ['The record that is open is not among them.'] : []),
    `Automation: ${quoted(flow?.label ?? '')}`,
    `Started by ${place?.words ?? (click.about === 'builder' ? 'you in the App Builder' : 'something that is no button or page of this program')}`,
    `${why(ctx)} Run it now?`,
  ].join('\n');
}

function grouped<T>(all: readonly T[], by: (one: T) => string): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const one of all) groups.set(by(one), [...groups.get(by(one)) ?? [], one]);
  return groups;
}

const MOST_NAMED = 25;
/** Whether the person can open a record that is named by its id alone. Of one that they can't open, nothing is said. */
async function opens({ records }: Platform, ctx: RunContext, id: string): Promise<boolean> {
  if (rightsOn(ctx.user).all) return true;
  const object = (await records.objects(ctx)).find(({ keyPrefix }) => id.startsWith(keyPrefix));
  return object !== undefined && await records.get(ctx, object.name, id) !== null;
}

/**
 * `2 Leads: "Avery Stone", "Casey Lane"`, a line for each object. `more`: how many there are besides these. What the person can't open is
 * only counted, all objects together.
 */
async function listed(platform: Platform, ctx: RunContext, records: readonly Touched[], more = 0): Promise<readonly string[]> {
  const objects = await platform.records.objects(ctx);
  const byObject = grouped(records, (r) => r.object);
  let closed = 0;
  const lines = await Promise.all([...byObject].map(async ([object, all]) => {
    const open = rightsOn(ctx.user).all ? all.length : await platform.records.count(ctx, { object, fields: [], filters: [{ field: 'Id', operator: 'in', value: all.map((r) => r.id) }] });
    closed += all.length - open;
    if (open === 0) return [];
    const count = open + (byObject.size === 1 ? more : 0);
    const nameField = objects.find((o) => o.name === object)?.nameField;
    const found = nameField ? (await platform.records.query(ctx, { object, fields: [nameField], filters: [{ field: 'Id', operator: 'in', value: (open < all.length ? all : all.slice(0, MOST_NAMED)).map((r) => r.id) }], limit: MOST_NAMED })).records : [];
    const names = found.map((r) => quoted(String(r.values[nameField!] ?? '') || '(no name)')).sort();
    const rest = count - names.length;
    return [`${count} ${await recordsOf(platform, ctx, object, count === 1)}${names.length > 0 ? `: ${names.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}` : ''}`];
  }));
  return [...lines.flat(), ...(closed > 0 ? [`${closed} ${closed === 1 ? 'record' : 'records'} that you can't open`] : [])];
}

/** `Fields of Leads that it writes: "Rating", "Status"`, a line for each object. A field that is closed to the person is only counted. */
async function fieldsOf(platform: Platform, sees: Sees, ctx: RunContext, changed: readonly Written[]): Promise<readonly string[]> {
  const lines = await Promise.all([...grouped(changed, (r) => r.object)].map(async ([object, all]) => {
    const names = new Set(all.flatMap((r) => r.fields).map((name) => name.toLowerCase()).filter((name) => name !== 'id'));
    if (names.size === 0 || !await sees(ctx, object)) return [];
    const { fields } = await platform.records.describe(object);
    const labels = fields.filter((f) => names.has(f.name.toLowerCase()) && fieldForPerson(ctx, f)).map((f) => quoted(f.label));
    const closed = names.size - labels.length;
    const said = [...labels.sort(), ...(closed > 0 ? [`${closed} that you can't see`] : [])];
    return [`Fields of ${await recordsOf(platform, ctx, object, false)} that it writes: ${said.join(', ')}`];
  }));
  return lines.flat();
}

/** `2 new Tasks`, a line for each object. They are undone when the person is asked, so they have no names yet. */
async function madeOf(platform: Platform, sees: Sees, ctx: RunContext, made: Click['made']): Promise<readonly string[]> {
  let closed = 0;
  const lines = await Promise.all(made.map(async ({ object, count }) => {
    if (await sees(ctx, object)) return [`${count} new ${await recordsOf(platform, ctx, object, count === 1)}`];
    closed += count;
    return [];
  }));
  return [...lines.flat(), ...(closed > 0 ? [`${closed} new ${closed === 1 ? 'record' : 'records'} that you can't open`] : [])];
}

/** The label of an object, for many of its records or for one. Its own name stands beside it when the label is another word, and always when an AI program had a hand in the object. */
async function recordsOf({ designs }: Platform, ctx: RunContext, object: string, one: boolean): Promise<string> {
  const found = await designs.getActive<{ readonly pluralLabel?: string }>(ctx, { kind: 'object', name: object });
  const name = found?.name ?? object;
  const label = String((one ? null : found?.body.pluralLabel) || found?.label || name);
  const letters = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const said = letters(name.replace(/__c$/i, ''));
  if (![said, `${said}s`, `${said}es`, said.replace(/y$/, 'ies')].includes(letters(label))) return `${quoted(label)} (${plain(name, 40)})`;
  const { rows } = found ? await ctx.db.query("SELECT 1 FROM crm_design_events WHERE design_id = $1 AND through = 'AI' LIMIT 1", [found.id]) : { rows: [] };
  return rows.length > 0 ? `${plain(label, 40)} (${plain(name, 40)})` : plain(label, 40);
}

type Engines = { readonly platform: Platform; readonly automation: AutomationEngine };

/** The automations that stopped before a deletion, each with its question. */
export async function waitingRuns({ platform, automation }: Engines, ctx: RunContext): Promise<readonly WaitingRun[]> {
  const byFlow = grouped(await automation.heldRuns(ctx), (run) => run.frames[0]!.design!);
  const waiting: WaitingRun[] = [];
  for (const [id, runs] of byFlow) {
    const flow = await flowOf(platform, ctx, id);
    // A deleted automation doesn't go on.
    if (!flow) { await automation.release(ctx, id, false); continue; }
    const going = [...new Map(runs.flatMap((run) => run.resume?.going ?? []).map((r) => [r.id, r])).values()];
    const total = runs.reduce((sum, run) => sum + (run.resume?.total ?? 0), 0);
    const text = [
      `The automation ${quoted(flow.label)} has stopped before it deletes`, ...await listed(platform, ctx, going, Math.max(0, total - going.length)),
      `${why(ctx)} Let it go on, now and from here on?`,
    ].join('\n');
    waiting.push({ id, text, confirmed: remember({ user: ctx.user.id, does: hashed([id, runs.map((run) => run.id)]), at: await newest(ctx) }) });
  }
  return waiting;
}

/** The person's answer. A yes that came too late, because an AI program changed something or more runs wait by now, does nothing: they are asked again. */
export async function answerWaiting({ automation }: Engines, ctx: RunContext, { id, confirmed, goOn }: { readonly id: string; readonly confirmed: number; readonly goOn: boolean }): Promise<boolean> {
  if (goOn) {
    const asked = questions.get(confirmed);
    const runs = (await automation.heldRuns(ctx)).filter((run) => run.frames[0]!.design === id);
    if (!asked || asked.user !== ctx.user.id || asked.does !== hashed([id, runs.map((run) => run.id)]) || asked.at < (await lastOfAi(ctx) ?? 0)) return false;
    questions.delete(confirmed);
    await keepSetting(ctx, alone(id), asked.at);
  }
  await automation.release(ctx, id, goOn);
  return true;
}
