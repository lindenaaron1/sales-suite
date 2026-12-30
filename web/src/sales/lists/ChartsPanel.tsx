import { useState, type ReactNode } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import { money, shortMoney } from '../../lib/money';
import { BarChart, Button, ButtonIcon, colorAt, Combobox, DonutChart, formatNumber, formatPercent, formatShort, Input, MenuButton, Modal, type MenuEntry } from '../../ui';
import { fieldNamed, useChanges, useCrm, useLoad } from '../api/context';
import { typeOf } from '../fields/kinds';
import { Answer, Stencil } from '../ui/Stencil';
import { specOf, type ListBody, type Visit } from './body';
import { chartGroups, numberFields, slicesOf, type Aggregate, type ListChart } from './groups';
import { useAskToClose, useDiffers } from '../../lib/unsaved';

export interface ChartsPanelProps {
  readonly describe: DescribeView;
  readonly body: ListBody;
  readonly visit: Visit;
  readonly charts: readonly ListChart[];
  readonly onChange: (charts: readonly ListChart[]) => void;
  readonly onClose: () => void;
}
const TYPES = [['column', 'Vertical Bar Chart'], ['bar', 'Horizontal Bar Chart'], ['donut', 'Donut Chart']] as const;

/** The charts of a list have the colours of a report. */
const PALETTE = 'reportDefault';

/** The charts beside a list: how many records, or what they add up to, for each value of a field. */
export function ChartsPanel({ describe, body, visit, charts, onChange, onClose }: ChartsPanelProps) {
  const crm = useCrm();
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState<{ readonly at: number; readonly chart: ListChart } | null>(null);
  const chart = charts[Math.min(at, charts.length - 1)];
  const group = chart && fieldNamed(describe, chart.groupBy);
  const spec = chart && group && { ...specOf(describe.name, body, visit, []), groupBy: chart.groupBy, ...(chart.field && { sumOf: chart.field }) };
  const totals = useLoad(spec ? JSON.stringify(spec) : null, () => crm.groups(spec!));
  useChanges([{ object: describe.name, id: '*' }], totals.reload);
  const put = (index: number, next: ListChart): void => { onChange(charts.map((c, i) => (i === index ? next : c))); };
  const menu: readonly MenuEntry[] = chart ? [
    ...TYPES.map(([type, label]): MenuEntry => ({ id: type, label, checked: chart.type === type, onSelect: () => put(at, { ...chart, type }) })),
    { type: 'divider' },
    { id: 'new', label: 'New Chart', onSelect: () => setEditing({ at: charts.length, chart: { name: '', type: 'column', aggregate: 'Count', field: null, groupBy: chart.groupBy } }) },
    { id: 'edit', label: 'Edit Chart', onSelect: () => setEditing({ at, chart }) },
    { id: 'delete', label: 'Delete Chart', disabled: charts.length < 2, onSelect: () => { onChange(charts.filter((_, i) => i !== at)); setAt(0); } },
  ] : [];
  return (
    <aside className="dl-side-panel" aria-label="Charts">
      <div className="dl-side-head"><h2>Charts</h2><ButtonIcon icon="utility:close" label="Close charts" onClick={onClose} /></div>
      <div className="dl-side-body">
        <Combobox label="Select Chart" options={charts.map((c, i) => ({ value: String(i), label: c.name }))} value={String(Math.min(at, charts.length - 1))} onChange={(i) => i !== null && setAt(Number(i))} />
        {chart && group && <Answer of={totals} wait={<Stencil rows={5} />}>{(view) => <Drawn chart={chart} slices={slicesOf(view, group, chart.aggregate)} label={group.label} value={valueLabel(describe, chart)} writes={writesOf(describe, chart)} settings={<MenuButton label="Settings" icon="utility:settings" variant="bare" items={menu} />} />}</Answer>}
      </div>
      {editing && <ChartWindow describe={describe} chart={editing.chart} isNew={editing.at === charts.length} onClose={() => setEditing(null)} onSave={(next) => { onChange(editing.at === charts.length ? [...charts, next] : charts.map((c, i) => (i === editing.at ? next : c))); setAt(editing.at); setEditing(null); }} />}
    </aside>
  );
}

