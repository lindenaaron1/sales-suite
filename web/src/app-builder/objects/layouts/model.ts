import { moveItem } from '../../../ui';
import { partsOfField } from '../../../sales/fields/draft';
import type { DescribeView, FieldDef, Json, JsonObject, LayoutAction, LayoutBody, LayoutItemBody, LayoutRelatedList, LayoutSectionBody } from '../../engine';

export type Behavior = 'Edit' | 'Required' | 'Readonly';

/** A place in a section: a field, or a blank space. */
export interface Slot {
  readonly id: string;
  readonly field: string | null;
  readonly behavior: Behavior;
  /** What the Builder does not know, kept as it was. */
  readonly rest: JsonObject;
}
export interface SectionDraft {
  readonly id: string;
  readonly label: string;
  readonly onDetail: boolean;
  readonly onEdit: boolean;
  readonly tabOrder: 'leftRight' | 'topDown';
  /** One list for each column. */
  readonly columns: readonly (readonly Slot[])[];
  readonly rest: JsonObject;
}
export interface LayoutDraft {
  readonly sections: readonly SectionDraft[];
  readonly actions: readonly { readonly name: string; readonly type: LayoutAction['actionType'] }[];
  readonly lists: readonly LayoutRelatedList[];
}

let made = 0;
const newId = (what: string): string => `${what}-${++made}`;
export const newSlot = (field: string | null, behavior: Behavior = 'Edit'): Slot => ({ id: newId(field ? 'field' : 'space'), field, behavior, rest: {} });

const slotOf = ({ field, behavior, emptySpace: _, ...rest }: LayoutItemBody): Slot => ({ ...newSlot(field ?? null, behavior ?? 'Edit'), rest: rest as JsonObject });
const isLinks = (s: LayoutSectionBody): boolean => s.style === 'CustomLinks';

function sectionOf({ label, detailHeading, editHeading, style, layoutColumns, ...rest }: LayoutSectionBody): SectionDraft {
  const columns = layoutColumns.map((c) => (c.layoutItems ?? []).filter((i) => i.field || i.emptySpace).map(slotOf));
  const wanted = style === 'OneColumn' ? 1 : 2;
  return {
    id: newId('section'), label, onDetail: detailHeading !== false, onEdit: editHeading !== false, tabOrder: style === 'TwoColumnsLeftToRight' ? 'leftRight' : 'topDown',
    columns: Array.from({ length: Math.max(wanted, columns.length) }, (_, i) => columns[i] ?? []), rest: rest as JsonObject,
  };
}

export const layoutDraft = (body: LayoutBody): LayoutDraft => ({
  sections: body.layoutSections.filter((s) => !isLinks(s)).map(sectionOf),
  actions: [...body.platformActionList?.platformActionListItems ?? []].sort((a, b) => a.sortOrder - b.sortOrder).map((a) => ({ name: a.actionName, type: a.actionType })),
  lists: body.relatedLists ?? [],
});

function sectionBody({ label, onDetail, onEdit, tabOrder, columns, rest }: SectionDraft): JsonObject {
  const style = columns.length === 1 ? 'OneColumn' : tabOrder === 'leftRight' ? 'TwoColumnsLeftToRight' : 'TwoColumnsTopToBottom';
  return {
    customLabel: true, ...rest, label, detailHeading: onDetail, editHeading: onEdit, style,
    layoutColumns: columns.map((slots) => ({ layoutItems: slots.map((s): JsonObject => ({ ...s.rest, ...(s.field ? { behavior: s.behavior, field: s.field } : { emptySpace: true }) })) })),
  };
}

/** Only sections, actions and related lists change; a section of custom links stays at the end. */
export function layoutBody(d: LayoutDraft, before: LayoutBody): JsonObject {
  const links = before.layoutSections.filter(isLinks) as unknown as Json[];
  const kept = before as unknown as JsonObject;
  const list = before.platformActionList as unknown as JsonObject | null | undefined;
  return {
    ...kept, layoutSections: [...d.sections.map(sectionBody), ...links], relatedLists: d.lists as unknown as Json,
    ...((d.actions.length > 0 || list) && { platformActionList: { actionListContext: 'Record', ...list, platformActionListItems: d.actions.map((a, sortOrder) => ({ actionName: a.name, actionType: a.type, sortOrder })) } }),
  };
}

export const fieldsIn = (d: Pick<LayoutDraft, 'sections'>): ReadonlySet<string> => new Set(d.sections.flatMap((s) => s.columns.flat().flatMap((x) => (x.field ? [x.field] : []))));
export const slotIn = (d: Pick<LayoutDraft, 'sections'>, id: string): Slot | undefined => d.sections.flatMap((s) => s.columns.flat()).find((s) => s.id === id);

type HasSections = Pick<LayoutDraft, 'sections'>;
const mapColumns = <D extends HasSections>(d: D, change: (slots: readonly Slot[], section: string, column: number) => readonly Slot[]): D => ({ ...d, sections: d.sections.map((s) => ({ ...s, columns: s.columns.map((c, i) => change(c, s.id, i)) })) });

