import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DescribeView, RecordView, SessionView } from '../../../../packages/platform/src/api.js';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import type { Crm } from '../api/client';
import { CrmProvider } from '../api/context';
import { headerField } from '../components/highlights';
import { useCells } from '../components/related';
import { FieldValue } from '../fields/FieldValue';
import { PageField } from '../fields/PageField';
import { wordsOf } from '../fields/words';
import { columnOf } from '../lists/cells';
import { linksUnder } from '../nav/links';

// The cleaner needs a browser, and web/e2e/ui/keyboard.spec.ts tests it there.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => undefined, sanitize: (html: string) => html }) }));
beforeAll(() => { vi.stubGlobal('window', {}); });
afterAll(() => { vi.unstubAllGlobals(); });

const POINTS = '1. Fees &amp; service<br>2. <a href="https://example.com/a?b=1&amp;c=2" target="_blank">Plan</a>';
const WORDS = '1. Fees & service\n2. Plan';
const field = { name: 'Points__c', label: 'Points', type: 'formula', resultType: 'string', htmlFormatted: true } as unknown as FieldDef;
const lead = { name: 'Lead', nameField: 'Name', fields: [field] } as unknown as DescribeView;
const opportunity = { name: 'Opportunity', nameField: 'Name', fields: [{ name: 'Lead__c', label: 'Lead', type: 'reference', relationshipName: 'Lead__r' }] } as unknown as DescribeView;
const [own, through, plain] = ['Points__c', 'Lead__r.Points__c', 'Lead__r.Company'];
const record: RecordView = {
  id: '006000000000001AAA', object: 'Opportunity', access: { edit: true, delete: true }, values: { [own]: POINTS, [through]: POINTS, [plain]: 'A <b> C' },
  display: { [own]: POINTS, [through]: POINTS, [plain]: 'A <b> C' }, html: [own, through],
};
const draw = (what: ReactNode): string => renderToStaticMarkup(<CrmProvider crm={{} as Crm} session={{ objects: [], user: {} } as unknown as SessionView}>{what}</CrmProvider>);

it('a text on several lines keeps them on the page of a record', () => {
  const words = { ...field, htmlFormatted: false } as FieldDef;
  const lines = { ...record, display: { [own]: '1. One\n2. Two' }, html: [] };
  expect(draw(<FieldValue field={words} record={lines} />)).toBe('<span class="dl-long-text">1. One\n2. Two</span>');
  expect(draw(<FieldValue field={words} record={lines} short />)).toBe('1. One\n2. Two');
});

describe('the words of an HTML value', () => {
  it('have no tags, and read the signs that HTML writes in another way', () => {
    expect(wordsOf(POINTS)).toBe(WORDS);
    expect(wordsOf('<img src="/flag_red.gif" alt="Red > off"> Outside office hours')).toBe('Outside office hours');
    expect(wordsOf('<img src="/flag_red.gif" alt="Red">')).toBe('Red');
    expect(wordsOf('5 < 6 &lt;now&gt; it&#39;s&nbsp;on')).toBe("5 < 6 <now> it's on");
  });
});

describe('an HTML value', () => {
  it.each([own, through])('in a list (%s): formatted, and words under the mouse', (path) => {
    const column = columnOf({ field: path, label: 'Points', sortable: false, editable: false } as Parameters<typeof columnOf>[0], { describe: lead, inlineEdit: false, wrap: false, links: linksUnder('/sales'), selected: [] });
    expect(column.text!(record)).toBe(WORDS);
    expect(draw(column.render(record, 0))).toContain(POINTS);
  });

  it('in a related list: formatted, and words under the mouse', () => {
    const Row = () => { const { cell, text } = useCells('Opportunity'); return <p title={text(record, through)}>{cell(record, through)}{cell(record, plain)}</p>; };
    const row = draw(<Row />);
    expect(row).toContain('title="1. Fees &amp; service\n2. Plan"');
    expect(row).toContain(POINTS);
    expect(row).toContain('A &lt;b&gt; C');
  });

  it('on a page and in its header, read through a lookup: formatted, and other text stays as it is', () => {
    const page = (path: string) => draw(<PageField describe={opportunity} record={record} path={path} edit={null} />);
    const header = (path: string) => draw(headerField(opportunity, record, path)!.value);
    for (const shown of [page, header]) {
      expect(shown(through)).toContain(POINTS);
      expect(shown(plain)).toContain('A &lt;b&gt; C');
    }
  });
});
