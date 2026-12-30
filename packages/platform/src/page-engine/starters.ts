import type { PageBody, PageRegion } from '../contracts.js';
import { insertItem, movePageItem, newComponent, newField, removeItem, setColumns, setProperty } from './edit.js';
import { layoutSections, type LayoutBody } from './layout.js';
import { partsOf } from './parts.js';
import { findItem } from './read.js';
import { templateNamed } from './templates.js';
import type { PageType } from './types.js';

export function newPage(plan: { readonly type: PageType; readonly object: string | null; readonly label: string; readonly template: string; readonly description?: string | null }): PageBody {
  const template = templateNamed(plan.template);
  if (!template) throw new Error(`There is no template ${plan.template}.`);
  return {
    type: plan.type, sobjectType: plan.type === 'RecordPage' ? plan.object : null, masterLabel: plan.label, description: plan.description ?? null, template: { name: plan.template },
    flexiPageRegions: template.regions.map((r): PageRegion => ({ name: r.name, type: 'Region', itemInstances: [] })),
  };
}

/** Adds a component at the end of a region and hands back its identifier. */
function add(page: PageBody, region: string, componentName: string): [PageBody, string] {
  const clip = newComponent(page, componentName);
  const id = clip.item.componentInstance!.identifier;
  const end = page.flexiPageRegions.find((r) => r.name === region)?.itemInstances.length ?? 0;
  return [insertItem(page, region, end, clip), id];
}

/** The page of an object before anyone makes one: tabs Related and Details, and the activities beside them. */
function grouped(object: string, label: string, activities: boolean): PageBody {
  // A task or an event has nothing for the sidebar: its page takes the full width, with Details first.
  const wide = object === 'Task' || object === 'Event';
  let page = newPage({ type: 'RecordPage', object, label, template: wide ? 'flexipage:recordHomeSingleColTemplateDesktop' : 'flexipage:recordHomeTemplateDesktop' });
  let id: string;
  [page] = add(page, 'header', 'force:highlightsPanel');
  [page, id] = add(page, 'main', 'flexipage:tabset');
  const [related, details] = partsOf(page, findItem(page, id)!.component!);
  [page] = add(page, related!.body, 'force:relatedListContainer');
  [page] = add(page, details!.body, 'force:detailPanel');
  page = setProperty(page, id, 'defaultTab', details!.identifier);
  if (wide) page = movePageItem(page, details!.identifier, findItem(page, details!.identifier)!.region, 0);
  if (activities) [page] = add(page, 'sidebar', 'runtime_sales_activities:activityPanel');
  return page;
}

function fullView(object: string, label: string, activities: boolean): PageBody {
  let page = newPage({ type: 'RecordPage', object, label, template: 'flexipage:recordHomeTemplateDesktop' });
  [page] = add(page, 'header', 'force:highlightsPanel');
  [page] = add(page, 'main', 'force:detailPanel');
  if (activities) [page] = add(page, 'sidebar', 'runtime_sales_activities:activityPanel');
  [page] = add(page, 'sidebar', 'force:relatedListContainer');
  return page;
}

function consoleView(object: string, label: string, activities: boolean): PageBody {
  let page = newPage({ type: 'RecordPage', object, label, template: 'flexipage:recordHomeThreeColTemplateDesktop' });
  [page] = add(page, 'main', 'force:highlightsPanel');
  [page] = add(page, 'leftsidebar', 'force:detailPanel');
  if (activities) [page] = add(page, 'main', 'runtime_sales_activities:activityPanel');
  [page] = add(page, 'rightsidebar', 'force:relatedListContainer');
  return page;
}

export interface DefaultPage { readonly name: string; readonly label: string; readonly body: PageBody }

/** What a new page can start from. The first one is also what opens when no page is assigned to the object. */
export function defaultRecordPages(object: { readonly name: string; readonly label: string; readonly allowActivities?: boolean }): readonly DefaultPage[] {
  const plan = (key: string, title: string, build: typeof grouped): DefaultPage => ({ name: `${object.name}_${key}`, label: `${object.label} ${title}`, body: build(object.name, `${object.label} ${title}`, object.allowActivities === true) });
  return [plan('Grouped_View', 'Grouped View Default', grouped), plan('Full_View', 'Full View Default', fullView), plan('Console', 'Record View for Console', consoleView)];
}

export const emptyHomePage = (): PageBody => newPage({ type: 'HomePage', object: null, label: 'Standard Home Page', template: 'home:desktopTemplate' });

export function defaultHomePage(): PageBody {
  let page = emptyHomePage();
  [page] = add(page, 'top', 'home:topDealsContainer');
  [page] = add(page, 'bottomLeft', 'home:eventContainer');
  [page] = add(page, 'bottomRight', 'home:taskContainer');
  [page] = add(page, 'sidebar', 'home:recentRecordContainer');
  return page;
}

/** Record Detail's "Upgrade Now": every section of the layout becomes a Field Section in the same place. */
export function upgradeToDynamicForms(page: PageBody, identifier: string, layout: LayoutBody): PageBody {
  const at = findItem(page, identifier);
  if (at?.component?.componentName !== 'force:detailPanel') return page;
  let next = page;
  layoutSections(layout).forEach((section, i) => {
    const clip = newComponent(next, 'flexipage:fieldSection');
    const id = clip.item.componentInstance!.identifier;
    next = insertItem(next, at.region, at.index + i, clip);
    next = setProperty(setProperty(setProperty(next, id, 'label', section.label), id, 'showHeader', section.headingOnDetail), id, 'tabOrder', section.tabOrder);
    if (section.columns.length === 1) next = setColumns(next, id, 1);
    partsOf(next, findItem(next, id)!.component!).forEach((column, c) => {
      (section.columns[c] ?? []).forEach((s, n) => {
        next = insertItem(next, column.body, n, s.field ? { item: newField(next, s.field, s.behavior === 'edit' ? 'none' : s.behavior), facets: [] } : newComponent(next, 'flexipage:blankSpace'));
      });
    });
  });
  return removeItem(next, identifier);
}
