import { useId, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Portal } from '../core/area';
import { cx } from '../core/cx';
import { useDismiss, useFloat, useFocusTrap, type Align, type Side } from '../core/overlay';
import { ButtonIcon } from './buttons';

export interface PopoverProps {
  readonly open: boolean;
  readonly anchor: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly side?: Side;
  readonly align?: Align;
  readonly title?: string;
  /** Used when there is no title. */
  readonly label?: string;
  readonly footer?: ReactNode;
  readonly size?: 'small' | 'medium' | 'large' | 'full-width';
  readonly hideClose?: boolean;
  /** Takes the focus and keeps Tab inside (a small form). Off for a hover card. */
  readonly trapFocus?: boolean;
  /** Draws the little arrow towards the anchor. */
  readonly nubbin?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

const NUBBIN: Record<Side, string> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** A small window beside the element that opened it (a filter, the Timeline Settings, the user card). */
export function Popover({ open, anchor, onClose, side = 'bottom', align = 'center', title, label, footer, size, hideClose, trapFocus = true, nubbin = true, className, children }: PopoverProps) {
  const id = useId();
  const { ref, style, side: used, toward } = useFloat(open, anchor, { side, align, gap: nubbin ? 14 : 4 });
  const root: RefObject<HTMLElement | null> = useRef(null);
  useDismiss(open, onClose, [ref, anchor]);
  useFocusTrap(root, open && trapFocus);
  if (!open) return null;
  return (
    <Portal>
      <section
        ref={(el: HTMLDivElement | null) => { ref.current = el; root.current = el; }} style={{ ...style, '--toward': `${toward}px` } as CSSProperties} role="dialog" aria-labelledby={title ? id : undefined} aria-label={title ? undefined : label} tabIndex={-1}
        className={cx('slds-popover sf-popover', nubbin && `slds-nubbin_${NUBBIN[used]}`, size && `slds-popover_${size}`, className)}
      >
        {hideClose ? null : <ButtonIcon icon="utility:close" label="Close" size="small" className="slds-float_right slds-popover__close" onClick={onClose} />}
        {title ? <header className="slds-popover__header"><h2 id={id} className="slds-text-heading_small">{title}</h2></header> : null}
        <div className="slds-popover__body">{children}</div>
        {footer ? <footer className="slds-popover__footer">{footer}</footer> : null}
      </section>
    </Portal>
  );
}
