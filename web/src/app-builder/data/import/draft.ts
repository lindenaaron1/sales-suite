import type { ImportFieldsView, ImportPlan, ImportView, Mapping } from '../api';
import type { Mode } from '../words';

/** What a cell does to a field that has a value, or to one that is blank in the file. */
export type ValueRule = 'replace' | 'fillOnly' | 'blankClears';
export interface Chosen { readonly id: string; readonly name: string }

/** What the person has chosen so far. */
export interface ImportDraft {
  readonly object: string | null;
  readonly mode: Mode | null;
  readonly matchField: string | null;
  readonly alsoMatch: string | null;
  readonly values: ValueRule;
  readonly leadSource: string | null;
  readonly campaign: Chosen | null;
  readonly campaignStatus: string | null;
  readonly runAutomations: boolean;
  readonly mapping: Mapping;
  readonly savedMap: string | null;
  /** In a team: who gets the new records. Without it the person who imports them. */
  readonly ownerId?: string | null;
}

export const startDraft = (object: string | null = null): ImportDraft => ({
  object, mode: null, matchField: null, alsoMatch: null, values: 'replace', leadSource: null, campaign: null, campaignStatus: null, runAutomations: false, mapping: [], savedMap: null,
});

/** Another object has other fields, so what was chosen for the first one goes. */
export const withObject = (draft: ImportDraft, object: string): ImportDraft => (draft.object === object ? draft : { ...startDraft(object), mode: draft.mode });

/** An import that was left before its start, opened again. */
export function draftOf({ plan }: Pick<ImportView, 'plan'>): ImportDraft {
  if (!plan) return startDraft();
  const { object, mode, matchField, mapping } = plan;
  const chosen = (id: string | null | undefined): Chosen | null => (id ? { id, name: 'Chosen before' } : null);
  return {
    object, mode, matchField, mapping, alsoMatch: plan.alsoMatch ?? null, values: plan.fillOnly ? 'fillOnly' : plan.blankClears ? 'blankClears' : 'replace', leadSource: plan.leadSource ?? null,
    campaign: chosen(plan.campaignId), campaignStatus: plan.campaignStatus ?? null, runAutomations: plan.runAutomations, savedMap: plan.savedMap ?? null,
    ...(plan.ownerId && { ownerId: plan.ownerId }),
  };
}

/** Null while the first step is not finished. Choices that don't belong to the action are left out. */
export function planOf(d: ImportDraft): ImportPlan | null {
  if (!d.object || !d.mode || (d.mode !== 'insert' && !d.matchField)) return null;
  const adds = d.mode !== 'update';
  const changes = d.mode !== 'insert';
  return {
    object: d.object, mode: d.mode, matchField: changes ? d.matchField : null, alsoMatch: changes ? d.alsoMatch : null, mapping: d.mapping, savedMap: d.savedMap, runAutomations: d.runAutomations,
    ownerId: (adds && d.ownerId) || null, ownerForAll: false, blankClears: changes && d.values === 'blankClears', fillOnly: changes && d.values === 'fillOnly',
    leadSource: adds ? d.leadSource : null, campaignId: d.campaign?.id ?? null, campaignStatus: d.campaign ? d.campaignStatus : null,
  };
}

export const suggestedMapping = (columns: ImportView['columns']): Mapping => columns.map(({ name, suggested }) => ({ column: name, field: suggested }));

/** A field takes one column: mapped again, it leaves the column it had. */
export const withField = (mapping: Mapping, column: string, field: string | null): Mapping =>
  mapping.map((m) => (m.column === column ? { column, field } : field !== null && m.field === field ? { ...m, field: null } : m));

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** A saved mapping laid over this file by its headings. Columns it does not know, and fields that are gone, stay unmapped. */
export function applySaved(saved: Mapping, columns: ImportView['columns'], fields: ImportFieldsView['fields']): Mapping {
  const byColumn = new Map(saved.map((m) => [plain(m.column), m.field]));
  const free = new Set(fields.map((f) => f.name));
  return columns.map(({ name }) => {
    const field = byColumn.get(plain(name)) ?? null;
    return { column: name, field: field !== null && free.delete(field) ? field : null };
  });
}

