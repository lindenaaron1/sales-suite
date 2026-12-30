import { readPage } from '@sales-suite/platform/page-engine';
import type { DesignProblem } from '@sales-suite/platform/api';
import type { JsonObject } from '@sales-suite/platform';

const LIST_VIEW = 'flexipage:filterListCard';
/** What an app can show in its utility bar. Everything the Builder's screen offers (`UTILITY_ITEMS`) has to be here; a test saves each of them. */
export const UTILITY_COMPONENTS: Readonly<Record<string, string>> = {
  'flexipage:recentItems': 'Recent Items', 'notes:notesUtilityItem': 'Notes', [LIST_VIEW]: 'List View',
};
/** Several of these make sense, each with its own objects or list. */
const REPEATED: ReadonlySet<string> = new Set(['flexipage:recentItems', LIST_VIEW]);

const TEMPLATE = 'one:utilityBarTemplateDesktop';

export const isUtilityBar = (body: JsonObject): boolean => body['type'] === 'UtilityBar';

/** The utility bar is kept as a page, but none of a page's templates, components and regions apply to it. */
export function utilityBarProblems(body: JsonObject): readonly DesignProblem[] {
  const error = (message: string, at: string | null = null): DesignProblem => ({ severity: 'error', message, at });
  const page = readPage(body);
  const found: DesignProblem[] = [];
  if (page.template.name !== TEMPLATE) found.push(error('This utility bar has a layout this program does not know.'));
  const [components, identifiers] = [new Set<string>(), new Set<string>()];
  for (const item of page.flexiPageRegions.flatMap((r) => r.itemInstances)) {
    const component = item.componentInstance;
    if (!component) {
      found.push(error('A utility bar holds only utility items, no fields.'));
      continue;
    }
    const { componentName: name, identifier } = component;
    const label = Object.hasOwn(UTILITY_COMPONENTS, name) ? UTILITY_COMPONENTS[name]! : null;
    if (label === null) found.push(error(`"${name}" can't be a utility item.`, identifier));
    else if (components.has(name) && !REPEATED.has(name)) found.push(error(`"${label}" is in the utility bar twice.`, identifier));
    else if (identifiers.has(identifier)) found.push(error('Two utility items have the same identifier.', identifier));
    const setting = (key: string): string => component.componentInstanceProperties.find((p) => p.name === key)?.value ?? '';
    if (name === LIST_VIEW && !(setting('entityName') && setting('filterName'))) found.push(error('Choose an object and a list view for the utility item "List View".', identifier));
    components.add(name);
    identifiers.add(identifier);
  }
  return found;
}
