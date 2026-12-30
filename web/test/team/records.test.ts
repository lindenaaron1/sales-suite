import { describe, expect, it } from 'vitest';
import { specOf, statusLine, type ListBody } from '../../src/sales/lists/body';
import { whoseChoices, whoseFilters, whoseWords } from '../../src/sales/lists/whose';
import { clashing } from '../../src/sales/record/conflict';
import { hasOwner, mayGive, withoutUsualOwner } from '../../src/sales/record/give';
import { together } from '../../src/sales/record/OwnerWindow';

const record = (owner: string | undefined, edit = true) => ({ values: (owner === undefined ? {} : { OwnerId: owner }) as Record<string, string>, access: { edit, delete: edit } });
const team = (transfer: boolean) => ({ team: true, program: { builder: false, reports: true, transfer } });

describe('"Change Owner"', () => {
  it('is never there for one person alone', () => {
    expect(mayGive({ ...team(true), team: false }, 'me', record('me'))).toBe(false);
  });
  it("is there for one's own records, and for others' with the right to give them away", () => {
    expect([mayGive(team(false), 'me', record('me')), mayGive(team(false), 'me', record('other')), mayGive(team(true), 'me', record('other')), mayGive(team(true), 'me', record('other', false))]).toEqual([true, false, true, false]);
    // A list whose columns don't say who the owner is.
    expect(mayGive(team(false), 'me', record(undefined))).toBe(true);
  });
  it('needs an object whose records have owners', () => {
    expect([hasOwner({ fields: [{ name: 'OwnerId' }] } as never), hasOwner({ fields: [{ name: 'Name' }] } as never), hasOwner(null)]).toEqual([true, false, false]);
  });
  it('sends an owner for a new record only when one was chosen', () => {
    expect(withoutUsualOwner({ OwnerId: 'me', Company: 'x' }, 'Lead', 'me')).toEqual({ Company: 'x' });
    expect(withoutUsualOwner({ OwnerId: 'other' }, 'Lead', 'me')).toEqual({ OwnerId: 'other' });
    // "Assigned To" of a task is an ordinary field.
    expect(withoutUsualOwner({ OwnerId: 'me' }, 'Task', 'me')).toEqual({ OwnerId: 'me' });
  });
  it('adds up what each step gave', () => {
    const one = { given: 3, refused: 1, by: [{ id: 'a', name: 'A', records: 2 }, { id: 'b', name: 'B', records: 1 }] };
    expect(together(one, { given: 2, refused: 0, by: [{ id: 'b', name: 'B', records: 2 }] })).toEqual({ given: 5, refused: 1, by: [{ id: 'a', name: 'A', records: 2 }, { id: 'b', name: 'B', records: 3 }] });
  });
});

describe('whose records a list shows', () => {
  const names = [{ id: 'me' }, { id: 'b', inTeam: true }, { id: 'c', inTeam: false }];
  it('offers "My team" to somebody with people below them, and nothing to a person without', () => {
    expect(whoseChoices(names, 'me', false)).toEqual(['mine', 'team', 'all']);
    expect(whoseChoices([{ id: 'me', inTeam: true }, { id: 'c' }], 'me', false)).toEqual([]);
    expect(whoseChoices([{ id: 'c' }], 'me', true)).toEqual(['mine', 'all']);
  });
  it('narrows by the owner', () => {
    expect(whoseFilters('all', 'me', ['b'])).toEqual([]);
    expect(whoseFilters('mine', 'me', ['b'])).toEqual([{ field: 'OwnerId', operator: 'equals', value: 'me' }]);
    expect(whoseFilters('team', 'me', ['b'])).toEqual([{ field: 'OwnerId', operator: 'in', value: ['me', 'b'] }]);
  });
  it("comes on top of the list's own filters and logic, in the Kanban columns and charts too", () => {
    const body: ListBody = { filters: [{ field: 'Status', operation: 'equals', value: 'New' }, { field: 'City', operation: 'equals', value: 'X' }], booleanFilter: '1 OR 2' };
    const spec = specOf('Lead', body, { sort: [], search: '', filters: whoseFilters('mine', 'me', []) }, ['Name']);
    expect(spec.logic).toBe('(1 OR 2) AND 3 AND 4');
    expect(spec.filters?.map((f) => f.field)).toEqual(['Status', 'City', 'OwnerId', 'IsConverted']);
  });
  it('is said in the line under the name of the list', () => {
    const line = (whose: string | null): string => statusLine({ shown: 1, total: 1, sort: null, body: {}, describe: null, plural: 'Leads', updated: 'now', whose });
    expect([line(whoseWords('team', 'leads')), line(whoseWords('all', 'leads'))]).toEqual(["1 item • Filtered by My team's leads • Updated now", '1 item • Filtered by All leads • Updated now']);
  });
});

describe('two people and one record', () => {
  it('asks only about fields that both changed to something else', () => {
    const before = { Phone: '1', City: 'A', State: 'CA', Notes: null };
    expect(clashing(before, { Phone: '2', City: 'B', State: 'NY', Notes: 'x' }, { Phone: '3', City: 'B', State: 'CA', Notes: '' })).toEqual(['Phone']);
  });
});
