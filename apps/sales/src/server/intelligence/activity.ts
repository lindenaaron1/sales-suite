import type { QuerySpec, RowRule, RunContext } from '@sales-suite/platform';
import { Params, type Matching, type Records } from '@sales-suite/platform/records';
import { addDays, today as dayOfPerson } from '../core/clock.js';

/** Which records a tile counts: its condition on the columns of `worked`. */
const TILES = {
  total: 'true', noActivity: 'w.last IS NULL', idle: 'w.last < w.idle_before', noUpcoming: 'NOT (w.today OR w.later)', overdue: 'w.overdue', dueToday: 'w.today', upcoming: 'w.later',
} as const;
export type Metric = keyof typeof TILES;
export const METRICS = Object.keys(TILES) as readonly Metric[];

/** The records that fit, as `w`, each with the last day something was done and with what is planned. Days are those of the person's time zone. */
function worked({ sql }: Matching, ctx: RunContext, link: 'whoid' | 'whatid', idleDays: number, params: Params, seen: RowRule | null): string {
  // A task or an event of somebody else counts only for a person who sees it.
  const only = (object: string, alias: string): string => {
    const rule = seen?.(object, alias) ?? null;
    return rule === null ? '' : ` AND (${rule})`;
  };
  const { now, user } = ctx;
  const day = dayOfPerson(ctx);
  const today = `${params.add(day)}::date`;
  const zone = `${params.add(user.timeZone)}::text`;
  return `WITH m AS MATERIALIZED (${sql}), a AS (
      SELECT id, max(day) FILTER (WHERE done) AS last, bool_or(NOT done AND day < ${today}) AS overdue, bool_or(NOT done AND day = ${today}) AS today, bool_or(NOT done AND day > ${today}) AS later
      FROM (
        SELECT ${link} AS id, isclosed IS TRUE AS done,
          CASE WHEN isclosed IS TRUE THEN COALESCE(activitydate, (completeddatetime AT TIME ZONE ${zone})::date, (createddate AT TIME ZONE ${zone})::date) ELSE activitydate END AS day
        FROM o_task k WHERE NOT isdeleted AND ${link} IN (SELECT id FROM m)${only('Task', 'k')}
        UNION ALL
        SELECT ${link}, CASE WHEN whole THEN day < ${today} ELSE startdatetime < ${params.add(now.toISOString())}::timestamptz END, day
        FROM (
          -- An imported all-day event may be kept as midnight in UTC.
          SELECT ${link}, startdatetime, isalldayevent IS TRUE AS whole,
            (startdatetime AT TIME ZONE CASE WHEN isalldayevent IS TRUE AND (startdatetime AT TIME ZONE 'UTC')::time = '00:00' THEN 'UTC' ELSE ${zone} END)::date AS day
          FROM o_event v WHERE NOT isdeleted AND startdatetime IS NOT NULL AND ${link} IN (SELECT id FROM m)${only('Event', 'v')}
        ) e
      ) done_and_planned GROUP BY id
    ), w AS (
      SELECT m.*, a.last, ${params.add(addDays(day, -idleDays))}::date AS idle_before, COALESCE(a.overdue, false) AS overdue, COALESCE(a.today, false) AS today, COALESCE(a.later, false) AS later
      FROM m LEFT JOIN a ON a.id = m.id
    )`;
}

export class Worked {
  readonly #link: 'whoid' | 'whatid';

  /** `seen`: the records that the person sees, where something is closed to them. */
  constructor(private readonly records: Pick<Records, 'matching'>, private readonly ctx: RunContext, private readonly spec: Omit<QuerySpec, 'fields' | 'limit' | 'offset'>, private readonly idleDays: number, private readonly seen: RowRule | null = null) {
    this.#link = spec.object === 'Account' ? 'whatid' : 'whoid';
  }

  async counts(): Promise<Readonly<Record<Metric, number>>> {
    const params = new Params();
    const from = worked(await this.records.matching(this.ctx, { ...this.spec, sort: [] }, params), this.ctx, this.#link, this.idleDays, params, this.seen);
    const { rows } = await this.ctx.db.query<Record<Metric, number>>(`${from} SELECT ${METRICS.map((m) => `count(*) FILTER (WHERE ${TILES[m]})::int AS "${m}"`).join(', ')} FROM w`, params.values);
    return rows[0]!;
  }

  /** One page of a tile's records, in the order of the query. */
  async page(metric: Metric, offset: number, limit: number): Promise<readonly { readonly id: string; readonly last: string | null }[]> {
    const params = new Params();
    const fits = await this.records.matching(this.ctx, this.spec, params);
    const from = worked(fits, this.ctx, this.#link, this.idleDays, params, this.seen);
    return (await this.ctx.db.query<{ id: string; last: string | null }>(
      `${from} SELECT w.id, w.last::text AS last FROM w WHERE ${TILES[metric]} ORDER BY ${fits.orderBy('w')} LIMIT ${params.add(limit)}::int OFFSET ${params.add(offset)}::int`, params.values)).rows;
  }
}
