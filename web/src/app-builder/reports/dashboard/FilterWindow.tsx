import { useState } from 'react';
import type { FilterOperator, JsonObject } from '../../../../../packages/platform/src/contracts';
import { Button, ButtonIcon, Combobox, InlineAlert, Input, Modal, Spinner } from '../../../ui';
import { FilterInputs } from '../../objects/filters/FilterInputs';
import { operatorWords, startRow, valueWords } from '../../objects/filters/rows';
import type { FieldDef } from '../../engine';
import { columnsOfFilter, filtersOf, MOST_VALUES, type DashboardFilter, type FilterValue } from '../model/dashboard';
import { asFieldDef, type ReportField } from '../model/fields';
import { choicesFor, fieldOfFilter, keyOf, sameFieldIn } from '../model/filter-fields';
import { sameName } from '../model/report';
import { useFilterSources } from './useFilterSources';
import { useAskToClose, useDiffers } from '../../frame/leave';

export interface FilterWindowProps {
  readonly body: JsonObject;
  /** Its number, or null for a new one. */
  readonly at: number | null;
  readonly onApply: (filter: DashboardFilter, fields: ReadonlyMap<string, string>) => void;
  readonly onClose: () => void;
}

/** "Add Filter": a field the widgets' reports share, the values people can choose, and the field each widget filters by. */
export function FilterWindow({ body, at, onApply, onClose }: FilterWindowProps) {
  const books = useFilterSources(body);
  const { sources } = books;
  const old = at === null ? null : filtersOf(body)[at] ?? null;
  const [columns, setColumns] = useState<ReadonlyMap<string, string>>(() => (at === null ? new Map() : columnsOfFilter(body, at)));
  const [picked, setPicked] = useState<ReportField | null>(null);
  const [name, setName] = useState(old?.name ?? '');
  const [values, setValues] = useState<readonly FilterValue[]>(old?.values ?? []);
  const [editing, setEditing] = useState<number | null>(null);

  // The same field in several reports is offered once.
  const fields = new Map<string, ReportField>();
  for (const { book } of sources) for (const f of book.all) if (!fields.has(keyOf(f))) fields.set(keyOf(f), f);
  const field = picked ?? (at === null ? null : fieldOfFilter(body, at, sources));
  const pick = (key: string | null): void => {
    const found = key ? fields.get(key) : undefined;
    if (!found) return;
    setPicked(found);
    setColumns(new Map(sources.flatMap(({ widget, book }) => { const same = sameFieldIn(book, found); return same ? [[widget, same.name] as const] : []; })));
    setName(found.label);
    setValues([]);
  };
  const setColumn = (widget: string, column: string | null): void => {
    const next = new Map(columns);
    if (column) next.set(widget, column);
    else next.delete(widget);
    setColumns(next);
  };
  /** Without the fields that are gone from their report: they would stop the save. */
  const usable = new Map(sources.flatMap(({ widget, book }) => { const f = book.find(columns.get(widget)); return f ? [[widget, f.name] as const] : []; }));
  const ready = field !== null && name.trim() !== '' && values.length > 0 && usable.size > 0;
  const { close } = useAskToClose(useDiffers(name, values, [...columns], picked?.name), onClose);
  return (
    <Modal title={at === null ? 'Add Filter' : 'Edit Filter'} size="medium" requiredNote onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={!ready || editing !== null} onClick={() => onApply({ name: name.trim(), values }, usable)}>{at === null ? 'Add' : 'Update'}</Button></>}>
      <div className="lb-form">
        {books.error ? <InlineAlert variant="error">{books.error}</InlineAlert> : null}
        {books.count === 0 ? <InlineAlert variant="warning">Add a widget with a report first: a filter works on the fields of the reports.</InlineAlert> : null}
        {books.loading ? <Spinner size="small" /> : null}
        <Combobox label="Select Field to Filter By" required searchable placeholder="Search fields..." options={[...fields].map(([key, f]) => ({ value: key, label: f.label, group: f.section }))} value={field ? keyOf(field) : null} onChange={(key) => { if (!field || key !== keyOf(field)) pick(key); }} />
        {field ? (
          <>
            <Input label="Display Name" required value={name} maxLength={80} onChange={setName} />
            <h3 className="rp-side-title">Filter Values ({values.length})</h3>
            <ul className="rp-values">
              {values.map((v, i) => (editing === i ? null : (
                <li key={i}><span><strong>{v.label}</strong> <span className="rp-weak">{operatorWords(v.operator)} {valueWords(asFieldDef(field), v.values.join(','))}</span></span>
                  <span><ButtonIcon icon="utility:edit" size="small" label={`Edit ${v.label}`} onClick={() => setEditing(i)} /><ButtonIcon icon="utility:close" size="small" label={`Remove ${v.label}`} onClick={() => setValues(values.filter((_, n) => n !== i))} /></span></li>
              )))}
            </ul>
            {editing === null ? <Button className="rp-start" disabled={values.length >= MOST_VALUES} onClick={() => setEditing(values.length)}>Add Filter Value</Button>
              : <ValueForm key={editing} field={field} value={values[editing] ?? null} onCancel={() => setEditing(null)} onApply={(v) => { setValues(editing < values.length ? values.map((o, i) => (i === editing ? v : o)) : [...values, v]); setEditing(null); }} />}
            <h3 className="rp-side-title">Filtered Fields</h3>
            <p className="rp-weak">The filter works on {usable.size} of {books.count} {books.count === 1 ? 'widget' : 'widgets'}. Choose the field each one filters by, or None to leave it unfiltered.</p>
            {usable.size === 0 ? <InlineAlert variant="warning">Choose a field on at least one widget, or the filter does nothing.</InlineAlert> : null}
            {sources.map(({ widget, title, book }) => (
              <Combobox key={widget} label={title} searchable noneOption placeholder="None" options={choicesFor(book, field)} value={usable.get(widget) ?? null} onChange={(column) => setColumn(widget, column)} />
            ))}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

function ValueForm({ field, value, onApply, onCancel }: { readonly field: ReportField; readonly value: FilterValue | null; readonly onApply: (value: FilterValue) => void; readonly onCancel: () => void }) {
  const def: FieldDef = asFieldDef(field);
  const [row, setRow] = useState(() => (value ? { field: field.name, operation: value.operator as FilterOperator, value: value.values.join(',') } : { ...startRow(field.name, def.type), field: field.name }));
  const [label, setLabel] = useState(value?.label ?? '');
  const shown = label.trim() || (row.value ? valueWords(def, row.value) : 'New Filter Value');
  return (
    <div className="lb-form rp-value-form">
      <FilterInputs row={row} fields={[def]} disabled={false} onChange={(r) => setRow(sameName(r.field, field.name) ? r : row)} />
      <Input label="Display Text" placeholder={shown} value={label} maxLength={80} onChange={setLabel} />
      <div className="rp-end"><Button onClick={onCancel}>Cancel</Button><Button variant="brand" onClick={() => onApply({ operator: row.operation, values: [row.value], label: shown })}>Apply</Button></div>
    </div>
  );
}
