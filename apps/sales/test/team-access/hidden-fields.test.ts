import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import type { FlowRunView } from '@sales-suite/platform/automation';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** A field that is hidden from a role, in an automation that one of its people clicks through. Reps don't see what a deal is worth. */
let world: TeamWorld;
let deal: string;

const text = (stringValue: string) => ({ stringValue });
const to = (targetReference: string) => ({ targetReference });
const named = { filterLogic: 'and', filters: [{ field: 'Name', operator: 'EqualTo', value: text('Hidden sum deal') }] };
const flow = (name: string, body: object) => ({ kind: 'flow' as const, name, label: name.replaceAll('_', ' '), active: true, body: { status: 'Active', ...body } as JsonObject });

const SHOW = flow('Show_Deal', {
  processType: 'Flow', start: { connector: to('Get_It') }, variables: [{ name: 'kept', dataType: 'Currency', scale: 2 }],
  recordLookups: [{ name: 'Get_It', label: 'Get it', object: 'Opportunity', ...named, getFirstRecordOnly: true, storeOutputAutomatically: true, connector: to('Keep') }],
  assignments: [{ name: 'Keep', label: 'Keep', assignmentItems: [{ assignToReference: 'kept', operator: 'Assign', value: { elementReference: 'Get_It.Amount' } }], connector: to('Tell') }],
  screens: [{ name: 'Tell', label: 'Tell', connector: to('Mark'), fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: '{!Get_It.Name} is worth {!Get_It.Amount}, kept {!kept}.' }] }],
  recordUpdates: [{ name: 'Mark', label: 'Mark', object: 'Opportunity', ...named, inputAssignments: [{ field: 'NextStep', value: text('Call them') }] }],
});
/** The server's own work after the person's save: it reads the field all the same. */
const COPY = flow('Copy_Sum', {
  processType: 'AutoLaunchedFlow', start: { object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', connector: to('Copy') },
  formulas: [{ name: 'fSum', dataType: 'String', expression: '"Sum " & TEXT({!$Record.Amount})' }],
  recordUpdates: [{ name: 'Copy', label: 'Copy', inputReference: '$Record', inputAssignments: [{ field: 'Description', value: { elementReference: 'fSum' } }] }],
});
/** A screen starts with the sum, and the next step saves what the screen holds. */
const KEEP = flow('Keep_Deal', {
  processType: 'Flow', start: { connector: to('Get_It') },
  recordLookups: [{ name: 'Get_It', label: 'Get it', object: 'Opportunity', ...named, getFirstRecordOnly: true, storeOutputAutomatically: true, connector: to('Ask') }],
  screens: [{ name: 'Ask', label: 'Ask', connector: to('Save'), fields: [{ name: 'Sum', fieldType: 'InputField', dataType: 'Currency', scale: 2, defaultValue: { elementReference: 'Get_It.Amount' } }] }],
  recordUpdates: [{ name: 'Save', label: 'Save', object: 'Opportunity', ...named, inputAssignments: [{ field: 'Amount', value: { elementReference: 'Sum' } }, { field: 'NextStep', value: text('Asked') }] }],
});

const start = (who: Person): Promise<FlowRunView> => world.as(who).good('POST', '/flows/Show_Deal/start', { recordId: null });
const said = (view: FlowRunView): string => (view.screen!['fields'] as { fieldText: string }[])[0]!.fieldText;

beforeAll(async () => {
  world = await teamWorld();
  const ada = world.as('ada');
  const amount = await ada.good('GET', '/builder/designs/field/Opportunity.Amount');
  await ada.good('PUT', '/builder/designs/field/Opportunity.Amount', { label: amount.label, body: { ...amount.body, access: { rep: 'hidden' } }, baseVersion: amount.version });
  await world.core.platform.designs.seed(world.core.systemContext('migration'), [SHOW, COPY, KEEP], { existing: 'replace' });
  deal = await world.make('Opportunity', { Name: 'Hidden sum deal', StageName: 'Prospecting', CloseDate: '2027-03-31', Amount: 987654 }, 'a1');
}, 180_000);
afterAll(() => world.close());

describe('a field that is hidden from a role', () => {
  it('is not on the record of somebody with that role, and is there for the manager above', async () => {
    expect((await world.as('a1').good('GET', `/records/Opportunity/${deal}`)).values).not.toHaveProperty('Amount');
    expect((await world.as('ma').good('GET', `/records/Opportunity/${deal}`)).values.Amount).toBe(987654);
  });

  it('is blank in an automation that such a person clicks through: its value, a copy of it, nothing of it is shown', async () => {
    const view = await start('a1');
    expect(JSON.stringify(view)).not.toMatch(/987[,.]?654/);
    expect(said(view)).toBe('Hidden sum deal is worth , kept .');
    expect(said(await start('ma'))).toBe('Hidden sum deal is worth 987654, kept 987654.');
  });

  it('is still read by what the person\'s save sets off, which is the server\'s own work', async () => {
    const view = await start('a1');
    const done = await world.as('a1').good<FlowRunView>('POST', `/flows/runs/${view.runId}/next`, { step: view.step, values: {} });
    expect(JSON.stringify(done)).not.toMatch(/987[,.]?654/);
    const { values } = await world.as('ada').good('GET', `/records/Opportunity/${deal}?fields=NextStep,Description,Amount`);
    expect(values).toMatchObject({ NextStep: 'Call them', Amount: 987654 });
    expect(values.Description).toMatch(/^Sum 987654/);
  });

  it('is left as it is when such a person clicks through an automation that saves into it what a screen holds', async () => {
    const through = async (who: Person, values: object): Promise<unknown> => {
      const view = await world.as(who).good<FlowRunView>('POST', '/flows/Keep_Deal/start', { recordId: null });
      const done = await world.as(who).good<FlowRunView>('POST', `/flows/runs/${view.runId}/next`, { step: view.step, values });
      expect(done.failure ?? null, who).toBeNull();
      return (await world.as('ada').good('GET', `/records/Opportunity/${deal}?fields=Amount,NextStep`)).values;
    };
    await world.as('ada').good('PATCH', `/records/Opportunity/${deal}`, { values: { NextStep: 'Before' } });
    expect(await through('a1', {})).toMatchObject({ Amount: 987654, NextStep: 'Asked' });
    // The manager above sees the sum, so what the screen holds for them is saved.
    expect(await through('ma', { Sum: 987655 })).toMatchObject({ Amount: 987655, NextStep: 'Asked' });
    await world.as('ada').good('PATCH', `/records/Opportunity/${deal}`, { values: { Amount: 987654 } });
  });
});
