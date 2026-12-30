import { cx } from '../core/cx';
import { Icon, type IconName } from '../icons/Icon';

export interface RailItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly href?: string;
  readonly onSelect?: () => void;
}
export interface AppRailProps { readonly items: readonly RailItem[]; readonly current: string }

/** The dark-blue strip at the left that switches apps; the current one has a white outline. */
export function AppRail({ items, current }: AppRailProps) {
  return (
    <nav className="sf-rail" aria-label="Apps">
      <ul>
        {items.map((i) => {
          const on = i.id === current;
          const inside = <><span className="sf-rail-icon"><Icon name={i.icon} size="small" variant="inherit" /></span><span className="sf-rail-label">{i.label}</span></>;
          return (
            <li key={i.id}>
              {i.href
                ? <a href={i.href} className={cx('sf-rail-item', on && 'sf-rail-item_on')} title={i.label} aria-current={on ? 'true' : undefined} onClick={(e) => { if (i.onSelect && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); i.onSelect(); } }}>{inside}</a>
                : <button type="button" className={cx('sf-rail-item', on && 'sf-rail-item_on')} title={i.label} aria-current={on ? 'true' : undefined} onClick={i.onSelect}>{inside}</button>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
