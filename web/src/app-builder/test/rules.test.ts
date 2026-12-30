import { describe, expect, it } from 'vitest';
import { missingSettings, newApp, readUtilityBar, writeUtilityBar, UTILITY_ITEMS } from '../apps/body';
import { apiNameFrom, apiNameProblem, erasedAt, objectOf, openPath, partName } from '../designs/names';
import type { FieldDef } from '../engine';
import { BASE, pathTo, placeAt, SECTION_IDS } from '../frame/routes';
import { filterProblem, filterTypeOf, filterWords, logicChoice, logicProblem, recordField, sourceOf, withCriteria, withField, type Criterion } from '../visibility/filters';
import { seedBody } from './seed';

describe('addresses', () => {
  it('reads what it writes', () => {
    const path = pathTo('objects', 'Lead', 'page-layouts', 'Lead Layout/2');
    expect(placeAt(path)).toEqual({ section: 'objects', rest: ['Lead', 'page-layouts', 'Lead Layout/2'] });
    expect(placeAt(BASE)).toEqual({ section: null, rest: [] });
    expect(placeAt(`${BASE}/nothing`)).toBeNull();
  });
  it('has a place for every part', () => {
    for (const section of SECTION_IDS) expect(placeAt(pathTo(section, 'x'))).toEqual({ section, rest: ['x'] });
  });
  it('knows where a design opens', () => {
    expect(openPath({ kind: 'layout', name: 'Lead.Lead Layout' })).toBe(`${BASE}/objects/Lead/page-layouts/Lead%20Layout`);
    expect(openPath({ kind: 'tab', name: 'x' })).toBe(`${BASE}/apps/tab/x`);
    expect(openPath({ kind: 'reportType', name: 'x' })).toBeNull();
  });
});

describe('API names', () => {
  it('come from the label', () => {
    expect(apiNameFrom('Lead page (new)')).toBe('Lead_page_new');
    expect(apiNameFrom('1st Café')).toBe('X1st_Cafe');
    expect(apiNameProblem(apiNameFrom('A  --  b'))).toBeNull();
  });
  it('are refused when the server would refuse them', () => {
    for (const bad of ['', '1a', 'a__b', 'a_', 'a b', 'é']) expect(apiNameProblem(bad)).not.toBeNull();
  });
  it('split into object and part', () => {
    expect([objectOf('Lead.All'), partName('Lead.All'), objectOf('Sales')]).toEqual(['Lead', 'All', null]);
  });
});

describe('visibility filters', () => {
  const fields = [{ name: 'Status', label: 'Lead Status', type: 'picklist' }, { name: 'Website', label: 'Website', type: 'url' }, { name: 'CreatedDate', label: 'Created Date', type: 'datetime' }] as readonly Partial<FieldDef>[];
  const lead = { fields } as unknown as Parameters<typeof sourceOf>[1];
  const website: Criterion = { leftValue: recordField('Website'), operator: 'NOT_BLANK', rightValue: null };
  const status: Criterion = { leftValue: recordField('Status'), operator: 'EQUAL', rightValue: 'New' };

  it('are read as a sentence', () => {
    const source = sourceOf(status.leftValue, lead, () => null);
    expect(source).toMatchObject({ label: 'Lead Status', type: 'picklist' });
    expect(filterWords(status, source)).toBe('Lead Status Equal New');
  });
  it('need a value unless they ask for blank', () => {
    expect(filterProblem(website)).toBeNull();
    expect(filterProblem({ ...status, rightValue: '' })).toBe('value');
    expect(filterProblem({ ...status, leftValue: '' })).toBe('field');
    expect(filterTypeOf(recordField('Owner.Name'))).toBe('advanced');
  });
  it('lose the value with the field', () => {
    expect(withField({ ...status, operator: 'CONTAINS' }, recordField('CreatedDate'), 'datetime')).toEqual({ leftValue: recordField('CreatedDate'), operator: 'EQUAL', rightValue: null });
  });
  it('keep "any" when their number changes', () => {
    const any = { booleanFilter: '1 OR 2', criteria: [status, website] };
    expect(withCriteria(any, [status, website, status])?.booleanFilter).toBe('1 OR 2 OR 3');
    expect(withCriteria(any, [status])?.booleanFilter).toBeNull();
    expect(withCriteria(any, [])).toBeNull();
    expect(logicChoice({ booleanFilter: '1 AND (2 OR 3)', criteria: [status, status, status] })).toBe('custom');
  });
  it('explain logic that can not be read', () => {
    expect(logicProblem('1 AND (2 OR 3)', 3)).toBeNull();
    expect(logicProblem('1 AND', 1)).not.toBeNull();
    expect(logicProblem('1 AND 4', 2)).not.toBeNull();
  });
});

describe('apps', () => {
  it('keep the utility bar', () => {
    const items = UTILITY_ITEMS.map((u, i) => ({ ...u, identifier: `u${i}`, startAutomatically: true, width: 500 }));
    for (const centered of [true, false]) expect(readUtilityBar(writeUtilityBar('Bar', { centered, items }))).toEqual({ centered, items });
  });
  it('keep the settings of an item of the bar, and say what a list view still needs', () => {
    const list = { ...UTILITY_ITEMS.find((u) => u.label === 'List View')!, identifier: 'list', startAutomatically: false };
    const recent = { ...UTILITY_ITEMS.find((u) => u.label === 'Recent Items')!, identifier: 'recent', startAutomatically: false, properties: { entityNames: ['Crate__c', 'Room__c'], pageSize: '5' } };
    const chosen = { ...list, properties: { entityName: 'Crate__c', filterName: 'Crate__c.Open' } };
    expect(readUtilityBar(writeUtilityBar('Bar', { centered: false, items: [recent, chosen] })).items).toEqual([recent, chosen]);
    expect(missingSettings(list)).toEqual(['entityName', 'filterName']);
    expect([missingSettings(chosen), missingSettings({ component: recent.component })]).toEqual([[], []]);
  });
  it('read the bar Sales comes with', () => {
    expect(readUtilityBar(seedBody('page', 'Sales_UtilityBar')).items.map((i) => i.label)).toEqual(['Recent Items', 'Notes']);
  });
  it('start with Home', () => expect(newApp('A', '')).toMatchObject({ label: 'A', tabs: ['standard-home'], description: null }));
});

describe('the end of a deleted design', () => {
  it('is a day, or never for one that an AI program deleted', () => {
    const moment = (at: string): string => `on ${at}`;
    expect([erasedAt('2026-01-16', moment), erasedAt(null, moment)]).toEqual(['on 2026-01-16', 'Never by itself']);
  });
});
