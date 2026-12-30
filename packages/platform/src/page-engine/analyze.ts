import type { PageBody } from '../contracts.js';
import { componentNamed } from './catalogue/index.js';
import { layoutFields, type LayoutBody } from './layout.js';
import { fieldsOnPage } from './parts.js';
import { allItems, isSwitchedOn } from './read.js';

export interface AnalysisContext {
  /** The page layout Record Detail draws, and its name for the message. */
  readonly layout?: { readonly label: string; readonly body: LayoutBody } | null;
  readonly compactLayoutFields?: readonly string[];
}

export interface PageAnalysis {
  /** Good up to 3 seconds, Moderate up to 5, then Poor. The gauge runs from 0 to 8. */
  readonly rating: 'Good' | 'Moderate' | 'Poor';
  readonly seconds: number;
  readonly fields: number;
  readonly components: number;
  readonly dataComponents: number;
  /** The slowest first. */
  readonly breakdown: readonly { readonly identifier: string; readonly label: string; readonly seconds: number; readonly share: number }[];
  readonly recommendations: readonly { readonly title: string; readonly text: string; readonly identifier: string | null }[];
}

export const MAX_FIELDS = 60;
const MAX_COMPONENTS = 20;
const MAX_LIST_VIEWS = 3;
/** The page frame itself, and what one more field costs, in milliseconds. */
const FRAME = 900;
const PER_FIELD = 14;

/** A simple count: fields, components, components that read data, and a rough time from them. */
export function analyzePage(page: PageBody, { layout = null }: AnalysisContext = {}): PageAnalysis {
  const placed = allItems(page).flatMap((i) => (i.component && isSwitchedOn(i.component) ? [i.component] : []));
  const real = placed.filter((c) => componentNamed(c.componentName)?.inPalette !== false);
  const detail = placed.filter((c) => c.componentName === 'force:detailPanel');
  const own = fieldsOnPage(page).size;
  const fromLayout = layoutFields(layout?.body).length;
  const fields = own + (detail.length > 0 ? fromLayout : 0);

  const parts = real.map((c) => {
    const def = componentNamed(c.componentName);
    const extra = c.componentName === 'force:detailPanel' ? fromLayout * PER_FIELD : 0;
    return { identifier: c.identifier, label: def?.label ?? c.componentName, ms: (def?.cost ?? 100) + extra };
  });
  const total = FRAME + own * PER_FIELD + parts.reduce((sum, p) => sum + p.ms, 0);
  const seconds = round(total);

  const recommendations: { title: string; text: string; identifier: string | null }[] = [];
  if (detail.length > 0 && fromLayout > MAX_FIELDS) {
    recommendations.push({
      title: 'Record Details', identifier: detail[0]!.identifier,
      text: `Your Record Detail component has a lot of fields, which can make the page slower. We recommend fewer than ${MAX_FIELDS} fields. ${layout!.label} (${fromLayout} fields). Move fields people rarely need to another tab, or put the fields on the page itself.`,
    });
  } else if (own > MAX_FIELDS) {
    recommendations.push({ title: 'Fields', identifier: null, text: `This page has ${own} fields, which can make it slower. We recommend fewer than ${MAX_FIELDS} fields.` });
  }
  if (detail.length > 1) recommendations.push({ title: 'Record Details', identifier: detail[1]!.identifier, text: 'The Record Detail component is on this page more than once. Remove the ones you do not need.' });
  if (real.length > MAX_COMPONENTS) recommendations.push({ title: 'Components', identifier: null, text: `This page has ${real.length} components. Put the ones people need less often on a tab, so that they load only when someone opens it.` });
  const lists = real.filter((c) => c.componentName === 'flexipage:filterListCard');
  if (lists.length > MAX_LIST_VIEWS) recommendations.push({ title: 'List View', identifier: lists[MAX_LIST_VIEWS]!.identifier, text: 'Too many List View components on one page can cause page performance issues. Use them sparingly.' });

  return {
    rating: seconds <= 3 ? 'Good' : seconds <= 5 ? 'Moderate' : 'Poor', seconds, fields, components: real.length,
    dataComponents: real.filter((c) => componentNamed(c.componentName)?.loadsData).length,
    breakdown: parts.sort((a, b) => b.ms - a.ms).map((p) => ({ identifier: p.identifier, label: p.label, seconds: round(p.ms), share: p.ms / total })), recommendations,
  };
}

const round = (ms: number): number => Math.round(ms / 100) / 10;
