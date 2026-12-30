import type { Kind } from './formats/index.js';
import { PlainError, seg, type JsonObject, type Program } from './program.js';

export interface DesignView {
  readonly kind: Kind;
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
  readonly version: number;
  readonly activeVersion: number | null;
  readonly locked: boolean;
  readonly lockReason: string | null;
  readonly updatedBy: string;
  /** Where a click in it leads out of the program and what goes along, as a sentence. */
  readonly takesOut?: string | null;
}

export interface Named { readonly name: string; readonly label: string }
/** What a person's own pages show them by name. In a team only people who may build can read the designs themselves. */
export interface Names {
  readonly builds: boolean;
  readonly apps: readonly (Named & { readonly tabs: readonly Named[] })[];
  readonly objects: readonly (Named & { readonly several: string })[];
  readonly reports: readonly Named[];
  readonly dashboards: readonly Named[];
}
export interface ObjectNames {
  readonly lists: readonly (Named & { readonly columns: readonly string[] })[];
  readonly reports: readonly Named[];
}
export const namesAbout = (program: Program, object: string): Promise<ObjectNames> => program.call('GET', `/ai/names/${seg(object)}`);

/** Asks the App Builder. For a person who may not build it goes by the names that they see. */
export async function eitherWay<T>(program: Program, builder: () => Promise<T>, others: (names: Names) => T | Promise<T>): Promise<T> {
  try {
    return await builder();
  } catch (error) {
    if (!(error instanceof PlainError && error.status === 403)) throw error;
    const names = await program.call<Names>('GET', '/ai/names').catch(() => null);
    // Something else was refused: the connection is switched off, or the design is not for an AI program.
    if (!names || names.builds) throw error;
    return others(names);
  }
}

export const listDesigns = (program: Program, kind: Kind): Promise<readonly DesignView[]> => program.call('GET', `/builder/designs?kind=${kind}`);
const plain = (name: string): string => name.replace(/[^a-z0-9]/gi, '').toLowerCase();

const noneCalled = (what: string, name: string, there: readonly Named[], where: string): PlainError => {
  const meant = there.find((d) => plain(d.name) === plain(name)) ?? there.find((d) => plain(d.label) === plain(name));
  return new PlainError(`There is no ${what} with the API name "${name}".${meant ? ` Did you mean ${meant.name}?` : ''} ${where} shows the ones that are there.`, 404);
};

/** What to say when a design is asked for by a name that nothing has: often its label was given, or a name was guessed. */
export async function notThere(program: Program, kind: Kind, name: string): Promise<PlainError> {
  const byBuilder = (there: readonly Named[]): PlainError => noneCalled(kind, name, there, `list_designs with the kind ${kind}`);
  return eitherWay(program, async () => byBuilder(await listDesigns(program, kind)), (names) => (kind === 'report' ? noneCalled(kind, name, names.reports, 'list_apps') : byBuilder([]))).catch(() => byBuilder([]));
}

export const getDesign = (program: Program, kind: Kind, name: string): Promise<DesignView> =>
  program.call<DesignView>('GET', designPath(kind, name)).catch(async (e: unknown) => { throw e instanceof PlainError && e.status === 404 ? await notThere(program, kind, name) : e; });

/** The API name of something to open, when it is there for this person. A list is named with its object: Job__c.Open_Jobs. */
export const nameThere = (program: Program, kind: 'app' | 'object' | 'listView' | 'report' | 'dashboard', name: string): Promise<string> =>
  eitherWay(program, async () => (await getDesign(program, kind, name)).name, async (names) => {
    const [object = '', part = ''] = name.split('.');
    const [there, wanted, where] = kind === 'listView' ? [(await namesAbout(program, object)).lists, part, `describe_object for ${object}`] as const
      : kind === 'object' ? [names.objects, name, 'describe_object without an object'] as const : [names[`${kind}s`], name, 'list_apps'] as const;
    if (!there.some((t) => t.name === wanted || t.name === name)) throw noneCalled(kind === 'listView' ? 'list' : kind, wanted, there, where);
    return name;
  });
export const designPath = (kind: Kind, name: string, then = ''): string => `/builder/designs/${kind}/${seg(name)}${then}`;

/** The app that came with the program lives at its own address, the ones made here under their names. */
export const appBase = (program: Program, app: string): string => `${program.url}${app === 'Sales' ? '/sales' : `/apps/${seg(app)}`}`;

