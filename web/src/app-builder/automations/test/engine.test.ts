import { describe, expect, it } from 'vitest';
import { automation } from '../../../../../packages/platform/test/automation/support';
import type { JsonObject } from '../../engine';
import type { FlowBody } from '../flow';
import { nameOf, replaceNode, START, type Element } from '../model/body';
import { newFlow } from '../model/create';
import { insertElement, placeAfter } from '../model/edit';
import { newElement, TOOLS } from '../model/kinds';
import { ACTIONS } from './actions';

// What the screens make, run by the real engine on a database of its own.
const place = (body: JsonObject, tool: string, change: (node: JsonObject) => JsonObject): JsonObject => {
  const element: Element = newElement(body, TOOLS.find((t) => t.id === tool)!);
  const placed = insertElement(body, placeAfter(body, null), element);
  const name = nameOf(element.node);
  const node = (placed[element.kind] as JsonObject[]).find((n) => nameOf(n) === name)!;
  return replaceNode(placed, element.kind, name, change(node));
};

describe('an automation made with the screens', () => {
  it('creates a task when a phone changes, and none for another change; Debug leaves nothing behind', async () => {
    let { body } = newFlow('record');
    body = { ...body, start: { ...(body['start'] as JsonObject), object: 'Lead', recordTriggerType: 'Update', filterLogic: 'and', filters: [{ field: 'Phone', operator: 'IsChanged', value: { booleanValue: true } }] } };
    const values: JsonObject[] = [{ field: 'Subject', value: { stringValue: 'Check the new number' } }, { field: 'WhoId', value: { elementReference: '$Record.Id' } }];
    body = place(body, 'CreateRecords', (node) => ({ ...node, object: 'Task', inputAssignments: values }));
    const p = await automation();
    const source = { name: 'Check_Number', label: 'Check Number', version: 1, body: body as unknown as FlowBody };
    expect((await p.engine.validate(p.ctx('builder'), source)).filter((x) => x.severity === 'error')).toEqual([]);

    const lead = await p.records.create(p.ctx(), 'Lead', { FirstName: 'Paula', LastName: 'Porter', Company: 'Example Tool Co', Phone: '(555) 555-0101' });
    const debugged = await p.engine.debug(p.ctx('builder'), { name: source.name, draft: source, record: { id: lead.id, values: { Phone: '(555) 555-0102' } } });
    expect(debugged.status).toBe('finished');
    expect(debugged.trace.map((s) => s.element)).toEqual([START, 'Create_Records']);
    expect(await p.rows('Task', ['Subject'])).toEqual([]);

    await p.use(source);
    await p.records.update(p.ctx(), 'Lead', lead.id, { Company: 'Example Tool Company' });
    expect(await p.rows('Task', ['Subject'])).toEqual([]);
    await p.records.update(p.ctx(), 'Lead', lead.id, { Phone: '(555) 555-0103' });
    expect(await p.rows('Task', ['Subject', 'WhoId'])).toMatchObject([{ Subject: 'Check the new number', WhoId: lead.id }]);
    await p.db.close();
  });

  it('calls an action with its inputs, and a Debug run that rolls back leaves it out', async () => {
    const sent: unknown[] = [];
    const actions = ACTIONS.map((a) => ({ ...a, leavesDatabase: true, run: async (_: unknown, calls: readonly unknown[]) => { sent.push(a.name, ...calls); return calls.map(() => ({})); } }));
    const inputs = { emailAddresses: 'office@example.com', emailSubject: 'New: {!$Record.Company}', emailBody: 'Please have a look.' };
    let { body } = newFlow('record');
    body = { ...body, start: { ...(body['start'] as JsonObject), object: 'Lead', recordTriggerType: 'Create' } };
    body = place(body, 'Action', (node) => ({ ...node, actionName: 'emailSimple', actionType: 'emailSimple', inputParameters: Object.entries(inputs).map(([name, stringValue]) => ({ name, value: { stringValue } })) }));
    const p = await automation({ actions });
    const source = { name: 'Tell_Office', label: 'Tell Office', version: 1, body: body as unknown as FlowBody };
    expect((await p.engine.validate(p.ctx('builder'), source)).filter((x) => x.severity === 'error')).toEqual([]);

    const lead = { LastName: 'Porter', Company: 'Example Tool Co' };
    const debugged = await p.engine.debug(p.ctx('builder'), { name: source.name, draft: source, record: { values: lead } });
    expect(debugged.status).toBe('finished');
    expect(debugged.trace.at(-1)!.lines).toContain('Not run: this test is rolled back.');
    expect(sent).toEqual([]);
    await p.use(source);
    await p.records.create(p.ctx(), 'Lead', lead);
    expect(sent).toEqual(['emailSimple', { ...inputs, emailSubject: 'New: Example Tool Co' }]);
    await p.db.close();
  });
});
