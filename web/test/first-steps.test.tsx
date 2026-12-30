import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../packages/platform/src/api.js';
import { emptyWords } from '../src/sales/lists/empty';
import { ServerNote } from '../src/settings/AiPage';
import { createSettings } from '../src/settings/api';
import { IN_DOCKER, SERVER_GUIDE } from '../src/settings/commands';
import { changesOf, detailsOf, Me } from '../src/settings/Me';
import type { CrmRequest } from '../src/sales/api/client';
import { ToastProvider } from '../src/ui';

describe('the name and the e-mail address of the person', () => {
  const values = { Id: '005A', FirstName: null, LastName: 'Owner', Email: 'olive@example.com' };
  it('can be entered in the settings', () => {
    const session = { user: { id: '005A', values } } as unknown as SessionView;
    const page = renderToStaticMarkup(<ToastProvider><Me api={createSettings(() => Promise.reject(new Error('not asked')))} session={session} onChanged={() => Promise.resolve()} /></ToastProvider>);
    for (const words of ['First name', 'Last name', 'E-mail address', 'value="Owner"', 'value="olive@example.com"']) expect(page).toContain(words);
  });
  it('are sent only where they changed, and an emptied one is taken away', () => {
    const before = detailsOf(values);
    expect(before).toEqual({ FirstName: '', LastName: 'Owner', Title: '', Email: 'olive@example.com', Phone: '' });
    expect(changesOf(before, { ...before, FirstName: ' Olive ', LastName: 'Owner ', Email: '' })).toEqual({ FirstName: 'Olive', Email: null });
    expect(changesOf(before, before)).toEqual({});
  });
  it('are saved on the own user record', async () => {
    const sent: CrmRequest[] = [];
    await createSettings((request) => { sent.push(request); return Promise.resolve({ data: {}, generation: null }); }).me('005A', { FirstName: 'Olive' });
    expect(sent).toEqual([{ method: 'PATCH', path: '/records/User/005A', body: { values: { FirstName: 'Olive' } } }]);
  });
});

describe('an empty list', () => {
  const button = (target: string, label = target) => ({ type: 'standard' as const, target, label });
  const all = { filterScope: 'Everything' as const, filters: [] };
  it('says what to do, with the names the buttons have', () => {
    expect(emptyWords('accounts', all, [button('New'), button('Import')])).toEqual({ title: 'No accounts yet.', text: 'Choose New to add one, or Import to bring a list from a file.' });
    expect(emptyWords('jobs', all, [button('New', 'Add')]).text).toBe('Choose Add to add one.');
    expect(emptyWords('jobs', all, [])).toEqual({ title: 'No jobs yet.', text: undefined });
  });
  it('counts a list of the records of some people as one that shows only some', () => {
    expect(emptyWords('leads', all, [button('New')], true)).toEqual({ title: 'No leads here.', text: 'This list shows only the leads of some people. Choose "All I can see" above the list to see more, or New to add one.' });
  });
  it('does not say that there are none when it shows only some', () => {
    const won = { ...all, filters: [{ field: 'StageName', operation: 'equals' as const, value: 'Won' }] };
    for (const some of [won, { ...all, filterScope: 'Mine' as const }]) {
      expect(emptyWords('opportunities', some, [button('New')])).toEqual({ title: 'No opportunities in this list.', text: 'This list shows only some opportunities. Choose another list to see more, or New to add one.' });
    }
  });
});

describe('Sales Suite on a server of one\'s own', () => {
  const guide = readFileSync(new URL('../../AWS-GUIDE.md', import.meta.url), 'utf8');
  it('is told apart on the page for the AI', () => {
    expect(renderToStaticMarkup(<ServerNote />)).toContain(`href="${SERVER_GUIDE}"`);
  });
  it('has a command for the AI in the guide that starts the connection and asks nothing, because nobody would see the question', () => {
    expect(guide).toContain(`\`ssh -i "<key file>" -o StrictHostKeyChecking=accept-new ubuntu@<address> ${IN_DOCKER.join(' ')}\``);
  });
});
