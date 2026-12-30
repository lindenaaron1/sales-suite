import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { moveIndex } from '../core/keys';
import { useDismiss } from '../core/overlay';
import { Icon, type IconName } from '../icons/Icon';
import type { LookupItem } from './lookup';
import { mark } from './listbox';
import { MenuButton, type MenuEntry } from './menu';
import { ButtonIcon } from './buttons';

export interface HeaderAction {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  /** The red count on the bell. */
  readonly count?: number;
  /** Either a menu or a press. */
  readonly menu?: readonly MenuEntry[];
  readonly onPress?: (button: HTMLButtonElement) => void;
  readonly pressed?: boolean;
}
export interface GlobalHeaderProps {
  readonly logo: ReactNode;
  readonly search: ReactNode;
  readonly actions: readonly HeaderAction[];
  /** The picture of the person at the far right. */
  readonly user?: ReactNode;
}

/** The white 50px bar at the top: logo, search in the middle, icons and the person at the right. */
export function GlobalHeader({ logo, search, actions, user }: GlobalHeaderProps) {
  return (
    <header className="sf-global-header">
      <a href="#sf-navigation" className="slds-assistive-text slds-assistive-text_focus sf-skip">Skip to Navigation</a>
      <a href="#sf-main" className="slds-assistive-text slds-assistive-text_focus sf-skip">Skip to Main Content</a>
      <div className="sf-header-logo">{logo}</div>
      <div className="sf-header-search">{search}</div>
      <ul className="sf-header-actions">
        {actions.map((a) => (
          <li key={a.id} className={`sf-header-${a.id}`}>
            {a.menu ? <MenuButton icon={a.icon} label={a.label} items={a.menu} variant="container" /> : <ButtonIcon icon={a.icon} label={a.count ? `${a.label} (${a.count} new)` : a.label} variant="container" aria-expanded={a.pressed} onClick={(e) => a.onPress?.(e.currentTarget)} />}
            {a.count ? <span className="sf-header-count" aria-hidden="true">{a.count > 99 ? '99+' : a.count}</span> : null}
          </li>
        ))}
        {user ? <li>{user}</li> : null}
      </ul>
    </header>
  );
}

export interface SearchGroup { readonly label: string; readonly items: readonly LookupItem[] }
export interface GlobalSearchProps {
  readonly value: string;
  readonly onChange: (text: string) => void;
  /** Results while typing; the recent items before that. */
  readonly groups: readonly SearchGroup[];
  readonly loading?: boolean;
  readonly onPick: (item: LookupItem) => void;
  /** Enter, or "Show more results for ...": the full results page. */
  readonly onSubmit: (text: string) => void;
  /** The box was entered: time to ask for the recent items again. */
  readonly onOpen?: () => void;
  readonly placeholder?: string;
}

/** The search box of the header with its list of results grouped by object. */
export function GlobalSearch({ value, onChange, groups, loading, onPick, onSubmit, onOpen, placeholder = 'Search...' }: GlobalSearchProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const root = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useDismiss(open, () => setOpen(false), [root]);
  const text = value.trim();
  const items = groups.flatMap((g) => g.items);
  const more = text !== '';
  const count = items.length + (more ? 1 : 0);
  const take = (i: number): void => {
    setOpen(false);
    setAt(-1);
    input.current?.blur();
    if (more && i === 0) onSubmit(text);
    else { const item = items[more ? i - 1 : i]; if (item) onPick(item); }
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    const next = e.key === 'Home' || e.key === 'End' ? null : moveIndex(e.key, at, count);
    if (next !== null) { e.preventDefault(); setOpen(true); setAt(next); }
    else if (e.key === 'Enter') { e.preventDefault(); if (at >= 0 && open) take(at); else if (text) { setOpen(false); onSubmit(text); } }
    else if (e.key === 'Tab') setOpen(false);
  };
  let n = more ? 0 : -1;
  const row = (i: number) => ({ id: `${id}-${i}`, role: 'option' as const, 'aria-selected': i === at, className: cx('sf-search-row', i === at && 'sf-search-row_on'), onMouseMove: () => { if (i !== at) setAt(i); }, onMouseDown: (e: React.MouseEvent) => e.preventDefault(), onClick: () => take(i) });
  return (
    <div ref={root} className="sf-global-search">
      <Icon name="utility:search" size="x-small" className="sf-global-search-icon" />
      <input ref={input} type="search" role="combobox" aria-label="Search" aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined} aria-autocomplete="list" autoComplete="off" placeholder={placeholder}
        value={value} onFocus={() => { setOpen(true); onOpen?.(); }} onClick={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true); setAt(-1); }} onKeyDown={onKeyDown} />
      {open && (count > 0 || loading) ? (
        <div id={`${id}-list`} role="listbox" aria-label="Search results" className="sf-search-results">
          {more ? <div {...row(0)}><Icon name="utility:search" size="x-small" /><span className="slds-truncate">Show more results for &quot;{text}&quot;</span></div> : null}
          {groups.filter((g) => g.items.length > 0).map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <div className="sf-search-group">{g.label}</div>
              {g.items.map((item) => {
                n += 1;
                return <div key={item.id} {...row(n)}>{item.icon ? <Icon name={item.icon} size="small" /> : null}<span className="sf-search-text"><span className="slds-truncate">{mark(item.label, text)}</span>{item.description ? <span className="slds-truncate slds-text-color_weak">{item.description}</span> : null}</span></div>;
              })}
            </div>
          ))}
          {loading ? <div className="sf-search-group" role="status">Searching...</div> : null}
        </div>
      ) : null}
    </div>
  );
}
