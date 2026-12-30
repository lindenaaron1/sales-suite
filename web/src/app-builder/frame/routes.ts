/** Where the App Builder lives. */
export const BASE = '/builder';

export const SECTION_IDS = ['pages', 'objects', 'list-views', 'automations', 'texts', 'reports', 'apps', 'data', 'history', 'bin'] as const;
export type SectionId = (typeof SECTION_IDS)[number];

export interface BuilderPlace {
  /** Null on the Builder's home page. */
  readonly section: SectionId | null;
  /** The parts of the address after the section, decoded: `['Lead', 'fields', 'Rating']`. */
  readonly rest: readonly string[];
}

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** Null: no part of the Builder has this address. */
export function placeAt(pathname: string): BuilderPlace | null {
  const parts = pathname.split('/').filter((p) => p !== '').map(decoded);
  if (`/${parts[0] ?? ''}`.toLowerCase() !== BASE) return null;
  const [, first, ...rest] = parts;
  if (first === undefined) return { section: null, rest: [] };
  const section = SECTION_IDS.find((s) => s === first.toLowerCase());
  return section ? { section, rest } : null;
}

/** The address of a part of the Builder: `pathTo('objects', 'Lead', 'fields')`. */
export const pathTo = (section: SectionId | null = null, ...rest: readonly string[]): string => [BASE, ...(section ? [section] : []), ...rest.map(encodeURIComponent)].join('/');
