import { randomBytes } from 'node:crypto';
import type { Db, Json } from '@sales-suite/platform';
import type { TeamMode } from '@sales-suite/platform/team-api';

/** How this program runs, and what an admin chose for everybody. Read at every request: a command beside the server, or a second server, may have changed it. */
export interface Team {
  readonly mode: TeamMode;
  /** The team's name, as the first admin gave it. */
  readonly name: string | null;
  readonly id: string | null;
  /** The User record of the one person in `solo`. */
  readonly ownerId: string | null;
  readonly settings: Readonly<Record<string, Json>>;
}

interface Row { readonly mode: TeamMode; readonly team: string | null; readonly team_id: string | null; readonly owner_id: string | null; readonly settings: Readonly<Record<string, Json>> | null }

export async function teamOf(db: Db): Promise<Team> {
  const { rows: [row] } = await db.query<Row>('SELECT mode, team, team_id, owner_id, (SELECT jsonb_object_agg(key, value) FROM team_settings) AS settings FROM team_state');
  if (!row) throw new Error('The row of team_state is missing.');
  return { mode: row.mode, name: row.team, id: row.team_id, ownerId: row.owner_id, settings: row.settings ?? {} };
}

export const newTeamId = (): string => randomBytes(16).toString('hex');

/**
 * At every start and after a restore: the way in that fits the place. A server that was set up for a team over the internet is always
 * `server`. Anywhere else a team from such a server becomes one in an office, never `solo`: everybody still signs in.
 */
export async function settleMode(db: Db, teamServer: boolean, now: Date): Promise<TeamMode> {
  if (teamServer) await db.query("UPDATE team_state SET mode = 'server', since = COALESCE(since, $1::timestamptz), team_id = COALESCE(team_id, $2) WHERE mode <> 'server'", [now.toISOString(), newTeamId()]);
  else await db.query("UPDATE team_state SET mode = 'office' WHERE mode = 'server'");
  return (await teamOf(db)).mode;
}

/** After this long without a click a person is signed out, unless an admin chose another time. */
export const IDLE_MINUTES = 30;
export const IDLE_RANGE = { min: 15, max: 720 } as const;
/** The keys of what an admin chooses for everybody. The pages keep the first two with `PUT /settings`. */
export const IDLE_SETTING = 'sign-out-after-minutes';
export const TEAM_CURRENCY = 'currency';
export const TEAM_ZONE = 'time-zone';

/** Null forgets it. */
export async function keepTeamSetting(db: Db, key: string, value: Json): Promise<void> {
  if (value === null) await db.query('DELETE FROM team_settings WHERE key = $1', [key]);
  else await db.query('INSERT INTO team_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
}

export function idleMinutesOf({ settings }: Pick<Team, 'settings'>): number {
  const chosen = settings[IDLE_SETTING];
  return typeof chosen === 'number' && Number.isInteger(chosen) && chosen >= IDLE_RANGE.min && chosen <= IDLE_RANGE.max ? chosen : IDLE_MINUTES;
}
