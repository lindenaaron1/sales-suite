import { useMemo, useState } from 'react';
import { fieldNamed } from '../../sales/api/context';
import { HtmlValue } from '../../sales/fields/FieldValue';
import { labelOf, typeOf } from '../../sales/fields/kinds';
import { isHtml, wordsAt } from '../../sales/fields/words';
import { filterPart, filtersProblem, sameFilters, specOf, statusLine, type ListBody } from '../../sales/lists/body';
import { draftText } from '../../sales/lists/cells';
import { FiltersPanel } from '../../sales/lists/FiltersPanel';
import { Button, ButtonIcon, Card, DataTable, Icon, iconOr, Illustration, InlineAlert, ListHeader, MenuButton, timeAgo, useArea, useToast, type Column, type MenuEntry } from '../../ui';
import { messageOf, type OpenDesign } from '../api/client';
import { partName } from '../designs/names';
import { LockedNotice, VersionsWindow } from '../designs/windows';
import type { DescribeView, JsonObject, ObjectDef, RecordView } from '../engine';
import { useApi, useCrm, useDescribe, useDesigns, useLoad } from '../frame/context';
import { useGo, useUnsaved } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { Opened, SaveError, useGoSaved, useOpenDesign } from '../objects/shared';
import { isRecent } from './Lists';
import { DeleteListWindow, FieldsWindow, NewListWindow, RenameListWindow } from './Windows';

const SAMPLE_ROWS = 50;
/** The server can't sort by these. */
const NOT_SORTABLE = new Set(['longtextarea', 'richtext', 'multipicklist', 'encryptedstring', 'address', 'location']);

type Open = { readonly what: 'new' | 'rename' | 'fields' | 'delete' | 'versions' } | { readonly what: 'clone'; readonly body: ListBody };
type OwnDraft = Pick<ListBody, 'sortField' | 'sortOrder' | 'widths'>;
const withoutBlanks = (body: ListBody): JsonObject => Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as JsonObject;

export function ListEditor({ object, name }: { readonly object: ObjectDef; readonly name: string }) {
  const loaded = useOpenDesign<ListBody>({ kind: 'listView', name: `${object.name}.${name}` });
  const describe = useDescribe(object.name);
  return <Opened of={loaded}>{(design) => (describe ? <Editor key={design.id} object={object} opened={design} describe={describe} onRestored={loaded.reload} /> : null)}</Opened>;
}

