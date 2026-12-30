import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { ActionView, DescribeView, ListViewsView } from '../../../../packages/platform/src/api.js';
import type { Design, SortItem } from '../../../../packages/platform/src/contracts.js';
import { PartOfPage, usePart, useUnsaved } from '../../lib/unsaved';
import { ActionBar, ButtonIcon, Illustration, ListHeader, MenuButton, SearchInput, SplitView, iconOr, inSentence, timeAgo, useToast, type MenuEntry } from '../../ui';
import { isConflict, messageOf } from '../api/client';
import { mayPress } from '../../lib/rights';
import { useAllowed, useButtonText, useCrm, useDescribe, useLoad, useNewDesigns, useObject, useSession } from '../api/context';
import { labelOf } from '../fields/kinds';
import { wordsAt } from '../fields/words';
import { useNavigation } from '../nav/context';
import { useActions } from '../record/actions';
import { hasOwner } from '../record/give';
import { RecordPage } from '../record/RecordPage';
import { useExtensions } from '../shell/extensions';
import { keep, kept } from '../ui/kept';
import { CardStencil, Failed } from '../ui/Stencil';
import { bodyOf, filterPart, notSearched, rowsAtOnce, sameFilters, statusLine, toJson, type Display, type ListBody } from './body';
import { ChartsPanel } from './ChartsPanel';
import { emptyWords } from './empty';
import { FiltersPanel } from './FiltersPanel';
import { usualCharts, usualKanban, type KanbanSettings, type ListChart } from './groups';
import { KanbanList } from './KanbanList';
import { ListPicker, titleOf } from './ListPicker';
import { ListTable } from './ListTable';
import { CHANGED_ELSEWHERE, ListWindow, type ListWindowKind } from './ListWindows';
import { useList, type OpenList } from './use-list';
import { useWhose, whoseFilters, whoseKey, WhoseMenu, whoseWords, type Whose, type WhoseChoice } from './whose';

/** The person's choice, then the pinned list, then the recently viewed one. While nothing was viewed (`seen`) that one is empty, and "All ..." opens. */
export function firstList(views: ListViewsView, asked: string | null, seen = true): string | null {
  const has = (name: string | null | undefined): name is string => views.lists.some((l) => l.name === name);
  if (has(asked)) return asked;
  if (has(views.pinned)) return views.pinned;
  const recent = views.lists.find((l) => /^RecentlyViewed/.test(l.name));
  if (recent && seen) return recent.name;
  const starting = (word: RegExp) => views.lists.filter((l) => word.test(l.name)).sort((a, b) => a.name.length - b.name.length)[0];
  return (starting(/^All/) ?? starting(/^Open/) ?? views.lists.find((l) => l !== recent) ?? recent)?.name ?? null;
}

/** An object's tab: its list views as a table, a Kanban board or a split view. */
export function ListPage({ object, name }: { readonly object: string; readonly name: string | null }) {
  const crm = useCrm();
  const def = useObject(object);
  const describe = useDescribe(object);
  const views = useLoad(`lists:${object}`, () => crm.lists(object));
  useNewDesigns(views.reload);
  // Asked once: the list doesn't change under the person's hands when they open a first record.
  const seen = useLoad(name === null ? `seen:${object}` : null, () => crm.recent(object).then((records) => records.length > 0, () => true));
  const { links, go } = useNavigation();
  const [fresh, setFresh] = useState<string | null>(null);
  const whose = useWhose(object);
  const waits = whose.waits || (name === null && views.data?.pinned === null && seen.data === null);
  const current = views.data && firstList(views.data, name, seen.data ?? true);
  if (views.error) return <Failed of={views} />;
  if (!def || !describe || !views.data || waits) return <CardStencil rows={12} columns={5} />;
  if (!current) return <div className="slds-card dl-list-none"><Illustration title={`There are no list views of ${inSentence(def.labelPlural)} yet.`} /></div>;
  return (
    <OpenListPage key={`${object}/${current}`} object={object} name={current} describe={describe} views={views.data} whose={whose} startWithFilters={fresh === current} onViews={views.reload}
      onOpen={(to, isNew) => { setFresh(isNew ? to : null); go(links.list(object, to)); }} />
  );
}

interface OpenListPageProps {
  readonly object: string;
  readonly name: string;
  readonly describe: DescribeView;
  readonly views: ListViewsView;
  readonly whose: WhoseChoice;
  readonly startWithFilters: boolean;
  readonly onViews: () => void;
  readonly onOpen: (name: string, isNew: boolean) => void;
}

