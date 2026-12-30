import { describe, expect, it } from 'vitest';
import { textIn } from '../../../../packages/platform/src/page-engine/index.js';
import { listWords } from '../actionable-lists/calls';
import { addedWords } from '../campaigns/words';
import { keptWords, problemsOf, requestOf, startOf } from '../convert/form';
import { metricLabel } from '../intelligence/Tiles';
import { hasForeignPicture, picturesIn, toSaved, toShown } from '../notes/pictures';

const START = { account: 'Sample Widgets', opportunity: 'Sample Widgets', status: 'Not Started', priority: 'Normal' };
const form = startOf('user-1', '2026-12-21', START);
const existing = (id: string | null) => ({ mode: 'existing', name: '', id }) as const;

describe('converting a lead', () => {
  it('starts with a new account, contact and opportunity named after the company', () => {
    expect(problemsOf(form)).toEqual({});
    expect(requestOf(form, 'Won', 'America/Menominee')).toEqual({
      account: { create: { Name: 'Sample Widgets' } }, contact: { create: {} }, opportunity: { create: { Name: 'Sample Widgets' } }, ownerId: 'user-1', convertedStatus: 'Won', task: null,
    });
  });
  it("starts on the lead's own opportunity and its account when there is one", () => {
    const start = (accountId: string | null) => requestOf(startOf('user-1', '2026-12-21', START, { id: 'o1', accountId }), 'Won', 'America/Menominee');
    expect(start('a1')).toMatchObject({ account: { id: 'a1' }, contact: { create: {} }, opportunity: { id: 'o1' } });
    expect(start(null)).toMatchObject({ account: { create: { Name: 'Sample Widgets' } }, opportunity: { id: 'o1' } });
  });
  it('sends the records that were chosen, and no opportunity when none is wanted', () => {
    const request = requestOf({ ...form, account: existing('a1'), contact: existing('c1'), noOpportunity: true }, 'Won', 'America/Menominee');
    expect(request).toMatchObject({ account: { id: 'a1' }, contact: { id: 'c1' }, opportunity: null });
  });
  it('names what is missing', () => {
    expect(problemsOf({ ...form, ownerId: null, account: { mode: 'new', name: ' ', id: null }, contact: existing(null), opportunity: existing(null) })).toEqual({
      owner: 'Complete this field.', account: 'Complete this field.', contact: 'Choose a contact.', opportunity: 'Choose an opportunity.',
    });
    expect(problemsOf({ ...form, noOpportunity: true, opportunity: existing(null) })).toEqual({});
  });
  it('says what becomes of the notes, files, tasks and e-mails of the lead before the button, in a team', () => {
    const nameOf = (object: string): string => (object === 'Opportunity' ? 'Deal' : object);
    // One person alone, or no new record is read by more people than the lead: nothing to say.
    expect(keptWords(undefined, false, nameOf)).toBeNull();
    expect(keptWords(['Account', 'Contact', 'Opportunity'], true, nameOf)).toBeNull();
    expect(keptWords(['Opportunity'], false, nameOf)).toBe('Without this they go to the deal only, because more people read the other new records than read this lead.');
    expect(keptWords(['Opportunity'], true, nameOf)).toBe('Without this they stay on the converted lead, because more people read the other new records than read this lead.');
    expect(keptWords([], false, nameOf)).toContain('stay on the converted lead');
    expect(requestOf(form, 'Won', 'America/Menominee')).not.toHaveProperty('showToAll');
    expect(requestOf({ ...form, showToAll: true }, 'Won', 'America/Menominee')).toMatchObject({ showToAll: true });
  });
  it('has no opportunity for somebody whose role is closed to them', () => {
    expect(requestOf(startOf('user-1', '2026-12-21', START, null, true), 'Won', 'America/Menominee')).toMatchObject({ opportunity: null });
  });
  it('makes a task only with a subject, and its reminder at the hour of the person', () => {
    const task = { ...form.task, reminder: true };
    expect(requestOf({ ...form, task }, 'Won', 'America/Menominee').task).toBeNull();
    expect(requestOf({ ...form, task: { ...task, subject: 'Call back' } }, 'Won', 'America/Menominee').task).toMatchObject({ Subject: 'Call back', ActivityDate: '2026-12-21', IsReminderSet: true, ReminderDateTime: '2026-12-21T14:00:00.000Z' });
  });
});

describe('the words after adding', () => {
  const none = { added: 0, already: 0, changed: 0, refused: [] };
  it('to a campaign', () => {
    expect(addedWords({ ...none, added: 1 }, 'lead', 'leads', 'Spring')).toEqual({ variant: 'success', title: '1 lead was added to Spring.' });
    expect(addedWords({ ...none, already: 2 }, 'lead', 'leads', 'Spring')).toEqual({ variant: 'info', title: 'No leads were added to Spring.', message: '2 leads were in the campaign already.' });
    expect(addedWords({ ...none, added: 2, refused: [{ id: 'x', message: 'No.' }] }, 'lead', 'leads', 'Spring')).toMatchObject({ variant: 'warning', message: '1 lead could not be added: No.' });
  });
  it('to an actionable list', () => {
    const def = { label: 'Lead', labelPlural: 'Leads' };
    expect(listWords({ added: 1, already: 0 }, def, 'x')).toMatchObject({ variant: 'success' });
    expect(listWords({ added: 0, already: 1 }, def, 'x')).toMatchObject({ variant: 'info', message: '1 lead was in the list already.' });
  });
});

it('names the first tile after the object', () => {
  const usual = (name: string): string => textIn({}, name);
  expect(metricLabel(usual, 'total', 'Contacts')).toBe('Total Contacts');
  expect(metricLabel((name) => (name === 'Tile_total' ? 'All of my {{object}}' : usual(name)), 'total', 'Contacts')).toBe('All of my Contacts');
});

describe('the pictures of a note', () => {
  it('are shown from the browser and saved with the server\'s address', () => {
    const [a, b] = ['a', 'b'].map((c) => `/api/crm/notes/pictures/${c.repeat(8)}-0000-4000-8000-${c.repeat(12)}`) as [string, string];
    const html = `<p><img src="${a}" alt="plan">text<img src="${b}"><img src="${a}"></p>`;
    expect(picturesIn(html)).toEqual([a, b]);
    const shown = new Map([[a, 'blob:one'], [b, 'blob:two']]);
    expect(toShown(html, shown)).toBe('<p><img src="blob:one" alt="plan">text<img src="blob:two"><img src="blob:one"></p>');
    expect(toSaved(toShown(html, shown), shown)).toBe(html);
  });
});

it('knows a picture that was copied out of another note', () => {
  const src = '/api/crm/notes/pictures/aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa';
  const shown = new Map([[src, 'blob:own']]);
  const saved = (address: string): boolean => hasForeignPicture(toSaved(`<p>x<img alt="plan" src="${address}"></p>`, shown));
  expect([saved('blob:own'), saved(src), saved('https://example.com/a.png'), saved('blob:other')]).toEqual([false, false, false, true]);
});