/** Columns of the file in their own order, with what was mapped before where the heading is still there. */
export const keepMapping = (before: Mapping, columns: ImportView['columns']): Mapping => {
  const known = new Map(before.map((m) => [m.column, m.field]));
  return columns.some((c) => known.has(c.name)) ? columns.map(({ name, suggested }) => ({ column: name, field: known.has(name) ? known.get(name)! : suggested })) : suggestedMapping(columns);
};

/** The field a column is named after, when it is one that is never mapped by itself: a status, a stage or a note. */
export const leftToPerson = (column: string, fields: ImportFieldsView['fields']): ImportFieldsView['fields'][number] | null =>
  fields.find((f) => f.guarded && [f.name, f.label].some((n) => plain(n) === plain(column))) ?? null;

/** Why such a column waits for the person. New records have nothing yet that could be written over. */
export const unmatchedWords = (field: string, mode: ImportDraft['mode']): string => (mode === 'insert'
  ? `Choose the field yourself: Sales Suite doesn't fill ${field} by itself.`
  : `It isn't matched by itself, because it would write over what is in ${field}. Map it if you want that.`);

/** An earlier import of what looks like the same file, whose records are still there. Adding them again makes each one twice. */
export function importedBefore(view: Pick<ImportView, 'id' | 'fileName' | 'rowCount'>, d: Pick<ImportDraft, 'object' | 'mode'>, all: readonly ImportView[]): ImportView | null {
  if (d.mode !== 'insert') return null;
  return all.find((i) => i.id !== view.id && i.status === 'done' && i.plan?.object === d.object && i.fileName === view.fileName && i.rowCount === view.rowCount && (i.counts?.create ?? 0) > 0) ?? null;
}

/** What keeps the first step from going on, by the place it shows at. */
export function chooseProblems(d: ImportDraft, hasFile: boolean): { readonly object?: string; readonly mode?: string; readonly matchField?: string; readonly file?: string } {
  return {
    ...(!d.object && { object: 'Choose what kind of data you are importing.' }), ...(d.object && !d.mode && { mode: 'Choose what you want to do.' }),
    ...(d.mode && d.mode !== 'insert' && !d.matchField && { matchField: 'Complete this field.' }), ...(d.mode && !hasFile && { file: 'Choose a file.' }),
  };
}

/** `stop` keeps the mapping step from going on; `know` is what the person should see before. */
export function mapProblems(d: ImportDraft, view: ImportFieldsView): { readonly stop: readonly string[]; readonly know: readonly string[] } {
  const mapped = new Set(d.mapping.flatMap((m) => (m.field ? [m.field] : [])));
  const label = (name: string): string => view.fields.find((f) => f.name === name)?.label ?? view.matchFields.find((f) => f.name === name)?.label ?? name;
  const match = d.mode === 'insert' ? [] : [d.matchField, d.alsoMatch].filter((f): f is string => f !== null);
  const stop = match.filter((f) => !mapped.has(f)).map((f) => `Map a column to ${label(f)}: the rows are matched by it.`);
  if (stop.length === 0) {
    const others = [...mapped].filter((f) => f !== 'Id' && !match.includes(f));
    if (mapped.size === 0) stop.push('Map at least one column to a field.');
    else if (others.length === 0 && d.mode === 'update' && !d.campaign) stop.push('Map at least one column to a field to change.');
  }
  const missing = d.mode === 'update' ? [] : view.fields.filter((f) => f.required && !mapped.has(f.name));
  return { stop, know: missing.map((f) => `${f.label} is required and no column is mapped to it, so new records will fail.`) };
}
