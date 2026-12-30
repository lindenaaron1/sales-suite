// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { crmWith, draw, wait } from '../../../test/dom';
import { DataTable } from '../../ui';
import { useList, type OpenList } from '../lists/use-list';

const COLUMNS = [{ id: 'a', label: 'A', render: (r: RecordView) => r.id }];
const idOf = (r: RecordView): string => r.id;
let list: OpenList;
function Page() {
  list = useList('Lead', 'All');
  return <DataTable label="Leads" columns={COLUMNS} rows={list.records} rowId={idOf} height={600} onEnd={list.more} loading={list.loading} />;
}

const crm = crmWith({
  listQuery: async (_object: string, _name: string, q: { offset: number; limit: number }) => ({
    total: 300, list: {}, columns: [], records: Array.from({ length: Math.min(q.limit, 300 - q.offset) }, (_, i) => ({ id: `r${q.offset + i}`, values: {}, display: {} })),
  }),
});

describe('a long list', () => {
  it('loads its next page also after it was sorted', async () => {
    await draw(<Page />, crm);
    const box = document.querySelector('.sf-table-box')!;
    const scroll = async (top: number): Promise<void> => {
      await act(async () => { box.scrollTop = top; box.dispatchEvent(new Event('scroll')); });
      await wait();
    };
    await scroll(50 * 37);
    expect(list.records).toHaveLength(100);
    await act(async () => list.setSort([{ field: 'Name', direction: 'asc' }]));
    await wait();
    await scroll(0);
    await scroll(50 * 37);
    expect(list.records.length).toBeGreaterThan(50);
  });

  it('puts every row that is loaded on paper, not only those on the screen', async () => {
    await draw(<Page />, crm);
    const drawn = (): number => document.querySelectorAll('tbody tr:not(.sf-spacer)').length;
    const onScreen = drawn();
    expect(onScreen).toBeLessThan(50);
    await act(async () => { window.dispatchEvent(new Event('beforeprint')); });
    expect(drawn()).toBe(50);
    await act(async () => { window.dispatchEvent(new Event('afterprint')); });
    await wait();
    expect([drawn(), list.records.length]).toEqual([onScreen, 50]);
  });
});
