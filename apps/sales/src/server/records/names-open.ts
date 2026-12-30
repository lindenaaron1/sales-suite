import type { FieldDef, ObjectDescribe } from '@sales-suite/platform';
import type { CompactLayoutBody, LayoutBody, LayoutItemBody } from '@sales-suite/platform/page-engine';
import type { ChangesView } from '@sales-suite/platform/api';
import type { SalesCall } from '../http/route.js';
import { hasApp, openTabs } from '../pages/apps.js';
import { mayBuild } from '../team/need.js';

/**
 * Names say something too: an object `Layoffs__c` tells of layoffs. What a page of Sales gets about designs names no object, no field
 * and no app that is closed to the person. Somebody who may build reads the designs themselves, so nothing is taken out for them.
 */
export const seesAll = async ({ core, ctx, user }: SalesCall): Promise<boolean> => mayBuild(user) || !(await core.gate.held(ctx));

/** An object as the person's pages use it. How a value is worked out is the builder's: a formula can name what is closed. */
export async function openDescribe(call: SalesCall, object: string): Promise<ObjectDescribe> {
  const { views } = call;
  const def = await views.schemas.forPerson(object);
  if (await seesAll(call)) return def;
  const open = new Set((await views.schemas.objects()).map((o) => o.name));
  const own = new Set(def.fields.map((f) => f.name));
  const fields = def.fields.map(({ formula: _formula, defaultValueFormula: _default, rollup: _rollup, access: _access, ...field }): FieldDef => ({
    ...field,
    ...(field.referenceTo && { referenceTo: field.referenceTo.filter((target) => open.has(target)) }),
    ...(field.controllingField && !own.has(field.controllingField) && { controllingField: null }),
  }));
  const children = await Promise.all(def.childRelationships.map(async (c) => open.has(c.object) && (await views.schemas.field(c.object, c.field)) !== null));
  return { ...def, fields, childRelationships: def.childRelationships.filter((_, i) => children[i]) };
}

/** Which of these paths from an object the person may read. */
async function readable({ views }: SalesCall, object: string, paths: readonly string[]): Promise<ReadonlySet<string>> {
  const found = await Promise.all(paths.map((path) => views.schemas.field(object, path)));
  return new Set(paths.filter((_, i) => found[i] !== null));
}

/** A layout without the fields and the related lists that are closed to the person. Their places stay, so that the rest stands where it stood. */
export async function openLayout(call: SalesCall, object: string, body: LayoutBody): Promise<LayoutBody> {
  if (await seesAll(call)) return body;
  const { views } = call;
  const items = body.layoutSections.flatMap((s) => s.layoutColumns.flatMap((c) => c.layoutItems ?? []));
  const open = await readable(call, object, items.flatMap((i) => i.field ?? []));
  const item = (i: LayoutItemBody): LayoutItemBody => (i.field && !open.has(i.field) ? { emptySpace: true } : i);
  const lists = await Promise.all((body.relatedLists ?? []).map(async (list) => {
    const [child = '', field = ''] = list.relatedList.split('.');
    if (field === '') return [list];
    if (!(await views.schemas.has(child)) || !(await views.schemas.field(child, field))) return [];
    const columns = await readable(call, child, [...list.fields ?? [], ...list.manage?.fields ?? [], ...(list.sortField ? [list.sortField] : [])]);
    return [{
      ...list, ...(list.fields && { fields: list.fields.filter((f) => columns.has(f)) }), ...(list.manage && { manage: { fields: list.manage.fields.filter((f) => columns.has(f)) } }),
      ...(list.sortField && !columns.has(list.sortField) && { sortField: null }),
    }];
  }));
  return {
    ...body, ...(body.relatedLists && { relatedLists: lists.flat() }),
    layoutSections: body.layoutSections.map((s) => ({ ...s, layoutColumns: s.layoutColumns.map((c) => ({ ...c, ...(c.layoutItems && { layoutItems: c.layoutItems.map(item) }) })) })),
  };
}

export async function openCompactLayout(call: SalesCall, object: string, body: CompactLayoutBody): Promise<CompactLayoutBody> {
  if (await seesAll(call)) return body;
  const open = await readable(call, object, body.fields);
  return { ...body, fields: body.fields.filter((f) => open.has(f)) };
}

/** Designs that a person can keep to themselves. That somebody changed one of theirs is told to an admin only. */
const CAN_BE_PRIVATE: ReadonlySet<string> = new Set(['listView', 'report', 'dashboard', 'emailTemplate', 'reportFolder', 'dashboardFolder']);

type Changed = ChangesView['designs'];

/**
 * Which changed designs are named to the person. The pages of the App Builder ask for a kind and a name; every other page only wants
 * to know that something is new. So who doesn't build hears of the objects, fields, apps and tabs that are open to them, and of nothing else.
 */
export async function openChanges(call: SalesCall, designs: Changed): Promise<Changed> {
  const { core, ctx, user, views } = call;
  if (user.rights.all) return designs;
  if (mayBuild(user)) return designs.filter((d) => !CAN_BE_PRIVATE.has(d.kind));
  const tabs = designs.some((d) => d.kind === 'tab') ? new Set((await openTabs(call, await core.platform.designs.listActive(ctx, { kind: 'tab' }))).map((t) => t.name)) : null;
  const told = await Promise.all(designs.map(async ({ kind, name }) => {
    const [object = '', field = ''] = name.split('.');
    switch (kind) {
      case 'app': return hasApp(user, name);
      case 'tab': return tabs!.has(name);
      case 'object': return views.schemas.has(name);
      case 'field': return await views.schemas.has(object) && (await views.schemas.field(object, field)) !== null;
      default: return false;
    }
  }));
  return designs.filter((_, i) => told[i]);
}
