import type { ComponentDef, PageType } from '../types.js';
import { SALES_COMPONENTS } from './sales.js';
import { GENERAL_COMPONENTS, TEAM_COMPONENTS } from './general.js';
import { RECORD_COMPONENTS } from './record.js';

export { SCREEN_COMPONENTS } from './sales.js';
export { PART_LABELS, partLabel } from './general.js';

export const COMPONENTS: readonly ComponentDef[] = [...RECORD_COMPONENTS, ...GENERAL_COMPONENTS, ...TEAM_COMPONENTS, ...SALES_COMPONENTS];

const byName = new Map(COMPONENTS.map((c) => [c.name, c]));

export const componentNamed = (name: string): ComponentDef | undefined => byName.get(name);

export const fits = (component: ComponentDef, page: PageType, object: string | null): boolean =>
  component.pages.includes(page) && (page !== 'RecordPage' || !component.objects || (object !== null && component.objects.includes(object)));

/** What the Builder's palette offers for a page, by label. `Fields` are on its second tab. */
export function palette(page: PageType, object: string | null): readonly ComponentDef[] {
  return COMPONENTS.filter((c) => c.inPalette && fits(c, page, object)).sort((a, b) => a.label.localeCompare(b.label));
}
