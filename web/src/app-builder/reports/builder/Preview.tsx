import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ReportResult } from '../../../../../packages/platform/src/api';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { useLoad } from '../../../sales/api/context';
import { Button, ButtonIcon, CheckboxToggle, Illustration, InlineAlert, Popover, Spinner, type MenuEntry } from '../../../ui';
import { useReportApi } from '../api';
import type { FieldBook } from '../model/fields';
import { addGroup, chartOf, columnsOf, groupLimit, groupsOf, isGrouped, isJoined, orderColumns, partOf, put, removeColumn, removeGroup, sameName, sortBy, sortOf, toggleAggregate } from '../model/report';
import { aggregatesFor } from '../model/words';
import { ChartView } from '../view/ChartView';
import { ReportTable } from '../view/ReportTable';
import { ChartPanel } from './ChartPanel';
import type { MadeWindow } from './Outline';

const ROWS = 100;
const WAIT = 400;

/** A report body that stops changing for a moment. */
function useCalm(body: JsonObject): JsonObject {
  const [calm, setCalm] = useState(body);
  useEffect(() => {
    if (body === calm) return undefined;
    const timer = setTimeout(() => setCalm(body), WAIT);
    return () => clearTimeout(timer);
  }, [body, calm]);
  return calm;
}

export interface PreviewProps {
  readonly body: JsonObject;
  readonly bookOf: (block: number | null) => FieldBook;
  readonly disabled: boolean;
  readonly showChart: boolean;
  readonly onChange: (body: JsonObject, key?: string) => void;
  /** Changes the report, or one block of it. */
  readonly onPart: (block: number | null, change: (part: JsonObject) => JsonObject) => void;
  readonly onMade: (window: MadeWindow, block: number | null) => void;
}
/** The middle of the report builder: the report as it would run, with the first rows only. */
export function Preview({ body, bookOf, disabled, showChart, onChange, onPart, onMade }: PreviewProps) {
  const api = useReportApi();
  const [auto, setAuto] = useState(true);
  const calm = useCalm(body);
  const [asked, setAsked] = useState(body);
  const wanted = auto ? calm : asked;
  // The words of a report change nothing in its numbers.
  const key = useMemo(() => { const { name: _n, description: _d, folder: _f, ...rest } = wanted; return JSON.stringify(rest); }, [wanted]);
  const answer = useLoad(`preview ${key}`, () => api.run({ body: wanted }));
  const last = useRef<ReportResult | null>(null);
  if (answer.data) last.current = answer.data;
  const result = answer.data ?? last.current;
  const joined = isJoined(body);

  const headerMenu = (field: string, block: number | null): readonly MenuEntry[] => {
    if (disabled) return [];
    const part = partOf(body, block);
    const info = bookOf(block).find(field);
    const name = info?.name ?? field;
    const sorted = sortOf(isGrouped(body, name) ? body : part, name);
    const sort = (direction: 'asc' | 'desc'): void => (isGrouped(body, name) ? onChange(sortBy(body, name, direction)) : onPart(block, (p) => sortBy(p, name, direction)));
    const order: MenuEntry[] = [
      { id: 'asc', label: 'Sort Ascending', icon: 'utility:arrowup', checked: sorted === 'asc', onSelect: () => sort('asc') },
      { id: 'desc', label: 'Sort Descending', icon: 'utility:arrowdown', checked: sorted === 'desc', onSelect: () => sort('desc') },
    ];
    if (isGrouped(body, name)) return [...order, { type: 'divider' }, { id: 'ungroup', label: 'Remove Group', onSelect: () => onChange(removeGroup(body, name)) }];
    const columns = columnsOf(part);
    const at = columns.findIndex((c) => sameName(c.field, name));
    const move = (to: number): void => onPart(block, (p) => { const all = [...columnsOf(p)]; const [one] = all.splice(at, 1); if (one) all.splice(to, 0, one); return orderColumns(p, all); });
    return [
      ...order, { type: 'divider' },
      ...(info?.groupable && !joined ? [
        { id: 'group', label: 'Group Rows by This Field', disabled: groupLimit(body, 'down') !== null, onSelect: () => onChange(addGroup(body, 'down', name, info.isDate)) },
        { id: 'across', label: 'Group Columns by This Field', disabled: groupLimit(body, 'across') !== null, onSelect: () => onChange(addGroup(body, 'across', name, info.isDate)) },
      ] : []),
      ...(info && info.made === null && !info.isDate && info.type !== 'boolean' ? [{ id: 'bucket', label: 'Bucket This Column', onSelect: () => onMade({ list: 'buckets', name: null, source: name }, block) }] : []),
      { id: 'left', label: 'Move Left', disabled: at <= 0, onSelect: () => move(at - 1) }, { id: 'right', label: 'Move Right', disabled: at < 0 || at >= columns.length - 1, onSelect: () => move(at + 1) },
      { id: 'remove', label: 'Remove Column', onSelect: () => onPart(block, (p) => removeColumn(p, name)) },
      { type: 'header', label: 'Summarize' },
      ...aggregatesFor(info).map((a): MenuEntry => ({ id: a.value, label: a.label, checked: columns[at]?.aggregates.includes(a.value) ?? false, onSelect: () => onPart(block, (p) => toggleAggregate(p, name, a.value as never)) })),
    ];
  };
  const flag = (name: string): boolean => body[name] !== false;
  const toggle = (label: string, name: string, off = false): ReactNode => <CheckboxToggle hideState label={label} checked={flag(name)} disabled={disabled || off} onChange={(on) => onChange(put(body, name, on))} />;
  const nothing = !joined && columnsOf(body).length === 0 && groupsOf(body, 'down').length === 0;
  return (
    <div className="rp-middle">
      <div className="rp-preview-bar">
        <span role="status">{auto ? 'Previewing a limited number of records. Run the report to see everything.' : wanted === body ? 'Previewing a limited number of records. Run the report to see everything.' : <>To see the latest edits, refresh the preview. <Button variant="base" onClick={() => setAsked(body)}>Refresh</Button></>}</span>
        <CheckboxToggle hideState label="Update Preview Automatically" checked={auto} onChange={(on) => { setAsked(body); setAuto(on); }} />
      </div>
      {answer.error ? <InlineAlert variant="error">{answer.error}</InlineAlert> : null}
      <div className="rp-preview" aria-busy={answer.loading}>
        {nothing ? <Illustration picture="none" title="No columns yet.">Add a column at the left to see the report.</Illustration> : result ? (
          <>
            {showChart && chartOf(body) ? <PreviewChart body={body} book={bookOf(null)} result={result} disabled={disabled} onChange={onChange} /> : null}
            <ReportTable result={result} limit={ROWS} headerMenu={headerMenu} sorted={(f, b) => sortOf(isGrouped(body, f) ? body : partOf(body, b), f)} />
            {result.rowCount === 0 ? <Illustration picture="none" title="No results found.">Your filters leave no records.</Illustration> : null}
          </>
        ) : null}
        {answer.loading ? <Spinner cover={result !== null} label="Updating the preview" /> : null}
      </div>
      <footer className="rp-toggles">
        {toggle('Row Counts', 'showRowCounts')}{toggle('Detail Rows', 'showDetails')}{toggle('Subtotals', 'showSubTotals', groupsOf(body, 'down').length === 0)}{toggle('Grand Total', 'showGrandTotal')}
      </footer>
    </div>
  );
}

function PreviewChart({ body, book, result, disabled, onChange }: { readonly body: JsonObject; readonly book: FieldBook; readonly result: ReportResult; readonly disabled: boolean; readonly onChange: (body: JsonObject, key?: string) => void }) {
  const gear = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="rp-preview-chart">
      {disabled ? null : <div ref={gear} className="rp-gear"><ButtonIcon icon="utility:settings" variant="border-filled" label="Chart Properties" aria-expanded={open} onClick={() => setOpen(!open)} /></div>}
      {result.chart ? <ChartView chart={result.chart} height={260} /> : <p className="rp-weak">The chart shows with the next preview.</p>}
      {open ? <Popover open anchor={gear} side="left" align="start" size="medium" title="Chart Properties" onClose={() => setOpen(false)}><ChartPanel body={body} book={book} onChange={onChange} /></Popover> : null}
    </div>
  );
}
