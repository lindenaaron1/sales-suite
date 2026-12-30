import { useMemo, useState, type ReactNode } from 'react';
import { Button, Card, DataTable, Icon, Illustration, InlineAlert, ListHeader, SearchInput, Spinner, type Column, type IconName, type MenuEntry, type Sort } from '../../ui';
import type { Design, DesignKind } from '../engine';
import { useDesigns, useMoment, usePersonName } from '../frame/context';
import { useGo } from '../frame/leave';
import { KINDS, layoutNameTaken, openPath, partName } from './names';
import { CloneWindow, DeleteWindow, RenameWindow, VersionsWindow } from './windows';

export interface DesignTableProps<B> {
  readonly kind: DesignKind;
  /** Only the designs of this object. */
  readonly object?: string | null;
  /** Leaves out designs the list is not about. Give a function that stays the same. */
  readonly only?: (design: Design<B>) => boolean;
  readonly title?: string;
  /** Small above the title; such as "App Builder". Null inside an object's pages, where the object's name stands on top. */
  readonly over?: string | null;
  readonly icon?: IconName;
  readonly intro?: ReactNode;
  /** Between the API name and the person who changed it last. */
  readonly columns?: readonly Column<Design<B>>[];
  readonly newLabel?: string;
  readonly onNew?: () => void;
  /** More entries at the top of a row's menu. */
  readonly actions?: (design: Design<B>, reload: () => void) => readonly MenuEntry[];
  /** Designs of this kind that can't be cloned or deleted here (objects, layouts of one kind only). */
  readonly fixed?: { readonly clone?: boolean; readonly rename?: boolean; readonly remove?: boolean };
  /** A window of its own instead of the plain one for Delete, which undefined keeps; null for a design that never can be deleted. */
  readonly deletion?: (design: Design<B>) => ((window: { readonly onClose: () => void; readonly onDone: () => void }) => ReactNode) | null | undefined;
  /** More buttons beside New. */
  readonly buttons?: (reload: () => void) => ReactNode;
  readonly onOpen?: (design: Design<B>) => void;
  /** Other words over the first two columns. */
  readonly words?: { readonly label: string; readonly name: string };
  readonly labelWidth?: number;
}
const WORDS = { label: 'Label', name: 'API Name' };

type Asked<B> = { readonly what: 'clone' | 'rename' | 'delete' | 'versions'; readonly design: Design<B> };

