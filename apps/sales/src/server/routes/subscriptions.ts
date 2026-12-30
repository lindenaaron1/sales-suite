import { BadInput } from '@sales-suite/app-builder';
import type { SubscribedKind, SubscriptionAnswer, SubscriptionSchedule } from '@sales-suite/platform/subscriptions-api';
import { visibleDesign } from '../data/visible-design.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { nextDue } from '../subscriptions/due.js';
import { subscribe, subscriptionsOf, unsubscribe } from '../subscriptions/store.js';

async function designOf({ core, ctx, params }: SalesCall): Promise<{ readonly kind: SubscribedKind; readonly id: string }> {
  const kind = params.oneOf('kind', ['report', 'dashboard'] as const);
  return { kind, id: (await visibleDesign(core, ctx, kind, params.designName('name'))).id };
}

const NOT_SENT = 'This program sends no e-mail. At this time it writes the e-mail down, and you can read it under Settings, Written E-Mails.';

async function answer(call: SalesCall, designId: string): Promise<SubscriptionAnswer> {
  const { ctx, user } = call;
  const [subscription] = await subscriptionsOf(ctx.db, user.id, designId);
  return { subscription: subscription ?? null, address: String(user.values['Email'] ?? ''), waits: NOT_SENT };
}

function scheduleFrom({ body }: SalesCall, kind: SubscribedKind): SubscriptionSchedule {
  const frequency = body.oneOf('frequency', ['daily', 'weekly', 'monthly'] as const);
  const weekdays = body.list('weekdays', (day) => {
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) throw new BadInput('"weekdays" holds the days from 0 (Sunday) to 6.');
    return day;
  }, { max: 7, fallback: [] });
  if (frequency === 'weekly' && weekdays.length === 0) throw new BadInput('Choose at least one day.');
  return {
    frequency, weekdays: [...new Set(weekdays)].sort(), monthDay: body.int('monthDay', { min: 1, max: 31, fallback: 1 }), hour: body.int('hour', { min: 0, max: 23 }),
    email: kind === 'report' || body.bool('email'),
  };
}


/** Subscribe: the numbers of a report or a dashboard at a set time, written down as an e-mail. */
export const subscriptionRoutes = routesFor('page', [
  { method: 'GET', path: '/subscriptions', need: 'reports', run: ({ ctx, user }) => subscriptionsOf(ctx.db, user.id) },
  { method: 'GET', path: '/subscriptions/:kind/:name', need: 'reports', run: async (call) => answer(call, (await designOf(call)).id) },
  {
    method: 'PUT', path: '/subscriptions/:kind/:name', need: 'reports',
    run: async (call) => {
      const { kind, id } = await designOf(call);
      const schedule = scheduleFrom(call, kind);
      await subscribe(call.ctx.db, call.user.id, id, schedule, nextDue(schedule, call.ctx.now, call.user.timeZone));
      return answer(call, id);
    },
  },
  {
    method: 'DELETE', path: '/subscriptions/:kind/:name', need: 'reports',
    run: async (call) => {
      const { id } = await designOf(call);
      await unsubscribe(call.ctx.db, call.user.id, id);
      return answer(call, id);
    },
  },
]);
