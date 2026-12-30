import type { RunContext } from '@sales-suite/platform';
import { BadInput } from '@sales-suite/app-builder';
import { mustOpen } from '../files/files.js';
import type { SalesCall } from '../http/route.js';

const FOLLOW = 'EntitySubscription';

export interface Following { readonly following: boolean }

async function linksOf({ ctx, user }: SalesCall, recordId: string): Promise<string[]> {
  const { rows } = await ctx.db.query<{ id: string }>('SELECT id FROM o_entitysubscription WHERE subscriberid = $1 AND parentid = $2 AND NOT isdeleted', [user.id, recordId]);
  return rows.map((r) => r.id);
}

export async function followedBy({ ctx, user }: Pick<SalesCall, 'ctx' | 'user'>): Promise<string[]> {
  const { rows } = await ctx.db.query<{ id: string }>('SELECT DISTINCT parentid AS id FROM o_entitysubscription WHERE subscriberid = $1 AND NOT isdeleted', [user.id]);
  return rows.map((r) => r.id);
}

export async function isFollowing(call: SalesCall, recordId: string): Promise<Following> {
  await mustOpen(call, recordId);
  return { following: (await linksOf(call, recordId)).length > 0 };
}

export async function follow(call: SalesCall, recordId: string): Promise<Following> {
  const { core, ctx, user, views } = call;
  const object = await mustOpen(call, recordId);
  const { trackFeed, labelPlural } = await views.schemas.describe(object);
  if (!trackFeed) throw new BadInput(`${labelPlural} can't be followed.`);
  if ((await linksOf(call, recordId)).length === 0) await core.platform.records.create(core.platform.context(user, 'job', ctx.db), FOLLOW, { ParentId: recordId, SubscriberId: user.id });
  return { following: true };
}

export async function unfollow(call: SalesCall, recordId: string): Promise<Following> {
  const { core, ctx, user } = call;
  const { records } = core.platform;
  const own: RunContext = core.platform.context(user, 'job', ctx.db);
  const links = await linksOf(call, recordId);
  for (const id of links) await records.remove(own, FOLLOW, id);
  // A follow that ended is not in the recycle bin.
  if (links.length > 0) await records.eraseDeleted(own, FOLLOW, links);
  return { following: false };
}
