import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { cx } from '../core/cx';
import { ButtonIcon } from './buttons';
import { MenuButton, type MenuEntry } from './menu';

export interface NavTab {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  /** "+ New Lead", recent records, recent lists. Without it the tab has no arrow. */
  readonly menu?: readonly MenuEntry[];
  /** A page that is not in the bar: "* Home" in italics with an X, at the end. */
  readonly temporary?: boolean;
  /** The page holds changes that are not saved: a star before the name. */
  readonly unsaved?: boolean;
}
export interface NavBarProps {
  readonly appName: string;
  readonly tabs: readonly NavTab[];
  readonly current: string | null;
  readonly onSelect: (id: string) => void;
  readonly onClose?: (id: string) => void;
  /** Called when a tab's arrow is pressed, to load its recent records. */
  readonly onMenuOpen?: (id: string) => void;
  /** The pencil at the far right: "Personalize your nav bar". */
  readonly onEdit?: () => void;
}

/** How many tabs fit; when not all do, room is kept for "More". */
export function tabsThatFit(widths: readonly number[], room: number, moreWidth: number): number {
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= room) return widths.length;
  let used = moreWidth;
  let n = 0;
  while (n < widths.length && used + widths[n]! <= room) { used += widths[n]!; n += 1; }
  return n;
}

const MORE = 84;
const plainClick = (e: MouseEvent): boolean => !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0;

/** The white bar with the app's name and its tabs. */
export function NavBar({ appName, tabs, current, onSelect, onClose, onMenuOpen, onEdit }: NavBarProps) {
  const list = useRef<HTMLUListElement | null>(null);
  const els = useRef(new Map<string, HTMLLIElement | null>());
  const widths = useRef(new Map<string, number>());
  const [fit, setFit] = useState(tabs.length);
  const key = (t: NavTab): string => `${t.id} ${t.label} ${t.unsaved ?? ''} ${t.temporary ?? ''} ${Boolean(t.menu)}`;
  const known = tabs.every((t) => widths.current.has(key(t)));
  const signature = tabs.map(key).join('|');
  const latest = useRef(tabs);
  latest.current = tabs;
  useLayoutEffect(() => {
    const bar = list.current;
    if (!bar) return;
    const measure = (): void => {
      for (const t of latest.current) { const w = els.current.get(t.id)?.offsetWidth; if (w) widths.current.set(key(t), w); }
      setFit(tabsThatFit(latest.current.map((t) => widths.current.get(key(t)) ?? 100), bar.clientWidth, MORE));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(bar);
    return () => watch.disconnect();
  }, [signature]);
  // Every tab is drawn once, to learn its width; after that the ones that do not fit go under "More".
  const shown = known ? tabs.slice(0, fit) : tabs;
  const rest = known ? tabs.slice(fit) : [];
  const name = (t: NavTab): string => `${t.temporary || t.unsaved ? '* ' : ''}${t.label}`;
  return (
    <div className="sf-nav-bar" id="sf-navigation" tabIndex={-1}>
      <div className="sf-nav-app"><span className="slds-truncate" title={appName}>{appName}</span></div>
      <nav className="sf-nav-tabs" aria-label="Global">
        <ul ref={list}>
          {shown.map((t) => {
            const on = t.id === current;
            return (
              <li key={t.id} ref={(el) => { els.current.set(t.id, el); }} className={cx('sf-nav-tab', on && 'sf-nav-tab_on', t.temporary && 'sf-nav-tab_temporary')}>
                <a href={t.href} title={name(t)} aria-current={on ? 'page' : undefined} onClick={(e) => { if (plainClick(e)) { e.preventDefault(); onSelect(t.id); } }}><span className="slds-truncate">{name(t)}</span></a>
                {t.menu ? <MenuButton icon="utility:chevrondown" variant="bare" size="x-small" align="start" width="medium" label={`${t.label} List`} items={t.menu} onOpenChange={(o) => { if (o) onMenuOpen?.(t.id); }} /> : null}
                {t.temporary && onClose ? <ButtonIcon icon="utility:close" size="x-small" label={`Close ${t.label}`} onClick={() => onClose(t.id)} /> : null}
              </li>
            );
          })}
          {rest.length ? (
            <li className={cx('sf-nav-tab', rest.some((t) => t.id === current) && 'sf-nav-tab_on')}>
              <MenuButton variant="base" label="More" align="end" className="sf-nav-more" items={rest.map((t) => ({ id: t.id, label: name(t), checked: t.id === current ? true : undefined }))} onSelect={onSelect} />
            </li>
          ) : null}
        </ul>
      </nav>
      {onEdit ? <ButtonIcon icon="utility:edit" label="Personalize your nav bar" className="sf-nav-edit" onClick={onEdit} /> : null}
    </div>
  );
}
