import { useEffect, useRef, useState } from 'react';
import type { RecycleBinView } from '../../../../packages/platform/src/api.js';
import { Button, DataTable, formatDateTime, Illustration, ListHeader, SearchInput, useArea, useToast, type Column } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { tabLabel } from '../nav/tabs';
import { CardStencil, Failed } from '../ui/Stencil';
import { usePageTitle } from './title';

type Item = RecycleBinView['items'][number];
const PAGE = 2000;
const keyOf = (item: Item): string => `${item.object}/${item.id}`;

/** What was deleted in the last 15 days, to be put back. */
export function RecycleBinPage() {
  const crm = useCrm();
  const session = useSession();
  const tell = useTellChanges();
  const toast = useToast();
  const { timeZone } = useArea();
  const setTitle = usePageTitle();
  const title = tabLabel(useSession(), 'standard-RecycleBin', 'Recycle Bin');
  useEffect(() => { setTitle({ title }); }, [setTitle, title]);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(PAGE);
  const bin = useLoad(`${show} ${search}`, () => crm.recycleBin(search, show));
  // "Show more" keeps the rows that are there, and the place in the list, until the longer list has come.
  const last = useRef<{ readonly of: string; readonly data: RecycleBinView } | null>(null);
  if (bin.data) last.current = { of: search, data: bin.data };
  const data = bin.data ?? (last.current?.of === search ? last.current.data : null);
  const items = data?.items ?? [];
  const labelOf = (object: string): string => objectNamed(session, object)?.label ?? object;
  const find = (words: string): void => { setPicked([]); setShow(PAGE); setSearch(words); };
  const restore = async (which: readonly Item[]): Promise<void> => {
    setBusy(true);
    const back: Item[] = [];
    let problem: string | null = null;
    for (const item of which) {
      try {
        await crm.undelete(item.object, item.id);
        back.push(item);
      } catch (error) {
        problem ??= messageOf(error);
      }
    }
    if (back.length > 0) {
      tell(back.map(({ object, id }) => ({ object, id })));
      toast({ variant: 'success', title: back.length === 1 ? `${labelOf(back[0]!.object)} "${back[0]!.name}" was restored.` : `${back.length} records were restored.` });
    }
    if (problem) toast({ variant: 'error', title: which.length === 1 ? problem : `${which.length - back.length} records could not be restored.`, message: which.length === 1 ? undefined : problem });
    setPicked([]);
    setBusy(false);
    bin.reload();
  };
  const columns: ReadonlyArray<Column<Item>> = [
    { id: 'name', label: 'Name', render: (i) => i.name || '(no name)', text: (i) => i.name, width: 260, noMenu: true },
    { id: 'company', label: 'Company', render: (i) => i.company, text: (i) => i.company ?? '', width: 280, noMenu: true },
    { id: 'type', label: 'Type', render: (i) => labelOf(i.object), width: 180, noMenu: true },
    { id: 'by', label: 'Deleted By', render: (i) => i.deletedBy, width: 200, noMenu: true },
    { id: 'at', label: 'Deleted Date', render: (i) => formatDateTime(i.deletedAt, timeZone), width: 200, noMenu: true },
  ];
  return (
    <div className="dl-list">
      <ListHeader icon="standard:recycle_bin" objectLabel="Recycle Bin" title="Deleted Records"
        status={data && `${items.length === 1 ? '1 item' : `${items.length.toLocaleString('en-US')}${data.hasMore ? '+' : ''} items`} • Deleted records stay here for 15 days`}
        controls={<SearchInput className="dl-list-search" label="Search the Recycle Bin" placeholder="Name or company..." value={text} onChange={(t) => { setText(t); if (!t) find(''); }} onSearch={(t) => find(t.trim())} />}
        actions={<Button disabled={busy || picked.length === 0} onClick={() => void restore(items.filter((i) => picked.includes(keyOf(i))))}>Restore</Button>} />
      {bin.error && <Failed of={bin} />}
      {data === null ? !bin.error && <CardStencil rows={8} columns={4} /> : items.length === 0
        ? search ? <div className="slds-card dl-list-none"><Illustration title="Nothing was found.">Nothing in the Recycle Bin has &quot;{search}&quot; in its name or company.</Illustration></div>
        : <div className="slds-card dl-list-none"><Illustration title="The Recycle Bin is empty.">Records you delete can be restored here for 15 days.</Illustration></div>
        : <DataTable label="Recycle Bin" columns={columns} rows={items} rowId={keyOf} selected={picked} onSelectedChange={setPicked} rowNumbers height="100%"
          rowActions={(i) => [{ id: 'restore', label: 'Restore', disabled: busy, onSelect: () => void restore([i]) }]} />}
      {data?.hasMore && <p><Button variant="base" disabled={bin.loading} onClick={() => setShow(show + PAGE)}>Show more</Button></p>}
    </div>
  );
}
