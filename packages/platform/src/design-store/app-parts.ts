import { DESIGN_KINDS, type DesignKind, type JsonObject } from '../contracts.js';
import { IN_FOLDERS, reachable, reaches } from './folder-access.js';
import { removalOf, tabsIn } from './object-bin.js';
import { isPartOf, kindRank } from './object-parts.js';
import { objectOf, referencesOf } from './references.js';
import { baseOfReport } from './report-objects.js';
import type { StoredDesign } from './snapshots.js';
import type { DesignUse } from './types.js';
import type { UseFinder } from './where-used.js';
import { levelIn, levelToChange, withoutHidden, type TxContext, type WriteDeps } from './write.js';

/** Something made for one app only. An object stands for everything that belongs to it. */
export interface Unit {
  readonly design: StoredDesign;
  /** For an object: its fields, layouts, lists and pages. */
  readonly parts: readonly StoredDesign[];
  readonly always: boolean;
  readonly usedBy: readonly string[];
}

export interface AppContents {
  readonly units: readonly Unit[];
  readonly kept: readonly { readonly design: StoredDesign; readonly uses: readonly DesignUse[] }[];
  readonly fixed: readonly StoredDesign[];
  /** The objects made in the Builder that have a tab in it. */
  readonly tabbed: readonly StoredDesign[];
}

/** What a design can only have been made for an app through: anything else is part of an object, or a setting of the program. */
const UNITS: ReadonlySet<DesignKind> = new Set(['object', 'globalValueSet', 'page', 'flow', 'reportType', 'reportFolder', 'report', 'dashboardFolder', 'dashboard', 'tab', 'quickAction', 'emailTemplate']);

const same = (a: unknown, b: string): boolean => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
export const bodiesOf = ({ newest, active }: StoredDesign): JsonObject[] => (active && active !== newest ? [newest.body, active.body] : [newest.body]);
export const keyOf = (kind: DesignKind, name: string): string => `${kind} ${name.toLowerCase()}`;

/** `work` once for each design. */
function once<T>(work: (d: StoredDesign) => T): (d: StoredDesign) => T {
  const known = new Map<string, T>();
  return (d) => {
    if (!known.has(d.newest.id)) known.set(d.newest.id, work(d));
    return known.get(d.newest.id)!;
  };
}

/** How the designs hang together. */
export async function graphOf(ctx: TxContext, deps: WriteDeps) {
  const every = (await Promise.all(DESIGN_KINDS.map((kind) => deps.snapshots.kind(ctx.db, kind)))).flatMap((kind) => [...kind.values()]);
  const byKey = new Map(every.map((d) => [keyOf(d.newest.kind, d.newest.name), d]));
  const { rows: made } = await ctx.db.query<{ id: string }>("SELECT DISTINCT design_id AS id FROM crm_design_events WHERE action = 'created' AND source = 'migration'");
  const program = new Set(made.map((r) => r.id));
  const objects = every.filter((d) => d.newest.kind === 'object');
  const partsOf = once((object): readonly StoredDesign[] => every.filter((d) => isPartOf(object.newest.name, d.newest)));
  const ownerOf = once((d): StoredDesign | null => (d.newest.kind === 'object' ? null : objects.find((o) => isPartOf(o.newest.name, d.newest)) ?? null));

  const comesWithProgram = (d: StoredDesign): boolean => program.has(d.newest.id) || d.newest.locked || d.lockedParts.length > 0;
  const isOwn = once((d) => !comesWithProgram(d) && (d.newest.kind !== 'object' || (d.newest.name.toLowerCase().endsWith('__c') && !partsOf(d).some(comesWithProgram))));
  const mayGo = new Map<string, boolean>();
  for (const d of every) {
    if (!UNITS.has(d.newest.kind) || !isOwn(d)) continue;
    const isOthers = d.newest.ownerId !== null && d.newest.ownerId !== ctx.user.id;
    mayGo.set(d.newest.id, !isOthers && (!IN_FOLDERS.includes(d.newest.kind) || reaches(await levelIn(ctx, deps, reachable(d)), levelToChange(d.newest.kind))));
  }

  /** The design itself, or the object it is part of. A page that somebody made for an object of the program is still a page of its own. */
  const unitOf = (d: StoredDesign): StoredDesign => {
    const owner = ownerOf(d);
    return owner && (isOwn(owner) || d.newest.kind !== 'page') ? owner : d;
  };
  const members = (d: StoredDesign): readonly StoredDesign[] => (d.newest.kind === 'object' ? [d, ...partsOf(d)] : [d]);
  const needs = once((d): readonly StoredDesign[] => members(d).flatMap((m) => bodiesOf(m).flatMap((body) => referencesOf(m.newest.kind, m.newest.name, body)))
    .flatMap(({ kind, path }) => (kind === 'field' ? [] : byKey.get(keyOf(kind, path)) ?? [])));
  const tabsOf = once((object): readonly string[] => partsOf(object).filter((d) => d.newest.kind === 'tab').map((d) => d.newest.name.toLowerCase()));
  const baseOf = (report: StoredDesign): string | null => baseOfReport(report.newest.body, (type) => byKey.get(keyOf('reportType', type))?.newest.body ?? null);
  return { every, byKey, objects, partsOf, unitOf, needs, tabsOf, baseOf, isOwn, comesWithProgram, mayGo };
}
export type Graph = Awaited<ReturnType<typeof graphOf>>;

