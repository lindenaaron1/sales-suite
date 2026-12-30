import { useId, useRef, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { useDismiss } from '../core/overlay';
import { Icon, type IconName } from '../icons/Icon';
import { Badge } from './feedback';
import { ButtonIcon } from './buttons';
import { MenuButton } from './menu';

export interface DockedComposerProps {
  readonly title: string;
  readonly icon?: IconName;
  readonly expanded?: boolean;
  readonly onMinimize?: () => void;
  readonly onToggleSize?: () => void;
  readonly onClose: () => void;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}

/** One composer window at the bottom right (New Task, Email). `expanded` shows it large in the middle of the page. */
export function DockedComposer({ title, icon, expanded, onMinimize, onToggleSize, onClose, footer, children }: DockedComposerProps) {
  const id = useId();
  return (
    <section className={cx('slds-docked-composer slds-grid slds-grid_vertical slds-is-open sf-composer', expanded && 'sf-composer_expanded')} role="dialog" aria-labelledby={id}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) onMinimize?.(); }}>
      <header className="slds-docked-composer__header slds-grid slds-grid_align-spread slds-shrink-none">
        <div className="slds-media slds-media_center slds-no-space">
          {icon ? <div className="slds-media__figure slds-m-right_x-small"><Icon name={icon} size={icon.startsWith('utility:') ? 'x-small' : 'small'} /></div> : null}
          <div className="slds-media__body"><h2 className="slds-truncate" id={id} title={title}>{title}</h2></div>
        </div>
        <div className="slds-col_bump-left slds-shrink-none">
          {onMinimize ? <ButtonIcon icon="utility:minimize_window" label="Minimize" onClick={onMinimize} /> : null}
          {onToggleSize ? <ButtonIcon icon={expanded ? 'utility:pop_in' : 'utility:expand_alt'} label={expanded ? 'Shrink' : 'Maximize'} onClick={onToggleSize} /> : null}
          <ButtonIcon icon="utility:close" label="Close" onClick={onClose} />
        </div>
      </header>
      <div className="slds-docked-composer__body slds-p-around_small">{children}</div>
      {footer ? <footer className="slds-docked-composer__footer slds-shrink-none slds-grid slds-grid_align-end">{footer}</footer> : null}
    </section>
  );
}

export interface ComposerItem extends Omit<DockedComposerProps, 'expanded' | 'onMinimize' | 'onToggleSize'> {
  readonly id: string;
  readonly state: 'open' | 'minimized' | 'expanded';
}
export interface ComposerDockProps {
  readonly items: readonly ComposerItem[];
  readonly onStateChange: (id: string, state: ComposerItem['state']) => void;
}

/** All open composers side by side; the minimized ones wait at the bottom left under a button with their count. */
export function ComposerDock({ items, onStateChange }: ComposerDockProps) {
  const small = items.filter((i) => i.state === 'minimized');
  const big = items.find((i) => i.state === 'expanded');
  return (
    <>
      {big ? <div className="slds-backdrop slds-backdrop_open sf-composer-backdrop" /> : null}
      <div className="slds-docked_container sf-dock">
        {items.filter((i) => i.state !== 'minimized').map(({ id, state, ...rest }) => (
          <DockedComposer key={id} {...rest} expanded={state === 'expanded'} onMinimize={() => onStateChange(id, 'minimized')} onToggleSize={() => onStateChange(id, state === 'expanded' ? 'open' : 'expanded')} />
        ))}
      </div>
      {small.length > 0 ? (
        <div className="sf-dock-minimized">
          <MenuButton icon="utility:standard_objects" more align="start" label={`${small.length} minimized ${small.length === 1 ? 'window' : 'windows'}`} items={small.map((i) => ({ id: i.id, label: i.title, icon: i.icon }))} onSelect={(id) => onStateChange(id, 'open')} />
          <Badge tone="inverse">{small.length}</Badge>
        </div>
      ) : null}
    </>
  );
}

export interface UtilityItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly badge?: number;
  /** The panel. Drawn only while it is open, unless `eager`. */
  readonly content?: ReactNode;
  /** The panel is loaded with the bar and waits out of sight. */
  readonly eager?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly onPopOut?: () => void;
}
export interface UtilityBarProps {
  readonly items: readonly UtilityItem[];
  readonly openId: string | null;
  readonly onOpenChange: (id: string | null) => void;
}

/** The white bar fixed at the bottom. One panel at a time opens above its button. */
export function UtilityBar({ items, openId, onOpenChange }: UtilityBarProps) {
  const root = useRef<HTMLElement | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  useDismiss(openId !== null, () => { const b = openId ? buttons.current.get(openId) : null; onOpenChange(null); b?.focus(); });
  return (
    <footer ref={root} className="slds-utility-bar_container sf-utility-bar" aria-label="Utility Bar">
      <h2 className="slds-assistive-text">Utility Bar</h2>
      <ul className="slds-utility-bar">
        {items.map((i) => {
          const open = i.id === openId;
          return (
            <li key={i.id} className="slds-utility-bar__item">
              {(open || i.eager) && i.content ? (
                <div className="slds-utility-panel slds-grid slds-grid_vertical slds-is-open sf-utility-panel" role="dialog" aria-label={i.label} hidden={!open} style={{ width: i.width ?? 420, height: i.height ?? 480 }}>
                  <div className="slds-utility-panel__header slds-grid slds-shrink-none">
                    <div className="slds-media slds-media_center"><div className="slds-media__figure slds-m-right_x-small"><Icon name={i.icon} size={i.icon.startsWith('utility:') ? 'x-small' : 'small'} /></div><div className="slds-media__body"><h2>{i.label}</h2></div></div>
                    <div className="slds-col_bump-left slds-shrink-none">
                      <ButtonIcon icon="utility:minimize_window" label="Minimize" onClick={() => onOpenChange(null)} />
                      {i.onPopOut ? <ButtonIcon icon="utility:new_window" label="Pop-out" onClick={i.onPopOut} /> : null}
                    </div>
                  </div>
                  <div className="slds-utility-panel__body">{i.content}</div>
                </div>
              ) : null}
              <button ref={(el) => { buttons.current.set(i.id, el); }} type="button" className={cx('slds-button slds-utility-bar__action', open && 'slds-is-active')} aria-pressed={open} onClick={() => onOpenChange(open ? null : i.id)}>
                <Icon name={i.icon} size="x-small" variant="inherit" className="slds-m-right_x-small" />
                <span className="slds-utility-bar__text">{i.label}</span>
                {i.badge ? <span className="slds-badge slds-badge_inverse slds-m-left_x-small">{i.badge}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </footer>
  );
}
