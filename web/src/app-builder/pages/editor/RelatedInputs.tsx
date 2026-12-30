import { useRef, useState } from 'react';
import { Button, ButtonIcon, Combobox, Popover, SortableList } from '../../../ui';
import { textOf, type CompactLayoutBody, type ComponentInstance, type DescribeView, type FieldDef, type FilterItem, type PageBody } from '../../engine';
import { useDescribe, useDesigns, useSession } from '../../frame/context';
import { FilterValue } from '../../visibility/Visibility';
import { YES_NO, type Source } from '../../visibility/filters';
import type { ChoiceProps, ManyProps } from './choices';

/** The object `Record.Id` (the page's own) or `Record.Account` (a lookup of it) stands for. */
export function parentObjectOf(describe: DescribeView | null, path: string): string | null {
  const step = path.replace(/^Record\./, '');
  if (!describe) return null;
  return step === 'Id' ? describe.name : describe.fields.find((f) => (f.relationshipName ?? f.name) === step)?.referenceTo?.[0] ?? null;
}

/** "Use This Lead", or the record in one of its lookups. */
export function ParentRecord({ object, ...props }: ChoiceProps & { readonly object: string | null }) {
  const describe = useDescribe(object);
  const lookups = (describe?.fields ?? []).filter((f) => f.type === 'reference').map((f) => ({ value: `Record.${f.relationshipName ?? f.name}`, label: f.label })).sort((a, b) => a.label.localeCompare(b.label));
  return <Combobox {...props} searchable={lookups.length > 8} options={[{ value: 'Record.Id', label: `Use This ${describe?.label ?? 'Record'}` }, ...lookups]} />;
}

/** The names of lists that are not simply the records whose lookup points here. */
const SPECIAL: readonly { readonly value: string; readonly label: string; readonly on?: readonly string[] }[] = [
  { value: 'RelatedActivityList', label: 'Open Activities' }, { value: 'RelatedHistoryList', label: 'Activity History' }, { value: 'RelatedFileList', label: 'Files' },
  { value: 'RelatedNoteList', label: 'Notes' }, { value: 'RelatedEntityHistoryList', label: 'Field History' },
  { value: 'RelatedContactRoleList', label: 'Contact Roles', on: ['Opportunity'] }, { value: 'RelatedOpportunityHistoryList', label: 'Stage History', on: ['Opportunity'] },
];

interface RelatedListProps extends Omit<ChoiceProps, 'onChange'> {
  readonly component: ComponentInstance;
  readonly page: PageBody;
  readonly dependsOn: string;
  /** `fields`: what a list with fields of its own starts with, the name first, because only the name opens the record. */
  readonly onChange: (value: string | null, label: string | null, fields: readonly string[]) => void;
}
export function RelatedList({ component, page, dependsOn, onChange, ...props }: RelatedListProps) {
  const own = useDescribe(page.sobjectType);
  const parent = parentObjectOf(own, textOf(component, dependsOn) || 'Record.Id');
  const describe = useDescribe(parent);
  const { objects } = useSession();
  // Only a list with fields of its own can be made dynamic.
  const dynamic = component.componentName === 'lst:dynamicRelatedList';
  const children = (describe?.childRelationships ?? []).flatMap((c) => {
    const child = objects.find((o) => o.name === c.object);
    return child ? [{ value: `${c.object}.${c.field}`, label: child.labelPlural, description: c.field }] : [];
  });
  const options = [...(dynamic ? [] : SPECIAL.filter((s) => !s.on || (parent !== null && s.on.includes(parent)))), ...children].sort((a, b) => a.label.localeCompare(b.label));
  const compact = useDesigns<CompactLayoutBody>(dynamic ? 'compactLayout' : null).data ?? [];
  const objectDesigns = useDesigns<{ readonly compactLayoutAssignment?: string }>(dynamic ? 'object' : null).data ?? [];
  const startFields = (list: string): readonly string[] => {
    const [child, parentField] = list.split('.');
    const name = objects.find((o) => o.name === child)?.nameField;
    const primary = objectDesigns.find((o) => o.name === child)?.body.compactLayoutAssignment?.replace(/^SYSTEM$/, 'System_Default') ?? 'System_Default';
    const usual = compact.find((c) => c.name === `${child}.${primary}`)?.body.fields ?? [];
    return name ? [name, ...usual.filter((f) => f !== name && f !== parentField)].slice(0, 4) : [];
  };
  return <Combobox {...props} searchable options={options} onChange={(v) => onChange(v, options.find((o) => o.value === v)?.label ?? null, v ? startFields(v) : [])} />;
}

