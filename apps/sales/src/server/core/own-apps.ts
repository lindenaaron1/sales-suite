import type { Json, Platform, RunContext } from '@sales-suite/platform';
import type { AppBody } from '../pages/apps.js';

/** An app the person made in the App Builder. */
export interface OwnApp {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly body: AppBody;
}

/** The name of a drawing, such as `utility:package`. Null: the page shows the first letters of the label. */
export const iconOf = ({ icon }: Pick<AppBody, 'icon'>): string | null => (typeof icon === 'string' && /^[a-z]+:[a-z0-9_]{1,60}$/.test(icon) ? icon : null);
export const colorOf = ({ color }: Pick<AppBody, 'color'>): string | null => (typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color) ? color : null);

/** Every activated app that did not come with the program, in the order of their labels. */
export async function ownApps({ designs }: Pick<Platform, 'designs'>, ctx: RunContext): Promise<readonly OwnApp[]> {
  const active = await designs.listActive<Record<string, Json>>(ctx, { kind: 'app' });
  if (active.length === 0) return [];
  const { rows } = await ctx.db.query<{ id: string }>("SELECT DISTINCT design_id AS id FROM crm_design_events WHERE kind = 'app' AND action = 'created' AND source = 'migration'");
  const ofProgram = new Set(rows.map((r) => r.id));
  return active.filter((a) => !ofProgram.has(a.id)).map(({ id, name, label, body }) => ({ id, name, label, body: body as AppBody })).sort((a, b) => a.label.localeCompare(b.label));
}