const ALWAYS = (): boolean => true;
const compare = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** A list of designs: search, sort, who changed what and when, and New, Clone, Rename, Delete and Versions for each row. */
export function DesignTable<B>({ kind, object, only = ALWAYS, title, over = 'App Builder', icon, intro, columns = [], newLabel = 'New', onNew, actions, fixed = {}, deletion, buttons, onOpen, words: heads = WORDS, labelWidth = 200 }: DesignTableProps<B>) {
  const info = KINDS[kind];
  const go = useGo();
  const person = usePersonName();
  const moment = useMoment();
  const designs = useDesigns<B>(kind, object);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<Sort>({ column: 'label', direction: 'asc' });
  const [asked, setAsked] = useState<Asked<B> | null>(null);

  const open = (d: Design<B>): void => { if (onOpen) onOpen(d); else { const path = openPath(d); if (path) go(path); } };
  const all: Column<Design<B>>[] = [
    {
      id: 'label', label: heads.label, sortable: true, noMenu: true, width: labelWidth, text: (d) => d.label,
      render: (d) => <span className="lb-name-cell">{d.locked ? <Icon name="utility:lock" size="xx-small" title="Locked" /> : null}<a href={openPath(d) ?? '#'} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(d); }}>{d.label}</a></span>,
    },
    { id: 'name', label: heads.name, sortable: true, noMenu: true, width: 175, text: (d) => partName(d.name), render: (d) => partName(d.name) },
    ...columns,
    { id: 'by', label: 'Last Modified By', sortable: true, noMenu: true, width: 125, text: (d) => person(d.updatedBy), render: (d) => person(d.updatedBy) },
    { id: 'at', label: 'Last Modified Date', sortable: true, noMenu: true, width: 145, text: (d) => moment(d.updatedAt), render: (d) => moment(d.updatedAt) },
  ];
  const shown = useMemo(() => {
    const words = find.trim().toLowerCase();
    const column = all.find((c) => c.id === sort.column);
    const textOfRow = (d: Design<B>): string => (sort.column === 'at' ? d.updatedAt : column?.text?.(d) ?? '');
    const rows = (designs.data ?? []).filter(only).filter((d) => !words || [d.label, d.name, ...columns.map((c) => c.text?.(d) ?? '')].some((t) => t.toLowerCase().includes(words)));
    return rows.sort((a, b) => compare(textOfRow(a), textOfRow(b)) * (sort.direction === 'asc' ? 1 : -1));
    // The columns only add texts to search, and are made anew on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designs.data, find, sort, only, person]);

  const done = (): void => { setAsked(null); designs.reload(); };
  const rowActions = (d: Design<B>): MenuEntry[] => {
    const entry = (id: string, label: string, onSelect: () => void, disabled = false): MenuEntry => ({ id, label, onSelect, disabled });
    return [
      entry('open', d.locked ? 'View' : 'Edit', () => open(d)), ...(actions?.(d, designs.reload) ?? []),
      ...(fixed.clone ? [] : [entry('clone', 'Clone', () => setAsked({ what: 'clone', design: d }))]),
      ...(fixed.rename ? [] : [entry('rename', 'Rename', () => setAsked({ what: 'rename', design: d }), d.locked)]),
      entry('versions', 'Versions', () => setAsked({ what: 'versions', design: d })),
      ...(fixed.remove || deletion?.(d) === null ? [] : [entry('delete', 'Delete', () => setAsked({ what: 'delete', design: d }), d.locked)]),
    ];
  };
  const name = title ?? info.many;
  const total = designs.data?.filter(only).length ?? 0;
  const labelProblem = (label: string, own: Design<B> | null): string | null => (kind === 'layout' ? layoutNameTaken(label, (designs.data ?? []).filter((d) => d.id !== own?.id)) : null);
  return (
    <Card flush className="lb-list">
      <ListHeader icon={over === null ? undefined : icon ?? info.icon} objectLabel={over ?? undefined} title={name} status={designs.data ? `${shown.length === total ? total : `${shown.length} of ${total}`} ${total === 1 ? 'item' : 'items'}` : ''}
        actions={onNew || buttons ? <>{onNew ? <Button onClick={onNew}>{newLabel}</Button> : null}{buttons?.(designs.reload)}</> : null} controls={<SearchInput label="Search this list" placeholder="Search this list..." value={find} onChange={setFind} />} />
      {intro ? <div className="lb-intro">{intro}</div> : null}
      {designs.error ? <div className="lb-intro"><InlineAlert variant="error">{designs.error} <Button variant="base" onClick={designs.reload}>Try again</Button></InlineAlert></div> : null}
      {designs.data ? (
        <DataTable label={name} columns={all} rows={shown} rowId={(d) => d.id} sort={sort} onSort={setSort} rowActions={rowActions}
          empty={<Illustration picture="none" title={find ? 'No items match.' : `No ${name.toLowerCase()} yet.`}>{find ? 'Try other words.' : undefined}</Illustration>} />
      ) : designs.loading ? <div className="lb-wait"><Spinner /></div> : null}
      {asked?.what === 'clone' ? <CloneWindow design={asked.design} words={heads} problemOf={(label) => labelProblem(label, null)} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'rename' ? <RenameWindow design={asked.design} words={heads} problemOf={(label) => labelProblem(label, asked.design)} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'delete' ? deletion?.(asked.design)?.({ onClose: () => setAsked(null), onDone: done }) ?? <DeleteWindow design={asked.design} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'versions' ? <VersionsWindow design={asked.design} onClose={() => setAsked(null)} onRestored={done} /> : null}
    </Card>
  );
}
