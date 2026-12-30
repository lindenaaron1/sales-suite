// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { box, buttons, crmWith, dialogs, draw, press, QUESTION, type, wait } from '../../../test/dom';
import { CrmError } from '../api/client';
import { NotesPage } from '../notes/NotesPage';

const AT = '2026-12-28T10:00:00.000Z';
const LATER = '2026-12-28T11:00:00.000Z';
const rows = [{ id: 'n1', title: 'One', line: '', modifiedAt: AT }, { id: 'n2', title: 'Two', line: '', modifiedAt: AT }];
let now: { title: string; body: string; modifiedAt: string };
let sent: { values: Record<string, unknown>; lastModified?: string }[];
let away: boolean;
const crm = crmWith({
  describe: async () => ({ name: 'Note', nameField: 'Title', fields: [] }),
  send: async ({ path }: { path: string }) => {
    if (path.includes('list=')) return { data: rows };
    const id = path.split('/').pop();
    return { data: { id, records: [], access: { edit: true, delete: true }, mayEdit: true, ...(id === 'n1' ? now : { title: 'Two', body: '', modifiedAt: AT }) } };
  },
  record: async () => ({ id: 'n1', values: { Title: now.title, Body: now.body, LastModifiedDate: now.modifiedAt } }),
  update: async (_o: string, _id: string, change: { values: Record<string, unknown>; lastModified?: string }) => {
    if (away) throw new Error('The server gives no answer.');
    sent.push(change);
    if (change.lastModified !== now.modifiedAt) throw new CrmError(409, 'Changed.');
    now = { ...now, title: String(change.values['Title'] ?? now.title), modifiedAt: LATER };
    return { id: 'n1', values: { ...change.values, LastModifiedDate: LATER } };
  },
});
const openNote = async (at: number): Promise<void> => { await press(document.querySelectorAll('[role=option]')[at]); await wait(80); };

describe('the Notes page', () => {
  beforeEach(async () => {
    now = { title: 'One', body: '', modifiedAt: AT };
    sent = [];
    away = false;
    await draw(<NotesPage />, crm);
    await wait(80);
  });

  it('asks before another note takes the place of one that could not be saved', async () => {
    away = true;
    await type(box('Title'), 'Typed while the server was away');
    await wait(1000);
    await openNote(1);
    expect(dialogs()).toEqual([QUESTION]);
    await press(buttons('Keep Editing')[0]);
    expect(box('Title').value).toBe('Typed while the server was away');
    away = false;
    await press(buttons('Try again')[0]);
    await openNote(1);
    expect([dialogs(), box('Title').value, now.title]).toEqual([[], 'Two', 'Typed while the server was away']);
  });

  it('saves the last word before another note opens, without a question', async () => {
    await type(box('Title'), 'One and a half');
    await openNote(1);
    expect([dialogs(), box('Title').value, now.title]).toEqual([[], 'Two', 'One and a half']);
  });

  it('does not write over a newer text of another window, and leaves the choice to the person', async () => {
    now = { title: 'Written in another window', body: '', modifiedAt: '2026-12-28T10:30:00.000Z' };
    await type(box('Title'), 'Mine');
    await wait(1000);
    expect([now.title, box('Title').value]).toEqual(['Written in another window', 'Mine']);
    await press(buttons('Open the New Text')[0]);
    expect(box('Title').value).toBe('Written in another window');
    now = { title: 'And once more', body: '', modifiedAt: '2026-12-28T10:40:00.000Z' };
    await type(box('Title'), 'Mine');
    await wait(1000);
    await press(buttons('Keep Mine')[0]);
    expect([now.title, box('Title').value]).toEqual(['Mine', 'Mine']);
  });
});
