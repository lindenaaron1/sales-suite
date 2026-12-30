import { cloneElement, useCallback, useId, useRef, useState, type HTMLAttributes, type ReactElement, type ReactNode, type Ref } from 'react';
import { Portal } from '../core/area';
import { cx } from '../core/cx';
import { useDismiss, useFloat, type Side } from '../core/overlay';
import { ButtonGlyph, type IconName } from '../icons/Icon';

const NUBBIN: Record<Side, string> = { top: 'slds-nubbin_bottom', bottom: 'slds-nubbin_top', left: 'slds-nubbin_right', right: 'slds-nubbin_left' };

export interface TooltipProps {
  readonly content: ReactNode;
  readonly side?: Side;
  /** One element that can take focus. The tooltip shows while it is hovered or focused. */
  readonly children: ReactElement<HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> }>;
}

/** A dark tooltip. Escape hides it. */
export function Tooltip({ content, side = 'top', children }: TooltipProps) {
  const [near, setOpen] = useState(false);
  const open = near && Boolean(content);
  const anchor = useRef<HTMLElement | null>(null);
  const { ref: own } = children.props;
  const setAnchor = useCallback((element: HTMLElement | null) => {
    anchor.current = element;
    if (typeof own === 'function') own(element);
    else if (own) own.current = element;
  }, [own]);
  const id = useId();
  const float = useFloat(open, anchor, { side, align: 'center', gap: 12 });
  useDismiss(open, () => setOpen(false));
  const show = (): void => setOpen(true);
  const hide = (): void => setOpen(false);
  return (
    <>
      {cloneElement(children, { ref: setAnchor, onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide, 'aria-describedby': open ? id : undefined })}
      {open ? (
        <Portal>
          <div ref={float.ref} style={float.style} id={id} role="tooltip" className={cx('slds-popover slds-popover_tooltip sf-tooltip', NUBBIN[float.side])}>
            <div className="slds-popover__body">{content}</div>
          </div>
        </Portal>
      ) : null}
    </>
  );
}

/** The (i) after a label. */
export function HelpText({ text, label = 'Help', icon = 'utility:info' }: { readonly text: string; readonly label?: string; readonly icon?: IconName }) {
  return (
    <span className="slds-form-element__icon sf-help">
      <Tooltip content={text}>
        <button type="button" className="slds-button slds-button_icon" onClick={(e) => e.preventDefault()}>
          <ButtonGlyph name={icon} />
          <span className="slds-assistive-text">{label}</span>
        </button>
      </Tooltip>
    </span>
  );
}
