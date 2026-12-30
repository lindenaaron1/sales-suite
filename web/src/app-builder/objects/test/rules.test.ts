import { describe, expect, it } from 'vitest';
import { layoutInUse } from '../Assignment';
import { actionBody, actionDraft, actionProblems, layoutFields, standardLabel, urlProblem } from '../actions/model';
import { bodyOf, detailProblems, draftOf, linesLeftOut, replaceProblems, rowsFromLines, startDraft, summaryProblems, valuesProblem, withDefault } from '../fields/draft';
import { formulaIn, stepsOf } from '../fields/Wizard';
import { chosenValues, filterLogicProblem, operatorsOf, relativeOf, valueWords, withFilterField } from '../filters/rows';
import { insertAt, placeIn } from '../formula/FormulaEditor';
import { addSection, appendSlot, fieldsIn, moveSection, mustStay, newSlot, placeAction, placeSlot, removeSlot, setBehavior, startLayout, startSection, withColumns, type LayoutDraft } from '../layouts/model';
import { relatedChoices, withButtons } from '../layouts/related';
import { redo, startSteps, step, undo } from '../layouts/undo';
import { guidanceLength, stepsFor } from '../path/steps';

describe('a new field', () => {
  it('goes through the steps of its type', () => {
    expect(stepsOf('Text')).toEqual(['type', 'details', 'layouts']);
    expect(stepsOf('Formula')).toEqual(['type', 'result', 'formula', 'layouts']);
    expect(stepsOf('Lookup')).toEqual(['type', 'related', 'details', 'layouts', 'lists']);
    expect(stepsOf('Summary')).toEqual(['type', 'details', 'summary', 'layouts']);
  });

  it('is saved in the shape the server reads', () => {
    const text = { ...startDraft('Text', { label: 'Second phone note', name: 'Second_phone_note' }), length: '80', required: true, unique: true };
    expect(bodyOf(text)).toEqual({ label: 'Second phone note', type: 'Text', length: 80, required: true, unique: true, caseSensitive: false });
    const money = { ...startDraft('Currency', { label: 'Fee', name: 'Fee' }), digits: '16', scale: '2' };
    expect(bodyOf(money)).toEqual({ label: 'Fee', type: 'Currency', precision: 18, scale: 2 });
    const formula = { ...startDraft('Formula', { label: 'Per person', name: 'Per_person' }), resultKind: 'Number' as const, scale: '1', formula: 'Seats__c / 2', blankAsZero: false };
    expect(bodyOf(formula)).toEqual({ label: 'Per person', type: 'Number', precision: 18, scale: 1, formula: 'Seats__c / 2', formulaTreatBlanksAs: 'BlankAsBlank' });
    const pick = { ...startDraft('Picklist', { label: 'Mood', name: 'Mood' }), values: withDefault(rowsFromLines('Good\n\nBad\nGood'), null) };
    expect(bodyOf(pick)['valueSet']).toEqual({ restricted: true, valueSetDefinition: { sorted: false, value: [{ valueName: 'Good', label: 'Good', default: false }, { valueName: 'Bad', label: 'Bad', default: false }] } });
  });

  it('keeps cents from the start, when it holds money or a percentage', () => {
    for (const kind of ['Currency', 'Percent'] as const) expect(bodyOf(startDraft(kind, { label: 'Fee', name: 'Fee' }))).toEqual({ label: 'Fee', type: kind, precision: 18, scale: 2 });
    expect(bodyOf(startDraft('Number', { label: 'Seats', name: 'Seats' }))).toMatchObject({ precision: 18, scale: 0 });
  });

  it('says what is missing', () => {
    expect(detailProblems(startDraft('Text'))).toEqual({ label: 'Complete this field.', name: 'Complete this field.', length: 'Complete this field.' });
    expect(detailProblems({ ...startDraft('Text', { label: 'Room', name: 'Room' }), length: '300' }, { taken: new Set(['room__c']) })).toEqual({ name: 'There is already a field named Room__c on this object.', length: 'Enter a whole number from 1 to 255.' });
    expect(detailProblems({ ...startDraft('Number', { label: 'N', name: 'N' }), digits: '16', scale: '4' }).scale).toMatch(/18 at most/);
    expect(detailProblems({ ...startDraft('AutoNumber', { label: 'N', name: 'N' }), displayFormat: 'No.' }).displayFormat).toMatch(/number place/);
    expect(summaryProblems({ ...startDraft('Summary'), summaryOf: 'Task.WhoId', summaryOperation: 'sum' })).toEqual({ summaryField: 'Select the field to aggregate.' });
    expect(valuesProblem(rowsFromLines('A\nB'), false)).toBeNull();
    expect(valuesProblem(rowsFromLines('A;B'), true)).toMatch(/semicolon/);
    expect(linesLeftOut('Done\ndone\n Painted\nPainted\nNew', rowsFromLines('new'))).toEqual(['done', 'Painted', 'New']);
  });

  it('has the server judge a formula in the step where it is typed', () => {
    expect(formulaIn('details', { ...startDraft('Number'), defaultValue: ' "x" ' })).toEqual({ field: 'defaultValue', check: { source: ' "x" ', kind: 'defaultValue', resultType: 'double', blankAsZero: false } });
    expect(formulaIn('details', startDraft('Number'))).toBeNull();
    expect(formulaIn('details', startDraft('Checkbox'))).toBeNull();
    expect(formulaIn('formula', { ...startDraft('Formula'), resultKind: 'Text', formula: 'City' })).toMatchObject({ field: 'formula', check: { kind: 'formulaField', resultType: 'string' } });
    expect(formulaIn('layouts', { ...startDraft('Number'), defaultValue: '1' })).toBeNull();
  });

  it('says what the replacing of a value lacks', () => {
    expect(replaceProblems('', null, false)).toEqual({ from: 'Complete this field.', to: 'Select a value.' });
    expect(replaceProblems('Low', 'Low', false).to).toMatch(/another value/);
    expect([replaceProblems('Low', null, true), replaceProblems('Low ', 'Low', false)]).toEqual([{}, {}]);
  });

  it('keeps what the Builder has no box for', () => {
    const before = { label: 'Mood', type: 'Picklist', trackHistory: true, valueSet: { controllingField: 'Status', valueSettings: [{ valueName: 'Good' }], valueSetDefinition: { sorted: false, value: [{ valueName: 'Good', label: 'Good', default: false, color: '#ff0000' }] } } };
    expect(bodyOf(draftOf('Mood__c', 'Mood', before), before)).toMatchObject({ trackHistory: true, valueSet: { controllingField: 'Status', valueSettings: [{ valueName: 'Good' }], valueSetDefinition: { value: [{ color: '#ff0000' }] } } });
  });
});

