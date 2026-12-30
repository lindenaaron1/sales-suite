/** Where the apps made in the App Builder live, each under its own name. */
export const OWN_APPS_HOME = '/apps';
export const ownAppHref = (name: string): string => `${OWN_APPS_HOME}/${encodeURIComponent(name)}`;

/** Every address of the app, below the app's own address. */
export interface Links {
  readonly base: string;
  readonly home: () => string;
  readonly recycleBin: () => string;
  /** Opens another app at its first tab: an `own` one, made in the App Builder, at its own address, the others inside Sales. */
  readonly app: (app: { readonly name: string; readonly own?: boolean }) => string;
  readonly tab: (name: string) => string;
  readonly record: (object: string, id: string) => string;
  /** One related list of a record on its own page ("View All"). */
  /** `from`: the component whose settings the list follows, as `relatedFrom` of `components/related` writes it. */
  readonly related: (object: string, id: string, list: string, from?: string) => string;
  readonly list: (object: string, name?: string | null) => string;
  /** `startDate`: a day of the week or month to open, `2026-12-22`. */
  readonly calendar: (at?: { readonly startDate: string; readonly view: string }) => string;
  readonly newRecord: (object: string) => string;
  readonly search: (q: string, object?: string | null) => string;
  readonly report: (name?: string) => string;
  readonly dashboard: (name?: string) => string;
}

const seg = encodeURIComponent;

/** `sales`: where the apps that are not `own` live, for the links of an own one. */
export function linksUnder(base: string, sales = base): Links {
  return {
    base,
    home: () => `${base}/page/home`,
    recycleBin: () => `${base}/page/recyclebin`,
    app: ({ name, own }) => (own ? ownAppHref(name) : `${sales}/app/${seg(name)}`),
    tab: (name) => `${base}/n/${seg(name)}`,
    record: (object, id) => `${base}/r/${seg(object)}/${seg(id)}/view`,
    related: (object, id, list, from) => `${base}/r/${seg(object)}/${seg(id)}/related/${seg(list)}/view${from ? `?from=${seg(from)}` : ''}`,
    list: (object, name) => `${base}/o/${seg(object)}/list${name ? `?filterName=${seg(name)}` : ''}`,
    calendar: (at) => `${base}/o/Event/home${at ? `?startDate=${seg(at.startDate)}&view=${seg(at.view)}` : ''}`,
    newRecord: (object) => `${base}/o/${seg(object)}/new`,
    search: (q, object) => `${base}/search?q=${seg(q)}${object ? `&object=${seg(object)}` : ''}`,
    report: (name) => (name ? `${base}/r/Report/${seg(name)}/view` : `${base}/o/Report/home`),
    dashboard: (name) => (name ? `${base}/r/Dashboard/${seg(name)}/view` : `${base}/o/Dashboard/home`),
  };
}

/** An address that starts an automation: `/flow/<name>?recordId=<id>&<input>=<value>&retURL=<where to go afterwards>`. */
export interface FlowAddress {
  readonly name: string;
  readonly recordId: string | null;
  readonly inputs: Readonly<Record<string, string>>;
  readonly retURL: string | null;
}
export function flowOf(url: string): FlowAddress | null {
  const [, name, query = ''] = /^\/flow\/(\w+)\/?(?:\?(.*))?$/.exec(url) ?? [];
  if (!name) return null;
  const { retURL = '', recordId = '', ...inputs } = Object.fromEntries(new URLSearchParams(query)) as Readonly<Record<string, string>>;
  return { name, recordId: recordId || null, inputs, retURL: retURL || null };
}

/**
 * An address kept in a design or a formula, on our own pages: `/lightning/r/Lead/00Q.../view`, `/00Q...`. Null for an
 * address that is not of this form.
 */
export function fromKept(links: Links, href: string, objectOfId: (id: string) => string | undefined): string | null {
  const [path = '', query = ''] = href.split('?');
  const lightning = /^\/lightning(\/(?:r|o|n|page)\/.+)$/.exec(path);
  if (lightning) return `${links.base}${lightning[1]}${query && `?${query}`}`;
  const id = /^\/([A-Za-z0-9]{15}|[A-Za-z0-9]{18})$/.exec(path)?.[1];
  const object = id && objectOfId(id);
  return id && object ? links.record(object, id) : null;
}
