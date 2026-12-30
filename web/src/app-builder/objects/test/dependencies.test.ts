import { describe, expect, it } from 'vitest';
import type { FieldDef, JsonObject } from '../../engine';
import { choiceProblem, controllingValues, isIncluded, matrixOf, mayControl, mayDepend, withCells, withDependency, withoutDependency } from '../dependencies/model';
import { bodyOf, draftOf, standardBodyOf } from '../fields/draft';
import { comparedWith, lookupFilterBody, lookupFilterOf, lookupFilterProblem, newCriterion, newLookupFilter } from '../fields/lookup-filter';

const field = (name: string, more: Partial<FieldDef> = {}): FieldDef => ({ name, label: name.replace('__c', ''), type: 'picklist', custom: true, picklist: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B', active: false }], ...more }) as FieldDef;

const CITY: JsonObject = {
  label: 'City', type: 'Picklist',
  valueSet: {
    restricted: true, valueSetDefinition: { sorted: false, value: [{ valueName: 'Dayton', label: 'Dayton', default: false }, { valueName: 'Elgin', label: 'Elgin', default: false }] }, controllingField: 'State__c',
    valueSettings: [{ controllingFieldValue: ['Ohio'], valueName: 'Dayton' }, { controllingFieldValue: ['Illinois', 'Iowa'], valueName: 'Elgin' }],
  },
};

describe('field dependencies', () => {
  it('lets picklists and checkboxes control, and the object\'s own picklists depend', () => {
    expect(mayControl(field('A__c'))).toBe(true);
    expect(mayControl(field('Active', { type: 'boolean', custom: false, picklist: undefined }))).toBe(true);
    expect(mayControl(field('M__c', { type: 'multipicklist' }))).toBe(false);
    expect(mayControl(field('Empty__c', { picklist: [] }))).toBe(false);
    expect(mayControl(field('Many__c', { picklist: Array.from({ length: 301 }, (_, i) => ({ value: `${i}`, label: `${i}` })) }))).toBe(false);
    expect(mayDepend(field('M__c', { type: 'multipicklist' }))).toBe(true);
    expect(mayDepend(field('Status', { custom: false }))).toBe(false);
    expect(mayDepend(field('Taken__c', { controllingField: 'A__c' }))).toBe(false);
    expect(mayDepend(field('Program__c', { usedByProgram: 'The program fills it in.' }))).toBe(false);
    expect(mayControl(field('Program__c', { usedByProgram: 'The program fills it in.' }))).toBe(true);
    expect(controllingValues(field('A__c')).map((v) => v.value)).toEqual(['A']);
    expect(controllingValues(field('X__c', { type: 'boolean' })).map((v) => v.value)).toEqual(['unchecked', 'checked']);
  });

  it('refuses the same field twice and a circle', () => {
    const [a, b, c] = [field('A__c'), field('B__c', { controllingField: 'A__c' }), field('C__c', { controllingField: 'B__c' })];
    expect(choiceProblem(undefined, a, [a])).toContain('Select a controlling field');
    expect(choiceProblem(a, a, [a])).toContain('control itself');
    expect(choiceProblem(c, a, [a, b, c])).toContain('depends on "A" already');
    expect(choiceProblem(a, field('D__c'), [a, b, c])).toBeNull();
  });

  it('reads the matrix, changes several cells at once and writes the stored shape', () => {
    const matrix = matrixOf(CITY);
    expect(isIncluded(matrix, 'Iowa', 'Elgin')).toBe(true);
    const next = withCells(withCells(matrix, [{ controlling: 'Iowa', dependent: 'Dayton' }, { controlling: 'Ohio', dependent: 'Dayton' }], true), [{ controlling: 'Iowa', dependent: 'Elgin' }, { controlling: 'Illinois', dependent: 'Elgin' }], false);
    expect((withDependency(CITY, 'State__c', next)['valueSet'] as JsonObject)['valueSettings']).toEqual([{ controllingFieldValue: ['Iowa', 'Ohio'], valueName: 'Dayton' }]);
    expect(withDependency(CITY, 'State__c', matrix)).toEqual(CITY);
    const { controllingField: _c, valueSettings: _v, ...plain } = CITY['valueSet'] as JsonObject;
    expect(withoutDependency(CITY)).toEqual({ ...CITY, valueSet: plain });
  });

  it('is kept by the Edit page of the field, without the values that were taken out', () => {
    const draft = draftOf('City__c', 'City', CITY);
    expect(bodyOf(draft, CITY)['valueSet']).toEqual(CITY['valueSet']);
    const fewer = bodyOf({ ...draft, values: draft.values.slice(1) }, CITY)['valueSet'] as JsonObject;
    expect(fewer['valueSettings']).toEqual([{ controllingFieldValue: ['Illinois', 'Iowa'], valueName: 'Elgin' }]);
  });
});

describe('a lookup filter', () => {
  const LOOKUP: JsonObject = {
    label: 'Contact', type: 'Lookup', referenceTo: 'Contact', relationshipName: 'Orders', deleteConstraint: 'SetNull',
    lookupFilter: { active: true, isOptional: false, booleanFilter: '1 OR 2', errorMessage: 'Choose another.', infoMessage: 'Only our own.', filterItems: [{ field: 'Contact.AccountId', operation: 'equals', valueField: '$Source.Account__c' }, { field: 'Contact.Title', operation: 'equals', value: 'Owner' }] },
  };

  it('comes back from the Edit page as it was, and goes when it is cleared', () => {
    const draft = draftOf('Contact__c', 'Contact', LOOKUP);
    expect(draft.lookupFilter!.rows.map((r) => r.field)).toEqual(['AccountId', 'Title']);
    expect(bodyOf(draft, LOOKUP)).toEqual(LOOKUP);
    expect(standardBodyOf(draft, LOOKUP)).toEqual(LOOKUP);
    const { lookupFilter: _, ...without } = LOOKUP;
    expect(bodyOf({ ...draft, lookupFilter: null }, LOOKUP)).toEqual(without);
    expect(bodyOf(draftOf('Contact__c', 'Contact', without), without)).toEqual(without);
  });

  it('stays as it is stored when only the label changes, also where the page has no words for it', () => {
    const stored: JsonObject = {
      active: 'true', description: 'Asked for in spring', isOptional: 'false', errorMessage: 'Value does not exist or does not match filter criteria.',
      filterItems: [{ field: '$Source.Type__c', operation: 'equals', value: 'Bakery' }, { field: '$User.Department', operation: 'equals', value: 'Sales' }, { field: 'Contact.Title', operation: 'equals', value: 'Owner' }, { field: 'AccountId', operation: 'equals', valueField: '$Source.Account__c' }],
    };
    const body: JsonObject = { ...LOOKUP, lookupFilter: stored };
    const draft = draftOf('Contact__c', 'Contact', body);
    expect(bodyOf({ ...draft, label: 'Person' }, body)).toEqual({ ...body, label: 'Person' });
    expect(standardBodyOf({ ...draft, label: 'Person' }, body)).toEqual({ ...body, label: 'Person' });

    const changed = bodyOf({ ...draft, lookupFilter: { ...draft.lookupFilter!, infoMessage: 'Owners only.' } }, body)['lookupFilter'] as JsonObject;
    expect(changed).toMatchObject({ description: 'Asked for in spring', active: true, isOptional: false, infoMessage: 'Owners only.' });
    expect((changed['filterItems'] as JsonObject[]).map((i) => i['field'])).toEqual(['$Source.Type__c', '$User.Department', 'Contact.Title', 'Contact.AccountId']);
  });

  it('is not offered for an owner or a lookup to several objects', () => {
    expect(draftOf('WhoId', 'Name', { ...LOOKUP, referenceTo: ['Lead', 'Contact'] }).mayFilter).toBe(false);
    expect(draftOf('OwnerId', 'Owner', { label: 'Owner', type: 'Lookup', referenceTo: 'User' }).mayFilter).toBe(false);
  });

  it('leaves the default message out of the design', () => {
    const filter = { ...newLookupFilter(), rows: [{ ...newCriterion(), field: 'Title', value: 'Owner' }] };
    expect(lookupFilterBody(filter, 'Contact')).toEqual({ active: true, isOptional: false, filterItems: [{ field: 'Contact.Title', operation: 'equals', value: 'Owner' }] });
    expect(lookupFilterOf({ lookupFilter: lookupFilterBody(filter, 'Contact') }, 'Contact')).toEqual(filter);
  });

  it('says what is missing, unless it is switched off', () => {
    const filter = newLookupFilter();
    expect(lookupFilterProblem(null)).toBeNull();
    expect(lookupFilterProblem(filter)).toBe('Every criterion needs a field.');
    expect(lookupFilterProblem({ ...filter, active: false })).toBeNull();
    expect(lookupFilterProblem({ ...filter, rows: [{ ...newCriterion(), field: 'Title', valueField: '' }] })).toContain('Choose the field to compare with');
    expect(lookupFilterProblem({ ...filter, rows: [{ ...newCriterion(), field: 'Title' }], logic: '1 AND 2' })).not.toBeNull();
  });

  it('compares fields of the same kind only', () => {
    const own = { label: 'Order', fields: [field('Account__c', { type: 'reference' }), field('Note__c', { type: 'string' })] };
    const user = [field('Id', { type: 'id' }), field('Name', { type: 'string' })];
    expect(comparedWith(field('AccountId', { type: 'reference' }), own, user).map((c) => c.value)).toEqual(['$Source.Account__c', '$User.Id']);
    expect(comparedWith(field('Title', { type: 'string' }), own, user).map((c) => c.label)).toEqual(['Order: Note', 'Current User: Name']);
    expect(comparedWith(undefined, own, user)).toEqual([]);
  });
});
