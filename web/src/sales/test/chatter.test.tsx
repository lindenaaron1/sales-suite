// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { hasUnsaved, useGo } from '../../lib/unsaved';
import { buttons, crmWith, dialogs, draw, press, QUESTION, type, wait } from '../../../test/dom';
import { CHATTER } from '../components/chatter';
import { CONTAINERS } from '../components/containers';
import { PageContext } from '../page/context';
import { OPPORTUNITY_COMPONENTS } from '../sales/opportunity';

const post = { id: 'p1', by: 'Sample Owner', at: '2026-12-28T10:00:00.000Z', html: '<p>First</p>', likes: 0, liked: false, comments: [], mine: true, poll: null, record: null };
let refuse = false;
const crm = crmWith({
  send: async () => ({ data: { posts: [post], more: null } }),
  update: async () => { if (refuse) throw new Error('The server gives no answer.'); return { values: { LastModifiedDate: '2' } }; },
});
const record = { id: '006000000000001AAA', object: 'Opportunity', values: { LastModifiedDate: '1', Notes__c: 'Old' }, display: {}, access: { edit: true } };
const part = (identifier: string, componentName: string, properties: Readonly<Record<string, string>> = {}) =>
  ({ componentInstance: { identifier, componentName, componentInstanceProperties: Object.entries(properties).map(([name, value]) => ({ name, value })), visibilityRule: null } });
const TABS = part('tabs', 'flexipage:tabset', { tabs: 'all' });
const body = {
  flexiPageRegions: [
    { name: 'all', itemInstances: [part('one', 'flexipage:tab', { title: 'Feed', body: 'first' }), part('two', 'flexipage:tab', { title: 'Notes', body: 'second' })] },
    { name: 'first', itemInstances: [part('feed', CHATTER[0]!.name)] },
    { name: 'second', itemInstances: [part('notes', 'c:oppNotes', { fieldName: 'Notes__c', label: 'My Notes' })] },
  ],
};
let go: (path: string) => void;
const Tabs = CONTAINERS[0]!.draw;
function Page() {
  go = useGo();
  const page = { record, body, mode: 'run', made: false, hooks: {}, visibility: {}, registry: new Map([...CHATTER, ...OPPORTUNITY_COMPONENTS].map((c) => [c.name, c])) };
  return <PageContext.Provider value={page as never}><Tabs component={TABS.componentInstance as never} place={{ region: 'main', index: 0 }} /></PageContext.Provider>;
}
const boxes = () => [...document.querySelectorAll<HTMLElement>('[contenteditable="true"]')];
const tab = (name: string) => [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === name);

describe('text that is being written on a record page', () => {
  it('counts as unsaved, and stays when another tab is looked at', async () => {
    await draw(<Page />, crm);
    expect(hasUnsaved()).toBe(false);
    await type(boxes()[0], 'A long post');
    await wait();
    expect(hasUnsaved()).toBe(true);
    await act(async () => go('/sales'));
    expect(dialogs()).toEqual([QUESTION]);
    await press(buttons('Keep Editing')[0]);
    await press(tab('Notes'));
    await press(tab('Feed'));
    expect(boxes()[0]!.textContent).toBe('A long post');
  });

  it('stays when the word Comment is pressed again', async () => {
    await draw(<Page />, crm);
    await press(buttons('Comment')[0]);
    await type(boxes()[1], 'A long comment');
    await wait();
    expect(hasUnsaved()).toBe(true);
    await press(buttons('Comment')[0]);
    expect(boxes()[1]!.textContent).toBe('A long comment');
  });

  it('counts as unsaved in the notes box until it was saved', async () => {
    refuse = true;
    await draw(<Page />, crm);
    await press(tab('Notes'));
    const notes = document.querySelector('textarea')!;
    await type(notes, 'New words');
    await act(async () => notes.blur());
    await wait();
    expect([hasUnsaved(), document.body.textContent?.includes('Could not save the notes')]).toEqual([true, true]);
    refuse = false;
    await act(async () => { notes.focus(); });
    await act(async () => notes.blur());
    await wait();
    expect(hasUnsaved()).toBe(false);
  });
});
