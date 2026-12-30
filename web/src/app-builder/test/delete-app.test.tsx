import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { program } from '../../../test/program';
import type { AppDeleteCheck } from '../../../../packages/platform/src/api';
import type { AppPart } from '../../../../packages/platform/src/design-store/types';
import { createBuilderApi } from '../api/client';
import { appDeleteCheck, deleteApp, PartsList, Staying, stillTicked, ticked } from '../apps/DeleteApp';
import { LeaveProvider } from '../frame/leave';

const part = (id: string, kind: AppPart['kind'], usedBy: readonly string[] = [], more: Partial<AppPart> = {}): AppPart => ({ id, kind, name: id, label: id, usedBy, ...more });
const PARTS = [part('Order', 'object', ['Line', 'Rule']), part('Line', 'object', ['Report']), part('Rule', 'flow', [], { active: true }), part('Report', 'report'), part('Bar', 'page', [], { always: true })];
const ALL = new Set(['Order', 'Line', 'Rule', 'Report']);
const after = (before: ReadonlySet<string>, id: string, on: boolean): readonly string[] => [...ticked(PARTS, before, id, on)].sort();

describe('the ticks of the window that deletes an app', () => {
  it('leave with a part whatever it uses, all the way down', () => {
    expect(after(ALL, 'Report', false)).toEqual(['Rule']);
    expect(after(ALL, 'Rule', false)).toEqual(['Line', 'Report']);
    expect(after(ALL, 'Order', false)).toEqual(['Line', 'Report', 'Rule']);
  });
  it('take along whatever uses a part, and never touch what always goes', () => {
    expect(after(new Set(), 'Line', true)).toEqual(['Line', 'Report']);
    expect(after(new Set(), 'Order', true)).toEqual(['Line', 'Order', 'Report', 'Rule']);
    expect(after(ALL, 'Bar', false)).toEqual([...ALL].sort());
  });
  it('are kept when the list is read again, without what is gone and with what is new left out', () => {
    const again = (parts: readonly AppPart[], before: readonly string[]): readonly string[] => [...stillTicked(parts, new Set(before))].sort();
    expect(again(PARTS, ['Line', 'Report'])).toEqual(['Line', 'Report']);
    expect(again(PARTS.filter((p) => p.id !== 'Report'), ['Line', 'Report'])).toEqual(['Line']);
    expect(again([...PARTS, part('Shared', 'object')], [...ALL])).toEqual([...ALL].sort());
    // The new one uses Report, which uses Line, which uses Order: they have to stay with it.
    expect(again([...PARTS.map((p) => (p.id === 'Report' ? { ...p, usedBy: ['Board'] } : p)), part('Board', 'dashboard')], [...ALL])).toEqual(['Rule']);
  });
});

describe('what the window says', () => {
  beforeAll(() => void vi.stubGlobal('window', { history: { state: null } }));
  afterAll(() => void vi.unstubAllGlobals());
  const text = (element: React.ReactElement): string => renderToStaticMarkup(<MemoryRouter><LeaveProvider>{element}</LeaveProvider></MemoryRouter>).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/&quot;/g, '"');
  const check: AppDeleteCheck = {
    refused: null, records: { Order: 1200 }, fixed: ['Leads'],
    parts: PARTS.map((p) => (p.id === 'Order' ? { ...p, goes: [{ kind: 'field' as const, count: 3, labels: ['a', 'b', 'c'] }] } : p)),
    kept: [{ id: 'Shared', kind: 'object', name: 'Shared__c', label: 'Shared', uses: [{ id: 'x', kind: 'app', name: 'Other', label: 'Other App', places: ['Tabs'] }] }],
  };

  it('counts records and parts, marks active automations, and says why something stays', () => {
    const said = text(<PartsList check={check} chosen={new Set(['Line', 'Report'])} onChange={() => undefined} />);
    for (const words of ['1,200 records, 3 fields', '2 of 4 selected', '|active|', 'Stays while it is used by "Rule"']) expect(said).toContain(words);
    expect(said).not.toContain('Bar');
    const usedByBar = { ...check, parts: check.parts.map((p) => (p.id === 'Report' ? { ...p, usedBy: ['Bar'] } : p)) };
    expect(text(<PartsList check={usedByBar} chosen={new Set(['Line'])} onChange={() => undefined} />)).not.toContain('Bar');
  });
  it('names what stays with where it is used, apart from what came with the program', () => {
    const said = text(<Staying check={check} onLeave={() => undefined} />);
    for (const words of ['Shared', 'also used elsewhere', 'Other App', 'Leads came with the program.']) expect(said).toContain(words);
  });
});

describe('an app that is deleted with its parts', () => {
  it('waits in the bin as one line and comes back as one', async () => {
    const { transport, close } = await program();
    const api = createBuilderApi(transport);
    await api.call('POST', '/builder/objects', { name: 'Room__c', label: 'Room', pluralLabel: 'Rooms', description: '', nameField: { type: 'Text', label: 'Room Name' }, allowActivities: false, trackHistory: false, searchable: true });
    await api.create({ kind: 'app', name: 'Rooms', label: 'Rooms App', body: { tabs: ['standard-Lead', 'Room__c'] }, baseVersion: null, summary: '' });
    const check = await appDeleteCheck(api, 'Rooms');
    expect(check.parts.map((p) => p.name)).toEqual(['Room__c']);
    await deleteApp(api, 'Rooms', check.parts.map((p) => p.id), false);
    expect((await api.designs('object')).map((d) => d.name)).not.toContain('Room__c');
    const [line, ...others] = await api.bin();
    expect(others).toEqual([]);
    expect(line).toMatchObject({ kind: 'app', name: 'Rooms' });
    expect(line!.withIt).toBeGreaterThan(3);
    await api.binRestore(line!.id);
    expect((await api.designs('object')).map((d) => d.name)).toContain('Room__c');
    expect((await appDeleteCheck(api, 'Sales')).refused).toContain('not deleted');
    await close();
  }, 60_000);
});
