import type { RunContext } from '@sales-suite/platform';

export interface ListPrefs {
  readonly pinned: string | null;
  /** The lists this person opened last, the newest first. */
  readonly recent: readonly string[];
}

const RECENT = 5;

export async function listPrefs({ db, user }: RunContext, object: string): Promise<ListPrefs> {
  const { rows } = await db.query<ListPrefs>('SELECT pinned, recent FROM crm_list_prefs WHERE user_id = $1 AND object = $2', [user.id, object]);
  return rows[0] ?? { pinned: null, recent: [] };
}

export async function pinList({ db, user }: RunContext, object: string, name: string | null): Promise<void> {
  await db.query('INSERT INTO crm_list_prefs (user_id, object, pinned) VALUES ($1, $2, $3) ON CONFLICT (user_id, object) DO UPDATE SET pinned = excluded.pinned', [user.id, object, name]);
}

export async function rememberList(ctx: RunContext, object: string, name: string): Promise<void> {
  const { recent } = await listPrefs(ctx, object);
  if (recent[0] === name) return;
  const newest = [name, ...recent.filter((n) => n !== name)].slice(0, RECENT);
  await ctx.db.query('INSERT INTO crm_list_prefs (user_id, object, recent) VALUES ($1, $2, $3::text[]) ON CONFLICT (user_id, object) DO UPDATE SET recent = excluded.recent', [ctx.user.id, object, newest]);
}
