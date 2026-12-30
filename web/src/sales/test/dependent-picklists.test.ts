import { describe, expect, it } from 'vitest';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { LayoutSection } from '../../../../packages/platform/src/page-engine/index.js';
import { optionsOf } from '../fields/Choices';
import { requiredOf } from '../fields/LayoutForm';
import { columnOf } from '../lists/cells';
import type { Links } from '../nav/links';

const PICK = { type: 'picklist', custom: true, createable: true, updateable: true };
const ORDER = {
  name: 'Order__c', nameField: 'Name',
  fields: [
    { ...PICK, name: 'State__c', label: 'State' },
    { ...PICK, name: 'City__c', label: 'City', required: true, controllingField: 'State__c', dependentValues: { Ohio: ['Dayton'] } },
  ],
} as unknown as DescribeView;
const SECTIONS = [{ columns: [[{ field: 'State__c', behavior: 'edit' }, { field: 'City__c', behavior: 'edit' }]] }] as unknown as readonly LayoutSection[];

describe('a picklist that depends on another field', () => {
  it('is only required while it offers something', () => {
    expect(requiredOf(SECTIONS, ORDER, true, { State__c: 'Ohio' })).toEqual(['City__c']);
    expect(requiredOf(SECTIONS, ORDER, true, { State__c: 'Utah' })).toEqual([]);
    expect(requiredOf(SECTIONS, ORDER, true, {})).toEqual([]);
  });

  it('is changed in a list only where the list reads the other field too', () => {
    const column = columnOf({ field: 'City__c', label: 'City', sortable: true, editable: true } as never, { describe: ORDER, inlineEdit: true, wrap: false, links: {} as Links, selected: [] } as never);
    const row = (values: object) => ({ id: 'a', object: 'Order__c', access: { edit: true }, values, display: {} }) as unknown as RecordView;
    const editable = column.editable as (r: RecordView) => boolean;
    expect(editable(row({ City__c: null, State__c: null }))).toBe(true);
    expect(editable(row({ City__c: null }))).toBe(false);
  });

  it('depends on nothing for a person who can\'t see the other field', () => {
    const partial = { ...ORDER, fields: ORDER.fields.filter((f) => f.name !== 'State__c') };
    expect(requiredOf(SECTIONS, partial, true, {})).toEqual(['City__c']);
    const column = columnOf({ field: 'City__c', label: 'City', sortable: true, editable: true } as never, { describe: partial, inlineEdit: true, wrap: false, links: {} as Links, selected: [] } as never);
    expect((column.editable as (r: RecordView) => boolean)({ id: 'a', object: 'Order__c', access: { edit: true }, values: { City__c: null }, display: {} } as unknown as RecordView)).toBe(true);
  });

  it('is not required when all the values that fit are switched off', () => {
    const off = { ...ORDER, fields: ORDER.fields.map((f) => (f.name === 'City__c' ? { ...f, picklist: [{ value: 'Dayton', label: 'Dayton', active: false }] } : f)) };
    expect(requiredOf(SECTIONS, off, true, { State__c: 'Ohio' })).toEqual([]);
  });

  it('keeps showing the label of a chosen value that is not offered any more', () => {
    const field = { ...ORDER.fields[1]!, picklist: [{ value: 'day', label: 'Dayton' }, { value: 'elg', label: 'Elgin' }, { value: 'old', label: 'Old Town', active: false }] };
    expect(optionsOf(field, new Set(['day']), ['elg', 'old', 'day'])).toEqual([{ value: 'day', label: 'Dayton' }, { value: 'elg', label: 'Elgin' }, { value: 'old', label: 'Old Town' }]);
  });
});
