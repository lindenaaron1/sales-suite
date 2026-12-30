import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Portal } from '../core/area';
import { cx } from '../core/cx';
import { TypedWord, isLetterKey, moveIndex, typeAhead } from '../core/keys';
import { useDismiss, useFloat, type Align } from '../core/overlay';
import { ButtonGlyph, Icon, type IconName, type UtilityIconName } from '../icons/Icon';
import { Button, ButtonIcon, type ButtonIconProps, type ButtonVariant } from './buttons';

export type MenuEntry =
  | {
      readonly type?: 'item';
      readonly id: string;
      readonly label: string;
      readonly icon?: IconName;
      /** Shown at the right end, as in "Select list display". */
      readonly rightIcon?: `utility:${UtilityIconName}`;
      /** true or false makes it a tickable entry; true shows the check mark. */
      readonly checked?: boolean;
      readonly disabled?: boolean;
      readonly href?: string;
      readonly description?: string;
      readonly destructive?: boolean;
      readonly onSelect?: () => void;
      /** Ticking keeps the menu open. */
      readonly keepOpen?: boolean;
    }
  | { readonly type: 'divider' }
  | { readonly type: 'header'; readonly label: string };

type Item = Extract<MenuEntry, { id: string }>;
const isItem = (e: MenuEntry): e is Item => e.type === undefined || e.type === 'item';

export interface MenuListProps {
  readonly items: readonly MenuEntry[];
  readonly label: string;
  readonly onClose: (returnFocus: boolean) => void;
  readonly onSelect?: (id: string) => void;
  readonly startAt?: 'first' | 'last';
  readonly className?: string;
  /** Extra content above the entries (a search box, for example). */
  readonly before?: ReactNode;
}

