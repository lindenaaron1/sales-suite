import type { Db } from '@sales-suite/platform';
import type { AiMode, AiView } from '@sales-suite/platform/api';

export const AI_MODES = ['off', 'build', 'records'] as const satisfies readonly AiMode[];
export const MOST_PLAN = 100_000;

/**
 * Whose AI connection. Null: the one of a program without a team, kept in the one row of `crm_ai`. In a team each person has their own
 * switch, plan and last use, kept under the id of their User record; a person without a row yet starts as a new installation does.
 */
export type AiOf = string | null;

interface Row { readonly mode: AiMode; readonly last_client: string | null; readonly last_at: string | Date | null; readonly plan: string }

const START: Row = { mode: 'build', last_client: null, last_at: null, plan: '' };

async function rowOf(db: Db, of: AiOf): Promise<Row> {
  if (of === null) return (await db.query<Row>('SELECT mode, last_client, last_at, plan FROM crm_ai')).rows[0]!;
  return (await db.query<Row>('SELECT mode, last_client, last_at, plan FROM team_ai WHERE user_id = $1', [of])).rows[0] ?? START;
}

export const aiMode = async (db: Db, of: AiOf): Promise<AiMode> => (await rowOf(db, of)).mode;

export async function aiView(db: Db, command: AiView['command'], of: AiOf): Promise<AiView> {
  const { mode, last_client: client, last_at: at } = await rowOf(db, of);
  return { mode, lastUsed: client !== null && at !== null ? { client, at: new Date(at).toISOString() } : null, command };
}

export async function setAiMode(db: Db, mode: AiMode, of: AiOf): Promise<void> {
  if (of === null) await db.query('UPDATE crm_ai SET mode = $1', [mode]);
  else await db.query('INSERT INTO team_ai (user_id, mode) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET mode = excluded.mode', [of, mode]);
}

export async function aiWasHere(db: Db, client: string, now: Date, of: AiOf): Promise<void> {
  if (of === null) await db.query('UPDATE crm_ai SET last_client = $1, last_at = $2', [client, now.toISOString()]);
  else await db.query('INSERT INTO team_ai (user_id, last_client, last_at) VALUES ($1, $2, $3::timestamptz) ON CONFLICT (user_id) DO UPDATE SET last_client = excluded.last_client, last_at = excluded.last_at', [of, client, now.toISOString()]);
}

export const aiPlan = async (db: Db, of: AiOf): Promise<{ readonly text: string }> => ({ text: (await rowOf(db, of)).plan });

export async function saveAiPlan(db: Db, text: string, of: AiOf): Promise<{ readonly text: string }> {
  if (of === null) await db.query('UPDATE crm_ai SET plan = $1', [text]);
  else await db.query('INSERT INTO team_ai (user_id, plan) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan', [of, text]);
  return { text };
}

/** When a team is turned on, the one person's switch and plan become theirs in the team. */
export async function aiIntoTeam(db: Db, userId: string): Promise<void> {
  await db.query(
    'INSERT INTO team_ai (user_id, mode, last_client, last_at, plan) SELECT $1, mode, last_client, last_at, plan FROM crm_ai ON CONFLICT (user_id) DO UPDATE SET mode = excluded.mode, last_client = excluded.last_client, last_at = excluded.last_at, plan = excluded.plan', [userId]);
}

/** When the team is turned off, the switch and plan of the person who stays become the program's. */
export async function aiOutOfTeam(db: Db, userId: string): Promise<void> {
  await db.query('UPDATE crm_ai c SET mode = t.mode, last_client = t.last_client, last_at = t.last_at, plan = t.plan FROM team_ai t WHERE t.user_id = $1', [userId]);
}
