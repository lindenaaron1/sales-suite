import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject, RunContext } from '../../src/contracts.js';
import { DesignError, type DesignErrorCode } from '../../src/design-store/index.js';
import type { FolderLevel } from '../../src/folders-api.js';
import { person, testPlatform, type TestPlatform } from '../support/platform.js';

const MAKER = '005000000000000CCC';
const FRIEND = '005000000000000DDD';
const STRANGER = '005000000000000EEE';

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(undefined, { managesReports: (user) => user.role === 'owner' }); });
afterAll(() => p.db.close());

const as = (id: string): RunContext => p.ctx('builder', person(id, 'lead', { Username: `${id.slice(-3).toLowerCase()}@example.com` }));
const owner = (): RunContext => p.ctx('builder');
const make = (id: string, kind: DesignKind, name: string, body: JsonObject, ownerId: string | null = null) =>
  p.designs.save(as(id), { kind, name, label: name, body, baseVersion: null, ownerId });
const ref = (name: string, kind: DesignKind = 'report') => ({ kind, name });
const shared = (level: 'View' | 'EditAllContents' | 'Manage' | null): JsonObject => ({
  accessType: 'Shared', folderShares: level === null ? [] : [{ accessLevel: level, sharedTo: FRIEND, sharedToType: 'User' }],
});
const levels = async (name: string, kind?: DesignKind): Promise<(FolderLevel | null)[]> =>
  Promise.all([as(MAKER), as(FRIEND), as(STRANGER), owner()].map((ctx) => p.designs.level(ctx, ref(name, kind))));

async function refused(code: DesignErrorCode, work: Promise<unknown>): Promise<void> {
  const error = await work.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(DesignError);
  expect((error as DesignError).code, (error as DesignError).message).toBe(code);
}

