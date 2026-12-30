import type { Design, JsonObject, PageBody } from '@sales-suite/platform';
import type { ResolvedPage } from '@sales-suite/platform/api';
import {
  allItems, assignedPage, defaultHomePage, defaultRecordPages, emptyHomePage, fieldsOnPage, HOME_TARGET, layoutInUse, readPage, ruleFields, textOf, valuesOf, withUsualButtons,
  type PageAssignmentBody, type PathBody,
} from '@sales-suite/platform/page-engine';
import { notFound, Refusal } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { openCompactLayout, openLayout } from '../records/names-open.js';
import { mayBuild } from '../team/need.js';
import { actionViews } from './actions.js';
import { appNamed, hasApp, type AppBody } from './apps.js';
import { compactLayoutOf, relatedLists } from './related.js';

const bare = (page: Design<PageBody>): ResolvedPage => ({ page, layout: null, compactLayout: null, path: null, actions: [], relatedLists: [], record: null });

/** A page of the program itself: it is in no list of designs until somebody makes one of their own from it. */
function builtIn(name: string, label: string, body: PageBody): Design<PageBody> {
  return { kind: 'page', id: `built-in:${name}`, name, label, body, version: 1, activeVersion: 1, locked: false, lockReason: null, ownerId: null, updatedAt: '', updatedBy: '' };
}

/** The app a page is opened in. One that is off for the person counts like one that is not there. */
const appOpen = (call: SalesCall): string | null => (hasApp(call.user, appNamed(call)) ? appNamed(call) : null);

async function pageFor(call: SalesCall, target: string): Promise<Design<PageBody> | null> {
  const { core, ctx, query, user } = call;
  const { designs } = core.platform;
  const preview = query.has('preview') ? query.designName('preview') : null;
  if (preview) return savedVersion(call, preview);
  const assignments = await designs.listActive<PageAssignmentBody>(ctx, { kind: 'pageAssignment' });
  const name = assignedPage(assignments.map((a) => a.body), { target, app: appOpen(call) ?? '', role: user.role });
  return name ? designs.getActive<PageBody>(ctx, { kind: 'page', name }) : null;
}

async function savedVersion({ core, ctx, query, user }: SalesCall, name: string): Promise<Design<PageBody>> {
  if (!mayBuild(user)) throw new Refusal(403, 'Only somebody who may use the App Builder can look at a page that is not in use.');
  const ref = { kind: 'page', name } as const;
  const page = await core.platform.designs.get<PageBody>(ctx, ref);
  if (!page) throw notFound('This page');
  const number = query.int('version', { min: 1, fallback: page.version });
  const version = number === page.version ? page : await core.platform.designs.version<PageBody>(ctx, ref, number);
  if (!version) throw notFound('This version of the page');
  return { ...page, label: version.label, body: version.body, version: number };
}

/** The usual home page shows opportunities, events and tasks. A new app says itself that it wants none of them. */
async function startsEmpty(call: SalesCall): Promise<boolean> {
  const name = appOpen(call);
  const app = name === null ? null : await call.core.platform.designs.getActive<AppBody>(call.ctx, { kind: 'app', name });
  return app?.body.emptyHome === true;
}

export async function homePage(call: SalesCall): Promise<ResolvedPage> {
  const page = (await pageFor(call, HOME_TARGET)) ?? builtIn('Standard_Home_Page', 'Standard Home Page', await startsEmpty(call) ? emptyHomePage() : defaultHomePage());
  return { ...bare(page), actions: await actionViews(call, namedActions(readPage(page.body))) };
}

export async function appPage(call: SalesCall, name: string): Promise<ResolvedPage> {
  const page = call.query.has('preview')
    ? await pageFor(call, name)
    : await call.core.platform.designs.getActive<PageBody>(call.ctx, { kind: 'page', name });
  if (!page) throw notFound('This page');
  return { ...bare(page), actions: await actionViews(call, namedActions(readPage(page.body))) };
}

const design = <B>(d: Design<B> | null): Design | null => d as Design<unknown> as Design<JsonObject> | null;

export async function activePath({ core, ctx }: Pick<SalesCall, 'core' | 'ctx'>, object: string): Promise<Design | null> {
  const paths = await core.platform.designs.listActive<PathBody>(ctx, { kind: 'path', object });
  return design(paths.find((p) => p.body.active !== false) ?? null);
}

export async function recordPage(call: SalesCall, object: string, id: string): Promise<ResolvedPage> {
  const { core, ctx, views } = call;
  const { designs } = core.platform;
  if (!(await views.schemas.has(object))) throw notFound('This page');
  const def = await views.schemas.forPerson(object);
  const [first] = defaultRecordPages(def);
  const page = (await pageFor(call, object)) ?? builtIn(first!.name, first!.label, first!.body);
  const body = readPage(page.body);
  const [saved, compactLayout, path] = await Promise.all([layoutInUse(designs, ctx, object), compactLayoutOf(call, object), activePath(call, object)]);
  const layout = saved ? { ...saved, body: withUsualButtons(def, saved.body) } : null;
  const record = await views.get(object, id, [...def.fields.map((f) => f.name), ...pathsThroughLookups(body, compactLayout?.body.fields ?? [])]);
  const onLayout = (layout?.body.platformActionList?.platformActionListItems ?? []).map((a) => a.actionName);
  return {
    page, path, record, layout: design(layout && { ...layout, body: await openLayout(call, object, layout.body) }),
    compactLayout: design(compactLayout && { ...compactLayout, body: await openCompactLayout(call, object, compactLayout.body) }),
    actions: await actionViews(call, [...namedActions(body), ...onLayout], record.values), relatedLists: await relatedLists(call, def, layout?.body ?? null, record.values),
  };
}

/** Buttons that a component on the page names itself, in its order: a list of them, or the one of an Action Button. */
const namedActions = (page: PageBody): readonly string[] =>
  allItems(page).flatMap(({ component }) => (component ? [...valuesOf(component, 'actionNames'), textOf(component, 'actionName')].filter((name) => name !== '') : []));

/** Fields of other records that the page shows or that decide what it shows: `Account.Industry`. */
function pathsThroughLookups(page: PageBody, compact: readonly string[]): readonly string[] {
  const rules = allItems(page).flatMap(({ component, field }) => {
    const inLists = component?.componentInstanceProperties.flatMap((p) => p.valueList?.valueListItems.flatMap((v) => ruleFields(v.visibilityRule)) ?? []) ?? [];
    return [...ruleFields((component ?? field)?.visibilityRule), ...inLists];
  });
  return [...new Set([...rules, ...fieldsOnPage(page), ...compact])].filter((p) => p.includes('.'));
}
