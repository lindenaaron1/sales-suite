import { useMemo, useState } from 'react';
import { useLoad, useSession } from '../../../sales/api/context';
import { Button, ButtonIcon, DataTable, Icon, Illustration, HomeHeader, InlineAlert, SearchInput, Spinner, VerticalNavigation, type Column, type MenuEntry, type Sort } from '../../../ui';
import type { Design } from '../../engine';
import { DeleteWindow, RenameWindow, VersionsWindow } from '../../designs/windows';
import { useMoment, usePersonName } from '../../frame/context';
import { useReportApi, type ReportItemKind } from '../api';
import { editPath, newPath, To, usePlaces } from '../places';
import { FolderWindow, WORDS } from '../windows/SaveWindow';
import { SubscribeWindow } from '../windows/SubscribeWindow';
import { foldersOf, itemsOf, matches, sectionsOf, showsFolders, titleOf, type Folder, type ListItem, type ViewId } from './sections';
import { useFavorites } from './useFavorites';

type Row = { readonly kind: 'item'; readonly item: ListItem } | ({ readonly kind: 'folder' } & Folder);
type OfOne = { readonly what: 'delete' | 'versions' | 'renameFolder' | 'deleteFolder'; readonly name: string };
type Asked = OfOne | { readonly what: 'subscribe'; readonly name: string } | { readonly what: 'folder' };
const ICONS = { report: 'standard:report', dashboard: 'standard:dashboard' } as const;

