import { useId, useRef, type ReactNode } from 'react';
import { Portal } from '../core/area';
import { cx } from '../core/cx';
import { useDismiss, useFocusTrap } from '../core/overlay';
import { Button, ButtonIcon } from './buttons';

export interface ModalProps {
  readonly title: string;
  readonly onClose: () => void;
  /** small: 640px (the usual window). record: 840px, for a record and an action on it. medium, large: 70% and 90% of the page. full: the whole page. */
  readonly size?: 'small' | 'record' | 'medium' | 'large' | 'full';
  readonly tagline?: ReactNode;
  readonly footer?: ReactNode;
  /** Buttons at the left end of the footer. */
  readonly footerStart?: ReactNode;
  /** "* = Required Information" at the top right. */
  readonly requiredNote?: boolean;
  readonly titleAlign?: 'center' | 'left';
  /** Windows stay open when the dark page is clicked; pass true for a small window that closes. */
  readonly closeOnBackdrop?: boolean;
  readonly hideTitle?: boolean;
  /** No padding around the content (a table fills the window). */
  readonly flush?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A window over the darkened page. Escape closes it, Tab stays inside, the focus goes back afterwards. */
export function Modal({ title, onClose, size = 'small', tagline, footer, footerStart, requiredNote, titleAlign = 'center', closeOnBackdrop, hideTitle, flush, className, children }: ModalProps) {
  const id = useId();
  const root = useRef<HTMLElement | null>(null);
  useDismiss(true, onClose);
  useFocusTrap(root, true);
  return (
    <Portal>
      <div className="slds-backdrop slds-backdrop_open sf-backdrop" role="presentation" />
      <section ref={root} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={cx('slds-modal slds-fade-in-open', size === 'record' ? 'sf-modal_record' : size !== 'small' && `slds-modal_${size}`, 'sf-modal', className)}
        onMouseDown={(e) => {
          // React also sends a press in a calendar or a list here: these belong to the window but stand beside it on the page.
          const at = e.target as Element;
          if (closeOnBackdrop && e.button === 0 && e.currentTarget.contains(at) && !at.closest('.sf-modal-box')) onClose();
        }}>
        <div className="slds-modal__container">
          <div className="sf-modal-box">
            <ButtonIcon icon="utility:close" label="Cancel and close" variant="bare" size="large" className="slds-modal__close sf-modal-close" onClick={onClose} />
            <div className={cx('slds-modal__header', hideTitle && 'sf-modal-header_hidden', titleAlign === 'left' && 'sf-modal-header_left')}>
              <h1 id={id} className={cx('slds-modal__title', hideTitle && 'slds-assistive-text')}>{title}</h1>
              {tagline ? <p className="slds-m-top_x-small">{tagline}</p> : null}
            </div>
            <div className={cx('slds-modal__content', !flush && 'slds-p-around_medium')}>
              {requiredNote ? <div className="sf-required-note"><abbr className="slds-required">*</abbr> = Required Information</div> : null}
              {children}
            </div>
            {footer || footerStart ? <div className={cx('slds-modal__footer', Boolean(footerStart) && 'slds-modal__footer_directional')}>{footerStart ? <div className="sf-footer-start">{footerStart}</div> : null}<div className="sf-footer-end">{footer}</div></div> : null}
          </div>
        </div>
      </section>
    </Portal>
  );
}

export interface ConfirmModalProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly destructive?: boolean;
  readonly busy?: boolean;
  /** Enter, pressed without reading, then answers with Cancel. */
  readonly startOnCancel?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** The small question window ("Are you sure you want to delete this list view?"). */
export function ConfirmModal({ title, children, confirmLabel, cancelLabel = 'Cancel', destructive, busy, startOnCancel = false, onConfirm, onCancel }: ConfirmModalProps) {
  return (
    <Modal title={title} onClose={onCancel} className="sf-confirm" footer={<><Button onClick={onCancel} data-autofocus={startOnCancel || undefined}>{cancelLabel}</Button><Button variant={destructive ? 'destructive' : 'brand'} disabled={busy} onClick={onConfirm} data-autofocus={!startOnCancel || undefined}>{confirmLabel}</Button></>}>
      <div className="sf-confirm-text">{children}</div>
    </Modal>
  );
}
