import { useState, type ReactNode } from 'react';
import { Button, Card, DataTable, formatDateTime, iconOr, useArea, type Column } from '../../ui';
import { useChanges, useCrm, useLoad, useObject, type RecordRef } from '../api/context';
import { useLinks } from '../nav/context';
import { usePage } from '../page/context';
import type { DrawnComponent } from '../page/types';
import { Answer } from '../ui/Stencil';
import { useNarrow } from '../ui/useNarrow';
import { Term } from './Term';

interface Entry { readonly at: string; readonly by: string; readonly byId: string | null; readonly throughAi?: boolean; readonly label: string; readonly from: string | null; readonly to: string | null }
interface HistoryCardProps {
  readonly record: RecordRef;
  readonly title: string;
  readonly rows: number;
  /** The related list's own name, for the address of its page. */
  readonly list?: string;
  /** The list has the page to itself: a table that grows. */
  readonly alone?: boolean;
}

const BLOCKS = 3;

/** Who changed which field, and when: "Lead History". */
export function HistoryCard({ record, title, rows, list = 'RelatedEntityHistoryList', alone = false }: HistoryCardProps) {
  const crm = useCrm();
  const links = useLinks();
  const all = links.related(record.object, record.id, list);
  const object = useObject(record.object);
  const { timeZone } = useArea();
  const { narrow, box } = useNarrow();
  const [limit, setLimit] = useState(rows);
  const history = useLoad(`${record.id}:${limit}`, () => crm.history(record.object, record.id, limit + 1));
  useChanges([record], history.reload);
  const parts: readonly { readonly id: string; readonly label: string; readonly text: (e: Entry) => string; readonly draw?: (e: Entry) => ReactNode; readonly width?: number }[] = [
    { id: 'at', label: 'Date', text: (e) => formatDateTime(e.at, timeZone), draw: (e) => <b>{formatDateTime(e.at, timeZone)}</b>, width: 160 },
    { id: 'field', label: 'Field', text: (e) => e.label },
    { id: 'by', label: 'User', text: (e) => `${e.by}${e.throughAi ? ' through AI' : ''}` },
    { id: 'from', label: 'Original Value', text: (e) => e.from ?? '' },
    { id: 'to', label: 'New Value', text: (e) => e.to ?? '' },
  ];
  const columns = parts.map(({ draw, ...p }): Column<Entry> => ({ ...p, render: draw ?? p.text, noMenu: true }));
  const entries = history.data?.entries ?? [];
  const blocks = narrow && !alone;
  const shown = blocks ? Math.min(BLOCKS, limit) : limit;
  const more = entries.length > shown;
  const key = (e: Entry): string => `${e.at}:${e.label}:${e.to}`;
  return (
    <Card flush title={`${title}${history.data ? ` (${more ? `${shown}+` : entries.length})` : ''}`} icon={iconOr(object?.icon ?? '')} href={alone ? undefined : all}
      footer={!more ? undefined : alone ? <Button variant="base" onClick={() => setLimit(limit + 50)}>View More</Button> : <a href={all}>View All</a>}>
      <div ref={box}>
        <Answer of={history}>{() => (!entries.length ? null : blocks ? (
          <ul className="dl-tiles dl-tiles_plain">
            {entries.slice(0, shown).map((e) => <li key={key(e)} className="dl-tile"><dl>{parts.map((p) => <Term key={p.id} label={p.label}>{(p.draw ?? p.text)(e)}</Term>)}</dl></li>)}
          </ul>
        ) : <DataTable label={title} columns={columns} rows={entries.slice(0, shown)} rowId={key} />)}</Answer>
      </div>
    </Card>
  );
}

function History() {
  const { record, made, object } = usePage();
  const def = useObject(object);
  const title = `${def?.label ?? ''} History`.trim();
  return !record || made ? <Card title={title} icon={iconOr(def?.icon ?? '')} /> : <HistoryCard record={record} title={title} rows={10} />;
}

export const HISTORY: DrawnComponent = { name: 'force:entityHistory', draw: History };
