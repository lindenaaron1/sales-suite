import { DESIGN_KINDS } from '@sales-suite/platform';
import type { HistoryView } from '@sales-suite/platform/api';
import type { BuilderDeps } from '../deps.js';
import { BadInput } from '../http/input.js';
import { notFound, type ApiCall, type ApiRoute } from '../http/route.js';
import { restoreVersion, undelete } from '../live-checks.js';

const PAGE = 50;

/** The history of every design, and the bin. */
export function historyRoutes(deps: BuilderDeps): readonly ApiRoute[] {
  const { designs } = deps.platform;

  async function history({ ctx, query }: ApiCall): Promise<HistoryView> {
    const from = query.has('from') ? query.day('from') : '';
    // The whole last day counts.
    const to = query.has('to') ? `${query.day('to')}T23:59:59.999Z` : '9';
    const wanted = {
      ...(query.has('kind') && { kinds: [query.oneOf('kind', DESIGN_KINDS)] }), ...(query.has('by') && { by: query.text('by') }), ...(query.has('object') && { object: query.name('object') }),
      ...(query.has('kind') && query.has('name') && { ref: { kind: query.oneOf('kind', DESIGN_KINDS), name: query.designName('name') } }),
    };
    const found = [];
    let before = query.has('before') ? query.int('before', { max: 2_000_000_000 }) : undefined;
    let ended = false;
    while (found.length < PAGE && !ended) {
      const events = await designs.history(ctx, { ...wanted, limit: PAGE, ...(before !== undefined && { before }) });
      ended = events.length < PAGE;
      for (const event of events) {
        const at = new Date(event.at).toISOString();
        if (from && at < from) ended = true;
        else if (at <= to && found.length < PAGE) found.push({ ...event, at });
        before = event.id;
        if (found.length === PAGE) break;
      }
    }
    const names = await deps.names(ctx, found.map((e) => e.by));
    const { rows: kept } = await ctx.db.query<{ id: string; binned: boolean }>('SELECT id, deleted_at IS NOT NULL AS binned FROM crm_designs WHERE id = ANY($1::text[])', [[...new Set(found.map((e) => e.designId))]]);
    const binned = new Map(kept.map((d) => [d.id, d.binned]));
    return {
      entries: found.map((e) => ({
        id: String(e.id), at: e.at, by: names.get(e.by) ?? 'Sales Suite', ref: { kind: e.kind, name: e.name }, label: e.label, summary: e.summary,
        changes: e.changes.map((c) => ({ what: c.path, before: c.before, after: c.after })),
        canRestore: e.action === 'deleted' ? binned.get(e.designId) === true : e.version !== null && binned.has(e.designId), wasDeleted: e.action === 'deleted',
        ...(e.through === 'AI' && { throughAi: true }),
      })),
      more: ended || before === undefined ? null : String(before),
    };
  }

  async function restore({ ctx, params, body }: ApiCall) {
    const id = eventId(params.text('id'));
    const [event] = await designs.history(ctx, { before: id + 1, limit: 1 });
    if (event?.id !== id) throw notFound('This change');
    // By its id: it may have another name by now, and another design may have this one.
    const design = (await designs.list(ctx, { kind: event.kind })).find((d) => d.id === event.designId);
    if (event.action === 'deleted') return undelete(deps, ctx, event.designId);
    if (event.version === null) throw new BadInput('There is no earlier version to go back to.');
    if (!design) {
      const app = await designs.deletedAppOf(ctx, event.designId);
      if (app) throw new BadInput(`"${event.label}" was deleted with the app "${app}". Restore the app first: Bin.`);
      const object = await designs.deletedObjectOf(ctx, event.designId);
      throw new BadInput(object ? `"${event.label}" belongs to the deleted object "${object}". Undelete the object first: Objects and Fields, Deleted Objects.` : `"${event.label}" was deleted. Bring it back from the recycle bin first.`);
    }
    return restoreVersion(deps, ctx, body, design, event.version);
  }

  return [
    { method: 'GET', path: '/builder/history', run: history },
    { method: 'POST', path: '/builder/history/:id/restore', run: restore },
    {
      method: 'GET', path: '/builder/bin',
      run: async ({ ctx, query }) => {
        const deleted = await designs.bin(ctx, { ...(query.has('kind') && { kind: query.oneOf('kind', DESIGN_KINDS) }), ...(query.has('object') && { object: query.name('object') }) });
        const names = await deps.names(ctx, deleted.map((d) => d.deletedBy));
        return deleted.map((d) => ({ ...d, deletedBy: names.get(d.deletedBy) ?? 'Sales Suite' }));
      },
    },
    { method: 'POST', path: '/builder/bin/:id/restore', run: async ({ ctx, params }) => undelete(deps, ctx, params.text('id', { max: 60 })) },
    {
      method: 'POST', path: '/builder/bin/:id/erase',
      run: async ({ ctx, params }) => {
        await designs.erase(ctx, params.text('id', { max: 60 }));
        return { ok: true };
      },
    },
  ];
}

function eventId(text: string): number {
  if (!/^\d{1,10}$/.test(text)) throw new BadInput('This is not a change in the history.');
  return Number(text);
}
