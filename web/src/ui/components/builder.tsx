import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { ButtonGlyph, Icon, type IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { MenuButton, type MenuEntry } from './menu';

export interface BuilderHeaderProps {
  /** The name shown at the left. */
  readonly name: string;
  readonly icon?: IconName;
  readonly onBack: () => void;
  readonly backLabel?: string;
  /** "Pages". What follows a divider stands on the grey foot of the menu. */
  readonly menus?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly icon?: IconName; readonly items: readonly MenuEntry[]; readonly onOpenChange?: (open: boolean) => void }>;
  /** The page or flow being edited. */
  readonly title?: ReactNode;
  readonly onHelp?: () => void;
  readonly actions?: ReactNode;
}

/** The dark 44px bar of every builder. */
export function BuilderHeader({ name, icon = 'utility:builder', onBack, backLabel = 'Back', menus = [], title, onHelp, actions }: BuilderHeaderProps) {
  return (
    <header className="sf-builder-header">
      <button type="button" className="sf-builder-back" onClick={onBack} title={backLabel}><ButtonGlyph name="utility:back" /><span className="slds-assistive-text">{backLabel}</span></button>
      <div className="sf-builder-name"><Icon name={icon} size="x-small" variant="inherit" /><span>{name}</span></div>
      {menus.map((m) => <MenuButton key={m.id} variant="base" align="start" width="medium" className="sf-builder-menu" listClassName="sf-builder-dropdown" label={m.label} items={m.items} onOpenChange={m.onOpenChange}
        before={m.icon ? <Icon name={m.icon} size="x-small" variant="inherit" /> : undefined} arrow="utility:chevrondown" />)}
      <div className="sf-builder-title slds-truncate">{title}</div>
      {actions}
      {onHelp ? <button type="button" className="sf-builder-help" onClick={onHelp}><Icon name="utility:help" size="x-small" variant="inherit" /><span>Help</span></button> : null}
    </header>
  );
}

export interface BuilderToolbarProps { readonly start?: ReactNode; readonly center?: ReactNode; readonly end?: ReactNode; readonly label?: string }

/** The white bar under it: tools at the left, view choices in the middle, Save at the right. */
export function BuilderToolbar({ start, center, end, label = 'Tools' }: BuilderToolbarProps) {
  return <div className="sf-builder-toolbar" role="toolbar" aria-label={label}><div className="sf-toolbar-part">{start}</div><div className="sf-toolbar-part">{center}</div><div className="sf-toolbar-part">{end}</div></div>;
}

export interface PanelProps {
  readonly title?: ReactNode;
  readonly side: 'left' | 'right';
  readonly width?: number;
  readonly onClose?: () => void;
  readonly onBack?: () => void;
  /** Above the scrolling part (tabs, a search box). */
  readonly top?: ReactNode;
  readonly footer?: ReactNode;
  readonly label?: string;
  readonly resizer?: ReactNode;
  readonly children: ReactNode;
}

/** A panel at the side of a page or a builder (palette, properties, filters). */
export function Panel({ title, side, width, onClose, onBack, top, footer, label, resizer, children }: PanelProps) {
  return (
    <aside className={cx('sf-panel', `sf-panel_${side}`)} style={width ? { width } : undefined} aria-label={label ?? (typeof title === 'string' ? title : undefined)}>
      {title || onClose ? (
        <div className="sf-panel-head">
          {onBack ? <ButtonIcon icon="utility:back" label="Back" onClick={onBack} /> : null}
          <h2 className="slds-truncate">{title}</h2>
          {onClose ? <ButtonIcon icon="utility:close" label="Close panel" onClick={onClose} /> : null}
        </div>
      ) : null}
      {top}
      <div className="sf-panel-body">{children}</div>
      {footer ? <div className="sf-panel-foot">{footer}</div> : null}
      {resizer}
    </aside>
  );
}

export interface PanelResizerProps {
  readonly width: number;
  readonly onResize: (width: number) => void;
  readonly min?: number;
  readonly max?: number;
  /** The side its panel is on. */
  readonly side: 'left' | 'right';
}

/** The edge of a panel that can be dragged; with the keyboard, left and right arrows. */
export function PanelResizer({ width, onResize, min = 200, max = 640, side }: PanelResizerProps) {
  const from = useRef<{ x: number; width: number } | null>(null);
  const keep = (w: number): number => Math.round(Math.max(min, Math.min(max, w)));
  const sign = side === 'left' ? 1 : -1;
  const onMove = (e: PointerEvent): void => { if (from.current) onResize(keep(from.current.width + sign * (e.clientX - from.current.x))); };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    onResize(keep(width + sign * (e.key === 'ArrowRight' ? 16 : -16)));
  };
  return (
    <div className={cx('sf-panel-resizer', `sf-panel-resizer_${side}`)} role="separator" aria-orientation="vertical" aria-label="Resize panel" aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0} onKeyDown={onKeyDown}
      onPointerDown={(e) => { from.current = { x: e.clientX, width }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={onMove} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} />
  );
}

export interface CanvasItemProps {
  readonly label: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onDelete?: () => void;
  /** Put the drag handle's props here (useDraggable). */
  readonly handle?: React.HTMLAttributes<HTMLElement>;
  readonly children: ReactNode;
}

/** A component on the App Builder's canvas: bright-blue outline and a small name tag when selected or hovered. */
export function CanvasItem({ label, selected, onSelect, onDelete, handle, children }: CanvasItemProps) {
  return (
    <div className={cx('sf-canvas-item', selected && 'sf-canvas-item_on')} role="group" aria-label={label} tabIndex={0}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSelect(); }}
      onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onSelect(); } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected && onDelete) { e.preventDefault(); e.stopPropagation(); onDelete(); } }}>
      <div className="sf-canvas-tag"><span {...handle} data-dnd-handle="" className="sf-canvas-handle"><ButtonGlyph name="utility:drag_and_drop" className="slds-button__icon_small" /><span>{label}</span></span>
        {onDelete ? <button type="button" title={`Delete ${label}`} onClick={(e) => { e.stopPropagation(); onDelete(); }}><ButtonGlyph name="utility:delete" className="slds-button__icon_small" /><span className="slds-assistive-text">Delete {label}</span></button> : null}
      </div>
      <div className="sf-canvas-content">{children}</div>
      <i /><i /><i /><i />
    </div>
  );
}

/** "Add Component(s) Here". */
export const EmptyRegion = ({ over, children = 'Add Component(s) Here' }: { readonly over?: boolean; readonly children?: ReactNode }) => <div className={cx('sf-empty-region', over && 'sf-empty-region_over')}>{children}</div>;