/** The open list of a menu. DropdownMenu and MenuButton place it; use it alone inside a popover of your own. */
export function MenuList({ items, label, onClose, onSelect, startAt = 'first', className, before }: MenuListProps) {
  const entries = items.filter(isItem);
  const refs = useRef<Array<HTMLAnchorElement | null>>([]);
  const word = useRef(new TypedWord());
  const off = (i: number): boolean => entries[i]?.disabled ?? false;
  useEffect(() => {
    if (before) return;
    const i = startAt === 'last' ? moveIndex('End', 0, entries.length) : moveIndex('Home', 0, entries.length);
    if (i !== null) refs.current[i]?.focus({ preventScroll: true });
    // Only when the menu opens; later changes of the entries keep the focus where it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = (item: Item): void => {
    if (item.disabled) return;
    if (!item.keepOpen) onClose(true);
    item.onSelect?.();
    onSelect?.(item.id);
  };
  const onKeyDown = (e: KeyboardEvent, i: number): void => {
    // Focus goes back to the button first, so Tab continues from there.
    if (e.key === 'Tab') { onClose(true); return; }
    if (e.key === ' ' || (e.key === 'Enter' && !entries[i]!.href)) { e.preventDefault(); choose(entries[i]!); return; }
    const next = moveIndex(e.key, i, entries.length) ?? (isLetterKey(e) ? typeAhead(entries.map((x) => x.label), word.current.add(e.key), i) : null);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    refs.current[next]?.focus();
  };
  let n = -1;
  return (
    <>
      {before}
      <ul className={cx('slds-dropdown__list', className)} role="menu" aria-label={label}>
        {items.map((entry, at) => {
          if (entry.type === 'divider') return <li key={`d${at}`} className="slds-has-divider_top-space" role="separator" />;
          if (entry.type === 'header') return <li key={`h${at}`} className="slds-dropdown__header slds-truncate sf-menu-header" role="separator" title={entry.label}><span>{entry.label}</span></li>;
          if (!isItem(entry)) return null;
          n += 1;
          const i = n;
          const tick = entry.checked !== undefined;
          return (
            <li key={entry.id} className={cx('slds-dropdown__item', entry.checked && 'slds-is-selected')} role="presentation">
              <a
                ref={(el) => { refs.current[i] = el; }} role={tick ? 'menuitemcheckbox' : 'menuitem'} aria-checked={entry.checked} aria-disabled={entry.disabled || undefined}
                tabIndex={-1} href={entry.disabled ? undefined : entry.href} className={cx(entry.destructive && 'slds-has-error')}
                onClick={(e) => { if (!entry.href) e.preventDefault(); if (!off(i)) choose(entry); }} onKeyDown={(e) => onKeyDown(e, i)}
              >
                <span className="slds-truncate" title={entry.label}>
                  {tick ? <Icon name="utility:check" size="x-small" variant="inherit" className="slds-icon_selected slds-m-right_x-small" /> : null}
                  {entry.icon ? <Icon name={entry.icon} size={entry.icon.startsWith('utility:') ? 'x-small' : 'small'} className="slds-m-right_x-small" /> : null}
                  {entry.label}
                  {entry.description ? <span className="sf-menu-note">{entry.description}</span> : null}
                </span>
                {entry.rightIcon ? <Icon name={entry.rightIcon} size="x-small" className="slds-m-left_small" /> : null}
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export interface DropdownMenuProps extends Omit<MenuListProps, 'onClose'> {
  readonly open: boolean;
  readonly anchor: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  /** Something else that opens and closes it: a press there is not one outside the menu. */
  readonly opener?: RefObject<HTMLElement | null>;
  readonly align?: Align;
  readonly width?: 'xx-small'| 'x-small' | 'small' | 'medium' | 'large';
  /** Sets how many rows show before the list scrolls. */
  readonly rows?: 5 | 7 | 10;
}

/** A menu beside the element that opened it. The caller holds `open`. */
export function DropdownMenu({ open, anchor, opener = anchor, onClose, align = 'start', width, rows = 10, className, ...list }: DropdownMenuProps) {
  const { ref, style } = useFloat(open, anchor, { align });
  useDismiss(open, () => { onClose(); anchor.current?.focus(); }, [ref, anchor, opener]);
  if (!open) return null;
  return (
    <Portal>
      <div ref={ref} style={style} className={cx('slds-dropdown sf-floating', width && `slds-dropdown_${width}`, `slds-dropdown_length-${rows}`, className)}>
        <MenuList {...list} onClose={(back) => { onClose(); if (back) anchor.current?.focus(); }} />
      </div>
    </Portal>
  );
}

export interface MenuButtonProps {
  readonly items: readonly MenuEntry[];
  /** The button's words; with `icon` alone it is what the button is called. */
  readonly label: string;
  /** Shows only this icon; without it a button with the label and a down arrow. */
  readonly icon?: IconName;
  readonly variant?: ButtonIconProps['variant'] | ButtonVariant;
  readonly size?: ButtonIconProps['size'];
  readonly more?: boolean;
  readonly align?: Align;
  readonly width?: DropdownMenuProps['width'];
  readonly rows?: DropdownMenuProps['rows'];
  readonly disabled?: boolean;
  readonly onSelect?: (id: string) => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly className?: string;
  /** Before the words of a button with words. */
  readonly before?: ReactNode;
  /** Beside a button with an icon; a click on it opens the menu too. */
  readonly title?: ReactNode;
  readonly arrow?: IconName;
  readonly listClassName?: string;
}

const TEXT_VARIANTS: ReadonlySet<string> = new Set(['neutral', 'brand', 'outline-brand', 'base', 'destructive', 'text-destructive', 'success']);

/** A button that opens a menu: click, Enter, Space or the down arrow. */
export function MenuButton({ items, label, icon, variant, size, more, align = 'end', width, rows, disabled, onSelect, onOpenChange, className, before, title, arrow = 'utility:down', listClassName }: MenuButtonProps) {
  const [open, setOpen] = useState<false | 'first' | 'last'>(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const beside = useRef<HTMLSpanElement | null>(null);
  const id = useId();
  const change = (to: typeof open): void => { setOpen(to); onOpenChange?.(to !== false); };
  const shared = {
    id, disabled, className, 'aria-haspopup': 'menu' as const, 'aria-expanded': open !== false, onClick: () => change(open ? false : 'first'),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      change(e.key === 'ArrowDown' ? 'first' : 'last');
    },
  };
  return (
    <>
      {title ? <span ref={beside} className="sf-menu-title" onClick={shared.onClick}>{title}</span> : null}
      {icon
        ? <ButtonIcon ref={button} icon={icon} label={label} more={more} size={size} variant={variant && !TEXT_VARIANTS.has(variant) ? (variant as ButtonIconProps['variant']) : 'border-filled'} {...shared} />
        : (
          <Button ref={button} variant={variant && TEXT_VARIANTS.has(variant) ? (variant as ButtonVariant) : 'neutral'} {...shared}>
            {before}{label}<ButtonGlyph name={arrow} className="slds-button__icon_right slds-button__icon_x-small" />
          </Button>
        )}
      <DropdownMenu open={open !== false} startAt={open || 'first'} anchor={button} opener={beside} items={items} label={label} align={align} width={width} rows={rows} className={listClassName} onClose={() => change(false)} onSelect={onSelect} />
    </>
  );
}