const childOf = (list: string): string | null => (list.includes('.') ? list.split('.')[0]! : null);
const byLabel = (fields: readonly FieldDef[]): { value: string; label: string }[] => fields.map((f) => ({ value: f.name, label: f.label })).sort((a, b) => a.label.localeCompare(b.label));

export function RelatedFields({ list, ...props }: ManyProps & { readonly list: string; readonly max: number }) {
  const describe = useDescribe(childOf(list));
  const name = describe?.fields.find((f) => f.name === describe.nameField);
  return (
    <>
      <FieldList {...props} object={childOf(list)} waitFor="Choose a related list first" />
      {name && props.value.length > 0 && !props.value.includes(name.name) ? <p className="lb-weak">Add {name.label} so that people can open the records from this list.</p> : null}
    </>
  );
}

/** Fields of one object, in the order they show. */
export function FieldList({ object, max = Infinity, waitFor, value, onChange, label, disabled, helpText, error }: ManyProps & { readonly object: string | null; readonly max?: number; readonly waitFor?: string }) {
  const fields = useDescribe(object)?.fields ?? [];
  const labelOf = (name: string): string => fields.find((f) => f.name === name)?.label ?? name;
  return (
    <div role="group" aria-label={label}>
      <h4 className="lb-group">{label}</h4>
      <SortableList label={label} className="lb-rows" items={value} itemId={(v) => v} itemLabel={labelOf} onReorder={onChange}
        render={(v, drag) => (
          <li {...drag.itemProps} className="lb-row">
            {disabled ? null : <ButtonIcon {...drag.handleProps} data-dnd-handle="" icon="utility:drag_and_drop" size="small" label={`Reorder ${labelOf(v)}`} />}
            <span className="lb-row-link">{labelOf(v)}</span>
            {disabled ? null : <ButtonIcon icon="utility:close" size="small" label={`Delete ${labelOf(v)}`} onClick={() => onChange(value.filter((x) => x !== v))} />}
          </li>
        )} />
      {disabled || value.length >= max ? null : <Combobox label="Add Field" searchable helpText={helpText} error={error} placeholder={object ? 'Search fields...' : waitFor} options={byLabel(fields.filter((f) => !value.includes(f.name)))} value={null} onChange={(v) => v && onChange([...value, v])} />}
    </div>
  );
}

export function RelatedField({ list, ...props }: ChoiceProps & { readonly list: string }) {
  const fields = useDescribe(childOf(list))?.fields ?? [];
  return <Combobox {...props} searchable options={[{ value: '__DEFAULT__', label: 'Default' }, ...byLabel(fields)]} />;
}

type Operator = FilterItem['operator'];
const OPERATORS: readonly { readonly value: Operator; readonly label: string }[] = [
  { value: 'equals', label: 'equals' }, { value: 'notEqual', label: 'not equal to' }, { value: 'lessThan', label: 'less than' }, { value: 'greaterThan', label: 'greater than' },
  { value: 'lessOrEqual', label: 'less or equal' }, { value: 'greaterOrEqual', label: 'greater or equal' }, { value: 'contains', label: 'contains' }, { value: 'notContain', label: 'does not contain' }, { value: 'startsWith', label: 'starts with' },
];
/** Each filter is kept as the text of a `FilterItem`: `{"field":"Status","operator":"equals","value":"Open"}`. */
export const readFilter = (kept: string): FilterItem | null => {
  try {
    const f = JSON.parse(kept) as Partial<FilterItem>;
    return typeof f.field === 'string' && typeof f.operator === 'string' ? (f as FilterItem) : null;
  } catch {
    return null;
  }
};

