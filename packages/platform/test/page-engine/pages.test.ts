import { describe, expect, it } from 'vitest';
import type { PageBody } from '../../src/contracts.js';
import {
  COMPONENTS, TEMPLATES, addPart, allItems, analyzePage, assignedPage, assignmentName, changeTemplate, copyItem, defaultHomePage, defaultRecordPages, fieldSection, fieldsOnPage, findItem, firstPart, flagOf,
  freshCopy, highlightFields, insertItem, itemsOf, layoutFields, layoutSections, movePageItem, newComponent, newField, newPage, numberOf, palette, partsOf, readPage, removeItem, setColumns, setProperty,
  SHOWN, pageChanges, setRule, templatesFor, templatesToChangeTo, textOf, upgradeToDynamicForms, validatePage, type LayoutBody, type PageAssignmentBody,
} from '../../src/page-engine/index.js';
import { field, homePage, leadLayout, leadPage, opportunityPage } from './pages.js';

const errors = (page: PageBody): string[] => validatePage(page).filter((p) => p.level === 'error').map((p) => p.message);
const names = (page: PageBody, region: string): string[] => page.flexiPageRegions.find((r) => r.name === region)!.itemInstances.map((i) => (i.componentInstance ?? i.fieldInstance)!.identifier);
const empty = (): PageBody => newPage({ type: 'RecordPage', object: 'Lead', label: 'Test', template: 'flexipage:recordHomeTemplateDesktop' });
const withA = (component: string, region = 'main'): PageBody => insertItem(empty(), region, 0, newComponent(empty(), component));
const idOf = (component: string): string => component.replace(/\W/g, '_');

it('does not save a component without what it needs', () => {
  expect(errors(withA('c:actionButton'))).toEqual(['Action Button: complete the field Action.']);
  expect(errors(setProperty(withA('c:actionButton'), idOf('c:actionButton'), 'actionName', 'Edit'))).toEqual([]);
});

describe('templates and components', () => {
  it('has the 18 record templates, and offers nine to change to', () => {
    expect(templatesFor('RecordPage')).toHaveLength(18);
    expect(templatesToChangeTo('RecordPage', 'flexipage:recordHomeTemplateDesktop').map((t) => t.label)).toEqual([
      'Grouped Header and One Region', 'Header and Left Sidebar', 'Header and One Region', 'Header and Three Regions', 'Header and Two Equal Regions', 'Header, Subheader, Left Sidebar', 'Header, Subheader, Right Sidebar', 'One Region', 'Three Regions',
    ]);
    for (const t of TEMPLATES) for (const row of new Set(t.regions.map((r) => r.row))) expect(t.regions.filter((r) => r.row === row).reduce((n, r) => n + r.columns, 0), `${t.label} row ${row}`).toBeLessThanOrEqual(12);
  });

  it('gives each component one name and offers it only where it fits', () => {
    expect(new Set(COMPONENTS.map((c) => c.name)).size).toBe(COMPONENTS.length);
    const lead = palette('RecordPage', 'Lead').map((c) => c.label);
    expect(lead).toContain('Action Button');
    expect(lead).not.toContain('Opportunity Notes Box');
    expect(lead).not.toContain('Tab');
    expect(palette('HomePage', null).map((c) => c.label)).toContain('Opportunity Task List');
  });

  it('starts every component so that only the choices nobody can guess are missing', () => {
    for (const def of COMPONENTS.filter((c) => c.inPalette)) {
      const page = newPage({ type: def.pages[0]!, object: def.objects?.[0] ?? 'Lead', label: 'x', template: templatesFor(def.pages[0]!)[0]!.name });
      const placed = insertItem(page, 'main', 0, newComponent(page, def.name));
      const complaints = validatePage(placed).filter((p) => p.level === 'error' && !/complete the field/.test(p.message) && !/has no region/.test(p.message));
      expect(complaints, def.label).toEqual([]);
    }
  });
});

