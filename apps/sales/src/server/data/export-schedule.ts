import type { Platform, RunContext } from '@sales-suite/platform';
import type { ExportSchedule } from '@sales-suite/platform/api';
import { dayIn } from '@sales-suite/platform/records';
import type { SalesCall } from '../http/route.js';

export const EXPORT_SETTING = 'Weekly_Export';
const SETTING = { kind: 'setting', name: EXPORT_SETTING } as const;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const DAY_MS = 86_400_000;

export interface KnownSchedule extends ExportSchedule {
  /** Null while nobody has changed it. */
  readonly changedAt: string | null;
  /** When the newest good export of everything started, the job's or one a person asked for. */
  readonly lastGood: string | null;
}

export async function exportSchedule({ designs }: Pick<Platform, 'designs'>, ctx: RunContext): Promise<KnownSchedule> {
  const setting = await designs.get<{ on?: boolean; weekday?: number }>(ctx, SETTING);
  const { rows: [good] } = await ctx.db.query<{ created_at: string }>("SELECT created_at FROM crm_exports WHERE kind = 'full' AND status IN ('done', 'expired') ORDER BY created_at DESC LIMIT 1");
  const iso = (at: string | undefined): string | null => (at === undefined ? null : new Date(at).toISOString());
  return { on: setting?.body.on ?? false, weekday: setting?.body.weekday ?? 0, changedAt: iso(setting?.updatedAt), lastGood: iso(good?.created_at) };
}

/** The chosen weekday that was last, today included. */
function lastDueDay(weekday: number, now: Date, timeZone: string): string {
  const today = new Date(`${dayIn(now, timeZone)}T00:00:00Z`);
  return new Date(today.getTime() - ((today.getUTCDay() - weekday + 7) % 7) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Why there is nothing to export now; null when there is. An export that failed or never started on its day is made up on
 * the days after it. `runs`: when the job started before, good or not, the newest first. Days are the person's own.
 */
export function whyNotNow({ on, weekday, changedAt, lastGood }: KnownSchedule, runs: readonly string[], now: Date, timeZone: string): string | null {
  if (!on) return 'It is switched off';
  const dayOf = (at: Date): string => dayIn(at, timeZone);
  const due = lastDueDay(weekday, now, timeZone);
  if (lastGood !== null && dayOf(new Date(lastGood)) >= due) return 'This week has a good export already';
  if (due === dayOf(now)) return null;
  const tried = runs[0] !== undefined && dayOf(new Date(runs[0])) >= due;
  // Also the very first one: a computer that is always off on that day would else never make an export.
  const missed = changedAt === null ? runs.length > 0 : dayOf(new Date(changedAt)) < due;
  return tried || missed ? null : `Not today: it runs on ${WEEKDAYS[weekday]}`;
}

export async function showSchedule({ core, ctx }: SalesCall): Promise<ExportSchedule> {
  const { on, weekday } = await exportSchedule(core.platform, ctx);
  return { on, weekday };
}

export async function saveSchedule({ core, ctx, body }: SalesCall): Promise<ExportSchedule> {
  const wanted: ExportSchedule = { on: body.bool('on'), weekday: body.int('weekday', { min: 0, max: 6 }) };
  const { designs } = core.platform;
  const before = await designs.get(ctx, SETTING);
  await designs.save(ctx, {
    ...SETTING, label: before?.label ?? 'Weekly export', body: { ...before?.body, ...wanted }, baseVersion: before?.version ?? null,
    summary: wanted.on ? `The weekly export runs every ${WEEKDAYS[wanted.weekday]}` : 'The weekly export is switched off',
  });
  return wanted;
}
