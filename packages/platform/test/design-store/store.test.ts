import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '../../src/contracts.js';
import { createDesignStore, DesignError, DesignSnapshots, diffBodies, type DesignErrorCode } from '../../src/design-store/index.js';
import { MEMBER, NOW, OWNER, person, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(); });
afterAll(() => p.db.close());

const layout = (name: string) => ({ kind: 'layout' as const, name });
const listView = (label: string, columns: string[]): JsonObject => ({ label, columns, filters: [] });
const save = (name: string, label: string, body: JsonObject, baseVersion: number | null, more = {}) => p.designs.save(p.ctx('builder'), { kind: 'listView', name, label, body, baseVersion, ...more });

async function refused(code: DesignErrorCode, work: Promise<unknown>): Promise<DesignError> {
  const error = await work.then(() => null, (e: unknown) => e);
  if (!(error instanceof DesignError)) throw error ?? new Error('It was not refused.');
  expect(error.code).toBe(code);
  return error;
}

describe('versions', () => {
  it('makes a new one at each save, and stops a save over somebody else\'s', async () => {
    const first = await save('Lead.Mine', 'Mine', listView('Mine', ['Name']), null);
    expect(first).toMatchObject({ version: 1, activeVersion: 1, updatedBy: OWNER, locked: false });
    const second = await save('Lead.Mine', 'Mine', listView('Mine', ['Name', 'City']), 1);
    expect(second.version).toBe(2);
    expect((await refused('STALE', save('Lead.Mine', 'Mine', listView('Mine', ['Phone']), 1))).details.currentVersion).toBe(2);
    await refused('DUPLICATE', save('Lead.Mine', 'Mine', listView('Mine', []), null));
    expect((await p.designs.versions(p.ctx(), { kind: 'listView', name: 'Lead.Mine' })).map((v) => v.version)).toEqual([2, 1]);
  });

  it('brings an old version back as a new one', async () => {
    const back = await p.designs.restore(p.ctx('builder'), { kind: 'listView', name: 'lead.mine' }, 1);
    expect(back).toMatchObject({ version: 3, body: { columns: ['Name'] } });
  });

  it('says that a long text was changed far behind its start, and shows that part', async () => {
    const long = (end: string): JsonObject => ({ ...listView('Long', ['Name']), description: `${'Words of a long text. '.repeat(40)}${end}` });
    await save('Lead.Long', 'Long', long('It ends here.'), null);
    await save('Lead.Long', 'Long', long('It goes on.'), 1);
    const [last] = await p.designs.versions(p.ctx(), { kind: 'listView', name: 'Lead.Long' });
    expect(last!.summary).toBe('Changed Description');
    const [change, ...more] = diffBodies(long('It ends here.'), long('It goes on.'));
    expect(more).toEqual([]);
    expect(change).toMatchObject({ path: 'Description', kind: 'changed', before: expect.stringMatching(/^….{60}ends here\.$/), after: expect.stringMatching(/^….{60}goes on\.$/) });
    expect(diffBodies({ description: 'x'.repeat(900) }, { description: null })).toMatchObject([{ kind: 'removed', before: `${'x'.repeat(500)}…` }]);
  });

  it('saves a page that holds itself, although its changes can\'t be put in words', async () => {
    const page = { kind: 'page' as const, name: 'Odd_Page', label: 'Odd Page' };
    const column = { componentInstance: { componentName: 'flexipage:column', identifier: 'odd', componentInstanceProperties: [{ name: 'body', value: 'Facet-odd' }] } };
    const text = { componentInstance: { componentName: 'flexipage:richText', identifier: 'text', componentInstanceProperties: [] } };
    const body = (...items: JsonObject[]): JsonObject => ({ type: 'AppPage', flexiPageRegions: [{ name: 'Facet-odd', type: 'Facet', itemInstances: items }] });
    await p.designs.save(p.ctx('builder'), { ...page, body: body(column), baseVersion: null });
    expect((await p.designs.save(p.ctx('builder'), { ...page, body: body(column, text), baseVersion: 1 })).version).toBe(2);
  });

  it('gives people the active version of a page while a newer one is being edited', async () => {
    const page = { kind: 'page' as const, name: 'Test_Page' };
    await p.designs.save(p.ctx('builder'), { ...page, label: 'Test Page', body: { step: 1 }, baseVersion: null });
    expect(await p.designs.getActive(p.ctx(), page)).toBeNull();
    await p.designs.activate(p.ctx('builder'), page);
    expect((await p.designs.getActive(p.ctx(), page))!.body).toEqual({ step: 1 });
    await p.designs.deactivate(p.ctx('builder'), page);
    expect(await p.designs.getActive(p.ctx(), page)).toBeNull();
  });

  it('amends the version that is active at that moment, also when this server has not heard of it yet', async () => {
    const ref = { kind: 'flow' as const, name: 'Amended' };
    const slow = createDesignStore({ snapshots: new DesignSnapshots(3_600_000) });
    const ctx = p.ctx('builder');
    await p.designs.save(ctx, { ...ref, label: 'Amended', body: { step: 1 }, baseVersion: null });
    await p.designs.save(ctx, { ...ref, label: 'Amended', body: { step: 2 }, baseVersion: 1 });
    await p.designs.activate(ctx, ref, 1);
    expect((await slow.getActive(ctx, ref))!.body).toEqual({ step: 1 });
    const amend = (baseVersion: number) => slow.amend(ctx, ref, { baseVersion, summary: 'Numbered', change: (body) => ({ ...body, order: baseVersion }) });

    await p.designs.activate(ctx, ref, 2);
    expect((await slow.getActive(ctx, ref))!.body).toEqual({ step: 1 });
    expect(await amend(2)).toMatchObject({ version: 3, activeVersion: 3, body: { step: 2, order: 2 } });

    await p.designs.save(ctx, { ...ref, label: 'Amended', body: { step: 4 }, baseVersion: 3 });
    expect(await amend(4)).toMatchObject({ version: 6, activeVersion: 5, body: { step: 4, order: 4 } });
    expect((await p.designs.getActive(ctx, ref))!.body).toEqual({ step: 2, order: 4 });

    await p.designs.deactivate(ctx, ref);
    expect(await amend(6)).toMatchObject({ version: 7, activeVersion: null });
    await refused('STALE', amend(6));
  });
});