interface EditorProps {
  readonly object: ObjectDef;
  readonly opened: OpenDesign<ListBody>;
  readonly describe: DescribeView;
  readonly onRestored: () => void;
}
/** One list view as its own page shows it: the first records, the filters beside them, and the List View Controls. Sort and widths wait for Save. */
function Editor({ object, opened, describe, onRestored }: EditorProps) {
  const go = useGo();
  const goSaved = useGoSaved();
  const toast = useToast();
  const api = useApi();
  const crm = useCrm();
  const { timeZone } = useArea();
  const lists = useDesigns<ListBody>('listView', object.name);
  const [state, setState] = useState(opened);
  const design = opened.version > state.version ? opened : state;
  const [own, setOwn] = useState<OwnDraft>({});
  const [draft, setDraft] = useState<ListBody | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [filters, setFilters] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clear = (): void => setError(null);
  // A list saved without an order goes by the name, as on its own page in Sales.
  const body = useMemo<ListBody>(() => ({ ...design.body, ...(!design.body.sortField && !isRecent(design) && { sortField: describe.nameField, sortOrder: 'Asc' as const }), ...own }), [design, own, describe.nameField]);
  const refiltered = draft !== null && !sameFilters(draft, body);
  // The open panel has a Save of its own.
  const dirty = Object.keys(own).length > 0 || (refiltered && !filters);
  useUnsaved(dirty || refiltered);
  const recent = isRecent(design);
  const fixed = design.locked || recent;
  // A list with a locked part can't be renamed, made private or deleted as a whole.
  const kept = fixed || Boolean(design.lockedParts?.length);
  const lockedFilters = design.lockedParts?.find((p) => p.path.startsWith('filters'))?.reason ?? null;
  const columnNames = useMemo(() => body.columns ?? [], [body.columns]);

  const spec = specOf(object.name, body, { sort: [], search: '' }, ['Id', describe.nameField, ...columnNames]);
  const rows = useLoad(`list ${JSON.stringify([spec, recent])}`, async () => {
    const answer = recent ? { records: await crm.recent(object.name), total: null } : await crm.query({ ...spec, limit: SAMPLE_ROWS });
    return { records: answer.records.slice(0, SAMPLE_ROWS), total: answer.total ?? answer.records.length, at: Date.now() };
  });

  /** Saves the whole list with `part` in it. The answer is what went wrong. */
  const store = async (part: Partial<ListBody>): Promise<string | null> => {
    setBusy(true);
    try {
      const { design: saved } = await api.save({ kind: 'listView', name: design.name, label: design.label, body: withoutBlanks({ ...body, ...part }), baseVersion: design.version, summary: '' });
      setState({ ...design, ...saved, body: saved.body as unknown as ListBody });
      setOwn({});
      if ('filters' in part) setDraft(null);
      toast({ variant: 'success', title: 'List view updated.' });
      return null;
    } catch (e) {
      return messageOf(e);
    } finally {
      setBusy(false);
    }
  };
  const storeOwn = async (part: Partial<ListBody>, then?: () => void): Promise<void> => {
    const problem = await store(part);
    setError(problem);
    if (!problem) then?.();
  };
  const saveAll = (): void => {
    const problem = draft && filtersProblem(draft);
    if (problem) setError(problem);
    else void storeOwn(draft ? filterPart(draft) : {});
  };
  const taken = (next: { readonly name: string }): void => { setOpen(null); lists.reload(); if (next.name === design.name) onRestored(); else goSaved(pathTo('list-views', object.name, partName(next.name))); };

  const columns = columnNames.map((path): Column<RecordView> => {
    const field = fieldNamed(describe, path);
    const text = (r: RecordView): string => (isHtml(r, path) ? wordsAt(r, path) : r.display[path] || (field ? draftText(field, r.values[path], timeZone) : String(r.values[path] ?? '')));
    const render = (r: RecordView) => (isHtml(r, path) ? <HtmlValue html={r.display[path] ?? ''} /> : text(r));
    return { id: path, label: labelOf(describe, path).replace(/ ID$/, ''), cellAlign: field && typeOf(field) === 'date' ? 'right' : undefined, sortable: !fixed && !(field && NOT_SORTABLE.has(typeOf(field))), text, render };
  });
  const entry = (what: Exclude<Open['what'], 'clone'>, label: string, disabled = false): MenuEntry => ({ id: what, label, disabled, onSelect: () => { clear(); setOpen({ what }); } });
  const gear: readonly MenuEntry[] = [
    { type: 'header', label: 'List View Controls' }, entry('new', 'New'), { id: 'clone', label: 'Clone', disabled: recent, onSelect: () => setOpen({ what: 'clone', body }) }, entry('rename', 'Rename', kept),
    entry('fields', 'Select Fields to Display', fixed), entry('delete', 'Delete', kept), { id: 'widths', label: 'Reset Column Widths', disabled: fixed || !Object.keys(body.widths ?? {}).length, onSelect: () => setOwn((o) => ({ ...o, widths: undefined })) },
    { type: 'divider' }, entry('versions', 'Versions'),
  ];
  const sort = body.sortField && !recent ? { column: body.sortField, direction: body.sortOrder === 'Desc' ? 'desc' as const : 'asc' as const } : null;
  const status = rows.data ? statusLine({ shown: rows.data.records.length, total: rows.data.total, sort: sort && labelOf(describe, sort.column), body, describe, plural: object.labelPlural, updated: timeAgo(rows.data.at) }) : '';
  const close = (): void => setOpen(null);
  return (
    <div className="lv-page">
      <Card flush className="lv-card">
        <ListHeader icon={iconOr(object.icon, 'standard:entity')} objectLabel={object.labelPlural} title={design.label} status={status}
          lists={[...lists.data ?? []].sort((a, b) => a.label.localeCompare(b.label)).map((l) => ({ id: l.name, label: l.label, checked: l.name === design.name, onSelect: () => { if (l.name !== design.name) go(pathTo('list-views', object.name, partName(l.name))); } }))}
          actions={dirty ? <><Button disabled={busy} onClick={() => { setOwn({}); setDraft(null); clear(); }}>Cancel</Button><Button variant="brand" disabled={busy} onClick={saveAll}>Save</Button></> : null}
          controls={(
            <>
              <MenuButton icon="utility:settings" label="List View Controls" more variant="border-filled" width="medium" items={gear} />
              <ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" onClick={rows.reload} />
              <ButtonIcon icon="utility:filterList" label={filters ? 'Hide filters' : 'Show filters'} variant="border-filled" disabled={recent} selected={filters && !recent} onClick={() => setFilters(!filters)} />
            </>
          )} />
        {design.locked ? <div className="lb-intro"><LockedNotice design={design} /></div> : null}
        {recent ? <div className="lb-intro"><InlineAlert variant="info">This list shows what each person opened last, so it has no filters or sorting. It can't be changed.</InlineAlert></div> : null}
        {lockedFilters ? <div className="lb-intro"><InlineAlert variant="info"><Icon name="utility:lock" size="xx-small" title="Locked" /> The filters of this list can't be changed. {lockedFilters}</InlineAlert></div> : null}
        {open?.what === 'fields' ? null : <SaveError error={error} />}
        <div className="lv-body">
          <div className="lv-table">
            {rows.error ? <InlineAlert variant="error">{rows.error}</InlineAlert> : null}
            <DataTable<RecordView> label={design.label} columns={columns} rows={rows.data?.records ?? []} rowId={(r) => r.id} rowNumbers height="100%" loading={rows.loading} empty={<Illustration title="No items to display." />}
              sort={sort} onSort={fixed ? undefined : (s) => setOwn((o) => ({ ...o, sortField: s.column, sortOrder: s.direction === 'desc' ? 'Desc' : 'Asc' }))} widths={body.widths} onWidthsChange={fixed ? undefined : (widths) => setOwn((o) => ({ ...o, widths }))} />
          </div>
          {filters && !recent ? (
            <FiltersPanel describe={describe} body={body} locked={design.locked || lockedFilters !== null} onSaveAs={(next) => setOpen({ what: 'clone', body: { ...body, ...filterPart(next) } })} onClose={() => setFilters(false)}
              kept={{ draft, onDraft: setDraft }} onSave={(next) => store(filterPart(next))} />
          ) : null}
        </div>
      </Card>
      {open?.what === 'new' ? <NewListWindow object={object.name} describe={describe} from={{ label: '', body }} onClose={close} onDone={taken} /> : null}
      {open?.what === 'clone' ? <NewListWindow clone object={object.name} describe={describe} from={{ label: design.label, body: open.body }} onClose={close} onDone={taken} /> : null}
      {open?.what === 'rename' ? <RenameListWindow list={design} onClose={close} onDone={taken} /> : null}
      {open?.what === 'fields' ? <FieldsWindow describe={describe} columns={columnNames} busy={busy} error={error} onClose={close} onSave={(next) => void storeOwn({ columns: next }, close)} /> : null}
      {open?.what === 'delete' ? <DeleteListWindow list={design} onClose={close} onDone={() => goSaved(pathTo('list-views', object.name))} /> : null}
      {open?.what === 'versions' ? <VersionsWindow design={design} onClose={close} onRestored={() => { close(); setOwn({}); setDraft(null); onRestored(); }} /> : null}
    </div>
  );
}