describe('the pages the program starts with', () => {
  it('are complete', () => {
    for (const page of [leadPage(), opportunityPage(), homePage()]) expect(errors(page), page.masterLabel).toEqual([]);
    expect(names(leadPage(), 'header')).toEqual(['force_highlightsPanel', 'runtime_sales_pathassistant_pathAssistant']);
  });

  it('can have a part switched off and on again', () => {
    const page = leadPage();
    const off = setProperty(page, 'runtime_sales_pathassistant_pathAssistant', SHOWN.name, 'false');
    expect(errors(off)).toEqual([]);
    expect([pageChanges(page, off), pageChanges(off, page)]).toEqual([['Path: switched off'], ['Path: switched on']]);
    expect(setProperty(off, 'runtime_sales_pathassistant_pathAssistant', SHOWN.name, null)).toEqual(page);
  });

  it('read their settings', () => {
    let page = setProperty(leadPage(), 'force_highlightsPanel', 'numVisibleActions', '6');
    page = setProperty(setProperty(page, 'force_highlightsPanel', 'enableActionsConfiguration', true), 'force_highlightsPanel', 'actionNames', ['Edit', 'Convert']);
    const panel = findItem(page, 'force_highlightsPanel')!.component!;
    expect(numberOf(panel, 'numVisibleActions')).toBe(6);
    expect(flagOf(panel, 'enableActionsConfiguration')).toBe(true);
    expect(itemsOf(panel, 'actionNames')).toHaveLength(2);
    expect(textOf(findItem(homePage(), 'flexipage_reportChart')!.component!, 'reportName')).toBe('Pipeline_by_Stage');
  });

  it('are analyzed', () => {
    const body = leadLayout();
    const found = analyzePage(leadPage(), { layout: { label: 'Lead Layout', body } });
    expect(found.fields).toBe(layoutFields(body).length);
    expect([found.rating, analyzePage(homePage()).rating]).toEqual(['Good', 'Good']);
    const many: LayoutBody = { ...body, layoutSections: [...body.layoutSections, { ...body.layoutSections[0]!, layoutColumns: [{ layoutItems: Array.from({ length: 60 }, (_, i) => ({ field: `Extra_${i}__c` })) }] }] };
    const full = analyzePage(leadPage(), { layout: { label: 'Lead Layout', body: many } });
    expect(full.recommendations[0]!.text).toContain(`Lead Layout (${full.fields} fields)`);
  });
});

