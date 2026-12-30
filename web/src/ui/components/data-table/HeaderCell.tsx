import { useRef, type PointerEvent, type ReactNode } from 'react';
import { cx } from '../../core/cx';
import { ButtonGlyph } from '../../icons/Icon';
import { MenuButton, type MenuEntry } from '../menu';
import { HelpText } from '../tooltip';
import type { Column, Sort } from './types';

interface HeaderCellProps<R> {
  readonly column: Column<R>;
  readonly index: number;
  readonly sort: Sort | null | undefined;
  readonly onSort?: (sort: Sort) => void;
  readonly onWrapChange?: (column: string, wrap: boolean) => void;
  /** Called while the edge is dragged. */
  readonly onResize?: (column: string, width: number) => void;
}

export const MIN_WIDTH = 60;

/** A column's title: press to sort, the arrow for its menu, the edge to change its width. */
export function HeaderCell<R>({ column, index, sort, onSort, onWrapChange, onResize }: HeaderCellProps<R>) {
  const cell = useRef<HTMLTableCellElement | null>(null);
  const from = useRef<{ x: number; width: number } | null>(null);
  const on = sort?.column === column.id ? sort.direction : null;
  const sortable = Boolean(column.sortable && onSort);
  const entries: MenuEntry[] = [
    ...(sortable ? [{ id: 'asc', label: 'Sort Ascending', checked: on === 'asc', onSelect: () => onSort!({ column: column.id, direction: 'asc' }) }, { id: 'desc', label: 'Sort Descending', checked: on === 'desc', onSelect: () => onSort!({ column: column.id, direction: 'desc' }) }] satisfies MenuEntry[] : []),
    ...(sortable && onWrapChange ? [{ type: 'divider' } as const] : []),
    ...(onWrapChange ? [{ id: 'wrap', label: 'Wrap text', checked: Boolean(column.wrap), onSelect: () => onWrapChange(column.id, true) }, { id: 'clip', label: 'Clip text', checked: !column.wrap, onSelect: () => onWrapChange(column.id, false) }] satisfies MenuEntry[] : []),
    ...(column.menu ?? []),
  ];
  const title: ReactNode = <span className="slds-truncate" title={column.label}>{column.label}</span>;
  const width = (): number => cell.current?.offsetWidth ?? column.width ?? 120;
  const resize = (w: number): void => onResize?.(column.id, Math.max(column.minWidth ?? MIN_WIDTH, Math.round(w)));
  const down = (e: PointerEvent): void => { e.preventDefault(); e.stopPropagation(); from.current = { x: e.clientX, width: width() }; e.currentTarget.setPointerCapture(e.pointerId); };
  return (
    <th ref={cell} scope="col" role="columnheader" aria-colindex={index} aria-label={column.label} aria-sort={on ? (on === 'asc' ? 'ascending' : 'descending') : sortable ? 'none' : undefined} className={cx('sf-th', column.align && `sf-align-${column.align}`, on && 'sf-th_sorted')}>
      <div className="sf-th-inner">
        {sortable
          ? <button type="button" className="sf-th-sort" onClick={() => onSort!({ column: column.id, direction: on === 'asc' ? 'desc' : 'asc' })}><span className="slds-assistive-text">Sort by: </span>{title}{on ? <ButtonGlyph name={on === 'asc' ? 'utility:arrowup' : 'utility:arrowdown'} className="sf-sort-arrow" /> : null}</button>
          : <span className="sf-th-text">{title}</span>}
        {column.helpText ? <HelpText text={column.helpText} label={`Help ${column.label}`} /> : null}
        {entries.length && !column.noMenu ? <MenuButton icon="utility:chevrondown" variant="bare" size="x-small" className="sf-th-menu" label={`Show ${column.label} column actions`} items={entries} /> : null}
      </div>
      {onResize ? (
        <span role="separator" aria-orientation="vertical" aria-label={`${column.label} column width`} aria-valuenow={column.width} tabIndex={0} className="sf-th-edge" onPointerDown={down}
          onPointerMove={(e) => { if (from.current) resize(from.current.width + e.clientX - from.current.x); }} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); resize(width() + (e.key === 'ArrowRight' ? 10 : -10)); } }} />
      ) : null}
    </th>
  );
}
