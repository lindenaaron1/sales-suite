import { Fragment, type ReactNode } from 'react';
import type { DesignProblem } from '../../../../../packages/platform/src/api';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { ButtonIcon, Combobox, cx, DropLine, MenuButton, useDraggable, useDroppable, type ListOption, type MenuEntry } from '../../../ui';
import type { FieldBook, ReportField } from '../model/fields';
import { dropField, type Shelf } from '../model/move';
import { addColumn, addGroup, changeGroup, columnsOf, groupLimit, groupsOf, isGrouped, isJoined, labelOfMade, madeOf, MOST, nameOfMade, removeAllColumns, removeColumn, removeGroup, removeMade, sameName, sortBy, sortGroupsBy, sortOf, swapGroups, toggleAggregate, type Axis, type MadeList } from '../model/report';
import { AGGREGATE_WORDS, aggregatesFor, GRANULARITY_WORDS } from '../model/words';
import type { DraggedField } from './FieldsPanel';

export type MadeWindow = { readonly list: MadeList; readonly name: string | null; readonly source?: string };

export interface OutlineProps {
  /** The whole report: its groups. */
  readonly body: JsonObject;
  /** The report itself, or the chosen block of a joined one: its columns. */
  readonly part: JsonObject;
  readonly book: FieldBook;
  readonly groupable: readonly ReportField[];
  readonly problems: readonly DesignProblem[];
  readonly path: string;
  readonly disabled: boolean;
  readonly onChange: (body: JsonObject) => void;
  readonly onPart: (part: JsonObject) => void;
  readonly onMade: (window: MadeWindow) => void;
}

