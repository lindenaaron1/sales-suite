import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lead } from '../support/platform.js';
import { automation, flow, lit, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
beforeAll(async () => { p = await automation(); });
afterAll(() => p.db.close());
const due = () => p.engine.runDue(p.ctx('job'), { user: async () => p.ctx().user });
const at = (iso: string) => { p.clock.now = new Date(iso); };
const task = (subject: string) => ({ object: 'Task', inputAssignments: [{ field: 'Subject', value: lit(subject) }] });
const subjects = async (start: string) => (await p.rows('Task', ['Subject'])).map((r) => String(r['Subject'])).filter((s) => s.startsWith(start));
const daily = (city: string, extra: object = {}) => ({
  connector: to('First'), object: 'Lead', triggerType: 'Scheduled', filters: [{ field: 'City', operator: 'EqualTo', value: lit(city) }],
  schedule: { frequency: 'Daily', startDate: '2026-12-01', startTime: '13:00:00.000Z' }, ...extra,
}) as never;

describe('scheduled automations', () => {
  it('one record that fails takes nothing from the others', async () => {
    at('2026-12-21T17:00:00Z');
    for (let i = 0; i < 5; i += 1) await p.records.create(p.ctx(), 'Lead', lead(`Sch ${i}`, { City: 'Sched' }));
    await p.use(flow('Sched', {
      start: daily('Sched'),
      decisions: [{ name: 'First', rules: [{ name: 'IsBad', conditions: [when('$Record.Company', 'EqualTo', 'Sch 3')], connector: to('Fail') }], defaultConnector: to('Good') }],
      recordCreates: [{ name: 'Fail', object: 'Lead', inputAssignments: [{ field: 'LastName', value: lit('X') }, { field: 'Company', value: lit('Y') }, { field: 'Status', value: lit('Visit planned') }] },
        { name: 'Good', ...task('Sched {!$Record.Company}') }],
    }));
    at('2026-12-21T19:05:00Z');
    expect(await due()).toBe(1);
    expect(await subjects('Sched')).toEqual(['Sched Sch 0', 'Sched Sch 1', 'Sched Sch 2', 'Sched Sch 4']);
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'Sched' })).toHaveLength(1);
    await p.off('Sched');
  });

  it('each batch of 200 has limits of its own', async () => {
    at('2026-12-22T17:00:00Z');
    await p.records.saveMany(p.ctx('import'), 'Lead', Array.from({ length: 601 }, (_, i) => ({ values: lead(`Many ${i}`, { City: 'Many' }) })));
    const gets = Array.from({ length: 26 }, (_, i) => ({ name: i === 0 ? 'First' : `G${i}`, object: 'User', getFirstRecordOnly: true, connector: to(i === 25 ? 'T' : `G${i + 1}`) }));
    await p.use(flow('Many', { start: daily('Many'), recordLookups: gets, recordUpdates: [{ name: 'T', inputReference: '$Record', inputAssignments: [{ field: 'State', value: lit('Illinois') }] }] } as never));
    at('2026-12-22T19:05:00Z');
    expect(await due()).toBe(1);
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'Many' })).toEqual([]);
    expect(await p.records.count(p.ctx(), { object: 'Lead', filters: [{ field: 'State', operator: 'equals', value: 'Illinois' }, { field: 'City', operator: 'equals', value: 'Many' }] } as never)).toBe(601);
    await p.off('Many');
  });

  it('a start formula may go through a lookup', async () => {
    at('2026-12-23T17:00:00Z');
    const a = await p.records.create(p.ctx(), 'Account', { Name: 'Through' });
    const o = { AccountId: a.id, StageName: 'Prospecting', CloseDate: '2027-01-01' };
    await p.records.create(p.ctx(), 'Opportunity', { Name: 'Yes', ...o });
    await p.records.create(p.ctx(), 'Opportunity', { Name: 'No', ...o, AccountId: null });
    await p.use(flow('Thru', { start: daily('', { object: 'Opportunity', filters: [], filterFormula: "{!$Record.Account.Name} = 'Through'" }), recordCreates: [{ name: 'First', ...task('Thru {!$Record.Name}') }] } as never));
    at('2026-12-23T19:05:00Z');
    expect(await due()).toBe(1);
    expect(await subjects('Thru')).toEqual(['Thru Yes']);
    await p.off('Thru');
  });

  it('does not run for a time that was over when it was switched on', async () => {
    at('2026-12-24T20:00:00Z');
    await p.use(flow('Late', { start: { connector: to('First'), triggerType: 'Scheduled', schedule: { frequency: 'Daily', startDate: '2026-12-01', startTime: '13:00:00.000Z' } } as never, recordCreates: [{ name: 'First', ...task('Late') }] }));
    expect([await due(), await subjects('Late')]).toEqual([0, []]);
    // The computer is off on the 25th at 13:00 and on again on the 26th in the morning.
    at('2026-12-26T14:00:00Z');
    expect([await due(), await subjects('Late')]).toEqual([1, ['Late']]);
    await p.off('Late');
    at('2027-02-01T20:00:00Z');
    await p.designs.activate(p.ctx('builder'), { kind: 'flow', name: 'Late' });
    expect([await due(), await subjects('Late')]).toEqual([0, ['Late']]);
    await p.off('Late');
  });

  it('knows since when it is on, also when it was saved and switched on in one step', async () => {
    at('2027-02-10T20:00:00Z');
    const body = { processType: 'AutoLaunchedFlow', start: { connector: to('First'), triggerType: 'Scheduled', schedule: { frequency: 'Daily', startDate: '2026-12-01', startTime: '13:00:00.000Z' } }, recordCreates: [{ name: 'First', ...task('Step') }] } as never;
    const made = await p.designs.save(p.ctx('builder'), { kind: 'flow', name: 'Step', label: 'Step', body, baseVersion: null });
    at('2027-02-12T20:00:00Z');
    const saved = await p.designs.save(p.ctx('builder'), { kind: 'flow', name: 'Step', label: 'Step 2', body, baseVersion: made.version, activate: true });
    expect([saved.activeVersion, await due(), await subjects('Step')]).toEqual([saved.version, 0, []]);
    // Off over the next time; before the check, another version takes its place: the missed time is still made up.
    at('2027-02-13T20:00:00Z');
    await p.designs.save(p.ctx('builder'), { kind: 'flow', name: 'Step', label: 'Step 3', body, baseVersion: saved.version, activate: true });
    expect([await due(), await subjects('Step')]).toEqual([1, ['Step']]);
    await p.off('Step');
  });
});

