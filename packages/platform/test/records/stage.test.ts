import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(); });
afterAll(() => p.db.close());

describe('the stage of an opportunity', () => {
  const read = async (id: string) => (await p.records.get(p.ctx(), 'Opportunity', id, ['IsClosed', 'IsWon', 'Probability']))!.values;
  const move = (id: string, values: Record<string, string | number>) => p.records.update(p.ctx(), 'Opportunity', id, values);

  it('sets the probability, closed and won each time it changes, also back again', async () => {
    const { id } = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Made-up deal', StageName: 'Contacted' });
    expect(await read(id)).toMatchObject({ IsClosed: false, IsWon: false, Probability: 10 });
    await move(id, { StageName: 'Closed Won' });
    expect(await read(id)).toMatchObject({ IsClosed: true, IsWon: true, Probability: 100 });
    await move(id, { StageName: 'Closed Lost' });
    expect(await read(id)).toMatchObject({ IsClosed: true, IsWon: false, Probability: 0 });
    await move(id, { StageName: 'Contacted' });
    expect(await read(id)).toMatchObject({ IsClosed: false, IsWon: false, Probability: 10 });
  });

  it('leaves a probability that the person typed', async () => {
    const { id } = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Typed', StageName: 'Contacted', Probability: 35 });
    expect(await read(id)).toMatchObject({ Probability: 35 });
    await move(id, { Name: 'Typed and renamed' });
    expect(await read(id)).toMatchObject({ Probability: 35 });
    await move(id, { StageName: 'Closed Lost', Probability: 5 });
    expect(await read(id)).toMatchObject({ IsClosed: true, Probability: 5 });
  });
});
