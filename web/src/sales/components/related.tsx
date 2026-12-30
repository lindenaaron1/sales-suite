import { Suspense } from 'react';
import type { RecordView, RelatedListDef } from '../../../../packages/platform/src/api.js';
import type { ComponentInstance, FilterItem, SortItem } from '../../../../packages/platform/src/contracts.js';
import { flagOf, itemsOf, numberOf, textOf, valuesOf } from '../../../../packages/platform/src/page-engine/index.js';
import { Button, Card, DataTable, Icon, iconOr, InlineAlert, MenuButton, type Column, type MenuEntry } from '../../ui';
import { mayPress } from '../../lib/rights';
import { fieldNamed, objectNamed, useAllowed, useButtonText, useChanges, useCrm, useDescribe, useDescribeLoad, useLoad, useSession } from '../api/context';
import { FieldValue, PathValue } from '../fields/FieldValue';
import { labelOf } from '../fields/kinds';
import { wordsAt } from '../fields/words';
import { useLinks } from '../nav/context';
import { hasActivities } from '../page/body';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { hasOwner, useMayGive } from '../record/give';
import { hasButton, useExtensions, type RelatedButtonsProps } from '../shell/extensions';
import { Answer } from '../ui/Stencil';
import { useNarrow } from '../ui/useNarrow';
import { FilesCard } from './files';
import { HistoryCard } from './history';
import { NOTES_TITLE, NotesAndFilesCard } from './notes';
import { Term } from './Term';

export type RelatedLook = 'table' | 'tiles' | 'default';
export interface RelatedListProps {
  readonly list: RelatedListDef;
  /** The record the list belongs to. */
  readonly parent: { readonly object: string; readonly id: string };
  readonly rows: number;
  readonly look?: RelatedLook;
  readonly showActions?: boolean;
  readonly filters?: readonly FilterItem[];
  /** The component that shows the list, for "View All". */
  readonly from?: string;
}

const FILES = new Set(['RelatedFileList', 'RelatedActivityAttachmentList', 'AttachedContentDocuments', 'CombinedAttachments']);
const ACTIVITIES: Readonly<Record<string, boolean>> = { RelatedActivityList: false, RelatedHistoryList: true };

/** One related list, by what it holds: files, notes and changes have cards of their own. */
export function RelatedList(props: RelatedListProps) {
  const { list, parent, rows } = props;
  if (FILES.has(list.name)) return <FilesCard recordId={parent.id} rows={rows} title={list.label} />;
  if (list.name === 'RelatedNoteList') return <NotesAndFilesCard parent={parent} rows={rows} title={list.label} mayAdd={hasButton(list, 'New')} />;
  if (/HistoryList$/.test(list.name) && list.name !== 'RelatedHistoryList') return <HistoryCard record={parent} title={list.label} rows={rows} list={list.name} />;
  return <RecordsCard {...props} />;
}

export const filtersOf = (list: RelatedListDef, parentId: string): readonly FilterItem[] => [
  { field: list.parentField, operator: 'equals', value: parentId },
  ...(list.name in ACTIVITIES ? [{ field: 'IsClosed', operator: 'equals', value: ACTIVITIES[list.name]! } as const] : []),
];

/** The buttons in a related list's header: New, or what another part of Sales brings for this list, and then the layout's own. */
export function RelatedButtons({ list, parent }: RelatedButtonsProps) {
  const { create, run } = useActions();
  const Own = useExtensions().relatedButtons?.[list.name];
  const describe = useDescribe(list.object);
  const allowed = useAllowed();
  const mayAdd = hasButton(list, 'New') && fieldNamed(describe, list.parentField)?.createable && allowed.may(list.object, 'create');
  return (
    <>
      {Own ? <Suspense fallback={null}><Own list={list} parent={parent} /></Suspense> : mayAdd ? <Button onClick={() => create(list.object, { parent: parent.id })}>New</Button> : null}
      {list.customButtons?.filter((b) => mayPress(allowed, b, parent.object)).map((b) => <Button key={b.name} onClick={() => run(b, { object: parent.object, ids: [parent.id] })}>{b.label}</Button>)}
    </>
  );
}

