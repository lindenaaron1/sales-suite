import { expect, it } from 'vitest';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { chosenCriteria, drillFrom, drillInto, drillQuery, groupCriteria, onlyFrom, withCriteria } from '../model/drill';
import { criteriaOf, newReport } from '../model/report';

it('keeps a text with a comma whole', () => {
  expect(groupCriteria('Company', null, 'Acme, Inc.')![0]!.value).toBe('"Acme, Inc."');
  expect(groupCriteria('Tags__c', null, 'Red;Blue, light')![0]!.value).toBe('"Red;Blue, light"');
  expect(groupCriteria('Company', null, 'Say "Hi", Inc.')![0]!.value).toBe('"Say ""Hi"", Inc."');
  expect(groupCriteria('Company', null, 'Acme')![0]!.value).toBe('Acme');
});

it('opens a report with the chosen filters of its dashboard', () => {
  const dashboard: JsonObject = { dashboardFilters: [{ name: 'Type', dashboardFilterOptions: [{ operator: 'equals', values: ['New Business'] }] }, { name: 'City', dashboardFilterOptions: [{ operator: 'equals', values: ['Ulm', 'Paris'] }] }] };
  const widget: JsonObject = { dashboardFilterColumns: [{ column: 'Type' }, { column: 'City' }] };
  const only = chosenCriteria(dashboard, widget, [0, 0]);
  const query = new URLSearchParams(drillQuery({ field: 'StageName', value: 'New', label: 'New' }, only));
  const opened = drillInto(withCriteria(newReport('Opportunity', 'R', ['Name']), onlyFrom(query)), [drillFrom(query)!])!;
  expect(criteriaOf(opened)).toEqual([{ column: 'Type', operator: 'equals', value: 'New Business' }, { column: 'City', operator: 'equals', value: 'Ulm, Paris' }, { column: 'StageName', operator: 'equals', value: 'New' }]);
  expect(chosenCriteria(dashboard, widget, [null, null])).toEqual([]);
  expect(onlyFrom(new URLSearchParams({ only: 'nonsense' }))).toEqual([]);
});
