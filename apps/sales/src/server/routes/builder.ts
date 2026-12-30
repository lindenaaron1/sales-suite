import { builderRoutes } from '@sales-suite/app-builder';
import type { DesignKind, DesignRef } from '@sales-suite/platform';
import type { ProgramStep } from '@sales-suite/platform/automation';
import { programText, settingPage } from '@sales-suite/platform/page-engine';
import type { Core } from '../core/core.js';
import { healthOf } from '../core/health.js';
import { moveTabs } from '../core/own-settings.js';
import { EXPORT_SETTING } from '../data/export-schedule.js';
import { tryOut } from '../data/try-out.js';
import { routesFor, type SalesCall, type SalesRoute } from '../http/route.js';
import { MAIN_APP } from '../pages/apps.js';
import { openTo } from '../team/open-to.js';
import type { Facts } from '../team/rows.js';
import { namesOf } from './records.js';
import { logged } from './team-rights.js';

const is = (ref: DesignRef, kind: DesignKind, name: string): boolean => ref.kind === kind && ref.name.toLowerCase() === name.toLowerCase();

const STAYS = 'so it can be changed but not deleted, switched off or given another API name.';
/** Designs that the program finds by their name. */
function mustStay(ref: DesignRef): string | null {
  if (is(ref, 'app', MAIN_APP)) return `Sales opens in this app, ${STAYS}`;
  if (ref.kind === 'setting' && settingPage(ref.name)) return `The program reads this setting, ${STAYS}`;
  return ref.kind === 'text' && programText(ref.name) ? `The program shows this text, ${STAYS}` : null;
}

/** Every setting that something here reads by its name. */
export const readsSetting = (name: string): { readonly object: string | null } | null => settingPage(name) ?? (name === EXPORT_SETTING ? { object: null } : null);

/** What the program itself does around a save. The App Builder lists it below the automations. */
const PROGRAM_STEPS: readonly ProgramStep[] = [
  { id: 'campaign-members', label: 'Campaign members', objects: ['CampaignMember'], events: ['Create', 'Update'], moment: 'before', lines: ['Refuses a lead or contact that is a member already, and fills in the date when the member responds.'] },
  { id: 'notes', label: 'Notes', objects: ['Note'], events: ['Create', 'Update'], moment: 'after', lines: ['Keeps a version of the note.'] },
];

/** What a change of designs opened to more people than the sharing settings tell, in words for the team's log. */
function opened(before: Facts['objects'], after: Facts['objects']): string[] {
  return [...after.values()].flatMap((now) => {
    if (before.get(now.name.toLowerCase())?.kind === now.kind) return [];
    if (now.kind === 'open') return [`${now.label}: its records have no owners, so everybody whose role sees them sees and changes all of them`];
    return now.kind === 'follows' ? [`${now.label}: its records go by the records they hang on, so whoever sees one of those sees them`] : [];
  });
}

/** A route that changes designs, with a line in the team's log for what it opened. Where one person works alone it runs as it is. */
function told(core: Core, run: (call: SalesCall) => Promise<unknown>): (call: SalesCall) => Promise<unknown> {
  return async (call) => {
    if (call.user.role === 'owner') return run(call);
    const before = (await core.gate.plans.facts(call.ctx.db)).objects;
    const answer = await run(call);
    for (const line of opened(before, (await core.gate.plans.facts(call.ctx.db)).objects)) await logged(call, 'sharing-changed', line);
    return answer;
  };
}

export function builderRoutesOf(core: Core): readonly SalesRoute[] {
  const routes = builderRoutes({
    platform: core.platform, automation: core.automation, openTo: openTo(core.gate), names: (ctx, ids) => namesOf({ core, ctx: ctx as SalesCall['ctx'] }, ids), health: (ctx) => healthOf(core, ctx),
    tryOut: tryOut(core), appRenamed: moveTabs, programSteps: PROGRAM_STEPS, mustStay, readsSetting,
  });
  // Everything of the App Builder is for people who may change designs. A route of it that lies elsewhere must be decided first.
  for (const { method, path } of routes) if (!path.startsWith('/builder/')) throw new Error(`${method} ${path} belongs to the App Builder but lies outside /builder: nobody has decided who may call it.`);
  // Trying an automation out reads and saves with the reach of whoever tries it, as the automation does when it is started from a page.
  const held = routes.map((route) => (route.path === '/builder/flows/debug' ? { ...route, run: async (call: Parameters<typeof route.run>[0]) => route.run({ ...call, ctx: await core.gate.asPerson(call.ctx) }) } : route));
  const heard = (route: SalesRoute): SalesRoute => (route.method === 'GET' ? route : { ...route, run: told(core, route.run) });
  return routesFor('builder', held.map((route) => ({ ...route, need: 'builder' as const })) as Parameters<typeof routesFor>[1]).map(heard);
}
