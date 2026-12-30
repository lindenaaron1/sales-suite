import type { DesignKind, JsonObject, PageBody, RunContext } from '@sales-suite/platform';
import type { DesignUse } from '@sales-suite/platform/design-store';
import { componentNamed, findItem, HOME_TARGET, readPage, type PageAssignmentBody } from '@sales-suite/platform/page-engine';
import type { BuilderDeps } from './deps.js';
import { placeInFlow } from './plain-flow.js';

/** `Flexi page regions > main > Item instances > lst_relatedList_2 > ...`, as the person sees it: `Related List`. */
function placeOnPage(page: PageBody, place: string): string {
  const steps = place.split(' > ');
  const item = steps.reverse().map((step) => findItem(page, step)).find((i) => i !== undefined);
  const rule = /visibility rule/i.test(place) ? ', visibility rule' : '';
  if (!item) return steps.length > 1 ? 'Page' : place;
  return `${item.component ? componentNamed(item.component.componentName)?.label ?? 'Component' : 'Field'}${rule}`;
}

function placeOnLayout(place: string): string {
  const section = /^Layout sections > (.+?) > Layout columns/.exec(place)?.[1];
  if (section) return `section "${section}"`;
  return place.startsWith('Related lists > ') ? 'related lists' : place.split(' > ')[0]!;
}

/** What the screens call the parts of a design, by the words the store keeps. The first that fits counts. */
const WORDS: Partial<Record<DesignKind, readonly (readonly [RegExp, string])[]>> = {
  field: [
    [/^Lookup filter/i, 'lookup filter'], [/^Summary filter items/i, 'filter of the roll-up'], [/^Summar/i, 'roll-up summary'], [/^Reference to/i, 'the object it looks up to'], [/^Value set > Controlling|^Controlling field/i, 'controlling field'],
    [/^Value set/i, 'picklist values'], [/^Formula/i, 'formula'], [/^Default value/i, 'default value'],
  ],
  validationRule: [[/^Error condition formula/i, 'error condition formula'], [/^Error display field/i, 'error location']],
  listView: [[/^Filters/i, 'filters'], [/^Sort field/i, 'sort order'], [/^Columns/i, 'columns']],
  report: [
    [/^Filter|^Time frame filter|^Cross filters/i, 'filters'], [/^Groupings/i, 'groups'], [/^Chart/i, 'chart'], [/^Sort column/i, 'sort order'], [/^Columns/i, 'columns'], [/^Report type/i, 'report type'], [/^Custom|^Formula/i, 'summary formula'],
  ],
  searchLayout: [[/^Search fields/i, 'searched fields'], [/^Search results/i, 'search results'], [/^Lookup dialog/i, 'lookup window']],
  compactLayout: [[/^Fields/i, 'fields']],
  app: [[/^Tabs/i, 'navigation items'], [/^Utility bar/i, 'utility bar']],
  quickAction: [[/^Quick action layout/i, 'fields of the action'], [/^Flow definition/i, 'the automation it starts']],
  path: [[/./, 'fields of the steps']],
  object: [[/layout/i, 'its own layout']],
};
const inWords = (kind: DesignKind, place: string): string => WORDS[kind]?.find(([test]) => test.test(place))?.[1] ?? place;

/** Two lines about one design as one. Where one of them has to stay, the button would do only half. */
function together(a: DesignUse, b: DesignUse): DesignUse {
  const { takeOut: _, stays: __, ...both } = { ...a, places: [...new Set([...a.places, ...b.places])] };
  const stays = a.stays ?? b.stays;
  if (stays !== undefined) return { ...both, stays };
  return a.takeOut && b.takeOut ? { ...both, takeOut: [...a.takeOut, ...b.takeOut] } : both;
}

/** Says where a design is used in the words of the screens. The store keeps the places as the parts of the design are called. */
export async function inPlainWords({ platform: { designs } }: BuilderDeps, ctx: RunContext, uses: readonly DesignUse[]): Promise<readonly DesignUse[]> {
  const labelOf = async (kind: 'app' | 'object' | 'page', name: string): Promise<string> => (await designs.get(ctx, { kind, name }))?.label ?? name;
  const said = await Promise.all(uses.map(async (use): Promise<DesignUse> => {
    if (use.name === '') return use;
    if (use.kind === 'layout') return { ...use, places: use.places.map(placeOnLayout) };
    if (use.kind === 'page') {
      const found = await designs.get<JsonObject>(ctx, use);
      const page = found && readPage(found.body);
      return page ? { ...use, places: use.places.map((p) => placeOnPage(page, p)) } : use;
    }
    if (use.kind === 'flow') {
      const flow = await designs.get<JsonObject>(ctx, use);
      return flow ? { ...use, places: use.places.map((p) => placeInFlow(flow.body, p)) } : use;
    }
    if (use.kind !== 'pageAssignment') return { ...use, places: use.places.map((p) => inWords(use.kind, p)) };
    // It is changed under Activation of the page it names.
    const body = (await designs.get<PageAssignmentBody>(ctx, use))?.body;
    if (!body) return use;
    const what = body.pageOrSobjectType === HOME_TARGET ? 'Home' : `${await labelOf('object', body.pageOrSobjectType)} records`;
    const where = body.app ? `in the app "${await labelOf('app', body.app)}"` : 'in every app';
    return { ...use, kind: 'page', name: body.page, label: await labelOf('page', body.page), places: [`Activation: ${what} ${where}`] };
  }));
  const lines = new Map<string, DesignUse>();
  for (const use of said) {
    const key = use.name === '' ? use.id : `${use.kind} ${use.name}`;
    const known = lines.get(key);
    lines.set(key, known ? together(known, use) : { ...use, places: [...new Set(use.places)] });
  }
  return [...lines.values()];
}
