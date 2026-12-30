// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { ClosedToView, PersonRow } from '../../../packages/platform/src/team-api.js';
import { OffWindow } from '../../src/settings/team/People';
import { buttons, draw, press, wait } from '../dom';

const person = (id: string, firstName: string, more: Partial<PersonRow> = {}): PersonRow => ({
  id, firstName, lastName: 'Sample', loginName: firstName.toLowerCase(), email: '', title: '', phone: '', role: 'rep', managerId: null, apps: null, state: 'active', hasAuthenticator: true, lastSeenAt: null, invitedUntil: null, ...more,
});
const PEOPLE = [person('005000000000001AAA', 'Leaving', { records: 14 }), person('005000000000002AAA', 'Ben'), person('005000000000003AAA', 'Cara')];
const NO_PRIVATE = { privateOnes: 0, saidOfPrivate: null };
const options = (): Element[] => [...document.querySelectorAll('[role=option]')];
const choose = async (name: string): Promise<void> => {
  await press(document.querySelector('[role=combobox]') ?? undefined);
  await press(options().find((o) => o.textContent?.includes(name)));
};

describe('the window that switches a person off', () => {
  it('says what the receiver of the records can\'t open, before Deactivate can be pressed', async () => {
    const asked: string[][] = [];
    let [answer, off] = [(_: ClosedToView): void => undefined, [] as (string | null)[]];
    const closedTo = (id: string, to: string): Promise<ClosedToView> => { asked.push([id, to]); return new Promise((go) => { answer = go; }); };
    await draw(<OffWindow person={PEOPLE[0]!} people={PEOPLE} busy={false} error={null} onClose={() => undefined} onOff={(to) => { off = [...off, to]; }} closedTo={closedTo} />);
    expect(asked).toEqual([]);
    await choose('Ben Sample');
    expect(asked).toEqual([['005000000000001AAA', '005000000000002AAA']]);
    expect(buttons('Deactivate')[0]!.disabled).toBe(true);
    answer({ records: 14, said: "Ben Sample can't open opportunities: 14 records will belong to somebody who can't see them.", ...NO_PRIVATE });
    await wait();
    expect(document.body.textContent).toContain("Ben Sample can't open opportunities: 14 records will belong to somebody who can't see them.");
    expect(buttons('Deactivate')[0]!.disabled).toBe(false);
    // Another receiver: the sentence of the first goes at once.
    await choose('Cara Sample');
    expect(document.body.textContent).not.toContain("Ben Sample can't open");
    answer({ records: 0, said: null, ...NO_PRIVATE });
    await wait();
    await press(buttons('Deactivate')[0]);
    expect(off).toEqual(['005000000000003AAA']);
  });

  it('says which private notes and events the receiver can then read', async () => {
    let answer = (_: ClosedToView): void => undefined;
    const closedTo = (): Promise<ClosedToView> => new Promise((go) => { answer = go; });
    await draw(<OffWindow person={PEOPLE[0]!} people={PEOPLE} busy={false} error={null} onClose={() => undefined} onOff={() => undefined} closedTo={closedTo} />);
    await choose('Ben Sample');
    answer({ records: 0, said: null, privateOnes: 3, saidOfPrivate: '3 private events and notes go to Ben Sample, who can then read them.' });
    await wait();
    expect(document.body.textContent).toContain('3 private events and notes go to Ben Sample, who can then read them.');
    // It is no fault of the receiver: nothing says to choose somebody else.
    expect(document.body.textContent).not.toContain('Give them to somebody who can');
    expect(buttons('Deactivate')[0]!.disabled).toBe(false);
    // Another receiver: the sentence of the first goes at once.
    await choose('Cara Sample');
    expect(document.body.textContent).not.toContain('go to Ben Sample');
  });
});
