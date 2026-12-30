import type { Design, Json } from '@sales-suite/platform';
import type { AddressListsView, SessionView } from '@sales-suite/platform/api';
import { RECORD_RIGHTS } from '@sales-suite/platform/team-api';
import { GLOBAL_ACTIONS, layoutInUse } from '@sales-suite/platform/page-engine';
import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import { noticesOf, readNotices, remind } from '../core/notices.js';
import { CURRENCY_SETTING } from '../core/users.js';
import { isAnswer, keepSetting, ownSettings } from '../core/own-settings.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { appOfCall, hasApp, MAIN_APP, openTabs } from '../pages/apps.js';
import { activePath, appPage, homePage, recordPage } from '../pages/resolve.js';
import { openDescribe, openLayout } from '../records/names-open.js';
import { rememberRecord } from '../records/recent.js';
import { mayBuild } from '../team/need.js';
import { mayAnywhere } from '../team/rights.js';
import { IDLE_RANGE, IDLE_SETTING, idleMinutesOf, keepTeamSetting, TEAM_CURRENCY, type Team } from '../team/state.js';

/** One person may do everything. The names stay for the pages that ask for them. */
const CAN: SessionView['can'] = { sales: true, builder: true, importExport: true };
const PERMISSIONS: readonly string[] = ['sales.use', 'app-builder.use', 'import-export', 'users.manage'];

async function actionNames({ core, ctx }: SalesCall): Promise<Readonly<Record<string, string>>> {
  const named = GLOBAL_ACTIONS.filter((a) => a.design !== null);
  const found = await Promise.all(named.map((a) => core.platform.designs.getActive(ctx, { kind: 'quickAction', name: a.design! })));
  return Object.fromEntries(named.map((a, i) => [a.name, found[i]?.label || a.label]));
}

/** In a team the currency and the time after which a person is signed out are one choice for everybody, made by an admin. */
const FOR_EVERYBODY: ReadonlySet<string> = new Set([CURRENCY_SETTING, IDLE_SETTING]);

function withTeamSettings(own: Readonly<Record<string, Json>>, team: Team): Readonly<Record<string, Json>> {
  if (team.mode === 'solo') return own;
  const { [CURRENCY_SETTING]: _mine, ...rest } = own;
  const currency = team.settings[TEAM_CURRENCY];
  return { ...rest, ...(currency !== undefined && { [CURRENCY_SETTING]: currency }), [IDLE_SETTING]: idleMinutesOf(team) };
}

/** An object that somebody made here. All others are the same in every copy of the program. */
const OWN_OBJECT = /__c$/;

/**
 * What the screens draw from, for one of several people: the key to the team's pages for an admin, `reports`,
 * `transfer`, and for each object a line for every right the person has, such as `Lead.create`. An object they open
 * but have no right on gets `Lead.none`, because an object without any line is drawn with all its buttons. An object that
 * was made here and that the person doesn't see gets no line: its name alone says something, and no page draws anything for it.
 */
async function permissionsOf({ core, ctx, user }: SalesCall, can: SessionView['can']): Promise<string[]> {
  const { rights } = user;
  const facts = await core.gate.plans.facts(ctx.db);
  const reaching = await core.gate.plans.for(ctx.db, user);
  const lines = [...(can.sales ? ['sales.use'] : []), ...(can.builder ? ['app-builder.use'] : []), ...(can.importExport ? ['import-export'] : []), ...(rights.all ? ['users.manage'] : [])];
  for (const right of ['reports', 'transfer'] as const) if (rights.program[right]) lines.push(right);
  for (const { name } of facts.objects.values()) {
    if (!reaching.opens(name)) continue;
    const has = RECORD_RIGHTS.filter((right) => reaching.may(name, right));
    if (has.length > 0) lines.push(...has.map((right) => `${name}.${right}`));
    else if (!OWN_OBJECT.test(name)) lines.push(`${name}.none`);
  }
  return lines;
}

