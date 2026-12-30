import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Portal } from '../core/area';
import { cx } from '../core/cx';
import { moveIndex } from '../core/keys';
import { useDismiss, useFloat } from '../core/overlay';
import { Icon, type IconName } from '../icons/Icon';

export interface ListOption {
  readonly value: string;
  readonly label: string;
  /** The grey second line. */
  readonly description?: string;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  /** Rows with the same group sit under its heading; keep them together. */
  readonly group?: string;
}

/** The state of an open list under a box: which row is lit, and the keys that move it. */
export function useListbox(options: readonly ListOption[], opts: { onChoose: (o: ListOption) => void; onClose?: () => void; startAt?: (options: readonly ListOption[]) => number }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  useEffect(() => { if (active >= options.length) setActive(options.length - 1); }, [options, active]);
  const show = (): void => { if (!open) { setOpen(true); setActive(opts.startAt?.(options) ?? -1); } };
  const hide = (): void => { if (open) { setOpen(false); opts.onClose?.(); } };
  /** true when the key was used. */
  const onKey = (e: KeyboardEvent): boolean => {
    if (!open) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
      e.preventDefault();
      show();
      return true;
    }
    // Home and End belong to the text in a searchable box.
    const next = e.key === 'Home' || e.key === 'End' ? null : moveIndex(e.key, active, options.length, (i) => options[i]?.disabled ?? false);
    if (next !== null) { e.preventDefault(); setActive(next); return true; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const o = options[active];
      if (o && !o.disabled) opts.onChoose(o);
      return true;
    }
    if (e.key === 'Tab') hide();
    return false;
  };
  return { open, active, setActive, show, hide, onKey };
}

interface ListboxProps {
  readonly id: string;
  readonly label: string;
  readonly open: boolean;
  readonly anchor: RefObject<HTMLElement | null>;
  readonly options: readonly ListOption[];
  readonly active: number;
  readonly selected: readonly string[];
  readonly multiple?: boolean;
  readonly onHover: (i: number) => void;
  readonly onChoose: (o: ListOption) => void;
  readonly onClose: () => void;
  readonly loading?: boolean;
  /** Shown when there is no row. */
  readonly empty?: string;
  readonly before?: ReactNode;
  readonly after?: ReactNode;
  /** Bigger rows with an icon and two lines (Lookup). */
  readonly entity?: boolean;
  readonly markText?: string;
}

export const optionId = (listId: string, i: number): string => `${listId}-o${i}`;

/** The list itself. The box above keeps the focus and names the lit row (aria-activedescendant). */
export function Listbox({ id, label, open, anchor, options, active, selected, multiple, onHover, onChoose, onClose, loading, empty = 'No matches.', before, after, entity, markText }: ListboxProps) {
  const { ref, style } = useFloat(open, anchor, { sameWidth: true });
  const list = useRef<HTMLUListElement | null>(null);
  useDismiss(open, onClose, [ref, anchor]);
  useEffect(() => { list.current?.querySelector(`[id="${optionId(id, active)}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active, id, open]);
  if (!open) return null;
  let group: string | undefined;
  return (
    <Portal>
      {/* A press inside must not take the focus from the box. */}
      <div ref={ref} style={style} className="slds-dropdown sf-floating sf-listbox" onMouseDown={(e) => e.preventDefault()}>
        {before}
        <ul ref={list} id={id} role="listbox" aria-label={label} aria-multiselectable={multiple || undefined} className="slds-listbox slds-listbox_vertical">
          {options.map((o, i) => {
            const heading = o.group !== group && o.group ? <li key={`g-${o.group}`} role="presentation" className="slds-listbox__item"><div className="slds-media slds-listbox__option slds-listbox__option_plain slds-media_small"><h3 className="slds-listbox__option-header">{o.group}</h3></div></li> : null;
            group = o.group;
            const on = selected.includes(o.value);
            return [heading, (
              <li key={o.value} role="presentation" className="slds-listbox__item">
                <div
                  id={optionId(id, i)} role="option" aria-selected={on} aria-disabled={o.disabled || undefined}
                  className={cx('slds-media slds-listbox__option slds-media_center slds-media_small', entity ? 'slds-listbox__option_entity' : 'slds-listbox__option_plain', o.description && 'slds-listbox__option_has-meta', on && 'slds-is-selected', i === active && 'slds-has-focus')}
                  onMouseMove={() => { if (i !== active) onHover(i); }} onClick={() => { if (!o.disabled) onChoose(o); }}
                >
                  {entity ? null : <span className="slds-media__figure slds-listbox__option-icon">{on ? <Icon name="utility:check" size="x-small" variant="brand" /> : null}</span>}
                  {o.icon ? <span className="slds-media__figure"><Icon name={o.icon} size="small" /></span> : null}
                  <span className="slds-media__body">
                    <span className={cx('slds-truncate', entity && 'slds-listbox__option-text slds-listbox__option-text_entity')} title={o.label}>{mark(o.label, markText)}</span>
                    {o.description ? <span className="slds-listbox__option-meta slds-listbox__option-meta_entity slds-truncate">{o.description}</span> : null}
                  </span>
                </div>
              </li>
            )];
          })}
          {options.length === 0 && !loading ? <li role="presentation" className="slds-listbox__item sf-listbox-empty"><span role="status">{empty}</span></li> : null}
          {loading ? <li role="presentation" className="slds-listbox__item sf-listbox-empty"><span className="sf-input-spinner sf-inline" role="status"><span className="slds-assistive-text">Loading</span></span></li> : null}
        </ul>
        {after}
      </div>
    </Portal>
  );
}

/** The typed letters are bold in each row. */
export function mark(text: string, typed: string | undefined): ReactNode {
  const at = typed ? text.toLowerCase().indexOf(typed.trim().toLowerCase()) : -1;
  if (!typed?.trim() || at < 0) return text;
  const end = at + typed.trim().length;
  return <>{text.slice(0, at)}<mark>{text.slice(at, end)}</mark>{text.slice(end)}</>;
}
