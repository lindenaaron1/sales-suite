import type { FilterItem, SortItem } from '@sales-suite/platform';
import type { RecordView } from '@sales-suite/platform/api';
import type { SalesCall } from '../http/route.js';
import { listSettings } from '../lists/settings.js';
import { METRICS, Worked, type Metric } from './activity.js';
import { importantOf } from './important.js';

export const INTELLIGENCE_OBJECTS = ['Lead', 'Contact', 'Account'] as const;
export type IntelligenceObject = (typeof INTELLIGENCE_OBJECTS)[number];

/** What the row's buttons and an edit in the table go by, whatever columns are shown. */
const ALWAYS: Readonly<Record<IntelligenceObject, readonly string[]>> = {
  Lead: ['Name', 'Email', 'Phone', 'OwnerId', 'LastModifiedDate'],
  Contact: ['Name', 'Email', 'Phone', 'OwnerId', 'LastModifiedDate'],
  Account: ['Name', 'Phone', 'OwnerId', 'LastModifiedDate'],
};
const CREATED = ['ALL', 'TODAY', 'THIS_WEEK', 'THIS_MONTH', 'THIS_QUARTER', 'LAST_QUARTER', 'THIS_YEAR', 'LAST_YEAR'] as const;
const PAGE = 50;

export interface IntelligenceView {
  readonly counts: Readonly<Record<Metric, number>>;
  readonly total: number;
  readonly records: readonly (RecordView & { readonly important: boolean; readonly lastActivity: string | null })[];
}

/** The tiles count every record the filters leave; the table shows those of the chosen tile. */
export async function intelligenceView(call: SalesCall, object: IntelligenceObject): Promise<IntelligenceView> {
  const { body, core, ctx, views } = call;
  const created = body.oneOf('created', CREATED, 'THIS_QUARTER');
  const ownerId = body.idOrNull('ownerId');
  const metric = body.oneOf('metric', METRICS, 'total');
  const sort: readonly SortItem[] = body.sort('sort');
  const offset = body.int('offset', { max: 100_000, fallback: 0 });

  const filters: FilterItem[] = [...body.filters('filters')];
  if (created !== 'ALL') filters.push({ field: 'CreatedDate', operator: 'equals', value: created });
  if (ownerId) filters.push({ field: 'OwnerId', operator: 'equals', value: ownerId });
  if (object === 'Lead') filters.push({ field: 'IsConverted', operator: 'equals', value: false });
  const important = await importantOf(call);
  if (body.bool('important', false)) filters.push({ field: 'Id', operator: 'in', value: important.size ? [...important] : ['none'] });

  const { columns, idleDays } = (await listSettings(call, object)).intelligence!;
  const worked = new Worked(core.platform.records, ctx, { object, filters, sort: sort.length ? sort : [{ field: 'CreatedDate', direction: 'desc' }] }, idleDays, (await core.gate.held(ctx))?.rule('see') ?? null);
  const counts = await worked.counts();
  const page = counts[metric] > offset ? await worked.page(metric, offset, PAGE) : [];
  const last = new Map(page.map((r) => [r.id, r.last]));
  const records = await views.byIds(object, page.map((r) => r.id), [...new Set([...ALWAYS[object], ...columns])]);
  return { counts, total: counts[metric], records: records.map((r) => ({ ...r, important: important.has(r.id), lastActivity: last.get(r.id) ?? null })) };
}
