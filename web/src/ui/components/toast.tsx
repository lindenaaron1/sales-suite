import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Portal } from '../core/area';
import { cx } from '../core/cx';
import { Icon, type IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';
export interface ToastOptions {
  readonly title: ReactNode;
  readonly message?: ReactNode;
  readonly variant?: ToastVariant;
  /** dismissible: goes away by itself or with the X. pester: only by itself. sticky: only with the X. */
  readonly mode?: 'dismissible' | 'pester' | 'sticky';
  /** The text holds a link, so it stays longer. */
  readonly hasLink?: boolean;
}
interface Shown extends ToastOptions { readonly id: number }

/** How long a message stays: 4.8 seconds, 9.6 with a link. Errors and warnings stay until the person closes them. */
export function toastTime({ variant = 'info', mode, hasLink }: Pick<ToastOptions, 'variant' | 'mode' | 'hasLink'>): number | null {
  const used = mode ?? (variant === 'error' || variant === 'warning' ? 'sticky' : 'dismissible');
  return used === 'sticky' ? null : hasLink ? 9600 : 4800;
}

const Toasts = createContext<((t: ToastOptions) => void) | null>(null);

/** Returns a function that shows a message at the top of the page. */
export function useToast(): (t: ToastOptions) => void {
  const show = useContext(Toasts);
  if (!show) throw new Error('useToast needs a <ToastProvider> around it');
  return show;
}

const ICONS: Record<ToastVariant, IconName> = { success: 'utility:success', error: 'utility:error', warning: 'utility:warning', info: 'utility:info' };
const MOST = 3;

/** Holds the messages: centred at the top, the newest on top, three at a time. Put one inside SfArea. */
export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [list, setList] = useState<readonly Shown[]>([]);
  const next = useRef(1);
  const show = useCallback((t: ToastOptions) => { const id = next.current++; setList((l) => [{ ...t, id }, ...l]); }, []);
  const drop = useCallback((id: number) => setList((l) => l.filter((t) => t.id !== id)), []);
  const value = useMemo(() => show, [show]);
  return (
    <Toasts.Provider value={value}>
      {children}
      {list.length ? <Portal><div className="slds-notify_container sf-toasts">{list.slice(0, MOST).map((t) => <Toast key={t.id} {...t} onClose={() => drop(t.id)} />)}</div></Portal> : null}
    </Toasts.Provider>
  );
}

export interface ToastProps extends ToastOptions { readonly onClose: () => void }

export function Toast({ title, message, variant = 'info', mode, hasLink, onClose }: ToastProps) {
  const [held, setHeld] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  const time = toastTime({ variant, mode, hasLink });
  useEffect(() => {
    if (time === null || held) return;
    const t = setTimeout(() => close.current(), time);
    return () => clearTimeout(t);
  }, [time, held]);
  return (
    <div className={cx('slds-notify slds-notify_toast', `slds-theme_${variant}`)} role={variant === 'error' ? 'alert' : 'status'} onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      <span className="slds-assistive-text">{variant}</span>
      <Icon name={ICONS[variant]} size="small" variant="inherit" className="slds-m-right_small slds-no-flex slds-align-top" />
      <div className="slds-notify__content"><h2 className="slds-text-heading_small">{title}</h2>{message ? <p>{message}</p> : null}</div>
      {mode === 'pester' ? null : <div className="slds-notify__close"><ButtonIcon icon="utility:close" label="Close" variant="bare-inverse" onClick={onClose} /></div>}
    </div>
  );
}

/** A coloured line inside a card or a window ("Heads up: ..."). */
export function InlineAlert({ variant = 'info', children }: { readonly variant?: ToastVariant; readonly children: ReactNode }) {
  return <div className={cx('sf-inline-alert', `sf-inline-alert_${variant}`)} role={variant === 'error' ? 'alert' : 'note'}><Icon name={ICONS[variant]} size="x-small" variant="inherit" /><div>{children}</div></div>;
}
