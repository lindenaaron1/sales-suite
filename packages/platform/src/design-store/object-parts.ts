import type { DesignKind, DesignRef, JsonObject, RunContext } from '../contracts.js';
import { keyWords } from './diff.js';
import { FIELD_KEYS, FORMULA_KEYS, walkTexts } from './references.js';
import { DesignError, type DeletedDesign } from './types.js';

type Named = DesignRef & { readonly body: JsonObject };

/** Whether a design is there only for one object: named after it, its tab, its own report type, or one of its pages. Not the object itself. */
export function isPartOf(object: string, { kind, name, body }: Named): boolean {
  const is = (value: unknown): boolean => typeof value === 'string' && value.toLowerCase() === object.toLowerCase();
  if (kind === 'object') return false;
  if (kind === 'page') return is(body['sobjectType']);
  if (kind === 'pageAssignment') return is(body['pageOrSobjectType']);
  if (kind === 'tab') return is(name) || is(body['object']);
  if (kind === 'reportType') return is(name);
  return name.toLowerCase().startsWith(`${object.toLowerCase()}.`);
}

/** Words for people. An object is never meant by them. */
const WORDS: ReadonlySet<string> = new Set(['label', 'masterLabel', 'pluralLabel', 'description', 'inlineHelpText', 'fullName', 'name', 'valueName', 'errorMessage', 'title']);

/** Where a design names an object: by itself, in front of a field (`Room__c.Name`), in a report type or in an address. */
export const placesNaming = (object: string, body: JsonObject): string[] => [...new Set(mentionsOfObject(object, body))];

/** The same, one entry per mention. */
export function mentionsOfObject(object: string, body: JsonObject): string[] {
  const escaped = object.replace(/[^\w]/g, '\\$&');
  const inside = new RegExp(String.raw`(?<![\w.])${escaped}[.$]\w|(?<=[/$])${escaped}(?!\w)|\$ObjectType\.${escaped}(?!\w)`, 'i');
  const places: string[] = [];
  walkTexts(body, (key, value, place, parents) => {
    // A lookup often has the API name of its object, so a field's place never counts as the object.
    const setting = key === 'value' ? [...parents].reverse().map((p) => p['name']).find((n) => typeof n === 'string') : undefined;
    const isField = FIELD_KEYS.has(key) || FORMULA_KEYS.has(key) || key === 'queriedFields' || /field/i.test(String(setting ?? ''));
    const byItself = value.toLowerCase() === object.toLowerCase() && !isField;
    if (!WORDS.has(key) && (byItself || inside.test(value))) places.push(place.join(' > ') || keyWords(key));
  });
  return places;
}

export interface BinRow {
  id: string; kind: DesignKind; name: string; label: string; deleted_at: string; deleted_by: string; owner_id: string | null;
  created_by: string; locked: boolean; body: JsonObject;
  /** The app it was deleted with. */
  deleted_with: string | null;
  /** 'AI' when the person's AI program deleted it. */
  deleted_through?: string | null | undefined;
}

export const BIN_DAYS = 15;
export const DAY = 86_400_000;

export function deletedDesign(row: Pick<BinRow, 'id' | 'kind' | 'name' | 'label' | 'deleted_at' | 'deleted_by' | 'deleted_through'>, withIt = 0): DeletedDesign {
  const throughAi = row.deleted_through === 'AI';
  return {
    id: row.id, kind: row.kind, name: row.name, label: row.label, deletedAt: row.deleted_at, deletedBy: row.deleted_by,
    expiresAt: throughAi ? null : new Date(Date.parse(row.deleted_at) + BIN_DAYS * DAY).toISOString(), ...(throughAi && { throughAi }), ...(withIt > 0 && { withIt }),
  };
}

/** How the newest deletion of a design was made: the history knows. */
export const DELETED_THROUGH = "(SELECT e.through FROM crm_design_events e WHERE e.design_id = d.id AND e.action = 'deleted' ORDER BY e.id DESC LIMIT 1)";