describe('the history feed', () => {
  it('says who changed what, readably, before and after', async () => {
    const start = (await p.designs.get(p.ctx(), layout('Lead.Lead Layout')))!;
    const body = structuredClone(start.body) as { layoutSections: { label: string; layoutColumns: { layoutItems: JsonObject[] }[] }[] };
    body.layoutSections[0]!.label = 'Who and where';
    body.layoutSections[0]!.layoutColumns[1]!.layoutItems.push({ field: 'Email', behavior: 'Edit' });
    await p.designs.save(p.ctx('builder', person(MEMBER)), { ...layout('Lead.Lead Layout'), label: 'Lead Layout', body: body as unknown as JsonObject, baseVersion: start.version });
    const [event] = await p.designs.history(p.ctx(), { ref: layout('Lead.Lead Layout') });
    expect(event).toMatchObject({ action: 'saved', by: MEMBER, at: NOW.toISOString(), source: 'builder', label: 'Lead Layout' });
    expect(event!.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'changed', before: 'Who', after: 'Who and where' }),
      expect.objectContaining({ kind: 'added', after: expect.stringContaining('Email') }),
    ]));
    expect((await p.designs.history(p.ctx(), { object: 'Lead', by: MEMBER })).length).toBe(1);
  });
});

describe('where a thing is used', () => {
  it('finds layouts, lists, formulas, rules, flows and pages, and follows lookups', async () => {
    await save('Lead.Zones', 'Zones', { label: 'Zones', columns: ['Company', 'Zone__r.Allowed__c'], filters: [{ field: 'Ref__c', operation: 'equals', value: 'x' }] }, null);
    const uses = async (name: string, kind: 'field' | 'flow' = 'field') => (await p.designs.whereUsed(p.ctx(), { kind, name })).map((u) => `${u.kind} ${u.name}`).sort();
    expect(await uses('Zone__c.Allowed__c')).toEqual(['field Lead.Allowed_Area__c', 'listView Lead.Zones']);
    expect(await uses('Lead.Ref__c')).toEqual(['layout Lead.Lead Layout', 'listView Lead.Zones']);
    expect(await uses('Lead.DoNotCall')).toEqual(['validationRule Lead.Wants_No_Calls']);
    expect(await uses('Opportunity.Amount')).toEqual(['field Account.Total_Won__c']);
  });
});

