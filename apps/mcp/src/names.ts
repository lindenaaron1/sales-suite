import { getDesign, listDesigns, type DesignView } from './links.js';
import type { Kind } from './formats/index.js';
import { PlainError, seg, type Json, type JsonObject, type Program } from './program.js';

export interface FieldView {
  readonly name: string;
  readonly label: string;
  readonly type: string;
  readonly custom: boolean;
  readonly system?: boolean;
  readonly required?: boolean;
  readonly createable?: boolean;
  readonly updateable?: boolean;
  readonly relationshipName: string | null;
  readonly referenceTo?: readonly string[];
  readonly picklist?: readonly { readonly value: string; readonly label: string; readonly active?: boolean; readonly default?: boolean }[];
  readonly helpText?: string | null;
  readonly length?: number;
  readonly scale?: number;
  readonly unique?: boolean;
  readonly formula?: string | null;
}
export interface ObjectView {
  readonly name: string;
  readonly label: string;
  readonly labelPlural: string;
  readonly nameField: string;
  readonly fields: readonly FieldView[];
}
export const describe = (program: Program, object: string): Promise<ObjectView> => program.call<ObjectView>('GET', `/objects/${seg(object)}/describe`).catch((e: unknown) => {
  throw e instanceof PlainError && e.status === 404 ? new PlainError(`The object "${object}" is not there. describe_object without an object lists the ones that are.`, 404) : e;
});

/** Lists of the layouts that are no lookup of another object. */
const OF_THE_PROGRAM = /^Related(?:\w+List|EventAttendee\w+)$/;

const objects = (value: Json | undefined): readonly JsonObject[] => (Array.isArray(value) ? value.filter((v): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)) : []);
const inside = (value: Json | undefined): JsonObject => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as JsonObject : {});
const words = (value: Json | undefined): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : typeof value === 'string' && value !== '' ? [value] : []);

