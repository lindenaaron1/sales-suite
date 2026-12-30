// @vitest-environment jsdom
import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordView, SessionView } from '../../../../packages/platform/src/api.js';
import { useUnsaved } from '../../lib/unsaved';
import { buttons, crmWith, dialogs, draw, press, QUESTION, SESSION, wait } from '../../../test/dom';
import type { KanbanBoardProps } from '../../ui';
import { CrmError } from '../api/client';
import { updateOf } from '../lists/cells';
import { ListPage } from '../lists/ListPage';

let board: KanbanBoardProps;
vi.mock('../../ui', async (real) => ({ ...await real<object>(), KanbanBoard: (props: KanbanBoardProps) => { board = props; return null; } }));
// What is typed in a record or in the cells of a table, without all that belongs to them.
vi.mock('../record/RecordPage', () => ({ RecordPage: ({ id }: { id: string }) => <Typing name={`record ${id}`} /> }));
vi.mock('../lists/ListTable', () => ({ ListTable: () => <Typing name="table" /> }));
function Typing({ name }: { readonly name: string }) {
  const [typed, setTyped] = useState(false);
  useUnsaved(typed);
  return <button type="button" onClick={() => setTyped(true)}>{typed ? `typed in ${name}` : `type in ${name}`}</button>;
}

const LEAD = {
  name: 'Lead', label: 'Lead', labelPlural: 'Leads', nameField: 'Name', childRelationships: [],
  fields: [{ name: 'Name', label: 'Name', type: 'string', updateable: true }, { name: 'OwnerId', label: 'Owner', type: 'reference' }, { name: 'Status', label: 'Status', type: 'picklist', updateable: true, picklist: ['Open', 'Working', 'Closed'].map((v) => ({ value: v, label: v, active: true })) }],
};
const rows = ['a', 'b'].map((id) => ({ id, object: 'Lead', values: { Name: id, Status: 'Open', LastModifiedDate: 'T1' }, display: { Name: `Lead ${id}`, Status: 'Open' }, access: { edit: true, delete: true } }) as unknown as RecordView);
let display: string;
let moves: { readonly id: string; readonly change: unknown; readonly answer: (error?: Error) => void }[];
const crm = crmWith({
  describe: async () => LEAD, lists: async () => ({ object: 'Lead', pinned: 'All', lists: [{ name: 'All', label: 'All Leads', pinned: true }], settings: { display } }), recent: async () => [],
  listQuery: async () => ({ total: 2, records: rows, columns: [{ field: 'Name', label: 'Name', sortable: true, editable: true }], buttons: [], filtersLocked: false, list: { name: 'Lead.All', label: 'All Leads', version: 3, body: { filterScope: 'Everything', columns: ['Name'], filters: [] } } }),
  query: async () => ({ total: 2, records: rows }), groups: async () => [], layout: async () => ({}), keepSetting: async () => undefined,
  update: (_o: string, id: string, change: unknown) => new Promise((done, fail) => { moves.push({ id, change, answer: (error) => (error ? fail(error) : done(rows[0])) }); }),
});
const session = { ...SESSION, objects: [{ name: 'Lead', label: 'Lead', labelPlural: 'Leads', nameField: 'Name', icon: 'standard:lead' }] } as unknown as SessionView;
const open = async (as: string): Promise<void> => { display = as; moves = []; await draw(<ListPage object="Lead" name="All" />, crm, session); await wait(60); };
const choose = async (label: string): Promise<void> => { await press(buttons('Select list display')[0]); await press([...document.querySelectorAll('[role^=menuitem]')].find((i) => i.textContent?.includes(label))); };

const owners = async (whose: RegExp): Promise<void> => {
  await press([...document.querySelectorAll('.dl-side-panel button')].find((b) => b.textContent?.includes('Filter by Owner')));
  await press([...document.querySelectorAll<HTMLInputElement>('input[type=radio]')].find((r) => whose.test(r.labels?.[0]?.textContent ?? '')));
  await press(buttons('Done')[0]);
};

describe('an open list', () => {
  beforeEach(() => localStorage.clear());

  it('is saved a second time before it was read again, on top of what was just saved', async () => {
    await open('table');
    const on: unknown[] = [];
    crm.listSave = (async (_object: string, _name: string, { version }: { version: number }) => { on.push(version); return { version: 4 }; }) as never;
    await press(buttons('Show filters')[0]);
    await owners(/My/);
    await press(buttons('Save')[0]);
    await press(buttons('Add Filter')[0]);
    await press(buttons('Done')[0]);
    await press(buttons('Save')[0]);
    expect(on).toEqual([3, 4]);
  });

  it('asks before another record takes the place of the one that is being edited beside it', async () => {
    await open('split');
    const options = () => document.querySelectorAll('[role=option]');
    await press(options()[0]);
    await press(buttons('type in record a')[0]);
    await press(options()[1]);
    expect([dialogs(), buttons('typed in record a').length]).toEqual([[QUESTION], 1]);
    await press(buttons('Leave Without Saving')[0]);
    expect(buttons('type in record b')).toHaveLength(1);
  });

  it('asks before another display takes changed cells away', async () => {
    await open('table');
    await press(buttons('type in table')[0]);
    await choose('Split View');
    expect([dialogs(), buttons('typed in table').length]).toEqual([[QUESTION], 1]);
  });

  it('keeps changed filters when their panel is closed or another display is chosen', async () => {
    await open('table');
    await press(buttons('Show filters')[0]);
    await owners(/My/);
    const words = (): string => document.querySelector('.dl-side-panel')?.textContent ?? '';
    const changed = words();
    expect(changed).toMatch(/Save/);
    await press(buttons('Hide filters')[0]);
    await choose('Kanban');
    await press(buttons('Show filters')[0]);
    expect(words()).toBe(changed);
  });
});

describe('a record that somebody else changed while it was changed in a list', () => {
  it('is saved with the stamp it had when the person began', () => {
    const cells = { Name: { values: { Name: 'New' }, names: {} } };
    const newer = (more: object) => ({ ...rows[0]!, values: { ...rows[0]!.values, LastModifiedDate: 'T2', ...more } }) as RecordView;
    const began = rows[0];
    expect(updateOf('a', cells, [newer({ Name: 'Theirs' })], began)).toMatchObject({ lastModified: 'T1' });
    expect(updateOf('a', cells, [], began)).toMatchObject({ lastModified: 'T1' });
    // Another field is not in the way.
    expect(updateOf('a', cells, [newer({ Status: 'Closed' })], began)).toMatchObject({ lastModified: 'T2' });
  });

  it('goes back to its column alone, and a card moved meanwhile stays', async () => {
    await open('kanban');
    const column = (id: string) => board.columns.find((c) => c.cards.some((card) => card.id === id))?.id;
    expect([column('a'), column('b')]).toEqual(['Open', 'Open']);
    await act(async () => { board.onMove?.('a', 'Working', 'Open'); });
    await act(async () => { board.onMove?.('b', 'Closed', 'Open'); });
    await wait();
    expect(moves.map((m) => m.change)).toMatchObject([{ lastModified: 'T1' }, { lastModified: 'T1' }]);
    crm.query = (() => new Promise(() => undefined)) as never;
    await act(async () => { moves[0]!.answer(new CrmError(400, 'Not allowed.')); });
    await wait();
    expect([column('a'), column('b')]).toEqual(['Open', 'Closed']);
  });
});
