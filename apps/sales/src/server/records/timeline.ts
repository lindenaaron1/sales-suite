import type { FilterItem } from '@sales-suite/platform';
import type { RecordView, TimelineItem, TimelineView } from '@sales-suite/platform/api';
import { BadInput, notFound } from '@sales-suite/app-builder';
import { dayIn } from '@sales-suite/platform/records';
import { today as dayOfPerson } from '../core/clock.js';
import type { SalesCall } from '../http/route.js';
import { objectOfId } from './defaults.js';

const PAGE = 50;
const MOST = 1000;
const DAY_MS = 86_400_000;

const RANGES = { all: [null, null], last7: [-7, 0], next7: [0, 7], last30: [-30, 0], months2: [-61, 61], months6: [-183, 0] } as const satisfies Readonly<Record<string, readonly [number | null, number | null]>>;
const TYPES = ['email', 'event', 'call', 'task'] as const;
type Kind = (typeof TYPES)[number];

export interface TimelineFilter {
  readonly range: keyof typeof RANGES;
  readonly mine: boolean;
  /** Empty for all types. */
  readonly types: ReadonlySet<Kind>;
  readonly newestFirst: boolean;
}

/** `months2,mine,call,email,newest`: words in any order. Without a range it is "Within 2 months". */
export function timelineFilter(words: string): TimelineFilter {
  let range: keyof typeof RANGES = 'months2';
  let [mine, newestFirst] = [false, false];
  const types = new Set<Kind>();
  for (const word of words.split(',').map((w) => w.trim()).filter((w) => w !== '')) {
    if (Object.hasOwn(RANGES, word)) range = word as keyof typeof RANGES;
    else if (word === 'mine') mine = true;
    else if (word === 'newest') newestFirst = true;
    else if ((TYPES as readonly string[]).includes(word)) types.add(word as Kind);
    else throw new BadInput(`There is no timeline filter "${word}".`);
  }
  return { range, mine, types, newestFirst };
}

const FIELDS = {
  Task: ['Subject', 'Status', 'Priority', 'Type', 'TaskSubtype', 'IsClosed', 'ActivityDate', 'CompletedDateTime', 'CreatedDate', 'Description', 'OwnerId', 'WhoId', 'WhatId', 'CallType'],
  Event: ['Subject', 'StartDateTime', 'EndDateTime', 'IsAllDayEvent', 'ActivityDate', 'Location', 'Type', 'Description', 'OwnerId', 'WhoId', 'WhatId', 'CreatedDate'],
  EmailMessage: ['Subject', 'FromAddress', 'ToAddress', 'CcAddress', 'MessageDate', 'Status', 'TextBody', 'HtmlBody', 'ActivityId', 'CreatedById', 'CreatedDate'],
} as const;

export async function timeline(call: SalesCall, recordId: string, filter: TimelineFilter, offset: number): Promise<TimelineView> {
  const { ctx, user, views } = call;
  const object = await objectOfId(call, recordId);
  if (!object || !(await views.find(object, recordId, ['Id']))) throw notFound('This record');
  const about = async (name: keyof typeof FIELDS): Promise<readonly RecordView[]> => {
    const link = await linkTo(call, name, object);
    if (!link) return [];
    const filters: FilterItem[] = [{ field: link, operator: 'equals', value: recordId }];
    if (contacts.length > 0) filters.push({ field: 'WhoId', operator: 'in', value: contacts });
    if (opportunities.length > 0) filters.push({ field: link, operator: 'in', value: opportunities });
    const logic = `(${filters.map((_, i) => i + 1).join(' OR ')})${filter.mine ? ` AND ${filters.length + 1}` : ''}`;
    if (filter.mine) filters.push({ field: name === 'EmailMessage' ? 'CreatedById' : 'OwnerId', operator: 'equals', value: user.id });
    return (await views.query({ object: name, fields: FIELDS[name], filters, logic, sort: [{ field: 'CreatedDate', direction: 'desc' }], limit: MOST })).records;
  };
  // An account also shows the activities of its contacts and its opportunities.
  const ofAccount = async (child: string): Promise<string[]> => (object !== 'Account' ? []
    : (await views.query({ object: child, fields: ['Id'], filters: [{ field: 'AccountId', operator: 'equals', value: recordId }], limit: MOST })).records.map((r) => r.id));
  const [contacts, opportunities] = await Promise.all([ofAccount('Contact'), ofAccount('Opportunity')]);
  const [tasks, events, emails] = await Promise.all([about('Task'), about('Event'), about('EmailMessage')]);

  // An e-mail also has a completed task. The timeline shows the two as one.
  const taskOfEmail = new Set(emails.map((e) => e.values['ActivityId']));
  const today = dayOfPerson(ctx);
  const all = [...tasks.filter((t) => !taskOfEmail.has(t.id)), ...events, ...emails].map((r) => itemOf(r, user.id, today, ctx.now));
  const wanted = all.filter((i) => (filter.types.size === 0 || filter.types.has(i.kind)) && inRange(i, filter, ctx.now));

  const time = (i: TimelineItem): number => (i.at === null ? Number.POSITIVE_INFINITY : Date.parse(i.at));
  const made = (i: TimelineItem): number => Date.parse(String(i.record.values['CompletedDateTime'] ?? i.record.values['CreatedDate']));
  const upcoming = wanted.filter((i) => !i.done).sort((a, b) => time(a) - time(b) || made(a) - made(b));
  if (filter.newestFirst) upcoming.reverse();
  const past = wanted.filter((i) => i.done).sort((a, b) => (dayOf(b, user.timeZone) < dayOf(a, user.timeZone) ? -1 : dayOf(b, user.timeZone) > dayOf(a, user.timeZone) ? 1 : made(b) - made(a)));

  const months = new Map<string, TimelineItem[]>();
  for (const item of past.slice(offset, offset + PAGE)) {
    const month = dayOf(item, user.timeZone).slice(0, 7);
    months.set(month, [...months.get(month) ?? [], item]);
  }
  return {
    upcoming: offset === 0 ? upcoming : [], past: [...months].map(([month, items]) => ({ month, items })), more: past.length > offset + PAGE ? String(offset + PAGE) : null,
  };
}

