import { useEffect, useRef, useState } from 'react';
import { CALENDAR_COLORS } from '../../../../packages/platform/src/calendar-api.js';
import { ButtonIcon, DropdownMenu, Icon, cx, type MenuEntry } from '../../ui';

export interface CalendarRowProps {
  readonly name: string;
  readonly color: string;
  readonly shown: boolean;
  readonly note?: string;
  readonly menu: readonly MenuEntry[];
  readonly onToggle: () => void;
  /** Puts the row of colours under the menu. */
  readonly onColor?: (color: string) => void;
}

/** A calendar in the sidebar: its square shows or hides it, the arrow opens its menu. */
export function CalendarRow({ name, color, shown, note, menu, onToggle, onColor }: CalendarRowProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const close = (): void => setOpen(false);
  return (
    <li className="dl-cal-calendar">
      <button type="button" role="checkbox" aria-checked={shown} aria-label={name} title={shown ? `Hide ${name}` : `Show ${name}`} className="dl-cal-square" style={{ borderColor: color, backgroundColor: shown ? color : '#fff' }} onClick={onToggle}>
        {shown && <Icon name="utility:check" size="xx-small" variant="inverse" />}
      </button>
      <span className="dl-cal-calendar-name"><span className="slds-truncate" title={name}>{name}</span>{note && <small>{note}</small>}</span>
      <ButtonIcon ref={button} icon="utility:down" size="small" label={`Actions for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      <DropdownMenu open={open} anchor={button} items={menu} label={`Actions for ${name}`} align="end" className="dl-cal-menu" onClose={close} before={onColor && <Colors value={color} onPick={(c) => { close(); button.current?.focus(); onColor(c); }} />} />
    </li>
  );
}

/** Stands under the entries; the Tab key leads from them to it. */
function Colors({ value, onPick }: { readonly value: string; readonly onPick: (color: string) => void }) {
  const row = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const menu = row.current?.parentElement;
    menu?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus({ preventScroll: true });
    const tab = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || e.shiftKey || row.current?.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      row.current?.querySelector<HTMLElement>('[aria-pressed="true"], button')?.focus();
    };
    menu?.addEventListener('keydown', tab, true);
    return () => menu?.removeEventListener('keydown', tab, true);
  }, []);
  return (
    <div ref={row} className="dl-cal-colors" role="group" aria-label="Color">
      {CALENDAR_COLORS.map((c) => <button key={c.value} type="button" title={c.label} aria-label={c.label} aria-pressed={c.value === value} className={cx('dl-cal-color', c.value === value && 'dl-cal-color_on')} style={{ backgroundColor: c.value }} onClick={() => onPick(c.value)} />)}
    </div>
  );
}