describe('filters', () => {
  it('offers the operators of the type, and keeps the one that still fits', () => {
    expect(operatorsOf('boolean')).toEqual(['equals', 'notEqual']);
    expect(operatorsOf('string')).toContain('startsWith');
    expect(operatorsOf('multipicklist')).toContain('includes');
    expect(withFilterField({ field: 'City', operation: 'contains', value: 'x' }, 'Seats__c', 'currency')).toEqual({ field: 'Seats__c', operation: 'equals', value: '' });
    expect(withFilterField({ field: 'City', operation: 'notEqual', value: 'x' }, 'Is_Customer', 'boolean')).toEqual({ field: 'Is_Customer', operation: 'notEqual', value: 'True' });
  });
  it('reads values and moving days', () => {
    expect(chosenValues('New, Yes, please,Won', ['New', 'Yes, please', 'Won'])).toEqual(['New', 'Yes, please', 'Won']);
    expect(relativeOf('LAST_N_DAYS:30')).toEqual({ key: 'LAST_N_DAYS', days: 30 });
    expect(relativeOf('2026-12-31')).toBeNull();
    expect(valueWords(undefined, '')).toBe('blank');
  });
  it('checks the logic', () => {
    expect(filterLogicProblem('1 AND (2 OR 3)', 3)).toBeNull();
    expect(filterLogicProblem('1 AND 4', 3)).not.toBeNull();
    expect(filterLogicProblem(null, 0)).toBeNull();
  });
});