/** The Outline tab: groups, columns and formulas. */
export function Outline({ body, part, book, groupable, problems, path, disabled, onChange, onPart, onMade }: OutlineProps) {
  const joined = isJoined(body);
  const across = groupsOf(body, 'across');
  const columns = columnsOf(part);
  const wrong = (at: string): string | null => problems.find((p) => p.severity === 'error' && p.at?.startsWith(at))?.message ?? null;
  const dateOf = (field: string): boolean => book.find(field)?.isDate ?? groupable.find((f) => f.name === field)?.isDate ?? false;
  const groupOptions = groupable.filter((f) => !isGrouped(body, f.name)).map((f): ListOption => ({ value: f.name, label: f.label, group: f.section }));
  const summed = columns.flatMap((c) => c.aggregates.map((a) => ({ field: c.field, aggregate: a, label: `${AGGREGATE_WORDS.find((w) => w.value === a)?.label ?? 'Unique Count'} of ${book.label(c.field)}` })));

  const groupMenu = (field: string, axis: Axis, granularity: string | null): MenuEntry[] => {
    const direction = sortOf(body, field);
    const inner = groupsOf(body, 'down').at(-1);
    const isInner = axis === 'down' && inner?.field === field;
    const isSortedBy = (column: string | null, aggregate: string): boolean => inner?.raw['sortType'] === 'Aggregate' && inner.descending && inner.raw['aggregateType'] === aggregate && (column === null || sameName(text(inner.raw['sortByName']), column));
    return [
      { type: 'header', label: 'Sort Group By' },
      { id: 'asc', label: 'Name, Ascending', checked: direction === 'asc', onSelect: () => onChange(sortBy(body, field, 'asc')) },
      { id: 'desc', label: 'Name, Descending', checked: direction === 'desc', onSelect: () => onChange(sortBy(body, field, 'desc')) },
      ...(isInner && !joined ? [
        { id: 'count', label: 'Record Count, Largest First', checked: isSortedBy(null, 'RowCount'), onSelect: () => onChange(sortGroupsBy(body, null, 'RowCount', 'desc')) },
        ...summed.map((s): MenuEntry => ({ id: `${s.field} ${s.aggregate}`, label: `${s.label}, Largest First`, checked: isSortedBy(s.field, s.aggregate), onSelect: () => onChange(sortGroupsBy(body, s.field, s.aggregate, 'desc')) })),
      ] : []),
      ...(dateOf(field) ? [{ type: 'header', label: 'Group Date By' } as const, ...GRANULARITY_WORDS.map((g): MenuEntry => ({ id: g.value, label: g.label, checked: (granularity ?? 'Day') === g.value, onSelect: () => onChange(changeGroup(body, field, { dateGranularity: g.value })) }))] : []),
    ];
  };
  const groups = (axis: Axis, title: string): ReactNode => {
    const limit = groupLimit(body, axis);
    const shown = groupsOf(body, axis);
    return (
      <ShelfList shelf={axis} label={title.toLowerCase()} disabled={disabled} onDrop={(d, at) => onChange(dropField(body, d.field, axis, at, d.isDate))}
        items={shown.map((g) => ({
          id: g.field, label: groupable.find((f) => f.name === g.field)?.label ?? book.label(g.field), isDate: dateOf(g.field), groupable: true, wrong: wrong(axis === 'down' ? 'groupingsDown' : 'groupingsAcross'),
          note: dateOf(g.field) ? GRANULARITY_WORDS.find((w) => w.value === (g.granularity ?? 'Day'))?.label : undefined, menu: groupMenu(g.field, axis, g.granularity), onRemove: () => onChange(removeGroup(body, g.field)),
        }))}>
        <p className="rp-section-over">{title}</p>
        <Combobox label={axis === 'down' ? 'Add group' : 'Add column group'} hideLabel searchable placeholder="Add group..." disabled={disabled || limit !== null} hint={limit !== null && shown.length === 0 && axis === 'across' && groupsOf(body, 'down').length > 0 ? limit : undefined} options={groupOptions} value={null}
          onChange={(f) => { if (f) onChange(addGroup(body, axis, f, dateOf(f))); }} />
      </ShelfList>
    );
  };
  const columnMenu = (field: string): MenuEntry[] => {
    const own = columns.find((c) => c.field === field)?.aggregates ?? [];
    return [
      ...(book.find(field)?.made ? [{ id: 'edit', label: 'Edit', onSelect: () => onMade({ list: book.find(field)!.made === 'bucket' ? 'buckets' : 'customDetailFormulas', name: field }) }] : []),
      { type: 'header', label: 'Summarize' },
      ...aggregatesFor(book.find(field)).map((a): MenuEntry => ({ id: a.value, label: a.label, checked: own.includes(a.value), onSelect: () => onPart(toggleAggregate(part, field, a.value as never)) })),
    ];
  };
  const formulas = madeOf(body, 'aggregates');
  return (
    <>
      <section className="rp-section" aria-label="Groups">
        <div className="rp-section-head"><h3>Groups</h3>{across.length > 0 && !disabled ? <ButtonIcon icon="utility:rotate" size="small" label="Swap Rows and Columns" onClick={() => onChange(swapGroups(body))} /> : null}</div>
        {groups('down', joined ? 'Group Across Blocks' : 'Group Rows')}
        {!joined || across.length > 0 ? groups('across', 'Group Columns') : null}
      </section>
      <section className="rp-section" aria-label="Columns">
        <div className="rp-section-head">
          <h3>Columns</h3>
          <MenuButton icon="utility:down" label="Column options" variant="border-filled" size="small" disabled={disabled} items={[
            { id: 'bucket', label: 'Add Bucket Column', disabled: madeOf(part, 'buckets').length >= MOST.buckets, onSelect: () => onMade({ list: 'buckets', name: null }) },
            { id: 'summary', label: 'Add Summary Formula', disabled: formulas.length >= MOST.summaryFormulas, onSelect: () => onMade({ list: 'aggregates', name: null }) },
            { id: 'row', label: 'Add Row-Level Formula', disabled: madeOf(part, 'customDetailFormulas').length > 0, onSelect: () => onMade({ list: 'customDetailFormulas', name: null }) },
            { type: 'divider' },
            { id: 'none', label: 'Remove All Columns', disabled: columns.length === 0, onSelect: () => onPart(removeAllColumns(part)) },
          ]} />
        </div>
        <ShelfList shelf="columns" label="columns" disabled={disabled} onDrop={(d, at) => (joined ? onPart(dropField(part, d.field, 'columns', at, d.isDate)) : onChange(dropField(body, d.field, 'columns', at, d.isDate)))}
          items={columns.map((c, i) => ({
            id: c.field, label: book.label(c.field), isDate: dateOf(c.field), groupable: book.find(c.field)?.groupable ?? false, wrong: book.type && !book.find(c.field) ? 'This field is gone, or you may not see it.' : wrong(`${path}columns[${i}]`),
            note: c.aggregates.length ? c.aggregates.map((a) => AGGREGATE_WORDS.find((w) => w.value === a)?.label ?? 'Unique').join(', ') : undefined, menu: columnMenu(c.field), onRemove: () => onPart(removeColumn(part, c.field)),
          }))}>
          <Combobox label="Add column" hideLabel searchable placeholder="Add column..." disabled={disabled} options={book.options((f) => !columns.some((c) => c.field === f.name) && !isGrouped(body, f.name))} value={null} onChange={(f) => { if (f) onPart(addColumn(part, f)); }} />
        </ShelfList>
      </section>
      {formulas.length > 0 ? (
        <section className="rp-section" aria-label="Summary formulas">
          <div className="rp-section-head"><h3>Summary Formulas</h3></div>
          <ul className="rp-items">
            {formulas.map((f, i) => (
              <li key={nameOfMade(f)} className="rp-item" data-wrong={wrong(`aggregates[${i}]`) ? true : undefined} title={wrong(`aggregates[${i}]`) ?? undefined}>
                <span className="rp-item-name">{labelOfMade(f)}</span>
                {disabled ? null : <><ButtonIcon icon="utility:edit" size="x-small" label={`Edit ${labelOfMade(f)}`} onClick={() => onMade({ list: 'aggregates', name: nameOfMade(f) })} /><ButtonIcon icon="utility:close" size="x-small" label={`Remove ${labelOfMade(f)}`} onClick={() => onChange(removeMade(body, 'aggregates', nameOfMade(f)))} /></>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

interface ShelfItem {
  readonly id: string;
  readonly label: string;
  readonly isDate: boolean;
  readonly groupable: boolean;
  readonly note?: string;
  readonly wrong: string | null;
  readonly menu: readonly MenuEntry[];
  readonly onRemove: () => void;
}
interface ShelfListProps { readonly shelf: Shelf; readonly label: string; readonly items: readonly ShelfItem[]; readonly disabled: boolean; readonly onDrop: (dragged: DraggedField, at: number) => void; readonly children: ReactNode }
/** The heading and the search box above the list are part of the place to drop on: an empty list alone is too thin to hit. */
function ShelfList({ shelf, label, items, disabled, onDrop, children }: ShelfListProps) {
  const drop = useDroppable({
    id: `shelf ${shelf}`, label, accepts: (d) => typeof (d as DraggedField | null)?.field === 'string' && (shelf === 'columns' || (d as DraggedField).groupable), onDrop: (s, at) => onDrop(s.data as DraggedField, at),
  });
  return (
    <div {...drop.dropProps}>
      {children}
      <ul className={cx('rp-items', drop.ready && 'rp-items_ready')} aria-label={label}>
        {items.map((item, i) => <Fragment key={item.id}>{drop.index === i ? <li role="presentation"><DropLine /></li> : null}<ShelfRow item={item} shelf={shelf} disabled={disabled} /></Fragment>)}
        {drop.index === items.length ? <li role="presentation"><DropLine /></li> : null}
      </ul>
    </div>
  );
}
function ShelfRow({ item, shelf, disabled }: { readonly item: ShelfItem; readonly shelf: Shelf; readonly disabled: boolean }) {
  const drag = useDraggable<DraggedField>({ id: `${shelf} ${item.id}`, label: item.label, data: { field: item.id, isDate: item.isDate, groupable: item.groupable } }, disabled);
  return (
    <li className={cx('rp-item', drag.dragging && 'rp-item_moving')} data-wrong={item.wrong ? true : undefined} title={item.wrong ?? undefined} {...drag.itemProps}>
      <span className="rp-item-name" title={item.label} {...drag.handleProps}>{item.label}</span>
      {item.note ? <span className="rp-item-note">{item.note}</span> : null}
      {disabled ? null : <><MenuButton icon="utility:down" label={`Options for ${item.label}`} variant="bare" size="x-small" items={item.menu} /><ButtonIcon icon="utility:close" size="x-small" label={`Remove ${item.label}`} onClick={item.onRemove} /></>}
    </li>
  );
}
