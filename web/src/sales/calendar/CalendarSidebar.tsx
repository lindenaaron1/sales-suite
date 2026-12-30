import { CALENDAR_COLORS, MY_EVENTS, type CalendarsView, type ObjectCalendar } from '../../../../packages/platform/src/calendar-api.js';
import { MenuButton, type MenuEntry } from '../../ui';
import { CalendarRow } from './CalendarRow';
import { MiniMonth, type MiniMonthProps } from './MiniMonth';

export interface CalendarSidebarProps extends MiniMonthProps {
  readonly calendars: CalendarsView;
  /** Ids of calendars that can't be read any more. */
  readonly broken: readonly string[];
  readonly onHidden: (hidden: readonly string[]) => void;
  readonly onColor: (calendar: ObjectCalendar, color: string) => void;
  readonly onDelete: (calendar: ObjectCalendar) => void;
  readonly onWindow: (window: CalendarWindow) => void;
}
export type CalendarWindow = { readonly kind: 'make'; readonly calendar: ObjectCalendar | null };

export function CalendarSidebar({ calendars, broken, onHidden, onColor, onDelete, onWindow, ...month }: CalendarSidebarProps) {
  const { own, hidden } = calendars;
  const keys = [MY_EVENTS, ...own.map((c) => c.id)];
  const switching = (key: string) => ({
    shown: !hidden.includes(key),
    onToggle: () => onHidden(hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key]),
  });
  const only = (key: string): MenuEntry => ({ id: 'only', label: 'Show Only This Calendar', onSelect: () => onHidden(keys.filter((k) => k !== key)) });
  return (
    <aside className="dl-cal-side" aria-label="Calendars">
      <MiniMonth {...month} />
      <section className="dl-cal-group" aria-labelledby="dl-cal-mine">
        <header><h2 id="dl-cal-mine">My Calendars</h2><MenuButton icon="utility:settings" variant="bare" label="My Calendars actions" items={[{ id: 'new', label: 'New Calendar', onSelect: () => onWindow({ kind: 'make', calendar: null }) }]} /></header>
        <ul>
          <CalendarRow name="My Events" color={CALENDAR_COLORS[0]!.value} {...switching(MY_EVENTS)} menu={[only(MY_EVENTS)]} />
          {own.map((c) => (
            <CalendarRow key={c.id} name={c.name} color={c.color} {...switching(c.id)} note={broken.includes(c.id) ? 'Its field or list view is gone. Edit or delete it.' : undefined} onColor={(color) => onColor(c, color)}
              menu={[only(c.id), { id: 'edit', label: 'Edit', onSelect: () => onWindow({ kind: 'make', calendar: c }) }, { id: 'delete', label: 'Delete', onSelect: () => onDelete(c) }]} />
          ))}
        </ul>
      </section>
    </aside>
  );
}
