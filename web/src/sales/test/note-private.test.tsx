// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { box, buttons, crmWith, draw, press, SESSION, type, wait } from '../../../test/dom';
import { NoteWindow } from '../components/notes';
import { NoteEditor } from '../notes/NoteEditor';

const AT = '2026-12-28T10:00:00.000Z';
/** In a team the note has the box; where one person works alone the field is hidden, so the page never hears of it. */
const TEAM = { name: 'Note', nameField: 'Title', fields: [{ name: 'IsPrivate', label: 'Private', type: 'boolean', helpText: 'Only you and the people you share it with see this note. Admins see every note.' }, { name: 'OwnerId', label: 'Owner', type: 'reference', referenceTo: ['User'] }] };
const ALONE = { name: 'Note', nameField: 'Title', fields: [] };
const BEN = { id: '005000000000002AAA', name: 'Ben Rep' };
interface Person { readonly id: string; readonly mayEdit: boolean }

let saved: Record<string, unknown>[];
let shared: (readonly Person[])[];
const open = async (describe: object, more: object = {}): Promise<void> => {
  const note = { id: 'n1', title: 'One', body: '<p>Words</p>', writer: 'Ann Rep', modifiedAt: AT, records: [], isPrivate: false, mine: true, mayEdit: true, mayMove: true, mayDelete: true, shares: [], ...more };
  const crm = crmWith({
    describe: async () => describe,
    lookup: async () => ({ results: [{ id: BEN.id, title: BEN.name, subtitle: null, icon: null }], creatable: [] }),
    send: async ({ method, path, body }: { method: string; path: string; body?: { people: readonly Person[] } }) => {
      if (method !== 'PUT' || !path.endsWith('/shares')) return { data: note };
      shared.push(body!.people);
      return { data: { ...note, shares: body!.people.map((p) => ({ ...p, name: BEN.name })) } };
    },
    record: async () => ({ id: 'n1', values: { Title: note.title, Body: note.body, LastModifiedDate: AT } }),
    update: async (_o: string, _id: string, change: { values: Record<string, unknown> }) => {
      saved.push(change.values);
      return { id: 'n1', values: { ...change.values, LastModifiedDate: AT } };
    },
  });
  await draw(<NoteEditor noteId="n1" onMade={() => undefined} saves={new Map()} />, crm);
  await wait(80);
};
const words = (): string => document.body.textContent ?? '';

describe('a note in a team', () => {
  beforeEach(() => {
    saved = [];
    shared = [];
  });

  it('is marked private by its writer, who reads beside the box who still sees it', async () => {
    await open(TEAM);
    expect(box('Private').checked).toBe(false);
    expect(words()).toContain('Admins see every note.');
    await press(box('Private'));
    await wait(1000);
    expect([box('Private').checked, saved]).toEqual([true, [{ IsPrivate: true }]]);
  });

  it('is shared with single people by its writer: to read, to change, and not any more', async () => {
    await open(TEAM, { isPrivate: true });
    await press(buttons('Share')[0]);
    await press(box('Share With'));
    await wait(80);
    await press([...document.querySelectorAll('[role=option]')].find((o) => o.textContent?.includes(BEN.name)));
    await wait(80);
    expect(shared).toEqual([[{ id: BEN.id, mayEdit: false }]]);
    expect(document.querySelector('[aria-label="Shared with"]')?.textContent).toContain(BEN.name);
    await press(box(`${BEN.name} may change it`));
    expect(shared[1]).toEqual([{ id: BEN.id, mayEdit: true }]);
    await press(buttons(`Stop sharing with ${BEN.name}`)[0]);
    expect(shared[2]).toEqual([]);
    expect(document.querySelector('[aria-label="Shared with"]')).toBeNull();
  });

  it('that somebody else shared to read only can be read: no word of it is changed, and it is shared no further', async () => {
    await open(TEAM, { mine: false, mayEdit: false, mayMove: false, mayDelete: false, isPrivate: true });
    expect(box('Title').disabled).toBe(true);
    expect(document.querySelector('[contenteditable=true]')).toBeNull();
    expect(words()).toContain('Written by Ann Rep. You can read it.');
    expect([buttons('Share'), buttons('Delete'), buttons('Add to Records')].map((b) => b.length)).toEqual([0, 0, 0]);
    expect(document.querySelector('[aria-label="Private"]') ?? [...document.querySelectorAll('label')].find((l) => l.textContent === 'Private') ?? null).toBeNull();
  });

  it('that somebody else shared to change offers its words only: it is not deleted, moved or shared on from here', async () => {
    const records = [{ object: 'Account', id: '001000000000001AAA', name: 'Sample Company' }];
    await open(TEAM, { mine: false, mayEdit: true, mayMove: false, mayDelete: false, isPrivate: true, records });
    expect(box('Title').disabled).toBe(false);
    expect(words()).toContain('Written by Ann Rep. You can change it.');
    expect([buttons('Share'), buttons('Delete'), buttons('Add to Records'), buttons('Remove Sample Company')].map((b) => b.length)).toEqual([0, 0, 0, 0]);
  });

  it('of somebody in the person\'s team is moved and deleted as the server says, and shared by its writer alone', async () => {
    const records = [{ object: 'Account', id: '001000000000001AAA', name: 'Sample Company' }];
    await open(TEAM, { mine: false, mayEdit: true, mayMove: true, mayDelete: true, records });
    expect([buttons('Share'), buttons('Delete'), buttons('Add to Records'), buttons('Remove Sample Company')].map((b) => b.length)).toEqual([0, 1, 1, 1]);
  });
});