const plain = (name: string): string => name.replace(/__[cr]$/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
/** The name that was most likely meant. */
const meant = (wrong: string, there: readonly { readonly name: string; readonly label?: string }[]): string => {
  const found = there.find((t) => plain(t.name) === plain(wrong)) ?? there.find((t) => t.label && plain(t.label) === plain(wrong));
  return found ? ` Did you mean ${found.name}?` : '';
};

/**
 * Names in a design that lead nowhere. The program keeps such a design and shows a gap in its place,
 * which the person sees and an AI doesn't. So the AI is told before it saves.
 */
export async function lostNames(program: Program, kind: Kind, name: string, body: JsonObject): Promise<readonly string[]> {
  const problems: string[] = [];
  const known = new Map<string, Promise<ObjectView | null>>();
  const objectNamed = (object: string): Promise<ObjectView | null> => {
    const view = known.get(object) ?? describe(program, object).catch((e: unknown) => { if (e instanceof PlainError && e.status === 404) return null; throw e; });
    known.set(object, view);
    return view;
  };
  // A field that is hidden from this person is there all the same: a layout that came with the program may hold one.
  const isHidden = async (object: string, name: string): Promise<boolean> => await designOrNull(program, 'field', `${object}.${name}`) !== null;
  const field = async (object: string, path: string): Promise<void> => {
    const [first = '', ...rest] = path.split('.');
    const view = await objectNamed(object);
    if (!view) return void problems.push(`There is no object "${object}".`);
    if (rest.length === 0) {
      if (!view.fields.some((f) => f.name === first) && !await isHidden(object, first)) problems.push(`There is no field "${first}" on ${object}.${meant(first, view.fields)}`);
      return;
    }
    const lookup = view.fields.find((f) => f.relationshipName === first);
    if (!lookup) return void problems.push(`"${path}" leads nowhere: ${object} has no lookup "${first}". Take the "path" that describe_object gives for the lookup.`);
    const last = rest[0]!;
    const isThere = async (t: string): Promise<boolean> => (await objectNamed(t))?.fields.some((f) => f.name === last) === true || await isHidden(t, last);
    if (rest.length === 1 && !(await Promise.all((lookup.referenceTo ?? []).map(isThere))).includes(true)) problems.push(`There is no field "${rest[0]}" on ${(lookup.referenceTo ?? []).join(' or ')}, which "${path}" leads to.`);
  };
  const fields = async (object: string, paths: readonly string[]): Promise<void> => { for (const path of new Set(paths)) await field(object, path); };
  const designs = async (of: Kind, wanted: readonly string[], what: string, more = ''): Promise<void> => {
    if (wanted.length === 0) return;
    const there = await listDesigns(program, of);
    for (const w of wanted) if (!there.some((d) => d.name === w)) problems.push(`There is no ${what} "${w}".${meant(w, there)}${more}`);
  };
  const [object = ''] = name.split('.');

  switch (kind) {
    case 'listView':
      await fields(object, [...words(body['columns']), ...words(body['sortField'])]);
      break;
    case 'compactLayout':
      await fields(object, words(body['fields']));
      break;
    case 'searchLayout':
      await fields(object, [...words(body['searchFields']), ...words(inside(body['searchResults'])['fields']), ...words(inside(body['lookupDialog'])['fields'])]);
      break;
    case 'layout': {
      const items = objects(body['layoutSections']).flatMap((s) => objects(s['layoutColumns'])).flatMap((c) => objects(c['layoutItems']));
      await fields(object, items.flatMap((i) => words(i['field'])));
      for (const list of objects(body['relatedLists'])) {
        const [related = ''] = words(list['relatedList']);
        if (OF_THE_PROGRAM.test(related)) continue;
        const [child = '', lookup = ''] = related.split('.');
        await fields(child, [lookup, ...words(list['fields'])]);
      }
      break;
    }
    case 'quickAction': {
      const target = words(body['targetObject'])[0] ?? object;
      if (body['type'] === 'Flow') { await designs('flow', words(body['flowDefinition']), 'automation'); break; }
      const items = objects(inside(body['quickActionLayout'])['quickActionLayoutColumns']).flatMap((c) => objects(c['quickActionLayoutItems']));
      // Who comes to an event is kept beside it.
      await fields(target, [...items, ...objects(body['fieldOverrides'])].flatMap((i) => words(i['field'])).filter((f) => !(target === 'Event' && f === 'Attendees')));
      break;
    }
    case 'path': {
      const about = words(body['object'])[0] ?? object;
      const steps = objects(body['pathAssistantSteps']);
      await fields(about, [...words(body['picklistField']), ...steps.flatMap((s) => words(s['fieldNames']))]);
      const values = (await objectNamed(about))?.fields.find((f) => f.name === body['picklistField'])?.picklist?.map((v) => v.value);
      if (values) for (const step of steps.flatMap((s) => words(s['picklistValueName']))) if (!values.includes(step)) problems.push(`"${String(body['picklistField'])}" has no value "${step}". It has: ${values.join(', ')}.`);
      break;
    }
    case 'setting': {
      const about = words(body['object'])[0];
      const board = inside(body['kanban']);
      if (about) await fields(about, [...words(board['groupBy']), ...words(board['summarizeBy']), ...words(body['pickColumns']), ...words(body['columns']), ...objects(body['rules']).flatMap((r) => words(r['fields'])), ...objects(body['charts']).flatMap((c) => [...words(c['groupBy']), ...words(c['field'])])]);
      break;
    }
    case 'validationRule':
      await fields(object, words(body['errorDisplayField']));
      break;
    case 'object':
      await designs('compactLayout', words(body['compactLayoutAssignment']).map((n) => `${name}.${n}`), 'compactLayout', ' Save it first.');
      await designs('layout', words(body['layoutAssignment']).map((n) => `${name}.${n}`), 'layout');
      break;
    case 'app':
      await designs('tab', words(body['tabs']), 'tab');
      break;
    case 'tab':
      await designs('page', words(body['page']), 'page');
      await designs('object', words(body['object']), 'object');
      break;
    case 'pageAssignment':
      await designs('page', words(body['page']), 'page');
      await designs('app', words(body['app']), 'app');
      break;
    case 'listViewButtons':
      await designs('button', words(body['customButtons']).map((b) => (b.includes('.') ? b : `${object}.${b}`)), 'button');
      break;
  }
  return [...new Set(problems)];
}

/** Null when there is none. */
export const designOrNull = (program: Program, kind: Kind, name: string): Promise<DesignView | null> =>
  getDesign(program, kind, name).catch((e: unknown) => { if (e instanceof PlainError && e.status === 404) return null; throw e; });
