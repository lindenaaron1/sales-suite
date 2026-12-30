import { useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { flagOf, numberOf, RECENT_NONE, textOf, valuesOf } from '../../../../packages/platform/src/page-engine/index.js';
import { Button, Card, Checkbox, formatDate, formatTime, Icon, iconOr, toIsoDate, useArea, wallClock, toIsoTime, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useAllowed, useButtonText, useChanges, useCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { useLinks } from '../nav/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { Answer } from '../ui/Stencil';
import { useToday } from '../ui/today';
import { eventsOfToday } from '../sales/events';
import { openTasks } from '../sales/tasks';

/** Without a title there is no card around the records. */
export function RecentRecords({ title, objects, rows, none = RECENT_NONE }: { readonly title: string | null; readonly objects: readonly string[]; readonly rows: number; readonly none?: string }) {
  const crm = useCrm();
  const session = useSession();
  const links = useLinks();
  const [all, setAll] = useState(false);
  const recent = useLoad(objects.join() || 'all', () => crm.recent(objects.join()));
  const drawn = (
    <Answer of={recent}>{(records) => (records.length ? (
      <>
        <ul className="dl-recent">
          {(all ? records : records.slice(0, rows)).map((r) => {
            const object = objectNamed(session, r.object);
            return <li key={r.id}><Icon name={iconOr(object?.icon ?? '')} /><span className="slds-truncate"><a className="dl-lookup" href={links.record(r.object, r.id)}>{r.display[object?.nameField ?? 'Name'] || '(no name)'}</a></span></li>;
          })}
        </ul>
        {!all && <div className="dl-card-foot"><Button onClick={() => setAll(true)}>View All</Button></div>}
      </>
    ) : <p className="dl-none dl-pad">{none}</p>)}</Answer>
  );
  return title === null ? drawn : <Card title={title} flush>{drawn}</Card>;
}

const rowsOf = (component: ComponentProps['component']): number => numberOf(component, 'rowsToDisplay') || 5;
const HomeRecent = ({ component }: ComponentProps) => <RecentRecords title={textOf(component, 'title')} objects={valuesOf(component, 'entityNames')} rows={rowsOf(component)} none={textOf(component, 'emptyText')} />;
const KeyDeals = ({ component }: ComponentProps) => <RecentRecords title={textOf(component, 'title')} objects={['Opportunity']} rows={rowsOf(component)} none={textOf(component, 'emptyText')} />;
function RecentItems({ component }: ComponentProps) {
  const type = textOf(component, 'labelType');
  return <RecentRecords title={type === 'Custom' ? textOf(component, 'label') : type || 'Recent Items'} objects={valuesOf(component, 'entityNames')} rows={numberOf(component, 'pageSize') || 3} />;
}

const TASK_CHOICES = [['today', 'todayLabel'], ['overdue', 'overdueLabel'], ['all', 'allLabel']] as const;
function TodaysTasks({ component }: ComponentProps) {
  const crm = useCrm();
  const { user } = useSession();
  const links = useLinks();
  const tell = useTellChanges();
  const toast = useToast();
  const [which, setWhich] = useState(() => TASK_CHOICES.find(([v]) => v === textOf(component, 'startList'))?.[0] ?? 'today');
  const today = toIsoDate(useToday(user.timeZone));
  const tasks = useLoad(`${which}:${today}`, () => openTasks(crm, user.id, which));
  useChanges([{ object: 'Task', id: '*' }], tasks.reload);
  const complete = async (task: RecordView): Promise<void> => {
    try {
      await crm.update('Task', task.id, { values: { Status: 'Completed' } });
      tell([{ object: 'Task', id: task.id }]);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  return (
    <Card title={textOf(component, 'title')} icon="standard:task" flush actions={<select className="slds-select" aria-label="Show tasks" value={which} onChange={(e) => setWhich(e.target.value as typeof which)}>{TASK_CHOICES.map(([v, label]) => <option key={v} value={v}>{textOf(component, label)}</option>)}</select>}>
      <Answer of={tasks}>{(items) => (items.length ? (
        <ul className="dl-rows">
          {items.slice(0, rowsOf(component)).map((t) => (
            <li key={t.id} className="dl-row-line">
              <Checkbox label={`Complete ${t.display['Subject'] ?? 'task'}`} hideLabel checked={false} disabled={!t.access.edit} onChange={() => void complete(t)} />
              <span className="dl-row-main"><a href={links.record('Task', t.id)}>{t.display['Subject'] || '(no subject)'}</a><span className="dl-none dl-line">{t.display['WhoId'] || t.display['WhatId']}</span></span>
              <span className="dl-none">{formatDate(String(t.values['ActivityDate'] ?? ''))}</span>
            </li>
          ))}
        </ul>
      ) : <p className="dl-none dl-pad">{textOf(component, 'emptyText')}</p>)}</Answer>
    </Card>
  );
}

function TodaysEvents({ component }: ComponentProps) {
  const crm = useCrm();
  const { user } = useSession();
  const links = useLinks();
  const { create } = useActions();
  const { may } = useAllowed();
  const { timeZone } = useArea();
  const today = useToday(timeZone);
  const rows = rowsOf(component);
  const words = useButtonText();
  const events = useLoad(`${toIsoDate(today)}:${rows}`, () => eventsOfToday(crm, user.id, timeZone, rows));
  useChanges([{ object: 'Event', id: '*' }], events.reload);
  const clock = (value: unknown): string => { const wall = wallClock(String(value ?? ''), timeZone); return wall ? formatTime(toIsoTime(wall.time)) : ''; };
  return (
    <Card title={textOf(component, 'title')} icon="standard:event" flush actions={flagOf(component, 'showNew') && may('Event', 'create') && <Button onClick={() => create('Event')}>{words('NewEvent')}</Button>}>
      <Answer of={events}>{(records) => (records.length ? (
        <ul className="dl-rows">{records.map((e) => <li key={e.id} className="dl-row-line"><span className="dl-none">{e.values['IsAllDayEvent'] === true ? 'All day' : `${clock(e.values['StartDateTime'])} - ${clock(e.values['EndDateTime'])}`}</span><span className="dl-row-main"><a href={links.record('Event', e.id)}>{e.display['Subject'] || '(no subject)'}</a><span className="dl-none dl-line">{e.display['WhoId'] || e.display['WhatId']}</span></span></li>)}</ul>
      ) : <p className="dl-none dl-pad">{textOf(component, 'emptyText')}</p>)}</Answer>
    </Card>
  );
}

export const HOME: readonly DrawnComponent[] = [
  { name: 'home:recentRecordContainer', draw: HomeRecent },
  { name: 'home:topDealsContainer', draw: KeyDeals },
  { name: 'home:taskContainer', draw: TodaysTasks },
  { name: 'home:eventContainer', draw: TodaysEvents },
  { name: 'flexipage:recentItems', draw: RecentItems },
];