describe('the window of a note on a record', () => {
  const PARENT = { object: 'Account', id: '001000000000001AAA' };
  let made: Record<string, unknown>[];
  const window = async (describe: object, note: object | null = null): Promise<void> => {
    made = [];
    const crm = crmWith({
      describe: async () => describe,
      send: async () => ({ data: {} }),
      create: async (_o: string, change: { values: Record<string, unknown> }) => { made.push(change.values); return { id: 'n2', values: change.values }; },
      update: async (_o: string, _id: string, change: { values: Record<string, unknown> }) => { made.push(change.values); return { id: 'n1', values: change.values }; },
    });
    await draw(<NoteWindow note={note as never} parent={PARENT} rich={false} onClose={() => undefined} />, crm);
    await wait(80);
  };
  const labels = (): string[] => [...document.querySelectorAll('label')].map((l) => l.textContent ?? '').filter((l) => l === 'Private');
  const mine = { id: 'n1', values: { Title: 'One', Body: 'Words', OwnerId: SESSION.user.id, IsPrivate: true }, display: {}, access: { edit: true, delete: true } };

  it('makes a new note private from its first save, in a team', async () => {
    await window(TEAM);
    await type(box('Title'), 'Kept to myself');
    await press(box('Private'));
    await press(buttons('Save')[0]);
    expect(made).toEqual([{ Title: 'Kept to myself', Body: '', ParentId: PARENT.id, IsPrivate: true }]);
  });

  it('shows the box of one\'s own note as it is, and opens the note again', async () => {
    await window(TEAM, mine);
    expect(box('Private').checked).toBe(true);
    await press(box('Private'));
    await press(buttons('Save')[0]);
    expect(made).toEqual([{ Title: 'One', Body: 'Words', IsPrivate: false }]);
  });

  it('has no box on the note of somebody else, and none where one person works alone', async () => {
    await window(TEAM, { ...mine, values: { ...mine.values, OwnerId: '005000000000009AAA', IsPrivate: false } });
    expect(labels()).toEqual([]);
    await window(ALONE);
    expect(labels()).toEqual([]);
    await type(box('Title'), 'Plain');
    await press(buttons('Save')[0]);
    expect(made).toEqual([{ Title: 'Plain', Body: '', ParentId: PARENT.id }]);
  });
});

describe('a note where one person works alone', () => {
  it('has no box "Private" and nothing to share', async () => {
    await open(ALONE);
    expect([...document.querySelectorAll('label')].filter((l) => l.textContent === 'Private')).toEqual([]);
    expect(buttons('Share')).toEqual([]);
    expect(box('Title').disabled).toBe(false);
    expect(buttons('Delete').length).toBe(1);
  });
});