describe('a layout', () => {
  const section = startSection('Information');
  const layout: LayoutDraft = { sections: [section], actions: [], lists: [] };
  const a = newSlot('Company', 'Required');
  const b = newSlot('City');
  const names = (d: LayoutDraft): unknown => d.sections.map((s) => s.columns.map((c) => c.map((x) => x.field)));

  it('takes fields where they are dropped, once', () => {
    let d = appendSlot(appendSlot(layout, a), b);
    expect(names(d)).toEqual([[['Company'], ['City']]]);
    d = placeSlot(d, b, section.id, 0, 0);
    expect(names(d)).toEqual([[['City', 'Company'], []]]);
    d = placeSlot(d, b, section.id, 0, 2);
    expect(names(d)).toEqual([[['Company', 'City'], []]]);
    expect(names(removeSlot(d, a.id))).toEqual([[['City'], []]]);
    expect(setBehavior(d, b.id, 'Readonly').sections[0]!.columns[0]![1]!.behavior).toBe('Readonly');
    expect([...fieldsIn(d)]).toEqual(['Company', 'City']);
  });
  it('starts with the name and every field that always needs a value', () => {
    const field = (name: string, more: object = {}) => ({ object: 'Room__c', name, label: name, type: 'string', custom: true, createable: true, updateable: true, ...more }) as never;
    const fields = [
      field('Size__c', { type: 'double' }), field('OwnerId', { type: 'reference', required: true }), field('Floor__c', { required: true }), field('Place__c', { type: 'location', required: true }),
      field('Place__Latitude__s', { type: 'double', required: true }), field('Place__Longitude__s', { type: 'double', required: true }), field('Name', { required: true }),
    ];
    const d = startLayout({ fields, nameField: 'Name' });
    expect(names(d)).toEqual([[['Name', 'Place__c'], ['Floor__c']]]);
    expect(d.sections[0]!.columns.flat().every((s) => s.behavior === 'Required')).toBe(true);
    expect(names(startLayout({ fields: [field('Name', { type: 'autonumber', createable: false, updateable: false })], nameField: 'Name' }))).toEqual([[['Name'], []]]);
    expect(mustStay({ name: 'OwnerId', type: 'reference', required: true })).toBe(false);
    expect(mustStay({ name: 'Name', type: 'name' })).toBe(true);
  });
  it('moves sections and actions, and keeps every field when it goes to one column', () => {
    const other = startSection('More');
    const d = addSection(appendSlot(appendSlot(layout, a), b), other, 1);
    expect(moveSection(d, other.id, 0).sections.map((s) => s.label)).toEqual(['More', 'Information']);
    expect(withColumns(d.sections[0]!, 1).columns.map((c) => c.map((x) => x.field))).toEqual([['Company', 'City']]);
    const actions = placeAction(placeAction(d, { name: 'Edit', type: 'StandardButton' }, 0), { name: 'Lead.Mark_Hot', type: 'QuickAction' }, 0);
    expect(placeAction(actions, actions.actions[0]!, 2).actions.map((x) => x.name)).toEqual(['Edit', 'Lead.Mark_Hot']);
  });
  it('offers related lists of records people know, each once', () => {
    const child = (object: string, field: string) => ({ object, field, relationshipName: null });
    const objects = [['Note', 'Notes'], ['FeedItem', 'Posts'], ['OpportunityContactRole', 'Opportunity Contact Roles'], ['Delivery_Plan__c', 'Delivery Plans']].map(([name, labelPlural]) => ({ name, labelPlural })) as never;
    const labels = (name: string) => relatedChoices({ name, childRelationships: [child('Note', 'ParentId'), child('FeedItem', 'ParentId'), child('OpportunityContactRole', 'OpportunityId'), child('Delivery_Plan__c', 'Lead__c')] } as never, objects).map((c) => c.label);
    expect(labels('Opportunity')).toEqual(['Activity History', 'Contact Roles', 'Delivery Plans', 'Field History', 'Files', 'Notes', 'Open Activities', 'Stage History']);
    expect(labels('Contact')).toContain('Opportunity Contact Roles');
  });
  it('keeps which buttons of a related list are off, and names it does not know', () => {
    const list = { relatedList: 'Contact.AccountId', fields: ['Name'], excludeButtons: ['MailMerge'] };
    expect(withButtons(list, [], ['Contact.Tell_them'])).toEqual({ ...list, excludeButtons: ['MailMerge', 'New'], customButtons: ['Contact.Tell_them'] });
    expect(withButtons({ relatedList: 'RelatedNoteList', excludeButtons: ['New'] }, ['New'], [])).toEqual({ relatedList: 'RelatedNoteList' });

  });
  it('goes back and forth', () => {
    const s = step(step(startSteps(1), 2), 3);
    expect(undo(undo(s)).now).toBe(1);
    expect(redo(undo(s)).now).toBe(3);
    expect(redo(step(undo(s), 9)).now).toBe(9);
    expect(step(s, 3)).toBe(s);
  });
});

