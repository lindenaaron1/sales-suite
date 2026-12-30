import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '../../src/contracts.js';
import { bindField } from '../../src/formula/bind.js';
import { markHtmlFormulas } from '../../src/records/html-formulas.js';
import type { FieldModel, Model, ObjectModel } from '../../src/records/model.js';
import { formatValue } from '../../src/reports/format.js';
import { CRM, field, lead, testPlatform, type TestPlatform } from '../support/platform.js';

const formula = (name: string, source: string, more: JsonObject = {}) =>
  field(name, name.split('.')[1]!, { type: 'Text', formula: source, formulaTreatBlanksAs: 'BlankAsBlank', ...more });

const HTML = {
  'Lead.Points__c': '"First: " & Company & br() & "Second"',
  'Lead.Again__c': 'City & " - " & Points__c',
  'Lead.Third__c': 'UPPER(Again__c)',
  'Opportunity.Lead_Points__c': '"Lead " & Lead__r.Again__c',
};
const PLAIN = {
  'Lead.Only_Words__c': '"Write BR() or HYPERLINK(...)" /* BR() */ & City',
  'Lead.Plain_City__c': 'UPPER(City)',
  'Opportunity.Lead_City__c': 'Lead__r.Plain_City__c',
};

let p: TestPlatform;
beforeAll(async () => {
  p = await testPlatform([
    ...CRM, ...Object.entries({ ...HTML, ...PLAIN }).map(([name, source]) => formula(name, source)),
    formula('Lead.Points_Length__c', 'LEN(Points__c)', { type: 'Number', precision: 18, scale: 0 }),
    formula('Lead.Length_Words__c', '"Length " & TEXT(Points_Length__c)'),
  ]);
});
afterAll(() => p.db.close());

describe('a text formula is HTML', () => {
  const flagOf = async (name: string) => {
    const [object, own] = name.split('.') as [string, string];
    return (await p.records.describe(object)).fields.find((f) => f.name === own)!.htmlFormatted ?? false;
  };

  it.each(Object.keys(HTML))('when it breaks a line or names one that does, also through a lookup: %s', async (name) => {
    expect(await flagOf(name)).toBe(true);
  });

  it.each([...Object.keys(PLAIN), 'Lead.Points_Length__c'])('but not for words, comments or numbers: %s', async (name) => {
    expect(await flagOf(name)).toBe(false);
  });

  it('exactly when the engine makes it so', async () => {
    const { fields } = await p.records.describe('Lead');
    const env = { object: 'Lead', blankAsZero: false, field: (path: string) => fields.find((f) => f.name.toLowerCase() === path.toLowerCase()) ?? null };
    const texts = fields.filter((f) => f.type === 'formula' && f.resultType === 'string');
    expect(texts.map((f) => [f.name, f.htmlFormatted])).toEqual(texts.map((f) => [f.name, bindField(f.name, env).node.html]));
    expect(texts.length).toBeGreaterThan(5);
  });

  it('and formulas that name each other end the search', () => {
    const made = (name: string, source: string) => ({ object: 'Lead', name, type: 'formula', resultType: 'string', formula: source, htmlFormatted: false }) as unknown as FieldModel;
    const fields = [made('One__c', 'Two__c'), made('Two__c', 'One__c'), made('Three__c', 'Four__c'), made('Four__c', 'Three__c & BR()')];
    const object = { fields, byName: new Map(fields.map((f) => [f.name.toLowerCase(), f])), byRelationship: new Map() } as unknown as ObjectModel;
    markHtmlFormulas({ objects: new Map([['lead', object]]), find: () => null } as unknown as Model);
    expect(fields.map((f) => f.htmlFormatted)).toEqual([false, false, true, true]);
  });
});

it('is its words in a report, in a row and as a group', async () => {
  const def = (await p.records.describe('Lead')).fields.find((f) => f.name === 'Again__c')!;
  expect(formatValue('Ashton - First: A &amp; B<br>Second', def, 'America/Chicago')).toBe('Ashton - First: A & B\nSecond');
});

it('the text of a merge field in it stays text', async () => {
  const { id } = await p.records.create(p.ctx(), 'Lead', lead('<b>Example</b> & Co', { City: '<i>Ashton</i>' }));
  const opportunity = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Plan', StageName: 'Contacted', CloseDate: '2027-03-01', Lead__c: id });
  const points = 'First: &lt;b&gt;Example&lt;/b&gt; &amp; Co<br>Second';
  expect((await p.records.get(p.ctx(), 'Lead', id))!.values).toMatchObject({ Points__c: points, Again__c: `&lt;i&gt;Ashton&lt;/i&gt; - ${points}`, Plain_City__c: '<I>ASHTON</I>' });
  expect((await p.records.get(p.ctx(), 'Opportunity', opportunity.id))!.values['Lead_Points__c']).toBe(`Lead &lt;i&gt;Ashton&lt;/i&gt; - ${points}`);
});