function RecordsCard({ list, parent, rows, look = 'default', showActions = true, filters = [], from }: RelatedListProps) {
  const crm = useCrm();
  const session = useSession();
  const links = useLinks();
  const describe = useDescribe(list.object);
  const child = objectNamed(session, list.object);
  const shown = useLoad(describe ? `${parent.id}:${JSON.stringify(list)}:${rows}:${JSON.stringify(filters)}` : null, () => crm.query({
    object: list.object, fields: [...new Set([describe!.nameField, ...list.columns])], filters: [...filtersOf(list, parent.id), ...filters], sort: list.sort, limit: rows, withTotal: true,
  }));
  useChanges([{ object: list.object, id: '*' }, parent], shown.reload);
  const total = shown.data?.total ?? null;
  const all = links.related(parent.object, parent.id, list.name, from);
  const { narrow, box } = useNarrow();
  const tiles = look === 'tiles' || (look === 'default' && (narrow || (list.object !== 'Task' && list.columns.length <= 4)));
  return (
    <Card flush title={`${list.label}${total === null ? '' : ` (${total > rows ? `${rows}+` : total})`}`} href={all} icon={iconOr(child?.icon ?? 'standard:record')} className="dl-related"
      actions={showActions ? <RelatedButtons list={list} parent={parent} /> : undefined}
      footer={total ? <a href={all}>View All</a> : undefined}>
      <div ref={box}><Answer of={shown}>{({ records }) => (!records.length ? null : tiles ? <Tiles list={list} records={records} /> : <RecordsTable list={list} records={records} />)}</Answer></div>
    </Card>
  );
}

function useRowMenu(object: string): (record: RecordView) => readonly MenuEntry[] {
  const session = useSession();
  const { edit, remove, owner } = useActions();
  const owned = hasOwner(useDescribe(object));
  const mayGive = useMayGive();
  const words = useButtonText();
  return (record) => [
    { id: 'edit', label: words('Edit'), disabled: !record.access.edit, onSelect: () => edit(record.object, record.id) },
    { id: 'delete', label: words('Delete'), disabled: !record.access.delete, onSelect: () => remove(record.object, record.id, record.display[objectNamed(session, record.object)?.nameField ?? 'Name'] ?? '') },
    ...(owned && mayGive(record) ? [{ id: 'owner', label: 'Change Owner', onSelect: () => owner(record.object, [record.id]) }] : []),
  ];
}

/** Lists of campaign members show the parts of the name and not the name itself, so without these nothing in a row would open it. */
const OPENS_TOO: Readonly<Record<string, readonly string[]>> = { CampaignMember: ['FirstName', 'LastName'] };
/** What a column of a list shows. The record's own name is the link that opens it. */
export function useCells(object: string): { readonly label: (path: string) => string; readonly cell: (record: RecordView, path: string) => React.ReactNode; readonly text: (record: RecordView, path: string) => string } {
  const describe = useDescribe(object);
  const links = useLinks();
  return {
    label: (path) => labelOf(describe, path),
    text: wordsAt,
    cell: (record, path) => {
      const text = record.display[path] ?? '';
      if (path === describe?.nameField || (text !== '' && OPENS_TOO[object]?.includes(path))) return <a href={links.record(record.object, record.id)}>{text || '(no name)'}</a>;
      const field = fieldNamed(describe, path);
      return field ? <FieldValue field={field} record={record} short /> : <PathValue record={record} path={path} />;
    },
  };
}

export function RecordsTable({ list, records, height, onEnd }: { readonly list: Pick<RelatedListDef, 'object' | 'columns' | 'label'>; readonly records: readonly RecordView[]; readonly height?: string; readonly onEnd?: () => void }) {
  const { label, cell, text } = useCells(list.object);
  const menu = useRowMenu(list.object);
  const columns = list.columns.map((path): Column<RecordView> => ({ id: path, label: label(path), render: (r) => cell(r, path), text: (r) => text(r, path), noMenu: true }));
  return <DataTable label={list.label} columns={columns} rows={records} rowId={(r) => r.id} rowActions={menu} height={height} onEnd={onEnd} />;
}

function Tiles({ list, records }: { readonly list: RelatedListDef; readonly records: readonly RecordView[] }) {
  const { label, cell } = useCells(list.object);
  const menu = useRowMenu(list.object);
  const [first = 'Name', ...rest] = list.columns;
  return (
    <ul className="dl-tiles">
      {records.map((r) => (
        <li key={r.id} className="dl-tile">
          <div className="dl-row-line"><span className="dl-row-main slds-truncate">{cell(r, first)}</span><MenuButton label="Show actions" icon="utility:down" variant="border-filled" size="x-small" items={menu(r)} /></div>
          <dl>{rest.map((path) => <Term key={path} label={label(path)}>{cell(r, path)}</Term>)}</dl>
        </li>
      ))}
    </ul>
  );
}

