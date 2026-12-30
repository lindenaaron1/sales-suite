import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { useAskToLeave, useGo } from '../lib/unsaved';
import { signOut, useTeam } from '../team/store';
import { Avatar, cx, Icon, useToast } from '../ui';
import { appIcon, HEX, lettersOf, textOn } from './app-look';
import { useStripApps } from './own-apps';
import './shell.css';

export const BUILDER_HOME = '/builder';
export const SALES_HOME = '/sales';
export const ownAppHref = (name: string): string => `/apps/${encodeURIComponent(name)}`;

/** The square of an app in the strip: its icon or its first letters, on its color. */
export function AppMark({ label, icon, color }: { readonly label: string; readonly icon?: string | null; readonly color?: string | null }) {
  const symbol = appIcon(icon);
  const style: CSSProperties | undefined = color && HEX.test(color) ? { background: color, color: textOn(color) } : undefined;
  return (
    <span className={cx('sf-rail-icon', style && 'st-mark_colored', !symbol && 'st-mark_letters')} style={style}>
      {symbol ? <Icon name={symbol} size="small" variant={symbol.startsWith('utility:') ? 'inherit' : undefined} /> : <span aria-hidden="true">{lettersOf(label)}</span>}
    </span>
  );
}

/** The dark-blue strip at the left: the App Builder, Sales, then every app built here that is switched on. `current` is the app's address. */
export function Rail({ current }: { readonly current: string | null }) {
  const go = useGo();
  const { builder, sales, own } = useStripApps();
  const { state, me } = useTeam();
  const team = state !== null && state.mode !== 'solo';
  const item = (href: string, label: string, mark: ReactNode): ReactNode => {
    const on = href === current;
    const onClick = (e: MouseEvent): void => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      go(href);
    };
    return (
      <li key={href}>
        <a href={href} className={cx('sf-rail-item', on && 'sf-rail-item_on')} title={label} aria-current={on ? 'true' : undefined} onClick={onClick}>{mark}<span className="sf-rail-label">{label}</span></a>
      </li>
    );
  };
  return (
    <nav className={cx('sf-rail', team && 'st-rail_team')} aria-label="Apps">
      <ul>
        {builder ? item(BUILDER_HOME, 'App Builder', <AppMark label="App Builder" icon="utility:builder" />) : null}
        {sales ? item(SALES_HOME, sales.label, <AppMark {...sales} />) : null}
        {own.map((a) => item(ownAppHref(a.name), a.label, <AppMark {...a} />))}
      </ul>
      {team && me ? <Me name={me.user.name} item={item} /> : null}
    </nav>
  );
}

/** At the foot of the strip, in a team: who is signed in, and the way out. */
function Me({ name, item }: { readonly name: string; readonly item: (href: string, label: string, mark: ReactNode) => ReactNode }) {
  const ask = useAskToLeave();
  const toast = useToast();
  const leave = (): void => ask(() => { signOut().catch(() => toast({ variant: 'error', title: 'You are still signed in: Sales Suite did not answer. Try again.' })); }, true);
  return (
    <ul className="st-rail-foot">
      {item('/settings/sign-in', name, <span className="sf-rail-icon"><Avatar name={name} size="small" /></span>)}
      <li><button type="button" className="sf-rail-item" title="Sign out" onClick={leave}><span className="sf-rail-icon"><Icon name="utility:logout" size="small" variant="inherit" /></span><span className="sf-rail-label">Sign out</span></button></li>
    </ul>
  );
}

/** The program's picture and name, at the top left of every page. */
export function Logo({ className }: { readonly className?: string }) {
  return <span className={cx('st-logo', className)}><img src="/logo.svg" alt="" /><span>Sales Suite</span></span>;
}
