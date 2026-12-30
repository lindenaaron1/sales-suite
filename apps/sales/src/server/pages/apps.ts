import type { Design } from '@sales-suite/platform';
import type { SessionView } from '@sales-suite/platform/api';
import { notFound, Refusal } from '@sales-suite/app-builder';
import { colorOf, iconOf, ownApps } from '../core/own-apps.js';
import type { SalesCall } from '../http/route.js';
import type { SalesUser } from '../core/users.js';
import { mayBuild } from '../team/need.js';
import { BUILDER_APP } from '../team/rows.js';

export interface AppBody {
  readonly tabs?: readonly string[];
  /** The name of a drawing, such as `utility:package`. */
  readonly icon?: string | null;
  /** `#RRGGBB` */
  readonly color?: string | null;
  readonly description?: string | null;
  /** The home page is blank until one is made for the app. */
  readonly emptyHome?: boolean;
}

/** Every page of Sales belongs to this app unless the address says otherwise with `?app=`. */
export const MAIN_APP = 'Sales';
export const appNamed = ({ query }: SalesCall): string => query.name('app', MAIN_APP);

/** Whether an app is on for this person, by its API name. The App Builder also takes the right to change designs. */
export function hasApp(user: SalesUser, name: string): boolean {
  const { rights } = user;
  if (rights.all) return true;
  return (rights.apps === null || rights.apps.includes(name)) && (name !== BUILDER_APP || mayBuild(user));
}

/** The tabs of objects that the person can open, and those that are about no object. A tab names its object itself, or shows a page that is about some. */
export async function openTabs<T extends Pick<Design, 'name' | 'body'>>({ core, ctx }: SalesCall, tabs: readonly T[]): Promise<readonly T[]> {
  const reaching = await core.gate.held(ctx);
  if (!reaching) return tabs;
  return tabs.filter((tab) => {
    const { object } = tab.body as { readonly object?: unknown };
    const about = typeof object === 'string' && object !== '' ? [object] : reaching.facts.about.get(`tab ${tab.name.toLowerCase()}`) ?? [];
    return about.length === 0 || about.some((object) => reaching.may(object, 'see'));
  });
}

/**
 * The app that was asked for, and every activated app for the strip and the App Launcher: for one of several people,
 * only the apps that are on for them. An app that is not is answered like one that is not there. Without `?app=`,
 * somebody who has no Sales gets the first app they have.
 */
export async function appOfCall(call: SalesCall): Promise<{ readonly app: Design<AppBody>; readonly apps: SessionView['apps'] }> {
  const { core, ctx, user, query } = call;
  const [every, own] = await Promise.all([core.platform.designs.listActive<AppBody>(ctx, { kind: 'app' }), ownApps(core.platform, ctx)]);
  const all = every.filter((a) => hasApp(user, a.name));
  const app = all.find((a) => a.name === appNamed(call)) ?? (query.has('app') ? undefined : all[0]);
  if (all.length === 0) throw new Refusal(403, 'No app is open to you yet. Ask an admin of your team.');
  if (!app) throw notFound('This app');
  return { app, apps: all.map(({ id, name, label, body }) => ({ name, label, icon: iconOf(body), color: colorOf(body), ...(own.some((o) => o.id === id) && { own: true }) })) };
}
