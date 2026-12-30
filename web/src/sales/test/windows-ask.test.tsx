// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import { box, buttons, crmWith, dialogs, draw, key, press, QUESTION, type } from '../../../test/dom';
import { SectionWindow } from '../../app-builder/objects/layouts/Windows';
import { CrmError } from '../api/client';
import { bodyOf } from '../lists/body';
import { ListWindow } from '../lists/ListWindows';
import { RecordWindow } from '../record/RecordWindow';

const field = (name: string) => ({ name, label: name, type: 'string', createable: true, updateable: true, access: 'edit' });
const LEAD = { name: 'Lead', label: 'Lead', labelPlural: 'Leads', nameField: 'Name', childRelationships: [], fields: [field('Company'), field('Region')] } as unknown as DescribeView;

describe('a window with typed text', () => {
  it('asks before Escape or Cancel closes it, and only then', async () => {
    let closed = 0;
    const crm = crmWith({ describe: async () => LEAD, newDefaults: async () => ({}), layout: async () => ({}) });
    const window_ = <RecordWindow mode="new" object="Lead" id={null} options={{}} onClose={() => { closed += 1; }} />;
    await draw(window_, crm);
    await type(box('Company'), 'Sample Company');
    await key(box('Company'), 'Escape');
    expect([closed, dialogs().at(-1)]).toEqual([0, QUESTION]);
    await key(document.activeElement!, 'Escape');
    expect([closed, dialogs().includes(QUESTION), box('Company').value]).toEqual([0, false, 'Sample Company']);
    await press(buttons('Cancel')[0]);
    await press(buttons('Leave Without Saving')[0]);
    expect(closed).toBe(1);
    await draw(window_, crm);
    await key(box('Company'), 'Escape');
    expect(closed).toBe(2);
  });

  it('asks in the App Builder too, and not after OK', async () => {
    let [closed, done] = [0, ''];
    await draw(<SectionWindow section={{ id: 's', label: 'About', onDetail: true, onEdit: true, tabOrder: 'leftRight', columns: [[], []] } as never} onClose={() => { closed += 1; }} onDone={(s) => { done = s.label; }} />);
    await type(box('Section Name'), 'About the shop');
    await press(buttons('Cancel')[0]);
    expect([closed, dialogs().at(-1)]).toEqual([0, QUESTION]);
    await press(buttons('Keep Editing')[0]);
    await press(buttons('OK')[0]);
    expect([closed, done, dialogs().includes(QUESTION)]).toEqual([0, 'About the shop', false]);
  });

  it('is made with the shared question everywhere', () => {
    const src = join(import.meta.dirname, '../..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => /^(sales|app-builder)\/.*\.tsx$/.test(f) && !f.includes('/test/'));
    // Nothing is written in these: one only shows what was written, the other only makes a file.
    const free = new Set(['sales/composers/EmailParts.tsx PreviewWindow', 'app-builder/data/export/ExportWindow.tsx ExportWindow']);
    const wrong = files.flatMap((f) => readFileSync(join(src, f), 'utf8').split(/\n(?=(?:export )?function )/).filter((part) => /<Modal /.test(part) && /onClose=\{onClose\}/.test(part) && /<(Input|Textarea|RichText\w*|DualListbox|FormulaEditor)\b/.test(part)).map((part) => `${f} ${/function (\w+)/.exec(part)?.[1]}`));
    expect(wrong.filter((w) => !free.has(w))).toEqual([]);
  });
});

describe('the window for a new record', () => {
  it('sends a box that was filled in and then emptied as blank, not as if it was never there', async () => {
    const sent: unknown[] = [];
    const crm = crmWith({ describe: async () => LEAD, newDefaults: async () => ({ Region: 'West' }), layout: async () => ({}), create: async (_o: string, { values }: { values: object }) => { sent.push(values); return { id: '00Q000000000001AAA', object: 'Lead', values, display: {} }; } });
    await draw(<RecordWindow mode="new" object="Lead" id={null} options={{}} onClose={() => undefined} />, crm);
    expect(box('Region').value).toBe('West');
    await type(box('Region'), '');
    await type(box('Company'), 'Sample Company');
    await press(buttons('Save')[0]);
    expect(sent).toEqual([{ Company: 'Sample Company', Region: null }]);
  });

  it('says so when it could not be read, and tries again', async () => {
    let answers = false;
    const crm = crmWith({ describe: async () => { if (!answers) throw new Error('There is no answer.'); return LEAD; }, newDefaults: async () => ({}), layout: async () => ({}) });
    await draw(<RecordWindow mode="new" object="Lead" id={null} options={{}} onClose={() => undefined} />, crm);
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('There is no answer.');
    answers = true;
    await press(buttons('Try again')[0]);
    expect(box('Company').value).toBe('');
  });
});

describe('a list view that somebody else changed meanwhile', () => {
  it('is not written over until the person says so, and the typed name stays', async () => {
    const sent: unknown[] = [];
    let [stale, saved] = [0, 0];
    const crm = crmWith({ listSave: async (_o: string, _n: string, { label, version }: { label: string; version?: number }) => { sent.push([label, version]); if (version === 3) throw new CrmError(409, 'Changed.'); return { version: 5 }; } });
    const list = (version: number) => ({ name: 'Lead.Mine', label: 'My Leads', version, body: { columns: ['Company'] } }) as never;
    const props = { kind: 'rename', describe: LEAD, body: bodyOf({ columns: ['Company'] }), kanban: { groupBy: '', summarizeBy: null }, onKanban: () => undefined, onClose: () => undefined, onDeleted: () => undefined, onStale: () => { stale += 1; }, onSaved: () => { saved += 1; } } as const;
    await draw(<ListWindow {...props} list={list(3)} />, crm);
    await type(box('List Name'), 'Leads of the North');
    await press(buttons('Save')[0]);
    expect([sent, stale, saved, box('List Name').value]).toEqual([[['Leads of the North', 3]], 1, 0, 'Leads of the North']);
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('changed somewhere else');
  });
});