async function session(call: SalesCall): Promise<SessionView> {
  const { core, ctx, user, views } = call;
  const [{ app, apps }, everyTab, objects, generation, settings, names] = await Promise.all([
    appOfCall(call), core.platform.designs.listActive(ctx, { kind: 'tab' }), views.schemas.objects(), core.generation(), ownSettings(ctx), actionNames(call),
  ]);
  const solo = user.role === 'owner';
  const can: SessionView['can'] = solo ? CAN : { sales: hasApp(user, MAIN_APP), builder: mayBuild(user), importExport: mayAnywhere(user.rights, 'import') || mayAnywhere(user.rights, 'export') };
  const tabs = solo ? everyTab : await openTabs(call, everyTab);
  const order = new Map((app.body.tabs ?? []).map((name, i) => [name, i]));
  const place = (tab: Pick<Design, 'name'>): number => order.get(tab.name) ?? order.size;
  const text = (field: string): string => String(user.values[field] ?? '').trim();
  const name = [text('FirstName'), text('LastName')].filter(Boolean).join(' ') || 'Owner';
  return {
    user: { id: user.id, name, firstName: text('FirstName') || name, email: text('Email'), role: user.role, timeZone: user.timeZone, values: user.values, permissions: solo ? PERMISSIONS : await permissionsOf(call, can) },
    can, app: app as Design<unknown> as Design, apps, tabs: [...tabs].sort((a, b) => place(a) - place(b)), objects, labels: { ...core.labels }, actionNames: names, generation, settings: withTeamSettings(settings, call.team),
  };
}

interface ValueSet { readonly customValue?: readonly { readonly fullName: string; readonly label: string; readonly country?: string | null; readonly isActive?: boolean }[] }

async function addressLists({ core, ctx }: SalesCall): Promise<AddressListsView> {
  const valuesOf = async (name: string) => {
    const set = await core.platform.designs.getActive<ValueSet>(ctx, { kind: 'globalValueSet', name });
    return (set?.body.customValue ?? []).filter((v) => v.isActive !== false);
  };
  const [countries, states] = await Promise.all([valuesOf('Countries'), valuesOf('States')]);
  const nameOf = new Map(countries.map((c) => [c.fullName, c.label]));
  return { countries: countries.map((c) => c.label), states: states.flatMap((s) => { const country = nameOf.get(s.country ?? ''); return country ? [{ name: s.label, country }] : []; }) };
}

export const sessionRoutes = routesFor('page', [
  { method: 'GET', path: '/session', need: 'in', run: session },
  {
    method: 'PUT', path: '/settings', need: 'in',
    run: async ({ core, ctx, body, team, user }) => {
      const key = body.text('key', { max: 300 });
      const value = (body.raw('value') ?? null) as Json;
      if (isAnswer(key)) throw new BadInput('This is written by the program itself.');
      if (team.mode !== 'solo' && FOR_EVERYBODY.has(key)) {
        if (!user.rights.all) throw new Refusal(403, 'Only an admin changes this for the team.');
        if (key === IDLE_SETTING && value !== null && !(typeof value === 'number' && Number.isInteger(value) && value >= IDLE_RANGE.min && value <= IDLE_RANGE.max)) {
          throw new BadInput('Choose a time between 15 minutes and 12 hours, in minutes.');
        }
        await keepTeamSetting(ctx.db, key, value);
      } else {
        await keepSetting(ctx, key, value);
      }
      if (key === CURRENCY_SETTING) await core.users.readCurrency(ctx.db, ctx.user);
      return { ok: true };
    },
  },
  { method: 'GET', path: '/notices', need: 'in', run: async ({ ctx }) => { await remind(ctx); return noticesOf(ctx); } },
  {
    method: 'POST', path: '/notices/read', need: 'in',
    run: async ({ ctx, body }) => {
      await readNotices(ctx, String(body.int('upTo', { min: 1, max: Number.MAX_SAFE_INTEGER })));
      return noticesOf(ctx);
    },
  },
  {
    method: 'GET', path: '/objects/:object/describe', need: 'object:see',
    run: async (call) => {
      const object = call.params.name('object');
      if (!(await call.views.schemas.has(object))) throw notFound('This object');
      return openDescribe(call, object);
    },
  },
  {
    method: 'GET', path: '/objects/:object/layout', need: 'object:see',
    run: async (call) => {
      const { core, ctx, views, params } = call;
      const object = params.name('object');
      if (!(await views.schemas.has(object))) throw notFound('This object');
      const [layout, path] = await Promise.all([layoutInUse(core.platform.designs, ctx, object), activePath(call, object)]);
      return { layout: layout && { ...layout, body: await openLayout(call, object, layout.body) }, path };
    },
  },
  { method: 'GET', path: '/address-lists', need: 'in', run: addressLists },
  { method: 'GET', path: '/pages/home', need: 'in', run: homePage },
  { method: 'GET', path: '/pages/app/:pageName', need: 'in', run: (call) => appPage(call, call.params.designName('pageName')) },
  {
    method: 'GET', path: '/pages/record/:object/:id', need: 'object:see',
    run: async (call) => {
      const [object, id] = [call.params.name('object'), call.params.id('id')];
      const page = await recordPage(call, object, id);
      if (call.query.has('preview')) return page;
      await rememberRecord(call.ctx, object, id);
      return page;
    },
  },
]);
