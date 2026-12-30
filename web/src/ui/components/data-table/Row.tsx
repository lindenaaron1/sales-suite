import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '../../core/cx';
import { focusControl } from '../../core/overlay';
import { ButtonIcon } from '../buttons';
import { Checkbox } from '../choice';
import { MenuButton } from '../menu';
import { Popover } from '../popover';
import type { Column, DataTableProps } from './types';

interface RowProps<R> extends Pick<DataTableProps<R>, 'rowNumbers' | 'rowActions' | 'onEdit'> {
  readonly row: R;
  readonly id: string;
  readonly index: number;
  readonly columns: ReadonlyArray<Column<R>>;
  readonly selected: boolean;
  readonly onTick?: (on: boolean, shift: boolean) => void;
  readonly draft?: Readonly<Record<string, unknown>>;
  readonly error?: string;
  readonly active: boolean;
  /** The column whose cell takes the Tab stop, when it is in this row. */
  readonly stop: number | null;
  readonly onHeight?: (id: string, height: number) => void;
}

export function Row<R>({ row, id, index, columns, selected, onTick, rowNumbers, rowActions, draft, error, active, stop, onEdit, onHeight }: RowProps<R>) {
  const el = useRef<HTMLTableRowElement | null>(null);
  const shift = useRef(false);
  useLayoutEffect(() => { if (onHeight && el.current) onHeight(id, el.current.offsetHeight); });
  const actions = rowActions?.(row);
  const called = columns.map((c) => c.text?.(row) ?? '').find((text) => text !== '');
  return (
    <tr ref={el} role="row" aria-rowindex={index + 2} aria-selected={onTick ? selected : undefined} className={cx('sf-tr', selected && 'sf-tr_selected', active && 'sf-tr_active', error && 'sf-tr_error')}>
      {rowNumbers ? <td role="gridcell" className="sf-td sf-td-number">{error ? <RowError text={error} /> : index + 1}</td> : null}
      {onTick ? <td role="gridcell" className="sf-td sf-td-tick" onPointerDownCapture={(e) => { shift.current = e.shiftKey; }} onKeyDownCapture={(e) => { shift.current = e.shiftKey; }}><Checkbox label={`Select item ${index + 1}`} hideLabel checked={selected} onChange={(on) => onTick(on, shift.current)} /></td> : null}
      {columns.map((c, i) => <Cell key={c.id} column={c} row={row} index={index} at={i} stop={stop === i} changed={draft !== undefined && c.id in draft} draft={draft?.[c.id]} onEdit={onEdit ? (v) => onEdit(id, c.id, v) : undefined} />)}
      {rowActions ? <td role="gridcell" className="sf-td sf-td-actions">{actions?.length ? <MenuButton icon="utility:down" size="x-small" label={called ? `Show ${actions.length} more actions for ${called}` : `Show ${actions.length} more actions`} items={actions} /> : null}</td> : null}
    </tr>
  );
}

/** The red mark in place of the row's number; a click opens why the row was not saved. */
function RowError({ text }: { readonly text: string }) {
  const [open, setOpen] = useState(false);
  const mark = useRef<HTMLButtonElement>(null);
  return (
    <>
      <ButtonIcon ref={mark} icon="utility:warning" label={text} size="x-small" className="sf-row-error" aria-expanded={open} onClick={() => setOpen((o) => !o)} />
      <Popover open={open} anchor={mark} onClose={() => setOpen(false)} side="right" title="This could not be saved." trapFocus={false}><span className="sf-lines">{text}</span></Popover>
    </>
  );
}

interface CellProps<R> {
  readonly column: Column<R>;
  readonly row: R;
  readonly index: number;
  readonly at: number;
  readonly stop: boolean;
  readonly changed: boolean;
  readonly draft: unknown;
  readonly onEdit?: (value: unknown) => void;
}

function Cell<R>({ column, row, index, at, stop, changed, draft, onEdit }: CellProps<R>) {
  const [editing, setEditing] = useState(false);
  const cell = useRef<HTMLTableCellElement | null>(null);
  const canEdit = Boolean(onEdit && column.editor && column.value && (column.editable?.(row) ?? true));
  const text = column.text?.(row);
  const done = (focusCell: boolean): void => { setEditing(false); if (focusCell) cell.current?.focus(); };
  return (
    <td ref={cell} role="gridcell" data-cell={at} tabIndex={stop ? 0 : -1} aria-readonly={onEdit ? !canEdit : undefined}
      className={cx('sf-td', (column.cellAlign ?? column.align) && `sf-align-${column.cellAlign ?? column.align}`, changed && 'sf-changed', canEdit && 'sf-td_edit', column.wrap && 'sf-td_wrap')}
      onDoubleClick={canEdit && !editing ? () => setEditing(true) : undefined}
      onKeyDown={(e) => { if (e.target === e.currentTarget && canEdit && !editing && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); e.stopPropagation(); setEditing(true); } }}>
      {editing ? <CellEditor column={column} row={row} start={changed ? draft : column.value!(row)} onDone={(v, changedNow, back) => { if (changedNow) onEdit!(v); done(back); }} /> : null}
      <div className="sf-td-inner">
        <div className={column.wrap ? 'sf-wrap' : 'slds-truncate'} title={text}>{column.render(row, index)}</div>
        {canEdit ? <ButtonIcon icon="utility:edit" label={`Edit ${column.label}: Item ${index + 1}`} size="x-small" tabIndex={-1} className="sf-td-pencil" onClick={() => setEditing(true)} /> : null}
      </div>
    </td>
  );
}

/** The box that opens over a cell. Enter or leaving it keeps the change, Escape drops it. */
function CellEditor<R>({ column, row, start, onDone }: { readonly column: Column<R>; readonly row: R; readonly start: unknown; readonly onDone: (value: unknown, changed: boolean, back: boolean) => void }) {
  const [value, setValue] = useState(start);
  const box = useRef<HTMLDivElement | null>(null);
  const over = useRef(false);
  // The newest value also when the editor sends one and closes in the same moment.
  const latest = useRef(value);
  const finish = (keep: boolean, back: boolean): void => {
    if (over.current) return;
    over.current = true;
    onDone(latest.current, keep && !Object.is(latest.current, start), back);
  };
  useLayoutEffect(() => { focusControl(box.current); }, []);
  const onKeyDown = (e: KeyboardEvent): void => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); finish(false, true); }
    // A list that is open uses Enter for its lit row and says so with preventDefault.
    else if (e.key === 'Enter' && !e.defaultPrevented && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); setTimeout(() => finish(true, true), 0); }
  };
  return (
    <div ref={box} className="sf-cell-editor" onKeyDown={onKeyDown} onBlur={(e) => {
      const to = e.relatedTarget as Element | null;
      if (box.current?.contains(to) || to?.closest('.sf-portal')) return;
      setTimeout(() => finish(true, false), 0);
    }}>
      {column.editor!({ row, value, onChange: (v) => { latest.current = v; setValue(v); }, commit: () => finish(true, true), cancel: () => finish(false, true) })}
    </div>
  );
}
