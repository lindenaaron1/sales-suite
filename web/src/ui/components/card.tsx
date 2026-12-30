import type { ReactNode } from 'react';
import { cx } from '../core/cx';
import { Icon, type IconName } from '../icons/Icon';
import { Button } from './buttons';
import { MenuButton, type MenuEntry } from './menu';

export interface CardProps {
  readonly title?: ReactNode;
  readonly icon?: IconName;
  readonly href?: string;
  readonly actions?: ReactNode;
  readonly footer?: ReactNode;
  /** No padding around the content (a table or a list fills the card). */
  readonly flush?: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}

/** A white card with 20px corners. */
export function Card({ title, icon, href, actions, footer, flush, className, children }: CardProps) {
  return (
    <article className={cx('slds-card', className)}>
      {title || actions ? (
        <div className="slds-card__header slds-grid">
          <header className="slds-media slds-media_center slds-has-flexi-truncate">
            {icon ? <div className="slds-media__figure"><Icon name={icon} size="small" /></div> : null}
            <div className="slds-media__body"><h2 className="slds-card__header-title">{href ? <a href={href} className="slds-card__header-link slds-truncate">{title}</a> : <span className="slds-truncate">{title}</span>}</h2></div>
            {actions ? <div className="slds-no-flex">{actions}</div> : null}
          </header>
        </div>
      ) : null}
      <div className={cx('slds-card__body', !flush && 'slds-card__body_inner')}>{children}</div>
      {footer ? <footer className="slds-card__footer">{footer}</footer> : null}
    </article>
  );
}

export interface ActionItem {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
}
export interface ActionBarProps {
  readonly actions: readonly ActionItem[];
  /** How many show as buttons; the rest go under the arrow ("Show more actions"). */
  readonly visible?: number;
  readonly label?: string;
}

/** The joined buttons of a record or list header. */
export function ActionBar({ actions, visible = 3, label = 'Actions' }: ActionBarProps) {
  const first = actions.slice(0, visible);
  const rest: MenuEntry[] = actions.slice(visible).map((a) => ({ id: a.id, label: a.label, disabled: a.disabled, destructive: a.destructive, onSelect: a.onSelect }));
  if (actions.length === 0) return null;
  return (
    <div className="slds-button-group sf-button-group" role="group" aria-label={label}>
      {first.map((a) => <Button key={a.id} disabled={a.disabled} onClick={a.onSelect}>{a.label}</Button>)}
      {rest.length ? <MenuButton icon="utility:down" label="Show more actions" items={rest} /> : null}
    </div>
  );
}
