import { describe, expect, it } from 'vitest';
import { objectExport } from '../export/ExportPage';
import { hasResults, importStatus, lasted, many, valueWords } from '../words';

describe('an export of an object', () => {
  it('asks for every field, or for the chosen ones, with the filters that have a field', () => {
    const rows = [{ field: 'State', operation: 'equals', value: 'IL' }, { field: '', operation: 'equals', value: '' }] as Parameters<typeof objectExport>[2];
    expect(objectExport('Lead', 'all', rows, 'csv')).toEqual({ source: { object: 'Lead', spec: { object: 'Lead', fields: [], filters: [{ field: 'State', operator: 'equals', value: 'IL' }], logic: null, sort: [] } }, columns: 'all', format: 'csv' });
    expect(objectExport('Lead', ['Name'], [], 'xlsx')).toMatchObject({ columns: ['Name'], source: { spec: { fields: ['Name'], filters: [] } } });
  });
});

describe('words', () => {
  it('count, last and name a status', () => {
    expect([many(1, 'row'), many(1200, 'row')]).toEqual(['1 row', '1,200 rows']);
    expect([lasted('2026-12-05T12:00:00Z', '2026-12-05T12:07:30Z'), lasted('2026-12-05T12:00:00Z', '2026-12-05T12:01:00Z'), lasted('2026-12-05T12:00:00Z', null)]).toEqual(['7 minutes 30 seconds', '1 minute', '']);
    const counts = { create: 1, update: 0, unchanged: 0, skipped: 0, failed: 2 };
    expect(importStatus({ status: 'done', counts }).label).toBe('Completed with failures');
    expect(importStatus({ status: 'done', counts, cancelled: true }).label).toBe('Stopped');
  });
  it('take the counts for results only once the import itself has begun', () => {
    const all = ['uploaded', 'planned', 'previewing', 'previewed', 'backing-up', 'running', 'done', 'failed', 'undoing', 'undone'] as const;
    expect(all.filter((status) => hasResults({ status }))).toEqual(['running', 'done', 'failed', 'undoing', 'undone']);
  });
  it('show a stored value as the record page does', () => {
    expect([valueWords(true, 'boolean', 'Europe/Paris'), valueWords(null, 'currency', 'Europe/Paris'), valueWords(1_500_000, 'currency', 'Europe/Paris')]).toEqual(['Yes', '', expect.stringContaining('1,500,000')]);
  });
});
