import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RecordChange, RecordValues } from '../../src/contracts.js';
import type { SeedDesign } from '../../src/design-store/index.js';
import { CRM, lead, testPlatform, type TestPlatform } from '../support/platform.js';

const rule = (name: string, errorConditionFormula: string, locked: boolean): SeedDesign => ({
  kind: 'validationRule', name: `Lead.${name}`, label: name, body: { active: true, errorConditionFormula, errorMessage: `${name} says no.` }, ...(locked && { locked, lockReason: 'Fixed.' }),
});

let p: TestPlatform;
const seen: RecordChange[] = [];
beforeAll(async () => {
  p = await testPlatform([...CRM, rule('Open_Rule', 'City = "Nowhere"', false), rule('Fixed_Rule', 'City = "Never"', true)], {
    hooks: [
      { name: 'Undoes it', beforeSave: async (_, { object, record }) => { if (object === 'Lead') record.values['DoNotCall'] = false; } },
      {
        name: 'Puts it back', mustSave: ({ object, record }) => object === 'Lead' && record.values['DoNotCall'] === true,
        beforeSave: async (_, change) => {
          seen.push(change);
          if (change.given?.['DoNotCall'] === true) change.record.values['DoNotCall'] = true;
        },
      },
    ],
  });
});
afterAll(() => p.db.close());

const create = (values: RecordValues) => p.records.create(p.ctx(), 'Lead', lead('Example Co', values));

it('tells a hook what the caller asked for, whatever another hook made of it', async () => {
  expect((await create({ DoNotCall: 'Yes' })).values['DoNotCall']).toBe(true);
  const { id } = await create({});
  await p.records.update(p.ctx(), 'Lead', id, { City: 'Ashton' });
  expect(seen.at(-1)!.given).toEqual({ City: 'Ashton' });
  expect(Object.isFrozen(seen.at(-1)!.given)).toBe(true);
});

it('lets only a locked validation rule refuse a change that must be saved', async () => {
  await expect(create({ City: 'Nowhere' })).rejects.toThrow('Open_Rule says no.');
  expect((await create({ City: 'Nowhere', DoNotCall: true })).values).toMatchObject({ City: 'Nowhere', DoNotCall: true });
  await expect(create({ City: 'Never', DoNotCall: true })).rejects.toThrow('Fixed_Rule says no.');
});