/** The Reports tab and the Dashboards tab. */
export function ItemsHome({ kind }: { readonly kind: ReportItemKind }) {
  const api = useReportApi();
  const places = usePlaces();
  const { user } = useSession();
  const person = usePersonName();
  const moment = useMoment();
  const favorites = useFavorites();
  const items = useLoad(`list ${kind}`, () => api.list(kind));
  const known = useLoad(`folders ${kind}`, () => api.folders(kind));
  const subscriptions = useLoad('subscriptions', () => api.subscriptions());
  const [view, setView] = useState<ViewId | null>(null);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<Sort | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const { one } = WORDS[kind];
  const icon = ICONS[kind];
  const all = items.data ?? [];
  // Nothing opened yet: Recent would be empty, so everything is shown.
  const now: ViewId = view ?? (all.some((i) => i.viewedAt) ? 'recent' : 'all');
  const folders = useMemo(() => foldersOf(all, known.data ?? []), [all, known.data]);
  const inFolders = showsFolders(now);
  const isSubscribed = (r: Row): boolean => r.kind === 'item' && (subscriptions.data ?? []).some((s) => s.kind === kind && s.name === r.item.name);
  const hrefOf = (name: string): string => places.view(kind, name);
  const starred = (i: ListItem): boolean => favorites.has(hrefOf(i.name));

  const every: Column<Row>[] = [
    {
      id: 'label', label: inFolders ? 'Name' : `${one} Name`, sortable: true, noMenu: true, width: 260, text: (r) => (r.kind === 'folder' ? r.label : r.item.label),
      render: (r) => (r.kind === 'folder'
        ? <span className="rp-name-cell"><Icon name="utility:open_folder" size="xx-small" title="Folder" /><Button variant="base" onClick={() => setView(`folder:${r.name}`)}>{r.label}</Button></span>
        : <span className="rp-name-cell"><To href={hrefOf(r.item.name)}>{r.item.label}</To></span>),
    },
    { id: 'description', label: 'Description', sortable: true, noMenu: true, minWidth: 190, text: textOf('description'), render: textOf('description') },
    { id: 'folder', label: 'Folder', sortable: true, noMenu: true, width: 140, text: folderOf, render: (r) => (r.kind === 'item' && r.item.folder ? <Button variant="base" onClick={() => setView(`folder:${r.item.folder}`)}>{folderOf(r)}</Button> : folderOf(r)) },
    { id: 'by', label: 'Created By', sortable: true, noMenu: true, width: 130, text: byOf, render: byOf },
    { id: 'on', label: 'Created On', sortable: true, noMenu: true, width: 170, text: (r) => (r.kind === 'item' && r.item.createdAt ? moment(r.item.createdAt) : ''), render: (r) => (r.kind === 'item' && r.item.createdAt ? moment(r.item.createdAt) : '') },
    { id: 'subscribed', label: 'Subscribed', sortable: true, noMenu: true, width: 100, align: 'center', text: (r) => (isSubscribed(r) ? 'Yes' : ''), render: (r) => (isSubscribed(r) ? <Icon name="utility:check" size="xx-small" title="Subscribed" /> : null) },
    {
      id: 'star', label: 'Favorite', noMenu: true, width: 80, align: 'center',
      render: (r) => (r.kind === 'folder' ? null : <ButtonIcon icon={starred(r.item) ? 'utility:favorite' : 'utility:favorite_alt'} size="x-small" label={starred(r.item) ? `Remove ${r.item.label} from your favorites` : `Add ${r.item.label} to your favorites`} aria-pressed={starred(r.item)} onClick={() => favorites.toggle({ href: hrefOf(r.item.name), label: r.item.label, kind: one, icon })} />),
    },
  ];
  const columns = inFolders ? every.filter((c) => ['label', 'description', 'by'].includes(c.id)) : every;
  function textOf(key: 'description') { return (r: Row): string => (r.kind === 'item' ? r.item[key] ?? '' : `${r.count} ${r.count === 1 ? one.toLowerCase() : `${one.toLowerCase()}s`}`); }
  function folderOf(r: Row): string { return r.kind === 'folder' ? '' : r.item.folderLabel ?? ''; }
  function byOf(r: Row): string { const by = r.kind === 'item' ? r.item.createdBy : r.createdBy; return by ? person(by) : ''; }

  const rows: Row[] = inFolders
    ? folders.filter((f) => f.label.toLowerCase().includes(find.trim().toLowerCase())).map((f) => ({ kind: 'folder', ...f }))
    // A search looks at everything, whichever entry is open.
    : itemsOf(all, find.trim() ? 'all' : now, user.id, starred).filter((i) => matches(i, find)).map((item) => ({ kind: 'item', item }));
  if (sort) {
    const column = columns.find((c) => c.id === sort.column);
    const key = (r: Row): string => (sort.column === 'on' && r.kind === 'item' ? r.item.createdAt ?? '' : column?.text?.(r) ?? '');
    rows.sort((a, b) => key(a).localeCompare(key(b), undefined, { numeric: true, sensitivity: 'base' }) * (sort.direction === 'asc' ? 1 : -1));
  }
  const rowActions = (r: Row): readonly MenuEntry[] => (r.kind === 'folder' ? [
    { id: 'open', label: 'Open', onSelect: () => setView(`folder:${r.name}`) },
    { id: 'rename', label: 'Rename', onSelect: () => setAsked({ what: 'renameFolder', name: r.name }) },
    { id: 'delete', label: 'Delete', onSelect: () => setAsked({ what: 'deleteFolder', name: r.name }) },
  ] : [
    { id: 'run', label: kind === 'report' ? 'Run' : 'View', onSelect: () => places.go(hrefOf(r.item.name)) },
    { id: 'subscribe', label: 'Subscribe', onSelect: () => setAsked({ what: 'subscribe', name: r.item.name }) },
    { id: 'edit', label: 'Edit', onSelect: () => places.go(editPath(kind, r.item.name)) },
    { id: 'versions', label: 'Versions', onSelect: () => setAsked({ what: 'versions', name: r.item.name }) },
    { id: 'delete', label: 'Delete', onSelect: () => setAsked({ what: 'delete', name: r.item.name }) },
  ]);
  const title = find.trim() && !inFolders ? 'Search Results' : titleOf(kind, now, folders);
  return (
    <div className="rp-home">
      <div className="rp-home-head">
        <HomeHeader objectLabel={`${one}s`} title={title} status={items.data ? `${rows.length} ${rows.length === 1 ? 'item' : 'items'}` : ''}
          search={<SearchInput label={`Search all ${one.toLowerCase()}s`} placeholder={inFolders ? 'Search all folders...' : `Search all ${one.toLowerCase()}s...`} value={find} onChange={setFind} />}
          actions={<><Button onClick={() => places.go(newPath(kind))}>New {one}</Button><Button onClick={() => setAsked({ what: 'folder' })}>New Folder</Button></>} />
      </div>
      <div className="rp-home-side"><VerticalNavigation label={`${one}s and folders`} current={now.startsWith('folder:') ? 'folders' : now} sections={sectionsOf(kind)} onSelect={(id) => { setView(id as ViewId); setFind(''); setSort(null); }} /></div>
      <div className="rp-home-main">
        {items.error ? <InlineAlert variant="error">{items.error} <Button variant="base" onClick={items.reload}>Try again</Button></InlineAlert> : null}
        <div className="rp-home-table">
          {items.data ? (
            <DataTable label={title} columns={columns} rows={rows} rowId={(r) => (r.kind === 'folder' ? r.name : r.item.name)} sort={sort} onSort={setSort} rowActions={rowActions}
              empty={<Illustration picture="none" title={find ? 'No items match.' : now === 'recent' ? `No recent ${one.toLowerCase()}s` : now === 'starred' ? 'No favorites yet.' : inFolders ? 'No folders here.' : `No ${one.toLowerCase()}s here.`}>{find ? 'Try other words.' : undefined}</Illustration>} />
          ) : items.loading ? <div className="rp-wait"><Spinner /></div> : null}
        </div>
      </div>
      {asked?.what === 'folder' ? <FolderWindow kind={kind} onClose={() => setAsked(null)} onDone={(f) => { setAsked(null); known.reload(); setView(`folder:${f.name}`); }} /> : null}
      {asked?.what === 'subscribe' ? <SubscribeWindow kind={kind} name={asked.name} onClose={() => setAsked(null)} onDone={subscriptions.reload} /> : null}
      {asked && 'name' in asked && asked.what !== 'subscribe' ? <OneWindow kind={asked.what.endsWith('Folder') ? WORDS[kind].folderKind : kind} asked={asked as OfOne} onClose={() => setAsked(null)} onDone={() => { setAsked(null); items.reload(); known.reload(); }} /> : null}
    </div>
  );
}

/** These windows need the whole design, which the lists do not hold. */
function OneWindow({ kind, asked, onClose, onDone }: { readonly kind: Design['kind']; readonly asked: OfOne; readonly onClose: () => void; readonly onDone: () => void }) {
  const api = useReportApi();
  const design = useLoad<Design>(`one ${kind} ${asked.name}`, () => api.designs.design({ kind, name: asked.name })).data;
  if (!design) return null;
  if (asked.what === 'versions') return <VersionsWindow design={design} onClose={onClose} onRestored={onDone} />;
  return asked.what === 'renameFolder' ? <RenameWindow design={design} onClose={onClose} onDone={onDone} /> : <DeleteWindow design={design} onClose={onClose} onDone={onDone} />;
}
