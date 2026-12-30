import { Refusal } from '@sales-suite/app-builder';
import type { SubscribedKind } from '@sales-suite/platform/subscriptions-api';
import type { Core } from '../core/core.js';
import { writeDown } from '../core/not-sent.js';
import type { SalesUser } from '../core/users.js';
import { rightsOn } from '../team/rights.js';
import { visibleDesign } from '../data/visible-design.js';
import { nextDue } from './due.js';
import { dashboardWords, reportWords } from './mail.js';
import { countTry, dueNow, finish, type DueRow, type Outcome } from './store.js';

const AT_ONCE = 25;
const MOST_TRIES = 3;

/** One due time of one subscription. Null: the person changed it meanwhile. */
async function work(core: Core, row: DueRow, user: SalesUser): Promise<Outcome | null> {
  const { db, address } = core;
  if (!await countTry(db, row)) return null;
  if (row.tries >= MOST_TRIES) throw new Error('The server stopped during each try.');
  const { rows: [design] } = await db.query<{ kind: SubscribedKind; name: string }>('SELECT kind, name FROM crm_designs WHERE id = $1 AND deleted_at IS NULL', [row.designId]);
  if (!design) return 'gone';
  const { kind, name } = design;
  const ctx = core.platform.context(user, 'page', db);
  const found = await visibleDesign(core, ctx, kind, name).catch((error: unknown) => { if (error instanceof Refusal) return null; throw error; });
  if (!found) return 'gone';

  const link = `${address}/sales/r/${kind === 'report' ? 'Report' : 'Dashboard'}/${encodeURIComponent(name)}/view`;
  const words = kind === 'report' ? reportWords(found.label, await core.reports.run(ctx, { name }), link, user.timeZone) : dashboardWords(await core.reports.refreshDashboard(ctx, name), link, user.timeZone);
  if (!row.email) return 'refreshed';
  const to = String(user.values['Email'] ?? '');
  await writeDown(db, core.platform.context(user, 'job', db), { origin: 'subscription', source: found.label, to: to ? [to] : [], ...words, key: `subscription-${row.id}-${row.nextAt}` });
  return 'written';
}

export interface Written {
  readonly written: number;
  readonly refreshed: number;
  readonly skipped: number;
  /** One for each subscription given up after three tries. */
  readonly givenUp: readonly unknown[];
}

/** Everything that is due. Runs under the job's lock, so only one server at a time does this. */
export async function writeDue(core: Core): Promise<Written> {
  const { now } = core.systemContext();
  const done = { written: 0, refreshed: 0, skipped: 0 };
  const givenUp: unknown[] = [];
  const due = await dueNow(core.db, now, AT_ONCE);
  if (due.length === 0) return { ...done, givenUp };
  await core.generation();
  // What each report may count is read from the designs as they are now.
  await core.gate.plans.facts(core.db);
  const owner = await core.users.owner(core.db);
  for (const row of due) {
    // Never again for a time in the past, however late this one was.
    const end = async (outcome: Outcome): Promise<void> => {
      await finish(core.db, row, outcome, now, nextDue(row, now, owner.timeZone));
      if (outcome === 'written' || outcome === 'refreshed') done[outcome] += 1;
      else if (outcome === 'gone') done.skipped += 1;
    };
    try {
      // Each subscription is worked out for its own person, with what they may see at this moment. Somebody who has left
      // gets none, and neither does somebody whose role has no reports any more.
      const user = row.userId === owner.id ? owner : await core.users.byId(core.db, row.userId);
      const outcome = user && (rightsOn(user).all || (rightsOn(user).role !== '' && rightsOn(user).program.reports)) ? await work(core, row, user) : 'gone';
      if (outcome) await end(outcome);
    } catch (error) {
      if (row.tries + 1 < MOST_TRIES) continue;
      givenUp.push(error);
      await end('failed');
    }
  }
  return { ...done, givenUp };
}