describe('actions and buttons', () => {
  it('saves the parts that belong to the type only', () => {
    const flow = { ...actionDraft('Send it', 'Send_it', { type: 'Flow', flowDefinition: 'Any_Flow' }, 'Lead'), targetObject: 'Task' };
    expect(actionBody(flow, 'Lead', null)).toEqual({ label: 'Send it', type: 'Flow', flowDefinition: 'Any_Flow' });
    const create = actionDraft('New task', 'New_task', { type: 'Create', targetObject: 'Task', targetParentField: 'WhoId', fieldOverrides: [{ field: 'Subject', literalValue: 'Call' }, { field: 'ActivityDate', formula: 'TODAY()' }] }, 'Lead');
    expect(actionBody(create, 'Lead', null)).toMatchObject({ targetObject: 'Task', targetParentField: 'WhoId', fieldOverrides: [{ field: 'Subject', literalValue: 'Call' }, { field: 'ActivityDate', formula: 'TODAY()' }] });
  });
  it('keeps the layout and the values of a Log a Call action', () => {
    const body = {
      type: 'LogACall', targetObject: 'Task', targetParentField: 'WhoId', fieldOverrides: [{ field: 'Subject', literalValue: 'Call' }],
      quickActionLayout: { layoutSectionStyle: 'OneColumn', quickActionLayoutColumns: [{ quickActionLayoutItems: [{ field: 'Subject', uiBehavior: 'Required' }, { field: 'Description', uiBehavior: 'Edit' }] }] },
    };
    expect(actionBody(actionDraft('Log a Call', 'LogACall', body, 'Task'), 'Task', body)).toEqual({ label: 'Log a Call', ...body });
    expect(actionDraft('Log a Call', 'Log_it', { type: 'LogACall' }, 'Lead').targetObject).toBe('Task');
  });
  it('places Attendees like a field in the layout of a new event, and nowhere else', () => {
    const fields = [{ name: 'Subject', label: 'Subject' }] as never;
    expect(layoutFields('Event', fields).map((f) => f.label)).toEqual(['Subject', 'Attendees']);
    expect(layoutFields('Task', fields)).toBe(fields);
    const body = { type: 'Create', targetObject: 'Event', quickActionLayout: { layoutSectionStyle: 'OneColumn', quickActionLayoutColumns: [{ quickActionLayoutItems: [{ field: 'Attendees', uiBehavior: 'Edit' }] }] } };
    const draft = actionDraft('New Event', 'NewEvent', body, 'Event');
    expect(actionProblems(draft)).toEqual({});
    expect(actionBody(draft, 'Event', body)).toEqual({ label: 'New Event', ...body });
  });
  it('says what is missing', () => {
    const d = actionDraft('', '', { type: 'Create' }, 'Lead');
    expect(actionProblems({ ...d, targetObject: null, presets: [{ field: 'City', how: 'formula', value: '' }] })).toEqual({ label: 'Complete this field.', targetObject: 'Complete this field.', presets: 'Every predefined value needs a field and a value.' });
    expect(standardLabel('New [Record]', 'Task')).toBe('New Task');
  });
  it('opens web addresses, pages of Sales Suite and merge fields, and no script', () => {
    for (const url of ['https://example.com/{!Lead.Id}', '/sales', '{!Lead.Website}']) expect(urlProblem(url)).toBeNull();
    for (const url of ['javascript:alert(1)', '//example.com', 'example.com', '']) expect(urlProblem(url)).not.toBeNull();
    for (const url of ['tel:{!Lead.Phone}', ' TEL:+15555550100', 'sms:5555550100']) expect(urlProblem(url)).toContain('click the phone number');
    for (const url of ['mailto:a@example.com', ' MAILTO:{!Lead.Email}']) expect(urlProblem(url)).toContain('Email window');
  });
});

describe('the page layout in use', () => {
  const layout = (name: string, label: string, activeVersion: number | null = 1) => ({ name: `Lead.${name}`, label, activeVersion });
  it('is the one the object names, else the first active one by label', () => {
    const layouts = [layout('Lead Layout', 'Lead Layout'), layout('Other', 'A first layout'), layout('Old', 'A', null)];
    expect(layoutInUse('Lead Layout', layouts)).toBe('Lead Layout');
    expect(layoutInUse('Gone', layouts)).toBe('Other');
    expect(layoutInUse('Old', layouts)).toBe('Other');
    expect(layoutInUse(undefined, [])).toBeNull();
  });
});

describe('small things', () => {
  it('puts words in at the cursor, and says where a position is', () => {
    expect(insertAt('IF(, 1)', 3, 3, 'City')).toEqual({ text: 'IF(City, 1)', cursor: 7 });
    expect(placeIn('a\nbcd', 4)).toBe('Line 2, column 3');
  });
  it('makes a step for each active value and counts what people read', () => {
    const field = { picklist: [{ value: 'New', label: 'New' }, { value: 'Old', label: 'Old', active: false }, { value: 'Won', label: 'Closed Won' }] } as never;
    expect(stepsFor(field, [{ picklistValueName: 'Won', info: '<p>Well done</p>' }])).toEqual([{ picklistValueName: 'New', label: 'New' }, { picklistValueName: 'Won', info: '<p>Well done</p>', label: 'Closed Won' }]);
    expect(guidanceLength('<p>A &amp; B</p>')).toBe(5);
  });
});
