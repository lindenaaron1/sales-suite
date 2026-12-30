import { describe, expect, it } from 'vitest';
import type { ImportFieldsView, ImportPlan, ImportView } from '../api';
import { applySaved, chooseProblems, draftOf, importedBefore, keepMapping, leftToPerson, mapProblems, planOf, startDraft, unmatchedWords, withField, withObject, type ImportDraft } from '../import/draft';
import { mayStart } from '../import/PreviewStep';

const field = (name: string, label: string, more: Partial<ImportFieldsView['fields'][number]> = {}) => ({ name, label, type: 'string', required: false, guarded: false, ...more });
const fields: ImportFieldsView = {
  fields: [field('Customer_No__c', 'Customer No'), field('LastName', 'Last Name', { required: true }), field('Phone', 'Phone'), field('Status', 'Status', { guarded: true })], matchFields: [{ name: 'Customer_No__c', label: 'Customer No' }], hasCampaigns: true, hasLeadSource: true,
};
const column = (name: string, suggested: string | null = null): ImportView['columns'][number] => ({ name, samples: [], suggested });
const map = (...pairs: [string, string | null][]) => pairs.map(([c, f]) => ({ column: c, field: f }));
const draft = (more: Partial<ImportDraft>): ImportDraft => ({ ...startDraft('Lead'), mode: 'upsert', matchField: 'Customer_No__c', ...more });

describe('the plan of an import', () => {
  it('waits for the object, the action and the field to match by', () => {
    expect(planOf(startDraft())).toBeNull();
    expect(planOf({ ...startDraft('Lead'), mode: 'update' })).toBeNull();
    expect(planOf({ ...startDraft('Lead'), mode: 'insert' })).not.toBeNull();
  });
  it('leaves out what does not belong to the action', () => {
    const choices = { alsoMatch: 'Branch__c', values: 'blankClears', leadSource: 'Fair', campaignStatus: 'Sent' } as const;
    expect(planOf(draft({ ...choices, mode: 'insert' }))).toMatchObject({ matchField: null, alsoMatch: null, blankClears: false, fillOnly: false, leadSource: 'Fair', campaignStatus: null });
    expect(planOf(draft({ ...choices, mode: 'update' }))).toMatchObject({ matchField: 'Customer_No__c', alsoMatch: 'Branch__c', blankClears: true, leadSource: null });
  });
  it('never clears or skips a value unless the person chose that', () => {
    // Automations don't run for imported rows unless the person says so.
    expect(planOf(draft({}))).toMatchObject({ blankClears: false, fillOnly: false, runAutomations: false });
    expect(planOf(draft({ runAutomations: true }))).toMatchObject({ runAutomations: true });
    expect(planOf(draft({ values: 'fillOnly' }))).toMatchObject({ blankClears: false, fillOnly: true });
  });
  it('opens again as it was left', () => {
    const plan = planOf(draft({ values: 'fillOnly', mapping: map(['Customer No', 'Customer_No__c']), savedMap: 'Fair list' })) as ImportPlan;
    expect(planOf(draftOf({ plan }))).toEqual(plan);
  });
  it('keeps the action but nothing else for another object', () => {
    expect(withObject(draft({ leadSource: 'Fair' }), 'Opportunity')).toEqual({ ...startDraft('Opportunity'), mode: 'upsert' });
  });
});

