import { useRef, useState } from 'react';
import type { TimelineItem as Item } from '../../../../packages/platform/src/api.js';
import { flagOf, valuesOf } from '../../../../packages/platform/src/page-engine/index.js';
import {
  Button, ButtonIcon, Card, formatDateInput, formatDateTime, Icon, MenuButton, MONTHS, RichText, TimelineGroup, TimelineItem, todayIn, toIsoDate, useArea, useToast, wallClock,
} from '../../ui';
import { messageOf } from '../api/client';
import { useAllowed, useButtonText, useChanges, useCrm, useDescribe, useLoad, useObject, useSession, useTellChanges, useText } from '../api/context';
import { COMPOSER, useComposers, type ComposerAbout } from '../composers/context';
import { timelineLabel } from '../fields/activity-labels';
import { useLinks } from '../nav/context';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { Answer } from '../ui/Stencil';
import { filterText, filterWords, keptTimeline, keepTimeline, showsNothing, TimelineSettings, usualTimeline, type TimelineChoice } from './timeline-settings';

/** "December • 2026" and "This Month", from `2026-12`. */
export function monthTitle(month: string, today: string): { readonly title: string; readonly note?: string } {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const [ty = 0, tm = 1] = today.split('-').map(Number);
  const ago = (ty - y) * 12 + (tm - m);
  const note = ago === 0 ? 'This Month' : ago === 1 ? 'Last Month' : ago > 1 && ago < 12 ? `${ago} Months Ago` : ago >= 12 ? (ago < 24 ? '1 Year Ago' : `${Math.floor(ago / 12)} Years Ago`) : undefined;
  return { title: `${MONTHS[m - 1]} • ${y}`, note };
}

type ActivityKind = 'email' | 'event' | 'task' | 'call';
/** The buttons, each with what its menu holds. */
const BUTTONS: readonly (readonly ActivityKind[])[] = [['email'], ['event'], ['task', 'call']];
const TABS: readonly ActivityKind[] = ['task', 'call', 'event', 'email'];
/** The tick of each in the component's settings. */
const SHOWS: Readonly<Record<ActivityKind, string>> = { email: 'showEmail', event: 'showNewEvent', task: 'showNewTask', call: 'showLogACall' };

function Activities({ component }: ComponentProps) {
  const { record, made, object } = usePage();
  const details = (item: Item): readonly string[] => valuesOf(component, item.object === 'Event' ? 'eventFields' : item.done ? 'doneTaskFields' : 'openTaskFields');
  const def = useObject(object);
  const { may } = useAllowed();
  if (!record || !def) return null;
  const kinds = new Set(TABS.filter((kind) => flagOf(component, SHOWS[kind]) && (kind === 'email' || may(kind === 'event' ? 'Event' : 'Task', 'create'))));
  const look = { usual: usualTimeline(component), details, tabbed: flagOf(component, 'showLegacyActivityComposer'), kinds };
  if (!def.allowActivities && !made) return <Card title="Activity"><p className="dl-none">Activities are off for {def.labelPlural}. Tick Allow Activities on the object in the App Builder to use them.</p></Card>;
  return made ? <ActivityCard id={null} {...look} about={{ recordIds: [], object, record: null }} /> : <ActivityCard key={record.id} id={record.id} {...look} about={{ recordIds: [record.id], object, record }} />;
}