interface RelatedFiltersProps {
  readonly label: string;
  readonly list: string;
  readonly value: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (value: string[]) => void;
}
export function RelatedFilters({ label, list, value, disabled, onChange }: RelatedFiltersProps) {
  const describe = useDescribe(childOf(list));
  const [editing, setEditing] = useState<number | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const words = (kept: string): string => {
    const f = readFilter(kept);
    return f ? `${describe?.fields.find((x) => x.name === f.field)?.label ?? f.field} ${OPERATORS.find((o) => o.value === f.operator)?.label ?? f.operator} ${String(f.value ?? '')}` : kept;
  };
  return (
    <div>
      <h4 className="lb-group">{label}</h4>
      <ol className="lb-rows">
        {value.map((v, i) => (
          <li key={i} className="lb-row">
            <button type="button" className="lb-row-link" disabled={disabled} onClick={(e) => { anchor.current = e.currentTarget; setEditing(i); }}>{words(v)}</button>
            {disabled ? null : <ButtonIcon icon="utility:close" size="small" label={`Delete filter ${i + 1}`} onClick={() => onChange(value.filter((_, n) => n !== i))} />}
          </li>
        ))}
      </ol>
      {disabled ? null : <Button disabled={!describe} onClick={(e) => { anchor.current = e.currentTarget; setEditing(value.length); }}>Add Filter</Button>}
      {editing !== null && describe ? (
        <RelatedFilter key={editing} anchor={anchor} describe={describe} start={readFilter(value[editing] ?? '')} onClose={() => setEditing(null)}
          onDone={(f) => { const kept = JSON.stringify(f); onChange(editing < value.length ? value.map((v, i) => (i === editing ? kept : v)) : [...value, kept]); setEditing(null); }} />
      ) : null}
    </div>
  );
}

function RelatedFilter({ anchor, describe, start, onClose, onDone }: { readonly anchor: React.RefObject<HTMLElement | null>; readonly describe: DescribeView; readonly start: FilterItem | null; readonly onClose: () => void; readonly onDone: (f: FilterItem) => void }) {
  const [field, setField] = useState(start?.field ?? null);
  const [operator, setOperator] = useState<Operator>(start?.operator ?? 'equals');
  const [value, setValue] = useState<string | null>(start?.value === undefined || start.value === null ? null : String(start.value));
  const [tried, setTried] = useState(false);
  const def = describe.fields.find((f) => f.name === field);
  const type = (def?.resultType ?? def?.type ?? 'string') as Source['type'];
  const source: Source = { label: def?.label ?? '', type, choices: type === 'boolean' ? YES_NO : def?.picklist?.length ? def.picklist.map((p) => ({ value: p.value, label: p.label })) : null };
  const done = (): void => {
    setTried(true);
    if (field && value) onDone({ field, operator, value: type === 'boolean' ? value === 'true' : value });
  };
  return (
    <Popover open anchor={anchor} onClose={onClose} side="left" align="start" size="medium" label="Related List Filter" footer={<div className="lb-end"><Button variant="brand" onClick={done}>Done</Button></div>}>
      <div className="lb-form">
        <Combobox label="Field" required searchable options={byLabel(describe.fields)} value={field} error={tried && !field ? 'Complete this field.' : null} onChange={(v) => { setField(v); setValue(null); }} />
        <Combobox label="Operator" required options={OPERATORS} value={operator} onChange={(v) => v && setOperator(v as Operator)} />
        <FilterValue source={source} value={value} error={tried && !value ? 'Complete this field.' : null} onChange={setValue} />
      </div>
    </Popover>
  );
}