const LOOKS: Readonly<Record<string, RelatedLook>> = { BASIC: 'table', ADVGRID: 'table', LIST: 'table', TILE: 'tiles' };
const lookOf = (c: ComponentInstance, name: string): RelatedLook => LOOKS[textOf(c, name)] ?? 'default';

/** The layout's lists. */
function useLayoutLists(): readonly RelatedListDef[] {
  const { body, resolved } = usePage();
  return hasActivities(body) ? resolved.relatedLists.filter((l) => !(l.name in ACTIVITIES)) : resolved.relatedLists;
}

function AllRelatedLists({ component }: ComponentProps) {
  const { record, made } = usePage();
  const lists = useLayoutLists();
  if (!record) return null;
  return (
    <div className="dl-stack">
      {lists.map((l) => (made ? <Card key={l.name} title={`${l.label} (0)`} /> : (
        <RelatedList key={l.name} list={l} parent={record} rows={numberOf(component, 'rowsToDisplay') || 10} look={lookOf(component, 'relatedListComponentOverride')} showActions={textOf(component, 'showActionBar') !== 'false'} />
      )))}
    </div>
  );
}

/** `Record.Id`: this record. `Record.Lead__c`: the record that lookup holds. */
function useParent(component: ComponentInstance): { readonly object: string; readonly id: string } | null {
  const { record, describe } = usePage();
  const path = (textOf(component, 'parentFieldApiName') || 'Record.Id').replace(/^Record\./, '');
  const session = useSession();
  if (!record) return null;
  if (path === 'Id') return { object: record.object, id: record.id };
  const field = describe?.fields.find((f) => f.name === path || f.relationshipName === path);
  const id = field && record.values[field.name];
  const object = typeof id === 'string' ? session.objects.find((o) => id.startsWith(o.keyPrefix))?.name : undefined;
  return object && typeof id === 'string' ? { object, id } : null;
}

const standardSort = (component: ComponentInstance, list: RelatedListDef): readonly SortItem[] => {
  const field = textOf(component, 'sortFieldAlias');
  const order = textOf(component, 'sortFieldOrder');
  if (!field || field === '__DEFAULT__') return list.sort;
  return [{ field, direction: order === 'Descending' ? 'desc' : 'asc' }];
};
/** Each filter of a related list is kept as the text of a `FilterItem`. */
export function adminFilters(values: readonly string[]): readonly FilterItem[] {
  return values.flatMap((text) => {
    try {
      const { field, operator, value } = JSON.parse(text) as FilterItem;
      return field && operator ? [{ field, operator, value: value ?? null }] : [];
    } catch {
      return [];
    }
  });
}

/** The usual lists, for a page that shows one the page layout does not have. */
function specialList(name: string, parent: string): RelatedListDef | null {
  const label = ({ RelatedActivityList: 'Open Activities', RelatedHistoryList: 'Activity History', RelatedFileList: 'Files', RelatedNoteList: NOTES_TITLE, RelatedEntityHistoryList: 'Field History', RelatedOpportunityHistoryList: 'Stage History' } as Readonly<Record<string, string>>)[name];
  if (name === 'RelatedContactRoleList') return { name, label: 'Contact Roles', object: 'OpportunityContactRole', parentField: 'OpportunityId', columns: ['ContactId', 'Role', 'IsPrimary'], sort: [] };
  return label ? { name, label, object: 'Task', parentField: parent === 'Lead' || parent === 'Contact' ? 'WhoId' : 'WhatId', columns: ['Subject', 'ActivityDate', 'Status', 'OwnerId'], sort: [] } : null;
}

/** "View All" opens the list as the component has it: its columns, order, filters and title. */
const relatedFrom = (page: { readonly object: string; readonly id: string }, component: ComponentInstance): string => [page.object, page.id, component.identifier].join('/');
export function readFrom(from: string | null): { readonly object: string; readonly id: string; readonly identifier: string } | null {
  const [object = '', id = '', identifier = ''] = (from ?? '').split('/');
  return object && id && identifier ? { object, id, identifier } : null;
}