/** `tabbed`: "Use tabbed activity view" of the component, which has a tab for each kind in place of the buttons. */
function ActivityCard({ id, usual, details, tabbed, kinds, about }: { readonly id: string | null; readonly usual: TimelineChoice; readonly details: (item: Item) => readonly string[]; readonly tabbed: boolean; readonly kinds: ReadonlySet<ActivityKind>; readonly about: ComposerAbout }) {
  const words = useButtonText();
  const text = useText();
  const nameOf = (kind: ActivityKind): string => words(COMPOSER[kind].action);
  const crm = useCrm();
  const { timeZone } = useArea();
  const { user } = useSession();
  const { open: compose } = useComposers();
  const [choice, setChoice] = useState<TimelineChoice>(() => keptTimeline(user.id, usual));
  const hidden = showsNothing(choice);
  const [settings, setSettings] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const key = id && `${id}:${filterWords(choice)}`;
  const latest = useRef(key);
  latest.current = key;
  const timeline = useLoad(key, () => crm.activities(id!, { filter: filterWords(choice) }));
  useChanges([{ object: 'Task', id: '*' }, { object: 'Event', id: '*' }, { object: 'EmailMessage', id: '*' }, ...(id && about.object ? [{ object: about.object, id }] : [])], timeline.reload);
  const today = toIsoDate(todayIn(timeZone));
  const toggled = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; };
  const all = [...timeline.data?.upcoming ?? [], ...timeline.data?.past.flatMap((m) => m.items) ?? []];
  const allOpen = all.length > 0 && all.every((i) => open.has(i.id));
  const older = async (before: string): Promise<void> => {
    setBusy(true);
    try {
      const next = await crm.activities(id!, { filter: filterWords(choice), before });
      if (latest.current !== key) return;
      const months = new Map((timeline.data?.past ?? []).map((m) => [m.month, m.items]));
      for (const m of next.past) months.set(m.month, [...months.get(m.month) ?? [], ...m.items]);
      timeline.set({ upcoming: timeline.data?.upcoming ?? [], past: [...months].map(([month, items]) => ({ month, items })), more: next.more });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  const row = (item: Item) => <Activity key={item.id} item={item} details={details} today={today} expanded={open.has(item.id)} onToggle={() => setOpen(toggled(open, item.id))} />;
  const group = (key: string) => ({ open: !folded.has(key), onToggle: () => setFolded(toggled(folded, key)) });
  const choose = (next: TimelineChoice, keep: boolean): void => {
    setChoice(next);
    setSettings(false);
    if (keep) keepTimeline(user.id, next);
  };
  return (
    <Card flush>
      <div className="dl-activities">
        {tabbed && <div className="slds-tabs_default__nav dl-activity-tabs" role="group" aria-label="New activity">{TABS.filter((kind) => kinds.has(kind)).map((kind) => <button key={kind} type="button" className="slds-button" onClick={() => compose(kind, about)}>{nameOf(kind)}</button>)}</div>}
        <div className="dl-activity-buttons">
          {!tabbed && BUTTONS.map((all) => all.filter((kind) => kinds.has(kind))).map((more) => {
            const [kind] = more;
            return kind && (
              <div key={kind} className="slds-button-group" role="group">
                <button type="button" className="slds-button slds-button_neutral dl-activity-button" title={nameOf(kind)} onClick={() => compose(kind, about)}><Icon name={COMPOSER[kind].icon} size="small" /><span className="slds-assistive-text">{nameOf(kind)}</span></button>
                <MenuButton label={`More options for ${nameOf(kind)}`} icon="utility:down" variant="border-filled" items={more.map((m) => ({ id: m, label: m === 'email' ? words('WriteEmail') : nameOf(m), onSelect: () => compose(m, about) }))} />
              </div>
            );
          })}
        </div>
        <div className="dl-activity-filters"><span>Filters: {filterText(choice)}</span><ButtonIcon icon="utility:settings" label="Timeline Settings" variant="border-filled" onClick={() => setSettings(true)} /></div>
        <div className="dl-activity-links">
          <Button variant="base" onClick={timeline.reload}>Refresh</Button>•
          <Button variant="base" onClick={() => setOpen(allOpen ? new Set() : new Set(all.map((i) => i.id)))}>{allOpen ? 'Collapse All' : 'Expand All'}</Button>
        </div>
        {id && (
          <Answer of={timeline}>{({ upcoming, past, more }) => (
            <>
              <TimelineGroup title={text('Timeline_Upcoming')} {...group('upcoming')} empty={hidden || !upcoming.length ? <div className="dl-activity-end dl-lines">{text('Timeline_None')}</div> : undefined}>{!hidden && upcoming.length ? upcoming.map(row) : undefined}</TimelineGroup>
              {!hidden && past.map((m) => <TimelineGroup key={m.month} {...monthTitle(m.month, today)} {...group(m.month)}>{m.items.map(row)}</TimelineGroup>)}
              {!hidden && more ? <div className="dl-activity-end"><Button disabled={busy} onClick={() => void older(more)}>{text('Timeline_More')}</Button></div> : (
                <div className="dl-activity-end">{past.length && !hidden && choice.range === 'all' ? text('Timeline_No_More') : <p className="dl-activity-note"><Icon name="utility:info" size="x-small" />{text('Timeline_Filtered')}</p>}
                  {choice.range === 'all' && !choice.mine && !choice.types.length ? null : <div><Button variant="brand" onClick={() => { setChoice({ ...usual, range: 'all', mine: false }); }}>{text('Timeline_Show_All')}</Button></div>}
                </div>
              )}
            </>
          )}</Answer>
        )}
        {settings && <TimelineSettings value={choice} usual={usual} onApply={choose} onClose={() => setSettings(false)} />}
      </div>
    </Card>
  );
}

export const dayText = (at: string | null, today: string, timeZone: string, withTime: boolean): string => {
  if (!at) return 'No due date';
  const day = at.length === 10 ? at : toIsoDate(wallClock(at, timeZone)?.date ?? todayIn(timeZone));
  if (withTime && at.length > 10) return formatDateTime(at, timeZone);
  const date = formatDateInput(day);
  return day === today ? 'Today' : day.slice(0, 4) === today.slice(0, 4) ? date.replace(/, \d{4}$/, '') : date;
};

/** One line of the timeline. The box of an open task completes it. */
function Activity({ item, details, today, expanded, onToggle }: { readonly item: Item; readonly details: (item: Item) => readonly string[]; readonly today: string; readonly expanded: boolean; readonly onToggle: () => void }) {
  const crm = useCrm();
  const links = useLinks();
  const tell = useTellChanges();
  const toast = useToast();
  const { timeZone } = useArea();
  const { edit, remove } = useActions();
  const words = useButtonText();
  const text = useText();
  const { record, object, kind } = item;
  const { values, display } = record;
  const complete = async (done: boolean): Promise<void> => {
    try {
      await crm.update('Task', item.id, { values: { Status: done ? 'Completed' : 'Not Started' } });
      tell([{ object: 'Task', id: item.id }]);
      toast({ variant: 'success', title: done ? `"${item.subject}" was completed.` : `"${item.subject}" was reopened.` });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  const email = object === 'EmailMessage';
  const describe = useDescribe(expanded ? object : null);
  const labelOf = (field: string): string => timelineLabel(describe, object, field, item.kind === 'call');
  const rows = email ? ['FromAddress', 'ToAddress'] : details(item);
  return (
    <TimelineItem kind={kind} subject={item.subject || '(no subject)'} href={links.record(object, item.id)} date={dayText(item.at, today, timeZone, object === 'Event')} overdue={item.overdue} line={item.summary} expanded={expanded} onToggle={onToggle}
      completed={object === 'Task' && !item.done ? false : undefined} onComplete={object === 'Task' && !item.done && record.access.edit ? (done) => void complete(done) : undefined}
      actions={email ? [] : [
        ...(object === 'Task' && !item.done ? [{ id: 'date', label: text('Timeline_Change_Date'), disabled: !record.access.edit, onSelect: () => edit(object, item.id) }] : []),
        { id: 'edit', label: words('Edit'), disabled: !record.access.edit, onSelect: () => edit(object, item.id) },
        { id: 'delete', label: words('Delete'), disabled: !record.access.delete, onSelect: () => remove(object, item.id, item.subject) },
      ]}>
      <dl className="dl-activity-fields">
        {describe && rows.map((field) => (display[field] ? <div key={field}><dt>{labelOf(field)}</dt><dd>{display[field]}</dd></div> : null))}
        {email && <div><dt>{describe ? labelOf('TextBody') : null}</dt><dd>{values['HtmlBody'] ? <RichText html={String(values['HtmlBody'])} /> : String(values['TextBody'] ?? '')}</dd></div>}
      </dl>
    </TimelineItem>
  );
}

export const ACTIVITIES: DrawnComponent = { name: 'runtime_sales_activities:activityPanel', draw: Activities };