describe('the mapping', () => {
  it('gives a field to one column only', () => {
    expect(withField(map(['A', 'Phone'], ['B', null]), 'B', 'Phone')).toEqual(map(['A', null], ['B', 'Phone']));
    expect(withField(map(['A', 'Phone'], ['B', null]), 'A', null)).toEqual(map(['A', null], ['B', null]));
  });
  it('lays a saved mapping over the file by its headings, without fields that are gone', () => {
    expect(applySaved(map(['Customer No', 'Customer_No__c'], ['Fax', 'Fax'], ['Tel', 'Phone']), [column('customer_no'), column('Fax'), column('New')], fields.fields)).toEqual(map(['customer_no', 'Customer_No__c'], ['Fax', null], ['New', null]));
  });
  it('keeps the choices when the same file is read again, and starts new for another', () => {
    const before = map(['A', 'Phone'], ['B', null]);
    expect(keepMapping(before, [column('B', 'LastName'), column('A'), column('C', 'Customer_No__c')])).toEqual(map(['B', null], ['A', 'Phone'], ['C', 'Customer_No__c']));
    expect(keepMapping(before, [column('X', 'LastName')])).toEqual(map(['X', 'LastName']));
  });
  it('stops without the match field and warns about a required one', () => {
    expect(mapProblems(draft({ mapping: map(['Tel', 'Phone']) }), fields)).toEqual({ stop: ['Map a column to Customer No: the rows are matched by it.'], know: ['Last Name is required and no column is mapped to it, so new records will fail.'] });
    expect(mapProblems(draft({ mode: 'update', mapping: map(['Customer No', 'Customer_No__c']) }), fields).stop).toHaveLength(1);
    expect(mapProblems(draft({ mode: 'update', mapping: map(['Customer No', 'Customer_No__c'], ['Tel', 'Phone']) }), fields)).toEqual({ stop: [], know: [] });
  });
  it('tells which columns only a person may map', () => {
    expect(['status', 'Status', 'Phone', 'Tel'].map((c) => leftToPerson(c, fields.fields)?.label ?? null)).toEqual(['Status', 'Status', null, null]);
  });
  it('says why, and speaks of writing over only when there is something to write over', () => {
    expect(unmatchedWords('Stage', 'insert')).toBe("Choose the field yourself: Sales Suite doesn't fill Stage by itself.");
    for (const mode of ['update', 'upsert'] as const) expect(unmatchedWords('Stage', mode)).toContain('it would write over what is in Stage');
  });
  it('names what the first step still needs', () => {
    expect(Object.keys(chooseProblems(startDraft(), false))).toEqual(['object']);
    expect(Object.keys(chooseProblems({ ...startDraft('Lead'), mode: 'update' }, false))).toEqual(['matchField', 'file']);
    expect(chooseProblems(draft({}), true)).toEqual({});
  });
});

describe('the start', () => {
  const view = (more: Partial<ImportView>): ImportView => ({ id: '1', status: 'previewed', fileName: 'a.csv', rowCount: 2, columns: [], plan: null, counts: { create: 1, update: 0, unchanged: 0, skipped: 0, failed: 1 }, progress: 100, problems: [], canUndo: false, ...more });
  it('knows a file whose records were already made', () => {
    const plan = planOf(draft({ mode: 'insert', mapping: map(['Tel', 'Phone']) }))!;
    const done = view({ id: '0', status: 'done', plan });
    const found = (one: ImportView, mode: ImportDraft['mode'] = 'insert') => importedBefore(view({}), { object: 'Lead', mode }, [one])?.id ?? null;
    expect(found(done)).toBe('0');
    expect([found(done, 'upsert'), found({ ...done, status: 'undone' }), found({ ...done, rowCount: 3 }), found({ ...done, fileName: 'b.csv' }), found({ ...done, plan: { ...plan, object: 'Account' } }), found({ ...done, id: '1' })]).toEqual([null, null, null, null, null, null]);
  });
  it('needs a finished preview and something to import', () => {
    expect(mayStart(view({}), [])).toBe(true);
    expect(mayStart(view({ status: 'previewing' }), [])).toBe(false);
    expect(mayStart(view({ counts: { create: 0, update: 0, unchanged: 5, skipped: 0, failed: 1 } }), [])).toBe(false);
  });
  it('waits for a yes to each guarded field', () => {
    const asks = view({ needsConfirmation: [{ name: 'Status', label: 'Status' }] });
    expect(mayStart(asks, [])).toBe(false);
    expect(mayStart(asks, ['Status'])).toBe(true);
  });
});