export const removeSlot = <D extends HasSections>(d: D, id: string): D => mapColumns(d, (slots) => slots.filter((s) => s.id !== id));
export const setBehavior = <D extends HasSections>(d: D, id: string, behavior: Behavior): D => mapColumns(d, (slots) => slots.map((s) => (s.id === id ? { ...s, behavior } : s)));

/** Puts a slot, new or from elsewhere on the layout, before the one that is at `index` now. */
export function placeSlot<D extends HasSections>(d: D, slot: Slot, section: string, column: number, index: number): D {
  return mapColumns(d, (slots, s, c) => {
    const from = slots.findIndex((x) => x.id === slot.id);
    if (s !== section || c !== column) return from < 0 ? slots : slots.filter((x) => x.id !== slot.id);
    if (from >= 0) return moveItem(slots, from, index);
    return [...slots.slice(0, index), slot, ...slots.slice(index)];
  });
}

/** For the keyboard and for "add": the end of the shorter column of the first section. */
export function appendSlot<D extends HasSections>(d: D, slot: Slot, section?: string): D {
  const target = d.sections.find((s) => s.id === section) ?? d.sections[0];
  if (!target) return d;
  const column = target.columns.reduce((best, c, i) => (c.length < target.columns[best]!.length ? i : best), 0);
  return placeSlot(d, slot, target.id, column, target.columns[column]!.length);
}

/** Without these nobody can make a record, so they can't be taken off a page layout. The owner is filled in by itself. */
export const mustStay = (field: Pick<FieldDef, 'name' | 'type' | 'required'>): boolean => field.type === 'name' || (field.required === true && field.name !== 'OwnerId' && field.type !== 'boolean');

/** What a layout that copies no other begins with: the name and every field that always needs a value. */
export function startLayout({ fields, nameField }: Pick<DescribeView, 'fields' | 'nameField'>): LayoutDraft {
  const parts = new Set(fields.filter((f) => partsOfField(f).length > 1).flatMap(partsOfField));
  const first = (f: FieldDef): boolean => f.name === nameField;
  const wanted = fields.filter((f) => first(f) || (mustStay(f) && !parts.has(f.name))).sort((a, b) => Number(first(b)) - Number(first(a)));
  const start: LayoutDraft = { sections: [startSection('Information')], actions: [], lists: [] };
  return wanted.reduce((d, f) => appendSlot(d, newSlot(f.name, f.createable || f.type === 'name' ? 'Required' : 'Readonly')), start);
}

export const startSection = (label = 'New Section'): SectionDraft => ({ id: newId('section'), label, onDetail: true, onEdit: true, tabOrder: 'topDown', columns: [[], []], rest: {} });
export const addSection = (d: LayoutDraft, section: SectionDraft, index: number): LayoutDraft => ({ ...d, sections: [...d.sections.slice(0, index), section, ...d.sections.slice(index)] });
export const removeSection = (d: LayoutDraft, id: string): LayoutDraft => ({ ...d, sections: d.sections.filter((s) => s.id !== id) });
export const moveSection = (d: LayoutDraft, id: string, index: number): LayoutDraft => ({ ...d, sections: moveItem(d.sections, d.sections.findIndex((s) => s.id === id), index) });

/** Going to one column puts the right column under the left one; going to two leaves everything at the left. */
export function withColumns<S extends Pick<SectionDraft, 'columns'>>(section: S, count: 1 | 2): S {
  if (section.columns.length === count) return section;
  return { ...section, columns: count === 1 ? [section.columns.flat()] : [section.columns.flat(), []] };
}
export const setSection = (d: LayoutDraft, next: SectionDraft): LayoutDraft => ({ ...d, sections: d.sections.map((s) => (s.id === next.id ? next : s)) });

export function placeAction(d: LayoutDraft, action: LayoutDraft['actions'][number], index: number): LayoutDraft {
  const from = d.actions.findIndex((a) => a.name === action.name);
  return { ...d, actions: from >= 0 ? moveItem(d.actions, from, index) : [...d.actions.slice(0, index), action, ...d.actions.slice(index)] };
}
export const removeAction = (d: LayoutDraft, name: string): LayoutDraft => ({ ...d, actions: d.actions.filter((a) => a.name !== name) });

export function placeList(d: LayoutDraft, list: LayoutRelatedList, index: number): LayoutDraft {
  const from = d.lists.findIndex((l) => l.relatedList === list.relatedList);
  return { ...d, lists: from >= 0 ? moveItem(d.lists, from, index) : [...d.lists.slice(0, index), list, ...d.lists.slice(index)] };
}
export const removeList = (d: LayoutDraft, name: string): LayoutDraft => ({ ...d, lists: d.lists.filter((l) => l.relatedList !== name) });
export const setList = (d: LayoutDraft, next: LayoutRelatedList): LayoutDraft => ({ ...d, lists: d.lists.map((l) => (l.relatedList === next.relatedList ? next : l)) });
