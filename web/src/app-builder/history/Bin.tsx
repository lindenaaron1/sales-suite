import { useState } from 'react';
import { useDesignChanges } from '../../lib/design-changes';
import { Button, Card, ConfirmModal, DataTable, Illustration, InlineAlert, ListHeader, SearchInput, Spinner, useToast, type Column } from '../../ui';
import type { BinEntry } from '../api/client';
import { erasedAt, ERASED_LATER, KINDS } from '../designs/names';
import { useNeeds } from '../designs/needs';
import { useRequest } from '../designs/windows';
import { useApi, useLoad, useMoment, usePersonName } from '../frame/context';
import { Frame } from '../frame/Frame';
import { ERASE_OBJECT } from '../objects/DeletedList';

/** Deleted designs. They stay for 15 days, and what an AI program deleted until a person erases it. */
export default function Bin() {
  const api = useApi();
  const toast = useToast();
  const person = usePersonName();
  const moment = useMoment();
  const bin = useLoad('bin', () => api.bin());
  useDesignChanges(bin.reload);
  const [find, setFind] = useState('');
  const [erase, setErase] = useState<BinEntry | null>(null);
  const { busy, error, run, clear } = useRequest();
  const { guard, question } = useNeeds('Restore Anyway');

  const restore = (d: BinEntry): void => void run(async () => {
    const back = await guard((confirmed) => api.binRestore(d.id, confirmed));
    if (!back) return;
    toast({ variant: 'success', title: `"${d.label}" was restored.`, message: back.note });
    bin.reload();
  });
  const eraseNow = (d: BinEntry): void => void run(async () => {
    await api.binErase(d.id);
    toast({ variant: 'success', title: `"${d.label}" was erased.` });
    setErase(null);
    bin.reload();
  });
  const column = (id: string, label: string, text: (d: BinEntry) => string, width: number): Column<BinEntry> => ({ id, label, text, width, noMenu: true, render: text });
  const words = find.trim().toLowerCase();
  const rows = (bin.data ?? []).filter((d) => !words || `${d.label} ${d.name} ${KINDS[d.kind].one}`.toLowerCase().includes(words));
  return (
    <Frame section="bin">
      <Card flush className="lb-list">
        <ListHeader icon="standard:record_update" objectLabel="App Builder" title="Bin" status={`Deleted designs stay here. ${ERASED_LATER}`} controls={<SearchInput label="Search this list" placeholder="Search this list..." value={find} onChange={setFind} />} />
        {bin.error ?? (erase ? null : error) ? <div className="lb-intro"><InlineAlert variant="error">{bin.error ?? error}</InlineAlert></div> : null}
        {bin.data ? (
          <DataTable label="Bin" rows={rows} rowId={(d) => d.id} empty={<Illustration picture="none" title={words ? 'No items match.' : 'The bin is empty.'} />}
            columns={[column('label', 'Label', (d) => (d.withIt ? `${d.label} (with ${d.withIt} more)` : d.label), 230), column('kind', 'Kind', (d) => KINDS[d.kind].one, 130), column('name', 'API Name', (d) => d.name, 200), column('by', 'Deleted By', (d) => person(d.deletedBy), 125), column('at', 'Deleted', (d) => moment(d.deletedAt), 145), column('until', 'Erased For Good', (d) => erasedAt(d.expiresAt, moment), 145)]}
            rowActions={(d) => [{ id: 'restore', label: 'Restore', disabled: busy, onSelect: () => restore(d) }, { id: 'erase', label: 'Erase', destructive: true, onSelect: () => { clear(); setErase(d); } }]} />
        ) : bin.loading ? <div className="lb-wait"><Spinner /></div> : <div className="lb-intro"><Button onClick={bin.reload}>Try again</Button></div>}
      </Card>
      {question}
      {erase ? (
        <ConfirmModal title={`Erase ${KINDS[erase.kind].one}`} confirmLabel="Erase" destructive busy={busy} onCancel={() => setErase(null)} onConfirm={() => eraseNow(erase)}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <p>{erase.kind === 'object' ? ERASE_OBJECT(erase.label) : erase.withIt ? `"${erase.label}" and everything that was deleted with it are erased for good, with all records of its objects. You can't undo this.` :`"${erase.label}" and all its versions are erased for good. You can't undo this.`}</p>
        </ConfirmModal>
      ) : null}
    </Frame>
  );
}