describe('editing', () => {
  it('starts Tabs and Accordion with Related and Details', () => {
    for (const kind of ['flexipage:tabset', 'flexipage:accordion']) {
      const page = withA(kind);
      const c = findItem(page, idOf(kind))!.component!;
      expect(partsOf(page, c).map((p) => p.label)).toEqual(['Related', 'Details']);
      expect(firstPart(page, c)!.label).toBe('Related');
      const more = addPart(page, idOf(kind), 'My words');
      expect(partsOf(more, findItem(more, idOf(kind))!.component!).map((p) => p.label)).toEqual(['Related', 'Details', 'My words']);
      expect(errors(more)).toEqual([]);
    }
  });

  it('copies tabs with everything in them, under names of their own', () => {
    let page = withA('flexipage:tabset');
    const first = partsOf(page, findItem(page, 'flexipage_tabset')!.component!)[0]!;
    page = insertItem(page, first.body, 0, newComponent(page, 'flexipage:richText'));
    const pasted = insertItem(page, 'sidebar', 0, freshCopy(page, copyItem(page, 'flexipage_tabset')!));
    expect(errors(pasted)).toEqual([]);
    expect(allItems(pasted)).toHaveLength(allItems(page).length * 2);
    expect(removeItem(removeItem(pasted, 'flexipage_tabset'), 'flexipage_tabset2').flexiPageRegions.every((r) => r.type === 'Region')).toBe(true);
  });

  it('moves within a region, between regions, and never into itself', () => {
    const page = leadPage();
    const [first, second] = names(page, 'header') as [string, string];
    expect(names(movePageItem(page, first, 'header', 2), 'header')).toEqual([second, first]);
    expect(names(movePageItem(page, second, 'header', 0), 'header')).toEqual([second, first]);
    expect(names(movePageItem(page, first, 'main', 0), 'main')).toEqual([first, 'flexipage_tabset']);
    const tabs = withA('flexipage:tabset');
    const inside = partsOf(tabs, findItem(tabs, 'flexipage_tabset')!.component!)[0]!.body;
    expect(movePageItem(tabs, 'flexipage_tabset', inside, 0)).toBe(tabs);
  });

  it('changes the template and keeps every component', () => {
    const next = changeTemplate(leadPage(), 'flexipage:recordHomeTwoColEqualHeaderTemplateDesktop');
    expect(names(next, 'leftcol')).toEqual(['flexipage_tabset']);
    expect(names(next, 'rightcol')).toEqual(['runtime_sales_activities_activityPanel']);
    const one = changeTemplate(leadPage(), 'flexipage:recordHomeSingleColNoHeaderTemplateDesktop');
    expect(allItems(one)).toHaveLength(allItems(leadPage()).length);
    expect(names(one, 'main')).toHaveLength(4);
    expect(errors(one)).toEqual([]);
  });

  it('upgrades Record Detail to Field Sections with the same fields', () => {
    const layout = leadLayout();
    const page = withA('force:detailPanel');
    const next = upgradeToDynamicForms(page, 'force_detailPanel', layout);
    expect(findItem(next, 'force_detailPanel')).toBeUndefined();
    const sections = next.flexiPageRegions.find((r) => r.name === 'main')!.itemInstances.map((i) => fieldSection(next, i.componentInstance!));
    expect(sections.map((s) => s.label)).toEqual(layoutSections(layout).map((s) => s.label));
    expect([...fieldsOnPage(next)].sort()).toEqual([...layoutFields(layout)].sort());
    expect(sections[0]!.columns[1]!.spots[0]).toMatchObject({ field: 'Status', behavior: 'required' });
    expect(errors(next)).toEqual([]);
  });

  it('joins two columns into one', () => {
    let page = withA('flexipage:fieldSection');
    const facets = fieldSection(page, findItem(page, 'flexipage_fieldSection')!.component!).columns.map((c) => c.facet);
    page = insertItem(page, facets[0]!, 0, { item: newField(page, 'Company'), facets: [] });
    page = insertItem(page, facets[1]!, 0, { item: newField(page, 'City'), facets: [] });
    const one = setColumns(page, 'flexipage_fieldSection', 1);
    const read = fieldSection(one, findItem(one, 'flexipage_fieldSection')!.component!);
    expect(read.columns.map((c) => c.spots.map((s) => s.field))).toEqual([['Company', 'City']]);
    expect(errors(one)).toEqual([]);
    const two = setColumns(one, 'flexipage_fieldSection', 2);
    expect(fieldSection(two, findItem(two, 'flexipage_fieldSection')!.component!).columns).toHaveLength(2);
  });

  it('holds the fields of a Dynamic Highlights Panel', () => {
    let page = withA('record_flexipage:dynamicHighlights', 'header');
    const panel = findItem(page, 'record_flexipage_dynamicHighlights')!.component!;
    page = insertItem(page, textOf(panel, 'primaryField'), 0, { item: newField(page, 'Company'), facets: [] });
    for (let i = 0; i < 13; i++) page = insertItem(page, textOf(panel, 'secondaryFields'), i, { item: newField(page, `F${i}__c`), facets: [] });
    expect(highlightFields(page, panel).primary!.field).toBe('Company');
    expect(errors(page)).toEqual(['The Dynamic Highlights Panel holds up to 12 fields.']);
  });

  it('makes default pages that can be saved as they are', () => {
    const pages = defaultRecordPages({ name: 'Account', label: 'Account', allowActivities: true });
    expect(pages.map((p) => p.label)).toEqual(['Account Grouped View Default', 'Account Full View Default', 'Account Record View for Console']);
    for (const p of [...pages.map((x) => x.body), defaultHomePage()]) expect(errors(p), p.masterLabel).toEqual([]);
    const tabs = findItem(pages[0]!.body, 'flexipage_tabset')!.component!;
    expect(firstPart(pages[0]!.body, tabs)!.label).toBe('Details');
    const [task] = defaultRecordPages({ name: 'Task', label: 'Task' });
    expect(errors(task!.body)).toEqual([]);
    expect(partsOf(task!.body, findItem(task!.body, 'flexipage_tabset')!.component!).map((p) => p.label)).toEqual(['Details', 'Related']);
  });
});

