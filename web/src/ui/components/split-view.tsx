import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { moveIndex } from '../core/keys';
import { Icon } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { Checkbox } from './choice';
import { Spinner } from './feedback';

export interface SplitRow { readonly id: string; readonly title: string; readonly topRight?: string; readonly line?: ReactNode; readonly bottomRight?: ReactNode; readonly unread?: boolean }
export interface SplitViewProps {
  readonly header?: ReactNode;
  readonly rows: readonly SplitRow[];
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly sortLabel?: string;
  readonly sortDirection?: 'asc' | 'desc';
  /** Boxes to tick several records for a button of the list. */
  readonly ticked?: readonly string[];
  readonly onTickedChange?: (ids: string[]) => void;
  readonly empty?: ReactNode;
  readonly loading?: boolean;
  /** The list was scrolled near its end. */
  readonly onEnd?: () => void;
  readonly label: string;
  /** The chosen record. */
  readonly children: ReactNode;
}

/** The narrow list at the left with the chosen record beside it. */
export function SplitView({ header, rows, selected, onSelect, open, onOpenChange, sortLabel, sortDirection = 'asc', ticked = [], onTickedChange, empty = 'No items to display.', loading, onEnd, label, children }: SplitViewProps) {
  const refs = useRef<Array<HTMLAnchorElement | null>>([]);
  const at = Math.max(0, rows.findIndex((r) => r.id === selected));
  const onKeyDown = (e: KeyboardEvent, i: number): void => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(rows[i]!.id); return; }
    const n = moveIndex(e.key, i, rows.length);
    if (n !== null) { e.preventDefault(); refs.current[n]?.focus(); }
  };
  return (
    <div className="sf-split">
      <div className={cx('slds-split-view_container sf-split-list', open ? 'slds-is-open' : 'slds-is-closed')}>
        <ButtonIcon icon="utility:left" label={open ? 'Close Split View' : 'Open Split View'} className="slds-split-view__toggle-button" aria-expanded={open} onClick={() => onOpenChange(!open)} />
        {open ? (
          <article className="slds-split-view slds-grid slds-grid_vertical slds-grow">
            {header ? <header className="slds-split-view__header">{header}</header> : null}
            <div className="slds-grid slds-grid_vertical slds-scrollable_none slds-grow sf-split-body">
              {sortLabel || onTickedChange ? (
                <div className="slds-split-view__list-header slds-grid sf-split-head">
                  {onTickedChange ? <Checkbox label={`Select all ${label}`} hideLabel checked={rows.length > 0 && ticked.length === rows.length} indeterminate={ticked.length > 0 && ticked.length < rows.length} onChange={(on) => onTickedChange(on ? rows.map((r) => r.id) : [])} /> : null}
                  {sortLabel ? <><span className="slds-assistive-text">Sorted by:</span><span>{sortLabel}</span><Icon name={sortDirection === 'asc' ? 'utility:arrowup' : 'utility:arrowdown'} size="xx-small" /></> : null}
                </div>
              ) : null}
              <ul className="slds-scrollable_y" role="listbox" aria-label={label} onScroll={(e) => { const el = e.currentTarget; if (onEnd && el.scrollTop + el.clientHeight > el.scrollHeight - 200) onEnd(); }}>
                {rows.map((r, i) => (
                  <li key={r.id} className={cx('slds-split-view__list-item', r.id === selected && 'sf-split-item_on')} role="presentation">
                    {onTickedChange ? <Checkbox label={`Select ${r.title}`} hideLabel checked={ticked.includes(r.id)} onChange={(on) => onTickedChange(on ? [...ticked, r.id] : ticked.filter((id) => id !== r.id))} /> : null}
                    <a ref={(el) => { refs.current[i] = el; }} className="slds-split-view__list-item-action slds-grow slds-has-flexi-truncate"
                      data-row={r.id} role="option" aria-selected={r.id === selected} tabIndex={i === at ? 0 : -1} onClick={() => onSelect(r.id)} onKeyDown={(e) => onKeyDown(e, i)}>
                      {r.unread ? <span className="slds-indicator_unread" title="unread" /> : null}
                      <div className="slds-grid sf-split-line"><span className="slds-truncate slds-text-body_regular slds-text-color_default" title={r.title}>{r.title}</span><span className="slds-col_bump-left">{r.topRight}</span></div>
                      {r.line || r.bottomRight ? <div className="slds-grid sf-split-line"><span className="slds-truncate">{r.line}</span><span className="slds-col_bump-left">{r.bottomRight}</span></div> : null}
                    </a>
                  </li>
                ))}
                {rows.length === 0 && !loading ? <li className="sf-split-empty">{empty}</li> : null}
                {loading ? <li className="sf-split-empty"><Spinner size="small" /></li> : null}
              </ul>
            </div>
          </article>
        ) : null}
      </div>
      <div className="sf-split-record">{children}</div>
    </div>
  );
}
