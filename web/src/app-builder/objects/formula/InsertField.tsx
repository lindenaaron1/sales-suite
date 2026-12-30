import { useState } from 'react';
import { Button, Modal, Spinner } from '../../../ui';
import type { FieldDef } from '../../engine';
import { useDescribe } from '../../frame/context';
import { typeWords } from '../fields/types';
import { useObjectLabels } from '../shared';

interface Step {
  readonly label: string;
  readonly object: string;
  /** What stands before a field of this column: `Delivery_Region__r.` */
  readonly before: string;
}
interface Entry { readonly id: string; readonly label: string; readonly field?: FieldDef; readonly step?: Step }

/** Five lookups deep is plenty. */
const DEEPEST = 5;

function entriesOf(fields: readonly FieldDef[], step: Step, deeper: boolean): readonly Entry[] {
  return fields.flatMap((field): Entry[] => {
    const to = field.referenceTo?.[0];
    const own: Entry = { id: field.name, label: field.label, field };
    if (!deeper || field.type !== 'reference' || !to || !field.relationshipName) return [own];
    return [own, { id: `${field.name} >`, label: `${field.label.replace(/ ID$/, '')} >`, step: { label: field.label.replace(/ ID$/, ''), object: to, before: `${step.before}${field.relationshipName}.` } }];
  }).sort((a, b) => a.label.localeCompare(b.label));
}

export interface InsertFieldProps {
  readonly object: string;
  readonly onClose: () => void;
  /** The path as a formula writes it. */
  readonly onInsert: (path: string) => void;
  /** Leave out `$User`, for places that take fields of the record only. */
  readonly recordOnly?: boolean;
}
/** "Insert Field": one column per step; a name with ">" opens the next column. */
export function InsertField({ object, onClose, onInsert, recordOnly = false }: InsertFieldProps) {
  const labelOf = useObjectLabels();
  const first: Step = { label: labelOf(object), object, before: '' };
  const roots: readonly Step[] = recordOnly ? [first] : [first, { label: '$User', object: 'User', before: '$User.' }];
  const [steps, setSteps] = useState<readonly Step[]>([first]);
  const [chosen, setChosen] = useState<{ readonly path: string; readonly field: FieldDef } | null>(null);
  const open = (depth: number, step: Step): void => { setSteps((s) => [...s.slice(0, depth), step]); setChosen(null); };
  return (
    <Modal title="Insert Field" size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!chosen} onClick={() => chosen && onInsert(chosen.path)}>Insert</Button></>}>
      <p>Select a field, then click Insert. Labels followed by a "&gt;" indicate that there are more fields available.</p>
      <div className="ob-columns">
        <ul className="ob-column" aria-label="Start">
          {roots.map((r) => <li key={r.before}><button type="button" aria-pressed={steps[0]?.before === r.before} onClick={() => open(0, r)}>{r.label} &gt;</button></li>)}
        </ul>
        {steps.map((step, i) => (
          <Column key={`${i} ${step.before}`} step={step} deeper={i + 1 < DEEPEST} next={steps[i + 1] ?? null} chosen={chosen?.path ?? null} onOpen={(s) => open(i + 1, s)} onInsert={onInsert}
            onChoose={(path, field) => { setSteps((s) => s.slice(0, i + 1)); setChosen({ path, field }); }} />
        ))}
        {chosen ? (
          <div className="ob-column ob-column_about" aria-live="polite">
            <strong>You have selected:</strong><p>{chosen.field.label}</p><p>Type: {typeWords(chosen.field, labelOf)}</p><p className="ob-code">{chosen.path}</p>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

interface ColumnProps {
  readonly step: Step;
  readonly deeper: boolean;
  readonly next: Step | null;
  readonly chosen: string | null;
  readonly onOpen: (step: Step) => void;
  readonly onChoose: (path: string, field: FieldDef) => void;
  readonly onInsert: (path: string) => void;
}
function Column({ step, deeper, next, chosen, onOpen, onChoose, onInsert }: ColumnProps) {
  const describe = useDescribe(step.object);
  if (!describe) return <div className="ob-column"><Spinner size="small" /></div>;
  return (
    <ul className="ob-column" aria-label={step.label}>
      {entriesOf(describe.fields, step, deeper).map((e) => {
        const path = `${step.before}${e.field?.name ?? ''}`;
        return e.step
          ? <li key={e.id}><button type="button" aria-pressed={next?.before === e.step.before} onClick={() => onOpen(e.step!)}>{e.label}</button></li>
          : <li key={e.id}><button type="button" aria-pressed={chosen === path} onClick={() => onChoose(path, e.field!)} onDoubleClick={() => onInsert(path)}>{e.label}</button></li>;
      })}
    </ul>
  );
}