describe('a path around a date', () => {
  it('leaves out what is over when its date is in the past, for new and changed records alike, and says so once', async () => {
    at('2027-03-01T20:00:00Z');
    const deal = (Name: string, CloseDate: string) => ({ Name, StageName: 'Prospecting', CloseDate });
    const before = await p.records.create(p.ctx(), 'Opportunity', deal('Before', '2027-03-20'));
    at('2027-04-01T20:00:00Z');
    await p.use(flow('Around', {
      start: { object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', scheduledPaths: [{ name: 'P', label: 'A day before', offsetNumber: -1, offsetUnit: 'Days', timeSource: 'RecordField', recordField: 'CloseDate', connector: to('T') }] },
      recordCreates: [{ name: 'T', ...task('Around {!$Record.Name}') }],
    } as never));
    await p.records.saveMany(p.ctx('import'), 'Opportunity', ['2021-01-01', '2022-01-01', '2027-04-02', '2027-05-01'].map((day) => ({ values: deal(day, day) })));
    await p.records.update(p.ctx(), 'Opportunity', before.id, { Name: 'Before 2' });
    await due();
    // The path of a deal that closes tomorrow began today at midnight, less than a day before it came in.
    expect(await subjects('Around')).toEqual(['Around 2027-04-02']);
    await p.engine.idle();
    const said = await p.engine.failures(p.ctx(), { flow: 'Around' });
    expect(said.map((f) => [f.kind, f.recordId, f.message.slice(0, 51)])).toEqual([
      ['path', null, 'The path "A day before" was left out for 2 records:']]);
    at('2027-05-10T20:00:00Z');
    await due();
    const later = await p.records.create(p.ctx(), 'Opportunity', deal('Moved', '2027-08-01'));
    at('2027-05-20T20:00:00Z');
    await p.records.update(p.ctx(), 'Opportunity', later.id, { CloseDate: '2027-05-15' });
    await due();
    expect(await subjects('Around')).toEqual(['Around 2027-04-02', 'Around 2027-05-01']);
    await p.engine.idle();
    expect((await p.engine.failures(p.ctx(), { flow: 'Around' })).filter((f) => f.recordId !== null).map((f) => [f.recordId, f.message])).toEqual([[later.id, expect.stringContaining('its date is in the past')]]);
    await p.off('Around');
  });

  it('runs at once for a date that is still to come, also when its own time was over days ago', async () => {
    const path = (name: string, days: number) => ({ name, label: name, offsetNumber: days, offsetUnit: 'Days', timeSource: 'RecordField', recordField: 'CloseDate', connector: to('T') });
    at('2027-06-01T20:00:00Z');
    await p.use(flow('Soon', {
      start: { object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', scheduledPaths: [path('P', -5)] },
      recordCreates: [{ name: 'T', ...task('Soon {!$Record.Name}') }],
    } as never));
    const deal = (Name: string, CloseDate: string) => ({ Name, StageName: 'Prospecting', CloseDate });
    const old = await p.records.create(p.ctx(), 'Opportunity', deal('Old', '2027-09-01'));
    at('2027-06-10T20:00:00Z');
    await p.records.create(p.ctx(), 'Opportunity', deal('New', '2027-06-11'));
    await p.records.update(p.ctx(), 'Opportunity', old.id, { CloseDate: '2027-06-11' });
    await due();
    expect((await subjects('Soon')).sort()).toEqual(['Soon New', 'Soon Old']);
    await p.off('Soon');
  });

  it('runs once for a record and a date, however often the record is changed until the date has passed', async () => {
    at('2027-06-20T20:00:00Z');
    const path = { name: 'P', label: 'P', offsetNumber: -5, offsetUnit: 'Days', timeSource: 'RecordField', recordField: 'CloseDate', connector: to('T') };
    const start = { object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', scheduledPaths: [path] };
    await p.use(flow('Once', { start: { ...start, filters: [{ field: 'StageName', operator: 'NotEqualTo', value: lit('Closed Lost') }] }, recordCreates: [{ name: 'T', ...task('Once {!$Record.Name}') }] } as never));
    const change = async (id: string, values: object) => { await p.records.update(p.ctx(), 'Opportunity', id, values as never); await due(); };
    const deal = (Name: string, CloseDate: string) => p.records.create(p.ctx(), 'Opportunity', { Name, StageName: 'Prospecting', CloseDate });
    const [a, b] = [await deal('A', '2027-07-20'), await deal('B', '2027-06-23')];
    await due();
    for (const Amount of [1, 2]) await change(b.id, { Amount });
    expect(await subjects('Once')).toEqual(['Once B']);
    at('2027-07-15T21:00:00Z');
    await due();
    for (const day of ['16', '17', '18']) { at(`2027-07-${day}T15:00:00Z`); await change(a.id, { Amount: Number(day) }); }
    expect(await subjects('Once')).toEqual(['Once A', 'Once B']);
    // Another date is another time to run, and so is a record that meets the conditions anew.
    await change(a.id, { CloseDate: '2027-07-21' });
    await change(a.id, { Amount: 4 });
    expect(await subjects('Once')).toEqual(['Once A', 'Once A', 'Once B']);
    await change(a.id, { StageName: 'Closed Lost' });
    await change(a.id, { StageName: 'Prospecting' });
    await change(a.id, { Amount: 5 });
    expect(await subjects('Once')).toEqual(['Once A', 'Once A', 'Once A', 'Once B']);
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'Once' })).toEqual([]);
    const kept = async () => (await p.db.query('SELECT record_id FROM crm_flow_paths_run ORDER BY 1')).rows.length;
    expect(await kept()).toBeGreaterThan(0);
    at('2027-07-25T00:00:00Z');
    await p.engine.purge(p.ctx('job'));
    expect(await kept()).toBe(0);
    await p.off('Once');
  });

  it('gets another chance at the next change of the record when it failed', async () => {
    at('2027-06-20T20:00:00Z');
    await p.use(flow('Fails', {
      start: { object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', scheduledPaths: [{ name: 'P', label: 'P', offsetNumber: -5, offsetUnit: 'Days', timeSource: 'RecordField', recordField: 'CloseDate', connector: to('Fail') }] },
      recordCreates: [{ name: 'Fail', object: 'Lead', inputAssignments: [{ field: 'LastName', value: lit('X') }, { field: 'Company', value: lit('Y') }, { field: 'Status', value: lit('Visit planned') }] }],
    } as never));
    const { id } = await p.records.create(p.ctx(), 'Opportunity', { Name: 'F', StageName: 'Prospecting', CloseDate: '2027-06-23' });
    await due();
    await p.records.update(p.ctx(), 'Opportunity', id, { Amount: 1 });
    await due();
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'Fails' })).toHaveLength(2);
    await p.off('Fails');
  });

  it('still runs late when the program was off and the record is changed first', async () => {
    at('2027-07-01T20:00:00Z');
    await p.use(flow('Off', {
      start: { object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', scheduledPaths: [{ name: 'P', label: 'P', offsetNumber: 1, offsetUnit: 'Days', timeSource: 'RecordField', recordField: 'CloseDate', connector: to('T') }] },
      recordCreates: [{ name: 'T', ...task('Off {!$Record.Name}') }],
    } as never));
    const { id } = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Asleep', StageName: 'Prospecting', CloseDate: '2027-07-02' });
    at('2027-07-20T20:00:00Z');
    await p.records.update(p.ctx(), 'Opportunity', id, { Name: 'Awake' });
    await due();
    // It ran once: a later change of the old deal sets off nothing more.
    await p.records.update(p.ctx(), 'Opportunity', id, { Name: 'Again' });
    await due();
    expect(await subjects('Off')).toEqual(['Off Awake']);
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'Off' })).toEqual([]);
    await p.off('Off');
  });
});

