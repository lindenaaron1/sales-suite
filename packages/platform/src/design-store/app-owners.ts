import type { JsonObject, RunContext } from '../contracts.js';
import { bodiesOf, graphFrom, graphOf, keyOf, type Graph } from './app-parts.js';
import { tabsIn } from './object-bin.js';
import { mentionsOfObject } from './object-parts.js';
import { objectOf, referencesOf, walkTexts } from './references.js';
import type { StoredDesign } from './snapshots.js';
import type { AppOwners } from './types.js';
import type { TxContext, WriteDeps } from './write.js';

const lower = (text: string): string => text.toLowerCase();
const nameOf = (d: StoredDesign): string => lower(d.newest.name);

/**
 * Whose an object made in the Builder is. It belongs to the apps made there that have its tab, unless something outside
 * them needs it too: a tab in an app of the program, a lookup from an object that is open, or a layout or a page there
 * that lists its records. An object without a tab belongs with those of theirs that it looks up to.
 * One whose app was deleted while it stayed belongs to nobody until an app has its tab again.
 */
function ownersIn(graph: Graph, inside: ReadonlySet<string>, leftBy: ReadonlySet<string>): Map<string, readonly string[]> {
  const { every, objects, partsOf, tabsOf, isOwn, comesWithProgram } = graph;
  const apps = every.filter((d) => d.newest.kind === 'app').map((d) => ({ d, tabs: new Set(tabsIn((d.active ?? d.newest).body).map(lower)) }));
  const shownIn = (object: StoredDesign): StoredDesign[] => apps.filter(({ tabs }) => tabsOf(object).some((t) => tabs.has(t))).map(({ d }) => d);
  /** Of every object, what its own fields look up to, and the names of the related lists these make. */
  const lookups = new Map(objects.map((o) => {
    const fields = partsOf(o).filter(({ newest: { kind, name } }) => kind === 'field' && lower(name).endsWith('__c')).map((f) => f.newest.body);
    const targets = new Set(fields.flatMap((body) => [body['referenceTo'] ?? []].flat()).filter((t): t is string => typeof t === 'string').map(lower));
    return [nameOf(o), { targets, lists: new Set(fields.flatMap(({ relationshipName: r }) => (typeof r === 'string' ? [`${lower(r)}__r`] : []))) }] as const;
  }));

  const own = objects.filter(isOwn);
  const withTab = own.flatMap((o) => {
    const shown = shownIn(o);
    return (shown.length > 0 ? !shown.some(comesWithProgram) : leftBy.has(o.newest.id)) ? [[nameOf(o), shown.map((a) => a.newest.id)] as const] : [];
  });
  const withoutTab = own.filter((o) => shownIn(o).length === 0 && !leftBy.has(o.newest.id)).map(nameOf);

  const closedWithout = (open: ReadonlySet<string>): Map<string, readonly string[]> => {
    const closed = new Map<string, readonly string[]>(withTab.filter(([name]) => !open.has(name)));
    for (let size = -1; size !== closed.size;) {
      size = closed.size;
      for (const name of withoutTab) {
        const targets = [...lookups.get(name)!.targets].filter((t) => t !== name && closed.has(t));
        if (closed.has(name) || open.has(name) || targets.length === 0) continue;
        closed.set(name, [...new Set(targets.flatMap((t) => closed.get(t)!))]);
      }
    }
    return closed;
  };

  const lists = (body: JsonObject, object: string): boolean => {
    let found = mentionsOfObject(object, body).length > 0;
    walkTexts(body, (_key, value) => { found ||= lookups.get(object)!.lists.has(lower(value)); });
    return found;
  };
  const places = every.filter(({ newest: { kind, id } }) => (kind === 'layout' || kind === 'page') && !inside.has(id));
  const isNeeded = (object: string, closed: ReadonlyMap<string, unknown>): boolean =>
    [...lookups].some(([from, { targets }]) => from !== object && !closed.has(from) && targets.has(object))
    || places.some((d) => {
      const on = objectOf(d.newest.kind, d.newest.name, d.newest.body);
      return !(on && (lower(on) === object || closed.has(lower(on)))) && bodiesOf(d).some((body) => lists(body, object));
    });

  const open = new Set<string>();
  for (;;) {
    const closed = closedWithout(open);
    const needed = [...closed.keys()].filter((object) => isNeeded(object, closed));
    if (needed.length === 0) return closed;
    for (const object of needed) open.add(object);
  }
}

/** The objects a report, a dashboard, an automation, a page or its tab is about, in lower case. */
function aboutOf(graph: Graph, d: StoredDesign): readonly string[] {
  const { byKey, baseOf } = graph;
  const { kind, name, body } = d.newest;
  const mentioned = (wanted: 'object' | 'report' | 'page'): string[] => referencesOf(kind, name, body).filter((r) => r.kind === wanted).map((r) => r.path);
  const all = (): readonly (string | null)[] => {
    switch (kind) {
      case 'tab': return mentioned('page').flatMap((p) => { const page = byKey.get(keyOf('page', p)); return page ? aboutOf(graph, page) : []; });
      case 'report': return [baseOf(d)];
      case 'dashboard': return mentioned('report').map((r) => { const report = byKey.get(keyOf('report', r)); return report ? baseOf(report) : null; });
      case 'flow': {
        const start = (body['start'] as JsonObject | undefined)?.['object'];
        return typeof start === 'string' && start !== '' ? [start] : mentioned('object');
      }
      case 'page': { const on = objectOf(kind, name, body); return on ? [on] : mentioned('object'); }
      default: return [];
    }
  };
  return [...new Set(all().filter((o): o is string => o !== null).map(lower))];
}

/** What each app shows and what that needs in turn, also where another app has it too, and which objects are an app's alone. */
export async function appOwners(ctx: RunContext, deps: WriteDeps): Promise<AppOwners> {
  const graph = await graphOf(ctx as TxContext, deps);
  const { every, objects, tabsOf, comesWithProgram } = graph;
  const seen = every.filter((d) => d.newest.kind === 'app').map((app) => ({ app, inside: graphFrom(graph, app).reach(new Set()) }));
  const { rows: left } = await ctx.db.query<{ id: string }>("SELECT id FROM crm_designs WHERE kind = 'object' AND deleted_at IS NULL AND left_by IS NOT NULL");
  const apps = seen.map(({ app, inside }) => {
    const { id, name, label, body, activeVersion } = app.active ?? app.newest;
    const tabs = new Set(tabsIn(body).map(lower));
    return {
      id, name, label, body, isActive: activeVersion !== null, ofProgram: comesWithProgram(app),
      members: [...inside.values()].map(({ newest }) => ({ kind: newest.kind, name: newest.name })), shown: objects.filter((o) => tabsOf(o).some((t) => tabs.has(t))).map((d) => d.newest.name),
    };
  });
  const ofOwn = new Set(seen.filter(({ app }) => !comesWithProgram(app)).flatMap(({ inside }) => [...inside.keys()]));
  const owners = ownersIn(graph, ofOwn, new Set(left.map((r) => r.id)));
  return { apps, owners, about: new Map(every.map((d) => [keyOf(d.newest.kind, d.newest.name), aboutOf(graph, d)] as const).filter(([, about]) => about.length > 0)) };
}
