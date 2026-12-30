import { useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { DataTable, SearchInput, type Column } from '../../ui';
import { useCrm, useDescribe, useLoad, useObject } from '../api/context';
import { labelOf } from '../fields/kinds';
import { Answer } from '../ui/Stencil';

const MOST = 100;

export interface PickRecordsProps { readonly object: string; readonly ticked: readonly string[]; readonly onTicked: (ids: readonly string[]) => void }

/** Find records and tick them. What is ticked stays ticked over several searches. */
export function PickRecords({ object, ticked, onTicked }: PickRecordsProps) {
  const crm = useCrm();
  const def = useObject(object);
  const describe = useDescribe(object);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const settings = useLoad(object, () => crm.lists(object));
  const chosen = settings.data?.settings.pickColumns;
  const columns = chosen?.length ? chosen : [describe?.nameField ?? 'Name'];
  const found = useLoad((settings.data || settings.error) && describe ? `${object}?${columns.join()}?${search}` : null, () => crm.query({
    object, fields: columns, search, limit: MOST, sort: [{ field: 'CreatedDate', direction: 'desc' }], ...(object === 'Lead' && { filters: [{ field: 'IsConverted', operator: 'equals', value: false }] }),
  }));
  const rows = found.data?.records ?? [];
  const onRows = new Set(rows.map((r) => r.id));
  return (
    <>
      <SearchInput label={`Search ${def?.labelPlural ?? ''}`} placeholder={`Search ${def?.labelPlural ?? ''}...`} value={text} autoFocus loading={found.loading} onChange={(t) => { setText(t); if (!t) setSearch(''); }} onSearch={(t) => setSearch(t.trim())} />
      <Answer of={found}>{({ records }) => (
        <DataTable label={def?.labelPlural ?? object} rows={records} rowId={(r) => r.id} height={360} empty="No items to display."
          columns={columns.map((path): Column<RecordView> => ({ id: path, label: labelOf(describe, path), render: (r) => r.display[path] ?? '', text: (r) => r.display[path] ?? '', noMenu: true }))}
          selected={ticked.filter((id) => onRows.has(id))} onSelectedChange={(ids) => onTicked([...ticked.filter((id) => !onRows.has(id)), ...ids])} />
      )}</Answer>
      {rows.length === MOST && <p className="dl-none">The newest {MOST} are shown. Search to find others.</p>}
    </>
  );
}