const valueLabel = (describe: DescribeView, { aggregate, field }: ListChart): string => (aggregate === 'Count' || !field ? `${describe.label} ID` : `${aggregate} of ${fieldNamed(describe, field)?.label ?? field}`);

/** How the values read on the chart and in full. */
interface Writes { readonly format: (n: number) => string; readonly formatFull: (n: number) => string }
function writesOf(describe: DescribeView, { aggregate, field }: ListChart): Writes {
  const summed = aggregate !== 'Count' && field ? fieldNamed(describe, field) : undefined;
  const type = summed && typeOf(summed);
  if (type === 'currency') return { format: shortMoney, formatFull: (n) => money(n) };
  if (type === 'percent') return { format: (n) => formatPercent(n), formatFull: (n) => formatPercent(n) };
  return { format: (n) => formatShort(n), formatFull: (n) => formatNumber(n) };
}

interface DrawnProps { readonly chart: ListChart; readonly slices: ReturnType<typeof slicesOf>; readonly label: string; readonly value: string; readonly writes: Writes; readonly settings: ReactNode }
function Drawn({ chart, slices, label, value, writes, settings }: DrawnProps) {
  return (
    <>
      {slices.length === 0 ? <p className="dl-none dl-chart-title">There is nothing in this list to draw.</p>
        : chart.type === 'donut' ? <><p className="dl-chart-title">{value}</p><DonutChart {...writes} palette={PALETTE} slices={slices} valueLabel={value} groupLabel={label} height={250} legend="none" /></>
          : <BarChart {...writes} palette={PALETTE} direction={chart.type} categories={slices.map((s) => s.name)} series={[{ name: value, values: slices.map((s) => s.value) }]} categoryLabel={label} valueLabel={value} height={320} showValues />}
      <div className="dl-chart-tools">{settings}</div>
      <dl className="dl-chart-values">
        {slices.map((s, i) => (
          <div key={s.name}><dt>{chart.type === 'donut' && slices.length > 1 && <span className="dl-chart-colour" style={{ background: colorAt(PALETTE, i) }} />}{s.name}</dt><dd>{writes.formatFull(s.value)}</dd></div>
        ))}
      </dl>
    </>
  );
}

function ChartWindow({ describe, chart, isNew, onSave, onClose }: { readonly describe: DescribeView; readonly chart: ListChart; readonly isNew: boolean; readonly onSave: (chart: ListChart) => void; readonly onClose: () => void }) {
  const [next, setNext] = useState(chart);
  const [tried, setTried] = useState(false);
  const set = (part: Partial<ListChart>): void => setNext((c) => ({ ...c, ...part }));
  const numbers = numberFields(describe);
  const needsField = next.aggregate !== 'Count';
  const save = (): void => {
    if (!next.name.trim() || (needsField && !next.field)) setTried(true);
    else onSave({ ...next, name: next.name.trim(), field: needsField ? next.field : null });
  };
  const missing = (is: boolean): string | null => (tried && is ? 'Complete this field.' : null);
  const { close } = useAskToClose(useDiffers(next), onClose);
  return (
    <Modal title={isNew ? 'New Chart' : 'Edit Chart'} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={save}>Save</Button></>}>
      <div className="dl-form">
        <Input label="Chart Name" required value={next.name} onChange={(name) => set({ name })} maxLength={80} error={missing(!next.name.trim())} />
        <Combobox label="Chart Type" options={TYPES.map(([v, label]) => ({ value: v, label }))} value={next.type} onChange={(type) => type && set({ type: type as ListChart['type'] })} />
        <Combobox label="Aggregate Type" options={['Count', 'Sum', 'Average'].map((v) => ({ value: v, label: v }))} value={next.aggregate} onChange={(a) => a && set({ aggregate: a as Aggregate })} />
        {needsField && <Combobox label="Aggregate Field" required options={numbers.map((f) => ({ value: f.name, label: f.label }))} value={next.field} onChange={(field) => set({ field })} searchable error={missing(!next.field)} />}
        <Combobox label="Grouping Field" required options={chartGroups(describe).map((f) => ({ value: f.name, label: f.label }))} value={next.groupBy} onChange={(groupBy) => groupBy && set({ groupBy })} searchable />
      </div>
    </Modal>
  );
}
