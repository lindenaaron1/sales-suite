import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../../../packages/platform/src/api.js';
import type { JsonObject } from '../../../../packages/platform/src/contracts.js';
import type { Crm } from '../api/client';
import { CrmProvider } from '../api/context';
import { filesToAdd } from '../record/FlowParts';
import { FlowBody, type FlowRun, type ScreenField } from '../record/FlowScreens';
import { cellText, chosenRows } from '../record/FlowTable';

const draw = (extensionName: string, value: JsonObject, message?: string): string => {
  const field: ScreenField = { name: 'It', fieldType: 'ComponentInstance', extensionName };
  const run = { screen: { name: 'Ask', fields: [field] }, view: { choices: {} }, values: { It: value }, errors: message ? [{ field: 'It', code: 'X', message }] : [], problem: null, refusals: 0, set: () => undefined, flag: () => undefined } as unknown as FlowRun;
  return renderToStaticMarkup(<CrmProvider crm={{ addressLists: () => new Promise(() => undefined) } as unknown as Crm} session={{ objects: [] } as unknown as SessionView}><FlowBody run={run} /></CrmProvider>);
};
const TABLE: JsonObject = {
  label: 'Leads', shouldDisplayLabel: true, selectionMode: 'MULTI_SELECT', total: 2, selectedRows: ['00Q1'],
  columns: [{ name: 'Phone', label: 'Phone', type: 'phone', scale: null, wrapText: false }, { name: 'Email', label: 'E-mail', type: 'email', scale: null, wrapText: false }, { name: 'Call', label: 'Call', type: 'string', scale: null, wrapText: false }],
  rows: [{ id: '00Q1', values: { Phone: '555-0101', Email: 'one@example.com', Call: 'Call now' } }, { id: '00Q2', values: { Phone: null, Email: null, Call: null } }],
};

describe('a phone or an e-mail address on a screen', () => {
  it('is never a link', () => {
    const drawn = [
      draw('flowruntime:phone', { label: 'Phone', value: '555-0101', readonly: true }), draw('flowruntime:email', { label: 'E-mail', value: 'one@example.com' }), draw('flowruntime:datatable', TABLE),
    ].join('');
    expect(drawn).toContain('555-0101');
    expect(drawn).toContain('one@example.com');
    expect(drawn).toContain('Call now');
    expect(drawn).not.toMatch(/<a |href=|tel:|mailto:|data-mail/);
  });
});

describe('the components of a screen', () => {
  it('show what is wrong with them', () => {
    for (const name of ['flowruntime:email', 'flowruntime:phone', 'flowruntime:address', 'forceContent:fileUpload', 'flowruntime:datatable']) expect(draw(name, { label: 'It' }, 'Not like this.'), name).toContain('Not like this.');
  });
  it('mark a line of a required address that is left out, and only that one', () => {
    const html = draw('flowruntime:address', { addressLabel: 'Office', required: true, street: '1 Example Street', city: 'Columbus', province: 'Ohio', country: 'United States' }, 'Complete this field.');
    expect(html.match(/Complete this field\./g)).toHaveLength(1);
  });
  it('take a phone number as it is typed only where the automation has a pattern', () => {
    expect(draw('flowruntime:phone', { label: 'Phone', pattern: '\\d{10}' })).toMatch(/type="text" inputMode="tel"/);
    expect(draw('flowruntime:phone', { label: 'Phone' })).toContain('type="tel"');
  });
  it('upload only files that Next will take', () => {
    const files = (...names: string[]) => names.map((name) => ({ name }));
    const many = Array.from({ length: 25 }, (_, i) => ({ name: `${i}.pdf` }));
    expect(filesToAdd(files('a.PDF', 'b.docx', 'c.png'), 0, '.pdf,.png')).toEqual({ good: files('a.PDF', 'c.png'), problem: "b.docx can't be used here. Accepted formats: .pdf, .png." });
    expect(filesToAdd(files('any'), 24, '')).toEqual({ good: files('any'), problem: null });
    expect(filesToAdd(many, 0, '.pdf')).toEqual({ good: many, problem: null });
    expect(filesToAdd(many, 1, '.pdf')).toEqual({ good: [], problem: 'Upload no more than 25 files.' });
  });
  it('send only the ids of the chosen rows, and leave every other answer as it is', () => {
    expect(chosenRows(TABLE)).toEqual({ selectedRows: ['00Q1'] });
    expect(chosenRows({ value: 'one@example.com' })).toEqual({ value: 'one@example.com' });
    expect(chosenRows('text')).toBe('text');
  });
  it('show dates, numbers and ticks in a table as a record does', () => {
    const cell = (value: string | number | boolean | null, type: string, scale: number | null = null) => cellText(value, { type, scale }, 'America/Menominee');
    expect([cell('2026-12-24', 'date'), cell(1234.5, 'currency', 2), cell(true, 'boolean'), cell('a;b', 'multipicklist'), cell(null, 'currency')]).toEqual(['12/24/2026', '$1,234.50', 'True', 'a; b', '']);
  });
});