/** The list of a related-list component, with the settings of that component. `lists`: those of the page layout, when the parent is the page's own record. */
export function useListOf(component: ComponentInstance | null, parentObject: string | null, lists: readonly RelatedListDef[] | null): { readonly list: RelatedListDef; readonly filters: readonly FilterItem[] } | null {
  const parentDescribe = useDescribe(component && parentObject);
  const name = component ? textOf(component, 'relatedListApiName') : '';
  const known = lists?.find((l) => l.name === name || l.name.startsWith(`${name}.`));
  const child = parentDescribe?.childRelationships.find((r) => r.relationshipName === name || `${r.object}.${r.field}` === name);
  const childDescribe = useDescribe(known ? null : child?.object ?? null);
  if (!component) return null;
  const list: RelatedListDef | null = known ?? specialList(name, parentObject ?? '') ?? (child && childDescribe ? { name, label: childDescribe.labelPlural, object: child.object, parentField: child.field, columns: [childDescribe.nameField], sort: [] } : null);
  if (!list) return null;
  if (component.componentName !== 'lst:dynamicRelatedList') return { list, filters: [] };
  const fields = valuesOf(component, 'relatedListFieldAliases');
  return {
    list: { ...list, label: textOf(component, 'relatedListLabel') || list.label, ...(fields.length > 0 && { columns: fields }), sort: standardSort(component, list) },
    filters: adminFilters(itemsOf(component, 'adminFilters').map((i) => i.value)),
  };
}

/** Whether `useListOf` can still find the component's list: what it reads is on its way. */
export function useListWaits(component: ComponentInstance | null, parentObject: string): boolean {
  const parent = useDescribeLoad(component && parentObject);
  const name = component ? textOf(component, 'relatedListApiName') : '';
  const child = parent.data?.childRelationships.find((r) => r.relationshipName === name || `${r.object}.${r.field}` === name);
  const list = useDescribeLoad(child?.object ?? null);
  return component !== null && !parent.error && (!parent.data || (child !== undefined && !list.error));
}

function OneRelatedList({ component }: ComponentProps) {
  const { resolved, mode, made, object, record } = usePage();
  const parent = useParent(component);
  const found = useListOf(component, parent?.object ?? null, parent?.object === object ? resolved.relatedLists : null);
  const dynamic = component.componentName === 'lst:dynamicRelatedList';
  if (!found) return mode === 'edit' ? <Card title={textOf(component, 'relatedListLabel') || 'Related List'}><InlineAlert>Choose a related list.</InlineAlert></Card> : null;
  if (made || !parent) return <Card title={`${found.list.label} (0)`} />;
  return (
    <RelatedList parent={parent} rows={numberOf(component, dynamic ? 'maxRecordsToDisplay' : 'rowsToDisplay') || 10} look={lookOf(component, dynamic ? 'relatedListDisplayType' : 'relatedListComponentOverride')}
      showActions={textOf(component, 'showActionBar') !== 'false'} filters={found.filters} list={found.list} from={record ? relatedFrom(record, component) : undefined} />
  );
}

function QuickLinks({ component }: ComponentProps) {
  const { record, made } = usePage();
  const crm = useCrm();
  const session = useSession();
  const links = useLinks();
  const lists = useLayoutLists().filter((l) => objectNamed(session, l.object));
  const counts = useLoad(record && !made ? `${record.id}:${lists.map((l) => l.name).join()}` : null, async () => new Map(await Promise.all(lists.map(async (l) => {
    const total = await crm.query({ object: l.object, fields: ['Id'], filters: filtersOf(l, record!.id), limit: 1, withTotal: true }).then((r) => r.total, () => null);
    return [l.name, total] as const;
  }))));
  if (!record) return null;
  const items = <div className="dl-quick-links">{lists.map((l) => { const n = counts.data?.get(l.name); return <a key={l.name} href={links.related(record.object, record.id, l.name)}><Icon name={iconOr(objectNamed(session, l.object)?.icon ?? '')} size="x-small" />{l.label}{n === null || n === undefined ? '' : ` (${n > 10 ? '10+' : n})`}</a>; })}</div>;
  return flagOf(component, 'hideHeader') ? <Card>{items}</Card> : <Card title="Related List Quick Links">{items}</Card>;
}

export const RELATED: readonly DrawnComponent[] = [
  { name: 'force:relatedListContainer', draw: AllRelatedLists },
  { name: 'force:relatedListSingleContainer', draw: OneRelatedList },
  { name: 'lst:dynamicRelatedList', draw: OneRelatedList },
  { name: 'force:relatedListQuickLinksContainer', draw: QuickLinks },
];
