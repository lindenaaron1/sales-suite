import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CALENDAR_COLORS, MY_EVENTS, type CalendarItem, type CalendarsView } from '../../../../packages/platform/src/calendar-api.js';
import type { Design, RecordValues } from '../../../../packages/platform/src/contracts.js';
import { MONTHS, WEEKDAYS, addDays, toIsoDate, weekday, type YMD } from '../../ui/format';
import { ConfirmModal, InlineAlert, useArea, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useChanges, useCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { useNavigation } from '../nav/context';
import { bodyOfTab, tabLabel, tabNamed } from '../nav/tabs';
import { RecordWindow } from '../record/RecordWindow';
import { usePageTitle } from '../shell/title';
import { keep, kept } from '../ui/kept';
import { CardStencil, Failed } from '../ui/Stencil';
import { useToday } from '../ui/today';
import { CalendarHeader } from './CalendarHeader';
import { CalendarSidebar, type CalendarWindow } from './CalendarSidebar';
import { useCalendarCalls } from './calls';
import { CreateCalendarWindow } from './CreateCalendarWindow';
import { barsOn, daysShown, fullDay, placeIn, stayOf, type CalendarView, type Stay } from './dates';
import { EventCard } from './EventCard';
import type { ItemUse } from './ItemButton';
import { MonthGrid } from './MonthGrid';
import { TimeGrid, type GridColumn } from './TimeGrid';
import '../styles/calendar.css';

const CALENDAR_TAB = 'standard-Event';
const NO_TAB = { body: {} } as Design;
const SIDEBAR = 'calendar-sidebar';
const RECENT_EVENTS = 'RecentlyViewedEvents';
type Times = { readonly start: string; readonly end: string };

export function CalendarPage() {
  const { timeZone } = useArea();
  const session = useSession();
  const { user } = session;
  const { links, go } = useNavigation();
  const crm = useCrm();
  const calls = useCalendarCalls();
  const tell = useTellChanges();
  const toast = useToast();
  const setTitle = usePageTitle();
  const title = tabLabel(session, CALENDAR_TAB, 'Calendar');
  useEffect(() => { setTitle({ title, object: 'Event' }); }, [setTitle, title]);

  const today = useToday(timeZone);
  const { view, date } = placeIn(useLocation().search, today, bodyOfTab(tabNamed(session, CALENDAR_TAB) ?? NO_TAB).view);
  const days = daysShown(view, date);
  const from = toIsoDate(days[0]!);
  const to = toIsoDate(addDays(days.at(-1)!, 1));
  const calendars = useLoad('calendars', calls.view);
  const items = useLoad(calendars.data && `calendar-items:${from}:${to}`, () => calls.items(from, to));
  useChanges([{ object: 'Event', id: '*' }, ...(calendars.data?.own ?? []).map((c) => ({ object: c.object, id: '*' }))], items.reload);

  const [sidebar, setSidebar] = useState(() => kept<boolean>(user.id, SIDEBAR) ?? true);
  const [making, setMaking] = useState<RecordValues | null>(null);
  const [card, setCard] = useState<{ readonly stay: Stay; readonly anchor: HTMLElement } | null>(null);
  const [open, setOpen] = useState<CalendarWindow | { readonly kind: 'delete'; readonly id: string; readonly name: string } | null>(null);
  useEffect(() => setCard(null), [from, to, view]);

  const show = (next: CalendarView, day: YMD): void => go(links.calendar({ startDate: toIsoDate(day), view: next }));
  const saved = (next: CalendarsView): void => { calendars.set(next); items.reload(); };
  const change = async (work: Promise<CalendarsView>): Promise<void> => {
    try {
      saved(await work);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
      calendars.reload();
    }
  };
  const hide = (hidden: readonly string[]): void => {
    calendars.set({ ...calendars.data!, hidden });
    void change(calls.settings(hidden));
  };

  // One save at a time: dragging the same event again at once must not look like somebody else's change.
  const saves = useRef<Promise<void>>(Promise.resolve());
  const ownSave = useRef(new Map<string, string>());
  const move = (item: CalendarItem, times: Times): void => {
    const { id, lastModified: read } = item.record!;
    if (items.data) items.set({ ...items.data, items: items.data.items.map((i) => (i.record?.id === id && i.record.object === 'Event' ? { ...i, ...times } : i)) });
    saves.current = saves.current.then(async () => {
      const saved = ownSave.current.get(id);
      const lastModified = saved && (!read || saved > read) ? saved : read;
      try {
        const event = await crm.update('Event', id, { values: { StartDateTime: times.start, EndDateTime: times.end }, ...(lastModified && { lastModified }) });
        ownSave.current.set(id, String(event.values['LastModifiedDate'] ?? ''));
        tell([{ object: 'Event', id }]);
      } catch (error) {
        toast({ variant: 'error', title: messageOf(error) });
        items.reload();
      }
    });
  };

  const data = calendars.data;
  const colors = useMemo(() => new Map([[MY_EVENTS, CALENDAR_COLORS[0]!.value], ...(data?.own ?? []).map((c) => [c.id, c.color] as const)]), [data]);
  const stays = useMemo(() => (items.data?.items ?? []).filter((i) => colors.has(i.calendar) && !data!.hidden.includes(i.calendar)).flatMap((i) => stayOf(i, timeZone) ?? []), [items.data, colors, data, timeZone]);
  const use: ItemUse = { colorOf: (key) => colors.get(key)!, onOpen: (stay, anchor) => setCard({ stay, anchor }) };

  if (calendars.error && !data) return <Failed of={calendars} />;
  if (!data) return <CardStencil rows={12} columns={7} />;
  const columns: readonly GridColumn[] = days.map((d) => ({ key: toIsoDate(d), day: d, label: fullDay(d), head: <abbr title={`${fullDay(d)}`}>{WEEKDAYS[weekday(d)]!.slice(0, 3)} {d.d}</abbr>, stays }));
  const long = (all: readonly Stay[]): Stay[] => all.filter((s) => s.long);
  const bars = barsOn(days, long(stays));
  return (
    <div className="dl-cal">
      <CalendarHeader view={view} date={date} today={today} sidebar={sidebar} onGo={show} onTable={() => go(links.list('Event', RECENT_EVENTS))} onRefresh={() => { calendars.reload(); items.reload(); }} onNew={() => setMaking({})}
        onSidebar={() => { setSidebar(!sidebar); keep(user.id, SIDEBAR, !sidebar); }} />
      {items.error && <Failed of={items} />}
      {items.data?.more && <InlineAlert variant="warning">There are more items here than the calendar can show. Hide a calendar, or look at fewer days.</InlineAlert>}
      <div className="dl-cal-body">
        <section className="dl-cal-main" aria-label={`Calendar, ${MONTHS[date.m - 1]} ${date.y}`} aria-busy={items.loading}>
          {view === 'month' ? <MonthGrid days={days} month={date} today={today} stays={stays} {...use} onNew={setMaking} onDay={(d) => show('day', d)} />
            : <TimeGrid key={view} columns={columns} bars={bars} today={today} {...use} onNew={setMaking} onMove={move} />}
        </section>
        {sidebar && (
          <CalendarSidebar view={view} date={date} today={today} onPick={(d) => show(view, d)} calendars={data} broken={items.data?.broken ?? []} onWindow={setOpen} onHidden={hide}
            onColor={({ id, ...calendar }, color) => void change(calls.save(id, { ...calendar, color }))} onDelete={({ id, name }) => setOpen({ kind: 'delete', id, name })} />
        )}
      </div>
      {card && <EventCard stay={card.stay} anchor={card.anchor} person={user.name} onClose={() => setCard(null)} />}
      {making && <RecordWindow mode="new" object="Event" id={null} options={{ defaults: making }} onClose={() => setMaking(null)} />}
      {open?.kind === 'make' && <CreateCalendarWindow calendar={open.calendar} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'delete' && (
        <ConfirmModal title="Delete Calendar" confirmLabel="Delete" destructive onCancel={() => setOpen(null)} onConfirm={() => { setOpen(null); void change(calls.remove(open.id)); }}>
          <p>Are you sure you want to delete the calendar &quot;{open.name}&quot;? Its records stay.</p>
        </ConfirmModal>
      )}
    </div>
  );
}
