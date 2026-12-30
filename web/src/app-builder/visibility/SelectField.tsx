import { useState } from 'react';
import { Button, Icon, InlineAlert, Modal, SearchInput, Spinner } from '../../ui';
import type { FieldDef } from '../engine';
import { useDescribe } from '../frame/context';
import { FORM_FACTOR, recordField, userField } from './filters';

export interface SelectFieldProps {
  /** The object of the page; null when the page has no record. */
  readonly object: string | null;
  readonly onClose: () => void;
  readonly onChoose: (leftValue: string) => void;
}

/** One step into the tree of fields. */
interface Level {
  readonly label: string;
  readonly kind: 'device' | 'user' | 'fields';
  /** For `fields`: the object, and how its fields are written. */
  readonly object?: string;
  readonly write?: (path: string) => string;
}
interface Row { readonly id: string; readonly label: string; readonly note?: string; readonly into?: Level; readonly value?: string }

/** Lookups go this deep. */
const DEEPEST = 4;

const rowsOfFields = (fields: readonly FieldDef[], { write = recordField }: Level, depth: number): readonly Row[] => {
  const lookups = depth >= DEEPEST ? [] : fields.filter((f) => f.relationshipName && f.referenceTo?.[0]);
  return [
    ...fields.map((f): Row => ({ id: f.name, label: f.label, note: f.name, value: write(f.name) })),
    ...lookups.map((f): Row => ({ id: `${f.name} >`, label: f.label, into: { label: f.label, kind: 'fields', object: f.referenceTo![0]!, write: (path) => write(`${f.relationshipName}.${path}`) } })),
  ].sort((a, b) => a.label.localeCompare(b.label));
};

/** "Select field": first the kind of field, then the field, through lookups where there are any. */
export function SelectField({ object, onClose, onChoose }: SelectFieldProps) {
  const [levels, setLevels] = useState<readonly Level[]>([]);
  const [find, setFind] = useState('');
  const [chosen, setChosen] = useState<Row | null>(null);
  const at = levels.at(-1);
  const describe = useDescribe(at?.object);
  const depth = levels.filter((l) => l.kind === 'fields').length;

  const rows: readonly Row[] | null = !at ? [
    { id: 'device', label: 'Device', into: { label: 'Device', kind: 'device' } },
    { id: 'user', label: 'User', into: { label: 'User', kind: 'fields', object: 'User', write: userField } },
    ...(object ? [{ id: 'record', label: 'Record', into: { label: 'Record', kind: 'fields' as const, object, write: recordField } }] : []),
  ] : at.kind === 'device' ? [{ id: 'form factor', label: 'Form Factor', value: FORM_FACTOR }]
    : describe ? [...rowsOfFields(describe.fields, at, depth)] : null;

  const words = find.trim().toLowerCase();
  const shown = rows?.filter((r) => !words || r.label.toLowerCase().includes(words) || (r.note?.toLowerCase().includes(words) ?? false));
  const go = (next: readonly Level[]): void => { setLevels(next); setFind(''); setChosen(null); };
  return (
    <Modal title="Select field" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!chosen?.value} onClick={() => chosen?.value && onChoose(chosen.value)}>Done</Button></>}>
      <p>Select a field type, then a field. Labels followed by a "&gt;" indicate that there are more fields available.</p>
      <nav className="lb-crumbs" aria-label="Field type">
        <button type="button" onClick={() => go([])}>All</button>
        {levels.map((l, i) => <span key={i}> &gt; <button type="button" onClick={() => go(levels.slice(0, i + 1))}>{l.label}</button></span>)}
      </nav>
      <SearchInput label="Search fields" placeholder="Search..." value={find} onChange={setFind} autoFocus />
      <ul className="lb-pick-list" aria-label="Fields">
        {shown?.map((r) => (
          <li key={r.id}>
            <button type="button" aria-pressed={r.into ? undefined : chosen?.id === r.id} onDoubleClick={() => r.value && onChoose(r.value)} onClick={() => (r.into ? go([...levels, r.into]) : setChosen(r))}>
              <span>{r.label}{r.into ? ' >' : ''}</span>{r.note ? <span className="lb-weak">{r.note}</span> : null}{chosen?.id === r.id ? <Icon name="utility:check" size="xx-small" /> : null}
            </button>
          </li>
        ))}
      </ul>
      {rows === null ? <Spinner size="small" /> : shown?.length === 0 ? <InlineAlert>No fields match.</InlineAlert> : null}
    </Modal>
  );
}
