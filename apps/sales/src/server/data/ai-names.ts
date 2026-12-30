import type { Design, DesignKind, JsonObject } from '@sales-suite/platform';
import type { AiNamesView, AiObjectNamesView } from '@sales-suite/platform/api';
import type { SalesCall } from '../http/route.js';
import type { ListViewBody } from '../lists/list-query.js';
import { hasApp, openTabs, type AppBody } from '../pages/apps.js';
import { mayBuild } from '../team/need.js';

/**
 * The names that an AI program needs to begin with, for a person who may not build too: such a person can't read the designs
 * themselves. Everything here is what the person's own pages show; what is closed to them is left out without a word.
 */

const named = ({ name, label }: Pick<Design, 'name' | 'label'>) => ({ name, label });

/** The reports or dashboards that are about something open to the person. */
async function shown({ core, ctx, user }: SalesCall, kind: 'report' | 'dashboard'): Promise<readonly Design[]> {
  if (!user.rights.all && !user.rights.program.reports) return [];
  const [designs, reaching] = await Promise.all([core.platform.designs.listActive(ctx, { kind }), core.gate.held(ctx)]);
  if (!reaching) return designs;
  return designs.filter(({ name }) => {
    const about = reaching.facts.about.get(`${kind} ${name.toLowerCase()}`) ?? [];
    return about.some((object) => reaching.may(object, 'see')) || (kind === 'dashboard' && about.length === 0);
  });
}

export async function aiNames(call: SalesCall): Promise<AiNamesView> {
  const { core, ctx, user, views } = call;
  const active = <B>(kind: DesignKind) => core.platform.designs.listActive<B>(ctx, { kind });
  const [apps, tabs, objects, designs, reports, dashboards] = await Promise.all([
    active<AppBody>('app'), active<JsonObject>('tab').then((all) => openTabs(call, all)), views.schemas.objects(), active<JsonObject>('object'), shown(call, 'report'), shown(call, 'dashboard'),
  ]);
  const tabNamed = new Map(tabs.map((tab) => [tab.name, tab]));
  // What the program keeps for its own work, such as the versions of a file, has no layout: nobody keeps records of it by hand.
  const withLayout = new Set(designs.filter(({ body }) => typeof body['layoutAssignment'] === 'string').map(({ name }) => name));
  return {
    builds: mayBuild(user),
    apps: apps.filter(({ name }) => hasApp(user, name)).map((app) => ({ ...named(app), tabs: (app.body.tabs ?? []).flatMap((name) => { const tab = tabNamed.get(name); return tab ? [named(tab)] : []; }) })),
    objects: objects.filter(({ name, custom }) => custom || withLayout.has(name) || name === 'Note').map(({ name, label, labelPlural }) => ({ name, label, several: labelPlural })),
    reports: reports.map(named), dashboards: dashboards.map(named),
  };
}

export async function aiObjectNames(call: SalesCall, object: string): Promise<AiObjectNamesView> {
  const { core, ctx, views } = call;
  const [lists, reports, facts] = await Promise.all([core.platform.designs.listActive<ListViewBody>(ctx, { kind: 'listView', object }), shown(call, 'report'), core.gate.plans.facts(ctx.db)]);
  return {
    lists: await Promise.all(lists.map(async (list) => {
      const columns = await Promise.all((list.body.columns ?? []).map(async (column) => ((await views.schemas.field(object, column)) ? [column] : [])));
      return { ...named(list), columns: columns.flat() };
    })),
    reports: reports.filter(({ name }) => facts.about.get(`report ${name.toLowerCase()}`)?.includes(object.toLowerCase())).map(named),
  };
}
