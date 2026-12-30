import { HOME_TARGET, type Design, type JsonObject, type PageAssignmentBody, type PageBody } from '../engine';
import type { BuilderApi } from '../api/client';
import { apiNameFrom, apiNameProblem } from '../designs/names';
import type { Guard } from '../designs/needs';
import { HEX } from '../../shell/app-look';
import { missingSettings, readUtilityBar, writeUtilityBar, type AppBody, type UtilityBar, type UtilityItem } from './body';

/** Everything the app's settings change, until Save. */
export interface AppDraft {
  readonly name: string;
  readonly label: string;
  readonly body: AppBody;
  readonly utility: UtilityBar;
  /** Object (or `standard-home`) to the page that opens in this app; without an entry the usual page opens. */
  readonly pages: Readonly<Record<string, string>>;
}
export interface AppSources {
  readonly app: Design<AppBody>;
  readonly utility: Design | null;
  readonly assignments: readonly Design<PageAssignmentBody>[];
  readonly allPages: readonly Design<PageBody>[];
  readonly tabs: readonly Design[];
}

export async function loadApp(api: BuilderApi, name: string): Promise<AppSources> {
  const [app, assignments, allPages, tabs] = await Promise.all([api.design<AppBody>({ kind: 'app', name }), api.designs<PageAssignmentBody>('pageAssignment'), api.designs<PageBody>('page'), api.designs('tab')]);
  const utility = allPages.find((p) => p.name === app.body.utilityBar) as unknown as Design | undefined;
  return { app, utility: utility ?? null, assignments, allPages, tabs };
}

export const startDraft = ({ app, utility, assignments }: AppSources): AppDraft => ({
  name: app.name, label: app.label, body: app.body, utility: readUtilityBar(utility?.body),
  pages: Object.fromEntries(assignments.filter(({ body: a }) => a.app === app.name).map(({ body: a }) => [a.pageOrSobjectType, a.page])),
});

export const SIZES = { min: 100, max: 1200 } as const;
const complete = (item: UtilityItem): boolean => item.label.trim() !== '' && [item.width, item.height].every((n) => n >= SIZES.min && n <= SIZES.max) && missingSettings(item).length === 0;

/** The panel that holds the first thing that can't be saved, and the utility item it is in; null when everything can. */
export function firstProblem(draft: AppDraft): { readonly panel: 'details' | 'utility'; readonly item?: string } | null {
  const color = draft.body.brand?.headerColor;
  if (!draft.label.trim() || apiNameProblem(draft.name) || [color, draft.body.color].some((c) => c && !HEX.test(c))) return { panel: 'details' };
  const item = draft.utility.items.find((i) => !complete(i));
  return item ? { panel: 'utility', item: item.identifier } : null;
}

export const sameDraft = (a: AppDraft, b: AppDraft): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What a page has to be to open for an object, or on the Home tab. */
export const pagesFor = (target: string, pages: readonly Design<PageBody>[]): readonly Design<PageBody>[] =>
  pages.filter((p) => (target === HOME_TARGET ? p.body.type === 'HomePage' : p.body.type === 'RecordPage' && p.body.sobjectType === target));

/** Saves in the order in which the parts need each other: the utility bar, the app, then the pages. A page the person says no to stays as it was. */
export async function saveApp(api: BuilderApi, { app, utility, allPages }: AppSources, before: AppDraft, now: AppDraft, guard: Guard): Promise<string> {
  // Another name is a new version.
  const { version } = now.name === app.name ? app : await api.rename(app, { name: now.name });
  let bar = now.body.utilityBar ?? null;
  if (JSON.stringify(before.utility) !== JSON.stringify(now.utility)) {
    const label = utility?.label ?? `${now.label} Utility Bar`;
    const name = utility?.name ?? apiNameFrom(`${now.name} UtilityBar`);
    const { design } = await (utility ? api.save({ kind: 'page', name, label, body: writeUtilityBar(label, now.utility), baseVersion: utility.version, summary: 'Utility items changed' })
      : api.create({ kind: 'page', name, label, body: writeUtilityBar(label, now.utility), baseVersion: null, summary: 'Created' }));
    // A page is live only once it is activated, and nobody activates a utility bar by hand.
    if (design.activeVersion !== design.version) await api.activate(design, { version: design.version });
    bar = name;
  }
  const body: AppBody = { ...now.body, label: now.label, utilityBar: bar };
  if (now.label !== app.label || JSON.stringify(body) !== JSON.stringify(app.body)) await api.save({ kind: 'app', name: now.name, label: now.label, body: body as unknown as JsonObject, baseVersion: version, summary: '' });
  for (const target of new Set([...Object.keys(before.pages), ...Object.keys(now.pages)])) {
    const [old, next] = [before.pages[target], now.pages[target]];
    if (old === next) continue;
    const page = allPages.find((p) => p.name === (next ?? old));
    if (page) await guard((confirmed) => api.activate(page, { version: page.version, assignment: [{ app: now.name, role: null, ...(next ? {} : { remove: true }) }], ...confirmed }));
  }
  return now.name;
}
