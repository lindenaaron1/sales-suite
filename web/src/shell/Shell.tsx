import { createContext, useContext, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Avatar, Button, cx, GlobalHeader, Popover } from '../ui';
import { useGo } from '../lib/unsaved';
import { Logo } from './Rail';
import './shell.css';

export interface ShellView {
  /** The dark strip at the far left with the other apps. */
  readonly rail: ReactNode;
  readonly user?: { readonly name: string; readonly email?: string | null } | null;
}
export const ShellContext = createContext<ShellView>({ rail: null });

/** The strip of apps and the header, around the App Builder and the settings. */
export function Shell({ side, children }: { readonly side?: ReactNode; readonly children: ReactNode }) {
  const { rail } = useContext(ShellContext);
  /** In a narrow window the menu at the side is folded away, and this button opens it. */
  const [menu, setMenu] = useState(false);
  return (
    <div className="lb-frame">
      {rail}
      <div className="lb-stage">
        <GlobalHeader logo={<PlainLink to="/" className="lb-logo"><Logo /></PlainLink>} search={null} actions={[]} user={<Person />} />
        <div className="lb-under-header">
          {side ? (
            <>
              <Button className="lb-menu-button" icon="utility:rows" aria-expanded={menu} aria-controls="sf-navigation" onClick={() => setMenu(!menu)}>Menu</Button>
              <div id="sf-navigation" className={cx('lb-side', !menu && 'lb-side_folded')} tabIndex={-1} onClick={(e) => { if ((e.target as Element).closest('a')) setMenu(false); }}>{side}</div>
            </>
          ) : null}
          <main id="sf-main" className="lb-main" tabIndex={-1}>{children}</main>
        </div>
      </div>
    </div>
  );
}

/** A link that asks before unsaved changes are lost; with Ctrl or Shift the browser opens it beside this page. */
export function PlainLink({ to, className, current, children }: { readonly to: string; readonly className?: string; readonly current?: boolean; readonly children: ReactNode }) {
  const go = useGo();
  const onClick = (e: MouseEvent): void => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    go(to);
  };
  return <a className={className} href={to} aria-current={current ? 'page' : undefined} onClick={onClick}>{children}</a>;
}

function Person() {
  const { user } = useContext(ShellContext);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const name = user?.name ?? 'Owner';
  return (
    <>
      <button ref={button} type="button" className="slds-button lb-avatar" aria-label="View profile" aria-expanded={open} onClick={() => setOpen(!open)}><Avatar name={name} size="small" /></button>
      {open ? (
        <Popover open anchor={button as RefObject<HTMLElement | null>} align="end" label="View profile" onClose={() => setOpen(false)} trapFocus>
          <div className="lb-person">
            <Avatar name={name} size="large" />
            <div>
              <p className="lb-person-name">{name}</p>
              {user?.email ? <p className="lb-weak">{user.email}</p> : null}
              <p className="lb-person-links">
                <PlainLink to="/settings">Settings</PlainLink>
              </p>
            </div>
          </div>
        </Popover>
      ) : null}
    </>
  );
}
