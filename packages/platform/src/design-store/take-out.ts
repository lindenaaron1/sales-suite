import type { DesignKind, Json, JsonObject } from '../contracts.js';
import { facetProperties } from '../page-engine/index.js';
import { withoutElements } from './take-out-flow.js';

/** Every mention left in a body, by its place. */
export type Count = (body: JsonObject) => Promise<readonly string[]>;
export type TakenOut = { readonly body: JsonObject; readonly why?: undefined } | { readonly body?: undefined; readonly why: string };

interface Lists {
  /** The lists whose items can be left out, and whether the last one can be. */
  readonly lists: Readonly<Record<string, 'may be empty' | 'keeps one'>>;
  /** What an item keeps to itself: a mention there says how the item works, not what it shows. */
  readonly apart?: readonly string[];
  /** Settings that can be left out by themselves, with what makes no sense without them. */
  readonly settings?: Readonly<Record<string, readonly string[]>>;
}

/** Leaving one of these out changes what is shown there, and nothing about how anything works. */
const SHOWN: Partial<Record<DesignKind, Lists>> = {
  layout: { lists: { layoutItems: 'may be empty', relatedLists: 'may be empty', fields: 'may be empty', customButtons: 'may be empty', excludeButtons: 'may be empty', platformActionListItems: 'may be empty', quickActionListItems: 'may be empty' }, settings: { sortField: ['sortOrder'] } },
  compactLayout: { lists: { fields: 'keeps one' } },
  searchLayout: { lists: { fields: 'keeps one', searchFields: 'keeps one' } },
  listViewButtons: { lists: { customButtons: 'may be empty' } },
  listView: { lists: { columns: 'keeps one' }, settings: { sortField: ['sortOrder'] } },
  report: { lists: { columns: 'keeps one' }, settings: { sortColumn: ['sortOrder'] } },
  app: { lists: { tabs: 'keeps one' } },
  path: { lists: { fieldNames: 'may be empty' } },
  quickAction: { lists: { quickActionLayoutItems: 'keeps one' } },
  page: { lists: { itemInstances: 'may be empty', valueListItems: 'keeps one' }, apart: ['visibilityRule'] },
  flow: { lists: { inputAssignments: 'keeps one' }, apart: ['value'] },
};

/** The settings of a page component that say what it is there for: without that, the component goes. */
const SHOWS: ReadonlySet<string> = new Set(['flowName', 'reportName', 'dashboardName', 'relatedListApiName', 'entityName', 'filterName']);
/** Lists in a component's settings that say which records it shows or what it hands over. */
const WORKS: ReadonlySet<string> = new Set(['adminFilters', 'flowArguments']);

const LEFT: Partial<Record<DesignKind, string>> = {
  field: 'This field is made with it. Change or delete the field itself.',
  validationRule: 'The rule needs it to decide. Change or delete the rule itself.',
  listView: 'The filters of the list need it to decide which records it shows. Change them by hand.',
  report: 'The filters, groups, chart or formulas of the report need it. Change them by hand.',
  dashboard: 'A widget needs it. Change or remove the widget in the dashboard.',
  page: 'It decides there when something is shown, or how a component works. Change it by hand.',
  flow: 'The automation would work differently, or not at all, without it. Change it by hand.',
};
/** Designs that are about an object as a whole. */
const ABOUT: Partial<Record<DesignKind, string>> = {
  report: 'The report is about it. Delete the report, or change its report type.',
  field: 'The field looks up to it or reads from it. Delete the field, or change it.',
};
const BY_HAND = 'It can only be changed by hand there.';

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const holdsOthers = (item: Json): boolean => {
  const component = isObject(item) ? item['componentInstance'] : undefined;
  return isObject(component) && facetProperties(String(component['componentName'])).length > 0;
};

/**
 * A body without what it shows of another design, or why that can't be left out here. `count` finds the mentions with the
 * rules of where-used, so nothing is left behind unseen; `hint` is a piece of text every mention holds.
 */
export async function takeOut(kind: DesignKind, body: JsonObject, count: Count, hint: string, target: { readonly kind: DesignKind }): Promise<TakenOut> {
  const rules = SHOWN[kind];
  const byHand = (target.kind === 'object' && ABOUT[kind]) || LEFT[kind] || BY_HAND;
  if (!rules) return { why: byHand };
  let only: string | null = null;

  /** The part of an item that says what it shows. */
  const subject = (value: Json): Json => {
    if (Array.isArray(value)) return value.map(subject);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).filter(([k]) => !rules.apart?.includes(k) && !(rules.settings && k in rules.settings)).map(([k, v]) => {
      if (k === 'componentInstanceProperties' && Array.isArray(v)) return [k, v.filter((p) => isObject(p) && SHOWS.has(String(p['name'])))];
      return [k, k in rules.lists && Array.isArray(v) ? [] : subject(v)];
    }));
  };
  const mentions = (value: Json): boolean => JSON.stringify(value).toLowerCase().includes(hint);

  /** `within` puts a changed part back in the whole body, because what a name means depends on what is around it. */
  const clean = async (value: Json, within: (part: Json) => JsonObject): Promise<Json> => {
    if (!mentions(value)) return value;
    if (Array.isArray(value)) {
      const items: Json[] = [...value];
      for (const [i, item] of value.entries()) items[i] = await clean(item, (part) => within(items.map((v, n) => (n === i ? part : v))));
      return items;
    }
    if (!isObject(value) || (kind === 'page' && WORKS.has(String(value['name'])))) return value;
    const next: Record<string, Json> = { ...value };
    const inside = (key: string) => (part: Json): JsonObject => within({ ...next, [key]: part });
    for (const [key, given] of Object.entries(value)) {
      if (!(key in next)) continue;
      const rule = rules.lists[key];
      if (rule === undefined || !Array.isArray(given)) {
        const drops = rules.settings?.[key];
        if (drops && typeof given === 'string' && mentions(given)) {
          const { [key]: _, ...without } = next;
          if ((await count(within(without))).length < (await count(within(next))).length) for (const k of [key, ...drops]) delete next[k];
        } else next[key] = await clean(given, inside(key));
        continue;
      }
      const kept: Json[] = [];
      const none = (await count(inside(key)([]))).length;
      for (const item of given) {
        if (mentions(item) && !holdsOthers(item) && (await count(inside(key)([subject(item)]))).length > none) continue;
        kept.push(await clean(item, (part) => inside(key)([part])));
      }
      if (rule === 'keeps one' && kept.length === 0 && given.length > 0) only = key;
      else next[key] = kept;
    }
    return next;
  };

  let next = await clean(body, (part) => part as JsonObject) as JsonObject;
  if (kind === 'flow' && target.kind !== 'field') next = await withoutElements(next, count);
  const left = await count(next);
  if (left.length === 0) return { body: next };
  return { why: only ? `It is the only one there${kind === 'flow' ? '' : ', and one has to stay'}. Add another one first.` : byHand };
}
