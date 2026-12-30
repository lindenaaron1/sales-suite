import { useState } from 'react';
import { Button, Combobox, InlineAlert, Modal, RadioGroup } from '../../../ui';
import type { FieldDef } from '../../engine';
import { FilterValue } from '../../visibility/Visibility';
import { YES_NO, type Source } from '../../visibility/filters';
import { FormulaEditor } from '../formula/FormulaEditor';
import { fieldOptions } from '../shared';
import type { Preset } from './model';
import { useAskToClose, useDiffers } from '../../frame/leave';

interface PresetsProps {
  readonly value: readonly Preset[];
  readonly fields: readonly FieldDef[];
  readonly object: string;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onChange: (presets: readonly Preset[]) => void;
}
const typeOf = (f: FieldDef | undefined): Source['type'] => (f?.resultType ?? f?.type ?? 'string') as Source['type'];
const sourceOf = (f: FieldDef | undefined): Source => {
  const type = typeOf(f);
  return { label: f?.label ?? '', type, choices: type === 'boolean' ? YES_NO : f?.picklist?.length ? f.picklist.filter((v) => v.active !== false).map((v) => ({ value: v.value, label: v.label })) : null };
};

/** "Predefined Field Values": what the action fills in without asking. */
export function Presets({ value, fields, object, disabled, error, onChange }: PresetsProps) {
  const [editing, setEditing] = useState<number | null>(null);
  const labelOf = (name: string): string => fields.find((f) => f.name === name)?.label ?? name;
  return (
    <section aria-label="Predefined Field Values">
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {value.length ? (
        <table className="lb-table">
          <thead><tr><th scope="col">Field Name</th><th scope="col">Value</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
          <tbody>{value.map((p, i) => (
            <tr key={`${p.field} ${i}`}><th scope="row">{labelOf(p.field)}</th><td>{p.how === 'formula' ? <span className="ob-code">{p.value}</span> : p.value || <span className="lb-weak">Blank</span>}</td>
              <td className="ob-row-actions">{disabled ? null : <><Button variant="base" aria-label={`Edit the value of ${labelOf(p.field)}`} onClick={() => setEditing(i)}>Edit</Button><Button variant="base" aria-label={`Delete the value of ${labelOf(p.field)}`} onClick={() => onChange(value.filter((_, n) => n !== i))}>Delete</Button></>}</td></tr>
          ))}</tbody>
        </table>
      ) : <p className="lb-weak">No predefined values.</p>}
      {disabled ? null : <Button onClick={() => setEditing(value.length)}>New</Button>}
      {editing !== null ? (
        <PresetWindow start={value[editing] ?? { field: '', how: 'value', value: '' }} fields={fields.filter((f) => (f.updateable || f.createable) && !value.some((p, i) => i !== editing && p.field === f.name))} object={object} onClose={() => setEditing(null)}
          onDone={(p) => { onChange(editing < value.length ? value.map((x, i) => (i === editing ? p : x)) : [...value, p]); setEditing(null); }} />
      ) : null}
    </section>
  );
}

interface PresetWindowProps {
  readonly start: Preset;
  readonly fields: readonly FieldDef[];
  readonly object: string;
  readonly onClose: () => void;
  readonly onDone: (preset: Preset) => void;
}
function PresetWindow({ start, fields, object, onClose, onDone }: PresetWindowProps) {
  const [p, setP] = useState(start);
  const [tried, setTried] = useState(false);
  const field = fields.find((f) => f.name === p.field);
  const done = (): void => { setTried(true); if (field && p.value.trim()) onDone(p); };
  const { close } = useAskToClose(useDiffers(p), onClose);
  return (
    <Modal title="Predefined Field Value" size="medium" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={done}>OK</Button></>}>
      <div className="lb-form">
        <Combobox label="Field Name" required searchable options={fieldOptions(fields)} value={p.field || null} error={tried && !field ? 'Complete this field.' : null} onChange={(name) => setP({ field: name ?? '', how: p.how, value: '' })} />
        <RadioGroup label="Kind of value" value={p.how} options={[{ value: 'value', label: 'A specific value' }, { value: 'formula', label: 'A formula' }]} onChange={(how) => setP({ ...p, how, value: '' })} />
        {!field ? null : p.how === 'value'
          ? <FilterValue source={sourceOf(field)} value={p.value || null} error={tried && !p.value ? 'Complete this field.' : null} onChange={(v) => setP({ ...p, value: v ?? '' })} />
          : <FormulaEditor label="Formula" required kind="defaultValue" object={object} resultType={typeOf(field)} rows={4} value={p.value} error={tried && !p.value.trim() ? 'Enter a formula.' : null} onChange={(v) => setP({ ...p, value: v })} />}
      </div>
    </Modal>
  );
}
