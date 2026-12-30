// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { box, buttons, crmWith, dialogs, draw, key, press, QUESTION, type, wait } from '../../../test/dom';
import { DatePicker, Input } from '../../ui';
import { useRecordEdit, type RecordEdit } from '../fields/edit';
import { EditFooter } from '../fields/EditFooter';

const RECORD = { id: '006000000000001AAA', object: 'Opportunity', values: { Name: 'Sample Deal', CloseDate: '2026-12-31' }, display: {}, access: { edit: true, delete: true } } as unknown as RecordView;
let edit: RecordEdit;
let sent: unknown[] = [];
const crm = crmWith({
  describe: async () => ({ name: 'Opportunity', nameField: 'Name', fields: [] }),
  update: async (_object: string, _id: string, { values }: { values: object }) => { sent.push(values); return { ...RECORD, values: { ...RECORD.values, ...values } }; },
});
function Page() {
  edit = useRecordEdit(RECORD, true, () => undefined);
  const { draft } = edit;
  if (!edit.active) return <p>closed</p>;
  return (
    <>
      <Input label="Name" value={String(draft.values['Name'] ?? '')} onChange={(v) => draft.set('Name', v)} />
      <DatePicker label="Close Date" value={draft.values['CloseDate'] as string} onChange={(v) => draft.set('CloseDate', v)} onProblem={(p) => draft.flag('CloseDate', p)} />
      <EditFooter edit={edit} />
    </>
  );
}

describe('the keys of a record page that is being edited', () => {
  beforeEach(async () => {
    sent = [];
    await draw(<Page />, crm);
    await act(async () => edit.start('CloseDate'));
  });

  it('Ctrl+S saves a date that was typed and not yet left', async () => {
    await type(box('Close Date'), '1/15/2027');
    await key(box('Close Date'), 's', { ctrlKey: true });
    expect(sent).toEqual([{ CloseDate: '2027-01-15' }]);
    expect(edit.active).toBe(false);
  });

  it('Ctrl+S with a wrong date says so and keeps the edit open', async () => {
    await type(box('Close Date'), '1/45/2027');
    await key(box('Close Date'), 's', { ctrlKey: true });
    expect(sent).toEqual([]);
    expect(edit.active).toBe(true);
    expect(Object.keys(edit.draft.errors.fields)).toEqual(['CloseDate']);
  });

  it('Escape and Cancel ask before typed text is lost', async () => {
    await type(box('Name'), 'A long name');
    await key(box('Name'), 'Escape');
    expect([edit.active, dialogs()]).toEqual([true, [QUESTION]]);
    await press(buttons('Keep Editing')[0]);
    expect([edit.active, dialogs(), box('Name').value]).toEqual([true, [], 'A long name']);
    await press(buttons('Cancel')[0]);
    await press(buttons('Leave Without Saving')[0]);
    expect([edit.active, dialogs()]).toEqual([false, []]);
  });

  it('Escape closes at once while nothing was changed', async () => {
    await key(document.body, 'Escape');
    await wait();
    expect([edit.active, dialogs()]).toEqual([false, []]);
  });
});
