import type { ReactNode } from 'react';
import { cx } from '../core/cx';
import { Icon, type IconName } from '../icons/Icon';

export interface VerticalNavItem { readonly id: string; readonly label: string; readonly icon?: IconName; readonly count?: number; readonly href?: string }
export interface VerticalNavSection { readonly id: string; readonly label?: string; readonly items: readonly VerticalNavItem[]; readonly after?: ReactNode }
export interface VerticalNavigationProps {
  readonly label: string;
  readonly sections: readonly VerticalNavSection[];
  readonly current: string | null;
  readonly onSelect: (id: string) => void;
}

/** A menu down the left side of a page. */
export function VerticalNavigation({ label, sections, current, onSelect }: VerticalNavigationProps) {
  return (
    <nav className="slds-nav-vertical sf-vertical-nav" aria-label={label}>
      {sections.map((s) => (
        <div key={s.id} className="slds-nav-vertical__section">
          {s.label ? <h2 id={`${s.id}-title`} className="slds-nav-vertical__title">{s.label}</h2> : null}
          <ul aria-labelledby={s.label ? `${s.id}-title` : undefined}>
            {s.items.map((i) => (
              <li key={i.id} className={cx('slds-nav-vertical__item', i.id === current && 'slds-is-active')}>
                <a href={i.href ?? '#'} className="slds-nav-vertical__action" aria-current={i.id === current ? 'page' : undefined} onClick={(e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); onSelect(i.id); } }}>
                  {i.icon ? <Icon name={i.icon} size={i.icon.startsWith('utility:') ? 'x-small' : 'small'} className="slds-m-right_x-small" /> : null}{i.label}
                  {i.count === undefined ? null : <span className="slds-badge slds-col_bump-left">{i.count}</span>}
                </a>
              </li>
            ))}
          </ul>
          {s.after}
        </div>
      ))}
    </nav>
  );
}
