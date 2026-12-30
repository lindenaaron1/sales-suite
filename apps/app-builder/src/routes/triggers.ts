import type { Design, JsonObject, RunContext } from '@sales-suite/platform';
import { byOrder, LAST_ORDER, triggeredFlow, withOrder, type TriggeredFlow, type TriggersView } from '@sales-suite/platform/automation';
import { inTransaction } from '@sales-suite/platform/db';
import type { BuilderDeps } from '../deps.js';
import { BadInput, Input } from '../http/input.js';
import { notFound, Refusal, type ApiRoute } from '../http/route.js';

const MAX_CHANGES = 200;

/** The Trigger Explorer: every record-triggered automation of an object in the order they run, and their Trigger Order. */
export function triggerRoutes({ platform: { designs, records }, programSteps }: BuilderDeps): readonly ApiRoute[] {
  const isFor = (name: string, object: string): boolean => name.toLowerCase() === object.toLowerCase();

  async function view(ctx: RunContext, object: string): Promise<TriggersView> {
    const [all, active] = await Promise.all([designs.list<JsonObject>(ctx, { kind: 'flow' }), designs.listActive<JsonObject>(ctx, { kind: 'flow' })]);
    const running = new Map(active.map((d) => [d.id, d]));
    const flows = all.flatMap((d) => triggeredFlow(d, running.get(d.id) ?? null) ?? []).filter((f) => isFor(f.object, object));
    flows.sort(byOrder);
    return { flows, steps: programSteps.filter((s) => s.objects.some((o) => isFor(o, object))) };
  }

  const reorder = (ctx: RunContext, { name }: TriggeredFlow, baseVersion: number, order: number | null): Promise<Design> =>
    designs.amend(ctx, { kind: 'flow', name }, { baseVersion, summary: order === null ? 'Trigger Order removed' : `Trigger Order ${order}`, change: (body) => withOrder(body, order) });

  return [
    {
      method: 'GET', path: '/builder/flows/triggers',
      run: async ({ ctx, query }) => view(ctx, (await records.describe(query.name('object'))).name),
    },
    {
      method: 'PUT', path: '/builder/flows/triggers',
      run: async ({ ctx, body }) => {
        const object = body.name('object');
        const list = body.raw('changes');
        if (!Array.isArray(list) || list.length > MAX_CHANGES) throw new BadInput(`"changes" must be a list of at most ${MAX_CHANGES}.`);
        const changes = list.map((item) => new Input(item, 'Each change'));
        await inTransaction(ctx.db, async (db) => {
          const tx = { ...ctx, db };
          const known = new Map((await view(tx, object)).flows.map((f) => [f.name, f]));
          for (const change of changes) {
            const flow = known.get(change.designName('name'));
            if (!flow) throw notFound('This automation');
            if (flow.locked) throw new Refusal(403, `The place of "${flow.label}" can't be changed. ${flow.locked}`);
            await reorder(tx, flow, change.int('version', { min: 1 }), change.raw('order') === null ? null : change.int('order', { min: 1, max: LAST_ORDER }));
          }
        });
        return view(ctx, object);
      },
    },
  ];
}
