// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buttons, crmWith, draw, press } from '../../../test/dom';
import { DeleteWindow } from '../record/DeleteWindow';

const ID = '001000000000001AAA';

describe('the window that asks before a delete', () => {
  it('says what of other people goes with the record, before Delete can be pressed', async () => {
    let [answer, removed] = [(_: { ofOthers: number; said: string | null }): void => undefined, 0];
    const crm = crmWith({ goesAlong: () => new Promise((go) => { answer = go; }), remove: async () => { removed += 1; } });
    await draw(<DeleteWindow object="Account" id={ID} name="Sample Company" after="stay" onClose={() => undefined} />, crm);
    expect(buttons('Delete')[0]!.disabled).toBe(true);
    expect(document.body.textContent).not.toContain('go with it');
    answer({ ofOthers: 4, said: '4 tasks and notes of other people go with it, and so does anything else that other people keep on it.' });
    await press(document.body);
    expect(document.body.textContent).toContain('Its tasks and events go to the Recycle Bin with it. 4 tasks and notes of other people go with it, and so does anything else that other people keep on it.');
    expect(buttons('Delete')[0]!.disabled).toBe(false);
    await press(buttons('Delete')[0]);
    expect(removed).toBe(1);
  });

  it('says no more than before when nothing of others goes, or when the program can\'t say', async () => {
    for (const goesAlong of [async () => ({ ofOthers: 0, said: null }), async () => { throw new Error('No connection'); }]) {
      await draw(<DeleteWindow object="Account" id={ID} name="Sample Company" after="stay" onClose={() => undefined} />, crmWith({ goesAlong }));
      expect(document.querySelector('.sf-confirm-text')!.textContent).toBe('Are you sure you want to delete this account? Its tasks and events go to the Recycle Bin with it.');
      expect(buttons('Delete')[0]!.disabled).toBe(false);
    }
  });
});