/** Filters that were changed in the panel. They outlive it, also when another display is chosen. */
interface FilterDraft {
  readonly body: ListBody;
  /** The version of the list they were changed on; null once the person knows of a newer one. */
  readonly on: number | null;
  /** Saved as this version, which the page has yet to read. */
  readonly saved?: number;
}

function useKept<T>(key: string, usual: T): readonly [T, (value: T) => void] {
  const { user } = useSession();
  const [value, setValue] = useState<T>(() => kept<T>(user.id, key) ?? usual);
  return [value, (next) => { setValue(next); keep(user.id, key, next); }];
}

function OpenListPage({ object, name, describe, views, whose: { choices, below }, startWithFilters, onViews, onOpen }: OpenListPageProps) {
  const crm = useCrm();
  const toast = useToast();
  const session = useSession();
  const words = useButtonText();
  const def = useObject(object)!;
  const { run, owner } = useActions();
  const allowed = useAllowed();
  const { links, go } = useNavigation();
  const extensions = useExtensions();
  const sortKey = `list-sort:${object}/${name}`;
  const [chosenWhose, setWhose] = useKept<Whose | null>(whoseKey(object), null);
  const owned = hasOwner(describe);
  // "My ..." and "Recently Viewed" say themselves whose records they show.
  const [ownScope, setOwnScope] = useState(false);
  const narrows = owned && !ownScope && choices.length > 0;
  const whose: Whose = narrows && chosenWhose && choices.includes(chosenWhose) ? chosenWhose : 'all';
  const narrowed = useMemo(() => whoseFilters(whose, session.user.id, below), [whose, session.user.id, below]);
  const [display, setDisplay] = useKept<Display>(`list-display:${object}`, views.settings.display);
  const list = useList(object, name, rowsAtOnce(name, display), { start: kept<readonly SortItem[]>(session.user.id, sortKey) ?? [], onChange: (next) => keep(session.user.id, sortKey, next.length ? next : null) }, narrowed);
  const { result } = list;
  // Somebody else, or an AI, may change this list while it is open.
  useNewDesigns(list.reload);
  const [widths, setWidths] = useKept<Readonly<Record<string, number>> | null>(`list-widths:${object}/${name}`, null);
  const [charts, setCharts] = useKept<readonly ListChart[] | null>(`list-charts:${object}`, null);
  const [kanban, setKanban] = useKept<KanbanSettings | null>(`list-kanban:${object}`, null);
  const [panel, setPanel] = useState<'filters' | 'charts' | 'details' | null>(startWithFilters ? 'filters' : null);
  const [ticked, setSelected] = useState<string[]>([]);
  // A row can leave the list while it is ticked, for example after a mass edit.
  const selected = useMemo(() => {
    const here = new Set(list.records.map((r) => r.id));
    return ticked.filter((id) => here.has(id));
  }, [ticked, list.records]);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<{ readonly kind: ListWindowKind; readonly body?: ListBody } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [text, setText] = useState('');
  const design = result?.list ?? null;
  const body = useMemo(() => (design ? bodyOf(design.body) : null), [design]);
  const [changed, setChanged] = useState<FilterDraft | null>(null);
  const filters = changed && !(changed.saved !== undefined && design && design.version >= changed.saved) ? changed : null;
  const refiltered = filters !== null && filters.saved === undefined && body !== null && !sameFilters(filters.body, body);
  const forgetFilters = useUnsaved(refiltered);
  const table = usePart();
  const recent = body?.filterScope === 'RecentlyViewed';
  const scoped = recent || body?.filterScope === 'Mine';
  useEffect(() => { if (body) setOwnScope(scoped); }, [body, scoped]);
  const settings = kanban ?? usualKanban(describe, views.settings);
  const isEvents = object === 'Event';
  const shown: Display = isEvents || (display === 'kanban' && !settings) ? 'table' : display;
  const mine = views.lists.find((l) => l.name === name);
  const mayChange = design !== null && !recent;
  const [sort] = list.sort;
  const sorted = sort?.field ?? body?.sortField ?? (shown === 'kanban' ? settings!.summarizeBy : null);

  const pin = async (): Promise<void> => {
    try {
      await crm.listPin(object, name, true);
      toast({ variant: 'success', title: `${design?.label ?? 'The list'} was pinned.` });
      onViews();
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  const saveFilters = async (next: ListBody): Promise<string | null> => {
    try {
      const { version } = await crm.listSave(object, name, { label: design!.label, body: toJson({ ...body!, ...filterPart(next) }), shared: true, version: filters?.on ?? design!.version });
      setChanged({ body: next, on: null, saved: version });
      list.reload();
      toast({ variant: 'success', title: 'List view updated.' });
      return null;
    } catch (error) {
      if (isConflict(error)) {
        setChanged({ body: next, on: null });
        list.reload();
        return CHANGED_ELSEWHERE;
      }
      return messageOf(error);
    }
  };
  const query = { sort: list.sort, search: list.search, ...(narrowed.length > 0 && { filters: narrowed }) };
  const Export = allowed.may(object, 'export') ? extensions.exportWindow : undefined;
  // The standard buttons stand before those made in the App Builder.
  const buttons = (result?.buttons ?? []).filter((a) => mayPress(allowed, a, object)).sort((a, b) => Number(a.type !== 'standard') - Number(b.type !== 'standard'));
  const split = shown === 'split';
  const gear: readonly MenuEntry[] = [
    { id: 'new', label: 'New', onSelect: () => setOpen({ kind: 'new' }) },
    { id: 'clone', label: 'Clone', disabled: !design || recent, onSelect: () => setOpen({ kind: 'clone' }) },
    { id: 'rename', label: 'Rename', disabled: !mayChange, onSelect: () => setOpen({ kind: 'rename' }) },
    { id: 'fields', label: 'Select Fields to Display', disabled: !mayChange, onSelect: () => setOpen({ kind: 'fields' }) },
    { id: 'delete', label: 'Delete', disabled: !mayChange, onSelect: () => setOpen({ kind: 'delete' }) },
    shown === 'kanban' ? { id: 'kanban', label: 'Kanban Settings', onSelect: () => setOpen({ kind: 'kanban' }) } : { id: 'widths', label: 'Reset Column Widths', disabled: !widths, onSelect: () => setWidths(null) },
    ...(Export ? [{ type: 'divider' } as const, { id: 'export', label: 'Export', disabled: !design, onSelect: () => setExporting(true) }] : []),
    ...((more) => (more.length ? [{ type: 'divider' } as const, ...more] : []))(extensions.listActions?.({ object, name, query, ids: selected }) ?? []),
  ];
  const displays: readonly MenuEntry[] = isEvents ? [
    { id: 'table', label: 'Table', rightIcon: 'utility:table', checked: true },
    { id: 'calendar', label: 'Calendar', rightIcon: 'utility:event', checked: false, onSelect: () => go(links.calendar()) },
  ] : ([['table', 'Table', 'utility:table'], ['kanban', 'Kanban', 'utility:kanban'], ['split', 'Split View', 'utility:side_list']] as const)
    .map(([id, label, icon]) => ({ id, label, rightIcon: icon, checked: shown === id, disabled: id === 'kanban' && !settings, onSelect: () => { if (id !== shown) table.ask(() => setDisplay(id)); } }));
  const target = { object, ids: selected, record: null };
  const withRows = (then: () => void): void => {
    if (selected.length === 0) toast({ variant: 'error', title: 'Select at least one record and try again.' });
    else then();
  };
  const press = (action: ActionView): void => (needsRows(action) ? withRows(() => run(action, target)) : run(action, target));
  const giving = !allowed.team || !owned || !allowed.may(object, 'edit') || shown === 'kanban' ? [] : [
    { id: 'team-owner', label: 'Change Owner', onSelect: () => withRows(() => owner(object, selected)) },
    ...(object === 'Lead' && allowed.program.transfer ? [{ id: 'team-in-turn', label: 'Give Out in Turn', onSelect: () => withRows(() => owner(object, selected, true)) }] : []),
  ];
  const editable = result?.columns.some((c) => c.editable) ?? false;
  const tip = notSearched(result?.columns ?? []);
  const search = <SearchInput className="dl-list-search" label="Search this list..." placeholder="Search this list..." tip={tip} value={text} onChange={(t) => { setText(t); if (!t) list.setSearch(''); }} onSearch={(t) => list.setSearch(t.trim())} />;
  // A board has no rows to tick.
  const pressed = [...buttons.filter((a) => shown !== 'kanban' || !needsRows(a)).map((a) => ({ id: a.name, label: isEvents && a.target === 'New' ? words('NewEvent') : a.label, onSelect: () => press(a) })), ...giving];
  const toggle = (which: NonNullable<typeof panel>, icon: 'utility:display_text' | 'utility:chart' | 'utility:filterList', [show, hide]: readonly [string, string], disabled = false) => (
    <ButtonIcon icon={icon} label={panel === which ? hide : show} variant="border-filled" disabled={disabled} selected={panel === which} onClick={() => setPanel(panel === which ? null : which)} />
  );
  const displayMenu = <MenuButton icon={shown === 'kanban' ? 'utility:kanban' : split ? 'utility:side_list' : 'utility:table'} label="Select list display" more variant={split ? 'bare' : 'border-filled'} items={displays} />;
  const whoseMenu = narrows && <WhoseMenu value={whose} choices={choices} onChange={(next) => table.ask(() => { setSelected([]); setWhose(next === 'all' ? null : next); })} />;
  const header = (
    <ListHeader icon={iconOr(def.icon)} objectLabel={split ? undefined : def.labelPlural} title={titleOf(name, design?.label ?? mine?.label ?? '')} pinned={mine?.pinned} onPin={() => void pin()}
      picker={(title) => <ListPicker title={title} views={views} current={name} onPick={(to) => onOpen(to, false)} />}
      status={result && body && <Status list={list} body={body} describe={describe} sorted={sorted} plural={def.labelPlural} selected={selected.length} short={split} whose={whoseWords(whose, inSentence(def.labelPlural))} />}
      actions={pressed.length > 0 && (split ? <MenuButton icon="utility:down" label="Show more actions" items={pressed} /> : <ActionBar label={`${def.labelPlural} actions`} visible={5} actions={pressed} />)}
      controls={split ? <>{displayMenu}<ButtonIcon icon="utility:refresh" label="Refresh" onClick={list.reload} />{whoseMenu}{search}</> : (
        <>
          {whoseMenu}
          {search}
          <MenuButton icon="utility:settings" label="List View Controls" more variant="border-filled" items={gear} />
          {displayMenu}
          <ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" onClick={list.reload} />
          {shown === 'table' && <ButtonIcon icon="utility:edit" label="Edit List" variant="border-filled" disabled={!editable} selected={editing} onClick={() => setEditing(!editing)} />}
          <span className="slds-button-group" role="group">
            {shown === 'kanban' && toggle('details', 'utility:display_text', ['Show more details', 'Hide details'])}
            {toggle('charts', 'utility:chart', ['Show charts', 'Hide charts'], recent)}
            {toggle('filters', 'utility:filterList', ['Show filters', 'Hide filters'], recent)}
          </span>
        </>
      )} />
  );
  const visit = query;
  const side = body && design && (panel === 'filters' && !recent
    ? <FiltersPanel describe={describe} body={body} locked={result?.filtersLocked === true} onSave={mayChange ? saveFilters : null}
        kept={{ draft: filters?.body ?? null, onDraft: (next) => setChanged(next && { body: next, on: refiltered ? filters.on : filters?.saved ?? design.version }) }} onSaveAs={(next) => setOpen({ kind: 'clone', body: next })} onClose={() => setPanel(null)} />
    : panel === 'charts' ? <ChartsPanel describe={describe} body={body} visit={visit} charts={charts ?? usualCharts(describe, views.settings)} onChange={setCharts} onClose={() => setPanel(null)} /> : null);
  const empty = <EmptyList plural={def.labelPlural} searched={list.search !== ''} recent={recent} tip={tip} words={emptyWords(inSentence(def.labelPlural), body, buttons, whose !== 'all')} />;
  return (
    <div className="dl-list">
      <PartOfPage part={table.part}>{shown === 'split' ? <SplitList list={list} describe={describe} header={header} sortLabel={sorted ? labelOf(describe, sorted) : recent ? 'Recently Viewed' : undefined} descending={(!sorted && recent) || (sort?.direction ?? (body?.sortOrder === 'Desc' ? 'desc' : 'asc')) === 'desc'} plural={def.labelPlural} ticked={selected} onTicked={setSelected} /> : (
        <div className="slds-card dl-list-card">
          {header}
          {list.error && <Failed of={list} />}
          <div className="dl-list-body">
            <div className="dl-list-main">
              {shown === 'kanban' && body && settings ? <KanbanList describe={describe} body={body} only={recent ? list.records.map((r) => r.id) : null} visit={visit} settings={settings} onDetailsClose={panel === 'details' ? () => setPanel(null) : null} />
                : <div className={editing ? 'dl-list-table-box dl-list-table-box_editing' : 'dl-list-table-box'}><ListTable list={list} object={object} label={design?.label ?? def.labelPlural} selected={selected} onSelectedChange={setSelected} widths={widths ?? result?.list.body['widths'] as Record<string, number> | undefined} onWidthsChange={setWidths} height="100%" empty={empty} /></div>}
            </div>
            {side}
          </div>
        </div>
      )}</PartOfPage>
      {exporting && Export && design && <Suspense fallback={null}><Export object={object} title={design.label} source={{ list: { object, name, query } }} total={list.total} selected={selected} onClose={() => setExporting(false)} /></Suspense>}
      {open && design && body && settings !== undefined && (
        <ListWindow kind={open.kind} describe={describe} list={design as Design} body={open.body ?? body} kanban={settings ?? { groupBy: '', summarizeBy: null }} onKanban={setKanban} onClose={() => setOpen(null)}
          onStale={list.reload} onSaved={(to, isNew) => { onViews(); if (open.body) forgetFilters(); if (isNew) onOpen(to, true); else list.reload(); }} onDeleted={() => { forgetFilters(); onViews(); onOpen(views.lists.find((l) => /^RecentlyViewed/.test(l.name))?.name ?? '', false); }} />
      )}
    </div>
  );
}

const ON_ROWS = new Set(['AddToCampaign', 'AssignLabel', 'ChangeStatus', 'SendEmail', 'AddToActionableList']);
const needsRows = (action: ActionView): boolean => (action.type === 'standard' && ON_ROWS.has(action.target)) || action.type === 'quickAction';

function Status({ list, body, describe, sorted, plural, selected, short, whose }: { readonly list: OpenList; readonly body: ListBody; readonly describe: DescribeView; readonly sorted: string | null; readonly plural: string; readonly selected: number; readonly short: boolean; readonly whose: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const updated = timeAgo(list.updated);
  const whole = statusLine({ shown: list.records.length, total: list.total, sort: sorted && labelOf(describe, sorted), body, describe, plural, updated, whose });
  const line = short ? whole.replace(/ • .* • /, ' • ') : whole;
  return <>{selected > 0 ? `${selected} ${selected === 1 ? 'item' : 'items'} selected • ` : ''}{line}</>;
}

function EmptyList({ plural, searched, recent, tip, words }: { readonly plural: string; readonly searched: boolean; readonly recent: boolean; readonly tip: string | undefined; readonly words: ReturnType<typeof emptyWords> }) {
  if (searched) return <Illustration picture="assistant" title="No items to display.">{tip ?? 'Check the spelling, or search for something else.'}</Illustration>;
  if (recent) return <Illustration title={`${plural} that you've viewed recently show here.`}>Choose a different list view to see more {inSentence(plural)}.</Illustration>;
  return <Illustration title={words.title}>{words.text}</Illustration>;
}

interface SplitListProps {
  readonly list: OpenList;
  readonly describe: DescribeView;
  readonly header: React.ReactNode;
  readonly sortLabel?: string;
  readonly descending: boolean;
  readonly plural: string;
  readonly ticked: readonly string[];
  readonly onTicked: (ids: string[]) => void;
}
/** The list's first four columns in two lines, with the opened record beside them. */
function SplitList({ list, describe, header, sortLabel, descending, plural, ticked, onTicked }: SplitListProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const close = useCallback(() => setPicked(null), []);
  const beside = usePart();
  const [open, setOpen] = useState(true);
  const [a = describe.nameField, b, c, d] = (list.result?.columns ?? []).map((column) => column.field);
  return (
    <SplitView label={plural} header={header} open={open} onOpenChange={setOpen} sortLabel={sortLabel} sortDirection={descending ? 'desc' : 'asc'} loading={list.loading} onEnd={list.more} selected={picked} onSelect={(id) => { if (id !== picked) beside.ask(() => setPicked(id)); }}
      ticked={ticked} onTickedChange={onTicked}
      rows={list.records.map((r) => ({ id: r.id, title: wordsAt(r, a) || r.display[describe.nameField] || '(no name)', ...(b && { topRight: wordsAt(r, b) }), ...(c && { line: wordsAt(r, c) }), ...(d && { bottomRight: wordsAt(r, d) }) }))}>
      {picked ? <PartOfPage part={beside.part}><RecordPage key={picked} object={describe.name} id={picked} inside onGone={close} /></PartOfPage> : <div className="dl-split-none"><Illustration size="large" title="No record selected">Open a record from the list to get started.</Illustration></div>}
    </SplitView>
  );
}
