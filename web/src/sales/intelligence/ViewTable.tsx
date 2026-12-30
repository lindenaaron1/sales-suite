import { useMemo } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { IntelligenceSettings } from '../../../../packages/platform/src/page-engine/index.js';
import { handOver } from '../../lib/unsaved';
import { ButtonIcon, DataTable, formatDate, telHref, useArea, useToast, type Column } from '../../ui';
import { messageOf } from '../api/client';
import { fieldNamed } from '../api/context';
import { useComposers } from '../composers/context';
import { labelOf, typeOf } from '../fields/kinds';
import { columnOf, withDrafts } from '../lists/cells';
import { useRowActions } from '../lists/row-actions';
import { useDrafts } from '../lists/use-drafts';
import { useLinks } from '../nav/context';
import { ActivityPeek } from './ActivityPeek';
import type { Asked, Row, View } from './use-view';

export interface ViewTableProps {
  readonly settings: IntelligenceSettings;
  readonly object: string;
  readonly describe: DescribeView;
  readonly view: View;
  readonly asked: Asked;
  readonly onSort: (sort: Asked['sort']) => void;
  readonly selected: readonly string[];
  readonly onSelectedChange: (ids: string[]) => void;
  readonly inlineEdit: boolean;
}

export function ViewTable({ settings, object, describe, view, asked, onSort, selected, onSelectedChange, inlineEdit }: ViewTableProps) {
  const toast = useToast();
  const links = useLinks();
  const compose = useComposers();
  const { timeZone } = useArea();
  const menu = useRowActions(true);
  const { drafts, errors, change, bar } = useDrafts({ object, label: describe.labelPlural, describe, records: view.rows, selected });
  const { mark } = view;

  const columns = useMemo((): Column<Row>[] => {
    const plain = settings.columns.flatMap((path) => {
      const field = fieldNamed(describe, path);
      return field ? [columnOf({ field: path, label: labelOf(describe, path), type: typeOf(field), sortable: true, editable: settings.editable.includes(path) && field.updateable }, { describe, inlineEdit, wrap: false, links, selected }) as unknown as Column<Row>] : [];
    });
    const toggle = (row: Row): void => void mark(row).catch((error: unknown) => toast({ variant: 'error', title: messageOf(error) }));
    return [
      {
        id: 'Name', label: 'Name', sortable: true, minWidth: 220, text: (r) => r.display['Name'] ?? '',
        render: (r) => {
          const name = r.display['Name'] || '(no name)';
          return (
            <span className="dl-row-line">
              <ButtonIcon icon={r.important ? 'utility:bookmark' : 'utility:bookmark_alt'} size="small" variant="bare" selected={r.important} label={r.important ? `Important: ${name}. Remove the mark` : `Mark Important: ${name}`} onClick={() => toggle(r)} />
              <a className="slds-truncate" href={links.record(r.object, r.id)}>{name}</a><ActivityPeek id={r.id} name={name} />
            </span>
          );
        },
      },
      ...plain,
      { id: 'LastActivity', label: 'Last Activity', noMenu: true, text: (r) => (r.lastActivity ? formatDate(r.lastActivity) : ''), render: (r) => (r.lastActivity ? formatDate(r.lastActivity) : '') },
      {
        id: 'Actions', label: 'Actions', noMenu: true, width: 96,
        render: (r) => {
          const tel = telHref(r.display['Phone'] ?? '');
          return (
            <span className="dl-row-line">
              {object !== 'Account' && <ButtonIcon icon="utility:email" size="small" variant="bare" label="Email" disabled={!r.values['Email']} onClick={() => compose.open('email', { recordIds: [r.id], object: r.object, record: r })} />}
              <ButtonIcon icon="utility:call" size="small" variant="bare" label="Call" disabled={!tel} onClick={() => { if (tel) handOver(tel); }} />
            </span>
          );
        },
      },
    ];
  }, [settings, object, describe, inlineEdit, links, selected, mark, toast, compose]);

  const rows = useMemo(() => view.rows.map((r) => ({ ...r, ...withDrafts(r, drafts[r.id], describe, timeZone) })), [view.rows, drafts, describe, timeZone]);
  const [sort] = asked.sort;
  return (
    <div className="dl-list-table">
      <DataTable label={`${describe.labelPlural} by activity`} columns={columns} rows={rows} rowId={(r) => r.id} height="100%" rowNumbers loading={view.loading} onEnd={view.more} empty="No items to display."
        sort={sort ? { column: sort.field, direction: sort.direction } : null} onSort={(s) => onSort([{ field: s.column, direction: s.direction }])} selected={selected} onSelectedChange={onSelectedChange} rowActions={menu} drafts={drafts} errors={errors} onEdit={change} />
      {bar}
    </div>
  );
}