describe('a locked design that is open to one person', () => {
  it('has no lock for that person, and keeps it for everybody else and at the next build', async () => {
    const own = await testPlatform(undefined, { opensFor: (user, { name }) => user.role === 'owner' && name === 'Words' });
    const design = { kind: 'text' as const, name: 'Words', label: 'Words', body: { value: 'One' }, locked: true, lockReason: 'Only the owner can change it.' };
    const other = own.ctx('builder', person('005000000000000CCC', 'lead', { Username: 'ccc@example.com' }));
    await own.designs.seed(own.ctx('migration'), [design, { ...design, name: 'More' }], { existing: 'keep' });
    expect(await own.designs.get(other, design)).toMatchObject({ locked: true });
    expect(await own.designs.get(own.ctx('builder'), design)).toMatchObject({ locked: false, lockReason: null });
    expect((await own.designs.list(own.ctx('builder'), { kind: 'text' })).map((d) => [d.name, d.locked])).toEqual([['Words', false], ['More', true]].sort());
    const change = { ...design, body: { value: 'Two' }, baseVersion: 1 };
    await expect(own.designs.save(other, change)).rejects.toMatchObject({ code: 'LOCKED' });
    await expect(own.designs.save(own.ctx('builder'), { ...change, name: 'More' })).rejects.toMatchObject({ code: 'LOCKED' });
    expect(await own.designs.save(own.ctx('builder'), change)).toMatchObject({ version: 2, locked: false });
    expect(await own.designs.restore(own.ctx('builder'), design, 1)).toMatchObject({ version: 3, body: { value: 'One' } });
    await own.designs.seed(own.ctx('migration'), [design], { existing: 'keep' });
    expect(await own.designs.get(other, design)).toMatchObject({ version: 3, locked: true });
    await own.db.close();
  });
});