export const tabsOf = (app: DesignView): readonly string[] => (Array.isArray(app.body['tabs']) ? app.body['tabs'].map(String) : []);
/** The tab that shows an object. */
export const tabOfObject = (object: string): string => (object.endsWith('__c') ? object : `standard-${object}`);

/** The report types about an object: a new object has one with its own name, others are called LeadList or Opportunity. */
export const typesOf = async (program: Program, object: string): Promise<readonly string[]> =>
  (await program.call<readonly { readonly name: string; readonly baseObject: string }[]>('GET', '/builder/report-types')).filter((t) => t.baseObject === object).map((t) => t.name);

/** The designs of one kind that have to do with an object: by their name, or by what their body says they work on. */
export async function designsOf(program: Program, kind: Kind, object: string): Promise<readonly DesignView[]> {
  const [designs, types] = await Promise.all([listDesigns(program, kind), kind === 'report' ? typesOf(program, object) : ([] as readonly string[])]);
  const start = (d: DesignView): unknown => (d.body['start'] as JsonObject | null | undefined)?.['object'];
  return designs.filter((d) => d.name === object || d.name.startsWith(`${object}.`) || [d.body['sobjectType'], d.body['object'], d.body['baseObject'], start(d)].includes(object)
    || types.includes(String(d.body['reportType'])) || tabsOf(d).includes(tabOfObject(object)));
}

/** An app that shows this tab, one of the person's own first. When no app can be read, the link goes to Sales, where every object opens. */
async function appWith(program: Program, tab: string): Promise<string> {
  const apps = await eitherWay(
    program, async () => (await listDesigns(program, 'app')).map((a) => ({ name: a.name, tabs: tabsOf(a) })), (names) => names.apps.map((a) => ({ name: a.name, tabs: a.tabs.map((t) => t.name) })),
  ).catch((error: unknown) => {
    if (error instanceof PlainError && error.status === 403) return [];
    throw error;
  });
  const [found] = apps.filter((a) => a.tabs.includes(tab)).sort((a, b) => Number(a.name === 'Sales') - Number(b.name === 'Sales'));
  return found?.name ?? 'Sales';
}

export const listLink = async (program: Program, object: string, list?: string, app?: string): Promise<string> =>
  `${appBase(program, app ?? await appWith(program, tabOfObject(object)))}/o/${seg(object)}/list${list ? `?filterName=${seg(list)}` : ''}`;
export const recordLink = async (program: Program, object: string, id: string, app?: string): Promise<string> =>
  `${appBase(program, app ?? await appWith(program, tabOfObject(object)))}/r/${seg(object)}/${seg(id)}/view`;
export const reportLink = async (program: Program, name: string, app?: string): Promise<string> => `${appBase(program, app ?? await appWith(program, 'standard-report'))}/r/Report/${seg(name)}/view`;
export const dashboardLink = async (program: Program, name: string, app?: string): Promise<string> => `${appBase(program, app ?? await appWith(program, 'standard-Dashboard'))}/r/Dashboard/${seg(name)}/view`;

const SECTION: Partial<Record<Kind, string>> = { page: 'pages', flow: 'automations', app: 'apps', tab: 'apps', text: 'texts' };

/** Where the person sees what a design does; where nothing shows by itself, its place in the App Builder. */
export async function linkOf(program: Program, { kind, name, body }: Pick<DesignView, 'kind' | 'name' | 'body'>): Promise<string> {
  const [object = '', part] = name.split('.');
  if (kind === 'app') return appBase(program, name);
  if (kind === 'report') return reportLink(program, name);
  if (kind === 'dashboard') return dashboardLink(program, name);
  if (kind === 'object') return listLink(program, name);
  if (kind === 'listView') return listLink(program, object, part);
  if (kind === 'layout' || kind === 'compactLayout') return listLink(program, object);
  if (kind === 'page' && body['type'] === 'RecordPage' && typeof body['sobjectType'] === 'string') return listLink(program, body['sobjectType']);
  const section = SECTION[kind];
  if (section) return `${program.url}/builder/${section}${section === 'texts' || kind === 'tab' ? '' : `/${seg(name)}`}`;
  return part !== undefined ? `${program.url}/builder/objects/${seg(object)}` : `${program.url}/builder`;
}