describe('who may open what is in a folder', () => {
  beforeAll(async () => {
    for (const [name, body] of Object.entries({ Seen: shared('View'), Worked: shared('EditAllContents'), Run: shared('Manage'), Closed: shared(null), Open: { accessType: 'Public' } })) {
      await make(MAKER, 'reportFolder', name, { label: name, ...body });
      await make(MAKER, 'report', `In_${name}`, { folder: name, reportType: 'LeadList' });
    }
    await make(MAKER, 'report', 'Own', { reportType: 'LeadList' }, MAKER);
    await make(MAKER, 'report', 'Loose', { reportType: 'LeadList' });
  });

  it('goes by the folder: its maker, the people named in it, and the owner', async () => {
    expect(await levels('In_Seen')).toEqual(['manage', 'view', null, 'manage']);
    expect(await levels('In_Worked')).toEqual(['manage', 'edit', null, 'manage']);
    expect(await levels('In_Run')).toEqual(['manage', 'manage', null, 'manage']);
    expect(await levels('In_Closed')).toEqual(['manage', null, null, 'manage']);
    expect(await levels('In_Open')).toEqual(['manage', 'edit', 'edit', 'manage']);
    expect(await levels('Loose')).toEqual(['edit', 'edit', 'edit', 'manage']);
    expect(await levels('Own')).toEqual(['manage', null, null, null]);
    expect(await levels('Closed', 'reportFolder')).toEqual(['manage', null, null, 'manage']);
  });

  it('leaves the rest out of lists, reads, versions and copies', async () => {
    const names = async (id: string) => (await p.designs.listActive(as(id), { kind: 'report' })).map((d) => d.name).sort();
    expect(await names(FRIEND)).toEqual(['In_Open', 'In_Run', 'In_Seen', 'In_Worked', 'Loose']);
    expect(await names(STRANGER)).toEqual(['In_Open', 'Loose']);
    expect(await p.designs.getActive(as(STRANGER), ref('In_Seen'))).toBeNull();
    expect(await p.designs.versions(as(STRANGER), ref('In_Seen'))).toEqual([]);
    expect(await p.designs.version(as(STRANGER), ref('In_Seen'), 1)).toBeNull();
    await refused('NOT_FOUND', p.designs.clone(as(STRANGER), ref('In_Seen'), { name: 'Copy', label: 'Copy' }));
  });

  it('gives the server\'s own work everything', async () => {
    expect(await p.designs.level(p.ctx('job', person(STRANGER, 'lead')), ref('In_Closed'))).toBe('manage');
  });

  it('refuses every change to those who may only look', async () => {
    const body = { folder: 'Seen', reportType: 'LeadList', format: 'Summary' };
    const change = (id: string) => p.designs.save(as(id), { ...ref('In_Seen'), label: 'In_Seen', body, baseVersion: 1 });
    await refused('NOT_ALLOWED', change(FRIEND));
    await refused('NOT_FOUND', change(STRANGER));
    await refused('NOT_ALLOWED', p.designs.rename(as(FRIEND), ref('In_Seen'), { label: 'Mine now' }));
    await refused('NOT_ALLOWED', p.designs.share(as(FRIEND), ref('In_Seen'), FRIEND));
    await refused('NOT_ALLOWED', p.designs.remove(as(FRIEND), ref('In_Seen')));
    expect((await change(MAKER)).version).toBe(2);
    await refused('NOT_ALLOWED', p.designs.restore(as(FRIEND), ref('In_Seen'), 1));
  });

  it('lets only those who manage a folder change it', async () => {
    const open = (id: string, name: string) => p.designs.save(as(id), { ...ref(name, 'reportFolder'), label: name, body: { label: name, ...shared('Manage'), accessType: 'Public' }, baseVersion: 1 });
    await refused('NOT_ALLOWED', open(FRIEND, 'Worked'));
    await refused('NOT_FOUND', open(FRIEND, 'Closed'));
    expect((await open(FRIEND, 'Run')).version).toBe(2);
  });

  it('puts nothing in a folder the person may not edit', async () => {
    await refused('NOT_ALLOWED', make(FRIEND, 'report', 'Slipped_in', { folder: 'Seen', reportType: 'LeadList' }));
    await refused('NOT_ALLOWED', make(STRANGER, 'report', 'Slipped_in', { folder: 'Closed', reportType: 'LeadList' }));
    expect(await p.designs.get(owner(), ref('Slipped_in'))).toBeNull();
    expect((await make(FRIEND, 'report', 'Added', { folder: 'Worked', reportType: 'LeadList' })).version).toBe(1);
    await refused('NOT_ALLOWED', p.designs.save(as(FRIEND), { ...ref('Added'), label: 'Added', body: { folder: 'Seen', reportType: 'LeadList' }, baseVersion: 1 }));
  });

  it('takes effect at once when a share is taken back', async () => {
    await make(MAKER, 'reportFolder', 'Lent', { label: 'Lent', ...shared('View') });
    await make(MAKER, 'report', 'In_Lent', { folder: 'Lent', reportType: 'LeadList' });
    expect(await p.designs.getActive(as(FRIEND), ref('In_Lent'))).not.toBeNull();
    await p.designs.save(as(MAKER), { ...ref('Lent', 'reportFolder'), label: 'Lent', body: { label: 'Lent', ...shared(null) }, baseVersion: 1 });
    expect(await p.designs.getActive(as(FRIEND), ref('In_Lent'))).toBeNull();
  });

  it('keeps the history and the bin to the same people', async () => {
    const seen = async (ctx: RunContext) => new Set((await p.designs.history(ctx, { kinds: ['report', 'reportFolder'], limit: 200 })).map((e) => e.name));
    expect((await seen(as(STRANGER))).has('In_Closed')).toBe(false);
    expect((await seen(as(STRANGER))).has('In_Open')).toBe(true);
    expect((await seen(as(MAKER))).has('In_Closed')).toBe(true);
    expect((await seen(owner())).has('In_Closed')).toBe(true);

    await make(MAKER, 'report', 'Thrown', { folder: 'Seen', reportType: 'LeadList' });
    await p.designs.remove(as(MAKER), ref('Thrown'));
    const inBin = async (ctx: RunContext) => (await p.designs.bin(ctx, { kind: 'report' })).filter((d) => d.name === 'Thrown');
    expect(await inBin(as(STRANGER))).toEqual([]);
    const [thrown] = await inBin(as(FRIEND));
    await refused('NOT_ALLOWED', p.designs.undelete(as(FRIEND), thrown!.id));
    await refused('NOT_FOUND', p.designs.undelete(as(STRANGER), thrown!.id));
    await p.designs.undelete(as(MAKER), thrown!.id);
    expect(await inBin(as(MAKER))).toEqual([]);
  });

  it('lets nobody take something out of everybody\'s sight who only edits it', async () => {
    await refused('NOT_ALLOWED', p.designs.share(as(FRIEND), ref('In_Worked'), FRIEND));
    await refused('NOT_ALLOWED', p.designs.share(as(STRANGER), ref('Loose'), STRANGER));
    await make(FRIEND, 'report', 'Friends', { folder: 'Worked', reportType: 'LeadList' });
    expect((await p.designs.share(as(FRIEND), ref('Friends'), FRIEND)).ownerId).toBe(FRIEND);
    expect((await p.designs.share(as(FRIEND), ref('In_Run'), FRIEND)).ownerId).toBe(FRIEND);
    await p.designs.share(as(FRIEND), ref('In_Run'), null);
  });

  it('shows the owner private reports in the history, and in the bin, where they can come back', async () => {
    const inHistory = async (ctx: RunContext) => (await p.designs.history(ctx, { kinds: ['report'], limit: 200 })).some((e) => e.name === 'Hers');
    await make(MAKER, 'report', 'Hers', { reportType: 'LeadList' }, MAKER);
    await p.designs.remove(as(MAKER), ref('Hers'));
    expect([await inHistory(owner()), await inHistory(as(MAKER)), await inHistory(as(STRANGER))]).toEqual([true, true, false]);
    const gone = (await p.designs.bin(owner(), { kind: 'report' })).find((d) => d.name === 'Hers');
    expect((await p.designs.undelete(owner(), gone!.id)).ownerId).toBe(MAKER);
    expect(await p.designs.level(as(MAKER), ref('Hers'))).toBe('manage');
  });

  it('gives no new folder the name of one that left something in the bin', async () => {
    await make(MAKER, 'reportFolder', 'Past', { label: 'Past', ...shared(null) });
    await make(MAKER, 'report', 'In_Past', { folder: 'Past', reportType: 'LeadList' });
    const { id: report } = await p.designs.remove(as(MAKER), ref('In_Past'));
    const { id: folder } = await p.designs.remove(as(MAKER), ref('Past', 'reportFolder'));
    const again = () => make(STRANGER, 'reportFolder', 'past', { label: 'Past', ...shared(null) });
    await refused('DUPLICATE', again());
    await make(STRANGER, 'reportFolder', 'Other', { label: 'Other', ...shared(null) });
    await refused('DUPLICATE', p.designs.rename(as(STRANGER), ref('Other', 'reportFolder'), { name: 'Past' }));
    await p.designs.erase(as(MAKER), folder);
    await refused('DUPLICATE', again());
    await p.designs.erase(as(MAKER), report);
    expect((await again()).version).toBe(1);
  });

  it('says that something hidden uses a design, not what', async () => {
    await make(FRIEND, 'report', 'Base', { reportType: 'LeadList' });
    await make(MAKER, 'dashboardFolder', 'Boards', { label: 'Boards', ...shared(null) });
    await make(MAKER, 'dashboard', 'Secret', { folder: 'Boards', dashboardType: 'LoggedInUser', dashboardGridComponents: [{ dashboardComponent: { componentType: 'Metric', report: 'Base' } }] });
    expect((await p.designs.whereUsed(as(MAKER), ref('Base'))).map((u) => u.name)).toEqual(['Secret']);
    expect(await p.designs.whereUsed(as(FRIEND), ref('Base'))).toEqual([expect.objectContaining({ name: '', label: 'A dashboard you can\'t open', places: [] })]);
    const error = await p.designs.remove(as(FRIEND), ref('Base')).then(() => null, (e: unknown) => e as DesignError);
    expect(error!.code).toBe('IN_USE');
    expect(error!.message + JSON.stringify(error!.details)).not.toContain('Secret');
  });

  it('keeps a folder that still holds something', async () => {
    await refused('IN_USE', p.designs.remove(as(MAKER), ref('Seen', 'reportFolder')));
    await make(MAKER, 'reportFolder', 'Empty', { label: 'Empty', ...shared(null) });
    await p.designs.remove(as(MAKER), ref('Empty', 'reportFolder'));
    expect(await p.designs.get(as(MAKER), ref('Empty', 'reportFolder'))).toBeNull();
  });
});

describe('a dashboard', () => {
  const board = (report: string, more: JsonObject = {}): JsonObject => ({
    title: 'Board', dashboardType: 'LoggedInUser', ...more,
    dashboardGridComponents: [{ columnIndex: 0, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { componentType: 'Metric', report } }],
  });

  it('takes no report its maker cannot open', async () => {
    await refused('NOT_FOUND', make(STRANGER, 'dashboard', 'Peek', board('In_Closed')));
    expect((await make(STRANGER, 'dashboard', 'Fair', board('In_Open'))).version).toBe(1);
  });

  it('runs as another person only when the owner says so', async () => {
    const eyes = (runningUser: string, dashboardType = 'SpecifiedUser') => board('In_Open', { dashboardType, runningUser });
    await refused('NOT_ALLOWED', make(STRANGER, 'dashboard', 'Borrowed', eyes(MAKER)));
    expect((await make(STRANGER, 'dashboard', 'Myself', eyes('EEE@example.com'))).version).toBe(1);
    expect((await p.designs.save(owner(), { ...ref('Lent_eyes', 'dashboard'), label: 'Lent eyes', body: eyes(MAKER), baseVersion: null })).version).toBe(1);
  });
});
