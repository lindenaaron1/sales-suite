import { useMemo, useState } from 'react';
import { Button, Card, Checkbox, DataTable, Icon, Illustration, InlineAlert, ListHeader, Modal, SearchInput, Spinner, useToast, type Column, type MenuEntry, type Sort } from '../../../ui';
import { useRequest } from '../../designs/windows';
import type { FieldDef, ObjectDef } from '../../engine';
import { useApi, useDescribeLoad, useDesigns } from '../../frame/context';
import { useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { Go, Tick, useObjectLabels } from '../shared';
import { DeletedFields } from './DeletedFields';
import { DeleteFieldWindow } from './FieldWindows';
import { typeWords } from './types';

/** "Fields & Relationships": every field of the object, also the system's own. */
export function FieldsPage({ object }: { readonly object: ObjectDef }) {
  const go = useGo();
  const labelOf = useObjectLabels();
  const { data: describe, error, reload } = useDescribeLoad(object.name);
  const designs = useDesigns('field', object.name);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<Sort>({ column: 'label', direction: 'asc' });
  const [open, setOpen] = useState<'deleted' | 'history' | null>(null);
  const [deleting, setDeleting] = useState<FieldDef | null>(null);
  const designed = useMemo(() => new Set((designs.data ?? []).map((d) => d.name)), [designs.data]);
  const at = (f: FieldDef): string => pathTo('objects', object.name, 'fields', f.name);
  const fields = describe?.fields ?? [];
  const labels = new Map(fields.map((f) => [f.name, f.label]));

  const columns: readonly Column<FieldDef>[] = [
    { id: 'label', label: 'Field Label', sortable: true, noMenu: true, width: 190, text: (f) => f.label, render: (f) => <span className="lb-name-cell">{f.locked ? <Icon name="utility:lock" size="xx-small" title="Locked" /> : null}<Go to={at(f)}>{f.label}</Go></span> },
    { id: 'name', label: 'Field Name', sortable: true, noMenu: true, width: 185, text: (f) => f.name, render: (f) => f.name },
    { id: 'type', label: 'Data Type', sortable: true, noMenu: true, width: 165, text: (f) => typeWords(f, labelOf), render: (f) => typeWords(f, labelOf) },
    { id: 'controlling', label: 'Controlling Field', noMenu: true, width: 130, text: (f) => labels.get(f.controllingField ?? '') ?? '', render: (f) => labels.get(f.controllingField ?? '') ?? '' },
    { id: 'required', label: 'Required', sortable: true, noMenu: true, width: 90, text: (f) => (f.required ? 'Yes' : ''), render: (f) => <Tick on={f.required === true} label="Required" /> },
  ];
  const words = find.trim().toLowerCase();
  const column = columns.find((c) => c.id === sort.column)!;
  const shown = fields.filter((f) => !words || [f.label, f.name, typeWords(f, labelOf)].some((t) => t.toLowerCase().includes(words)))
    .sort((a, b) => column.text!(a).localeCompare(column.text!(b), undefined, { numeric: true }) * (sort.direction === 'asc' ? 1 : -1));
  const rowActions = (f: FieldDef): MenuEntry[] => [
    { id: 'open', label: f.locked || !designed.has(f.name) ? 'View' : 'Edit', onSelect: () => go(f.locked || !designed.has(f.name) ? at(f) : `${at(f)}?edit`) },
    ...(f.custom ? [{ id: 'delete', label: 'Delete', disabled: f.locked === true, onSelect: () => setDeleting(f) }] : []),
  ];
  return (
    <Card flush className="lb-list">
      <ListHeader title="Fields & Relationships" status={describe ? `${shown.length === fields.length ? '' : `${shown.length} of `}${fields.length} Items, Sorted by ${column.label}` : ''}
        actions={<><Button onClick={() => go(pathTo('objects', object.name, 'fields', 'new'))}>New</Button><Button onClick={() => setOpen('deleted')}>Deleted Fields</Button><Button onClick={() => go(pathTo('objects', object.name, 'field-dependencies'))}>Field Dependencies</Button><Button onClick={() => setOpen('history')}>Set History Tracking</Button></>}
        controls={<SearchInput label="Quick Find" placeholder="Quick Find" value={find} onChange={setFind} />} />
      {error ? <div className="lb-intro"><InlineAlert variant="error">{error} <Button variant="base" onClick={reload}>Try again</Button></InlineAlert></div> : null}
      {describe ? <DataTable label="Fields & Relationships" columns={columns} rows={shown} rowId={(f) => f.name} sort={sort} onSort={setSort} rowActions={rowActions} empty={<Illustration picture="none" title="No fields match.">Try other words.</Illustration>} /> : error ? null : <div className="lb-wait"><Spinner /></div>}
      {open === 'deleted' ? <DeletedFields object={object} onClose={() => { setOpen(null); designs.reload(); }} /> : null}
      {open === 'history' ? <HistoryTracking object={object} fields={fields} onClose={() => setOpen(null)} /> : null}
      {deleting ? <DeleteFieldWindow object={object} field={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); designs.reload(); }} /> : null}
    </Card>
  );
}

/** "Set History Tracking": which fields write their old and new value to the record's history. */
function HistoryTracking({ object, fields, onClose }: { readonly object: ObjectDef; readonly fields: readonly FieldDef[]; readonly onClose: () => void }) {
  const api = useApi();
  const toast = useToast();
  const designs = useDesigns('field', object.name);
  const { busy, error, run } = useRequest();
  const can = (designs.data ?? []).filter((d) => !d.locked && !['Summary', 'AutoNumber'].includes(String(d.body['type'])) && d.body['formula'] === undefined && fields.some((f) => f.name === d.name.split('.')[1])).sort((a, b) => a.label.localeCompare(b.label));
  const start = new Set(can.filter((d) => d.body['trackHistory'] === true).map((d) => d.name));
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const now = chosen ?? start;
  const save = (): void => void run(async () => {
    for (const d of can.filter((x) => now.has(x.name) !== start.has(x.name))) {
      await api.save({ kind: 'field', name: d.name, label: d.label, body: { ...d.body, trackHistory: now.has(d.name) }, baseVersion: d.version, summary: now.has(d.name) ? 'History tracking switched on' : 'History tracking switched off' });
    }
    toast({ variant: 'success', title: `History tracking of ${object.labelPlural} was saved.` });
    onClose();
  });
  return (
    <Modal title={`${object.label} Field History`} size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || !designs.data || (now.size === start.size && [...now].every((n) => start.has(n)))} onClick={save}>Save</Button></>}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {object.trackHistory ? null : <InlineAlert variant="warning">{object.label} does not track field history yet. Switch on "Track Field History" under Details, and these choices start to count.</InlineAlert>}
      <p>Select the fields whose changes you want to see in the record's History list, with the old and the new value.</p>
      {designs.data ? <div className="ob-two">{can.map((d) => <Checkbox key={d.name} label={d.label} checked={now.has(d.name)} onChange={(on) => setChosen(new Set(on ? [...now, d.name] : [...now].filter((n) => n !== d.name)))} />)}</div> : <Spinner size="small" />}
    </Modal>
  );
}
