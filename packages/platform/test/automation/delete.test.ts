import { afterAll, beforeAll, expect, it } from 'vitest';
import { lead } from '../support/platform.js';
import { automation, flow, lit, ref, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
beforeAll(async () => { p = await automation(); });
afterAll(() => p.db.close());

const start = (element: string) => ({ connector: to(element), object: 'Lead', triggerType: 'RecordBeforeDelete' as const });
const leadsOf = async (...cities: readonly string[]): Promise<string[]> =>
  (await p.records.saveMany(p.ctx(), 'Lead', cities.map((City, i) => ({ values: lead(`Leaves ${i}`, { City }) })))).map((r) => r.id!);

it('an automation on a delete runs for each of many records that are deleted at once, and can keep one', async () => {
  await p.use(
    flow('Tells', { start: start('Note'), recordCreates: [{ name: 'Note', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('Left: {!$Record.City}') }] }] }),
    flow('Keeps', { start: start('Which'), triggerOrder: 1, decisions: [{ name: 'Which', rules: [{ name: 'Capital', label: 'Capital', conditionLogic: 'and', conditions: [when('$Record.City', 'EqualTo', 'Capital City')], connector: to('Stop') }] }],
      customErrors: [{ name: 'Stop', customErrorMessages: [{ errorMessage: 'The capital stays.', isFieldError: false }] }] }),
  );
  const ids = await leadsOf('Ashton', 'Capital City', 'Elton');
  const refused = await p.records.removeMany(p.ctx(), 'Lead', ids);
  expect([...refused].map(([id, errors]) => [id, errors[0]!.message])).toEqual([[ids[1], 'The capital stays.']]);
  expect(await p.rows('Task', ['Subject'])).toEqual([{ Subject: 'Left: Ashton' }, { Subject: 'Left: Elton' }]);

  // Left out where a person asked for a run without automations.
  const quiet = await leadsOf('Capital City', 'Jasper');
  expect((await p.records.removeMany({ ...p.ctx(), withoutAutomations: true }, 'Lead', quiet)).size).toBe(0);
  expect(await p.rows('Task', ['Subject'])).toHaveLength(2);
});

it('says for which objects something waits for a delete', async () => {
  const heard = (object: string) => p.engine.hook.hearsDelete!(p.ctx(), object);
  await p.use(flow('Tells', { start: start('Note'), recordCreates: [{ name: 'Note', object: 'Task', inputAssignments: [{ field: 'Subject', value: ref('$Record.City') }] }] }));
  expect([await heard('Lead'), await heard('lead'), await heard('Task')]).toEqual([true, true, false]);
  await p.off('Tells');
  await p.off('Keeps').catch(() => undefined);
  expect(await heard('Lead')).toBe(false);
});