/** People are found through Name (`WhoId`), everything else through Related To. */
async function linkTo({ views }: SalesCall, activity: keyof typeof FIELDS, object: string): Promise<string | null> {
  if (!(await views.schemas.has(activity))) return null;
  for (const name of ['WhoId', activity === 'EmailMessage' ? 'RelatedToId' : 'WhatId']) {
    if ((await views.schemas.field(activity, name))?.referenceTo?.includes(object)) return name;
  }
  return null;
}

function itemOf(record: RecordView, userId: string, today: string, now: Date): TimelineItem {
  const { id, values, display } = record;
  const object = record.object as TimelineItem['object'];
  const text = (field: string): string => String(values[field] ?? '');
  const owner = object === 'EmailMessage' ? 'CreatedById' : 'OwnerId';
  const you = values[owner] === userId;
  const who = you ? 'You' : (display[owner] ?? 'Someone');
  const has = you ? 'have' : 'has';
  const item = { id, object, subject: text('Subject'), record, overdue: false };
  if (object === 'EmailMessage') return { ...item, kind: 'email', at: text('MessageDate') || text('CreatedDate'), done: true, summary: `${who} wrote an email` };
  if (object === 'Event') {
    const done = Date.parse(text('EndDateTime') || text('StartDateTime')) <= now.getTime();
    return { ...item, kind: 'event', at: text('StartDateTime') || null, done, summary: done ? `${who} had an event` : `${who} ${has} an upcoming event` };
  }
  const done = values['IsClosed'] === true;
  const kind = values['TaskSubtype'] === 'Email' || (done && values['Type'] === 'Email') ? 'email' : done && (values['TaskSubtype'] === 'Call' || values['Type'] === 'Call') ? 'call' : 'task';
  const at = (done ? text('CompletedDateTime') || text('ActivityDate') || text('CreatedDate') : text('ActivityDate')) || null;
  const summary = kind === 'call' ? `${who} logged a call` : kind === 'email' && done ? `${who} wrote an email` : done ? `${who} had a task` : `${who} ${has} an upcoming task`;
  return { ...item, kind, at, done, overdue: !done && at !== null && at < today, summary };
}

/** A due date is a day everywhere; an instant falls on a day of the person's own clock. */
const dayOf = ({ at }: TimelineItem, timeZone: string): string => (at === null ? '' : at.length === 10 ? at : dayIn(new Date(at), timeZone));

function inRange({ at, done, overdue }: TimelineItem, { range }: TimelineFilter, now: Date): boolean {
  const [from, to] = RANGES[range];
  // What is late or has no date must not disappear behind a date range.
  if (from === null || at === null || (overdue && !done)) return true;
  const days = (Date.parse(at) - now.getTime()) / DAY_MS;
  return days >= from - 1 && days <= to! + 1;
}
