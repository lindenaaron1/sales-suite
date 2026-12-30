import { COMPONENTS } from '@sales-suite/platform/page-engine/catalogue';
import { TEMPLATES } from '../../../../packages/platform/src/page-engine/templates.js';
import type { PropertyDef } from '../../../../packages/platform/src/page-engine/types.js';
import contactPage from '../../../sales/seed/page/Contact_Record_Page.json' with { type: 'json' };
import salesHome from '../../../sales/seed/page/Sales_Home.json' with { type: 'json' };
import type { Json, JsonObject } from '../program.js';
import { formats, list, object, oneOf, seed, str, type Example } from './schema.js';

/** Settings that no person sees in the App Builder. */
const shown = (p: PropertyDef): boolean => p.kind !== 'hidden';

function settingOf(p: PropertyDef): string {
  const choices = p.choices?.map((c) => c.value).join('|');
  const start = typeof p.default === 'string' && p.default !== '' && p.default.length < 40 ? ` = ${p.default}` : '';
  return `${p.name}${p.required ? '*' : ''} (${choices ?? p.kind}${start})`;
}

/** Every component a page can hold, one line each. */
export const componentLines: readonly string[] = COMPONENTS.map((c) => {
  const settings = c.properties.filter(shown).map(settingOf).join(', ');
  const where = [c.pages.join('/'), ...(c.objects ? [`only ${c.objects.join(', ')}`] : [])].join(', ');
  return `${c.name} - ${c.label} [${where}]${settings ? `: ${settings}` : ''}`;
});

export const templateLines: readonly string[] = TEMPLATES.map((t) => `${t.name} [${t.pages.join('/')}]: ${t.regions.map((r) => r.name).join(', ')}`);

/** Leaves out what a component starts with anyway, so that an example shows what matters. */
function short(example: Example): Example {
  const component = (c: JsonObject): JsonObject => {
    const known = COMPONENTS.find((k) => k.name === c['componentName']);
    const settings = (c['componentInstanceProperties'] as readonly JsonObject[]).filter((s) => {
      const start = known?.properties.find((p) => p.name === s['name']);
      if (!start || start.required) return true;
      const items = (s['valueList'] as { readonly valueListItems?: readonly { readonly value: string }[] } | undefined)?.valueListItems;
      return JSON.stringify(items ? items.map((i) => i.value) : s['value'] ?? null) !== JSON.stringify(start.default);
    });
    return { ...c, componentInstanceProperties: settings };
  };
  const regions = (example.body['flexiPageRegions'] as readonly JsonObject[]).map((r): JsonObject => ({
    ...r, itemInstances: (r['itemInstances'] as readonly { readonly componentInstance: JsonObject }[]).map((i) => ({ componentInstance: component(i.componentInstance) as Json })),
  }));
  return { ...example, body: { ...example.body, flexiPageRegions: regions } };
}

const setting = object({ name: str(), type: str(), value: str('Always text: "true", "5".'), valueList: object({ valueListItems: list(object({ value: str() }, ['value'])) }, ['valueListItems'], 'In place of value, for a setting that takes several.') }, ['name']);
const visibility = object({ booleanFilter: str('1 AND 2'), criteria: list(object({ leftValue: str('{!Record.Status__c}'), operator: oneOf(['EQUAL', 'NE', 'GT', 'GE', 'LT', 'LE', 'CONTAINS', 'BLANK', 'NOT_BLANK']), rightValue: str() }, ['leftValue', 'operator'])) }, ['criteria'], 'Shows the component only when this is true.');

export const PAGES = formats({
  page: {
    about: 'A page of the program: of one record (RecordPage), the first page of an app (HomePage), or a page of its own behind a tab (AppPage).',
    name: 'Letters, numbers and single underscores: Job_Record_Page. A new object has <Object>_Record_Page.',
    notes: [
      'A new page is not in use until activate_design. For a RecordPage or a HomePage give it the app it is for. After that every save is live at once.',
      'Put components only into regions that the template has. A component inside a tab stands in a facet: a region of type Facet with a name of your own, and that name is the value of the setting "body" of the tab. The tabs stand in a facet too, and its name is the value of "tabs" of flexipage:tabset. The first example shows it.',
      'Give each component its own identifier.',
      'force:detailPanel shows the fields of the layout. To move a field, change the layout or the compact layout, not the page.',
      'An AppPage needs a tab: save a design of the kind tab with "page", then add its name to the tabs of the app.',
      'Settings with * are needed. The list of components is under "components", the templates with their regions under "templates".',
    ],
    schema: object({
      type: oneOf(['RecordPage', 'HomePage', 'AppPage']), masterLabel: str('The same as the label.'), sobjectType: str('The object of a RecordPage.'), description: str(), template: object({ name: str('One of "templates".') }, ['name']),
      flexiPageRegions: list(object({
        name: str('A region of the template, or a name of your own for a facet.'), type: oneOf(['Region', 'Facet']),
        itemInstances: list(object({ componentInstance: object({ componentName: str('One of "components".'), identifier: str(), componentInstanceProperties: list(setting), visibilityRule: visibility }, ['componentName', 'identifier', 'componentInstanceProperties']) })),
      }, ['name', 'type', 'itemInstances'])),
    }, ['type', 'masterLabel', 'template', 'flexiPageRegions']),
    examples: [short(seed(contactPage)), short(seed(salesHome))],
  },
});