/** The same, seen from one app. */
export function graphFrom({ every, byKey, partsOf, unitOf, needs, tabsOf, baseOf, mayGo }: Graph, app: StoredDesign) {
  const barName = app.newest.body['utilityBar'];
  const assignments = every.filter(({ newest: { kind, body } }) => kind === 'pageAssignment' && same(body['app'], app.newest.name));
  const alwaysIds = new Set(assignments.map((d) => d.newest.id));
  const bar = typeof barName === 'string' ? byKey.get(keyOf('page', barName)) : undefined;
  const others = every.filter((d) => d.newest.kind === 'app' && d.newest.id !== app.newest.id).map((d) => ({ d, tabs: new Set(bodiesOf(d).flatMap((body) => tabsIn(body).map((t) => t.toLowerCase()))) }));
  const showsTabOf = (object: StoredDesign): StoredDesign[] => others.filter(({ tabs }) => tabsOf(object).some((t) => tabs.has(t))).map(({ d }) => d);

  /** Whether something that nothing in the app mentions is there only for what is in it. */
  const isAbout = (d: StoredDesign, inside: ReadonlyMap<string, StoredDesign>): boolean => {
    const { kind, name, body } = d.newest;
    const has = (wantedKind: DesignKind, wanted: unknown): boolean => typeof wanted === 'string' && inside.has(byKey.get(keyOf(wantedKind, wanted))?.newest.id ?? '');
    const mentioned = (wanted: DesignKind): string[] => [...new Set(referencesOf(kind, name, body).filter((r) => r.kind === wanted).map((r) => r.path))];
    const onlyOf = (names: readonly string[], wanted: DesignKind): boolean => names.length > 0 && names.every((n) => has(wanted, n));
    switch (kind) {
      case 'object': return partsOf(d).some((p) => p.newest.kind === 'field' && [p.newest.body['referenceTo'] ?? []].flat().some((target) => has('object', target))) && showsTabOf(d).length === 0;
      case 'reportType': return has('object', body['baseObject']);
      case 'report': return has('object', baseOf(d));
      case 'dashboard': return onlyOf(mentioned('report'), 'report');
      case 'flow': {
        const start = (body['start'] as JsonObject | undefined)?.['object'];
        return typeof start === 'string' && start !== '' ? has('object', start) : onlyOf(mentioned('object'), 'object');
      }
      case 'emailTemplate': return has('object', objectOf(kind, name, body));
      case 'page': return !body['sobjectType'] && body['type'] !== 'UtilityBar' && onlyOf(mentioned('object'), 'object');
      default: return false;
    }
  };

  const reach = (stays: ReadonlySet<string>): Map<string, StoredDesign> => {
    const inside = new Map<string, StoredDesign>();
    const open: StoredDesign[] = [];
    const take = (d: StoredDesign): void => {
      const unit = unitOf(d);
      const { id } = unit.newest;
      if (inside.has(id) || stays.has(id) || mayGo.get(id) !== true) return;
      inside.set(id, unit);
      open.push(unit);
    };
    for (const start of [app, ...assignments]) for (const d of needs(start)) take(d);
    for (let size = -1; size !== inside.size || open.length > 0;) {
      size = inside.size;
      for (let next = open.pop(); next; next = open.pop()) for (const d of needs(next)) take(d);
      for (const d of every) if (mayGo.get(d.newest.id) === true && !inside.has(d.newest.id) && isAbout(d, inside)) take(d);
    }
    return inside;
  };
  return { showsTabOf, assignments, alwaysIds, bar, reach };
}

