import { useMemo, useState } from 'react';
import { useLoad, useSession } from '../../../sales/api/context';
import { Button, Illustration, InlineAlert, Modal, SearchInput, Spinner, Tabs, VerticalNavigation } from '../../../ui';
import { useFields, useReportApi } from '../api';
import type { ReportTypeInfo } from '../model/fields';
import { usePlaces } from '../places';

const RECENT = 'recent';
const ALL = 'all';

export interface CreateReportProps {
  /** "Add a block" of a joined report uses the same window. */
  readonly title?: string;
  readonly action?: string;
  readonly onClose: () => void;
  readonly onStart: (type: string) => void;
}
/** "Create Report": choose the report type. */
export function CreateReport({ title = 'Create Report', action = 'Start Report', onClose, onStart }: CreateReportProps) {
  const api = useReportApi();
  const { user } = useSession();
  const places = usePlaces();
  const types = useLoad('report types', () => api.types());
  const reports = useLoad('list report', () => api.list('report'));
  const [category, setCategory] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [tab, setTab] = useState('details');
  const fields = useFields(chosen);
  const all = types.data ?? [];
  const recent = useMemo(() => {
    const labels = [...(reports.data ?? [])].filter((r) => r.viewedAt).sort((a, b) => b.viewedAt!.localeCompare(a.viewedAt!)).map((r) => r.reportType);
    return [...new Set(labels)].flatMap((l) => all.find((t) => t.label === l || t.name === l) ?? []);
  }, [reports.data, all]);
  const now = category ?? (recent.length > 0 ? RECENT : ALL);
  const words = find.trim().toLowerCase();
  const shown = words ? all.filter((t) => t.label.toLowerCase().includes(words)) : now === RECENT ? recent : now === ALL ? all : all.filter((t) => t.category === now);
  const picked = all.find((t) => t.name === chosen) ?? null;
  const own = (reports.data ?? []).filter((r) => picked && (r.reportType === picked.label || r.reportType === picked.name) && (r.createdBy === user.id || r.mine));
  const count = fields.data?.sections.reduce((n, s) => n + s.fields.length, 0) ?? 0;
  return (
    <Modal title={title} size="large" flush onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!chosen} onClick={() => chosen && onStart(chosen)}>{action}</Button></>}>
      <div className="rp-create">
        <div className="rp-create-side">
          <VerticalNavigation label="Category" current={words ? null : now} onSelect={(id) => { setCategory(id); setFind(''); }}
            sections={[{ id: 'category', label: 'Category', items: [{ id: RECENT, label: 'Recently Used' }, { id: ALL, label: 'All' }, ...[...new Set(all.map((t) => t.category))].sort().map((c) => ({ id: c, label: c }))] }]} />
        </div>
        <div className="rp-create-main">
          <h3>Select a Report Type</h3>
          <SearchInput label="Search Report Types" placeholder="Search Report Types..." value={find} onChange={setFind} />
          {types.error ? <InlineAlert variant="error">{types.error}</InlineAlert> : null}
          {types.data ? (
            <table className="lb-table lb-table_rows">
              <colgroup><col /><col className="rp-create-category" /></colgroup>
              <thead><tr><th scope="col">Report Type Name</th><th scope="col">Category</th></tr></thead>
              <tbody>{shown.map((t) => <TypeRow key={t.name} type={t} on={t.name === chosen} onChoose={() => setChosen(t.name)} onStart={() => onStart(t.name)} />)}</tbody>
            </table>
          ) : types.loading ? <Spinner size="small" /> : null}
          {types.data && shown.length === 0 ? <Illustration picture="none" title={words ? 'No report types match.' : 'Nothing used yet.'} /> : null}
        </div>
        <div className="rp-create-about">
          {picked ? (
            <>
              <h3>{picked.label}</h3>
              <p className="rp-weak">Standard Report Type</p>
              <Button variant="brand" className="slds-m-vertical_small" onClick={() => onStart(picked.name)}>{action}</Button>
              <Tabs label="About the report type" value={tab} onChange={setTab} tabs={[
                { id: 'details', label: 'Details', content: <><h4 className="rp-side-title">Created By You</h4>{own.length ? <ul>{own.slice(0, 8).map((r) => <li key={r.name}><Button variant="base" onClick={() => places.go(places.view('report', r.name))}>{r.label}</Button></li>)}</ul> : <p className="rp-weak">No reports of this type yet.</p>}{picked.description ? <><h4 className="rp-side-title">Description</h4><p>{picked.description}</p></> : null}</> },
                { id: 'fields', label: `Fields${count ? ` (${count})` : ''}`, content: fields.data ? <ul className="rp-create-fields">{fields.data.sections.flatMap((s) => s.fields.map((f) => <li key={f.name}>{f.label}</li>))}</ul> : <Spinner size="small" /> },
              ]} />
            </>
          ) : <p className="rp-weak">Select a report type to see its details.</p>}
        </div>
      </div>
    </Modal>
  );
}

const TypeRow = ({ type, on, onChoose, onStart }: { readonly type: ReportTypeInfo; readonly on: boolean; readonly onChoose: () => void; readonly onStart: () => void }) => (
  <tr className={on ? 'lb-row-on' : undefined} aria-selected={on} onClick={onChoose} onDoubleClick={onStart}><th scope="row"><Button variant="base" onClick={onChoose}>{type.label}</Button></th><td>{type.category}</td></tr>
);