describe('locked designs', () => {
  it('can only be written by the build, wholly or in part', async () => {
    await p.designs.seed(p.ctx('migration'), [
      { kind: 'flow', name: 'Rule', label: 'Rule', body: { status: 'Active' }, locked: true, lockReason: 'This rule is part of the build.' },
      { kind: 'flow', name: 'Partly', label: 'Partly', body: { label: 'Partly', decisions: [{ name: 'May_call', rules: ['a'] }, { name: 'Other', rules: ['b'] }] }, lockedParts: [{ path: 'decisions[name=May_call]', reason: 'It keeps calls inside legal hours.' }] },
    ], { existing: 'keep' });
    const flow = (name: string) => ({ kind: 'flow' as const, name });
    expect((await refused('LOCKED', p.designs.save(p.ctx('builder'), { ...flow('Rule'), label: 'Rule', body: {}, baseVersion: 1 }))).message).toContain('part of the build');
    await refused('LOCKED', p.designs.remove(p.ctx('builder'), flow('Rule')));
    await refused('LOCKED', p.designs.deactivate(p.ctx('builder'), flow('Rule')));
    const change = (rules: string[], other: string[]) => p.designs.save(p.ctx('builder'), { ...flow('Partly'), label: 'Partly', baseVersion: 1, body: { label: 'Partly', decisions: [{ name: 'Other', rules: other }, { name: 'May_call', rules }] } });
    expect((await refused('LOCKED', change(['changed'], ['b']))).message).toContain('legal hours');
    expect((await change(['a'], ['c'])).version).toBe(2);
  });

  it('the build loads again without touching what a person changed', async () => {
    const seed = [{ kind: 'listView' as const, name: 'Lead.Seeded', label: 'Seeded', body: listView('Seeded', ['Name']) }];
    expect(await p.designs.seed(p.ctx('migration'), seed, { existing: 'keep' })).toEqual({ written: 1, kept: 0, deleted: [] });
    await save('Lead.Seeded', 'Seeded', listView('Seeded', ['City']), 1);
    expect(await p.designs.seed(p.ctx('migration'), seed, { existing: 'keep' })).toEqual({ written: 0, kept: 1, deleted: [] });
    expect((await p.designs.get(p.ctx(), { kind: 'listView', name: 'Lead.Seeded' }))!.body['columns']).toEqual(['City']);
  });

  it('the build does not bring back what a person deleted or renamed, also after the bin is empty', async () => {
    const seed = ['Lead.Dropped', 'Lead.Renamed'].map((name) => ({ kind: 'listView' as const, name, label: name, body: listView(name, ['Name']) }));
    const ref = (name: string) => ({ kind: 'listView' as const, name });
    await p.designs.seed(p.ctx('migration'), seed, { existing: 'keep' });
    const gone = await p.designs.remove(p.ctx('builder'), ref('Lead.Dropped'));
    await p.designs.rename(p.ctx('builder'), ref('Lead.Renamed'), { name: 'Lead.Renamed_2', label: 'Renamed 2' });
    const expected = { written: 0, kept: 0, deleted: ['listView Lead.Dropped', 'listView Lead.Renamed'] };
    expect(await p.designs.seed(p.ctx('migration'), seed, { existing: 'keep' })).toEqual(expected);
    await p.designs.erase(p.ctx('builder'), gone.id);
    expect(await p.designs.seed(p.ctx('migration'), seed, { existing: 'replace' })).toEqual(expected);
    expect(await p.designs.get(p.ctx(), ref('Lead.Dropped'))).toBeNull();
    // A person may still make one with that name.
    expect((await save('Lead.Dropped', 'Dropped', listView('Dropped', []), null)).version).toBe(1);
  });

  it('the build brings its locks up to date on a design it leaves alone', async () => {
    const seed = { kind: 'listView' as const, name: 'Lead.Later', label: 'Later', body: listView('Later', ['Name']) };
    const ref = { kind: 'listView' as const, name: 'Lead.Later' };
    const again = (more: object) => p.designs.seed(p.ctx('migration'), [{ ...seed, ...more }], { existing: 'keep' });
    await again({});
    await save('Lead.Later', 'Later', listView('Later', ['City']), 1);
    expect(await again({ lockedParts: [{ path: 'columns', reason: 'These columns belong to the build.' }] })).toEqual({ written: 0, kept: 1, deleted: [] });
    expect((await refused('LOCKED', save('Lead.Later', 'Later', listView('Later', ['Phone']), 2))).message).toContain('belong to the build');
    await again({ locked: true, lockReason: 'All of it now.' });
    expect(await p.designs.get(p.ctx(), ref)).toMatchObject({ version: 2, locked: true, lockReason: 'All of it now.', body: { columns: ['City'] } });
    await again({});
    expect((await save('Lead.Later', 'Later', listView('Later', ['Phone']), 2)).version).toBe(3);
  });
});

describe('private designs', () => {
  it('are seen by their owner only, until shared', async () => {
    const ref = { kind: 'listView' as const, name: 'Lead.Private' };
    await save(ref.name, 'Private', listView('Private', ['Name']), null, { ownerId: OWNER });
    const other = p.ctx('page', person(MEMBER));
    expect(await p.designs.get(other, ref)).toBeNull();
    expect((await p.designs.list(other, { kind: 'listView', object: 'Lead' })).map((d) => d.label)).not.toContain('Private');
    await p.designs.share(p.ctx('builder'), ref, null);
    expect(await p.designs.get(other, ref)).not.toBeNull();
  });
});

describe('a new name', () => {
  const ref = { kind: 'listView' as const, name: 'Lead.Named' };

  it('is a version of its own: a page opened before it does not save the old one back', async () => {
    await save(ref.name, 'First name', listView('First name', ['Name']), null);
    const renamed = await p.designs.rename(p.ctx('builder'), ref, { label: 'Second name' });
    expect(renamed).toMatchObject({ version: 2, activeVersion: 2, label: 'Second name' });
    await refused('STALE', save(ref.name, 'First name', listView('First name', ['City']), 1));
    await save(ref.name, 'Second name', listView('Second name', ['City']), 2);
    expect(await p.designs.restore(p.ctx('builder'), ref, 2)).toMatchObject({ label: 'Second name', body: { columns: ['Name'] } });
    expect((await p.designs.restore(p.ctx('builder'), ref, 1)).label).toBe('First name');
  });

  it('can\'t be the API name "new", which the Builder\'s own addresses use', async () => {
    expect((await refused('INVALID', save('Lead.new', 'New', listView('New', ['Name']), null))).message).toContain('Choose another one');
    await refused('INVALID', p.designs.rename(p.ctx('builder'), ref, { name: 'Lead.new' }));
  });
});

