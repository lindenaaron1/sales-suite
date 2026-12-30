import type { RunContext, UserContext } from '@sales-suite/platform';
import type { Gate } from './gate.js';
import { rightsOf } from './rights.js';

/**
 * Who can open which object, as far as that hangs on their apps: an app that gets one more object opens it for everybody who has the app.
 * Null when every person has every app, as in a program without a team. Only the people whose apps are limited are named.
 */
export const openTo = ({ plans }: Gate) => async ({ db, user }: RunContext): Promise<ReadonlyMap<string, { readonly label: string; readonly people: ReadonlySet<string> }> | null> => {
  const { rows: limited } = await db.query<{ id: string }>("SELECT user_id AS id FROM team_people WHERE apps IS NOT NULL AND state <> 'off'");
  if (limited.length === 0) return null;
  const { objects } = await plans.facts(db);
  const open = new Map([...objects.values()].map(({ name, label }) => [name, { label, people: new Set<string>() }]));
  for (const { id } of limited) {
    const reaching = await plans.for(db, { ...user, id, rights: await rightsOf(db, id) } as UserContext);
    for (const [name, { people }] of open) if (reaching.opens(name)) people.add(id);
  }
  return open;
};
