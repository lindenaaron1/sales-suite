import type { QuerySpec } from '@sales-suite/platform';
import type { GroupsView, GroupTotal } from '@sales-suite/platform/api';
import { wordOrder } from '@sales-suite/platform/db';
import { Params } from '@sales-suite/platform/records';
import { isWords } from '@sales-suite/platform/reports';
import { notFound } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';

/** A chart draws the largest groups; the others are answered as one sum. */
const MOST_GROUPS = 1000;
const NUMBERS: readonly string[] = ['currency', 'double', 'int', 'percent'];

interface Totals { readonly count: number; readonly sum: number; readonly numbers: number }

/** All records of a query, however many, counted and added up by the value of one field. */
export async function groupTotals({ core, ctx, views }: SalesCall, spec: Omit<QuerySpec, 'fields'>, groupBy: string, sumOf: string | null): Promise<GroupsView> {
  const summed = sumOf ? await views.schemas.field(spec.object, sumOf) : null;
  const grouped = await views.schemas.field(spec.object, groupBy);
  if (!grouped || (sumOf && !(summed && NUMBERS.includes(summed.resultType ?? summed.type)))) throw notFound('This field');
  const params = new Params();
  const { sql } = await core.platform.records.matching(ctx, { ...spec, sort: [], columns: sumOf ? [groupBy, sumOf] : [groupBy] }, params);
  const [sum, numbers] = sumOf ? ['COALESCE(sum(f1), 0)', 'count(f1)'] : ['0', '0'];
  const { rows } = await ctx.db.query<{ sample: string } & Record<keyof Totals, unknown>>(
    // Text spelled in several ways ("Call", "call") is one group, as in filters and reports, and shows the most frequent spelling.
    `SELECT (array_agg(sample ORDER BY count DESC, spelling COLLATE "C"))[1] AS sample, sum(count) AS count, sum(sum) AS sum, sum(numbers) AS numbers
     FROM (SELECT NULLIF(f0::text, '') AS spelling, min(id) AS sample, count(*) AS count, ${sum} AS sum, ${numbers} AS numbers FROM (${sql}) fits GROUP BY 1) s
     GROUP BY ${isWords(grouped.resultType ?? grouped.type) ? wordOrder('spelling') : 'spelling'} ORDER BY ${sumOf ? 'abs(sum(sum))' : 'sum(count)'} DESC, min(sample)`, params.values);
  const all = rows.map((r) => ({ sample: r.sample, count: Number(r.count), sum: Number(r.sum), numbers: Number(r.numbers) }));
  const shown = all.slice(0, MOST_GROUPS);
  const samples = new Map((await views.byIds(spec.object, shown.map((g) => g.sample), [groupBy])).map((r) => [r.id, r]));
  return {
    groups: shown.map(({ sample, ...totals }): GroupTotal => {
      const value = String(samples.get(sample)?.values[groupBy] ?? '');
      return { value, label: value === '' ? '' : samples.get(sample)?.display[groupBy] ?? value, ...totals };
    }),
    rest: all.slice(MOST_GROUPS).reduce<Totals>((sums, g) => ({ count: sums.count + g.count, sum: sums.sum + g.sum, numbers: sums.numbers + g.numbers }), { count: 0, sum: 0, numbers: 0 }),
  };
}