describe('rename, clone and the bin', () => {
  it('clones, renames, deletes, brings back, and erases after 15 days', async () => {
    const ref = (name: string) => ({ kind: 'listView' as const, name });
    const copy = await p.designs.clone(p.ctx('builder'), ref('Lead.Zones'), { name: 'Lead.Copy', label: 'Copy' });
    expect(copy).toMatchObject({ version: 1, label: 'Copy' });
    await p.designs.rename(p.ctx('builder'), ref('Lead.Copy'), { name: 'Lead.Copy_2', label: 'Copy 2' });
    expect(await p.designs.get(p.ctx(), ref('Lead.Copy'))).toBeNull();
    const gone = await p.designs.remove(p.ctx('builder'), ref('Lead.Copy_2'));
    expect(gone.expiresAt).toBe(new Date(NOW.getTime() + 15 * 86_400_000).toISOString());
    expect(await p.designs.bin(p.ctx(), { kind: 'listView' })).toHaveLength(1);
    expect((await p.designs.undelete(p.ctx('builder'), gone.id)).name).toBe('Lead.Copy_2');
    await p.designs.remove(p.ctx('builder'), ref('Lead.Copy_2'));
    p.clock.now = new Date(NOW.getTime() + 16 * 86_400_000);
    expect(await p.designs.purge(p.ctx('job'))).toHaveLength(1);
    p.clock.now = NOW;
    await refused('NOT_FOUND', p.designs.undelete(p.ctx('builder'), gone.id));
  });

  it('refuses to delete a flow that something uses', async () => {
    await p.designs.seed(p.ctx('migration'), [
      { kind: 'flow', name: 'Used', label: 'Used', body: {} }, { kind: 'quickAction', name: 'Lead.Start', label: 'Start', body: { type: 'Flow', flowDefinition: 'Used' } },
    ], { existing: 'keep' });
    const error = await refused('IN_USE', p.designs.remove(p.ctx('builder'), { kind: 'flow', name: 'Used' }));
    expect(error.details.references!.map((r) => r.name)).toEqual(['Lead.Start']);
  });

  it('refuses to delete a flow that runs, until it is switched off', async () => {
    const running = { kind: 'flow', name: 'Running' } as const;
    await p.designs.seed(p.ctx('migration'), [{ ...running, label: 'Running', body: {} }], { existing: 'keep' });
    expect((await refused('IN_USE', p.designs.remove(p.ctx('builder'), running))).message).toContain('Deactivate it first');
    await p.designs.deactivate(p.ctx('builder'), running);
    await p.designs.remove(p.ctx('builder'), running);
    expect(await p.designs.get(p.ctx(), running)).toBeNull();
  });
});

describe('the design generation', () => {
  it('changes with a design of its kind only, and only when the change is kept', async () => {
    const before = await p.designs.generation(p.ctx(), ['listView']);
    await p.designs.save(p.ctx('builder'), { kind: 'tab', name: 'Hello', label: 'Hello', body: {}, baseVersion: null });
    expect(await p.designs.generation(p.ctx(), ['listView'])).toBe(before);
    await expect(p.db.transaction(async (tx) => {
      await p.designs.save({ ...p.ctx('builder'), db: tx }, { kind: 'listView', name: 'Lead.Undone', label: 'Undone', body: {}, baseVersion: null });
      throw new Error('stop');
    })).rejects.toThrow('stop');
    expect(await p.designs.get(p.ctx(), { kind: 'listView', name: 'Lead.Undone' })).toBeNull();
    await save('Lead.Counted', 'Counted', listView('Counted', []), null);
    expect(await p.designs.generation(p.ctx(), ['listView'])).toBeGreaterThan(before);
  });
});
