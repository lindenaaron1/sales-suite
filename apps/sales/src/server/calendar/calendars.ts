import {
  CALENDAR_COLORS, MOST_CALENDARS, NOT_A_NAME, WITHOUT_CALENDAR, type CalendarsView, type ObjectCalendar, type ObjectCalendarSave,
} from '@sales-suite/platform/calendar-api';
import type { FieldType } from '@sales-suite/platform';
import { BadInput, notFound } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { findList } from '../lists/list-query.js';
import { typeOf } from '../records/display.js';
import { objectItems } from './items.js';

const COLORS = CALENDAR_COLORS.map((c) => c.value);

interface Row { id: string; name: string; object: string; start_field: string; end_field: string | null; list_name: string | null; name_field: string; color: string }

const calendarOf = (r: Row): ObjectCalendar =>
  ({ id: String(r.id), name: r.name, object: r.object, startField: r.start_field, endField: r.end_field, list: r.list_name, nameField: r.name_field, color: r.color });

export async function calendarsOf({ ctx, user }: SalesCall): Promise<CalendarsView> {
  const { rows: [settings] } = await ctx.db.query<{ hidden: string[] }>('SELECT hidden FROM crm_calendar_settings WHERE user_id = $1', [user.id]);
  const { rows: own } = await ctx.db.query<Row>('SELECT * FROM crm_calendars WHERE user_id = $1 ORDER BY id', [user.id]);
  return { own: own.map(calendarOf), hidden: settings?.hidden ?? [] };
}

export async function saveSettings(call: SalesCall): Promise<CalendarsView> {
  const { ctx, user, body } = call;
  const hidden = [...new Set(body.texts('hidden', { max: 200, length: 30 }))];
  await ctx.db.query('INSERT INTO crm_calendar_settings (user_id, hidden) VALUES ($1, $2::text[]) ON CONFLICT (user_id) DO UPDATE SET hidden = excluded.hidden', [user.id, hidden]);
  return calendarsOf(call);
}

const isDate = (type: FieldType | undefined): boolean => type === 'date' || type === 'datetime';

/** Reads and tries out what is to be saved: a calendar that can't be read is never kept. */
async function wanted(call: SalesCall): Promise<ObjectCalendarSave> {
  const { body, views, ctx } = call;
  const name = body.text('name', { max: 80 }).trim();
  if (!name) throw new BadInput('Enter a calendar name.');
  const object = body.name('object');
  if (WITHOUT_CALENDAR.includes(object) || !(await views.schemas.has(object))) throw new BadInput('A calendar can\'t be made from this object.');
  const save: ObjectCalendarSave = {
    name, object, startField: body.name('startField'), endField: body.has('endField') && body.raw('endField') !== null ? body.name('endField') : null, list: body.textOrNull('list', 200), nameField: body.name('nameField'),
    ...(body.has('color') && { color: body.oneOf('color', COLORS) }),
  };
  const type = async (field: string): Promise<FieldType | undefined> => ((found) => (found ? typeOf(found) : undefined))(await views.schemas.field(object, field));
  const start = await type(save.startField);
  if (!isDate(start)) throw new BadInput('Choose a date field for the start.');
  if (save.endField && await type(save.endField) !== start) throw new BadInput('The end must be the same kind of field as the start: both dates, or both dates with a time.');
  const nameType = await type(save.nameField);
  if (!nameType || NOT_A_NAME.includes(nameType)) throw new BadInput('Choose another field to display.');
  const list = save.list && await findList(call, object, save.list);
  if (save.list && (!list || list.body.filterScope === 'RecentlyViewed')) throw notFound('This list view');
  const today = ctx.now.toISOString().slice(0, 10);
  await objectItems(call, { ...save, id: '', color: '' }, { from: today, to: today }, 1);
  return save;
}

const values = (s: ObjectCalendarSave): readonly (string | null)[] => [s.name, s.object, s.startField, s.endField, s.list, s.nameField];

export async function makeCalendar(call: SalesCall): Promise<CalendarsView> {
  const { ctx, user } = call;
  const save = await wanted(call);
  const { own } = await calendarsOf(call);
  if (own.length >= MOST_CALENDARS) throw new BadInput(`You can have at most ${MOST_CALENDARS} calendars.`);
  const used = [COLORS[0], ...own.map((c) => c.color)];
  const color = save.color ?? COLORS.find((c) => !used.includes(c)) ?? COLORS[own.length % COLORS.length]!;
  await ctx.db.query('INSERT INTO crm_calendars (name, object, start_field, end_field, list_name, name_field, color, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [...values(save), color, user.id]);
  return calendarsOf(call);
}

const idOf = ({ params }: SalesCall): number => params.int('id', { min: 1, max: Number.MAX_SAFE_INTEGER });

export async function changeCalendar(call: SalesCall): Promise<CalendarsView> {
  const id = idOf(call);
  const save = await wanted(call);
  const { rows } = await call.ctx.db.query(
    'UPDATE crm_calendars SET name = $1, object = $2, start_field = $3, end_field = $4, list_name = $5, name_field = $6, color = coalesce($7, color) WHERE id = $8 AND user_id = $9 RETURNING id',
    [...values(save), save.color ?? null, id, call.user.id]);
  if (rows.length === 0) throw notFound('This calendar');
  return calendarsOf(call);
}

export async function deleteCalendar(call: SalesCall): Promise<CalendarsView> {
  const { rows } = await call.ctx.db.query('DELETE FROM crm_calendars WHERE id = $1 AND user_id = $2 RETURNING id', [idOf(call), call.user.id]);
  if (rows.length === 0) throw notFound('This calendar');
  return calendarsOf(call);
}