describe('saving', () => {
  it('refuses what cannot work and points at it', () => {
    const page = setProperty(withA('flexipage:filterListCard'), 'flexipage_filterListCard', 'entityName', null);
    expect(validatePage(page)).toEqual([
      { level: 'error', message: 'List View: complete the field Object.', identifier: 'flexipage_filterListCard', property: 'entityName' },
      { level: 'error', message: 'List View: complete the field Filter.', identifier: 'flexipage_filterListCard', property: 'filterName' },
    ]);
    expect(errors(setProperty(withA('flexipage:richText'), 'flexipage_richText', 'decorate', true))).toEqual([]);
    expect(errors({ ...empty(), masterLabel: ' ' })).toEqual(['Enter a label for the page.']);
    expect(errors(readPage({ type: 'RecordPage', sobjectType: 'Lead', masterLabel: 'x', template: { name: 'gone' } }))[0]).toContain('template');
    const twice = insertItem(leadPage(), 'main', 0, newComponent(leadPage(), 'runtime_sales_activities:activityPanel'));
    expect(errors(twice)).toEqual(['Use Activities only once per page.']);
    expect(errors(insertItem(leadPage(), 'main', 0, newComponent(leadPage(), 'c:oppNotes')))).toEqual(["Opportunity Notes Box can't be used on this page."]);
  });

  it('checks fields, rules and what the page points to', () => {
    const fields = [field('Company', 'string', { required: true }), field('LastName', 'string', { required: true }), field('Deal_Size__c', 'currency')];
    let page = withA('flexipage:fieldSection');
    const [left] = fieldSection(page, findItem(page, 'flexipage_fieldSection')!.component!).columns;
    page = insertItem(page, left!.facet, 0, { item: newField(page, 'Company'), facets: [] });
    page = insertItem(page, left!.facet, 1, { item: newField(page, 'Gone__c'), facets: [] });
    page = setRule(page, 'flexipage_fieldSection', { booleanFilter: '1 OR 3', criteria: [{ leftValue: '{!Record.Deal_Size__c}', operator: 'CONTAINS', rightValue: '1' }, { leftValue: '{!Record.Gone__c}', operator: 'EQUAL', rightValue: '1' }] });
    expect(validatePage(page, { fields }).map((p) => p.message)).toEqual([
      "Filter 1: Deal Size can't be compared this way.", 'Filter 2: the field Gone__c does not exist.', 'The filter logic uses filter 3, which does not exist.', 'The field Gone__c does not exist.', 'These required fields are not on the page: LastName.',
    ]);
    const flow = setProperty(withA('flowruntime:interview'), 'flowruntime_interview', 'flowName', 'Gone');
    expect(validatePage(flow, { has: () => false }).map((p) => p.property)).toEqual(['flowName']);
  });
});

describe('page assignment', () => {
  const at = (page: string, app: string | null, role: string | null = null): PageAssignmentBody => ({ app, role, actionName: 'View', pageOrSobjectType: 'Lead', formFactor: 'Large', page });
  it('takes the most specific one', () => {
    const all = [at('Everyone', null), at('App', 'Sales'), at('Owner', 'Sales', 'owner'), { ...at('Phone', 'Sales', 'owner'), formFactor: 'Small' as const }];
    expect(assignedPage(all, { target: 'Lead', app: 'Sales', role: 'owner' })).toBe('Owner');
    expect(assignedPage(all, { target: 'Lead', app: 'Sales', role: 'member' })).toBe('App');
    expect(assignedPage(all, { target: 'Lead', app: 'Other', role: 'owner' })).toBe('Everyone');
    expect(assignedPage(all, { target: 'Account', app: 'Sales', role: 'owner' })).toBeNull();
    expect(all.slice(0, 3).map(assignmentName)).toEqual(['Lead', 'Sales.Lead', 'Sales.Lead.owner']);
  });
});
