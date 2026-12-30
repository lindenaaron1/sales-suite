import type { Design, DesignRef, JsonObject, RunContext } from '@sales-suite/platform';
import { inTransaction } from '@sales-suite/platform/db';
import type { DeletedDesign } from '@sales-suite/platform/design-store';
import { bringBack, deletedTogether } from './app-parts.js';
import type { BuilderDeps } from './deps.js';

/** The Builder makes the tab of an app page when the page is activated, so the tab also goes and comes back with it. */
async function tabsOf({ platform: { designs } }: BuilderDeps, ctx: RunContext, page: string): Promise<readonly DesignRef[]> {
  const tabs = await designs.list(ctx, { kind: 'tab' });
  return tabs.filter((t) => String((t.body as JsonObject)['page'] ?? '').toLowerCase() === page.toLowerCase()).map(({ kind, name }) => ({ kind, name }));
}

/** The page leaves the navigation of every app. */
export function deactivatePage(deps: BuilderDeps, ctx: RunContext, page: Design): Promise<Design> {
  const { designs } = deps.platform;
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    const off = await designs.deactivate(tx, { kind: 'page', name: page.name });
    for (const tab of await tabsOf(deps, tx, page.name)) {
      for (const { kind, name } of await designs.whereUsed(tx, tab)) {
        const app = kind === 'app' ? await designs.get<JsonObject>(tx, { kind, name }) : null;
        if (!app) continue;
        const tabs = ((app.body['tabs'] ?? []) as readonly string[]).filter((t) => t.toLowerCase() !== tab.name.toLowerCase());
        await designs.save(tx, { kind: 'app', name: app.name, label: app.label, body: { ...app.body, tabs }, baseVersion: app.version, summary: `The page "${page.label}" was deactivated` });
      }
      await designs.remove(tx, tab);
    }
    return off;
  });
}

/** A tab that an app still shows refuses, and names the app. */
export function removePage(deps: BuilderDeps, ctx: RunContext, page: Design): Promise<DeletedDesign> {
  const { designs } = deps.platform;
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    for (const tab of await tabsOf(deps, tx, page.name)) await designs.remove(tx, tab);
    return designs.remove(tx, { kind: 'page', name: page.name });
  });
}

export function undeletePage({ platform: { designs } }: BuilderDeps, ctx: RunContext, id: string): Promise<Design> {
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    const withIt = await deletedTogether(designs, tx, id);
    const back = await designs.undelete(tx, id);
    for (const d of withIt) if (d.kind === 'tab') await bringBack(designs, tx, d.id);
    return back;
  });
}
