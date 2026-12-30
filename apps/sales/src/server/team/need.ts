import { notFound, Refusal } from '@sales-suite/app-builder';
import type { RecordRight } from '@sales-suite/platform/team-api';
import type { SalesCall, SalesRoute } from '../http/route.js';
import type { SalesUser } from '../core/users.js';
import { mayAnywhere, rightsOn } from './rights.js';
import { BUILDER_APP } from './rows.js';

/**
 * What a route asks of whoever calls it. Every route says one, or it does not compile.
 * - `in`: anybody who works here. The route itself gives only what is in the person's reach.
 * - `admin`: every right.
 * - `builder`: the right to change designs, and the App Builder among the person's apps.
 * - `reports`: the right to look at reports and dashboards.
 * - `import`, `export`: that right on at least one object; the route asks again for the object it works on.
 * - `object:<right>`: that right on the object named by `:object` in the path. Without `see`, the object is not there.
 */
export type Need = 'in' | 'admin' | 'builder' | 'reports' | 'import' | 'export' | `object:${RecordRight}`;

const WORDS: Readonly<Record<Exclude<Need, 'in' | `object:${RecordRight}`>, string>> = {
  admin: 'Only an admin can do this.',
  builder: 'Only somebody who may use the App Builder can do this. An admin of the team can, and can give you that right.',
  reports: "Your role doesn't include reports and dashboards.",
  import: "Your role doesn't include importing.",
  export: "Your role doesn't include exporting.",
};

/** Whether somebody may use the App Builder: the right, and the app. */
export function mayBuild(user: SalesUser): boolean {
  const rights = rightsOn(user);
  return rights.all || (rights.program.builder && (rights.apps === null || rights.apps.includes(BUILDER_APP)));
}

/**
 * Whether this person may call this route at all. Which records, and for `object:` which object, is asked when the
 * route runs (`held` below), because that takes the path and the database.
 */
export function mayUse(route: Pick<SalesRoute, 'need'>, user: SalesUser): boolean {
  const rights = rightsOn(user);
  if (rights.all) return true;
  // Somebody who is switched off, or whom nobody knows, has no role.
  if (rights.role === '') return false;
  switch (route.need) {
    case 'in': return true;
    case 'admin': return false;
    case 'builder': return mayBuild(user);
    case 'reports': return rights.program.reports;
    case 'import': return mayAnywhere(rights, 'import');
    case 'export': return mayAnywhere(rights, 'export');
    default: return true;
  }
}

/** The refusal for a route that the person may not use. */
export function refusalOf(route: Pick<SalesRoute, 'need'>): Refusal {
  const { need } = route;
  return new Refusal(403, need === 'in' || need.startsWith('object:') ? "You can't do this any more. Ask an admin of your team." : WORDS[need as keyof typeof WORDS]);
}

/** Asks what the route needs before it runs. An object that is closed to the person is answered like one that is not there. */
export function held(route: SalesRoute): SalesRoute {
  const { need } = route;
  const right = need.startsWith('object:') ? need.slice('object:'.length) as RecordRight : null;
  if (right !== null && !route.path.includes(':object')) throw new Error(`${route.method} ${route.path} asks for a right on an object, but its path names none.`);
  return {
    ...route,
    async run(call: SalesCall): Promise<unknown> {
      if (!mayUse(route, call.user)) throw refusalOf(route);
      // Also reads the designs again when one changed, for what can't wait for that itself (a report).
      const reaching = await call.core.gate.held(call.ctx);
      if (right !== null) {
        const object = call.params.name('object');
        if (reaching && !reaching.may(object, 'see')) throw notFound('This object');
        if (reaching && !reaching.may(object, right)) throw new Refusal(403, "Your role doesn't allow this for records of this kind.");
      }
      return route.run(call);
    },
  };
}

const NEEDS: ReadonlySet<string> = new Set<Need>(['in', 'admin', 'builder', 'reports', 'import', 'export', 'object:see', 'object:create', 'object:edit', 'object:delete', 'object:import', 'object:export']);

/** At the start: a route that came without its word (from code that the compiler did not see) stops the program. */
export function allHeld(routes: readonly SalesRoute[]): SalesRoute[] {
  return routes.map((route) => {
    if (!NEEDS.has((route as { readonly need?: unknown }).need as string)) throw new Error(`${route.method} ${route.path} does not say what it needs of the person who calls it.`);
    return held(route);
  });
}

/** What is there for everybody is made, changed and deleted by people who may use the App Builder. Everybody keeps their own. */
export function forEverybody(user: SalesUser, what: string): void {
  if (!mayBuild(user)) throw new Refusal(403, `Only somebody who may use the App Builder can make, change or delete ${what} that is there for everybody.`);
}
