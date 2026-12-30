// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { buttons, crmWith, draw, wait } from '../../../test/dom';
import { EmailForm } from '../composers/EmailForm';

describe('an e-mail with a file that is still on its way', () => {
  it('waits for the file', async () => {
    let done: (file: object) => void = () => undefined;
    const place = { body: document.createElement('div'), foot: document.createElement('div') };
    const record = { id: '00Q000000000001AAA', object: 'Lead', values: { Email: 'lead@example.com' }, display: {} } as never;
    let dirty = false;
    await draw(<EmailForm about={{ recordIds: ['00Q000000000001AAA'], record } as never} place={place} onClose={() => undefined} onDirty={(d) => { dirty = d; }} />,
      crmWith({ describe: async () => ({ name: 'Lead', nameField: 'Name', fields: [] }), upload: () => new Promise((go) => { done = go; }) }));
    document.body.append(place.body, place.foot);
    const picker = place.foot.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(picker, 'files', { value: [new File(['words'], 'offer.pdf')] });
    await act(async () => { picker.dispatchEvent(new Event('change', { bubbles: true })); });
    expect([buttons('Write Down')[0]!.disabled, dirty, place.foot.textContent?.includes('Uploading')]).toEqual([true, true, true]);
    await act(async () => done({ id: 'f1', name: 'offer.pdf' }));
    await wait();
    expect([buttons('Write Down')[0]!.disabled, place.body.textContent?.includes('offer.pdf')]).toEqual([false, true]);
  });
});
