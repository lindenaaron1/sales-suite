import { useMemo, useState } from 'react';
import { Combobox, DataTable, InlineEditBar, Input, KanbanBoard, ListHeader, SplitView, Tree, formatCurrency, formatDate, moveItem, type Column, type Sort, type TreeNode } from '..';
import { STATUSES, leads, type Lead } from './sample';

export const columns = (statuses: readonly string[]): Column<Lead>[] => [
  { id: 'name', label: 'Name', sortable: true, render: (l) => <a href={`#${l.id}`}>{l.name}</a>, text: (l) => l.name },
  { id: 'company', label: 'Company', sortable: true, render: (l) => l.company, text: (l) => l.company, editable: () => true, value: (l) => l.company, editor: ({ value, onChange }) => <Input label="Company" hideLabel value={String(value ?? '')} onChange={onChange} /> },
  { id: 'state', label: 'State', sortable: true, render: (l) => l.state, width: 90 },
  { id: 'phone', label: 'Phone', render: (l) => l.phone, helpText: 'The first number of the lead.' },
  { id: 'status', label: 'Lead Status', sortable: true, render: (l) => l.status, editable: () => true, value: (l) => l.status, editor: ({ value, onChange }) => <Combobox label="Lead Status" hideLabel options={statuses.map((s) => ({ value: s, label: s }))} value={String(value ?? '')} onChange={onChange} /> },
  { id: 'assets', label: 'Order Value', sortable: true, align: 'right', render: (l) => formatCurrency(l.assets), editable: (l) => l.assets !== null, value: (l) => l.assets, editor: ({ value, onChange }) => <Input type="currency" label="Order Value" hideLabel value={value as number | null} onChange={onChange} /> },
  { id: 'due', label: 'Due', sortable: true, render: (l) => formatDate(l.due) },
];

export function DataPage() {
  const [rows] = useState(() => leads(5000));
  const [sort, setSort] = useState<Sort | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [wrap, setWrap] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const key = sort.column as keyof Lead;
    return [...rows].sort((a, b) => (sort.direction === 'asc' ? 1 : -1) * (typeof a[key] === 'number' ? Number(a[key]) - Number(b[key]) : String(a[key] ?? '').localeCompare(String(b[key] ?? ''))));
  }, [rows, sort]);
  const shown = columns(STATUSES).map((c) => ({ ...c, wrap: wrap[c.id], render: (l: Lead, i: number) => { const d = drafts[l.id]?.[c.id]; return d === undefined ? c.render(l, i) : c.id === 'assets' ? formatCurrency(d as number) : String(d); } }));
  return (
    <div style={{ padding: 16, display: 'grid', gap: 16 }}>
      <div className="slds-card" style={{ overflow: 'hidden' }}>
        <DataTable label="Leads" height={420} rows={sorted} rowId={(l) => l.id} columns={shown} sort={sort} onSort={setSort} selected={selected} onSelectedChange={setSelected} rowNumbers widths={widths} onWidthsChange={setWidths} onWrapChange={(c, on) => setWrap((w) => ({ ...w, [c]: on }))}
          drafts={drafts} errors={{ 'lead-3': 'Company: this value is too long.' }} onEdit={(id, c, v) => setDrafts((d) => ({ ...d, [id]: { ...d[id], [c]: v } }))} rowActions={() => [{ id: 'edit', label: 'Edit' }, { id: 'delete', label: 'Delete', destructive: true }]} />
        {Object.keys(drafts).length ? <InlineEditBar onSave={() => setDrafts({})} onCancel={() => setDrafts({})} /> : null}
      </div>
      <output id="picked">{selected.length} selected</output>
      <DataTable label="Empty" rows={[] as Lead[]} rowId={(l) => l.id} columns={columns(STATUSES).slice(0, 3)} />
    </div>
  );
}

export function KanbanPage() {
  const [cards, setCards] = useState(() => leads(14).map((l) => ({ ...l, assets: l.assets ?? 0 })));
  const [on, setOn] = useState<string | null>(null);
  return (
    <div style={{ height: '100vh', padding: 16 }}>
      <KanbanBoard selected={on} onSelect={setOn} onMove={(id, to) => setCards((c) => c.map((x) => (x.id === id ? { ...x, status: to } : x)))}
        columns={STATUSES.map((s) => { const own = cards.filter((c) => c.status === s); return { id: s, label: s, count: own.length, summary: formatCurrency(own.reduce((a, c) => a + c.assets, 0)), cards: own.map((c) => ({ id: c.id, title: c.company, href: `#${c.id}`, lines: [c.name, formatCurrency(c.assets), c.state], actions: [{ id: 'edit', label: 'Edit' }] })) }; })} />
    </div>
  );
}

const TREE: TreeNode[] = [{ id: 'users', label: 'Users', children: [{ id: 'profiles', label: 'Profiles' }, { id: 'roles', label: 'Roles' }] }, { id: 'objects', label: 'Objects', children: [{ id: 'lead', label: 'Lead', children: [{ id: 'fields', label: 'Fields' }] }, { id: 'account', label: 'Account' }] }, { id: 'security', label: 'Security' }];

export function SplitPage() {
  const [rows, setRows] = useState(() => leads(30));
  const [on, setOn] = useState<string | null>('lead-2');
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<string[]>(['users']);
  const [node, setNode] = useState<string | null>('roles');
  return (
    <div style={{ height: '100vh' }}>
      <SplitView label="Leads" open={open} onOpenChange={setOpen} selected={on} onSelect={setOn} sortLabel="Sorted by: Name" header={<ListHeader icon="standard:lead" objectLabel="Leads" title="All Open Leads" lists={[]} status={`${rows.length} items`} />}
        rows={rows.map((l, i) => ({ id: l.id, title: l.name, topRight: l.state, line: l.company, bottomRight: l.status, unread: i === 0 }))}>
        <div style={{ padding: 16, display: 'grid', gap: 16 }}>
          <div className="slds-card slds-p-around_medium" style={{ width: 280 }}><Tree label="Setup" nodes={TREE} expanded={expanded} onExpandedChange={setExpanded} selected={node} onSelect={setNode} /></div>
          <button type="button" className="slds-button slds-button_neutral" onClick={() => setRows((r) => moveItem(r, 0, 3))}>Move the first row</button>
        </div>
      </SplitView>
    </div>
  );
}
