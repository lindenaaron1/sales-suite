import type { Json, RunContext } from '@sales-suite/platform';
import { BadInput } from '@sales-suite/app-builder';

const MOST_LETTERS = 20_000;
const MOST_KEYS = 1000;

export async function ownSettings({ db, user }: RunContext): Promise<Readonly<Record<string, Json>>> {
  const { rows } = await db.query<{ key: string; value: Json }>('SELECT key, value FROM crm_own_settings WHERE user_id = $1', [user.id]);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** The keys of a person's yes to an automation that runs by itself, and to what one changes when they start it. Only the answer to the question writes them. */
export const RUNS_ALONE = 'runs-alone:';
export const ALLOWED = 'allowed:';
export const isAnswer = (key: string): boolean => key.startsWith(RUNS_ALONE) || key.startsWith(ALLOWED);

/** The key of the tabs a person put in the bar of an app. */
export const tabsOf = (app: string): string => `nav:${app}`;

/** The tabs people put in the bar of an app, their favorites and notices inside it, and who of a team has the app, follow its new API name. What was left under that name by an earlier app gives way. */
export async function moveTabs({ db }: RunContext, from: string, to: string): Promise<void> {
  const [old, next] = [tabsOf(from), tabsOf(to)];
  await db.query('DELETE FROM crm_own_settings n WHERE n.key = $2 AND EXISTS (SELECT 1 FROM crm_own_settings o WHERE o.key = $1 AND o.user_id = n.user_id)', [old, next]);
  await db.query('UPDATE crm_own_settings SET key = $2 WHERE key = $1', [old, next]);
  await db.query('UPDATE team_people SET apps = array_replace(array_remove(apps, $2), $1, $2) WHERE apps && ARRAY[$1, $2]::text[]', [from, to]);
  const [here, there] = [`/apps/${from}/`, `/apps/${to}/`];
  await db.query('UPDATE crm_notices SET href = $2 || substr(href, length($1) + 1) WHERE starts_with(href, $1)', [here, there]);
  await db.query(
    `UPDATE crm_favorites f SET items = (
       SELECT jsonb_agg(CASE WHEN starts_with(i->>'href', $1) THEN i || jsonb_build_object('href', $2 || substr(i->>'href', length($1) + 1)) ELSE i END ORDER BY n)
       FROM jsonb_array_elements(f.items) WITH ORDINALITY e(i, n))
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(f.items) i WHERE starts_with(i->>'href', $1))`, [here, there]);
}

/** Null goes back to the usual. */
export async function keepSetting({ db, user }: RunContext, key: string, value: Json): Promise<void> {
  if (value === null) {
    await db.query('DELETE FROM crm_own_settings WHERE user_id = $1 AND key = $2', [user.id, key]);
    return;
  }
  const text = JSON.stringify(value);
  if (text.length > MOST_LETTERS) throw new BadInput('This setting is too large to keep.');
  const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM crm_own_settings WHERE user_id = $1 AND key <> $2', [user.id, key]);
  if (rows[0]!.n >= MOST_KEYS) throw new BadInput('There are too many settings of yours already.');
  await db.query('INSERT INTO crm_own_settings (user_id, key, value) VALUES ($1, $2, $3::jsonb) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value', [user.id, key, text]);
}