export const BIN_SELECT = `SELECT d.id, d.kind, d.name, d.label, d.deleted_at, d.deleted_by, d.owner_id, d.created_by, d.locked, d.deleted_with, ${DELETED_THROUGH} AS deleted_through, v.body
  FROM crm_designs d JOIN crm_design_versions v ON v.design_id = d.id AND v.version = d.version WHERE d.deleted_at IS NOT NULL`;

export async function objectsInBin(ctx: Pick<RunContext, 'db'>): Promise<BinRow[]> {
  return (await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.kind = 'object'`)).rows;
}

const sameMoment = (a: string, b: string): boolean => new Date(a).getTime() === new Date(b).getTime();

/** The deleted object a deleted design belongs to. `together`: they were deleted in one go, so they come back in one go. */
export function objectOfDeleted(objects: readonly BinRow[], row: BinRow): { readonly object: BinRow; readonly together: boolean } | null {
  const object = objects.find((o) => isPartOf(o.name, row));
  return object ? { object, together: sameMoment(object.deleted_at, row.deleted_at) } : null;
}

/** While an object is in the bin its name stays taken, and nothing new can be made for it. */
export async function refuseObjectInBin(ctx: Pick<RunContext, 'db'>, design: Named): Promise<void> {
  for (const { name, label, deleted_with: app } of await objectsInBin(ctx)) {
    if (design.kind === 'object' && name.toLowerCase() === design.name.toLowerCase()) {
      const where = app ? 'It was deleted with its app: restore or erase that app in the Bin' : 'Undelete it or erase it under Objects and Fields, Deleted Objects';
      throw new DesignError('DUPLICATE', `The deleted object "${label}" still has the API name ${name}. ${where}, or give this one another API name.`);
    }
    if (isPartOf(name, design)) throw new DesignError('INVALID', `The object "${label}" is deleted. ${app ? 'Restore the app it was deleted with first: Bin.' : 'Undelete it first: Objects and Fields, Deleted Objects.'}`);
  }
}

/** A deleted lookup can't come back without the object it points at. */
export async function refuseGoneTarget(ctx: Pick<RunContext, 'db'>, { kind, body }: Pick<Named, 'kind' | 'body'>): Promise<void> {
  if (kind !== 'field') return;
  const names = [body['referenceTo']].flat().filter((n): n is string => typeof n === 'string' && n.toLowerCase().endsWith('__c'));
  for (const name of names) {
    const { rows: [there] } = await ctx.db.query("SELECT 1 FROM crm_designs WHERE kind = 'object' AND lower(name) = lower($1) AND deleted_at IS NULL", [name]);
    if (there) continue;
    const gone = (await objectsInBin(ctx)).find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (!gone) throw new DesignError('INVALID', `The object ${name} that this field points to was erased, so the field can't come back.`);
    throw new DesignError('INVALID', `This field points to the object "${gone.label}", which is deleted. ${gone.deleted_with ? 'Restore the app it was deleted with first: Bin.' : 'Undelete it first: Objects and Fields, Deleted Objects.'}`);
  }
}

/** The app in the bin that a deleted design was deleted with. */
export async function appOfDeleted(ctx: Pick<RunContext, 'db'>, row: BinRow): Promise<BinRow | null> {
  if (row.deleted_with === null) return null;
  return (await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.id = $1`, [row.deleted_with])).rows[0] ?? null;
}

export async function deletedWithApp(ctx: Pick<RunContext, 'db'>, app: string): Promise<BinRow[]> {
  return (await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.deleted_with = $1 ORDER BY d.kind, d.name`, [app])).rows;
}

/** The kinds in the order a person thinks of them. */
const ORDER: readonly DesignKind[] = ['object', 'field', 'layout', 'compactLayout', 'searchLayout', 'validationRule', 'listView', 'button', 'quickAction', 'listViewButtons', 'page', 'pageAssignment', 'path', 'tab', 'reportType'];
export const kindRank = (kind: DesignKind): number => (ORDER.indexOf(kind) + 100) % 100;