describe('start conditions', () => {
  it('compare text as a schedule and a filter for records do', async () => {
    const start = (value: string, more: object = {}) => ({ object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: to('T'), filters: [{ field: 'City', operator: 'EqualTo', value: lit(value) }], ...more }) as never;
    await p.use(flow('Low', { start: start('oldtown'), recordCreates: [{ name: 'T', ...task('Low {!$Record.Company}') }] }), flow('None', { start: start(''), recordCreates: [{ name: 'T', ...task('None {!$Record.Company}') }] }),
      flow('Turn', { start: start('oldtown', { recordTriggerType: 'Update', doesRequireRecordChangedToMeetCriteria: true }), recordCreates: [{ name: 'T', ...task('Turn {!$Record.City}') }] }));
    const one = await p.records.create(p.ctx(), 'Lead', lead('Capital', { City: 'Oldtown' }));
    await p.records.create(p.ctx(), 'Lead', lead('Nowhere', { City: null as never }));
    expect([await subjects('Low'), await subjects('None')]).toEqual([['Low Capital'], ['None Nowhere']]);
    await p.records.update(p.ctx(), 'Lead', one.id, { City: 'OLDTOWN' });
    expect(await subjects('Turn')).toEqual([]);
    await p.records.update(p.ctx(), 'Lead', one.id, { City: 'Elsewhere' });
    await p.records.update(p.ctx(), 'Lead', one.id, { City: 'OldTown' });
    expect(await subjects('Turn')).toEqual(['Turn OldTown']);
    await p.off('Low', 'None', 'Turn');
  });
});
