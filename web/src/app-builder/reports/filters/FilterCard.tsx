import { useRef, useState, type ReactNode } from 'react';
import { Button, ButtonIcon, Icon, Popover } from '../../../ui';

export interface FilterCardProps {
  /** "Status" */
  readonly label: string;
  /** "equals New" */
  readonly words: string;
  /** Its number in the filter logic. */
  readonly number?: number;
  readonly error?: string | null;
  readonly locked?: boolean;
  readonly startOpen?: boolean;
  readonly onRemove?: () => void;
  readonly onClose?: () => void;
  /** Draws the form of the little window; it calls `close` when it is done. Left out, the filter can only be read. */
  readonly editor?: (close: () => void) => ReactNode;
}

/** One filter in the panel: pressing it opens its editor beside it. */
export function FilterCard({ label, words, number, error, locked = false, startOpen = false, onRemove, onClose, editor }: FilterCardProps) {
  const anchor = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(startOpen);
  const close = (): void => { setOpen(false); onClose?.(); };
  const text = <><span className="rp-filter-label">{number === undefined ? null : <b>{number}. </b>}{label}{locked ? <> <Icon name="utility:lock" size="xx-small" title="Locked" /></> : null}</span><span className="rp-filter-words">{words}</span></>;
  return (
    <div ref={anchor} className="rp-filter" data-open={open || undefined} data-wrong={error ? true : undefined}>
      {editor ? <button type="button" className="rp-filter-open" aria-haspopup="dialog" aria-expanded={open} title={error ?? undefined} onClick={() => setOpen(true)}>{text}</button> : <div className="rp-filter-open">{text}</div>}
      {onRemove ? <ButtonIcon icon="utility:close" size="x-small" label={`Remove ${label} filter`} onClick={onRemove} /> : null}
      {open && editor ? <Popover open anchor={anchor} side="right" align="start" size="medium" label={`Edit ${label} filter`} title={`Filter by ${label}`} className="rp-filter-window" onClose={close}>{editor(close)}</Popover> : null}
    </div>
  );
}

/** Cancel and Apply under the form of a filter. */
export const ApplyBar = ({ onCancel, onApply, disabled }: { readonly onCancel: () => void; readonly onApply: () => void; readonly disabled?: boolean }) => (
  <div className="rp-end"><Button onClick={onCancel}>Cancel</Button><Button variant="brand" disabled={disabled} onClick={onApply}>Apply</Button></div>
);
