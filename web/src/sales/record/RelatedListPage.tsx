import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecordView, RelatedListDef } from '../../../../packages/platform/src/api.js';
import type { FilterItem } from '../../../../packages/platform/src/contracts.js';
import { allItems, readPage } from '../../../../packages/platform/src/page-engine/index.js';
import { iconOr, InlineAlert, ListHeader } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useChanges, useCrm, useDescribeLoad, useLoad, useObject, useSession } from '../api/context';
import { FilesCard } from '../components/files';
import { HistoryCard } from '../components/history';
import { NotesAndFilesCard } from '../components/notes';
import { filtersOf, readFrom, RecordsTable, RelatedButtons, useListOf, useListWaits } from '../components/related';
import { useLinks } from '../nav/context';
import { hasButton } from '../shell/extensions';
import { usePageTitle } from '../shell/title';
import { Answer, CardStencil, Failed } from '../ui/Stencil';

interface RelatedListPageProps {
  readonly object: string;
  readonly id: string;
  readonly name: string;
  /** The component whose "View All" was clicked. Its record can be another one than the list's: an opportunity's page can show a list of the account. */
  readonly from: string | null;
}
/** One related list of a record on a page of its own ("View All"). */
export function RelatedListPage({ object, id, name, from }: RelatedListPageProps) {
  const crm = useCrm();
  const def = useObject(object);
  const page = useLoad(`${object}/${id}`, () => crm.page({ type: 'record', object, id }));
  const setTitle = usePageTitle();
  const origin = readFrom(from);
  const other = origin && (origin.object !== object || origin.id !== id) ? origin : null;
  const otherPage = useLoad(other && `${other.object}/${other.id}`, () => crm.page({ type: 'record', object: other!.object, id: other!.id }));
  const shownOn = (other ? otherPage : page).data;
  const component = origin && shownOn ? allItems(readPage(shownOn.page.body)).find((item) => item.component?.identifier === origin.identifier)?.component ?? null : null;
  const own = useListOf(component, object, other ? null : page.data?.relatedLists ?? null);
  const waits = useListWaits(component, object) && !own;
  const list = own?.list.name === name ? own.list : page.data?.relatedLists.find((l) => l.name === name);
  const filters = own?.list.name === name ? own.filters : undefined;
  useEffect(() => { setTitle({ title: list?.label ?? null, object }); }, [setTitle, list, object]);
  return (
    <Answer of={page} wait={<CardStencil rows={10} columns={4} />}>{({ record }) => {
      const parent = { object, id };
      const crumbs = <Crumbs object={object} id={id} plural={def?.labelPlural ?? object} name={record?.display[def?.nameField ?? 'Name'] ?? ''} />;
      if (/File|Attachment|ContentDocument/.test(name)) return <div className="dl-stack">{crumbs}<FilesCard recordId={id} rows={200} /></div>;
      if (name === 'RelatedNoteList') return <div className="dl-stack">{crumbs}<NotesAndFilesCard parent={parent} rows={200} title={list?.label} mayAdd={hasButton(list, 'New')} /></div>;
      if (/HistoryList$/.test(name) && name !== 'RelatedHistoryList') return <div className="dl-stack">{crumbs}<HistoryCard record={parent} title={list?.label ?? `${def?.label ?? ''} History`.trim()} rows={200} alone /></div>;
      if (other && !otherPage.data && !otherPage.error) return <CardStencil rows={10} columns={4} />;
      return list ? <Records key={JSON.stringify(list.columns)} list={list} filters={filters} parent={parent} crumbs={crumbs} /> : waits ? <CardStencil rows={10} columns={4} /> : <InlineAlert variant="error">This page does not have that list.</InlineAlert>;
    }}</Answer>
  );
}

function Crumbs({ object, id, plural, name }: { readonly object: string; readonly id: string; readonly plural: string; readonly name: string }) {
  const links = useLinks();
  return <nav aria-label="Breadcrumbs" className="dl-crumbs"><a href={links.list(object)}>{plural}</a><span aria-hidden="true">{' > '}</span><a href={links.record(object, id)}>{name}</a></nav>;
}

const PAGE = 50;
const NONE: readonly FilterItem[] = [];
function Records({ list, filters = NONE, parent, crumbs }: { readonly list: RelatedListDef; readonly filters?: readonly FilterItem[]; readonly parent: { readonly object: string; readonly id: string }; readonly crumbs: React.ReactNode }) {
  const crm = useCrm();
  const session = useSession();
  const about = useDescribeLoad(list.object);
  const [rows, setRows] = useState<readonly RecordView[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const had = useRef(rows);
  had.current = rows;
  const nameField = about.data?.nameField;
  const load = useCallback(async (more: boolean) => {
    if (!nameField) return;
    const mine = ++turn.current;
    try {
      const got = await crm.query({ object: list.object, fields: [...new Set([nameField, ...list.columns])], filters: [...filtersOf(list, parent.id), ...filters], sort: list.sort, offset: more ? had.current.length : 0, limit: more ? PAGE : Math.max(PAGE, had.current.length), withTotal: true });
      if (mine !== turn.current) return;
      setRows((r) => (more ? [...r, ...got.records] : got.records));
      setTotal(got.total);
      setError(null);
    } catch (e) {
      if (mine === turn.current) setError(messageOf(e));
    }
  // The list and its filters are made anew on every draw when they come from a component.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crm, JSON.stringify([list, filters]), parent.id, nameField]);
  useEffect(() => { void load(false); }, [load]);
  useChanges([{ object: list.object, id: '*' }], () => void load(false));
  return (
    <div className="dl-list">
      <div className="slds-card dl-list-card">
        <div className="dl-crumbs-box">{crumbs}</div>
        <ListHeader icon={iconOr(objectNamed(session, list.object)?.icon ?? '')} objectLabel="" title={list.label} status={total === null ? '' : `${total > rows.length ? `${rows.length}+` : total} ${total === 1 ? 'item' : 'items'}`}
          actions={<RelatedButtons list={list} parent={parent} />} />
        {about.error ? <Failed of={about} /> : error && <Failed of={{ error, reload: () => void load(false) }} />}
        <div className="dl-list-body"><div className="dl-list-main"><RecordsTable list={list} records={rows} height="100%" onEnd={() => { if (total !== null && rows.length < total) void load(true); }} /></div></div>
      </div>
    </div>
  );
}
