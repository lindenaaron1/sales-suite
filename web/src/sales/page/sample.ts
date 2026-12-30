import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, FieldValue } from '../../../../packages/platform/src/contracts.js';

const TEXT: Partial<Record<FieldDef['type'], readonly [FieldValue, string]>> = {
  boolean: [false, 'False'], currency: [1234, '$1,234.00'], percent: [1, '1%'], double: [5, '5'], int: [5, '5'], date: ['2027-01-15', '1/15/2027'],
  datetime: ['2027-01-15T16:00:00.000Z', '1/15/2027, 10:00 AM'], email: ['sample@example.com', 'sample@example.com'], phone: ['555-0100', '555-0100'],
  url: ['https://www.example.com', 'https://www.example.com'], address: ['', '100 Example Street, Springfield'], time: ['10:00', '10:00 AM'],
};
/** Text fields Sales's own components read by name; anything else says "Sample" and its label. */
const NAMED: Readonly<Record<string, string>> = { Company: 'Sample Company', City: 'Springfield', Street: '100 Example Street', PostalCode: '00000', Name: 'Sample Name' };

/** Made-up values for a canvas that has no record to show. */
export function sampleRecord(describe: DescribeView): RecordView {
  const values: Record<string, FieldValue> = {};
  const display: Record<string, string> = {};
  for (const field of describe.fields) {
    const type = field.resultType ?? field.type;
    const words = NAMED[field.name] ?? `Sample ${field.label}`;
    const pick = field.picklist?.[0];
    const [value, text] = TEXT[type] ?? (type === 'picklist' || type === 'multipicklist' ? [pick?.value ?? null, pick?.label ?? ''] : [words, words]);
    values[field.name] = value;
    display[field.name] = text;
  }
  return { id: 'sample', object: describe.name, values, display, access: { edit: false, delete: false } };
}
