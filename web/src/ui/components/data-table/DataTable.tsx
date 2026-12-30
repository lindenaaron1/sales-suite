import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { cx } from '../../core/cx';
import { Button } from '../buttons';
import { Checkbox } from '../choice';
import { Spinner } from '../feedback';
import { HeaderCell, MIN_WIDTH } from './HeaderCell';
import { Row } from './Row';
import type { DataTableProps } from './types';
import { likedWidths, rowTops, selectRange, visibleRange } from './virtual';

const NUMBER_WIDTH = 48;
const TICK_WIDTH = 36;
const ACTIONS_WIDTH = 48;
const DEFAULT_WIDTH = 120;

/**
 * The list table: sorting and a menu on every header, widths the person can drag, ticks (Shift for a range),
 * changes in place, row numbers, a menu on every row. Thousands of rows are fine when it has a height.
 * Keys: arrows move from cell to cell, Enter opens a cell for a change or goes to its link, Escape comes back.
 */
export function DataTable<R>(props: DataTableProps<R>) {
  const { label, columns, rows, rowId, sort, onSort, selected, onSelectedChange, rowNumbers, rowActions, widths, onWidthsChange, onWrapChange, drafts, errors, onEdit, height, rowHeight = 37, onEnd, loading, empty = 'No items to display.', activeRow, className } = props;
  const box = useRef<HTMLDivElement | null>(null);
  const table = useRef<HTMLTableElement | null>(null);
  const [view, setView] = useState({ top: 0, height: typeof height === 'number' ? height : 600 });
  const heights = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  const [cell, setCell] = useState({ row: 0, col: 0 });
  const lastTick = useRef<string | null>(null);
  const ids = useMemo(() => rows.map(rowId), [rows, rowId]);
  const picked = useMemo(() => new Set(selected), [selected]);
  const wraps = columns.some((c) => c.wrap);
  const tops = useMemo(() => rowTops(rows.length, rowHeight, wraps ? (i) => heights.current.get(ids[i]!) : undefined),
    // `measured` changes when a wrapped row reports another height.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows.length, rowHeight, wraps, ids, measured]);
  // Paper has no scroll bar: every row that is loaded is drawn for it.
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = (): void => flushSync(() => setPrinting(true));
    const after = (): void => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);
  const virtual = height !== undefined && !printing;
  const range = virtual ? visibleRange(tops, view.top, view.height) : { start: 0, end: rows.length };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !virtual) return;
    const watch = new ResizeObserver(() => setView((v) => (v.height === el.clientHeight ? v : { ...v, height: el.clientHeight })));
    watch.observe(el);
    return () => watch.disconnect();
  }, [virtual]);
  const asked = useRef<readonly R[] | null>(null);
  useEffect(() => {
    // Asks once for the rows it has, not on every scroll step. Sorted or searched they are others, even when they are as many.
    if (!onEnd || loading || printing || asked.current === rows || range.end < rows.length - 10) return;
    asked.current = rows;
    onEnd();
  }, [range.end, rows, onEnd, loading, printing]);

  const onHeight = useCallback((id: string, h: number) => { if (heights.current.get(id) !== h) { heights.current.set(id, h); setMeasured((m) => m + 1); } }, []);
  const widthOf = (id: string, own: number | undefined): number | undefined => widths?.[id] ?? own;
  const extra = (rowNumbers ? NUMBER_WIDTH : 0) + (onSelectedChange ? TICK_WIDTH : 0) + (rowActions ? ACTIONS_WIDTH : 0);
  const liked = useMemo(() => likedWidths(columns, rows), [columns, rows]);
  // No column gets less than it likes: a table that needs more than its room scrolls sideways.
  const least = columns.reduce((sum, c, i) => sum + (widthOf(c.id, c.width) ?? liked[i]!), extra);
  const allSet = columns.every((c) => widthOf(c.id, c.width) !== undefined);
  // Percentages share out the whole table, whatever its width. Beside a column with a set width they would not add up.
  const share = columns.some((c) => widthOf(c.id, c.width) !== undefined) ? null : (100 * (1 - extra / least)) / liked.reduce((sum, w) => sum + w, 0);
  // Without a width of its own it takes what is left over; else the narrow columns for numbers and ticks would grow too.
  const widest = liked.indexOf(Math.max(...liked));
  const onResize = onWidthsChange ? (id: string, w: number): void => {
    // The first drag fixes every column as it is now, so the others do not move.
    const now = Object.fromEntries(columns.map((c) => [c.id, widths?.[c.id] ?? headWidth(c.id) ?? c.width ?? DEFAULT_WIDTH]));
    onWidthsChange({ ...now, [id]: Math.max(MIN_WIDTH, w) });
  } : undefined;
  const headWidth = (id: string): number | undefined => {
    const i = columns.findIndex((c) => c.id === id);
    return table.current?.querySelectorAll<HTMLElement>('th.sf-th')[i]?.offsetWidth;
  };

  const first = 1 + (rowNumbers ? 1 : 0) + (onSelectedChange ? 1 : 0);
  const focusCell = (row: number, col: number): void => {
    setCell({ row, col });
    const el = box.current;
    if (virtual && el) {
      const head = table.current?.tHead?.offsetHeight ?? 0;
      if (tops[row]! < el.scrollTop) el.scrollTop = tops[row]!;
      else if (tops[row + 1]! + head > el.scrollTop + el.clientHeight) el.scrollTop = tops[row + 1]! + head - el.clientHeight;
      setView((v) => ({ ...v, top: el.scrollTop }));
    }
    requestAnimationFrame(() => table.current?.querySelector<HTMLElement>(`tr[aria-rowindex="${row + 2}"] [data-cell="${col}"]`)?.focus({ preventScroll: virtual }));
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement;
    const td = target.closest<HTMLElement>('[data-cell]');
    if (!td) return;
    const row = Number(td.parentElement!.getAttribute('aria-rowindex')) - 2;
    const col = Number(td.dataset.cell);
    if (e.key === 'Escape' && target !== td) { e.preventDefault(); td.focus(); return; }
    if (target !== td) return;
    if (e.key === 'Enter') { const inside = td.querySelector<HTMLElement>('a[href], button, input'); if (inside) { e.preventDefault(); inside.focus(); } return; }
    const page = Math.max(1, Math.floor(view.height / rowHeight) - 1);
    const move: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-page, 0], PageDown: [page, 0], Home: [e.ctrlKey ? -row : 0, -col], End: [e.ctrlKey ? rows.length - 1 - row : 0, columns.length - 1 - col] };
    const by = move[e.key];
    if (!by) return;
    e.preventDefault();
    focusCell(Math.max(0, Math.min(rows.length - 1, row + by[0])), Math.max(0, Math.min(columns.length - 1, col + by[1])));
  };
  const tick = (id: string, on: boolean, shift: boolean): void => {
    onSelectedChange?.(selectRange(ids, picked, shift ? lastTick.current : null, id, on));
    lastTick.current = id;
  };
  const ticked = ids.filter((id) => picked.has(id)).length;
  const stopRow = Math.min(cell.row, rows.length - 1) >= range.start && cell.row < range.end ? Math.min(cell.row, rows.length - 1) : range.start;
  const span = columns.length + first - 1 + (rowActions ? 1 : 0);

  return (
    <div ref={box} className={cx('sf-table-box', className)} style={{ height }} onScroll={virtual ? (e) => { const top = e.currentTarget.scrollTop; setView((v) => ({ ...v, top })); } : undefined}>
      <table ref={table} role="grid" aria-label={label} aria-rowcount={rows.length + 1} aria-colcount={span} aria-multiselectable={onSelectedChange ? true : undefined} className="sf-table" style={allSet ? { width: least } : { width: '100%', minWidth: least }} onKeyDown={onKeyDown}>
        <colgroup>
          {rowNumbers ? <col style={{ width: NUMBER_WIDTH }} /> : null}
          {onSelectedChange ? <col style={{ width: TICK_WIDTH }} /> : null}
          {columns.map((c, i) => <col key={c.id} style={{ width: share === null ? widthOf(c.id, c.width) : i === widest ? undefined : `${(share * liked[i]!).toFixed(2)}%` }} />)}
          {rowActions ? <col style={{ width: ACTIONS_WIDTH }} /> : null}
        </colgroup>
        <thead>
          <tr role="row" aria-rowindex={1}>
            {rowNumbers ? <th className="sf-th-plain" scope="col"><span className="slds-assistive-text">Item Number</span></th> : null}
            {onSelectedChange ? <th className="sf-th-plain sf-td-tick" scope="col"><Checkbox label={`Select ${rows.length} items`} hideLabel checked={rows.length > 0 && ticked === rows.length} indeterminate={ticked > 0 && ticked < rows.length} onChange={(on) => onSelectedChange(on ? [...new Set([...picked, ...ids])] : [...picked].filter((id) => !ids.includes(id)))} /></th> : null}
            {columns.map((c, i) => <HeaderCell key={c.id} column={{ ...c, width: widthOf(c.id, c.width) }} index={first + i} sort={sort} onSort={onSort} onWrapChange={onWrapChange} onResize={onResize} />)}
            {rowActions ? <th className="sf-th-plain sf-th-actions" scope="col"><span className="slds-assistive-text">Action</span></th> : null}
          </tr>
        </thead>
        <tbody>
          {range.start > 0 ? <tr aria-hidden="true" className="sf-spacer"><td colSpan={span} style={{ height: tops[range.start] }} /></tr> : null}
          {rows.slice(range.start, range.end).map((row, n) => {
            const i = range.start + n;
            const id = ids[i]!;
            return <Row key={id} row={row} id={id} index={i} columns={columns} selected={picked.has(id)} onTick={onSelectedChange ? (on, shift) => tick(id, on, shift) : undefined} rowNumbers={rowNumbers} rowActions={rowActions} draft={drafts?.[id]} error={errors?.[id]} active={activeRow === id} stop={i === stopRow ? cell.col : null} onEdit={onEdit} onHeight={wraps ? onHeight : undefined} />;
          })}
          {range.end < rows.length ? <tr aria-hidden="true" className="sf-spacer"><td colSpan={span} style={{ height: tops[rows.length]! - tops[range.end]! }} /></tr> : null}
        </tbody>
      </table>
      {rows.length === 0 && !loading ? <div className="sf-table-empty">{empty}</div> : null}
      {loading ? <div className="sf-table-loading"><Spinner size="small" /></div> : null}
    </div>
  );
}

/** Cancel and Save under a table with changes in it. */
export function InlineEditBar({ onSave, onCancel, saving, error }: { readonly onSave: () => void; readonly onCancel: () => void; readonly saving?: boolean; readonly error?: string }) {
  return <div className="sf-inline-edit-bar" role="region" aria-label="Unsaved changes">{error ? <span className="slds-text-color_error sf-lines" role="alert">{error}</span> : null}<Button onClick={onCancel} disabled={saving}>Cancel</Button><Button variant="brand" onClick={onSave} disabled={saving}>Save</Button></div>;
}
