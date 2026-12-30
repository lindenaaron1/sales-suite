import { useState } from 'react';
import { Button, Checkbox, Combobox, Modal } from '../../../ui';
import type { FieldDef } from '../../engine';
import { controllingValues, dependentValues, isIncluded, type Matrix } from './model';

interface PreviewWindowProps {
  readonly controlling: FieldDef;
  readonly dependent: FieldDef;
  readonly matrix: Matrix;
  readonly onClose: () => void;
}
/** "Preview Field Dependency": the two fields as people will use them, also before anything is saved. */
export function PreviewWindow({ controlling, dependent, matrix, onClose }: PreviewWindowProps) {
  const isBox = controlling.type === 'boolean';
  const [by, setBy] = useState<string | null>(isBox ? 'unchecked' : null);
  const [values, setValues] = useState<readonly string[]>([]);
  const choose = (next: string | null): void => {
    setBy(next);
    setValues((now) => now.filter((v) => next !== null && isIncluded(matrix, next, v)));
  };
  const offered = dependentValues(dependent).filter((v) => by !== null && isIncluded(matrix, by, v.value));
  const shared = { label: dependent.label, options: offered, disabled: offered.length === 0 };
  return (
    <Modal title="Preview Field Dependency" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <p>Select a value of "{controlling.label}" to see what "{dependent.label}" offers for it.</p>
      <div className="lb-form ob-preview">
        {isBox ? <Checkbox label={controlling.label} checked={by === 'checked'} onChange={(on) => choose(on ? 'checked' : 'unchecked')} />
          : <Combobox label={controlling.label} noneOption options={controllingValues(controlling)} value={by} onChange={choose} />}
        {dependent.type === 'multipicklist' ? <Combobox multiple {...shared} value={values} onChange={(v) => setValues(v)} /> : <Combobox {...shared} noneOption value={values[0] ?? null} onChange={(v) => setValues(v ? [v] : [])} />}
      </div>
    </Modal>
  );
}