/**
 * What was made for an app and nothing else uses: what the app shows, what that needs in turn, and what is about its
 * objects (their automations, reports and dashboards, and objects without a place of their own that hang on them). What
 * something outside uses stays, and with it whatever was only there because of it.
 */
export async function contentsOf(ctx: TxContext, deps: WriteDeps, find: UseFinder, app: StoredDesign): Promise<AppContents> {
  const graph = await graphOf(ctx, deps);
  const { every, objects, byKey, partsOf, unitOf, needs, tabsOf, isOwn, comesWithProgram } = graph;
  const inBar = new Set(bodiesOf(app).flatMap(tabsIn).map((t) => t.toLowerCase()));
  const { showsTabOf, assignments, alwaysIds, bar, reach } = graphFrom(graph, app);
  const usesOf = new Map<string, readonly DesignUse[]>();
  const usersOf = async (d: StoredDesign): Promise<readonly DesignUse[]> => {
    const known = usesOf.get(d.newest.id);
    if (known) return known;
    const found = d.newest.kind === 'object' ? (await removalOf(ctx, deps, find, d)).uses : await withoutHidden(ctx, deps, await find(ctx, d.newest));
    const tabs = d.newest.kind === 'object' ? showsTabOf(d).map(({ newest: { id, kind, name, label } }): DesignUse => ({ id, kind, name, label, places: ['Tabs'] })) : [];
    const uses = [...found, ...tabs].filter((u) => u.id !== app.newest.id && !alwaysIds.has(u.id));
    usesOf.set(d.newest.id, uses);
    return uses;
  };

  const byId = new Map(every.map((d) => [d.newest.id, d]));
  const unitOfUse = (use: DesignUse): string => { const d = byId.get(use.id); return d ? unitOf(d).newest.id : use.id; };
  const kept = new Map<string, { design: StoredDesign; uses: readonly DesignUse[] }>();
  let inside = reach(new Set());
  for (let before = -1; before !== kept.size;) {
    before = kept.size;
    for (const design of inside.values()) {
      const uses = (await usersOf(design)).filter((u) => !inside.has(unitOfUse(u)));
      if (uses.length > 0) kept.set(design.newest.id, { design, uses });
    }
    if (kept.size !== before) inside = reach(new Set(kept.keys()));
  }

  const inOrder = <T extends { readonly design: StoredDesign }>(list: readonly T[]): T[] =>
    [...list].sort((a, b) => kindRank(a.design.newest.kind) - kindRank(b.design.newest.kind) || a.design.newest.kind.localeCompare(b.design.newest.kind) || a.design.newest.label.localeCompare(b.design.newest.label));
  const units = await Promise.all([...inside.values()].map(async (design): Promise<Unit> => ({
    design, parts: design.newest.kind === 'object' ? partsOf(design) : [], always: design === bar,
    usedBy: [...new Set((await usersOf(design)).map(unitOfUse))].filter((id) => id !== design.newest.id && inside.has(id)),
  })));
  const shown = [...tabsIn(app.newest.body).flatMap((t) => byKey.get(keyOf('tab', t)) ?? []), ...assignments.flatMap((a) => needs(a)).filter((d) => d.newest.kind === 'page')];
  return {
    units: [...inOrder(units), ...assignments.map((design) => ({ design, parts: [], always: true, usedBy: [] }))], kept: inOrder([...kept.values()]),
    fixed: [...new Set(shown)].filter((d) => comesWithProgram(d) || comesWithProgram(unitOf(d))),
    tabbed: objects.filter((o) => isOwn(o) && tabsOf(o).some((t) => inBar.has(t))),
  };
}
