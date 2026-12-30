import type { SalesCall } from '../http/route.js';

/** The records the person marked as important. */
export async function importantOf({ ctx, user }: Pick<SalesCall, 'ctx' | 'user'>): Promise<ReadonlySet<string>> {
  const { rows } = await ctx.db.query<{ record_id: string }>('SELECT record_id FROM crm_important WHERE user_id = $1', [user.id]);
  return new Set(rows.map((r) => r.record_id));
}

export async function markImportant({ ctx, user, views, params, body }: SalesCall, object: string): Promise<{ readonly important: boolean }> {
  const [id, important] = [params.id('id'), body.bool('important')];
  await views.get(object, id, ['Id']);
  if (important) await ctx.db.query('INSERT INTO crm_important (user_id, record_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, id]);
  else await ctx.db.query('DELETE FROM crm_important WHERE user_id = $1 AND record_id = $2', [user.id, id]);
  return { important };
}
