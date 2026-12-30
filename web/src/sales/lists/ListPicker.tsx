import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ListViewsView } from '../../../../packages/platform/src/api.js';
import { ButtonIcon, cx, Icon, Popover, SearchInput } from '../../ui';

/** On the page this list is just "Recently Viewed", whatever its label is. */
export const titleOf = (name: string, label: string): string => (/^RecentlyViewed/.test(name) ? 'Recently Viewed' : label);

export interface ListPickerProps { readonly title: ReactNode; readonly views: ListViewsView | null; readonly current: string | null; readonly onPick: (name: string) => void }

/** The list's name with "Select a List View" (a click on either opens it): the pinned list, the ones opened last, and all of them, with a search. */
export function ListPicker({ title, views, current, onPick }: ListPickerProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const button = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const lists = (views?.lists ?? []).map((l) => ({ ...l, label: titleOf(l.name, l.label) })).filter((l) => l.label.toLowerCase().includes(text.trim().toLowerCase()));
  const pinned = lists.filter((l) => l.pinned);
  const recent = (views?.recent ?? []).flatMap((name) => lists.find((l) => l.name === name && !l.pinned) ?? []);
  const groups = [['Pinned List', pinned], ['Recent List Views', recent], ['All Other Lists', lists.filter((l) => !pinned.includes(l) && !recent.includes(l))]] as const;
  const close = (): void => { setOpen(false); setText(''); };
  const toggle = (): void => (open ? close() : setOpen(true));
  const move = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>('.dl-picker-row') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    rows[Math.min(rows.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  return (
    <span ref={button} className="dl-picker-name">
      <span className="dl-picker-title" onClick={toggle}>{title}</span>
      <ButtonIcon icon="utility:down" variant="bare" label="Select a List View" aria-expanded={open} aria-haspopup="dialog" onClick={toggle} />
      {open && (
        <Popover open anchor={button} align="start" label="Select a List View" onClose={close} hideClose nubbin={false} trapFocus>
          <div ref={box} className="dl-picker" onKeyDown={move}>
            <SearchInput label="Search lists" placeholder="Search lists..." value={text} onChange={setText} />
            <div className="dl-picker-lists">
              {groups.map(([label, rows]) => rows.length > 0 && (
                <div key={label} role="group" aria-label={label}>
                  <p className="dl-picker-group">{label}</p>
                  {rows.map((l) => (
                    <button key={l.name} type="button" className={cx('dl-picker-row', l.name === current && 'dl-picker-row_on')} aria-current={l.name === current || undefined} onClick={() => { close(); onPick(l.name); }}>
                      <span className="dl-picker-tick">{l.name === current && <Icon name="utility:check" size="x-small" />}</span><span className="slds-truncate">{l.label}{l.pinned ? ' (Pinned list)' : ''}</span>
                    </button>
                  ))}
                </div>
              ))}
              {lists.length === 0 && <p className="dl-none dl-pad">No list views found.</p>}
            </div>
          </div>
        </Popover>
      )}
    </span>
  );
}
