import { useMemo, useState, type ReactNode } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { DataTable, useArea } from '../../ui';
import { useDescribe } from '../api/context';
import { useLinks } from '../nav/context';
import { columnOf, withDrafts } from './cells';
import { hasOwner } from '../record/give';
import { useRowActions } from './row-actions';
import { useDrafts } from './use-drafts';
import type { OpenList } from './use-list';

export interface ListTableProps {
  readonly list: OpenList;
  readonly object: string;
  readonly label: string;
  readonly inlineEdit?: boolean;
  readonly selected?: readonly string[];
  readonly onSelectedChange?: (ids: string[]) => void;
  readonly rowNumbers?: boolean;
  readonly height?: string;
  readonly widths?: Readonly<Record<string, number>>;
  readonly onWidthsChange?: (widths: Record<string, number>) => void;
  readonly empty?: ReactNode;
}

/** A list view as a table: sort, wrap and width in its headers, changes in its cells, and a menu on every row. */
export function ListTable({ list, object, label, inlineEdit = true, selected, onSelectedChange, rowNumbers = true, height, widths, onWidthsChange, empty }: ListTableProps) {
  const links = useLinks();
  const { timeZone } = useArea();
  const describe = useDescribe(object);
  const actions = useRowActions(hasOwner(describe));
  const [wrapped, setWrapped] = useState<ReadonlySet<string>>(new Set());
  const { result, records } = list;
  const { drafts, errors, change, bar } = useDrafts({ object, label, describe, records, selected });
  const columns = useMemo(() => {
    if (!result || !describe) return [];
    const whole = { describe, inlineEdit, links, selected: selected ?? [], named: result.columns.some((c) => c.field === describe.nameField), recent: result.list.body['filterScope'] === 'RecentlyViewed' };
    return result.columns.map((c) => columnOf(c, { ...whole, wrap: wrapped.has(c.field) }));
  }, [result, describe, inlineEdit, wrapped, links, selected]);
  const rows = useMemo(() => (describe ? records.map((r) => withDrafts(r, drafts[r.id], describe, timeZone)) : records), [records, drafts, describe, timeZone]);

  const [sort] = list.sort;
  const saved = result?.list.body;
  const shownSort = sort ? { column: sort.field, direction: sort.direction } : typeof saved?.['sortField'] === 'string' ? { column: saved['sortField'], direction: saved['sortOrder'] === 'Desc' ? 'desc' as const : 'asc' as const } : null;
  return (
    <div className="dl-list-table">
      <DataTable<RecordView> label={label} columns={columns} rows={rows} rowId={(r) => r.id} height={height} rowNumbers={rowNumbers} loading={list.loading} onEnd={list.more} empty={empty}
        sort={shownSort} onSort={(s) => list.setSort([{ field: s.column, direction: s.direction }])} selected={selected} onSelectedChange={onSelectedChange} rowActions={actions} widths={widths} onWidthsChange={onWidthsChange}
        onWrapChange={(id, wrap) => setWrapped((w) => { const next = new Set(w); if (wrap) next.add(id); else next.delete(id); return next; })} drafts={drafts} errors={errors} onEdit={change} />
      {bar}
    </div>
  );
}
